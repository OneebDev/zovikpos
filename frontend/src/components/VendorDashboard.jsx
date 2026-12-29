import  { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import api from '../services/api';
import { getSocket } from '../services/socket';
import { resolveTableLabel } from '../utils/customerTableLabel';
import AdminMenuView from './admin/views/AdminMenuView';
import {
  Check,
  X,
  ShieldAlert,
  ShoppingCart,
  RefreshCw,
  AlertCircle,
  Trash2,
  Banknote,
  Upload,
  Image as ImageIcon,
  AlertTriangle,
  Volume2,
  VolumeX,
  FileText,
  Printer,
} from 'lucide-react';
import DemoStatusBadge from './DemoStatusBadge';
import AppBackground from './common/AppBackground';
import DateTimePicker from './common/DateTimePicker';
import { paymentMethodLabel } from '../utils/paymentMethods';
import { isOrderDeletedEvent, mergeOrderList, mergeOrderRecord, orderStoreFromList, removeDeletedOrders, stableOrderSort } from '../utils/liveOrderStore';

const VendorDashboard = ({ user }) => {
  const [orderStore, setOrderStore] = useState({});
  const orders = useMemo(() => stableOrderSort(Object.values(orderStore)), [orderStore]);
  const [menu, setMenu] = useState([]);
  const [activeTab, setActiveTab] = useState(() => localStorage.getItem('vendor_activeTab') || 'verification'); // 'verification', 'active', 'menu'
  const [, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const latestSequenceRef = useRef(0);
  const latestSequenceByIdRef = useRef({});
  const fetchRequestRef = useRef(0);
  const fetchControllerRef = useRef(null);
  const mountedRef = useRef(false);
  const optimisticOrdersRef = useRef({});

  // Menu Search & Filter States

  // Payment availability settings state
  const [paymentSettings, setPaymentSettings] = useState({ codEnabled: true, onlineEnabled: true });

  // Receipt Modal viewer state
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');

  // Menu item CRUD modal states
  const [showModal, setShowModal] = useState(false); // false, 'add', 'edit'
  const [deleteConfirmItem, setDeleteConfirmItem] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [savingMenuItem, setSavingMenuItem] = useState(false);

  const fileInputRef = useRef(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [pendingBase64, setPendingBase64] = useState(null);
  const [imageError, setImageError] = useState('');

  const [modalData, setModalData] = useState({
    id: null,
    name: '',
    price: '',
    type: 'food',
    category: 'Fast Food',
    stock: '50',
    prepTime: '5',
    imageUrl: '',
    description: '',
    isActive: true,
  });

  const showToast = (msg, type = 'success') => {
    setToastMessage({ text: msg, type });
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Synthesized Web Audio Chime Sound
  const playOrderChime = useCallback(() => {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch (e) {
      console.warn('Audio chime warning:', e);
    }
  }, [soundEnabled]);
  const playOrderChimeRef = useRef(playOrderChime);
  playOrderChimeRef.current = playOrderChime;
  const writeOrders = useCallback((updater, source = 'optimistic') => {
    setOrderStore((previousStore) => {
      const previous = stableOrderSort(Object.values(previousStore));
      const nextOrders = typeof updater === 'function' ? updater(previous) : updater;
      const nextStore = orderStoreFromList(nextOrders);
      if (import.meta.env.DEV) {
        const ids = new Set([...Object.keys(previousStore), ...Object.keys(nextStore)]);
        ids.forEach((id) => {
          if (previousStore[id] !== nextStore[id]) console.debug(`[orders:${source}]`, id);
        });
      }
      return nextStore;
    });
  }, []);

  useEffect(() => {
    localStorage.setItem('vendor_activeTab', activeTab);
  }, [activeTab]);

  // Keyboard Hotkeys Listener (R to refresh, 1-3 to switch tabs, Esc to close modals)
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Don't trigger if user is typing in an input or textarea
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      if (e.key === 'Escape') {
        setSelectedOrder(null);
        setShowModal(false);
        setDeleteConfirmItem(null);
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        fetchOrders();
        fetchMenu();
        fetchPaymentSettings();
        showToast('Dashboard data refreshed via hotkey (R)');
      } else if (e.key === '1') {
        setActiveTab('verification');
      } else if (e.key === '2') {
        setActiveTab('active');
      } else if (e.key === '3') {
        setActiveTab('menu');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    fetchMenu();
    fetchPaymentSettings();

    const socket = getSocket();
    if (socket) {
      let debounceTimer;
      let pollTimer;
      const scheduleResync = () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => fetchOrders(), 300);
      };
      const recordSocketOrder = (order) => {
        if (!order || order.id == null) return;
        const id = String(order.id);
        latestSequenceByIdRef.current[id] = ++latestSequenceRef.current;
        const optimistic = optimisticOrdersRef.current[id];
        if (optimistic && (order.status === optimistic.status || order.paymentStatus === optimistic.paymentStatus)) {
          delete optimisticOrdersRef.current[id];
        }
        setOrderStore((previous) => mergeOrderRecord(previous, order, {
          optimisticStatus: optimistic?.status,
          preserveStatus: Boolean(optimistic && Date.now() < optimistic.expiresAt && order.status !== optimistic.status),
        }));
        if (import.meta.env.DEV) console.debug('[orders:socket]', order.id);
      };
      const handleOrderNew = (newOrder) => {
        playOrderChimeRef.current();
        recordSocketOrder(newOrder);
        showToast(`New Order #${newOrder.orderNumber || newOrder.id} received!`);
      };

      const handleOrderUpdate = (updatedOrder) => {
        if (isOrderDeletedEvent(updatedOrder)) {
          setOrderStore((previous) => removeDeletedOrders(previous, updatedOrder));
          return;
        }
        recordSocketOrder(updatedOrder);
      };

      const handlePaymentVerify = (updatedOrder) => {
        playOrderChimeRef.current();
        recordSocketOrder(updatedOrder);
        showToast(`Payment submitted for order #${updatedOrder.orderNumber || updatedOrder.id}`);
      };

      const handlePaymentSettings = (updatedSettings) => {
        setPaymentSettings(updatedSettings);
      };

      const handleMenuUpdate = () => {
        fetchMenu();
      };

      const handleInventoryUpdate = () => {
        fetchMenu();
      };
      const handleModificationEvent = (payload) => {
        playOrderChimeRef.current();
        if (payload?.orderNumber) {
          showToast(`Order edit update on ${payload.orderNumber}`);
        }
        scheduleResync();
      };
      const handleConnect = () => {
        scheduleResync();
        clearInterval(pollTimer);
        pollTimer = null;
      };
      const handleDisconnect = () => {
        if (!pollTimer) pollTimer = setInterval(fetchOrders, 30000);
      };

      socket.on('order:new', handleOrderNew);
      socket.on('order:update', handleOrderUpdate);
      socket.on('payment:verify', handlePaymentVerify);
      socket.on('paymentSettings:update', handlePaymentSettings);
      socket.on('menu:update', handleMenuUpdate);
      socket.on('inventory:update', handleInventoryUpdate);
      socket.on('order:modification', handleModificationEvent);
      socket.on('order:items_added', handleModificationEvent);
      socket.on('order:cancellation_request', scheduleResync);
      socket.on('order:cancellation_decision', scheduleResync);
      socket.on('analytics:update', scheduleResync);
      socket.on('connect', handleConnect);
      socket.on('disconnect', handleDisconnect);
      if (!socket.connected) handleDisconnect();
      scheduleResync();

      return () => {
        mountedRef.current = false;
        clearTimeout(debounceTimer);
        clearInterval(pollTimer);
        fetchControllerRef.current?.abort();
        socket.off('order:new', handleOrderNew);
        socket.off('order:update', handleOrderUpdate);
        socket.off('payment:verify', handlePaymentVerify);
        socket.off('paymentSettings:update', handlePaymentSettings);
        socket.off('menu:update', handleMenuUpdate);
        socket.off('inventory:update', handleInventoryUpdate);
        socket.off('order:modification', handleModificationEvent);
        socket.off('order:items_added', handleModificationEvent);
        socket.off('order:cancellation_request', scheduleResync);
        socket.off('order:cancellation_decision', scheduleResync);
        socket.off('analytics:update', scheduleResync);
        socket.off('connect', handleConnect);
        socket.off('disconnect', handleDisconnect);
      };
    }
    return () => { mountedRef.current = false; fetchControllerRef.current?.abort(); };
  }, []);

  const fetchOrders = async () => {
    const requestId = ++fetchRequestRef.current;
    const startedAtSequence = latestSequenceRef.current;
    fetchControllerRef.current?.abort();
    const controller = new AbortController();
    fetchControllerRef.current = controller;
    setLoading(true);
    try {
      const response = await api.get('/orders', { signal: controller.signal });
      if (requestId !== fetchRequestRef.current || !mountedRef.current) return;
      setOrderStore((previous) => mergeOrderList(previous, response.data.orders, {
        startedAtSequence,
        latestSequenceById: latestSequenceByIdRef.current,
        latestRequest: requestId === fetchRequestRef.current,
        optimisticStatuses: optimisticOrdersRef.current,
      }));
      if (import.meta.env.DEV) response.data.orders.forEach((order) => console.debug('[orders:fetch]', order.id));
    } catch (err) {
      if (controller.signal.aborted || err.name === 'CanceledError' || err.code === 'ERR_CANCELED') return;
      console.error(err);
      setError('Failed to fetch orders.');
    } finally {
      if (requestId === fetchRequestRef.current && mountedRef.current) setLoading(false);
    }
  };

  const fetchMenu = async () => {
    try {
      const response = await api.get('/menu?all=true');
      setMenu(response.data.items);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchPaymentSettings = async () => {
    try {
      const res = await api.get('/payments/settings');
      setPaymentSettings(res.data);
    } catch (e) {
      console.warn('Fetch payment settings warning:', e.message);
    }
  };

  const handleTogglePaymentSetting = async (key, newValue) => {
    try {
      const res = await api.put('/payments/settings', { [key]: newValue });
      setPaymentSettings(res.data.settings);
      const label = key === 'codEnabled' ? 'Pay at Counter (COD)' : 'Online Payment';
      showToast(`${label} is now ${newValue ? 'OPEN' : 'CLOSED'}`);
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.error || 'Failed to update payment availability.');
    }
  };

  const [pendingVerifyingIds, setPendingVerifyingIds] = useState(new Set());

  const applyOptimisticOrder = (nextOrder, previousOrder) => {
    const id = String(nextOrder.id);
    optimisticOrdersRef.current[id] = {
      status: nextOrder.status,
      paymentStatus: nextOrder.paymentStatus,
      expiresAt: Date.now() + 5000,
      previousOrder,
    };
    latestSequenceByIdRef.current[id] = ++latestSequenceRef.current;
    writeOrders((prev) => prev.map((order) => order.id === nextOrder.id ? nextOrder : order), 'optimistic');
  };
  const acceptServerOrder = (order) => {
    if (!order?.id) return;
    delete optimisticOrdersRef.current[String(order.id)];
    latestSequenceByIdRef.current[String(order.id)] = ++latestSequenceRef.current;
    setOrderStore((previous) => mergeOrderRecord(previous, order));
    if (import.meta.env.DEV) console.debug('[orders:fetch]', order.id);
  };
  const rollbackOptimisticOrder = (orderId, previousOrder) => {
    const id = String(orderId);
    if (!optimisticOrdersRef.current[id]) return;
    delete optimisticOrdersRef.current[id];
    latestSequenceByIdRef.current[id] = ++latestSequenceRef.current;
    writeOrders((prev) => prev.map((order) => order.id === orderId ? previousOrder : order), 'optimistic');
  };

  const handleVerifyPayment = async (orderId) => {
    if (pendingVerifyingIds.has(orderId)) return;
    setPendingVerifyingIds((prev) => new Set(prev).add(orderId));
    setError('');

    // Snapshot previous order for rollback if API call fails
    const prevOrder = orders.find((o) => o.id === orderId);
    const optimisticUpdatedOrder = prevOrder
      ? { ...prevOrder, paymentStatus: 'VERIFIED', status: 'PAID' }
      : null;

    if (optimisticUpdatedOrder) {
      applyOptimisticOrder(optimisticUpdatedOrder, prevOrder);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(optimisticUpdatedOrder);
      }
    }

    try {
      const idempotencyKey = globalThis.crypto?.randomUUID?.() || `verify-${orderId}-${Date.now()}`;
      const response = await api.put(`/payments/${orderId}/verify`, { approve: true }, {
        headers: { 'Idempotency-Key': idempotencyKey }
      });
      const finalOrder = response.data.order;
      acceptServerOrder(finalOrder);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(finalOrder);
      }
      showToast(`Payment verified for order ${finalOrder.orderNumber || `#000${orderId}`}`);
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.error || 'Failed to verify payment.');
      // Rollback optimistic change
      if (prevOrder) {
        rollbackOptimisticOrder(orderId, prevOrder);
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder(prevOrder);
        }
      }
    } finally {
      setPendingVerifyingIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
    }
  };

  const handleRejectPayment = async (orderId) => {
    if (pendingVerifyingIds.has(orderId)) return;
    setPendingVerifyingIds((prev) => new Set(prev).add(orderId));
    setError('');

    const prevOrder = orders.find((o) => o.id === orderId);
    const optimisticUpdatedOrder = prevOrder
      ? { ...prevOrder, paymentStatus: 'FAILED', status: 'PAYMENT_FAILED' }
      : null;

    if (optimisticUpdatedOrder) {
      applyOptimisticOrder(optimisticUpdatedOrder, prevOrder);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(optimisticUpdatedOrder);
      }
    }

    try {
      const idempotencyKey = globalThis.crypto?.randomUUID?.() || `reject-${orderId}-${Date.now()}`;
      const response = await api.put(`/payments/${orderId}/verify`, {
        approve: false,
        reason: 'Payment verification rejected by staff.',
      }, {
        headers: { 'Idempotency-Key': idempotencyKey }
      });
      const finalOrder = response.data.order;
      acceptServerOrder(finalOrder);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(finalOrder);
      }
      showToast(`Payment rejected for order ${finalOrder.orderNumber || `#000${orderId}`}`, 'error');
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.error || 'Failed to reject payment.');
      if (prevOrder) {
        rollbackOptimisticOrder(orderId, prevOrder);
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder(prevOrder);
        }
      }
    } finally {
      setPendingVerifyingIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
    }
  };

  const handleUpdateStatus = async (orderId, nextStatus) => {
    setError('');
    const prevOrder = orders.find((o) => o.id === orderId);
    const optimisticUpdatedOrder = prevOrder ? { ...prevOrder, status: nextStatus } : null;

    if (optimisticUpdatedOrder) {
      applyOptimisticOrder(optimisticUpdatedOrder, prevOrder);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(optimisticUpdatedOrder);
      }
    }

    try {
      const response = await api.put(`/orders/${orderId}/status`, { status: nextStatus });
      const finalOrder = response.data.order;
      acceptServerOrder(finalOrder);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(finalOrder);
      }
      showToast(`Order status updated to ${nextStatus}`);
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.error || 'Failed to update order status.');
      if (prevOrder) {
        rollbackOptimisticOrder(orderId, prevOrder);
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder(prevOrder);
        }
      }
    }
  };







  const handleImageFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setImageError('');

    const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type.toLowerCase())) {
      const msg = 'Invalid file format. Only JPG, JPEG, PNG, and WEBP formats are supported.';
      setImageError(msg);
      showToast(msg, 'error');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      const msg = 'File size exceeds maximum allowed limit of 5MB.';
      setImageError(msg);
      showToast(msg, 'error');
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result;
      setPendingBase64(base64String);
      setImagePreview(base64String);
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = () => {
    setPendingBase64(null);
    setImagePreview(null);
    setModalData((prev) => ({ ...prev, imageUrl: '' }));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmitMenuItem = async (e) => {
    e.preventDefault();
    setError('');
    setSavingMenuItem(true);

    try {
      let finalImageUrl = modalData.imageUrl?.trim() || null;

      if (pendingBase64) {
        const uploadRes = await api.post('/menu/upload-image', {
          imageBase64: pendingBase64,
        });
        finalImageUrl = uploadRes.data.imageUrl;
      }

      const payload = {
        name: modalData.name.trim(),
        price: parseFloat(modalData.price),
        type: modalData.type,
        category: modalData.category.trim(),
        stock: parseInt(modalData.stock, 10) || 0,
        prepTime: parseInt(modalData.prepTime, 10) || 5,
        imageUrl: finalImageUrl,
        description: modalData.description?.trim() || null,
        isActive: modalData.isActive,
      };

      if (showModal === 'add') {
        const response = await api.post('/menu', payload);
        setMenu((prev) => [response.data.item, ...prev]);
        showToast(`Menu item "${payload.name}" added successfully!`);
      } else if (showModal === 'edit') {
        const response = await api.put(`/menu/${modalData.id}`, payload);
        setMenu((prev) => prev.map((it) => (it.id === modalData.id ? response.data.item : it)));
        showToast(`Menu item "${payload.name}" updated successfully!`);
      }
      setShowModal(false);
      fetchMenu();
    } catch (err) {
      console.error('Submit menu error:', err);
      setError(err.response?.data?.error || 'Failed to save menu item.');
      showToast(err.response?.data?.error || 'Failed to save menu item.', 'error');
    } finally {
      setSavingMenuItem(false);
    }
  };

  const handleDeleteMenuItem = async () => {
    if (!deleteConfirmItem) return;
    try {
      await api.delete(`/menu/${deleteConfirmItem.id}`);
      setMenu((prev) => prev.filter((it) => it.id !== deleteConfirmItem.id));
      showToast(`Menu item "${deleteConfirmItem.name}" deleted successfully!`);
      setDeleteConfirmItem(null);
      fetchMenu();
    } catch (err) {
      console.error('Delete menu error:', err);
      setError(err.response?.data?.error || 'Failed to delete menu item.');
      showToast(err.response?.data?.error || 'Failed to delete menu item.', 'error');
    }
  };

  const handleVerifyModification = async (orderId, modificationId, approve) => {
    const key = `mod-${modificationId}`;
    if (pendingVerifyingIds.has(key)) return;
    setPendingVerifyingIds((prev) => new Set(prev).add(key));
    setError('');
    try {
      const idempotencyKey = globalThis.crypto?.randomUUID?.() || `verify-mod-${modificationId}-${Date.now()}`;
      const res = await api.put(
        `/orders/${orderId}/modifications/${modificationId}/verify`,
        {
          approve,
          reason: approve
            ? 'Additional cash payment verified by cashier.'
            : 'Additional payment rejected by cashier.',
        },
        { headers: { 'Idempotency-Key': idempotencyKey } }
      );
      if (res.data?.order) {
        acceptServerOrder(res.data.order);
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder(res.data.order);
        }
      }
      showToast(
        approve
          ? 'Additional payment verified and new items released to kitchen!'
          : 'Additional payment rejected. Original order unchanged.',
        approve ? 'success' : 'error'
      );
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to process additional payment.');
    } finally {
      setPendingVerifyingIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  // Sub-tab inside Payment Verification: 'all' | 'cod' | 'online'
  const [verificationSubTab, setVerificationSubTab] = useState('all');

  // Pending additional payments from After Order Edit
  const pendingAddOnModifications = useMemo(() => {
    const list = [];
    for (const o of orders) {
      if (['CANCELLED', 'COMPLETED', 'REFUNDED'].includes(o.status)) continue;
      for (const m of (o.modifications || [])) {
        if (m.status === 'PENDING_PAYMENT') {
          list.push({ order: o, modification: m });
        }
      }
    }
    return list;
  }, [orders]);

  // Auto-verified online additional payments for cashier visibility
  const verifiedOnlineAddOns = useMemo(() => {
    const list = [];
    for (const o of orders) {
      for (const m of (o.modifications || [])) {
        if (m.status === 'COMPLETED' && m.paymentMethod && m.paymentMethod !== 'COD') {
          list.push({ order: o, modification: m });
        }
      }
    }
    return list.slice(0, 6);
  }, [orders]);

  // Filter orders for Payment Verification Tab (both COD & Online)
  const verificationOrders = useMemo(() => orders.filter(
    (o) =>
      ['PENDING', 'PAYMENT_PENDING'].includes(o.status) ||
      ['UNPAID', 'PENDING_VERIFICATION'].includes(o.paymentStatus)
  ).filter((o) => !['CANCELLED', 'COMPLETED', 'PAID', 'REFUNDED'].includes(o.status)), [orders]);

  const codVerificationOrders = useMemo(() => verificationOrders.filter((o) => o.paymentMethod === 'COD'), [verificationOrders]);
  const onlineVerificationOrders = useMemo(() => verificationOrders.filter((o) => o.paymentMethod !== 'COD'), [verificationOrders]);

  const displayedVerificationOrders = useMemo(() => {
    if (verificationSubTab === 'cod') return codVerificationOrders;
    if (verificationSubTab === 'online') return onlineVerificationOrders;
    return verificationOrders;
  }, [verificationSubTab, verificationOrders, codVerificationOrders, onlineVerificationOrders]);

  const activeOrders = useMemo(() => orders.filter((o) => ['PAID', 'PREPARING', 'READY'].includes(o.status)), [orders]);

  // Compute Live Metrics
  const metrics = useMemo(() => {
    const todaySales = orders
      .filter((o) => ['PAID', 'PREPARING', 'READY', 'COMPLETED'].includes(o.status))
      .reduce((sum, o) => sum + (o.total || 0), 0);

    const lowStockCount = menu.filter((it) => (it.stock ?? 50) <= 5 && (it.stock ?? 50) > 0).length;
    const outOfStockCount = menu.filter((it) => (it.stock ?? 50) <= 0 || it.isActive === false).length;

    return {
      todaySales,
      activeCount: activeOrders.length,
      verificationCount: verificationOrders.length + pendingAddOnModifications.filter((x) => x.modification.paymentMethod === 'COD').length,
      lowStockCount,
      outOfStockCount,
    };
  }, [orders, menu, activeOrders, verificationOrders, pendingAddOnModifications]);

  return (
    <div className="responsive-shell staff-theme-root staff-cashier-root min-h-screen text-[var(--text-main)] p-4 sm:p-6 relative selection:bg-[var(--sb-primary)]/30 font-sans">
      <AppBackground />

      <div className="staff-cashier-content max-w-7xl mx-auto space-y-5 relative z-10">

        {/* Mode Indicator & Top Header */}
        <div className="staff-cashier-header flex items-center justify-between px-4 sm:px-6 py-3.5 rounded-2xl shadow-lg border border-[var(--border-color)]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 text-orange-400 flex items-center justify-center shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-black tracking-tight text-[var(--text-main)]">Point of Sale</h1>
              <p className="text-[10px] font-semibold text-[var(--text-muted)]">Orders, payments, and menu availability</p>
            </div>
          </div>
          <DemoStatusBadge user={user} />
        </div>

        {/* ── 1. LIVE KDS & REVENUE QUICK-STATS BAR ───────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
          {/* Active Orders Queue */}
          <div className="bg-[var(--card-bg)] border border-[var(--border-color)] p-4 rounded-2xl flex items-center space-x-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 text-[var(--sb-primary-warm)] flex items-center justify-center shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider block">Active Queue</span>
              <strong className="text-lg font-black text-[var(--text-main)] font-mono">{metrics.activeCount} orders</strong>
            </div>
          </div>

          {/* Pending Verifications */}
          <div className="bg-[var(--card-bg)] border border-[var(--border-color)] p-4 rounded-2xl flex items-center space-x-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider block">Verifications</span>
              <strong className="text-lg font-black text-amber-400 font-mono">{metrics.verificationCount} pending</strong>
            </div>
          </div>

          {/* Today's Sales */}
          <div className="bg-[var(--card-bg)] border border-[var(--border-color)] p-4 rounded-2xl flex items-center space-x-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Banknote className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider block">Approved Sales</span>
              <strong className="text-lg font-black text-emerald-400 font-mono">Rs. {metrics.todaySales.toFixed(0)}</strong>
            </div>
          </div>

          {/* Live Socket & Audio Controls */}
          <div className="bg-[var(--card-bg)] border border-[var(--border-color)] p-4 rounded-2xl flex items-center justify-between shadow-lg">
            <div className="flex items-center space-x-2">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
              </span>
              <div>
                <span className="text-[10px] font-extrabold text-emerald-400 uppercase tracking-wider block">POS Live Sync</span>
                <span className="text-[11px] text-[var(--text-muted)] font-bold">Connected</span>
              </div>
            </div>

            <button
              onClick={() => {
                setSoundEnabled(!soundEnabled);
                showToast(`Audio alerts ${!soundEnabled ? 'Enabled' : 'Disabled'}`);
              }}
              aria-label={soundEnabled ? 'Mute audio alerts' : 'Enable audio alerts'}
              className={`p-2 rounded-xl border transition-all cursor-pointer ${
                soundEnabled
                  ? 'bg-orange-500/15 border-orange-500/30 text-[var(--sb-primary-warm)]'
                  : 'bg-[var(--card-bg)] border-[var(--border-color)] text-[var(--text-muted)]'
              }`}
              title={soundEnabled ? 'Audio Alerts ON' : 'Audio Alerts OFF'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Toast Notification Banner */}
        {toastMessage && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between shadow-xl animate-fade-in ${
              toastMessage.type === 'error'
                ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
            }`}
          >
            <div className="flex items-center space-x-2">
              <Check className="w-4 h-4" />
              <span>{toastMessage.text}</span>
            </div>
          </div>
        )}

        {/* System Error Message */}
        {error && (
          <div className="p-4 bg-rose-500/15 border border-rose-500/30 text-rose-400 rounded-2xl text-xs font-bold flex items-center justify-between gap-2 shadow-lg">
            <div className="flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button type="button" onClick={() => setError("")} aria-label="Dismiss error" className="text-base leading-none px-1 hover:opacity-70">×</button>
          </div>
        )}

        {/* ── 2. PAYMENT METHOD CONTROL SECTION ───────────────────────────────── */}
        <div className="bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl p-5 shadow-xl space-y-4">
          <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-3">
            <h2 className="font-extrabold text-xs tracking-wider uppercase text-[var(--text-main)] font-display flex items-center space-x-2">
              <Banknote className="w-4 h-4 text-[var(--sb-primary)]" />
              <span>Payment Method Control</span>
            </h2>
            <span className="text-[11px] text-[var(--text-muted)] font-medium">Customer Checkout Availability</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Pay at Counter (COD) Card */}
            <div className="p-4 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl flex items-center justify-between">
              <div className="space-y-1.5">
                <span className="text-sm font-bold text-[var(--text-main)]">💵 Pay at Counter (COD)</span>
                <div>
                  <span
                    className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded text-[10px] font-black uppercase ${
                      paymentSettings.codEnabled
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${paymentSettings.codEnabled ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                    <span>{paymentSettings.codEnabled ? 'OPEN' : 'CLOSED'}</span>
                  </span>
                </div>
              </div>

              <button
                onClick={() => handleTogglePaymentSetting('codEnabled', !paymentSettings.codEnabled)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  paymentSettings.codEnabled
                    ? 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md'
                }`}
              >
                {paymentSettings.codEnabled ? 'Close COD' : 'Open COD'}
              </button>
            </div>

            {/* Online Payment Card */}
            <div className="p-4 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl flex items-center justify-between">
              <div className="space-y-1.5">
                <span className="text-sm font-bold text-[var(--text-main)]">🌐 Online Payment</span>
                <div>
                  <span
                    className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded text-[10px] font-black uppercase ${
                      paymentSettings.onlineEnabled
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${paymentSettings.onlineEnabled ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                    <span>{paymentSettings.onlineEnabled ? 'OPEN' : 'CLOSED'}</span>
                  </span>
                </div>
              </div>

              <button
                onClick={() => handleTogglePaymentSetting('onlineEnabled', !paymentSettings.onlineEnabled)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  paymentSettings.onlineEnabled
                    ? 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md'
                }`}
              >
                {paymentSettings.onlineEnabled ? 'Close Online' : 'Open Online'}
              </button>
            </div>
          </div>
        </div>

        {/* ── 3. SEGMENTED NAVIGATION TABS ────────────────────────────────────── */}
        <div className="bg-[var(--card-bg)] border border-[var(--border-color)] p-1.5 rounded-2xl shadow-xl">
          <div className="flex flex-col sm:flex-row gap-1.5 w-full">
            {[
              { id: 'verification', label: 'Payment Verifications (Hotkey 1)', count: verificationOrders.length },
              { id: 'active', label: 'Audit Order Queue (Hotkey 2)', count: activeOrders.length },
              { id: 'history', label: 'Completed History', count: orders.filter((o) => o.status === 'COMPLETED').length },
              { id: 'menu', label: 'Menu Availability (Hotkey 3)', count: null },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 flex items-center justify-center space-x-2 py-3 px-4 rounded-xl text-xs font-extrabold transition-all duration-200 cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-[var(--sb-primary)] text-white shadow-lg shadow-[var(--sb-primary)]/20 border border-[var(--sb-primary-warm)]/30'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--card-bg)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span
                    className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-black ${
                      activeTab === tab.id
                        ? 'bg-white/20 text-white'
                        : 'bg-white/[0.08] text-orange-300'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* ── TAB 1: PAYMENT VERIFICATIONS ────────────────────────────────────── */}
        {activeTab === 'verification' && (
          <div className="space-y-4">
            {/* Sub-Filters: All, Cash at Counter (COD), Online Payments */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setVerificationSubTab('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                  verificationSubTab === 'all'
                    ? 'bg-white/10 text-white border-white/20 shadow-sm'
                    : 'text-[var(--text-muted)] border-transparent hover:text-[var(--text-main)] hover:bg-white/5'
                }`}
              >
                All Verifications ({verificationOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setVerificationSubTab('cod')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                  verificationSubTab === 'cod'
                    ? 'bg-amber-500/20 text-amber-400 border-amber-500/30 shadow-sm'
                    : 'text-[var(--text-muted)] border-transparent hover:text-amber-400 hover:bg-amber-500/10'
                }`}
              >
                💵 Cash at Counter ({codVerificationOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setVerificationSubTab('online')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                  verificationSubTab === 'online'
                    ? 'bg-orange-500/20 text-orange-400 border-orange-500/30 shadow-sm'
                    : 'text-[var(--text-muted)] border-transparent hover:text-orange-400 hover:bg-orange-500/10'
                }`}
              >
                💳 Online Payments ({onlineVerificationOrders.length})
              </button>
            </div>

            {/* Pending Additional Payments (After Order Edit) */}
            {pendingAddOnModifications.length > 0 && (
              <div className="p-4 bg-[var(--card-bg)] border border-[#E85D2A]/40 rounded-2xl space-y-3 shadow-md">
                <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2">
                  <h4 className="font-extrabold text-[var(--text-main)] text-xs uppercase tracking-wider font-mono">
                    Additional Payments Pending ({pendingAddOnModifications.length})
                  </h4>
                  <span className="text-[10px] text-amber-400 font-bold">Original items already paid / untouched</span>
                </div>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {pendingAddOnModifications.map(({ order, modification }) => {
                    const isCash = modification.paymentMethod === 'COD';
                    const busy = pendingVerifyingIds.has(`mod-${modification.id}`);
                    return (
                      <div key={modification.id} className="p-3.5 bg-[var(--bg-color)] border border-amber-500/30 rounded-xl space-y-2.5 text-xs">
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <strong className="font-mono text-[var(--text-main)] block">{order.orderNumber}</strong>
                            <span className="text-[10px] text-[var(--text-muted)]">{resolveTableLabel(order)} • Add-on #{modification.id}</span>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[9px] font-black uppercase">
                            {isCash ? 'Cash Due' : `${modification.paymentMethod} Pending`}
                          </span>
                        </div>
                        <div className="text-[11px] space-y-0.5 text-[var(--text-muted)] border-y border-[var(--border-color)] py-1.5">
                          {(modification.items || []).map((it) => (
                            <div key={it.id} className="flex justify-between">
                              <span>{it.quantity} × {it.nameSnapshot}</span>
                              <span className="font-mono">Rs. {Number(it.subtotal || 0).toFixed(0)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-between text-[11px] font-mono">
                          <span className="text-[var(--text-muted)]">Original: Rs. {Number(order.originalTotal || order.total || 0).toFixed(0)}</span>
                          <strong className="text-emerald-400">+Rs. {Number(modification.amountDelta || 0).toFixed(2)}</strong>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleVerifyModification(order.id, modification.id, false)}
                            className="flex-1 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 text-[11px] font-bold cursor-pointer disabled:opacity-40"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={busy || !isCash}
                            onClick={() => handleVerifyModification(order.id, modification.id, true)}
                            className="flex-1 py-2 rounded-lg bg-[var(--sb-primary)] hover:bg-[var(--sb-primary-hover)] text-white text-[11px] font-bold cursor-pointer disabled:opacity-40"
                            title={!isCash ? 'Online payments auto-verify via PayFast' : 'Confirm cash received and send to kitchen'}
                          >
                            {busy ? '…' : (isCash ? 'Verify & Release' : 'Awaiting Gateway')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Auto-Verified Online Add-on Payments */}
            {verifiedOnlineAddOns.length > 0 && (
              <div className="p-3.5 bg-[var(--card-bg)] border border-emerald-500/25 rounded-2xl space-y-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">
                  Auto-Verified Online Add-on Payments
                </span>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                  {verifiedOnlineAddOns.map(({ order, modification }) => (
                    <div key={modification.id} className="p-2.5 rounded-xl bg-[var(--bg-color)] border border-emerald-500/20 flex justify-between items-center font-mono">
                      <div>
                        <strong className="text-[var(--text-main)] block">{order.orderNumber}</strong>
                        <span className="text-[10px] text-[var(--text-muted)]">{modification.paymentMethod} • {modification.paymentTxId || 'Verified'}</span>
                      </div>
                      <strong className="text-emerald-400">+Rs. {Number(modification.amountDelta || 0).toFixed(0)}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Cashier Pending Cancellation Requests */}
            {(() => {
              const pendingCancellations = orders.flatMap((ord) =>
                (ord.cancellationRequests || [])
                  .filter((req) => req.status === 'PENDING')
                  .map((req) => ({ ...req, order: ord }))
              );
              if (pendingCancellations.length === 0) return null;
              return (
                <div className="p-4 bg-[var(--card-bg)] border border-rose-500/40 rounded-2xl space-y-3 shadow-md mb-4">
                  <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                      <h4 className="font-extrabold text-rose-400 text-xs uppercase tracking-wider font-mono">
                        Cancellation Requests ({pendingCancellations.length})
                      </h4>
                    </div>
                    <span className="text-[10px] text-[var(--text-muted)] font-mono">Approve or Reject Item Removal</span>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {pendingCancellations.map((req) => (
                      <div key={req.id} className="p-3 bg-[var(--bg-color)] rounded-xl border border-rose-500/20 space-y-2 text-xs">
                        <div className="flex justify-between items-center">
                          <strong className="text-[var(--text-main)] font-mono">{req.order.orderNumber || `#${req.order.id}`}</strong>
                          <span className="text-[10px] text-amber-400 font-bold">{resolveTableLabel(req.order)}</span>
                        </div>
                        <div className="text-[11px] text-[var(--text-main)] font-semibold">
                          {req.orderItem?.quantity || 1} &times; {req.orderItem?.nameSnapshot || 'Item'}
                        </div>
                        {req.reason && (
                          <p className="text-[10px] text-[var(--text-muted)] italic">Reason: {req.reason}</p>
                        )}
                        <div className="flex gap-2 pt-1">
                          <button
                            onClick={async () => {
                              try {
                                await api.put(`/orders/${req.order.id}/cancellation-requests/${req.id}/decision`, { approve: false });
                                fetchOrders();
                              } catch (e) {
                                console.error('Reject cancellation failed:', e);
                              }
                            }}
                            className="flex-1 py-1.5 bg-stone-500/10 hover:bg-stone-500/20 text-[var(--text-main)] rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Reject
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                await api.put(`/orders/${req.order.id}/cancellation-requests/${req.id}/decision`, { approve: true });
                                fetchOrders();
                              } catch (e) {
                                console.error('Approve cancellation failed:', e);
                              }
                            }}
                            className="flex-1 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Approve Cancel
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Cashier Multi-Round Table Billing Overview (Rule 6) */}
            {(() => {
              const tableMap = {};
              for (const ord of orders) {
                if (['COMPLETED', 'CANCELLED', 'REJECTED', 'PAYMENT_FAILED'].includes(ord.status)) continue;
                const key = ord.sessionId || (ord.tableId ? `table_${ord.tableId}` : null);
                if (!key) continue;
                if (!tableMap[key]) {
                  tableMap[key] = {
                    key,
                    tableLabel: resolveTableLabel(ord),
                    customerName: ord.user?.name || 'Guest',
                    rounds: [],
                    totalAmount: 0,
                    dueAmount: 0,
                  };
                }
                tableMap[key].rounds.push(ord);
                const amt = Number(ord.total || 0);
                tableMap[key].totalAmount += amt;
                const isRoundPaid = ord.paymentStatus === 'PAID' || ord.paymentStatus === 'VERIFIED' || ['PAID', 'PREPARING', 'READY', 'COMPLETED'].includes(ord.status);
                if (!isRoundPaid) {
                  tableMap[key].dueAmount += amt;
                }
              }
              const multiRoundTables = Object.values(tableMap).filter((t) => t.rounds.length > 0);
              if (multiRoundTables.length === 0) return null;
              return (
                <div className="p-4 bg-[var(--card-bg)] border border-amber-500/30 rounded-2xl space-y-3 shadow-md mb-4">
                  <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
                      <h4 className="font-extrabold text-[var(--text-main)] text-xs uppercase tracking-wider font-mono">
                        Active Table Billing Statements ({multiRoundTables.length})
                      </h4>
                    </div>
                    <span className="text-[10px] text-[var(--text-muted)] font-mono font-bold">Grouped Multi-Round Totals</span>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {multiRoundTables.map((tbl) => (
                      <div key={tbl.key} className="p-3 bg-[var(--bg-color)] rounded-xl border border-[var(--border-color)] space-y-1.5 text-xs">
                        <div className="flex justify-between items-center">
                          <strong className="text-amber-400 font-extrabold">{tbl.tableLabel}</strong>
                          <span className="text-[10px] text-[var(--text-muted)]">{tbl.customerName}</span>
                        </div>
                        <div className="space-y-0.5 text-[10px] font-mono text-[var(--text-muted)]">
                          {tbl.rounds.map((r) => {
                            const isRoundPaid = r.paymentStatus === 'PAID' || r.paymentStatus === 'VERIFIED' || ['PAID', 'PREPARING', 'READY', 'COMPLETED'].includes(r.status);
                            return (
                              <div key={r.id} className="flex justify-between">
                                <span>Round {r.roundNumber || 1} ({r.orderNumber || `#${r.id}`})</span>
                                <span className={isRoundPaid ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                                  Rs. {Number(r.total || 0).toFixed(0)} {isRoundPaid ? '✓' : '(Due)'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="border-t border-[var(--border-color)] pt-1 flex justify-between font-extrabold font-mono text-xs">
                          <span className="text-[var(--text-main)]">Table Total:</span>
                          <span className="text-emerald-400">Rs. {tbl.totalAmount.toFixed(2)}</span>
                        </div>
                        {tbl.dueAmount > 0 && (
                          <div className="flex justify-between font-extrabold font-mono text-[11px] text-amber-400">
                            <span>Balance Due:</span>
                            <span>Rs. {tbl.dueAmount.toFixed(2)}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
              {displayedVerificationOrders.length === 0 ? (
                <div className="col-span-full py-16 text-center bg-[var(--card-bg)]/60 border border-[var(--border-color)] border-dashed rounded-3xl">
                  <ShieldAlert className="w-12 h-12 text-slate-600 mx-auto mb-3" />
                  <p className="text-sm font-bold text-[var(--text-main)]">
                    {verificationSubTab === 'cod'
                      ? 'No Pending Cash Verifications'
                      : verificationSubTab === 'online'
                      ? 'No Pending Online Verifications'
                      : 'No Pending Verifications'}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                    {verificationSubTab === 'online'
                      ? 'Online PayFast orders auto-verify upon completion and dispatch directly to kitchen.'
                      : 'Orders with pending cash or mobile wallet payment details will appear here.'}
                  </p>
                </div>
              ) : (
                displayedVerificationOrders.reduce((groups, ord) => {
                  const tableKey = ord.sessionId || (ord.tableId ? `table_${ord.tableId}` : `order_${ord.id}`);
                  const userKey = ord.userId || ord.user?.id || 'guest';
                  const methodKey = String(ord.paymentMethod || 'COD').toUpperCase();
                  const groupKey = `${tableKey}_${userKey}_${methodKey}`;
                  const existing = groups.find((g) => g.groupKey === groupKey);
                  if (existing) {
                    existing.orders.push(ord);
                    existing.totalAmount += Number(ord.total || 0);
                  } else {
                    groups.push({ groupKey, orders: [ord], totalAmount: Number(ord.total || 0) });
                  }
                  return groups;
                }, []).map((group) => {
                  const order = group.orders[0];
                  const isMulti = group.orders.length > 1;
                  return (
                <div
                  key={group.groupKey}
                  className="bg-[var(--card-bg)] border border-[var(--border-color)] hover:border-[var(--sb-primary)]/40 rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-lg hover:shadow-2xl transition-all duration-200 hover:-translate-y-0.5"
                >
                  <div className="space-y-3.5">
                    <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-3">
                      <div>
                        <span className="text-[10px] text-[var(--text-muted)] font-mono tracking-wider">
                          {isMulti ? `COMBINED (${group.orders.length} ROUNDS)` : 'ORDER NUMBER'}
                        </span>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-extrabold text-[var(--text-main)] text-base font-mono">
                            {isMulti ? resolveTableLabel(order) : (order.orderNumber || `#000${order.id}`)}
                          </h4>
                          {!isMulti && order.isAddOn && (
                            <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-400 rounded text-[9px] font-black uppercase tracking-wider">
                              Add-on R{order.roundNumber || 2}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold border uppercase ${
                          order.paymentMethod === 'COD'
                            ? 'text-amber-400 bg-amber-500/10 border-amber-500/20'
                            : 'text-orange-400 bg-orange-500/10 border-orange-500/20'
                        }`}
                      >
                        {paymentMethodLabel(order.paymentMethod)}
                      </span>
                    </div>

                    {isMulti && (
                      <div className="p-2.5 bg-[var(--bg-color)] rounded-xl border border-amber-500/20 space-y-1 text-[11px] font-mono">
                        {group.orders.map((r) => (
                          <div key={r.id} className="flex justify-between items-center">
                            <span className="text-[var(--text-muted)]">{r.orderNumber || `#${r.id}`} (R{r.roundNumber || 1})</span>
                            <span className="text-amber-400 font-bold">Rs. {Number(r.total || 0).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="p-3.5 bg-[var(--bg-color)] rounded-xl border border-[var(--border-color)] space-y-2 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-[var(--text-muted)]">TxID Ref:</span>
                        <strong className="text-[var(--text-main)] font-mono select-all bg-[var(--card-bg)] px-2 py-0.5 rounded border border-[var(--border-color)]">
                          {order.paymentTxId || 'COD / N/A'}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Customer:</span>
                        <strong className="text-[var(--text-main)]">{order.user?.name || 'Guest'}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Location / Table:</span>
                        <strong className="text-[var(--text-main)]">{resolveTableLabel(order)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Payment Status:</span>
                        <strong className="text-amber-400 font-bold uppercase text-[11px]">{order.paymentStatus}</strong>
                      </div>
                      {!isMulti && order.orderItems && order.orderItems.length > 0 && (
                        <div className="pt-2 mt-1 border-t border-[var(--border-color)] space-y-1">
                          {order.orderItems.map((it) => {
                            const isCancelled = String(it.prepStatus || '').toUpperCase() === 'CANCELLED';
                            return (
                              <div key={it.id} className={`flex justify-between items-center text-[11px] ${isCancelled ? 'opacity-50 line-through' : ''}`}>
                                <span className="text-[var(--text-main)] font-semibold truncate pr-2">
                                  {it.quantity} &times; {it.nameSnapshot || it.menuItem?.name || 'Item'} {isCancelled ? '(CANCELLED)' : ''}
                                </span>
                                <span className="text-[var(--text-muted)] font-mono shrink-0">
                                  Rs. {Number((it.priceSnapshot ?? it.price ?? 0) * it.quantity).toFixed(0)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="text-sm font-extrabold flex justify-between items-center pt-1">
                      <button
                        onClick={() => setSelectedOrder(order)}
                        className="text-xs text-orange-400 hover:text-orange-300 font-bold flex items-center space-x-1 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>View Details</span>
                      </button>
                      <span className="text-lg text-emerald-400 font-mono">Rs. {group.totalAmount.toFixed(2)}</span>
                    </div>
                  </div>

                  <div className="flex space-x-3 pt-2">
                    <button
                      onClick={async () => {
                        for (const o of group.orders) {
                          await handleRejectPayment(o.id);
                        }
                      }}
                      className="flex-1 py-2.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{isMulti ? 'Reject All' : 'Reject'}</span>
                    </button>
                    <button
                      onClick={async () => {
                        for (const o of group.orders) {
                          await handleVerifyPayment(o.id);
                        }
                      }}
                      className="flex-1 py-2.5 bg-[var(--sb-primary)] hover:bg-[var(--sb-primary-hover)] text-white rounded-xl text-xs font-bold shadow-md transition-all cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isMulti ? 'Verify & Approve All' : 'Verify & Approve'}</span>
                    </button>
                  </div>
                </div>
                  );
                })
            )}
            </div>
          </div>
        )}

        {/* ── TAB 2: AUDIT ORDER QUEUE ────────────────────────────────────────── */}
        {activeTab === 'active' && (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {activeOrders.length === 0 ? (
              <div className="col-span-full py-16 text-center bg-[var(--card-bg)]/60 border border-[var(--border-color)] border-dashed rounded-3xl">
                <ShoppingCart className="w-12 h-12 text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-bold text-[var(--text-main)]">Active Queue Empty</p>
                <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                  Active paid and preparing orders will appear here as they flow from the kitchen.
                </p>
              </div>
            ) : (
              activeOrders.map((order) => (
                <div
                  key={order.id}
                  className="bg-[var(--card-bg)] border border-[var(--border-color)] hover:border-[var(--sb-primary)]/40 rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-lg transition-all duration-200 hover:-translate-y-0.5"
                >
                  <div className="space-y-3.5">
                    <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-3">
                      <div>
                        <span className="text-[10px] text-[var(--text-muted)] font-mono tracking-wider">ORDER NUMBER</span>
                        <div className="flex items-center gap-2">
                          <h4 className="font-extrabold text-[var(--text-main)] text-base font-mono">{order.orderNumber || `#000${order.id}`}</h4>
                          {order.isAddOn && (
                            <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-400 rounded text-[9px] font-black uppercase tracking-wider">
                              Add-on R{order.roundNumber || 2}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                          order.status === 'PAID'
                            ? 'text-orange-400 bg-orange-500/15 border-orange-500/25'
                            : order.status === 'PREPARING'
                            ? 'text-orange-400 bg-orange-500/15 border-orange-500/25'
                            : 'text-emerald-400 bg-emerald-500/15 border-emerald-500/25 animate-pulse'
                        }`}
                      >
                        {order.status}
                      </span>
                    </div>

                    <div className="text-xs text-[var(--text-main)] space-y-2 bg-[var(--bg-color)] p-3.5 rounded-xl border border-[var(--border-color)]">
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Customer:</span>
                        <strong className="text-[var(--text-main)]">{order.user?.name || 'Guest'}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Location / Table:</span>
                        <strong className="text-[var(--text-main)]">{resolveTableLabel(order)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Items Count:</span>
                        <strong className="text-orange-400">
                          {order.orderItems?.reduce((acc, it) => acc + it.quantity, 0) || 0} items
                        </strong>
                      </div>
                      {order.orderItems && order.orderItems.length > 0 && (
                        <div className="pt-2 mt-1 border-t border-[var(--border-color)] space-y-1">
                          {order.orderItems.map((it) => {
                            const isCancelled = String(it.prepStatus || '').toUpperCase() === 'CANCELLED';
                            return (
                              <div key={it.id} className={`flex justify-between items-center text-[11px] ${isCancelled ? 'opacity-50 line-through' : ''}`}>
                                <span className="text-[var(--text-main)] font-semibold truncate pr-2">
                                  {it.quantity} &times; {it.nameSnapshot || it.menuItem?.name || 'Item'} {isCancelled ? '(CANCELLED)' : ''}
                                </span>
                                <span className="text-[var(--text-muted)] font-mono shrink-0">
                                  Rs. {Number((it.priceSnapshot ?? it.price ?? 0) * it.quantity).toFixed(0)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex justify-between items-center text-xs">
                      <div className="flex items-center gap-3">
                        <button
                          onClick={() => setSelectedOrder(order)}
                          className="text-xs text-orange-400 hover:text-orange-300 font-bold flex items-center space-x-1 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>View Details</span>
                        </button>
                        <button
                          onClick={() => {
                            const sessionOrders = order.sessionId
                              ? orders.filter((o) => o.sessionId === order.sessionId && !['CANCELLED', 'REJECTED', 'PAYMENT_FAILED'].includes(o.status))
                              : [order];
                            const rounds = sessionOrders.length > 0 ? sessionOrders : [order];
                            const totalAmt = rounds.reduce((s, r) => s + Number(r.total || 0), 0);
                            const rowsHtml = rounds.map((r, idx) => {
                              const hdr = rounds.length > 1 ? `<tr><td colspan="2" style="padding:6px 0;font-weight:bold;border-top:1px dashed #ccc">Round ${idx + 1}: ${r.orderNumber || `#${r.id}`}</td></tr>` : '';
                              const items = (r.orderItems || []).map((it) => {
                                const isCancelled = String(it.prepStatus || '').toUpperCase() === 'CANCELLED';
                                const st = isCancelled ? 'text-decoration:line-through;opacity:0.5;' : '';
                                return `<tr style="${st}"><td>${it.quantity} x ${it.nameSnapshot || it.menuItem?.name || 'Item'}${isCancelled ? ' (CANCELLED)' : ''}</td><td style="text-align:right">Rs ${Number((it.priceSnapshot ?? it.price ?? 0) * it.quantity).toFixed(0)}</td></tr>`;
                              }).join('');
                              return hdr + items;
                            }).join('');
                            const win = window.open('', '_blank', 'width=420,height=640');
                            if (win) {
                              win.document.write(`<html><head><title>Receipt ${order.orderNumber || order.id}</title><style>body{font-family:monospace;padding:20px;color:#111}h2,p{margin:4px 0;text-align:center}table{width:100%;border-collapse:collapse;margin:12px 0;font-size:13px}td{padding:4px 0}.tot{border-top:2px solid #111;padding-top:8px;font-size:16px;font-weight:bold;display:flex;justify-content:space-between}</style></head><body><h2>ZovikPOS Receipt</h2><p>${resolveTableLabel(order)} &bull; ${order.user?.name || 'Guest'}</p><p>${new Date(order.createdAt).toLocaleString()}</p><table>${rowsHtml}</table><div class="tot"><span>TOTAL</span><span>Rs ${totalAmt.toFixed(2)}</span></div><script>window.print();</script></body></html>`);
                              win.document.close();
                            }
                          }}
                          className="text-xs text-emerald-400 hover:text-emerald-300 font-bold flex items-center space-x-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print Receipt</span>
                        </button>
                      </div>
                      <span className="text-base font-extrabold text-emerald-400 font-mono">Rs. {Number(order.total || 0).toFixed(2)}</span>
                    </div>
                  </div>

                  <div className="flex space-x-3 pt-2">
                    {/* Send to Kitchen button commented out as orders flow automatically to kitchen */}
                    {/* {order.status === 'PAID' && (
                      <button
                        onClick={() => handleUpdateStatus(order.id, 'PREPARING')}
                        className="w-full py-2.5 bg-orange-600/20 hover:bg-orange-600/30 border border-orange-500/30 text-orange-300 rounded-xl text-xs font-bold transition-all cursor-pointer"
                      >
                        Send to Kitchen →
                      </button>
                    )} */}
                    {order.status === 'READY' && (
                      <button
                        onClick={() => handleUpdateStatus(order.id, 'COMPLETED')}
                        className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md transition-all cursor-pointer"
                      >
                        Mark Handed Over &amp; Complete
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ── TAB 3: MENU AVAILABILITY (SHARED ENHANCED ADMIN MENU VIEW) ──────────── */}
        {/* ── TAB 3B: COMPLETED HISTORY & REPRINT RECEIPT ────────────────────── */}
        {activeTab === 'history' && (() => {
          const fromTs = historyFrom ? new Date(historyFrom).getTime() : null;
          const toTs = historyTo ? new Date(historyTo).getTime() : null;
          const q = historySearch.trim().toLowerCase();

          const matchesFilter = (ord) => {
            const ts = new Date(ord.completedAt || ord.updatedAt || ord.createdAt).getTime();
            if (fromTs && ts < fromTs) return false;
            if (toTs && ts > toTs) return false;
            if (q) {
              const tbl = resolveTableLabel(ord).toLowerCase();
              const cname = String(ord.user?.name || '').toLowerCase();
              const cemail = String(ord.customerEmail || ord.user?.email || '').toLowerCase();
              const onum = String(ord.orderNumber || '').toLowerCase();
              if (!tbl.includes(q) && !cname.includes(q) && !cemail.includes(q) && !onum.includes(q)) return false;
            }
            return true;
          };

          const completedOrders = orders.filter((o) => o.status === 'COMPLETED' && matchesFilter(o));
          const cancelledInRange = orders.filter((o) => ['CANCELLED', 'REJECTED', 'PAYMENT_FAILED'].includes(o.status) && matchesFilter(o));

          const tableSummaryMap = {};
          for (const ord of completedOrders) {
            const tbl = resolveTableLabel(ord);
            if (!tableSummaryMap[tbl]) tableSummaryMap[tbl] = { tableLabel: tbl, ordersCount: 0, cancelledCount: 0, totalSales: 0, items: {} };
            tableSummaryMap[tbl].ordersCount += 1;
            tableSummaryMap[tbl].totalSales += Number(ord.total || 0);
            for (const it of ord.orderItems || []) {
              const name = it.nameSnapshot || it.menuItem?.name || 'Item';
              if (String(it.prepStatus || '').toUpperCase() === 'CANCELLED') {
                tableSummaryMap[tbl].cancelledCount += it.quantity || 1;
              } else {
                tableSummaryMap[tbl].items[name] = (tableSummaryMap[tbl].items[name] || 0) + (it.quantity || 1);
              }
            }
          }
          for (const ord of cancelledInRange) {
            const tbl = resolveTableLabel(ord);
            if (!tableSummaryMap[tbl]) tableSummaryMap[tbl] = { tableLabel: tbl, ordersCount: 0, cancelledCount: 0, totalSales: 0, items: {} };
            tableSummaryMap[tbl].cancelledCount += 1;
          }
          const todayTableSales = Object.values(tableSummaryMap).sort((a, b) => b.totalSales - a.totalSales);
          const todayGrandTotal = todayTableSales.reduce((s, t) => s + t.totalSales, 0);

          const groupedHistory = Object.values(
            completedOrders.reduce((acc, ord) => {
              const key = ord.sessionId || `order_${ord.id}`;
              if (!acc[key]) {
                acc[key] = {
                  key,
                  tableLabel: resolveTableLabel(ord),
                  customerName: ord.user?.name || 'Guest',
                  customerEmail: ord.customerEmail || ord.user?.email || '',
                  rounds: [],
                  totalAmount: 0,
                  latestAt: ord.completedAt || ord.updatedAt || ord.createdAt,
                };
              }
              acc[key].rounds.push(ord);
              acc[key].totalAmount += Number(ord.total || 0);
              return acc;
            }, {})
          );

          return (
            <div className="space-y-5">
              {/* Filter Bar: Quick Presets + Customer / Table + Date & Time (Hours/Min/Sec) */}
              <div className="p-4 bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase text-[var(--text-muted)] mr-1">Quick Range:</span>
                  {[
                    { label: 'Last 1 Hr', mins: 60 },
                    { label: 'Today', today: true },
                    { label: 'Last 24 Hrs', mins: 1440 },
                    { label: 'Last 7 Days', mins: 10080 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        const fmt = (d) => {
                          const p = (n) => String(n).padStart(2, '0');
                          return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
                        };
                        const now = new Date();
                        const start = preset.today
                          ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0)
                          : new Date(now.getTime() - preset.mins * 60000);
                        setHistoryFrom(fmt(start));
                        setHistoryTo(fmt(now));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[var(--bg-color)] hover:bg-[var(--sb-primary)]/15 border border-[var(--border-color)] hover:border-[var(--sb-primary)]/40 text-[11px] font-bold text-[var(--text-main)] cursor-pointer transition-all"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">Customer / Table / Order</label>
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Search Table 3, name, email..."
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-color)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">From (Date &amp; Time)</label>
                  <DateTimePicker value={historyFrom} onChange={setHistoryFrom} placeholder="Select start date & time" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">To (Date &amp; Time)</label>
                  <DateTimePicker value={historyTo} onChange={setHistoryTo} placeholder="Select end date & time" />
                </div>
                <button
                  type="button"
                  onClick={() => { setHistorySearch(''); setHistoryFrom(''); setHistoryTo(''); }}
                  className="px-4 py-2 rounded-xl bg-[var(--bg-color)] hover:bg-[var(--border-color)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] cursor-pointer"
                >
                  Clear Filters
                </button>
                </div>
              </div>

              {todayTableSales.length > 0 && (
                <div className="p-4 bg-[var(--card-bg)] border border-emerald-500/30 rounded-2xl space-y-3 shadow-md">
                  <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2">
                    <h4 className="font-extrabold text-[var(--text-main)] text-xs uppercase tracking-wider font-mono">
                      Table Sales &amp; Items Summary
                    </h4>
                    <span className="text-xs font-extrabold text-emerald-400 font-mono">
                      Grand Total: Rs. {todayGrandTotal.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {todayTableSales.map((t) => {
                      const itemEntries = Object.entries(t.items);
                      return (
                        <div key={t.tableLabel} className="p-3 bg-[var(--bg-color)] rounded-xl border border-[var(--border-color)] space-y-2 text-xs">
                          <div className="flex justify-between items-center">
                            <div>
                              <strong className="text-[var(--text-main)] block">{t.tableLabel}</strong>
                              <span className="text-[10px] text-[var(--text-muted)] font-mono">
                                {t.ordersCount} completed • <span className="text-rose-400">{t.cancelledCount} cancelled</span>
                              </span>
                            </div>
                            <span className="font-extrabold text-emerald-400 font-mono">Rs. {t.totalSales.toFixed(0)}</span>
                          </div>
                          {itemEntries.length > 0 && (
                            <div className="pt-1.5 border-t border-[var(--border-color)] text-[10px] text-[var(--text-muted)] space-y-0.5 max-h-24 overflow-y-auto">
                              {itemEntries.map(([name, qty]) => (
                                <div key={name} className="flex justify-between">
                                  <span className="truncate pr-2">{qty} &times; {name}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
              {groupedHistory.length === 0 ? (
                <div className="col-span-full py-16 text-center bg-[var(--card-bg)]/60 border border-[var(--border-color)] border-dashed rounded-3xl">
                  <FileText className="w-12 h-12 text-slate-600 mx-auto mb-3" />
                  <p className="text-sm font-bold text-[var(--text-main)]">No Completed Orders Yet</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">Completed orders and table receipts will appear here for reprinting.</p>
                </div>
              ) : (
                groupedHistory.map((grp) => (
                  <div key={grp.key} className="bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-lg">
                    <div className="space-y-3">
                      <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-2.5">
                        <div>
                          <span className="text-[10px] text-[var(--text-muted)] font-mono uppercase">
                            {grp.rounds.length > 1 ? `${grp.rounds.length} Rounds` : (grp.rounds[0].orderNumber || `#${grp.rounds[0].id}`)}
                          </span>
                          <h4 className="font-extrabold text-[var(--text-main)] text-base">{grp.tableLabel}</h4>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 uppercase">
                          COMPLETED
                        </span>
                      </div>
                      <div className="p-3 bg-[var(--bg-color)] rounded-xl border border-[var(--border-color)] space-y-1 text-xs">
                        <div className="flex justify-between">
                          <span className="text-[var(--text-muted)]">Customer:</span>
                          <strong className="text-[var(--text-main)]">{grp.customerName}</strong>
                        </div>
                        {grp.customerEmail && (
                          <div className="flex justify-between">
                            <span className="text-[var(--text-muted)]">Email:</span>
                            <span className="text-[var(--text-main)] font-mono text-[11px]">{grp.customerEmail}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-[var(--text-muted)]">Date:</span>
                          <span className="text-[var(--text-muted)] font-mono text-[11px]">{new Date(grp.latestAt).toLocaleString()}</span>
                        </div>
                      </div>
                      <div className="flex justify-between items-center pt-1">
                        <button
                          onClick={() => setSelectedOrder(grp.rounds[0])}
                          className="text-xs text-orange-400 hover:text-orange-300 font-bold flex items-center space-x-1 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>View Details</span>
                        </button>
                        <span className="text-base font-extrabold text-emerald-400 font-mono">Rs. {grp.totalAmount.toFixed(2)}</span>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        const rowsHtml = grp.rounds.map((r, idx) => {
                          const hdr = grp.rounds.length > 1 ? `<tr><td colspan="2" style="padding:6px 0;font-weight:bold;border-top:1px dashed #ccc">Round ${idx + 1}: ${r.orderNumber || `#${r.id}`}</td></tr>` : '';
                          const items = (r.orderItems || []).map((it) => {
                            const isCancelled = String(it.prepStatus || '').toUpperCase() === 'CANCELLED';
                            const st = isCancelled ? 'text-decoration:line-through;opacity:0.5;' : '';
                            return `<tr style="${st}"><td>${it.quantity} x ${it.nameSnapshot || it.menuItem?.name || 'Item'}${isCancelled ? ' (CANCELLED)' : ''}</td><td style="text-align:right">Rs ${Number((it.priceSnapshot ?? it.price ?? 0) * it.quantity).toFixed(0)}</td></tr>`;
                          }).join('');
                          return hdr + items;
                        }).join('');
                        const win = window.open('', '_blank', 'width=420,height=640');
                        if (win) {
                          win.document.write(`<html><head><title>Receipt ${grp.tableLabel}</title><style>body{font-family:monospace;padding:20px;color:#111}h2,p{margin:4px 0;text-align:center}table{width:100%;border-collapse:collapse;margin:12px 0;font-size:13px}td{padding:4px 0}.tot{border-top:2px solid #111;padding-top:8px;font-size:16px;font-weight:bold;display:flex;justify-content:space-between}</style></head><body><h2>ZovikPOS Receipt (Reprint)</h2><p>${grp.tableLabel} &bull; ${grp.customerName}</p><p>${new Date(grp.latestAt).toLocaleString()}</p><table>${rowsHtml}</table><div class="tot"><span>TOTAL</span><span>Rs ${grp.totalAmount.toFixed(2)}</span></div><script>window.print();</script></body></html>`);
                          win.document.close();
                        }
                      }}
                      className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md transition-all cursor-pointer flex items-center justify-center space-x-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Reprint Receipt</span>
                    </button>
                  </div>
                ))
              )}
              </div>
            </div>
          );
        })()}

        {activeTab === 'menu' && (
          <AdminMenuView inventory={menu} onRefresh={fetchMenu} showToast={showToast} />
        )}
      </div>

      {/* RECEIPT / ORDER DETAILS MODAL */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--card-bg)] border border-white/[0.1] rounded-3xl max-w-md w-full p-6 space-y-5 shadow-2xl animate-scale-up max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-3">
              <div>
                <span className="text-[10px] text-[var(--text-muted)] font-mono tracking-wider block">ORDER RECEIPT</span>
                <h3 className="text-base font-extrabold text-[var(--text-main)] font-mono">
                  {selectedOrder.orderNumber || `#000${selectedOrder.id}`}
                  {selectedOrder.isAddOn ? ` (Round ${selectedOrder.roundNumber || 2})` : ''}
                </h3>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-xl bg-[var(--card-bg)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors cursor-pointer icon-btn"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="bg-[var(--bg-color)] p-3.5 rounded-xl border border-[var(--border-color)] space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Customer:</span>
                  <strong className="text-[var(--text-main)]">{selectedOrder.user?.name || 'Guest'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Table Placement:</span>
                  <strong className="text-[var(--text-main)]">{resolveTableLabel(selectedOrder)}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Payment Method:</span>
                  <strong className="text-orange-400 uppercase">{paymentMethodLabel(selectedOrder.paymentMethod)}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Payment Status:</span>
                  <strong className="text-amber-400 font-bold uppercase">{selectedOrder.paymentStatus}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Order Status:</span>
                  <strong className="text-emerald-400 font-bold uppercase">{selectedOrder.status}</strong>
                </div>
              </div>

              {/* Itemized Breakdown */}
              <div className="space-y-2">
                <span className="text-[11px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider block">Itemized Summary</span>
                <div className="bg-[var(--bg-color)] p-3.5 rounded-xl border border-[var(--border-color)] space-y-2">
                  {selectedOrder.orderItems && selectedOrder.orderItems.length > 0 ? (
                    selectedOrder.orderItems.map((item, idx) => (
                      <div key={idx} className="flex justify-between text-xs border-b border-[var(--border-color)] pb-1.5 last:border-none last:pb-0">
                        <span className="text-[var(--text-main)] font-medium">
                          {item.quantity} × {item.name || item.menuItem?.name || 'Dish'}
                        </span>
                        <span className="text-emerald-400 font-mono">
                          Rs. {((item.price || item.menuItem?.price || 0) * item.quantity).toFixed(2)}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-[var(--text-muted)] text-center py-2">Item details loaded.</p>
                  )}
                </div>
              </div>

                    <div className="space-y-1 text-xs border-t border-[var(--border-color)] pt-2 font-mono">
                      {(Number(selectedOrder.additionalTotal) > 0 || Number(selectedOrder.refundedTotal) > 0) && (
                        <>
                          <div className="flex justify-between text-[var(--text-muted)]">
                            <span>Original Amount:</span>
                            <span>Rs. {Number(selectedOrder.originalTotal || 0).toFixed(2)}</span>
                          </div>
                          {Number(selectedOrder.additionalTotal) > 0 && (
                            <div className="flex justify-between text-amber-400">
                              <span>Additional Confirmed:</span>
                              <span>+Rs. {Number(selectedOrder.additionalTotal || 0).toFixed(2)}</span>
                            </div>
                          )}
                          {Number(selectedOrder.refundedTotal) > 0 && (
                            <div className="flex justify-between text-rose-400">
                              <span>Refunded / Adjusted:</span>
                              <span>-Rs. {Number(selectedOrder.refundedTotal || 0).toFixed(2)}</span>
                            </div>
                          )}
                        </>
                      )}
                      <div className="pt-1 flex justify-between items-center text-sm font-extrabold">
                        <span className="text-[var(--text-muted)]">Updated Total:</span>
                        <span className="text-lg text-emerald-400 font-mono">Rs. {Number(selectedOrder.total || 0).toFixed(2)}</span>
                      </div>
                    </div>

                    {/* Payment & Modification History */}
                    {Array.isArray(selectedOrder.payments) && selectedOrder.payments.length > 0 && (
                      <div className="space-y-1.5 pt-2">
                        <span className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider block">
                          Payment &amp; Refund History
                        </span>
                        <div className="bg-[var(--bg-color)] p-3 rounded-xl border border-[var(--border-color)] space-y-1.5 text-[11px] font-mono">
                          {selectedOrder.payments.map((p) => (
                            <div key={p.id} className="flex justify-between gap-2 border-b border-[var(--border-color)] pb-1 last:border-none last:pb-0">
                              <span className="text-[var(--text-muted)]">
                                <strong className="text-[var(--text-main)]">{p.type}</strong> · {p.method} · {p.status}
                              </span>
                              <span className={p.type === 'REFUND' ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                                {p.type === 'REFUND' ? '-' : ''}Rs. {Number(p.amount || 0).toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

              {/* Multi-Round Table Billing Statement (Rule 6) */}
              {(() => {
                const sessionKey = selectedOrder.sessionId || (selectedOrder.tableId ? `table_${selectedOrder.tableId}` : null);
                const relatedOrders = sessionKey
                  ? orders.filter(
                      (o) =>
                        (o.sessionId === selectedOrder.sessionId || (selectedOrder.tableId && o.tableId === selectedOrder.tableId)) &&
                        !['CANCELLED', 'REJECTED'].includes(o.status)
                    )
                  : [];
                if (relatedOrders.length <= 1) return null;
                const grandTableTotal = relatedOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);
                const totalDue = relatedOrders.reduce((sum, o) => sum + (o.paymentStatus !== 'PAID' ? Number(o.total || 0) : 0), 0);
                return (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-xl space-y-2 mt-2">
                    <div className="flex justify-between items-center text-xs font-black text-amber-400">
                      <span>Table Statement ({relatedOrders.length} rounds)</span>
                      <span className="font-mono text-sm">Rs. {grandTableTotal.toFixed(2)}</span>
                    </div>
                    <div className="space-y-1 text-[11px] text-[var(--text-muted)] border-t border-amber-500/20 pt-1.5">
                      {relatedOrders.map((ro) => (
                        <div key={ro.id} className="flex justify-between font-mono">
                          <span>
                            {ro.orderNumber || `#${ro.id}`} (R{ro.roundNumber || 1}) — {ro.paymentStatus === 'PAID' ? 'PAID' : 'DUE'}
                          </span>
                          <span className={ro.paymentStatus === 'PAID' ? 'text-emerald-400' : 'text-amber-400'}>
                            Rs. {Number(ro.total || 0).toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                    {totalDue > 0 && (
                      <div className="flex justify-between items-center text-xs font-black text-rose-400 border-t border-amber-500/20 pt-1">
                        <span>Total Balance Due:</span>
                        <span className="font-mono">Rs. {totalDue.toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="pt-2">
              <button
                onClick={() => setSelectedOrder(null)}
                className="w-full py-2.5 bg-[var(--sb-primary)] hover:bg-[var(--sb-primary-hover)] text-white rounded-xl font-bold text-xs shadow-md transition-all cursor-pointer"
              >
                Close Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Menu Item Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--card-bg)] border border-white/[0.1] rounded-3xl max-w-lg w-full p-6 sm:p-8 space-y-6 shadow-2xl animate-scale-up max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-4">
              <h3 className="text-lg font-extrabold text-[var(--text-main)] font-display">
                {showModal === 'edit' ? 'Edit Menu Item' : 'Add New Menu Item'}
              </h3>
              <button
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-xl bg-[var(--card-bg)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors cursor-pointer icon-btn"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitMenuItem} className="space-y-4 text-xs">
              {/* IMAGE MANAGEMENT SECTION */}
              <div className="space-y-2">
                <label className="block font-bold text-[var(--text-muted)] uppercase">Dish Image</label>
                <div className="p-4 bg-[var(--bg-color)] rounded-2xl border border-[var(--border-color)] space-y-3">
                  {imagePreview ? (
                    <div className="relative aspect-[16/9] w-full rounded-xl overflow-hidden border border-[var(--border-color)] group">
                      <img src={imagePreview} alt="Dish Preview" className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center space-x-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="px-3 py-1.5 bg-[var(--sb-primary)] text-white rounded-lg text-xs font-bold shadow-md cursor-pointer flex items-center space-x-1"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Replace Image</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRemoveImage}
                          className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-bold shadow-md cursor-pointer flex items-center space-x-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove Image</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="py-6 border-2 border-dashed border-white/[0.1] rounded-xl text-center space-y-2">
                      <ImageIcon className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-60" />
                      <p className="text-xs text-[var(--text-muted)] font-medium">No custom image selected (Using fallback image system)</p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 bg-[var(--sb-primary)] hover:bg-[var(--sb-primary-hover)] text-white rounded-xl font-bold text-xs cursor-pointer shadow-md inline-flex items-center space-x-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Image</span>
                      </button>
                    </div>
                  )}

                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleImageFileChange}
                    accept="image/jpeg,image/jpg,image/png,image/webp"
                    className="hidden"
                  />

                  {imageError && (
                    <p className="text-rose-400 font-bold text-[11px] flex items-center space-x-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{imageError}</span>
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block font-bold text-[var(--text-muted)] uppercase mb-1">Item Name *</label>
                <input
                  type="text"
                  required
                  value={modalData.name}
                  onChange={(e) => setModalData({ ...modalData, name: e.target.value })}
                  placeholder="e.g. Zinger Burger"
                  className="w-full px-4 py-2.5 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--sb-primary)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-[var(--text-muted)] uppercase mb-1">Category *</label>
                  <input
                    type="text"
                    required
                    value={modalData.category}
                    onChange={(e) => setModalData({ ...modalData, category: e.target.value })}
                    placeholder="e.g. Fast Food"
                    className="w-full px-4 py-2.5 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--sb-primary)]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[var(--text-muted)] uppercase mb-1">Price (Rs.) *</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    required
                    value={modalData.price}
                    onChange={(e) => setModalData({ ...modalData, price: e.target.value ? Math.floor(Math.abs(Number(e.target.value))) : '' })}
                    placeholder="250"
                    className="w-full px-4 py-2.5 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--sb-primary)] font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-[var(--text-muted)] uppercase mb-1">Prep Time (mins)</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={modalData.prepTime}
                    onChange={(e) => setModalData({ ...modalData, prepTime: e.target.value ? Math.floor(Math.abs(Number(e.target.value))) : '' })}
                    className="w-full px-4 py-2.5 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--sb-primary)] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[var(--text-muted)] uppercase mb-1">Stock</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={modalData.stock}
                    onChange={(e) => setModalData({ ...modalData, stock: e.target.value ? Math.floor(Math.abs(Number(e.target.value))) : '' })}
                    className="w-full px-4 py-2.5 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--sb-primary)] font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-[var(--text-muted)] uppercase mb-1">Description</label>
                <textarea
                  rows={2}
                  value={modalData.description}
                  onChange={(e) => setModalData({ ...modalData, description: e.target.value })}
                  placeholder="Short product description..."
                  className="w-full px-4 py-2.5 bg-[var(--bg-color)] border border-[var(--border-color)] rounded-xl text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--sb-primary)]"
                />
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <input
                  type="checkbox"
                  id="availCheckVendor"
                  checked={modalData.isActive}
                  onChange={(e) => setModalData({ ...modalData, isActive: e.target.checked })}
                  className="w-4 h-4 rounded text-[var(--sb-primary)] cursor-pointer"
                />
                <label htmlFor="availCheckVendor" className="font-bold text-[var(--text-main)] cursor-pointer">
                  Available for Customer Ordering
                </label>
              </div>

              <div className="flex justify-end space-x-3 pt-4 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-xl bg-[var(--card-bg)] text-[var(--text-muted)] font-bold hover:text-[var(--text-main)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMenuItem}
                  className="px-5 py-2 rounded-xl bg-[var(--sb-primary)] hover:bg-[var(--sb-primary-hover)] text-white font-bold transition-all shadow-md cursor-pointer flex items-center space-x-1.5"
                >
                  {savingMenuItem && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{savingMenuItem ? 'Saving...' : 'Save Item'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmItem && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--card-bg)] border border-white/[0.1] rounded-3xl max-w-md w-full p-6 space-y-5 shadow-2xl animate-scale-up text-center">
            <div className="w-12 h-12 bg-rose-500/10 text-rose-500 rounded-2xl flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-[var(--text-main)] font-display">Delete Menu Item?</h3>
              <p className="text-xs text-[var(--text-muted)] mt-1.5 leading-relaxed">
                Are you sure you want to delete <strong className="text-[var(--text-main)]">{deleteConfirmItem.name}</strong>? This action cannot be undone.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--border-color)]">
              <button
                onClick={() => setDeleteConfirmItem(null)}
                className="py-2.5 bg-[var(--card-bg)] hover:bg-white/[0.12] text-[var(--text-main)] font-bold text-xs rounded-xl transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteMenuItem}
                className="py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VendorDashboard;
