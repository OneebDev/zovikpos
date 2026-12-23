const { prisma } = require('../config/db');
const {
  emitToUser,
  emitToKitchen,
  emitToVendor,
  emitToAdmin,
} = require('../sockets/socket');
const { logAudit } = require('../middleware/auditMiddleware');
const { recalculateOrderETA } = require('../services/etaService');
const { clearDashboardStatsCache } = require('./adminController');
const {
  FULL_ORDER_INCLUDE,
  enrichOrder,
  addItemsToExistingOrder,
  confirmOrderModificationPayment,
  failOrderModificationPayment,
  submitItemCancellationRequest,
  decideItemCancellationRequest,
  updateOrderItemPrepStatus,
} = require('../services/orderModificationService');

const broadcastOrderSync = (order, { eventName = null, eventPayload = null, includeKitchen = true, analyticsChanged = false } = {}) => {
  if (!order) return;
  emitToUser(order.userId, 'order:update', order);
  emitToVendor('order:update', order);
  emitToAdmin('order:update', order);
  if (includeKitchen) {
    emitToKitchen('order:update', order);
  }
  if (eventName && eventPayload) {
    emitToUser(order.userId, eventName, eventPayload);
    emitToVendor(eventName, eventPayload);
    emitToAdmin(eventName, eventPayload);
    if (includeKitchen) {
      emitToKitchen(eventName, eventPayload);
    }
  }
  if (analyticsChanged) {
    const payload = { orderId: order.id, orderNumber: order.orderNumber, total: order.total, refundedTotal: order.refundedTotal, additionalTotal: order.additionalTotal };
    emitToAdmin('analytics:update', payload);
    emitToVendor('analytics:update', payload);
  }
};

const emitInventoryUpdates = (items = []) => {
  if (!Array.isArray(items) || items.length === 0) return;
  setImmediate(() => {
    for (const item of items) {
      emitToAdmin('inventory:update', item);
      emitToVendor('inventory:update', item);
    }
  });
};

const refreshOrderEtaSafe = async (orderId) => {
  try {
    await recalculateOrderETA(orderId);
    const updated = await prisma.order.findUnique({
      where: { id: parseInt(orderId, 10) },
      include: FULL_ORDER_INCLUDE,
    });
    return updated ? enrichOrder(updated) : null;
  } catch (err) {
    console.warn('[OrderEdit] ETA recalculation warning:', err.message);
    return null;
  }
};

/**
 * POST /api/orders/:id/modifications
 * Add new items or increase existing item quantities on an active order.
 */
const createModification = async (req, res) => {
  try {
    const idempotencyKey = req.get('Idempotency-Key') || req.body?.idempotencyKey || null;
    const { items, paymentMethod = 'COD', note } = req.body;

    const result = await addItemsToExistingOrder(req.params.id, req.user, {
      items,
      paymentMethod,
      note,
      idempotencyKey,
    });

    if (!result.alreadyProcessed) {
      const isCash = result.modification.paymentMethod === 'COD';
      const modPayload = {
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        modification: result.modification,
        additionalAmount: result.additionalAmount,
        addedItems: result.createdItems,
      };

      // Do NOT send unpaid/held items to kitchen yet!
      broadcastOrderSync(result.order, {
        eventName: 'order:modification',
        eventPayload: modPayload,
        includeKitchen: false,
      });

      if (isCash) {
        emitToVendor('payment:verify', result.order);
        emitToAdmin('payment:verify', result.order);
      }

      logAudit({
        userId: req.user.id,
        action: 'ORDER_MODIFICATION_CREATED',
        entity: 'Order',
        entityId: String(result.order.id),
        newValue: {
          modificationId: result.modification.id,
          type: result.modification.type,
          paymentMethod: result.modification.paymentMethod,
          additionalAmount: result.additionalAmount,
          itemCount: result.createdItems.length,
        },
        req,
      }).catch((err) => console.error('[Audit Log Error]', err.message));
    }

    return res.status(result.alreadyProcessed ? 200 : 201).json({
      message: result.alreadyProcessed
        ? 'Modification request already recorded.'
        : (result.modification.paymentMethod === 'COD'
          ? 'Additional items submitted! Please pay at the counter for cashier verification.'
          : 'Additional items reserved. Complete online payment to send them to the kitchen.'),
      alreadyProcessed: result.alreadyProcessed,
      modification: result.modification,
      additionalAmount: result.additionalAmount,
      order: result.order,
    });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('Create order modification error:', error);
    return res.status(status).json({
      error: error.message || 'Failed to modify order.',
      code: error.code,
      itemName: error.itemName,
    });
  }
};

/**
 * PUT /api/orders/:id/modifications/:modificationId/verify
 * Cashier/Admin approves or rejects pending additional cash/manual payment.
 */
const verifyModificationPayment = async (req, res) => {
  try {
    const { id, modificationId } = req.params;
    const { approve, reason } = req.body;

    if (typeof approve !== 'boolean') {
      return res.status(400).json({ error: 'Approval status (approve: true/false) is required.' });
    }

    const existingMod = await prisma.orderModification.findUnique({
      where: { id: parseInt(modificationId, 10) },
      select: { id: true, orderId: true },
    });
    if (!existingMod || existingMod.orderId !== parseInt(id, 10)) {
      return res.status(404).json({ error: 'Order modification not found for this order.' });
    }

    if (!approve) {
      const failResult = await failOrderModificationPayment(modificationId, {
        verifiedByUserId: req.user.id,
        status: 'REJECTED' === req.body.status ? 'CANCELLED' : 'FAILED',
        reason: reason || 'Additional payment rejected by cashier.',
      });

      broadcastOrderSync(failResult.order, {
        eventName: 'order:modification',
        eventPayload: {
          orderId: failResult.order.id,
          orderNumber: failResult.order.orderNumber,
          modification: failResult.modification,
          failed: true,
        },
        includeKitchen: false,
      });

      clearDashboardStatsCache();
      return res.json({
        message: 'Additional payment rejected. Original order remains unaffected.',
        modification: failResult.modification,
        order: failResult.order,
      });
    }

    const confirmResult = await confirmOrderModificationPayment(modificationId, {
      verifiedByUserId: req.user.id,
      sourceNote: reason || 'Additional cash payment verified by cashier.',
    });

    emitInventoryUpdates(confirmResult.inventoryItemsToEmit);

    let finalOrder = confirmResult.order;
    if (!confirmResult.alreadyProcessed) {
      const etaRefreshed = await refreshOrderEtaSafe(finalOrder.id);
      if (etaRefreshed) finalOrder = etaRefreshed;

      const addedPayload = {
        orderId: finalOrder.id,
        orderNumber: finalOrder.orderNumber,
        modification: confirmResult.modification,
        addedItems: confirmResult.addedItems,
        addedAt: confirmResult.modification.completedAt || new Date().toISOString(),
      };

      // Release ONLY newly confirmed items to kitchen (never emit order:new to avoid duplicate cards!)
      broadcastOrderSync(finalOrder, {
        eventName: 'order:items_added',
        eventPayload: addedPayload,
        includeKitchen: true,
        analyticsChanged: true,
      });

      logAudit({
        userId: req.user.id,
        action: 'ORDER_MODIFICATION_VERIFIED',
        entity: 'Order',
        entityId: String(finalOrder.id),
        newValue: {
          modificationId: confirmResult.modification.id,
          additionalAmount: confirmResult.modification.amountDelta,
          addedItemCount: confirmResult.addedItems.length,
        },
        req,
      }).catch((err) => console.error('[Audit Log Error]', err.message));
    }

    clearDashboardStatsCache();

    return res.json({
      message: confirmResult.alreadyProcessed
        ? 'Additional payment was already verified.'
        : 'Additional payment verified and newly added items sent to kitchen.',
      alreadyProcessed: confirmResult.alreadyProcessed,
      modification: confirmResult.modification,
      order: finalOrder,
    });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('Verify modification payment error:', error);
    return res.status(status).json({ error: error.message || 'Failed to verify additional payment.', code: error.code });
  }
};

/**
 * POST /api/orders/:id/items/:itemId/cancel-request
 * Customer submits an individual item cancellation request.
 */
const requestItemCancellation = async (req, res) => {
  try {
    const { id, itemId } = req.params;
    const { reason } = req.body || {};

    const result = await submitItemCancellationRequest(id, itemId, req.user, { reason });

    broadcastOrderSync(result.order, {
      eventName: 'order:cancellation_request',
      eventPayload: {
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        cancellationRequest: result.cancellationRequest,
      },
      includeKitchen: true,
    });

    logAudit({
      userId: req.user.id,
      action: 'ITEM_CANCELLATION_REQUESTED',
      entity: 'Order',
      entityId: String(result.order.id),
      newValue: {
        requestId: result.cancellationRequest.id,
        orderItemId: parseInt(itemId, 10),
        reason: reason || null,
      },
      req,
    }).catch((err) => console.error('[Audit Log Error]', err.message));

    return res.status(201).json({
      message: 'Item cancellation request sent to the kitchen for review.',
      cancellationRequest: result.cancellationRequest,
      order: result.order,
    });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('Request item cancellation error:', error);
    return res.status(status).json({ error: error.message || 'Failed to submit cancellation request.', code: error.code });
  }
};

/**
 * PUT /api/orders/:id/cancellation-requests/:requestId/decision
 * Kitchen/Cashier/Admin accepts or rejects a customer's item cancellation request.
 */
const handleCancellationDecision = async (req, res) => {
  try {
    const { id, requestId } = req.params;
    const { approve, decisionNote, ingredientsConsumed } = req.body || {};

    const result = await decideItemCancellationRequest(id, requestId, req.user, {
      approve,
      decisionNote,
      ingredientsConsumed,
    });

    emitInventoryUpdates(result.inventoryItemsToEmit);

    let finalOrder = result.order;
    if (!result.alreadyProcessed && approve && finalOrder.status !== 'CANCELLED') {
      const etaRefreshed = await refreshOrderEtaSafe(finalOrder.id);
      if (etaRefreshed) finalOrder = etaRefreshed;
    }

    if (!result.alreadyProcessed) {
      broadcastOrderSync(finalOrder, {
        eventName: 'order:cancellation_decision',
        eventPayload: {
          orderId: finalOrder.id,
          orderNumber: finalOrder.orderNumber,
          cancellationRequest: result.cancellationRequest,
          approved: approve,
        },
        includeKitchen: true,
        analyticsChanged: Boolean(approve && result.cancellationRequest.refundAmount > 0),
      });

      logAudit({
        userId: req.user.id,
        action: approve ? 'ITEM_CANCELLATION_APPROVED' : 'ITEM_CANCELLATION_REJECTED',
        entity: 'Order',
        entityId: String(finalOrder.id),
        newValue: {
          requestId: result.cancellationRequest.id,
          orderItemId: result.cancellationRequest.orderItemId,
          refundAmount: result.cancellationRequest.refundAmount,
          refundStatus: result.cancellationRequest.refundStatus,
          restoreInventory: result.cancellationRequest.restoreInventory,
        },
        req,
      }).catch((err) => console.error('[Audit Log Error]', err.message));
    }

    clearDashboardStatsCache();

    return res.json({
      message: result.alreadyProcessed
        ? 'This cancellation request has already been processed.'
        : (approve
          ? 'Cancellation request approved.'
          : 'Cancellation request rejected.'),
      alreadyProcessed: result.alreadyProcessed,
      cancellationRequest: result.cancellationRequest,
      order: finalOrder,
    });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('Handle cancellation decision error:', error);
    return res.status(status).json({ error: error.message || 'Failed to process cancellation decision.', code: error.code });
  }
};

/**
 * PUT /api/orders/:id/items/:itemId/status
 * Kitchen updates individual item preparation status without resetting existing timers.
 */
const updateItemPrepStatus = async (req, res) => {
  try {
    const { id, itemId } = req.params;
    const { prepStatus } = req.body || {};

    const result = await updateOrderItemPrepStatus(id, itemId, req.user, prepStatus);

    broadcastOrderSync(result.order, {
      eventName: 'order:item_status',
      eventPayload: {
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        itemId: result.item.id,
        prepStatus: result.item.prepStatus,
      },
      includeKitchen: true,
    });

    return res.json({
      message: `Item preparation status updated to ${result.item.prepStatus}.`,
      item: result.item,
      order: result.order,
    });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('Update item prep status error:', error);
    return res.status(status).json({ error: error.message || 'Failed to update item preparation status.', code: error.code });
  }
};

/**
 * GET /api/orders/:id/history
 * Returns complete modification and payment ledger history for an order.
 */
const getOrderModificationHistory = async (req, res) => {
  try {
    const orderId = parseInt(req.params.id, 10);
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: FULL_ORDER_INCLUDE,
    });
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    const role = String(req.user?.role || '').toUpperCase();
    if (role === 'CUSTOMER' && order.userId !== req.user.id) {
      return res.status(403).json({ error: 'Unauthorized access to this order.' });
    }

    const enriched = enrichOrder(order);
    return res.json({
      orderId: enriched.id,
      orderNumber: enriched.orderNumber,
      originalTotal: enriched.originalTotal,
      additionalTotal: enriched.additionalTotal,
      refundedTotal: enriched.refundedTotal,
      updatedTotal: enriched.updatedTotal,
      modifications: enriched.modifications,
      payments: enriched.payments,
      cancellationRequests: enriched.cancellationRequests,
    });
  } catch (error) {
    console.error('Get order modification history error:', error);
    return res.status(500).json({ error: 'Failed to retrieve order history.' });
  }
};

module.exports = {
  createModification,
  verifyModificationPayment,
  requestItemCancellation,
  handleCancellationDecision,
  updateItemPrepStatus,
  getOrderModificationHistory,
};
