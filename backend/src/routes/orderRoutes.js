const express = require('express');
const {
  createOrder,
  updateOrderStatus,
  getAllOrders,
  getOrderById,
  getOrderByTrackingToken,
  transferSingleOrderTable,
  deleteOrder,
  bulkDeleteOrders,
  getTableOpenOrderCount,
} = require('../controllers/orderController');
const {
  createModification,
  verifyModificationPayment,
  requestItemCancellation,
  handleCancellationDecision,
  updateItemPrepStatus,
  getOrderModificationHistory,
} = require('../controllers/orderModificationController');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const sessionActivityMiddleware = require('../middleware/sessionActivityMiddleware');
const { idempotencyMiddleware } = require('../middleware/idempotencyMiddleware');
const { orderCreateCombinedLimiter } = require('../middleware/rateLimitMiddleware');

const { validateBody, validateParams } = require('../middleware/validate');
const {
  createOrderSchema,
  createOrderModificationSchema,
  itemCancelRequestSchema,
  cancellationDecisionSchema,
  itemPrepStatusSchema,
  orderItemParamsSchema,
  orderModParamsSchema,
  orderCancelParamsSchema,
  idParamSchema,
} = require('../schemas/apiSchemas');

const router = express.Router();

router.get('/table-open-count/:tableId', getTableOpenOrderCount);

router.use(sessionActivityMiddleware);

// Public Order Tracking via Dynamic QR token
router.get('/track/:token', getOrderByTrackingToken);

// Protected Order Management Endpoints
router.use(authMiddleware);

router.post('/', orderCreateCombinedLimiter, validateBody(createOrderSchema), idempotencyMiddleware, createOrder);
router.get('/', getAllOrders);
router.delete('/bulk', roleMiddleware(['ADMIN', 'VENDOR']), bulkDeleteOrders);
router.delete('/:id', roleMiddleware(['ADMIN', 'VENDOR']), validateParams(idParamSchema), deleteOrder);
router.get('/:id', validateParams(idParamSchema), getOrderById);
router.get('/:id/history', validateParams(idParamSchema), getOrderModificationHistory);
router.put('/:id/status', roleMiddleware(['ADMIN', 'VENDOR', 'KITCHEN', 'CUSTOMER']), validateParams(idParamSchema), updateOrderStatus);
router.put('/:id/transfer-table', roleMiddleware(['ADMIN', 'VENDOR']), validateParams(idParamSchema), transferSingleOrderTable);

// After Order Edit: add items / increase quantities
router.post(
  '/:id/modifications',
  roleMiddleware(['ADMIN', 'VENDOR', 'CUSTOMER']),
  orderCreateCombinedLimiter,
  validateParams(idParamSchema),
  validateBody(createOrderModificationSchema),
  idempotencyMiddleware,
  createModification
);
router.put(
  '/:id/modifications/:modificationId/verify',
  roleMiddleware(['ADMIN', 'VENDOR']),
  validateParams(orderModParamsSchema),
  idempotencyMiddleware,
  verifyModificationPayment
);

// After Order Edit: individual item cancellation requests & kitchen decisions
router.post(
  '/:id/items/:itemId/cancel-request',
  roleMiddleware(['ADMIN', 'VENDOR', 'CUSTOMER']),
  validateParams(orderItemParamsSchema),
  validateBody(itemCancelRequestSchema),
  idempotencyMiddleware,
  requestItemCancellation
);
router.put(
  '/:id/cancellation-requests/:requestId/decision',
  roleMiddleware(['ADMIN', 'VENDOR', 'KITCHEN']),
  validateParams(orderCancelParamsSchema),
  validateBody(cancellationDecisionSchema),
  idempotencyMiddleware,
  handleCancellationDecision
);

// Kitchen item-level preparation status updates
router.put(
  '/:id/items/:itemId/status',
  roleMiddleware(['ADMIN', 'VENDOR', 'KITCHEN']),
  validateParams(orderItemParamsSchema),
  validateBody(itemPrepStatusSchema),
  updateItemPrepStatus
);

module.exports = router;
