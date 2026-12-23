const crypto = require('crypto');
const { Prisma } = require('@prisma/client');
const { prisma } = require('../config/db');
const { convertUnit } = require('../utils/unitConverter');
const { roundMoney } = require('../utils/money');
const { withTableLabel } = require('../utils/tableLabel');
const { withDeadlockRetry, TX_OPTIONS } = require('../utils/dbRetry');
const {
  deductInventoryForOrderItems,
  restoreInventoryForOrderItem,
} = require('./inventoryDeductionService');
const { buildRefundAdjustment } = require('./payfastService');

const TERMINAL_ORDER_STATUSES = new Set([
  'COMPLETED',
  'CANCELLED',
  'PAYMENT_FAILED',
  'REFUNDED',
  'REJECTED',
]);

const NON_CANCELLABLE_ITEM_PREP_STATUSES = new Set([
  'READY',
  'SERVED',
  'PREPARED',
  'COMPLETED',
  'CANCELLED',
]);

const ORDER_MAX_ITEMS = () => Number(process.env.ORDER_MAX_ITEMS) || 30;
const ORDER_MAX_QTY = () => Number(process.env.ORDER_MAX_QTY) || 50;

const FULL_ORDER_INCLUDE = {
  table: { select: { id: true, tableNumber: true } },
  orderItems: {
    include: { menuItem: true },
    orderBy: [{ addedAt: 'asc' }, { id: 'asc' }],
  },
  user: { select: { id: true, name: true, email: true } },
  payment: true,
  payments: { orderBy: { createdAt: 'asc' } },
  modifications: {
    orderBy: { createdAt: 'asc' },
    include: {
      items: { select: { id: true, menuItemId: true, nameSnapshot: true, quantity: true, priceSnapshot: true, subtotal: true, prepStatus: true, paymentStatus: true, addedAt: true, originalOrderItemId: true } },
      cancellationRequests: true,
    },
  },
  cancellationRequests: {
    orderBy: { createdAt: 'desc' },
    include: {
      orderItem: {
        select: { id: true, nameSnapshot: true, quantity: true, subtotal: true, prepStatus: true, paymentStatus: true, isAddedAfterOrder: true },
      },
      requestedByUser: { select: { id: true, name: true, role: true } },
      reviewedByUser: { select: { id: true, name: true, role: true } },
    },
  },
  etaPrediction: true,
  statusHistory: { orderBy: { createdAt: 'asc' } },
};

const isOrderEditable = (order) => {
  if (!order) return false;
  return !TERMINAL_ORDER_STATUSES.has(String(order.status || '').toUpperCase());
};

const getEffectiveOriginalTotal = (order) => {
  if (!order) return 0;
  if (
    Number(order.originalTotal) > 0 ||
    Number(order.additionalTotal) > 0 ||
    Number(order.refundedTotal) > 0
  ) {
    return roundMoney(order.originalTotal || 0);
  }
  return roundMoney(order.total || 0);
};

/**
 * Enriches an order object with backward-compatible calculated fields for
 * original vs newly added items, financial breakdown, and pending actions.
 */
const enrichOrder = (order) => {
  if (!order) return order;
  const labeled = withTableLabel(order);
  const items = Array.isArray(labeled.orderItems) ? labeled.orderItems : [];
  const originalItems = items.filter((it) => !it.isAddedAfterOrder);
  const addedItems = items.filter((it) => Boolean(it.isAddedAfterOrder));
  const pendingPaymentItems = addedItems.filter((it) => it.prepStatus === 'HELD' && it.paymentStatus === 'PENDING_VERIFICATION');
  const releasedItems = items.filter((it) => it.prepStatus !== 'HELD');
  const modifications = Array.isArray(labeled.modifications) ? labeled.modifications : [];
  const cancellationRequests = Array.isArray(labeled.cancellationRequests) ? labeled.cancellationRequests : [];
  const pendingModifications = modifications.filter((m) => m.status === 'PENDING_PAYMENT');
  const pendingCancellations = cancellationRequests.filter((c) => c.status === 'PENDING');

  const originalTotal = getEffectiveOriginalTotal(labeled);
  const additionalTotal = roundMoney(labeled.additionalTotal || 0);
  const refundedTotal = roundMoney(labeled.refundedTotal || 0);
  const pendingAdditionalTotal = roundMoney(
    pendingModifications.reduce((sum, m) => sum + Math.max(0, Number(m.amountDelta) || 0), 0)
  );

  return {
    ...labeled,
    originalTotal,
    additionalTotal,
    refundedTotal,
    pendingAdditionalTotal,
    updatedTotal: roundMoney(labeled.total ?? (originalTotal + additionalTotal - refundedTotal)),
    isEditable: isOrderEditable(labeled),
    hasModifications: modifications.length > 0 || addedItems.length > 0 || refundedTotal > 0,
    hasPendingModification: pendingModifications.length > 0,
    hasPendingCancellation: pendingCancellations.length > 0,
    pendingModificationsCount: pendingModifications.length,
    pendingCancellationsCount: pendingCancellations.length,
    originalItems,
    addedItems,
    pendingPaymentItems,
    releasedItems,
  };
};

const createAppError = (message, statusCode = 400, code = 'BAD_REQUEST', extra = {}) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
};

const canonicalizePaymentMethod = (paymentMethod = 'COD') => {
  const key = String(paymentMethod || 'COD').trim().toUpperCase();
  const map = {
    COD: 'COD',
    CASH: 'COD',
    EASYPAISA: 'Easypaisa',
    JAZZCASH: 'JazzCash',
  };
  return map[key] || null;
};

const normalizeRequestedItems = (items) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw createAppError('At least one item is required.', 400, 'EMPTY_ITEMS');
  }
  const maxItems = ORDER_MAX_ITEMS();
  const maxQty = ORDER_MAX_QTY();
  if (items.length > maxItems) {
    throw createAppError(`Cannot add more than ${maxItems} distinct items at once.`, 400, 'ORDER_TOO_LARGE');
  }

  const normalized = [];
  for (const item of items) {
    const menuItemId = Number.parseInt(item?.menuItemId, 10);
    const quantity = item?.quantity != null ? Number(item.quantity) : 1;
    const originalOrderItemId = item?.originalOrderItemId != null
      ? Number.parseInt(item.originalOrderItemId, 10)
      : null;

    if (!Number.isInteger(menuItemId) || menuItemId <= 0) {
      throw createAppError('Each item must specify a valid menuItemId.', 400, 'INVALID_MENU_ITEM');
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQty) {
      throw createAppError(`Item quantity must be a whole number between 1 and ${maxQty}.`, 400, 'INVALID_QUANTITY');
    }
    normalized.push({
      menuItemId,
      quantity,
      originalOrderItemId: Number.isInteger(originalOrderItemId) && originalOrderItemId > 0 ? originalOrderItemId : null,
    });
  }
  return normalized;
};

/**
 * Validates menu items, active flag, prepared + raw ingredient stock under row locks,
 * and computes authoritative server-side prices & subtotals.
 */
const validateAndPriceItems = async (tx, normalizedItems, existingOrderItems = []) => {
  // Merge by (menuItemId, originalOrderItemId) so quantity increases retain linkage
  const merged = new Map();
  const qtyByMenuItem = new Map();
  for (const it of normalizedItems) {
    const key = `${it.menuItemId}:${it.originalOrderItemId || 0}`;
    const prev = merged.get(key) || { ...it, quantity: 0 };
    prev.quantity += it.quantity;
    merged.set(key, prev);
    qtyByMenuItem.set(it.menuItemId, (qtyByMenuItem.get(it.menuItemId) || 0) + it.quantity);
  }

  const distinctMenuItemIds = Array.from(qtyByMenuItem.keys()).sort((a, b) => a - b);

  // Batch fetch recipes to determine all inventory rows to lock in ascending order
  const preFetched = await tx.menuItem.findMany({
    where: { id: { in: distinctMenuItemIds } },
    include: { recipeItems: { include: { inventoryItem: true } } },
  });
  const invIds = new Set();
  for (const m of preFetched) {
    for (const r of (m.recipeItems || [])) {
      if (r.inventoryItemId) invIds.add(r.inventoryItemId);
    }
  }
  const sortedInvIds = Array.from(invIds).sort((a, b) => a - b);

  if (sortedInvIds.length > 0) {
    await tx.$queryRaw`
      SELECT id FROM "InventoryItem"
      WHERE id IN (${Prisma.join(sortedInvIds)})
      ORDER BY id ASC
      FOR UPDATE;
    `;
  }
  if (distinctMenuItemIds.length > 0) {
    await tx.$queryRaw`
      SELECT id FROM "MenuItem"
      WHERE id IN (${Prisma.join(distinctMenuItemIds)})
      ORDER BY id ASC
      FOR UPDATE;
    `;
  }

  const menuMap = new Map();
  for (const mId of distinctMenuItemIds) {
    const menuItem = await tx.menuItem.findUnique({
      where: { id: mId },
      include: { recipeItems: { include: { inventoryItem: true } } },
    });
    if (!menuItem || !menuItem.isActive) {
      throw createAppError(
        `Sorry! "${menuItem?.name || `Item #${mId}`}" is temporarily unavailable right now.`,
        400,
        'ITEM_UNAVAILABLE',
        { itemName: menuItem?.name || `Item #${mId}` }
      );
    }

    const totalQtyNeeded = qtyByMenuItem.get(mId);

    // Account for pending unconfirmed orders AND pending unconfirmed HELD add-on items
    const pendingAgg = await tx.orderItem.aggregate({
      where: {
        menuItemId: mId,
        OR: [
          { order: { status: { in: ['PENDING', 'PAYMENT_PENDING'] } }, prepStatus: { not: 'CANCELLED' } },
          { prepStatus: 'HELD', paymentStatus: 'PENDING_VERIFICATION' },
        ],
      },
      _sum: { quantity: true },
    });
    const pendingReservedQty = pendingAgg._sum.quantity || 0;
    const rawPreparedStock = Math.max(0, menuItem.stock ?? 0);
    const effectivePreparedStock = Math.max(0, rawPreparedStock - pendingReservedQty);

    const preparedToUse = Math.min(effectivePreparedStock, totalQtyNeeded);
    const cookToOrderQty = totalQtyNeeded - preparedToUse;
    const hasRecipes = menuItem.recipeItems && menuItem.recipeItems.length > 0;

    if (cookToOrderQty > 0) {
      if (!hasRecipes) {
        throw createAppError(
          effectivePreparedStock > 0
            ? `Only ${effectivePreparedStock} portion${effectivePreparedStock > 1 ? 's' : ''} available for "${menuItem.name}".`
            : `Sorry! "${menuItem.name}" is out of stock right now.`,
          400,
          effectivePreparedStock > 0 ? 'INSUFFICIENT_STOCK' : 'ITEM_UNAVAILABLE',
          { itemName: menuItem.name }
        );
      }

      for (const recipe of menuItem.recipeItems) {
        const invItem = recipe.inventoryItem;
        if (!invItem) continue;
        const rawNeeded = recipe.quantity * cookToOrderQty;
        let neededInInvUnit;
        try {
          neededInInvUnit = convertUnit(rawNeeded, recipe.unit, invItem.unit, invItem.packageConversions, invItem.name);
        } catch {
          neededInInvUnit = rawNeeded;
        }
        if ((invItem.stockLevel ?? 0) < neededInInvUnit) {
          throw createAppError(
            `Insufficient stock for "${menuItem.name}".`,
            400,
            'INSUFFICIENT_STOCK',
            { itemName: menuItem.name }
          );
        }
      }
    }

    menuMap.set(mId, menuItem);
  }

  let additionalAmount = 0;
  let hasIncreaseQty = false;
  let hasNewItem = false;
  const pricedLines = [];

  for (const line of merged.values()) {
    const menuItem = menuMap.get(line.menuItemId);
    let resolvedOriginalItemId = line.originalOrderItemId;

    if (resolvedOriginalItemId) {
      const match = existingOrderItems.find((oi) => oi.id === resolvedOriginalItemId && oi.menuItemId === line.menuItemId);
      if (!match) {
        throw createAppError('Referenced original order item not found on this order.', 400, 'INVALID_ORIGINAL_ITEM');
      }
      hasIncreaseQty = true;
    } else {
      hasNewItem = true;
    }

    const lineSubtotal = roundMoney(menuItem.price * line.quantity);
    additionalAmount = roundMoney(additionalAmount + lineSubtotal);
    pricedLines.push({
      menuItemId: menuItem.id,
      nameSnapshot: menuItem.name,
      priceSnapshot: menuItem.price,
      quantity: line.quantity,
      subtotal: lineSubtotal,
      originalOrderItemId: resolvedOriginalItemId,
    });
  }

  const modificationType = hasIncreaseQty && !hasNewItem ? 'INCREASE_QUANTITY' : 'ADD_ITEMS';
  return { pricedLines, additionalAmount, modificationType };
};

/**
 * Ensures the requesting user is authorized to view/modify the target order.
 */
const assertOrderOwnershipOrStaff = (order, user) => {
  const role = String(user?.role || '').toUpperCase();
  if (['ADMIN', 'VENDOR'].includes(role)) return;
  if (role === 'CUSTOMER' && order.userId === user.id) return;
  throw createAppError('You are not authorized to modify this order.', 403, 'FORBIDDEN');
};

/**
 * Creates a pending modification to add new items or increase existing item quantities
 * on an existing active order. Original order items, totals, status, and inventory remain
 * completely untouched until the additional payment is verified/confirmed.
 */
const addItemsToExistingOrder = async (orderId, user, { items, paymentMethod = 'COD', note = null, idempotencyKey = null }) => {
  const numericOrderId = parseInt(orderId, 10);
  if (!Number.isInteger(numericOrderId) || numericOrderId <= 0) {
    throw createAppError('Invalid order ID.', 400, 'INVALID_ORDER_ID');
  }

  const canonicalMethod = canonicalizePaymentMethod(paymentMethod);
  if (!canonicalMethod) {
    throw createAppError('Supported payment methods are COD, Easypaisa, and JazzCash.', 400, 'INVALID_PAYMENT_METHOD');
  }

  const normalizedItems = normalizeRequestedItems(items);

  // Verify global payment availability settings
  let settings = await prisma.paymentSetting.findFirst();
  if (!settings) {
    settings = await prisma.paymentSetting.create({
      data: { codEnabled: true, onlineEnabled: true },
    });
  }
  const isOnline = canonicalMethod !== 'COD';
  if (!settings.codEnabled && !settings.onlineEnabled) {
    throw createAppError("Sorry, we're not accepting order additions right now.", 400, 'KITCHEN_CLOSED');
  }
  if (!isOnline && !settings.codEnabled) {
    throw createAppError('Pay at Counter is currently unavailable. Please choose Online Payment.', 400, 'COD_DISABLED');
  }
  if (isOnline && !settings.onlineEnabled) {
    throw createAppError('Online Payment is currently unavailable. Please choose Pay at Counter.', 400, 'ONLINE_DISABLED');
  }

  const effectiveIdempotencyKey = idempotencyKey && String(idempotencyKey).trim()
    ? String(idempotencyKey).trim().slice(0, 180)
    : `mod-${numericOrderId}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

  return await withDeadlockRetry(async () => {
    return await prisma.$transaction(async (tx) => {
      // Idempotency guard inside DB transaction
      const existingMod = await tx.orderModification.findUnique({
        where: { idempotencyKey: effectiveIdempotencyKey },
        include: { items: true, payments: true },
      });
      if (existingMod) {
        if (existingMod.orderId !== numericOrderId) {
          throw createAppError('Idempotency key already used for a different order.', 422, 'IDEMPOTENCY_KEY_REUSED');
        }
        const existingOrder = await tx.order.findUnique({
          where: { id: numericOrderId },
          include: FULL_ORDER_INCLUDE,
        });
        return {
          alreadyProcessed: true,
          modification: existingMod,
          order: enrichOrder(existingOrder),
          additionalAmount: roundMoney(existingMod.amountDelta || 0),
          createdItems: existingMod.items || [],
        };
      }

      // Row-lock the order for safe concurrent edits
      await tx.$queryRaw`
        SELECT id FROM "Order" WHERE id = ${numericOrderId} FOR UPDATE;
      `;

      const order = await tx.order.findUnique({
        where: { id: numericOrderId },
        include: { orderItems: true },
      });
      if (!order) {
        throw createAppError('Order not found.', 404, 'ORDER_NOT_FOUND');
      }

      assertOrderOwnershipOrStaff(order, user);

      if (!isOrderEditable(order)) {
        throw createAppError(
          `Cannot modify order while it is ${order.status}. Editing is disabled for completed, cancelled, or closed orders.`,
          400,
          'ORDER_NOT_EDITABLE'
        );
      }

      const { pricedLines, additionalAmount, modificationType } = await validateAndPriceItems(
        tx,
        normalizedItems,
        order.orderItems
      );

      if (additionalAmount <= 0) {
        throw createAppError('Additional payable amount must be greater than zero.', 400, 'INVALID_AMOUNT');
      }

      const now = new Date();
      const modification = await tx.orderModification.create({
        data: {
          orderId: order.id,
          type: modificationType,
          status: 'PENDING_PAYMENT',
          paymentMethod: canonicalMethod,
          paymentStatus: 'PENDING_VERIFICATION',
          amountDelta: additionalAmount,
          note: note || `${modificationType === 'INCREASE_QUANTITY' ? 'Quantity increase' : 'Additional items'} requested via ${canonicalMethod}`,
          idempotencyKey: effectiveIdempotencyKey,
          requestedByUserId: user.id,
        },
      });

      const createdItems = [];
      for (const line of pricedLines) {
        const createdItem = await tx.orderItem.create({
          data: {
            orderId: order.id,
            menuItemId: line.menuItemId,
            nameSnapshot: line.nameSnapshot,
            priceSnapshot: line.priceSnapshot,
            quantity: line.quantity,
            subtotal: line.subtotal,
            isAddedAfterOrder: true,
            paymentStatus: 'PENDING_VERIFICATION',
            prepStatus: 'HELD', // Held until additional payment is confirmed
            addedAt: now,
            originalOrderItemId: line.originalOrderItemId,
            modificationId: modification.id,
          },
          include: { menuItem: true },
        });
        createdItems.push(createdItem);
      }

      await tx.orderPayment.create({
        data: {
          orderId: order.id,
          modificationId: modification.id,
          type: 'ADDITIONAL',
          amount: additionalAmount,
          method: canonicalMethod,
          status: 'PENDING_VERIFICATION',
          note: `Pending additional ${canonicalMethod} payment for ${createdItems.length} item line(s).`,
        },
      });

      // Backfill originalTotal if this is the first edit on a legacy order
      const updateOrderData = {
        version: { increment: 1 },
      };
      if (Number(order.originalTotal) === 0 && Number(order.additionalTotal) === 0 && Number(order.refundedTotal) === 0 && Number(order.total) > 0) {
        updateOrderData.originalTotal = roundMoney(order.total);
      }
      await tx.order.update({
        where: { id: order.id },
        data: updateOrderData,
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: order.status,
          changedByUserId: user.id,
          note: `After-order edit #${modification.id}: ${createdItems.map((i) => `${i.quantity}x ${i.nameSnapshot}`).join(', ')} (+Rs. ${additionalAmount.toFixed(2)}, awaiting ${canonicalMethod} payment).`,
        },
      });

      const freshOrder = await tx.order.findUnique({
        where: { id: order.id },
        include: FULL_ORDER_INCLUDE,
      });

      return {
        alreadyProcessed: false,
        modification,
        order: enrichOrder(freshOrder),
        additionalAmount,
        createdItems,
      };
    }, TX_OPTIONS);
  });
};

/**
 * Approves a pending additional payment (Cashier COD verification or PayFast online ITN/return).
 * Atomically releases ONLY the newly paid items to the kitchen, deducts inventory ONLY for
 * those items, updates financial totals, and preserves all original items and timers.
 */
const confirmOrderModificationPayment = async (modificationId, { verifiedByUserId = null, txId = null, sourceNote = 'Additional payment confirmed.' } = {}) => {
  const numericModId = parseInt(modificationId, 10);
  if (!Number.isInteger(numericModId) || numericModId <= 0) {
    throw createAppError('Invalid modification ID.', 400, 'INVALID_MODIFICATION_ID');
  }

  return await withDeadlockRetry(async () => {
    return await prisma.$transaction(async (tx) => {
      const mod = await tx.orderModification.findUnique({
        where: { id: numericModId },
        include: { items: true, payments: true },
      });
      if (!mod) {
        throw createAppError('Order modification not found.', 404, 'MODIFICATION_NOT_FOUND');
      }

      if (mod.status === 'COMPLETED' && ['VERIFIED', 'PAID'].includes(mod.paymentStatus)) {
        const currentOrder = await tx.order.findUnique({
          where: { id: mod.orderId },
          include: FULL_ORDER_INCLUDE,
        });
        return {
          alreadyProcessed: true,
          modification: mod,
          order: enrichOrder(currentOrder),
          addedItems: mod.items || [],
        };
      }

      if (mod.status !== 'PENDING_PAYMENT') {
        throw createAppError(`Cannot confirm modification in status "${mod.status}".`, 400, 'INVALID_MODIFICATION_STATE');
      }

      // Lock parent order
      await tx.$queryRaw`
        SELECT id FROM "Order" WHERE id = ${mod.orderId} FOR UPDATE;
      `;

      const order = await tx.order.findUnique({ where: { id: mod.orderId } });
      if (!order) {
        throw createAppError('Parent order not found.', 404, 'ORDER_NOT_FOUND');
      }
      if (!isOrderEditable(order)) {
        throw createAppError(`Cannot confirm add-on payment for order in status "${order.status}".`, 400, 'ORDER_NOT_EDITABLE');
      }

      const now = new Date();
      const updatedCount = await tx.orderModification.updateMany({
        where: { id: mod.id, status: 'PENDING_PAYMENT' },
        data: {
          status: 'COMPLETED',
          paymentStatus: 'VERIFIED',
          paymentTxId: txId || mod.paymentTxId || undefined,
          approvedByUserId: verifiedByUserId || null,
          completedAt: now,
        },
      });
      if (updatedCount.count === 0) {
        const freshOrder = await tx.order.findUnique({ where: { id: mod.orderId }, include: FULL_ORDER_INCLUDE });
        return { alreadyProcessed: true, modification: mod, order: enrichOrder(freshOrder), addedItems: mod.items || [] };
      }

      const addedItemIds = (mod.items || []).map((i) => i.id);
      if (addedItemIds.length > 0) {
        await tx.orderItem.updateMany({
          where: { id: { in: addedItemIds }, modificationId: mod.id },
          data: {
            paymentStatus: 'PAID',
            prepStatus: 'PENDING',
            kitchenReleasedAt: now,
          },
        });
      }

      // Deduct inventory ONLY for the newly confirmed items (idempotent)
      const invResult = await deductInventoryForOrderItems(order.id, addedItemIds, verifiedByUserId, tx);

      // Update Order totals WITHOUT modifying order.createdAt or existing items' prep statuses
      const effectiveOriginalTotal = getEffectiveOriginalTotal(order);
      const nextAdditionalTotal = roundMoney(Number(order.additionalTotal || 0) + Number(mod.amountDelta || 0));
      const nextRefundedTotal = roundMoney(Number(order.refundedTotal || 0));
      const nextTotal = roundMoney(Math.max(0, effectiveOriginalTotal + nextAdditionalTotal - nextRefundedTotal));

      // If parent order had already been marked READY and new items just arrived,
      // move order back to PREPARING ONLY if it was READY so kitchen doesn't miss cooking them.
      // Never reset CREATED_AT or existing items' prepStatus/prepStartedAt!
      const nextOrderStatus = order.status === 'READY' ? 'PREPARING' : order.status;

      await tx.order.update({
        where: { id: order.id },
        data: {
          originalTotal: effectiveOriginalTotal,
          additionalTotal: nextAdditionalTotal,
          subtotal: nextTotal,
          total: nextTotal,
          status: nextOrderStatus,
          version: { increment: 1 },
        },
      });

      // Update OrderPayment ledger
      const existingPayment = (mod.payments || [])[0];
      if (existingPayment) {
        await tx.orderPayment.update({
          where: { id: existingPayment.id },
          data: {
            status: 'VERIFIED',
            txId: txId || existingPayment.txId || undefined,
            verifiedByUserId: verifiedByUserId || null,
            note: sourceNote,
          },
        });
      } else {
        await tx.orderPayment.create({
          data: {
            orderId: order.id,
            modificationId: mod.id,
            type: 'ADDITIONAL',
            amount: roundMoney(mod.amountDelta || 0),
            method: mod.paymentMethod || order.paymentMethod || 'COD',
            status: 'VERIFIED',
            txId: txId || null,
            verifiedByUserId: verifiedByUserId || null,
            note: sourceNote,
          },
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: nextOrderStatus,
          changedByUserId: verifiedByUserId || null,
          note: `Add-on #${mod.id} paid (+Rs. ${Number(mod.amountDelta || 0).toFixed(2)}) & released to kitchen. ${sourceNote}`,
        },
      });

      const freshOrder = await tx.order.findUnique({
        where: { id: order.id },
        include: FULL_ORDER_INCLUDE,
      });
      const updatedMod = await tx.orderModification.findUnique({
        where: { id: mod.id },
        include: { items: true, payments: true },
      });

      return {
        alreadyProcessed: false,
        modification: updatedMod,
        order: enrichOrder(freshOrder),
        addedItems: (freshOrder?.orderItems || []).filter((i) => addedItemIds.includes(i.id)),
        inventoryItemsToEmit: invResult.itemsToEmit || [],
      };
    }, TX_OPTIONS);
  });
};

/**
 * Marks a pending modification as FAILED or CANCELLED without altering the original
 * order, original items, original totals, or inventory.
 */
const failOrderModificationPayment = async (modificationId, { verifiedByUserId = null, status = 'FAILED', reason = 'Additional payment failed or was cancelled.' } = {}) => {
  const numericModId = parseInt(modificationId, 10);
  if (!Number.isInteger(numericModId) || numericModId <= 0) {
    throw createAppError('Invalid modification ID.', 400, 'INVALID_MODIFICATION_ID');
  }
  const finalStatus = status === 'CANCELLED' ? 'CANCELLED' : 'FAILED';

  return await withDeadlockRetry(async () => {
    return await prisma.$transaction(async (tx) => {
      const mod = await tx.orderModification.findUnique({
        where: { id: numericModId },
        include: { items: true, payments: true },
      });
      if (!mod) {
        throw createAppError('Order modification not found.', 404, 'MODIFICATION_NOT_FOUND');
      }

      if (['FAILED', 'CANCELLED'].includes(mod.status)) {
        const currentOrder = await tx.order.findUnique({ where: { id: mod.orderId }, include: FULL_ORDER_INCLUDE });
        return { alreadyProcessed: true, modification: mod, order: enrichOrder(currentOrder) };
      }

      if (mod.status === 'COMPLETED') {
        throw createAppError('Cannot fail a modification that is already paid and completed.', 400, 'ALREADY_PAID');
      }

      const now = new Date();
      const updated = await tx.orderModification.updateMany({
        where: { id: mod.id, status: 'PENDING_PAYMENT' },
        data: {
          status: finalStatus,
          paymentStatus: 'FAILED',
          approvedByUserId: verifiedByUserId || null,
          note: reason,
          completedAt: now,
        },
      });
      if (updated.count === 0) {
        const currentOrder = await tx.order.findUnique({ where: { id: mod.orderId }, include: FULL_ORDER_INCLUDE });
        return { alreadyProcessed: true, modification: mod, order: enrichOrder(currentOrder) };
      }

      const addedItemIds = (mod.items || []).map((i) => i.id);
      if (addedItemIds.length > 0) {
        await tx.orderItem.updateMany({
          where: { id: { in: addedItemIds }, modificationId: mod.id },
          data: {
            paymentStatus: 'FAILED',
            prepStatus: 'CANCELLED',
            cancelledAt: now,
          },
        });
      }

      if (mod.payments?.length > 0) {
        await tx.orderPayment.updateMany({
          where: { modificationId: mod.id },
          data: { status: 'FAILED', note: reason },
        });
      }

      // Parent order totals, status, and original items remain completely UNTOUCHED!
      const parentOrder = await tx.order.findUnique({ where: { id: mod.orderId }, select: { status: true } });
      await tx.orderStatusHistory.create({
        data: {
          orderId: mod.orderId,
          previousStatus: parentOrder?.status || null,
          newStatus: parentOrder?.status || 'PENDING',
          changedByUserId: verifiedByUserId || null,
          note: `Add-on #${mod.id} ${finalStatus.toLowerCase()}: ${reason}. Original order unchanged.`,
        },
      });

      const freshOrder = await tx.order.findUnique({ where: { id: mod.orderId }, include: FULL_ORDER_INCLUDE });
      const updatedMod = await tx.orderModification.findUnique({ where: { id: mod.id }, include: { items: true, payments: true } });

      return {
        alreadyProcessed: false,
        modification: updatedMod,
        order: enrichOrder(freshOrder),
      };
    }, TX_OPTIONS);
  });
};

/**
 * Customer submits an individual item cancellation request (cannot directly delete kitchen items).
 */
const submitItemCancellationRequest = async (orderId, orderItemId, user, { reason = '' } = {}) => {
  const numericOrderId = parseInt(orderId, 10);
  const numericItemId = parseInt(orderItemId, 10);
  if (!Number.isInteger(numericOrderId) || !Number.isInteger(numericItemId)) {
    throw createAppError('Invalid order ID or item ID.', 400, 'INVALID_ID');
  }

  return await withDeadlockRetry(async () => {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "Order" WHERE id = ${numericOrderId} FOR UPDATE;
      `;

      const order = await tx.order.findUnique({
        where: { id: numericOrderId },
        include: {
          orderItems: true,
        },
      });
      if (!order) {
        throw createAppError('Order not found.', 404, 'ORDER_NOT_FOUND');
      }

      assertOrderOwnershipOrStaff(order, user);

      if (!isOrderEditable(order)) {
        throw createAppError(
          `Cannot request item cancellation while order is ${order.status}.`,
          400,
          'ORDER_NOT_EDITABLE'
        );
      }

      const item = order.orderItems.find((oi) => oi.id === numericItemId);
      if (!item) {
        throw createAppError('Order item not found on this order.', 404, 'ITEM_NOT_FOUND');
      }

      if (NON_CANCELLABLE_ITEM_PREP_STATUSES.has(String(item.prepStatus || '').toUpperCase())) {
        throw createAppError(
          `Cannot cancel "${item.nameSnapshot}" because it is already ${item.prepStatus}.`,
          400,
          'ITEM_NOT_CANCELLABLE'
        );
      }

      const existingPending = await tx.itemCancellationRequest.findFirst({
        where: { orderId: order.id, orderItemId: item.id, status: 'PENDING' },
      });
      if (existingPending) {
        throw createAppError(
          `A cancellation request for "${item.nameSnapshot}" is already pending kitchen review.`,
          409,
          'DUPLICATE_CANCELLATION_REQUEST'
        );
      }

      const isPaid = ['PAID', 'VERIFIED'].includes(String(item.paymentStatus || '').toUpperCase());
      const estimatedRefund = isPaid ? roundMoney(item.subtotal) : 0;

      const mod = await tx.orderModification.create({
        data: {
          orderId: order.id,
          type: 'CANCEL_ITEM_REQUEST',
          status: 'PENDING_REVIEW',
          paymentStatus: isPaid ? 'REFUND_PENDING' : 'NOT_REQUIRED',
          amountDelta: -estimatedRefund,
          note: reason ? `Cancellation requested for ${item.quantity}x ${item.nameSnapshot}: ${reason}` : `Cancellation requested for ${item.quantity}x ${item.nameSnapshot}`,
          requestedByUserId: user.id,
        },
      });

      const cancelRequest = await tx.itemCancellationRequest.create({
        data: {
          orderId: order.id,
          orderItemId: item.id,
          modificationId: mod.id,
          status: 'PENDING',
          reason: String(reason || '').trim().slice(0, 500) || null,
          refundAmount: estimatedRefund,
          refundMethod: order.paymentMethod || 'COD',
          refundStatus: isPaid ? 'REFUND_PENDING' : 'NOT_REQUIRED',
          restoreInventory: item.prepStatus !== 'PREPARING',
          ingredientsConsumed: item.prepStatus === 'PREPARING',
          requestedByUserId: user.id,
        },
        include: {
          orderItem: true,
          requestedByUser: { select: { id: true, name: true, role: true } },
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: order.status,
          changedByUserId: user.id,
          note: `Cancellation requested for ${item.quantity}x ${item.nameSnapshot}${reason ? ` (${reason})` : ''}.`,
        },
      });

      const freshOrder = await tx.order.findUnique({ where: { id: order.id }, include: FULL_ORDER_INCLUDE });
      return {
        cancellationRequest: cancelRequest,
        modification: mod,
        order: enrichOrder(freshOrder),
      };
    }, TX_OPTIONS);
  });
};

/**
 * Kitchen/Cashier/Admin approves or rejects an individual item cancellation request.
 */
const decideItemCancellationRequest = async (orderId, requestId, staffUser, { approve, decisionNote = '', ingredientsConsumed } = {}) => {
  const numericOrderId = parseInt(orderId, 10);
  const numericReqId = parseInt(requestId, 10);
  if (!Number.isInteger(numericOrderId) || !Number.isInteger(numericReqId)) {
    throw createAppError('Invalid order ID or request ID.', 400, 'INVALID_ID');
  }
  if (typeof approve !== 'boolean') {
    throw createAppError('Approval decision (approve: true/false) is required.', 400, 'INVALID_DECISION');
  }

  return await withDeadlockRetry(async () => {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "Order" WHERE id = ${numericOrderId} FOR UPDATE;
      `;

      const cancelReq = await tx.itemCancellationRequest.findFirst({
        where: { id: numericReqId, orderId: numericOrderId },
        include: {
          orderItem: true,
          modification: true,
        },
      });
      if (!cancelReq) {
        throw createAppError('Cancellation request not found.', 404, 'REQUEST_NOT_FOUND');
      }

      // Idempotent replay protection
      if (cancelReq.status !== 'PENDING') {
        const currentOrder = await tx.order.findUnique({ where: { id: numericOrderId }, include: FULL_ORDER_INCLUDE });
        return {
          alreadyProcessed: true,
          cancellationRequest: cancelReq,
          order: enrichOrder(currentOrder),
          inventoryItemsToEmit: [],
        };
      }

      const order = await tx.order.findUnique({
        where: { id: numericOrderId },
        include: { orderItems: true },
      });
      if (!order) {
        throw createAppError('Order not found.', 404, 'ORDER_NOT_FOUND');
      }

      const orderItem = cancelReq.orderItem;
      const now = new Date();
      const noteText = String(decisionNote || '').trim().slice(0, 500) || null;

      if (!approve) {
        const updatedReq = await tx.itemCancellationRequest.update({
          where: { id: cancelReq.id },
          data: {
            status: 'REJECTED',
            decisionNote: noteText || 'Request rejected by kitchen.',
            reviewedByUserId: staffUser.id,
            reviewedAt: now,
          },
          include: {
            orderItem: true,
            requestedByUser: { select: { id: true, name: true, role: true } },
            reviewedByUser: { select: { id: true, name: true, role: true } },
          },
        });

        if (cancelReq.modificationId) {
          await tx.orderModification.update({
            where: { id: cancelReq.modificationId },
            data: {
              type: 'CANCEL_ITEM_REJECTED',
              status: 'REJECTED',
              paymentStatus: 'NOT_REQUIRED',
              amountDelta: 0,
              approvedByUserId: staffUser.id,
              note: noteText || `Cancellation rejected for ${orderItem.nameSnapshot}.`,
              completedAt: now,
            },
          });
        }

        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            previousStatus: order.status,
            newStatus: order.status,
            changedByUserId: staffUser.id,
            note: `Cancellation REJECTED for ${orderItem.quantity}x ${orderItem.nameSnapshot}${noteText ? `: ${noteText}` : ''}.`,
          },
        });

        const freshOrder = await tx.order.findUnique({ where: { id: order.id }, include: FULL_ORDER_INCLUDE });
        return {
          alreadyProcessed: false,
          cancellationRequest: updatedReq,
          order: enrichOrder(freshOrder),
          inventoryItemsToEmit: [],
        };
      }

      // APPROVE path: prevent cancelling prepared/ready/served/cancelled items
      if (NON_CANCELLABLE_ITEM_PREP_STATUSES.has(String(orderItem.prepStatus || '').toUpperCase())) {
        throw createAppError(
          `Cannot approve cancellation: "${orderItem.nameSnapshot}" is already ${orderItem.prepStatus}.`,
          400,
          'ITEM_NOT_CANCELLABLE'
        );
      }

      // Determine whether ingredients were consumed:
      // - If caller explicitly passed ingredientsConsumed boolean, honor it.
      // - Otherwise: PENDING / HELD -> not consumed (restore stock); PREPARING -> assume consumed (do NOT restore).
      const isConsumed = typeof ingredientsConsumed === 'boolean'
        ? ingredientsConsumed
        : orderItem.prepStatus === 'PREPARING';
      const shouldRestoreInventory = !isConsumed;

      // Determine original payment method & txId for this item (if added item, check its modification)
      let itemPaymentMethod = order.paymentMethod || 'COD';
      let originalTxId = order.paymentTxId || null;
      if (orderItem.modificationId) {
        const addMod = await tx.orderModification.findUnique({
          where: { id: orderItem.modificationId },
          select: { paymentMethod: true, paymentTxId: true },
        });
        if (addMod?.paymentMethod) itemPaymentMethod = addMod.paymentMethod;
        if (addMod?.paymentTxId) originalTxId = addMod.paymentTxId;
      }

      const wasPaid = ['PAID', 'VERIFIED'].includes(String(orderItem.paymentStatus || '').toUpperCase())
        || ['PAID', 'PREPARING', 'READY', 'COMPLETED'].includes(String(order.status || '').toUpperCase()) && orderItem.paymentStatus !== 'PENDING_VERIFICATION' && orderItem.paymentStatus !== 'FAILED';
      const refundAmount = wasPaid ? roundMoney(orderItem.subtotal) : 0;

      const refundInfo = buildRefundAdjustment({
        method: itemPaymentMethod,
        originalTxId,
        amount: refundAmount,
        orderNumber: order.orderNumber,
      });

      // Cancel item
      await tx.orderItem.update({
        where: { id: orderItem.id },
        data: {
          prepStatus: 'CANCELLED',
          paymentStatus: wasPaid ? 'REFUNDED' : 'CANCELLED',
          cancelledAt: now,
        },
      });

      // Restore inventory ONLY when ingredients have NOT been consumed and item was previously deducted
      let inventoryItemsToEmit = [];
      if (shouldRestoreInventory && orderItem.inventoryDeductedAt) {
        const restoreResult = await restoreInventoryForOrderItem(
          order.id,
          orderItem.id,
          staffUser.id,
          `Approved item cancellation (${orderItem.nameSnapshot})`,
          tx
        );
        inventoryItemsToEmit = restoreResult.itemsToEmit || [];
      }

      // If this cancelled item belonged to a pending unconfirmed addition, update that modification if all its items are cancelled
      if (orderItem.modificationId && orderItem.prepStatus === 'HELD') {
        const siblingsRemaining = await tx.orderItem.count({
          where: { modificationId: orderItem.modificationId, prepStatus: { not: 'CANCELLED' } },
        });
        if (siblingsRemaining === 0) {
          await tx.orderModification.updateMany({
            where: { id: orderItem.modificationId, status: 'PENDING_PAYMENT' },
            data: { status: 'CANCELLED', paymentStatus: 'FAILED', completedAt: now },
          });
        }
      }

      // Update order financial totals (subtract cancelled item subtotal even if UNPAID, unless it was a HELD unconfirmed addition)
      const effectiveOriginalTotal = getEffectiveOriginalTotal(order);
      const nextAdditionalTotal = roundMoney(order.additionalTotal || 0);
      const isHeldAddition = Boolean(orderItem.modificationId && orderItem.prepStatus === 'HELD');
      const totalDeduction = refundAmount > 0 ? refundAmount : (isHeldAddition ? 0 : roundMoney(orderItem.subtotal || 0));
      const nextRefundedTotal = roundMoney(Number(order.refundedTotal || 0) + totalDeduction);
      const nextTotal = roundMoney(Math.max(0, effectiveOriginalTotal + nextAdditionalTotal - nextRefundedTotal));

      // Check if all items in order are now cancelled
      const remainingActiveCount = await tx.orderItem.count({
        where: { orderId: order.id, prepStatus: { not: 'CANCELLED' } },
      });
      const nextOrderStatus = remainingActiveCount === 0 ? 'CANCELLED' : order.status;

      await tx.order.update({
        where: { id: order.id },
        data: {
          originalTotal: effectiveOriginalTotal,
          additionalTotal: nextAdditionalTotal,
          refundedTotal: nextRefundedTotal,
          subtotal: nextTotal,
          total: nextTotal,
          status: nextOrderStatus,
          ...(nextOrderStatus === 'CANCELLED' && nextRefundedTotal > 0 ? { paymentStatus: 'REFUNDED' } : {}),
          version: { increment: 1 },
        },
      });

      if (refundAmount > 0) {
        await tx.orderPayment.create({
          data: {
            orderId: order.id,
            modificationId: cancelReq.modificationId || null,
            type: 'REFUND',
            amount: refundAmount,
            method: refundInfo.refundMethod,
            status: refundInfo.refundStatus,
            originalTxId: refundInfo.referenceTxId,
            note: refundInfo.note,
            verifiedByUserId: staffUser.id,
          },
        });
      }

      const updatedReq = await tx.itemCancellationRequest.update({
        where: { id: cancelReq.id },
        data: {
          status: 'APPROVED',
          decisionNote: noteText || 'Approved by kitchen.',
          refundAmount,
          refundMethod: refundInfo.refundMethod,
          refundStatus: refundInfo.refundStatus,
          restoreInventory: shouldRestoreInventory,
          ingredientsConsumed: isConsumed,
          reviewedByUserId: staffUser.id,
          reviewedAt: now,
        },
        include: {
          orderItem: true,
          requestedByUser: { select: { id: true, name: true, role: true } },
          reviewedByUser: { select: { id: true, name: true, role: true } },
        },
      });

      if (cancelReq.modificationId) {
        await tx.orderModification.update({
          where: { id: cancelReq.modificationId },
          data: {
            type: 'CANCEL_ITEM_APPROVED',
            status: 'APPROVED',
            paymentStatus: refundInfo.refundStatus,
            amountDelta: -refundAmount,
            approvedByUserId: staffUser.id,
            note: `${noteText || 'Approved by kitchen.'}${shouldRestoreInventory ? ' (Inventory restored)' : ' (Ingredients consumed - stock not restored)'}`,
            completedAt: now,
          },
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: nextOrderStatus,
          changedByUserId: staffUser.id,
          note: `Cancellation APPROVED for ${orderItem.quantity}x ${orderItem.nameSnapshot}. Refund: Rs. ${refundAmount.toFixed(2)} (${refundInfo.refundStatus}). ${shouldRestoreInventory ? 'Inventory restored.' : 'Ingredients consumed; inventory not restored.'}`,
        },
      });

      const freshOrder = await tx.order.findUnique({ where: { id: order.id }, include: FULL_ORDER_INCLUDE });
      return {
        alreadyProcessed: false,
        cancellationRequest: updatedReq,
        order: enrichOrder(freshOrder),
        inventoryItemsToEmit,
      };
    }, TX_OPTIONS);
  });
};

/**
 * Updates preparation status for an individual item without resetting timers or
 * affecting other items' preparation statuses.
 */
const updateOrderItemPrepStatus = async (orderId, orderItemId, staffUser, nextPrepStatus) => {
  const numericOrderId = parseInt(orderId, 10);
  const numericItemId = parseInt(orderItemId, 10);
  const target = String(nextPrepStatus || '').trim().toUpperCase();
  if (!['PENDING', 'PREPARING', 'READY', 'SERVED'].includes(target)) {
    throw createAppError('Invalid item preparation status. Allowed: PENDING, PREPARING, READY, SERVED.', 400, 'INVALID_PREP_STATUS');
  }

  return await withDeadlockRetry(async () => {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "Order" WHERE id = ${numericOrderId} FOR UPDATE;
      `;

      const order = await tx.order.findUnique({
        where: { id: numericOrderId },
        include: { orderItems: true },
      });
      if (!order) throw createAppError('Order not found.', 404, 'ORDER_NOT_FOUND');

      const item = order.orderItems.find((oi) => oi.id === numericItemId);
      if (!item) throw createAppError('Order item not found.', 404, 'ITEM_NOT_FOUND');

      if (item.prepStatus === 'HELD') {
        throw createAppError('Cannot start preparing an unpaid item that has not been released to the kitchen.', 400, 'ITEM_HELD');
      }
      if (item.prepStatus === 'CANCELLED') {
        throw createAppError('Cannot update preparation status of a cancelled item.', 400, 'ITEM_CANCELLED');
      }

      if (item.prepStatus === target) {
        const freshOrder = await tx.order.findUnique({ where: { id: order.id }, include: FULL_ORDER_INCLUDE });
        return { order: enrichOrder(freshOrder), item };
      }

      const now = new Date();
      const updateItemData = { prepStatus: target };
      // Preserve existing preparation timer! Only set prepStartedAt if never set.
      if (target === 'PREPARING' && !item.prepStartedAt) {
        updateItemData.prepStartedAt = now;
      }
      if (target === 'READY' && !item.readyAt) {
        updateItemData.readyAt = now;
      }
      if (target === 'SERVED' && !item.servedAt) {
        updateItemData.servedAt = now;
      }

      const updatedItem = await tx.orderItem.update({
        where: { id: item.id },
        data: updateItemData,
      });

      // Evaluate parent order status progression without ever regressing or resetting timers
      const allActiveReleased = await tx.orderItem.findMany({
        where: {
          orderId: order.id,
          prepStatus: { notIn: ['CANCELLED', 'HELD'] },
        },
        select: { prepStatus: true },
      });

      let nextOrderStatus = order.status;
      if (order.status === 'PAID' && target === 'PREPARING') {
        nextOrderStatus = 'PREPARING';
      } else if (
        ['PAID', 'PREPARING'].includes(order.status) &&
        allActiveReleased.length > 0 &&
        allActiveReleased.every((oi) => ['READY', 'SERVED'].includes(oi.prepStatus))
      ) {
        nextOrderStatus = 'READY';
      }

      if (nextOrderStatus !== order.status) {
        await tx.order.update({
          where: { id: order.id },
          data: { status: nextOrderStatus, version: { increment: 1 } },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            previousStatus: order.status,
            newStatus: nextOrderStatus,
            changedByUserId: staffUser.id,
            note: `Item "${item.nameSnapshot}" marked ${target}.`,
          },
        });
      }

      const freshOrder = await tx.order.findUnique({ where: { id: order.id }, include: FULL_ORDER_INCLUDE });
      return { order: enrichOrder(freshOrder), item: updatedItem };
    }, TX_OPTIONS);
  });
};

module.exports = {
  FULL_ORDER_INCLUDE,
  TERMINAL_ORDER_STATUSES,
  NON_CANCELLABLE_ITEM_PREP_STATUSES,
  isOrderEditable,
  getEffectiveOriginalTotal,
  enrichOrder,
  canonicalizePaymentMethod,
  addItemsToExistingOrder,
  confirmOrderModificationPayment,
  failOrderModificationPayment,
  submitItemCancellationRequest,
  decideItemCancellationRequest,
  updateOrderItemPrepStatus,
};
