'use strict';

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const { generateSignature, validateSignature, buildRefundAdjustment } = require('../src/services/payfastService');

/**
 * In-memory stateful mock of Prisma client supporting all models touched by
 * After Order Edit, inventory deduction/restoration, and ETA recalculation.
 */
function createMockDb(seed = {}) {
  let nextIds = {
    order: 100,
    orderItem: 1000,
    orderModification: 500,
    orderPayment: 700,
    cancelRequest: 900,
    statusHistory: 1200,
    inventoryLog: 1500,
    etaPrediction: 1800,
  };

  const state = {
    orders: structuredClone(seed.orders || []),
    orderItems: structuredClone(seed.orderItems || []),
    menuItems: structuredClone(seed.menuItems || []),
    inventoryItems: structuredClone(seed.inventoryItems || []),
    inventoryReceivingItems: structuredClone(seed.inventoryReceivingItems || []),
    inventoryLogs: structuredClone(seed.inventoryLogs || []),
    orderModifications: structuredClone(seed.orderModifications || []),
    orderPayments: structuredClone(seed.orderPayments || []),
    cancellationRequests: structuredClone(seed.cancellationRequests || []),
    statusHistory: structuredClone(seed.statusHistory || []),
    etaPredictions: structuredClone(seed.etaPredictions || []),
    paymentSettings: structuredClone(seed.paymentSettings || [{ id: 1, codEnabled: true, onlineEnabled: true }]),
    users: structuredClone(seed.users || [
      { id: 1, name: 'Alice Student', email: 'alice@students.uitu.edu.pk', role: 'CUSTOMER', isActive: true },
      { id: 2, name: 'Bob Student', email: 'bob@students.uitu.edu.pk', role: 'CUSTOMER', isActive: true },
      { id: 10, name: 'Chef Ali', email: 'kitchen@zovikpos.store', role: 'KITCHEN', isActive: true },
      { id: 20, name: 'Cashier Sara', email: 'cashier@zovikpos.store', role: 'VENDOR', isActive: true },
      { id: 30, name: 'Admin One', email: 'admin@zovikpos.store', role: 'ADMIN', isActive: true },
    ]),
  };

  const matchesWhere = (row, where = {}) => {
    if (!where || Object.keys(where).length === 0) return true;
    for (const [key, val] of Object.entries(where)) {
      if (key === 'OR') {
        if (!val.some((sub) => matchesWhere(row, sub))) return false;
        continue;
      }
      if (key === 'AND') {
        if (!val.every((sub) => matchesWhere(row, sub))) return false;
        continue;
      }
      if (key === 'order' && val && typeof val === 'object') {
        const parentOrder = state.orders.find((o) => o.id === row.orderId);
        if (!parentOrder || !matchesWhere(parentOrder, val)) return false;
        continue;
      }
      if (val && typeof val === 'object' && !(val instanceof Date)) {
        if ('in' in val && !val.in.includes(row[key])) return false;
        if ('notIn' in val && val.notIn.includes(row[key])) return false;
        if ('not' in val && row[key] === val.not) return false;
        if ('gt' in val && !(row[key] > val.gt)) return false;
        if ('gte' in val && !(row[key] >= val.gte)) return false;
        if ('equals' in val) {
          const mode = val.mode === 'insensitive';
          const a = mode ? String(row[key] || '').toLowerCase() : row[key];
          const b = mode ? String(val.equals || '').toLowerCase() : val.equals;
          if (a !== b) return false;
        }
        continue;
      }
      if (row[key] !== val) return false;
    }
    return true;
  };

  const applyData = (row, data = {}) => {
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('increment' in v) {
          row[k] = Number(row[k] || 0) + Number(v.increment);
          continue;
        }
        if ('decrement' in v) {
          row[k] = Number(row[k] || 0) - Number(v.decrement);
          continue;
        }
      }
      row[k] = v;
    }
    row.updatedAt = new Date();
  };

  const hydrateMenuItem = (m, include) => {
    if (!m) return null;
    const out = { ...m };
    if (include?.recipeItems) {
      out.recipeItems = (m.recipeItems || []).map((r) => ({
        ...r,
        inventoryItem: r.inventoryItemId
          ? state.inventoryItems.find((inv) => inv.id === r.inventoryItemId) || null
          : null,
      }));
    }
    return out;
  };

  const hydrateOrderItem = (oi, include) => {
    if (!oi) return null;
    const out = { ...oi };
    if (include?.menuItem) {
      const m = state.menuItems.find((x) => x.id === oi.menuItemId);
      out.menuItem = hydrateMenuItem(m, include.menuItem === true ? null : include.menuItem.include);
    }
    return out;
  };

  const hydrateOrder = (o, include) => {
    if (!o) return null;
    const out = { ...o };
    if (!include) return out;
    if (include.table) out.table = o.tableId ? { id: o.tableId, tableNumber: o.tableNumber || 'Table 1' } : null;
    if (include.user) out.user = state.users.find((u) => u.id === o.userId) || null;
    if (include.orderItems) {
      const itemWhere = include.orderItems?.where;
      out.orderItems = state.orderItems
        .filter((oi) => oi.orderId === o.id && (!itemWhere || matchesWhere(oi, itemWhere)))
        .map((oi) => hydrateOrderItem(oi, include.orderItems === true ? null : include.orderItems.include));
    }
    if (include.modifications) {
      out.modifications = state.orderModifications
        .filter((m) => m.orderId === o.id)
        .map((m) => ({
          ...m,
          items: state.orderItems.filter((oi) => oi.modificationId === m.id),
          cancellationRequests: state.cancellationRequests.filter((c) => c.modificationId === m.id),
        }));
    }
    if (include.payments) {
      out.payments = state.orderPayments.filter((p) => p.orderId === o.id);
    }
    if (include.cancellationRequests) {
      out.cancellationRequests = state.cancellationRequests
        .filter((c) => c.orderId === o.id)
        .map((c) => ({
          ...c,
          orderItem: state.orderItems.find((oi) => oi.id === c.orderItemId) || null,
          requestedByUser: state.users.find((u) => u.id === c.requestedByUserId) || null,
          reviewedByUser: state.users.find((u) => u.id === c.reviewedByUserId) || null,
        }));
    }
    if (include.etaPrediction) {
      out.etaPrediction = state.etaPredictions.find((e) => e.orderId === o.id) || null;
    }
    if (include.statusHistory) {
      out.statusHistory = state.statusHistory.filter((h) => h.orderId === o.id);
    }
    return out;
  };

  const prisma = {
    _state: state,
    $queryRaw: async () => [],
    $transaction: async (fn) => {
      // Snapshot for rollback on error (atomic transaction simulation!)
      const snapshot = structuredClone(state);
      try {
        return await fn(prisma);
      } catch (err) {
        for (const k of Object.keys(state)) {
          state[k] = snapshot[k];
        }
        throw err;
      }
    },
    paymentSetting: {
      findFirst: async () => state.paymentSettings[0] || null,
      create: async ({ data }) => {
        const rec = { id: 1, ...data };
        state.paymentSettings.push(rec);
        return rec;
      },
    },
    order: {
      findUnique: async ({ where, include }) => {
        const row = state.orders.find((o) => o.id === where.id || (where.trackingToken && o.trackingToken === where.trackingToken));
        return hydrateOrder(row, include);
      },
      findFirst: async ({ where, include }) => {
        const row = state.orders.find((o) => matchesWhere(o, where));
        return hydrateOrder(row, include);
      },
      findMany: async ({ where, include } = {}) => state.orders.filter((o) => matchesWhere(o, where)).map((o) => hydrateOrder(o, include)),
      update: async ({ where, data, include }) => {
        const row = state.orders.find((o) => o.id === where.id);
        if (!row) throw new Error('Order not found');
        applyData(row, data);
        return hydrateOrder(row, include);
      },
    },
    orderItem: {
      findFirst: async ({ where, include }) => {
        const row = state.orderItems.find((oi) => matchesWhere(oi, where));
        return hydrateOrderItem(row, include);
      },
      findMany: async ({ where, include } = {}) => state.orderItems.filter((oi) => matchesWhere(oi, where)).map((oi) => hydrateOrderItem(oi, include)),
      count: async ({ where } = {}) => state.orderItems.filter((oi) => matchesWhere(oi, where)).length,
      aggregate: async ({ where }) => {
        const sum = state.orderItems
          .filter((oi) => matchesWhere(oi, where))
          .reduce((acc, oi) => acc + Number(oi.quantity || 0), 0);
        return { _sum: { quantity: sum } };
      },
      create: async ({ data, include }) => {
        const rec = {
          id: ++nextIds.orderItem,
          isAddedAfterOrder: false,
          paymentStatus: 'UNPAID',
          prepStatus: 'PENDING',
          addedAt: new Date(),
          kitchenReleasedAt: null,
          prepStartedAt: null,
          readyAt: null,
          servedAt: null,
          cancelledAt: null,
          inventoryDeductedAt: null,
          inventoryRestoredAt: null,
          originalOrderItemId: null,
          modificationId: null,
          ...data,
        };
        state.orderItems.push(rec);
        return hydrateOrderItem(rec, include);
      },
      update: async ({ where, data }) => {
        const row = state.orderItems.find((oi) => oi.id === where.id);
        if (!row) throw new Error('OrderItem not found');
        applyData(row, data);
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const row of state.orderItems) {
          if (matchesWhere(row, where)) {
            applyData(row, data);
            count++;
          }
        }
        return { count };
      },
    },
    menuItem: {
      findMany: async ({ where, include } = {}) => state.menuItems.filter((m) => matchesWhere(m, where)).map((m) => hydrateMenuItem(m, include)),
      findUnique: async ({ where, include }) => {
        const row = state.menuItems.find((m) => m.id === where.id);
        return hydrateMenuItem(row, include);
      },
      update: async ({ where, data }) => {
        const row = state.menuItems.find((m) => m.id === where.id);
        if (!row) throw new Error('MenuItem not found');
        applyData(row, data);
        return { ...row };
      },
    },
    inventoryItem: {
      findFirst: async ({ where }) => state.inventoryItems.find((i) => matchesWhere(i, where)) || null,
      findUnique: async ({ where }) => state.inventoryItems.find((i) => i.id === where.id) || null,
      update: async ({ where, data }) => {
        const row = state.inventoryItems.find((i) => i.id === where.id);
        if (!row) throw new Error('InventoryItem not found');
        applyData(row, data);
        return { ...row };
      },
    },
    inventoryReceivingItem: {
      count: async ({ where }) => state.inventoryReceivingItems.filter((b) => matchesWhere(b, where)).length,
      findMany: async ({ where }) => state.inventoryReceivingItems.filter((b) => matchesWhere(b, where)),
      findUnique: async ({ where }) => state.inventoryReceivingItems.find((b) => b.id === where.id) || null,
      update: async ({ where, data }) => {
        const row = state.inventoryReceivingItems.find((b) => b.id === where.id);
        applyData(row, data);
        return { ...row };
      },
    },
    inventoryLog: {
      findMany: async ({ where }) => state.inventoryLogs.filter((l) => matchesWhere(l, where)),
      create: async ({ data }) => {
        const rec = { id: ++nextIds.inventoryLog, createdAt: new Date(), ...data };
        state.inventoryLogs.push(rec);
        return rec;
      },
    },
    orderModification: {
      findUnique: async ({ where, include }) => {
        const row = state.orderModifications.find((m) =>
          (where.id !== undefined && m.id === where.id) ||
          (where.idempotencyKey !== undefined && m.idempotencyKey === where.idempotencyKey)
        );
        if (!row) return null;
        return {
          ...row,
          items: include?.items ? state.orderItems.filter((oi) => oi.modificationId === row.id) : undefined,
          payments: include?.payments ? state.orderPayments.filter((p) => p.modificationId === row.id) : undefined,
        };
      },
      findFirst: async ({ where }) => state.orderModifications.find((m) => matchesWhere(m, where)) || null,
      create: async ({ data }) => {
        const rec = {
          id: ++nextIds.orderModification,
          createdAt: new Date(),
          updatedAt: new Date(),
          completedAt: null,
          ...data,
        };
        state.orderModifications.push(rec);
        return { ...rec };
      },
      update: async ({ where, data }) => {
        const row = state.orderModifications.find((m) => m.id === where.id);
        applyData(row, data);
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const row of state.orderModifications) {
          if (matchesWhere(row, where)) {
            applyData(row, data);
            count++;
          }
        }
        return { count };
      },
    },
    orderPayment: {
      create: async ({ data }) => {
        const rec = { id: ++nextIds.orderPayment, createdAt: new Date(), updatedAt: new Date(), ...data };
        state.orderPayments.push(rec);
        return { ...rec };
      },
      update: async ({ where, data }) => {
        const row = state.orderPayments.find((p) => p.id === where.id);
        applyData(row, data);
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const row of state.orderPayments) {
          if (matchesWhere(row, where)) {
            applyData(row, data);
            count++;
          }
        }
        return { count };
      },
    },
    itemCancellationRequest: {
      findFirst: async ({ where, include }) => {
        const row = state.cancellationRequests.find((c) => matchesWhere(c, where));
        if (!row) return null;
        return {
          ...row,
          orderItem: include?.orderItem ? state.orderItems.find((oi) => oi.id === row.orderItemId) : undefined,
          modification: include?.modification ? state.orderModifications.find((m) => m.id === row.modificationId) : undefined,
        };
      },
      create: async ({ data, include }) => {
        const rec = { id: ++nextIds.cancelRequest, createdAt: new Date(), updatedAt: new Date(), reviewedAt: null, ...data };
        state.cancellationRequests.push(rec);
        return {
          ...rec,
          orderItem: include?.orderItem ? state.orderItems.find((oi) => oi.id === rec.orderItemId) : undefined,
        };
      },
      update: async ({ where, data, include }) => {
        const row = state.cancellationRequests.find((c) => c.id === where.id);
        applyData(row, data);
        return {
          ...row,
          orderItem: include?.orderItem ? state.orderItems.find((oi) => oi.id === row.orderItemId) : undefined,
        };
      },
    },
    orderStatusHistory: {
      findFirst: async ({ where }) => state.statusHistory.find((h) => matchesWhere(h, where)) || null,
      create: async ({ data }) => {
        const rec = { id: ++nextIds.statusHistory, createdAt: new Date(), ...data };
        state.statusHistory.push(rec);
        return rec;
      },
    },
    eTAPrediction: {
      findMany: async () => [...state.etaPredictions],
      findUnique: async ({ where }) => state.etaPredictions.find((e) => e.orderId === where.orderId) || null,
      upsert: async ({ where, update, create }) => {
        let row = state.etaPredictions.find((e) => e.orderId === where.orderId);
        if (row) {
          applyData(row, update);
          return { ...row };
        }
        row = { id: ++nextIds.etaPrediction, createdAt: new Date(), actualTime: null, ...create };
        state.etaPredictions.push(row);
        return { ...row };
      },
    },
  };

  return prisma;
}

function loadServicesWithMockDb(mockPrisma) {
  const dbPath = path.resolve(__dirname, '../src/config/db.js');
  const origLoad = Module._load;

  // Clear cached modules that import db.js
  for (const modName of [
    '../src/services/orderModificationService.js',
    '../src/services/inventoryDeductionService.js',
    '../src/services/etaService.js',
  ]) {
    const resolved = path.resolve(__dirname, modName);
    delete require.cache[resolved];
  }

  Module._load = function (request, parent, isMain) {
    if (request === '../config/db' || request === './config/db' || request === dbPath) {
      return { prisma: mockPrisma };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    const modService = require('../src/services/orderModificationService');
    const etaService = require('../src/services/etaService');
    const invService = require('../src/services/inventoryDeductionService');
    return { modService, etaService, invService };
  } finally {
    Module._load = origLoad;
  }
}

function buildSeed() {
  const baseTime = new Date(Date.now() - 8 * 60 * 1000);
  return {
    inventoryItems: [
      { id: 1, name: 'Chicken Patty', unit: 'PCS', stockLevel: 20, costPrice: 100, packageConversions: null },
      { id: 2, name: 'Burger Bun', unit: 'PCS', stockLevel: 20, costPrice: 30, packageConversions: null },
      { id: 3, name: 'Fries Pack', unit: 'PCS', stockLevel: 15, costPrice: 50, packageConversions: null },
    ],
    menuItems: [
      {
        id: 10,
        name: 'Zinger Burger',
        price: 450,
        stock: 0,
        prepTime: 10,
        isActive: true,
        recipeItems: [
          { id: 1, menuItemId: 10, inventoryItemId: 1, quantity: 1, unit: 'PCS' },
          { id: 2, menuItemId: 10, inventoryItemId: 2, quantity: 1, unit: 'PCS' },
        ],
      },
      {
        id: 11,
        name: 'Loaded Fries',
        price: 300,
        stock: 5,
        prepTime: 6,
        isActive: true,
        recipeItems: [
          { id: 3, menuItemId: 11, inventoryItemId: 3, quantity: 1, unit: 'PCS' },
        ],
      },
      {
        id: 12,
        name: 'Cold Drink',
        price: 120,
        stock: 10,
        prepTime: 1,
        isActive: true,
        recipeItems: [],
      },
    ],
    orders: [
      {
        id: 1,
        orderNumber: 'ORD-2026-000101',
        trackingToken: 'ord:token-101-abcdef123456',
        tableId: 1,
        tableNumber: 'Table 4',
        tableLabel: 'Table 4',
        userId: 1,
        status: 'PREPARING',
        paymentStatus: 'VERIFIED',
        paymentMethod: 'Easypaisa',
        paymentTxId: 'PF-ORIG-101',
        subtotal: 450,
        originalTotal: 450,
        additionalTotal: 0,
        refundedTotal: 0,
        total: 450,
        version: 1,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
    ],
    orderItems: [
      {
        id: 101,
        orderId: 1,
        menuItemId: 10,
        nameSnapshot: 'Zinger Burger',
        priceSnapshot: 450,
        quantity: 1,
        subtotal: 450,
        isAddedAfterOrder: false,
        paymentStatus: 'PAID',
        prepStatus: 'PREPARING',
        addedAt: baseTime,
        kitchenReleasedAt: baseTime,
        prepStartedAt: baseTime,
        inventoryDeductedAt: baseTime,
        inventoryRestoredAt: null,
        originalOrderItemId: null,
        modificationId: null,
      },
    ],
    inventoryLogs: [
      { id: 1, inventoryItemId: 1, orderId: 1, orderItemId: 101, type: 'USAGE', changeQty: -1, unitCost: 100 },
      { id: 2, inventoryItemId: 2, orderId: 1, orderItemId: 101, type: 'USAGE', changeQty: -1, unitCost: 30 },
    ],
    etaPredictions: [
      { id: 1, orderId: 1, baseEta: 10, adjustedEta: 10, actualTime: null, queueLength: 1, kitchenLoad: 'Low', peakHour: false, historicalDelay: 0 },
    ],
  };
}

describe('After Order Edit — Full Scenario Suite', () => {
  const customer = { id: 1, role: 'CUSTOMER', name: 'Alice Student' };
  const otherCustomer = { id: 2, role: 'CUSTOMER', name: 'Bob Student' };
  const kitchenUser = { id: 10, role: 'KITCHEN', name: 'Chef Ali' };
  const cashierUser = { id: 20, role: 'VENDOR', name: 'Cashier Sara' };

  test('1. Adding items before kitchen preparation (PENDING order) keeps same Order ID & holds until paid', async () => {
    const seed = buildSeed();
    seed.orders[0].status = 'PENDING';
    seed.orders[0].paymentStatus = 'UNPAID';
    seed.orders[0].paymentMethod = 'COD';
    seed.orderItems[0].prepStatus = 'HELD';
    seed.orderItems[0].paymentStatus = 'UNPAID';
    const db = createMockDb(seed);
    const { modService } = loadServicesWithMockDb(db);

    const res = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 12, quantity: 2 }],
      paymentMethod: 'COD',
      idempotencyKey: 'idem-add-before-1',
    });

    assert.equal(res.order.id, 1);
    assert.equal(res.order.orderNumber, 'ORD-2026-000101');
    assert.equal(res.additionalAmount, 240);
    assert.equal(res.order.total, 450); // Original total unchanged until paid
    assert.equal(res.createdItems[0].prepStatus, 'HELD'); // Not released to kitchen yet
    assert.equal(res.createdItems[0].isAddedAfterOrder, true);
    assert.equal(db._state.menuItems.find((m) => m.id === 12).stock, 10); // Not deducted yet
  });

  test('2. Adding items during kitchen preparation preserves original item status & timer', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);
    const originalPrepStartedAt = db._state.orderItems[0].prepStartedAt.getTime();
    const originalCreatedAt = db._state.orders[0].createdAt.getTime();

    const addRes = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 11, quantity: 1 }],
      paymentMethod: 'COD',
      idempotencyKey: 'idem-add-during-1',
    });
    const confirmRes = await modService.confirmOrderModificationPayment(addRes.modification.id, {
      verifiedByUserId: cashierUser.id,
      sourceNote: 'Cash verified',
    });

    assert.equal(confirmRes.order.id, 1);
    assert.equal(confirmRes.order.originalTotal, 450);
    assert.equal(confirmRes.order.additionalTotal, 300);
    assert.equal(confirmRes.order.total, 750);
    assert.equal(new Date(confirmRes.order.createdAt).getTime(), originalCreatedAt);

    const origItem = confirmRes.order.orderItems.find((i) => i.id === 101);
    const newItem = confirmRes.order.orderItems.find((i) => i.isAddedAfterOrder);
    assert.equal(origItem.prepStatus, 'PREPARING');
    assert.equal(new Date(origItem.prepStartedAt).getTime(), originalPrepStartedAt);
    assert.equal(newItem.prepStatus, 'PENDING');
    assert.equal(newItem.paymentStatus, 'PAID');
    assert.ok(newItem.kitchenReleasedAt);
    // Original burger ingredients NOT deducted again; Fries prepared stock decremented by 1
    assert.equal(db._state.inventoryItems.find((i) => i.id === 1).stockLevel, 20);
    assert.equal(db._state.menuItems.find((m) => m.id === 11).stock, 4);
  });

  test('3. Additional cash payment rejects duplicate verification & prevents double charge/deduction', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    const addRes = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 12, quantity: 3 }],
      paymentMethod: 'COD',
      idempotencyKey: 'idem-cash-dup',
    });
    const first = await modService.confirmOrderModificationPayment(addRes.modification.id, { verifiedByUserId: 20 });
    const second = await modService.confirmOrderModificationPayment(addRes.modification.id, { verifiedByUserId: 20 });

    assert.equal(first.alreadyProcessed, false);
    assert.equal(second.alreadyProcessed, true);
    assert.equal(db._state.orders[0].total, 450 + 360);
    assert.equal(db._state.menuItems.find((m) => m.id === 12).stock, 7); // Deducted once (10 - 3)
  });

  test('4. Additional online PayFast sandbox signature & auto-verification releases only new items', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    const addRes = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 12, quantity: 2 }],
      paymentMethod: 'Easypaisa',
      idempotencyKey: 'idem-online-1',
    });
    const payload = {
      merchant_id: '10000100',
      merchant_key: '46f0cd694581a',
      m_payment_id: `mod:${addRes.modification.id}`,
      amount: Number(addRes.additionalAmount).toFixed(2),
      payment_status: 'COMPLETE',
      pf_payment_id: 'PF-SBX-999',
    };
    const sig = generateSignature(payload, '');
    assert.equal(validateSignature(payload, sig, ''), true);
    assert.equal(validateSignature(payload, 'bad-sig', ''), false);

    const confirmed = await modService.confirmOrderModificationPayment(addRes.modification.id, {
      txId: 'PF-SBX-999',
      sourceNote: 'PayFast Sandbox ITN',
    });
    assert.equal(confirmed.modification.paymentTxId, 'PF-SBX-999');
    assert.equal(confirmed.order.total, 690);
    assert.equal(confirmed.order.originalTotal, 450);
    assert.equal(confirmed.order.additionalTotal, 240);
  });

  test('5. Failed additional payment leaves original order completely unaffected', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    const addRes = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 10, quantity: 1 }],
      paymentMethod: 'JazzCash',
      idempotencyKey: 'idem-fail-1',
    });
    const failRes = await modService.failOrderModificationPayment(addRes.modification.id, {
      status: 'FAILED',
      reason: 'Insufficient wallet balance',
    });

    assert.equal(failRes.modification.status, 'FAILED');
    assert.equal(failRes.order.status, 'PREPARING'); // Original order intact
    assert.equal(failRes.order.total, 450); // Total unchanged
    assert.equal(failRes.order.additionalTotal, 0);
    assert.equal(db._state.orderItems.find((i) => i.id === 101).prepStatus, 'PREPARING');
    assert.equal(db._state.orderItems.find((i) => i.isAddedAfterOrder).prepStatus, 'CANCELLED');
    assert.equal(db._state.inventoryItems.find((i) => i.id === 1).stockLevel, 20); // No stock lost
  });

  test('6. Increasing existing item quantities creates linked delta item without resetting original', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    const res = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 10, quantity: 2, originalOrderItemId: 101 }],
      paymentMethod: 'COD',
      idempotencyKey: 'idem-inc-1',
    });
    assert.equal(res.modification.type, 'INCREASE_QUANTITY');
    assert.equal(res.additionalAmount, 900);
    assert.equal(res.createdItems[0].originalOrderItemId, 101);
    assert.equal(db._state.orderItems.find((i) => i.id === 101).quantity, 1); // Original unchanged
    assert.equal(db._state.orderItems.find((i) => i.id === 101).prepStatus, 'PREPARING');

    const confirmed = await modService.confirmOrderModificationPayment(res.modification.id, { verifiedByUserId: 20 });
    assert.equal(confirmed.order.total, 1350);
    // Deducted raw ingredients for only the 2 NEW burgers (2 patties, 2 buns)
    assert.equal(db._state.inventoryItems.find((i) => i.id === 1).stockLevel, 18);
    assert.equal(db._state.inventoryItems.find((i) => i.id === 2).stockLevel, 18);
  });

  test('7. Approved cancellation request calculates refund & restores inventory only when not consumed', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    // Add a second item (PENDING, not yet cooked) and pay for it
    const addRes = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 10, quantity: 1 }],
      paymentMethod: 'COD',
      idempotencyKey: 'idem-cancel-add',
    });
    await modService.confirmOrderModificationPayment(addRes.modification.id, { verifiedByUserId: 20 });
    const newItemId = addRes.createdItems[0].id;
    assert.equal(db._state.inventoryItems.find((i) => i.id === 1).stockLevel, 19);

    // Case A: cancel unstarted item -> restores stock + adjusts cash bill
    const reqA = await modService.submitItemCancellationRequest(1, newItemId, customer, { reason: 'Changed mind' });
    const decA = await modService.decideItemCancellationRequest(1, reqA.cancellationRequest.id, kitchenUser, {
      approve: true,
      ingredientsConsumed: false,
    });
    assert.equal(decA.cancellationRequest.status, 'APPROVED');
    assert.equal(decA.cancellationRequest.refundAmount, 450);
    assert.equal(decA.cancellationRequest.refundStatus, 'CASH_ADJUSTED');
    assert.equal(decA.cancellationRequest.restoreInventory, true);
    assert.equal(db._state.inventoryItems.find((i) => i.id === 1).stockLevel, 20); // Restored!
    assert.equal(decA.order.refundedTotal, 450);
    assert.equal(decA.order.total, 450); // Back to original total

    // Case B: cancel PREPARING item with ingredientsConsumed=true -> online REFUND_PENDING (no fake settlement!), stock NOT restored
    const reqB = await modService.submitItemCancellationRequest(1, 101, customer, { reason: 'Emergency' });
    const decB = await modService.decideItemCancellationRequest(1, reqB.cancellationRequest.id, kitchenUser, {
      approve: true,
      ingredientsConsumed: true,
    });
    assert.equal(decB.cancellationRequest.status, 'APPROVED');
    assert.equal(decB.cancellationRequest.refundStatus, 'REFUND_PENDING');
    assert.equal(decB.cancellationRequest.restoreInventory, false);
    assert.equal(db._state.inventoryItems.find((i) => i.id === 1).stockLevel, 20); // NOT double-restored
    assert.equal(decB.order.status, 'CANCELLED'); // All items now cancelled
  });

  test('8. Rejected cancellation request keeps item & totals untouched', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    const req = await modService.submitItemCancellationRequest(1, 101, customer, { reason: 'Oops' });
    const dec = await modService.decideItemCancellationRequest(1, req.cancellationRequest.id, kitchenUser, {
      approve: false,
      decisionNote: 'Already on the grill',
    });

    assert.equal(dec.cancellationRequest.status, 'REJECTED');
    assert.equal(dec.order.total, 450);
    assert.equal(dec.order.refundedTotal, 0);
    assert.equal(dec.order.orderItems.find((i) => i.id === 101).prepStatus, 'PREPARING');
  });

  test('9. Duplicate modification requests with same idempotencyKey return existing result without duplicating items', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);

    const r1 = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 12, quantity: 1 }],
      paymentMethod: 'COD',
      idempotencyKey: 'same-key-xyz',
    });
    const r2 = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 12, quantity: 1 }],
      paymentMethod: 'COD',
      idempotencyKey: 'same-key-xyz',
    });

    assert.equal(r1.alreadyProcessed, false);
    assert.equal(r2.alreadyProcessed, true);
    assert.equal(r1.modification.id, r2.modification.id);
    assert.equal(db._state.orderItems.filter((i) => i.isAddedAfterOrder).length, 1);
  });

  test('10. Prevents cancelling prepared/ready/served items & unauthorized cross-customer edits', async () => {
    const seed = buildSeed();
    seed.orderItems[0].prepStatus = 'READY';
    const db = createMockDb(seed);
    const { modService } = loadServicesWithMockDb(db);

    await assert.rejects(
      () => modService.submitItemCancellationRequest(1, 101, customer, { reason: 'Too late' }),
      (err) => err.code === 'ITEM_NOT_CANCELLABLE'
    );

    await assert.rejects(
      () => modService.addItemsToExistingOrder(1, otherCustomer, { items: [{ menuItemId: 12, quantity: 1 }], paymentMethod: 'COD' }),
      (err) => err.code === 'FORBIDDEN'
    );
  });

  test('11. Modification attempt after order completion or cancellation is rejected', async () => {
    const seed = buildSeed();
    seed.orders[0].status = 'COMPLETED';
    const db = createMockDb(seed);
    const { modService } = loadServicesWithMockDb(db);

    await assert.rejects(
      () => modService.addItemsToExistingOrder(1, customer, { items: [{ menuItemId: 12, quantity: 1 }], paymentMethod: 'COD' }),
      (err) => err.code === 'ORDER_NOT_EDITABLE'
    );
  });

  test('12. AI ETA recalculation updates ETA for remaining active items & preserves actualTime', async () => {
    const db = createMockDb(buildSeed());
    const { modService, etaService } = loadServicesWithMockDb(db);

    const addRes = await modService.addItemsToExistingOrder(1, customer, {
      items: [{ menuItemId: 10, quantity: 2 }],
      paymentMethod: 'COD',
      idempotencyKey: 'idem-eta-1',
    });
    await modService.confirmOrderModificationPayment(addRes.modification.id, { verifiedByUserId: 20 });

    const updatedEta = await etaService.recalculateOrderETA(1);
    assert.ok(updatedEta);
    assert.ok(updatedEta.adjustedEta >= 10);
    assert.equal(updatedEta.actualTime, null);
  });

  test('13. Item-level prep status updates never reset prepStartedAt timer', async () => {
    const db = createMockDb(buildSeed());
    const { modService } = loadServicesWithMockDb(db);
    const initialStart = db._state.orderItems[0].prepStartedAt.getTime();

    const r1 = await modService.updateOrderItemPrepStatus(1, 101, kitchenUser, 'READY');
    assert.equal(r1.item.prepStatus, 'READY');
    assert.equal(new Date(r1.item.prepStartedAt).getTime(), initialStart);
    assert.ok(r1.item.readyAt);
    assert.equal(r1.order.status, 'READY'); // All active released items ready
  });

  test('14. Refund adjustment helper returns real statuses without fake online settlement', () => {
    const cashRefund = buildRefundAdjustment({ method: 'COD', amount: 300, orderNumber: 'ORD-1' });
    assert.equal(cashRefund.refundStatus, 'CASH_ADJUSTED');
    assert.equal(cashRefund.requiresGatewayAction, false);

    const onlineRefund = buildRefundAdjustment({ method: 'Easypaisa', originalTxId: 'PF-123', amount: 450, orderNumber: 'ORD-1' });
    assert.equal(onlineRefund.refundStatus, 'REFUND_PENDING');
    assert.equal(onlineRefund.referenceTxId, 'PF-123');
    assert.equal(onlineRefund.requiresGatewayAction, true);

    const zeroRefund = buildRefundAdjustment({ method: 'COD', amount: 0, orderNumber: 'ORD-1' });
    assert.equal(zeroRefund.refundStatus, 'NOT_REQUIRED');
  });
});
