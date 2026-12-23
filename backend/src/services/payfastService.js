const crypto = require('crypto');

/**
 * PayFast Configuration Reader
 */
const getPayfastConfig = () => {
  return {
    merchantId: process.env.PAYFAST_MERCHANT_ID || '10000100',
    merchantKey: process.env.PAYFAST_MERCHANT_KEY || '46f0cd694581a',
    passphrase: process.env.PAYFAST_PASSPHRASE || '',
    processUrl: process.env.PAYFAST_SANDBOX_URL || 'https://sandbox.payfast.co.za/eng/process',
    isSandbox: process.env.PAYFAST_MODE !== 'live',
  };
};

/**
 * Builds a structured refund adjustment descriptor for the existing PayFast sandbox/gateway.
 * Does NOT fabricate or simulate a settled gateway refund confirmation.
 * @param {{ method?: string, originalTxId?: string|null, amount: number, orderNumber?: string }} params
 */
const buildRefundAdjustment = ({ method, originalTxId = null, amount, orderNumber = '' }) => {
  const normalizedMethod = String(method || 'COD').trim().toUpperCase();
  const isCash = normalizedMethod === 'COD' || normalizedMethod === 'CASH';
  const safeAmount = Math.max(0, Number(amount) || 0);

  if (safeAmount <= 0) {
    return {
      refundStatus: 'NOT_REQUIRED',
      refundMethod: isCash ? 'COD' : (normalizedMethod === 'EASYPAISA' ? 'Easypaisa' : 'JazzCash'),
      referenceTxId: null,
      note: 'No paid amount owed for refund.',
      requiresGatewayAction: false,
    };
  }

  if (isCash) {
    return {
      refundStatus: 'CASH_ADJUSTED',
      refundMethod: 'COD',
      referenceTxId: originalTxId || null,
      note: `Cash payable adjusted by Rs. ${safeAmount.toFixed(2)} for Order ${orderNumber}.`,
      requiresGatewayAction: false,
    };
  }

  const config = getPayfastConfig();
  return {
    refundStatus: 'REFUND_PENDING',
    refundMethod: normalizedMethod === 'JAZZCASH' ? 'JazzCash' : 'Easypaisa',
    referenceTxId: originalTxId || null,
    note: `PayFast ${config.isSandbox ? 'sandbox' : 'gateway'} refund pending manual/API settlement of Rs. ${safeAmount.toFixed(2)}${originalTxId ? ` (orig tx: ${originalTxId})` : ''}.`,
    requiresGatewayAction: true,
  };
};

/**
 * Generate PayFast Signature (MD5 hash of URL-encoded key=value pairs ordered per PayFast spec).
 * @param {Record<string, any>} data
 * @param {string} [passphrase]
 * @returns {string} MD5 hex signature
 */
function generateSignature(data, passphrase = '') {
  let pfOutput = '';
  for (const key in data) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      if (key !== 'signature') {
        const val = data[key];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          pfOutput += `${key}=${encodeURIComponent(String(val).trim()).replace(/%20/g, '+')}&`;
        }
      }
    }
  }

  // Remove trailing '&'
  pfOutput = pfOutput.slice(0, -1);

  if (passphrase) {
    pfOutput += `&passphrase=${encodeURIComponent(passphrase.trim()).replace(/%20/g, '+')}`;
  }

  return crypto.createHash('md5').update(pfOutput).digest('hex');
}

/**
 * Validate ITN Signature
 * @param {Record<string, any>} pfData
 * @param {string} signature
 * @param {string} [passphrase]
 * @returns {boolean}
 */
function validateSignature(pfData, signature, passphrase = '') {
  const calculated = generateSignature(pfData, passphrase);
  return calculated.toLowerCase() === String(signature || '').toLowerCase();
}

module.exports = {
  getPayfastConfig,
  generateSignature,
  validateSignature,
  buildRefundAdjustment,
};
