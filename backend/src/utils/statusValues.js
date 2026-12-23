const OrderStatus = Object.freeze(['PENDING', 'PAYMENT_PENDING', 'PAID', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED', 'REJECTED', 'PAYMENT_FAILED', 'REFUNDED']);
const OrderPaymentStatus = Object.freeze(['UNPAID', 'PENDING_VERIFICATION', 'PAID', 'VERIFIED', 'FAILED', 'REFUNDED']);
const OrderItemPrepStatus = Object.freeze(['HELD', 'PENDING', 'PREPARING', 'READY', 'SERVED', 'CANCELLED']);
const OrderItemPaymentStatus = Object.freeze(['UNPAID', 'PENDING_VERIFICATION', 'PAID', 'VERIFIED', 'FAILED', 'REFUNDED', 'CANCELLED']);
const OrderModificationStatus = Object.freeze(['PENDING_PAYMENT', 'COMPLETED', 'FAILED', 'CANCELLED', 'PENDING_REVIEW', 'APPROVED', 'REJECTED']);
const OrderModificationType = Object.freeze(['ADD_ITEMS', 'INCREASE_QUANTITY', 'CANCEL_ITEM_REQUEST', 'CANCEL_ITEM_APPROVED', 'CANCEL_ITEM_REJECTED']);
const CancellationRequestStatus = Object.freeze(['PENDING', 'APPROVED', 'REJECTED']);
const OrderPaymentType = Object.freeze(['ORIGINAL', 'ADDITIONAL', 'REFUND']);
const InventoryReceivingStatus = Object.freeze(['DRAFT', 'RECEIVED', 'CANCELLED', 'CONFIRMING']);
const SessionStatus = Object.freeze(['ACTIVE', 'CHECKOUT', 'COMPLETED', 'EXPIRED', 'CANCELLED']);
const values = Object.freeze({
  OrderStatus,
  OrderPaymentStatus,
  OrderItemPrepStatus,
  OrderItemPaymentStatus,
  OrderModificationStatus,
  OrderModificationType,
  CancellationRequestStatus,
  OrderPaymentType,
  InventoryReceivingStatus,
  SessionStatus,
});
const isValid = (kind, value) => Array.isArray(values[kind]) && values[kind].includes(value);

module.exports = { ...values, isValid };
