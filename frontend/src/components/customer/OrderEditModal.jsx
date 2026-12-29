import { useState, useEffect, useMemo } from 'react';
import api from '../../services/api';
import { formatPrice } from '../../utils/formatPrice';
import { getOrCreateIdempotencyKey, clearIdempotencyKey } from '../../utils/idempotencyKey';
import {
  X,
  Plus,
  Minus,
  Search,
  Banknote,
  Wallet,
  AlertCircle,
  CheckCircle2,
  Trash2,
  Clock,
  ShoppingBag,
  Sparkles,
  Loader2,
} from 'lucide-react';

const NON_CANCELLABLE_PREP = new Set(['COMPLETED', 'CANCELLED']);

const OrderEditModal = ({
  isOpen,
  onClose,
  order,
  onOrderUpdated,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState('add'); // 'add' | 'increase' | 'remove'
  const [selectedCancelIds, setSelectedCancelIds] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentSettings, setPaymentSettings] = useState({ codEnabled: true, onlineEnabled: true });
  const [paymentMethod, setPaymentMethod] = useState('COD');

  // Map of key -> { menuItemId, name, price, quantity, originalOrderItemId? }
  const [additions, setAdditions] = useState({});
  const [cancelReasons, setCancelReasons] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [cancellingItemId, setCancellingItemId] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setAdditions({});
    setMenuLoading(true);

    Promise.allSettled([
      api.get('/menu'),
      api.get('/payments/settings'),
    ]).then(([menuRes, settingsRes]) => {
      if (menuRes.status === 'fulfilled' && Array.isArray(menuRes.value.data?.items)) {
        setMenuItems(menuRes.value.data.items.filter((it) => it.isActive !== false));
      }
      if (settingsRes.status === 'fulfilled') {
        const s = settingsRes.value.data?.settings || settingsRes.value.data;
        if (s && typeof s.codEnabled === 'boolean') {
          setPaymentSettings(s);
          if (!s.codEnabled && s.onlineEnabled) setPaymentMethod('Easypaisa');
          else setPaymentMethod('COD');
        }
      }
    }).finally(() => setMenuLoading(false));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const id = setInterval(() => {
      api.get('/menu').then((res) => {
        if (Array.isArray(res.data?.items)) {
          setMenuItems(res.data.items.filter((it) => it.isActive !== false));
        }
      }).catch(() => {});
    }, 3000);
    return () => clearInterval(id);
  }, [isOpen]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return menuItems;
    return menuItems.filter(
      (it) =>
        String(it.name || '').toLowerCase().includes(q) ||
        String(it.category || '').toLowerCase().includes(q)
    );
  }, [menuItems, searchQuery]);

  const additionList = useMemo(() => Object.values(additions).filter((a) => a.quantity > 0), [additions]);
  const additionalAmount = useMemo(
    () => additionList.reduce((sum, a) => sum + Number(a.price || 0) * a.quantity, 0),
    [additionList]
  );

  const originalTotal = Number(order?.originalTotal || order?.total || 0);
  const existingAdditional = Number(order?.additionalTotal || 0);
  const refundedTotal = Number(order?.refundedTotal || 0);
  const previewUpdatedTotal = Math.max(0, originalTotal + existingAdditional - refundedTotal + additionalAmount);

  const adjustNewItemQty = (menuItem, delta) => {
    const key = `new:${menuItem.id}`;
    setAdditions((prev) => {
      const current = prev[key]?.quantity || 0;
      const next = Math.max(0, current + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return {
        ...prev,
        [key]: {
          menuItemId: menuItem.id,
          name: menuItem.name,
          price: Number(menuItem.price || 0),
          quantity: next,
          originalOrderItemId: null,
        },
      };
    });
  };

  const adjustExistingItemQty = (orderItem, delta) => {
    const key = `inc:${orderItem.id}`;
    setAdditions((prev) => {
      const current = prev[key]?.quantity || 0;
      const next = Math.max(0, current + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return {
        ...prev,
        [key]: {
          menuItemId: orderItem.menuItemId,
          name: orderItem.nameSnapshot || orderItem.menuItem?.name || 'Item',
          price: Number(orderItem.priceSnapshot ?? orderItem.menuItem?.price ?? 0),
          quantity: next,
          originalOrderItemId: orderItem.id,
        },
      };
    });
  };

  const handleConfirmAdditions = async () => {
    if (additionList.length === 0 || submitting) return;
    setError('');

    const isOnline = paymentMethod === 'Easypaisa' || paymentMethod === 'JazzCash';
    if (!isOnline && !paymentSettings.codEnabled) {
      setError('Pay at Counter (Cash) is currently unavailable. Please choose Online Payment.');
      return;
    }
    if (isOnline && !paymentSettings.onlineEnabled) {
      setError('Online Payment is currently unavailable. Please choose Pay at Counter (Cash).');
      return;
    }

    const payload = {
      paymentMethod,
      items: additionList.map((a) => ({
        menuItemId: a.menuItemId,
        quantity: a.quantity,
        ...(a.originalOrderItemId ? { originalOrderItemId: a.originalOrderItemId } : {}),
      })),
    };

    const idempotencyScope = `order_edit_${order.id}`;
    const idempotencyKey = getOrCreateIdempotencyKey(idempotencyScope, payload);

    setSubmitting(true);
    try {
      const res = await api.post(`/orders/${order.id}/modifications`, payload, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });

      clearIdempotencyKey(idempotencyScope, idempotencyKey);
      const updatedOrder = res.data?.order;
      const modification = res.data?.modification;

      if (updatedOrder) onOrderUpdated?.(updatedOrder);

      if (isOnline && modification?.id) {
        // Redirect to existing PayFast Sandbox hosted checkout for ONLY the additional amount
        const initRes = await api.post('/payments/payfast/initiate', {
          orderId: order.id,
          modificationId: modification.id,
        });
        const { processUrl, paymentData } = initRes.data;
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = processUrl;
        for (const [k, v] of Object.entries(paymentData)) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = k;
          input.value = v;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
        return;
      }

      setAdditions({});
      onNotify?.(
        res.data?.message || 'Additional items submitted! Please pay at the counter for cashier verification.',
        'success'
      );
      onClose?.();
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) {
        setError('Please sign in with your student account on the Customer Portal to modify this order.');
      } else {
        setError(err?.response?.data?.error || 'Could not submit order modification. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestCancellation = async (orderItem) => {
    if (cancellingItemId) return;
    setError('');
    setCancellingItemId(orderItem.id);
    const reason = (cancelReasons[orderItem.id] || '').trim();
    const idempotencyScope = `order_cancel_${order.id}_${orderItem.id}`;
    const idempotencyKey = getOrCreateIdempotencyKey(idempotencyScope, { reason });

    try {
      const res = await api.post(
        `/orders/${order.id}/items/${orderItem.id}/cancel-request`,
        { reason: reason || undefined },
        { headers: { 'Idempotency-Key': idempotencyKey } }
      );
      clearIdempotencyKey(idempotencyScope, idempotencyKey);
      if (res.data?.order) onOrderUpdated?.(res.data.order);
      onNotify?.(`Cancellation request sent for "${orderItem.nameSnapshot}". Waiting for kitchen decision.`, 'info');
    } catch (err) {
      if (err?.response?.status === 401) {
        setError('Please sign in with your student account to submit a cancellation request.');
      } else {
        setError(err?.response?.data?.error || 'Failed to submit cancellation request.');
      }
    } finally {
      setCancellingItemId(null);
    }
  };

  if (!isOpen || !order) return null;

  const existingItems = Array.isArray(order.orderItems) ? order.orderItems : [];
  const originalItems = existingItems.filter((it) => !it.isAddedAfterOrder && it.prepStatus !== 'CANCELLED');
  const pendingCancelItemIds = new Set(
    (order.cancellationRequests || [])
      .filter((r) => r.status === 'PENDING')
      .map((r) => r.orderItemId)
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true" aria-label="Edit active order">
      <div className="bg-white dark:bg-[#1C1917] border border-stone-200 dark:border-stone-800 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3">
          <div>
            <span className="text-[10px] font-black uppercase tracking-widest text-[#E85D2A] block">
              After Order Edit • Same Order ID
            </span>
            <h2 className="text-lg font-black text-stone-900 dark:text-white font-mono">
              {order.orderNumber || `#ORD-${order.id}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-500 hover:text-stone-900 dark:hover:text-white cursor-pointer"
            aria-label="Close edit order modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex gap-2 border-b border-stone-200 dark:border-stone-800 pb-3">
          {[
            { id: 'add', label: 'Add New Items', icon: ShoppingBag },
            { id: 'increase', label: 'Increase Qty', icon: Plus },
            { id: 'remove', label: 'Request Removal', icon: Trash2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => { setActiveTab(tab.id); setError(''); }}
                className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  active
                    ? 'bg-[#E85D2A] text-white shadow-md shadow-orange-500/20'
                    : 'bg-stone-100 dark:bg-stone-800/70 text-stone-600 dark:text-stone-300 hover:border-[#E85D2A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* TAB 1: ADD NEW ITEMS */}
          {activeTab === 'add' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search menu items to add..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-xs text-stone-900 dark:text-white focus:outline-none focus:border-[#E85D2A]"
                />
              </div>

              {menuLoading ? (
                <div className="py-10 text-center text-xs font-bold text-stone-400 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading menu...
                </div>
              ) : filteredMenu.length === 0 ? (
                <p className="py-8 text-center text-xs text-stone-400 font-bold">No matching menu items available.</p>
              ) : (
                <div className="space-y-2">
                  {filteredMenu.map((item) => {
                    const qty = additions[`new:${item.id}`]?.quantity || 0;
                    const maxStock = item.sellableStock ?? item.stock ?? null;
                    const outOfStock = item.isAvailable === false || (maxStock !== null && maxStock <= 0);
                    const atMaxStock = maxStock !== null && qty >= maxStock;
                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                          qty > 0
                            ? 'bg-orange-50/70 dark:bg-orange-950/20 border-[#E85D2A]/50'
                            : 'bg-stone-50 dark:bg-stone-900/60 border-stone-200 dark:border-stone-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <strong className="text-xs font-extrabold text-stone-900 dark:text-white truncate">{item.name}</strong>
                            {outOfStock ? (
                              <span className="text-[9px] uppercase font-black px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500">Out of stock</span>
                            ) : maxStock !== null && maxStock <= 5 ? (
                              <span className="text-[9px] uppercase font-black px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">Only {maxStock} left!</span>
                            ) : null}
                          </div>
                          <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">
                            {formatPrice(item.price)} • {item.category || 'Menu'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={qty === 0}
                            onClick={() => adjustNewItemQty(item, -1)}
                            className="w-8 h-8 rounded-lg border border-stone-300 dark:border-stone-700 flex items-center justify-center text-stone-600 dark:text-stone-300 disabled:opacity-30 cursor-pointer"
                            aria-label={`Decrease quantity for ${item.name}`}
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-6 text-center text-xs font-black font-mono text-stone-900 dark:text-white">{qty}</span>
                          <button
                            type="button"
                            disabled={outOfStock || atMaxStock}
                            onClick={() => adjustNewItemQty(item, 1)}
                            className="w-8 h-8 rounded-lg bg-[#E85D2A] text-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                            aria-label={`Increase quantity for ${item.name}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: INCREASE EXISTING ITEM QUANTITIES */}
          {activeTab === 'increase' && (
            <div className="space-y-2.5">
              <p className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                Extra quantities are sent separately as newly added items so existing kitchen preparation is never reset or duplicated.
              </p>
              {originalItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-stone-400 font-bold">No active original items to increase.</p>
              ) : (
                originalItems.map((oi) => {
                  const extraQty = additions[`inc:${oi.id}`]?.quantity || 0;
                  const liveMenuItem = (menuItems || []).find((m) => m.id === oi.menuItemId);
                  const maxStock = liveMenuItem?.sellableStock ?? liveMenuItem?.stock ?? null;
                  const outOfStock = liveMenuItem?.isAvailable === false || (maxStock !== null && maxStock <= 0);
                  const atMaxStock = maxStock !== null && extraQty >= maxStock;
                  return (
                    <div
                      key={oi.id}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                        extraQty > 0
                          ? 'bg-orange-50/70 dark:bg-orange-950/20 border-[#E85D2A]/50'
                          : 'bg-stone-50 dark:bg-stone-900/60 border-stone-200 dark:border-stone-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <strong className="text-xs font-extrabold text-stone-900 dark:text-white truncate">
                            {oi.nameSnapshot || oi.menuItem?.name}
                          </strong>
                          {outOfStock ? (
                            <span className="text-[9px] uppercase font-black px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500">Out of stock</span>
                          ) : maxStock !== null && maxStock <= 5 ? (
                            <span className="text-[9px] uppercase font-black px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">Only {maxStock} left!</span>
                          ) : null}
                        </div>
                        <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                          Current: {oi.quantity} × {formatPrice(oi.priceSnapshot)} • Status: {oi.prepStatus || 'PENDING'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={extraQty === 0}
                          onClick={() => adjustExistingItemQty(oi, -1)}
                          className="w-8 h-8 rounded-lg border border-stone-300 dark:border-stone-700 flex items-center justify-center disabled:opacity-30 cursor-pointer"
                          aria-label={`Remove extra ${oi.nameSnapshot}`}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="min-w-10 text-center text-xs font-black font-mono text-[#E85D2A]">+{extraQty}</span>
                        <button
                          type="button"
                          disabled={outOfStock || atMaxStock}
                          onClick={() => adjustExistingItemQty(oi, 1)}
                          className="w-8 h-8 rounded-lg bg-[#E85D2A] text-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                          aria-label={`Add one more ${oi.nameSnapshot}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 3: REQUEST REMOVAL OF EXISTING ITEMS */}
          {activeTab === 'remove' && (() => {
            const cancellableItems = existingItems.filter((oi) => {
              const prep = String(oi.prepStatus || 'PENDING').toUpperCase();
              return !NON_CANCELLABLE_PREP.has(prep) && !pendingCancelItemIds.has(oi.id);
            });
            const allSelected = cancellableItems.length > 0 && cancellableItems.every((oi) => selectedCancelIds.includes(oi.id));
            return (
            <div className="space-y-3">
              <p className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                Items already sent to the kitchen cannot be removed directly. Submit a cancellation request and the kitchen/cashier will approve or reject it.
              </p>
              {cancellableItems.length > 0 && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
                  <label className="flex items-center gap-2 text-xs font-bold text-stone-700 dark:text-stone-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(e) => setSelectedCancelIds(e.target.checked ? cancellableItems.map((i) => i.id) : [])}
                      className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                    />
                    <span>Select All ({cancellableItems.length})</span>
                  </label>
                  {selectedCancelIds.length > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(cancellingItemId)}
                      onClick={async () => {
                        for (const id of selectedCancelIds) {
                          const target = cancellableItems.find((i) => i.id === id);
                          if (target) await handleRequestCancellation(target);
                        }
                        setSelectedCancelIds([]);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      {cancellingItemId ? 'Sending...' : `Cancel Selected (${selectedCancelIds.length})`}
                    </button>
                  )}
                </div>
              )}
              {existingItems.map((oi) => {
                const prep = String(oi.prepStatus || 'PENDING').toUpperCase();
                const isBlocked = NON_CANCELLABLE_PREP.has(prep);
                const hasPending = pendingCancelItemIds.has(oi.id);
                const isSelected = selectedCancelIds.includes(oi.id);
                return (
                  <div
                    key={oi.id}
                    className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {!isBlocked && !hasPending && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) =>
                              setSelectedCancelIds((prev) =>
                                e.target.checked ? [...prev, oi.id] : prev.filter((id) => id !== oi.id)
                              )
                            }
                            className="w-4 h-4 mt-0.5 accent-rose-600 rounded cursor-pointer shrink-0"
                          />
                        )}
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <strong className="text-xs font-extrabold text-stone-900 dark:text-white">
                              {oi.quantity} × {oi.nameSnapshot || oi.menuItem?.name}
                            </strong>
                            {oi.isAddedAfterOrder && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                                Newly Added
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                            {formatPrice(oi.subtotal)} • Prep: <strong className="uppercase">{prep}</strong> • Payment: <strong className="uppercase">{oi.paymentStatus}</strong>
                          </span>
                        </div>
                      </div>
                      {hasPending ? (
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-black bg-amber-500/15 text-amber-500 shrink-0">
                          <Clock className="w-3 h-3" /> Pending Review
                        </span>
                      ) : isBlocked ? (
                        <span className="px-2 py-1 rounded-lg text-[10px] font-black bg-stone-200 dark:bg-stone-800 text-stone-500 shrink-0">
                          {prep === 'CANCELLED' ? 'Cancelled' : 'Cannot Cancel'}
                        </span>
                      ) : null}
                    </div>

                    {!isBlocked && !hasPending && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={cancelReasons[oi.id] || ''}
                          onChange={(e) => setCancelReasons((prev) => ({ ...prev, [oi.id]: e.target.value }))}
                          placeholder="Optional reason (e.g. ordered by mistake)"
                          className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-700 text-xs text-stone-900 dark:text-white focus:outline-none focus:border-rose-500"
                        />
                        <button
                          type="button"
                          disabled={cancellingItemId === oi.id}
                          onClick={() => handleRequestCancellation(oi)}
                          className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-extrabold cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {cancellingItemId === oi.id ? 'Sending...' : 'Request Cancel'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            );
          })()}
        </div>

        {/* Footer Summary & Payment (for Add / Increase tabs) */}
        {(activeTab === 'add' || activeTab === 'increase') && (
          <div className="px-5 py-4 border-t border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/90 space-y-3">
            {/* Payment Method Selector */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-black uppercase text-stone-500 dark:text-stone-400 mr-1">Pay Extra With:</span>
              {paymentSettings.codEnabled && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('COD')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border flex items-center gap-1.5 cursor-pointer ${
                    paymentMethod === 'COD'
                      ? 'bg-[#E85D2A] text-white border-[#E85D2A]'
                      : 'bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-300 dark:border-stone-700'
                  }`}
                >
                  <Banknote className="w-3.5 h-3.5" /> Cash (Counter)
                </button>
              )}
              {paymentSettings.onlineEnabled && ['Easypaisa', 'JazzCash'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMethod(m)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border flex items-center gap-1.5 cursor-pointer ${
                    paymentMethod === m
                      ? 'bg-[#E85D2A] text-white border-[#E85D2A]'
                      : 'bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-300 dark:border-stone-700'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" /> {m}
                </button>
              ))}
            </div>

            {/* Amount Breakdown */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5 text-stone-500 dark:text-stone-400 font-semibold">
                <div>Original Order: <strong className="text-stone-800 dark:text-stone-200">{formatPrice(originalTotal)}</strong></div>
                <div>Additional Payable Now: <strong className="text-[#E85D2A] text-sm font-black">{formatPrice(additionalAmount)}</strong></div>
                <div>Updated Total After Payment: <strong className="text-emerald-600 dark:text-emerald-400">{formatPrice(previewUpdatedTotal)}</strong></div>
              </div>

              <button
                type="button"
                disabled={additionList.length === 0 || submitting}
                onClick={handleConfirmAdditions}
                className="px-5 py-3 rounded-xl bg-[#E85D2A] hover:bg-[#D94E1B] disabled:opacity-40 text-white text-xs font-black shadow-lg shadow-orange-500/20 flex items-center gap-2 cursor-pointer"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>
                  {submitting
                    ? 'Processing...'
                    : `Confirm & Pay Extra (${formatPrice(additionalAmount)})`}
                </span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'remove' && (
          <div className="px-5 py-3 border-t border-stone-200 dark:border-stone-800 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-stone-200 dark:bg-stone-800 text-stone-800 dark:text-white text-xs font-extrabold cursor-pointer flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default OrderEditModal;
