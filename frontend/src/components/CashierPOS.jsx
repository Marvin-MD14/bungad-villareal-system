import { useEffect, useState, useRef, useMemo } from 'react';
import Swal from 'sweetalert2';
import {
  Search, Plus, Minus, Trash2, CreditCard, X,
  Scissors, Sparkles, ShoppingBag, Clock, Package,
  Loader2, AlertCircle,
  ChevronDown, ChevronRight, Tag, UserPlus,
  Mail, Phone, MapPin, Calendar, Gift, Star,
  Maximize2, Minimize2, LogOut, FileText, History, QrCode, Banknote,
  ArrowLeft, ArrowRight, User, Eye,
} from 'lucide-react';
import './swalTheme.css'; // pretty SweetAlert (light + dark); styles every Swal in the app
import CustomerRewardsPanel from './CustomerRewardsPanel';
import CustomerTierBadge from './CustomerTierBadge';
import BusinessPicker from './BusinessPicker';
import ReceiptModal from './ReceiptModal';
import ReportsPage from './ReportsPage';
import GiftCertificatesPage from './GiftCertificatesPage';
import CustomerSearchBar from './CustomerSearchBar';
import PaymentMethodsSettings from './PaymentMethodsSettings';
import { visualFor, categoryVisual } from './catalogIcons';
import { QrPaymentModal, CardPaymentModal } from './PaymentModals';
import { newIdempotencyKey, getActiveBusinessSlug, setActiveBusiness, getGrantedBusinesses } from '../utils/session';
import { api } from '../utils/api';

const records = (response) => response.data.results || response.data;

// Round to centavos so the till total and the server total never drift apart.
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// POS comment: birthday celebrants get an automatic discount. Change the rate here.
const BIRTHDAY_DISCOUNT_RATE = 10; // percent

// Small corner toast for quick feedback (saved / held / warnings). Does not block the till.
const notify = (icon, title, text) =>
  Swal.fire({
    toast: true,
    position: 'top',
    icon,
    title,
    text,
    showConfirmButton: false,
    timer: 2400,
    timerProgressBar: true,
  });

// true when the customer's birthday (month + day) is today
const isBirthdayToday = (birthDate) => {
  if (!birthDate) return false;
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return String(birthDate).slice(5, 10) === `${mm}-${dd}`;
};


// ============ CUSTOMER INFO MODAL COMPONENT ============
// Defined outside CashierPOS so the component is not re-created on every render
function CustomerInfoModal({ isOpen, onClose, onSubmit, isDarkMode, initialName = '' }) {
  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    age: '',
    address: '',
    phone_number: '',
    email: '',
    gender: 'Female',
    birth_date: '',
  });
  const [saving, setSaving] = useState(false);

  // Only `isOpen` is a dependency: the form resets when the modal opens (false -> true)
  useEffect(() => {
    if (isOpen) {
      // Whatever the cashier already typed in the search box becomes the name.
      const [first = '', ...rest] = String(initialName || '').trim().split(/\s+/);
      setForm({
        first_name: first,
        last_name: rest.join(' '),
        age: '',
        address: '',
        phone_number: '',
        email: '',
        gender: 'Female',
        birth_date: '',
      });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200';
  const input = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700';

  // Functional update so typing never resets other fields
  const handleChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.first_name.trim()) {
      notify('warning', 'First name is required');
      return;
    }
    setSaving(true);
    try {
      await onSubmit(form);
    } catch {
      /* the parent already showed the error; keep the form open */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
      <div className={`${panel} border rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl`}>
        {/* Header */}
        <div className={`sticky top-0 ${panel} border-b p-4 flex justify-between items-center z-10`}>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-xl flex items-center justify-center">
              <UserPlus size={18} className="text-white" />
            </div>
            <div>
              <h3 className={`text-sm font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>
                Customer Information
              </h3>
              <p className="text-[10px] text-slate-500">
                Used for loyalty tracking and rewards
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg ${isDarkMode ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`}
          >
            <X size={16} className={isDarkMode ? 'text-slate-400' : 'text-slate-500'} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          {/* Name Row */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                First Name *
              </label>
              <input
                type="text"
                value={form.first_name}
                onChange={(e) => handleChange('first_name', e.target.value)}
                placeholder="Juan"
                autoFocus
                autoComplete="off"
                className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
              />
            </div>
            <div>
              <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Last Name
              </label>
              <input
                type="text"
                value={form.last_name}
                onChange={(e) => handleChange('last_name', e.target.value)}
                placeholder="Dela Cruz"
                autoComplete="off"
                className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
              />
            </div>
          </div>

          {/* Age & Gender */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                <Calendar size={10} className="inline mr-1" />
                Age
              </label>
              <input
                type="number"
                min="1"
                max="120"
                value={form.age}
                onChange={(e) => handleChange('age', e.target.value)}
                placeholder="25"
                autoComplete="off"
                className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
              />
            </div>
            <div>
              <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Gender
              </label>
              <select
                value={form.gender}
                onChange={(e) => handleChange('gender', e.target.value)}
                className={`${input} w-full rounded-lg border p-2 text-xs font-semibold outline-none focus:border-cyan-500`}
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
              </select>
            </div>
          </div>

          {/* Birthday (POS comment: birthday rewards / discount) */}
          <div>
            <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
              <Gift size={10} className="inline mr-1" />
              Birthday (for birthday discount)
            </label>
            <input
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={form.birth_date}
              onChange={(e) => handleChange('birth_date', e.target.value)}
              className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
            />
          </div>

          {/* Address */}
          <div>
            <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
              <MapPin size={10} className="inline mr-1" />
              Address
            </label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => handleChange('address', e.target.value)}
              placeholder="Brgy. San Isidro, Virac, Catanduanes"
              autoComplete="off"
              className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
            />
          </div>

          {/* Phone */}
          <div>
            <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
              <Phone size={10} className="inline mr-1" />
              Contact Number
            </label>
            <input
              type="text"
              value={form.phone_number}
              onChange={(e) => handleChange('phone_number', e.target.value)}
              placeholder="0912 345 6789"
              autoComplete="off"
              className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
            />
          </div>

          {/* Email */}
          <div>
            <label className={`block text-[10px] font-bold uppercase mb-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
              <Mail size={10} className="inline mr-1" />
              Email (Optional)
            </label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => handleChange('email', e.target.value)}
              placeholder="juan@email.com"
              autoComplete="off"
              className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
            />
          </div>

          {/* Info Note */}
          <div className={`rounded-lg p-2 ${isDarkMode ? 'bg-cyan-900/30 border border-cyan-700/50' : 'bg-cyan-50 border border-cyan-200'}`}>
            <p className={`text-[10px] ${isDarkMode ? 'text-cyan-300' : 'text-cyan-700'}`}>
              <Star size={10} className="inline mr-1" />
              This information is used for loyalty rewards. When the customer returns, their tier and discounts are detected automatically.
            </p>
          </div>

          {/* Actions */}
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className={`flex-1 py-2.5 rounded-xl text-xs font-bold border ${input}`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-2.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />}
              {saving ? 'Saving...' : 'Save & Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


// ============ REWARD NOTIFICATION MODAL ============
// Also defined outside CashierPOS
function RewardNotificationModal({ isOpen, onClose, customer, rewards, isDarkMode }) {
  if (!isOpen || !customer) return null;

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200';

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
      <div className={`${panel} border rounded-2xl max-w-sm w-full shadow-2xl`}>
        <div className="p-5 text-center">
          <div className="w-16 h-16 bg-gradient-to-br from-amber-400 to-orange-500 rounded-full flex items-center justify-center mx-auto mb-3 shadow-lg shadow-amber-500/30">
            <Gift size={32} className="text-white" />
          </div>
          <h3 className={`text-base font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>
            🎉 Welcome Back!
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            {customer.full_name}
          </p>

          <div className="mt-3 flex items-center justify-center gap-2">
            <CustomerTierBadge tier={customer.loyalty_tier || 'BRONZE'} size="md" />
          </div>

          {rewards && rewards.length > 0 && (
            <div className={`mt-4 rounded-lg p-3 ${isDarkMode ? 'bg-amber-900/20 border border-amber-700/50' : 'bg-amber-50 border border-amber-200'}`}>
              <p className={`text-[11px] font-bold ${isDarkMode ? 'text-amber-300' : 'text-amber-700'}`}>
                🎁 {rewards.length} reward(s) available!
              </p>
              <p className={`text-[10px] mt-1 ${isDarkMode ? 'text-amber-400' : 'text-amber-600'}`}>
                The discount is applied automatically at checkout.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full mt-4 py-2.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 text-white text-xs font-bold rounded-xl"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}


// ============ MAIN POS COMPONENT ============
export default function CashierPOS({
  isDarkMode = false,
  isFullScreen = false,
  onToggleFullScreen,
  onExitPOS,
}) {
  // ============ STATE ============
  const [branch, setBranch] = useState(null);
  const [catalog, setCatalog] = useState({ vss_services: [], vreal_products: [], bb_products: [] });
  const [activeTab, setActiveTab] = useState('VSS');
  const [cart, setCart] = useState([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [customerId, setCustomerId] = useState('');
  const [feedbackCode, setFeedbackCode] = useState('');            // typed reward code
  const [appliedFeedback, setAppliedFeedback] = useState(null);     // { code, percent } once validated
  const [discountRemarks, setDiscountRemarks] = useState('');     // e.g. "Gift Certificate GC-1001"
  const [customers, setCustomers] = useState([]);
  const [walkinName, setWalkinName] = useState('');
  const [selectedRewards, setSelectedRewards] = useState([]);
  const [tierDiscountRate, setTierDiscountRate] = useState(0);
  const [discount, setDiscount] = useState('0');
  const [amountPaid, setAmountPaid] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('CASH');   // kind: CASH | QR | CARD
  const [paymentMethods, setPaymentMethods] = useState([]);      // from /payment-methods/ (owner-managed)
  const [payMethod, setPayMethod] = useState(null);              // the chosen wallet / card method row
  const [payRef, setPayRef] = useState('');                      // QR reference no. or card "VISA ****1234 AUTH ..."
  const [showQrModal, setShowQrModal] = useState(false);
  const [showCardModal, setShowCardModal] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [showQrSettings, setShowQrSettings] = useState(false); // owner: manage payment QR codes
  const [showAllCats, setShowAllCats] = useState(false);
  const [showCustomerDetails, setShowCustomerDetails] = useState(false); // pop-up with the customer's profile + rewards
  const [step, setStep] = useState('ORDER');                   // 'ORDER' (pick items) | 'CHECKOUT' (customer + payment)
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [heldTransactions, setHeldTransactions] = useState([]);
  const [currentDateTime, setCurrentDateTime] = useState(new Date());
  const [expandedCategories, setExpandedCategories] = useState({});
  const searchRef = useRef(null);
  // One idempotency key per unsold cart; cleared once a sale is recorded.
  const saleKeyRef = useRef('');

  // Customer Info Modal States
  const [showCustomerInfoModal, setShowCustomerInfoModal] = useState(false);
  const [showReports, setShowReports] = useState(false);
  const [giftSerial, setGiftSerial] = useState('');
  const [appliedGift, setAppliedGift] = useState(null);   // { serial, balance }
  const [showGiftPage, setShowGiftPage] = useState(false);
  // (was `pendingCustomerData` — written on save/close but never read; the
  //  selected customer is carried by `customerId`.)
  const [showRewardNotification, setShowRewardNotification] = useState(false);
  const [notifiedCustomer, setNotifiedCustomer] = useState(null);
  const [notifiedRewards, setNotifiedRewards] = useState([]);

  // Company-wide role business selection
  const [selectedBusinessId, setSelectedBusinessId] = useState('');

  // ============ COMPANY-WIDE ROLE CHECK ============
  // Get user role from localStorage to determine if BusinessPicker should be shown
  const authUser = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('authUser') || '{}');
    } catch {
      return {};
    }
  }, []);

  const isCompanyWide = useMemo(() => {
    return ['SUPERADMIN', 'OWNER', 'COMPANY_ADMIN', 'ACCOUNTANT'].includes(
      String(authUser?.role_code || authUser?.role || '').replace(/[\s_]+/g, '_').toUpperCase()
    );
  }, [authUser]);

  const grantedBusinesses = useMemo(() => getGrantedBusinesses(), []);

  // Only managers / owners may upload the payment QR codes.
  const canManagePayments = useMemo(() => (
    ['SUPERADMIN', 'OWNER', 'COMPANY_ADMIN', 'BUSINESS_MANAGER'].includes(
      String(authUser?.role_code || authUser?.role || '').replace(/[\s_]+/g, '_').toUpperCase()
    )
  ), [authUser]);

  const loadPaymentMethods = async () => {
    try {
      const pmRes = await api.get('/payment-methods/');
      setPaymentMethods(records(pmRes));
    } catch (e) {
      console.warn('Could not load payment methods:', e);
    }
  };

  // Handle business selection change for company-wide users
  const handleBusinessChange = (businessId) => {
    setSelectedBusinessId(businessId);
    const selectedBusiness = grantedBusinesses.find((b) => String(b.id) === String(businessId));
    if (selectedBusiness?.slug) {
      setActiveBusiness(selectedBusiness.slug);
    }
  };

  // ============ LIVE CLOCK ============
  useEffect(() => {
    const timer = setInterval(() => setCurrentDateTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // ============ LOAD BRANCH & CATALOG ============
  useEffect(() => {
    const load = async () => {
      try {
        const authUser = JSON.parse(localStorage.getItem('authUser') || '{}');
        const branchId = authUser?.branch?.id;

        if (!branchId) {
          Swal.fire({
            icon: 'error',
            title: 'No Branch Assigned',
            text: 'Your account is not assigned to any branch. Contact your administrator.',
          });
          setLoading(false);
          return;
        }

        const catalogRes = await api.get(`/branch-catalog/by-branch/${branchId}/`);
        setBranch({
          id: catalogRes.data.branch_id,
          name: catalogRes.data.branch_name,
          type: catalogRes.data.branch_type,
          typeDisplay: catalogRes.data.branch_type_display,
        });
        setCatalog({
          vss_services: catalogRes.data.vss_services || [],
          vreal_products: catalogRes.data.vreal_products || [],
          bb_products: catalogRes.data.bb_products || [],
        });

        const type = catalogRes.data.branch_type;
        if (type === 'VSS') setActiveTab('VSS');
        else if (type === 'VREAL') setActiveTab('VREAL');
        else if (type === 'BB') setActiveTab('BB');
        else if (type === 'MIXED') setActiveTab('VSS');

        // Tender types + the owner's uploaded QR codes. Customers are NOT preloaded:
        // CustomerSearchBar asks the server, so it works past the first 50 records.
        try {
          const pmRes = await api.get('/payment-methods/');
          setPaymentMethods(records(pmRes));
        } catch (e) {
          console.warn('Could not load payment methods:', e);
        }
      } catch (error) {
        console.error(error);
        Swal.fire({
          icon: 'error',
          title: 'Load Error',
          text: error.response?.data?.detail || 'Unable to load POS data.',
        });
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  // ============ FIT TO SCREEN ============
  // Measure the space below the POS's own top edge so the layout fills any
  // viewport (desktop, laptop, tablet) without a dead band at the bottom,
  // whatever shell wraps the POS.
  const rootRef = useRef(null);
  const [rootH, setRootH] = useState(null);
  useEffect(() => {
    const fit = () => {
      if (isFullScreen || !rootRef.current) { setRootH(null); return; }
      const top = rootRef.current.getBoundingClientRect().top;
      setRootH(Math.max(480, Math.floor(window.innerHeight - top - 12)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [isFullScreen, loading, branch]);

  // Dark theme for SweetAlert pop-ups (they render in <body>, outside this component).
  useEffect(() => {
    document.body.classList.toggle('swal-dark', Boolean(isDarkMode));
    return () => document.body.classList.remove('swal-dark');
  }, [isDarkMode]);

  // ============ KEYBOARD SHORTCUTS ============
  const completeSaleRef = useRef(null);
  useEffect(() => {
    const handleKey = (e) => {
      // Do not trigger shortcuts while a modal is open
      if (showCustomerDetails || showCustomerInfoModal || showRewardNotification || showReceipt || showReports || showGiftPage || showQrModal || showCardModal || showQrSettings) return;

      if (e.key === 'F2' && step === 'ORDER') { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === 'F4') {
        e.preventDefault();
        if (cart.length > 0) completeSaleRef.current?.();
      }
      // ESC: skipped in full-screen so it does not conflict with App.jsx exiting full-screen.
      if (e.key === 'Escape' && !isFullScreen) {
        setSearch('');
        setSelectedCategory('ALL');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [cart.length, step, showCustomerDetails, showCustomerInfoModal, showRewardNotification, showReceipt, showReports, showGiftPage, showQrModal, showCardModal, showQrSettings, isFullScreen]);

  // An empty order has nothing to check out: fall back to the items page
  // (this also returns the cashier there right after a sale or a hold).
  useEffect(() => {
    if (step === 'CHECKOUT' && cart.length === 0) setStep('ORDER');
  }, [step, cart.length]);

  // ============ COMPUTED VALUES ============
  const currentItems = useMemo(() => {
    if (activeTab === 'VSS') return catalog.vss_services;
    if (activeTab === 'VREAL') return catalog.vreal_products;
    if (activeTab === 'BB') return catalog.bb_products;
    return [];
  }, [activeTab, catalog]);

  const groupedByCategory = useMemo(() => {
    const groups = {};
    currentItems.forEach((item) => {
      const cat = item.category_display || item.category || 'Uncategorized';
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(item);
    });
    return groups;
  }, [currentItems]);

  const categories = useMemo(() => Object.keys(groupedByCategory).sort(), [groupedByCategory]);

  const filteredGroups = useMemo(() => {
    const q = search.toLowerCase().trim();
    const result = {};
    Object.entries(groupedByCategory).forEach(([cat, items]) => {
      if (selectedCategory !== 'ALL' && cat !== selectedCategory) return;
      const matched = items.filter((item) => {
        if (!q) return true;
        const name = (item.description || item.product || item.product_name || '').toLowerCase();
        const category = (item.category_display || item.category || '').toLowerCase();
        return name.includes(q) || category.includes(q);
      });
      if (matched.length > 0) result[cat] = matched;
    });
    return result;
  }, [groupedByCategory, search, selectedCategory]);

  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0),
    [cart]
  );

  const tierDiscountAmount = useMemo(
    () => r2((subtotal * Number(tierDiscountRate || 0)) / 100),
    [subtotal, tierDiscountRate]
  );

  const selectedCustomerRecord = customers.find((c) => String(c.id) === String(customerId));
  const isBirthday = isBirthdayToday(selectedCustomerRecord?.birth_date);
  const birthdayDiscountAmount = useMemo(
    () => (isBirthday ? r2((subtotal * BIRTHDAY_DISCOUNT_RATE) / 100) : 0),
    [isBirthday, subtotal]
  );

  // Gift certificate comes off last and never takes more than what is still due.
  const dueBeforeGift = Math.max(0, subtotal - Number(discount || 0) - tierDiscountAmount - birthdayDiscountAmount);
  const giftAmount = appliedGift ? r2(Math.min(Number(appliedGift.balance), dueBeforeGift)) : 0;
  const total = Math.max(0, r2(dueBeforeGift - giftAmount));

  const change = useMemo(
    () => Math.max(0, Number(amountPaid || 0) - total),
    [amountPaid, total]
  );

  const totalItems = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  // QR / Card are paid in the exact amount, so keep "amount paid" in step with the total.
  useEffect(() => {
    if (paymentMethod !== 'CASH') setAmountPaid(total.toFixed(2));
  }, [paymentMethod, total]);

  // The reference belongs to one amount: if the cart changes after the customer
  // paid/confirmed, the cashier must confirm again for the new total.
  useEffect(() => {
    setPayRef('');
  }, [total]);

  const qrMethods = paymentMethods.filter((m) => m.kind === 'QR' && m.is_active !== false);
  const cardMethod = paymentMethods.find((m) => m.kind === 'CARD' && m.is_active !== false) || null;
  const cashMethod = paymentMethods.find((m) => m.kind === 'CASH') || null;

  const chooseCash = () => {
    setPaymentMethod('CASH'); setPayMethod(cashMethod); setPayRef(''); setAmountPaid('');
  };
  const openQr = (m) => {
    setPaymentMethod('QR'); setPayMethod(m); setPayRef('');
    setShowQrModal(true);
  };
  const chooseQr = () => {
    setPaymentMethod('QR'); setPayRef('');
    if (qrMethods.length === 1) openQr(qrMethods[0]); else setPayMethod(null);
  };
  const chooseCard = () => {
    setPaymentMethod('CARD'); setPayMethod(cardMethod); setPayRef('');
    setShowCardModal(true);
  };

  // ============ FEEDBACK REWARD CODE (POS: "Customer Feedback - with rewards/discount code") ============
  const applyFeedbackCode = async () => {
    const code = feedbackCode.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await api.get('/feedback/validate_code/', {
        params: { code, ...(customerId ? { customer: customerId } : {}) },
      });
      if (!res.data.valid) {
        Swal.fire({ icon: 'warning', title: 'Code not accepted', text: res.data.reason });
        return;
      }
      setAppliedFeedback({ code: res.data.code, percent: Number(res.data.percent) });
    } catch (error) {
      Swal.fire({ icon: 'error', title: 'Could not check the code', text: error.response?.data?.detail || 'Try again.' });
    }
  };

  const removeFeedbackCode = () => {
    setAppliedFeedback(null);
    setFeedbackCode('');
    setDiscount('0');
    setDiscountRemarks('');
  };

  // ============ GIFT CERTIFICATE (POS: "Gift Certificate" with serial, tracked) ============
  const applyGiftCertificate = async () => {
    const serial = giftSerial.trim().toUpperCase();
    if (!serial) return;
    try {
      const res = await api.get('/gift-certificates/validate_code/', { params: { serial } });
      if (!res.data.valid) {
        Swal.fire({ icon: 'warning', title: 'Gift certificate not accepted', text: res.data.reason });
        return;
      }
      setAppliedGift({ serial: res.data.serial, balance: Number(res.data.balance) });
    } catch (error) {
      Swal.fire({ icon: 'error', title: 'Could not check the serial', text: error.response?.data?.detail || 'Try again.' });
    }
  };

  const removeGiftCertificate = () => {
    setAppliedGift(null);
    setGiftSerial('');
  };

  // Keep the discount in step with the cart while a feedback code is applied.
  useEffect(() => {
    if (!appliedFeedback) return;
    setDiscount(((subtotal * appliedFeedback.percent) / 100).toFixed(2));
    setDiscountRemarks(`Feedback code ${appliedFeedback.code} (${appliedFeedback.percent}%)`);
  }, [appliedFeedback, subtotal]);

  // ============ CART ACTIONS ============
  const addToCart = (item) => {
    const itemType = activeTab;
    const price = Number(item.price || 0);
    const description = item.description || item.product || item.product_name || 'Unknown';
    const catalogId = item.id;

    const existing = cart.find((c) => c.item_type === itemType && c.catalogId === catalogId);
    if (existing) {
      setCart(cart.map((c) => c === existing ? { ...c, quantity: c.quantity + 1 } : c));
    } else {
      setCart([...cart, { item_type: itemType, catalogId, description, price, quantity: 1 }]);
    }
  };

  const updateQuantity = (item, delta) => {
    const newQty = item.quantity + delta;
    if (newQty <= 0) setCart(cart.filter((c) => c !== item));
    else setCart(cart.map((c) => (c === item ? { ...c, quantity: newQty } : c)));
  };

  const removeFromCart = (item) => setCart(cart.filter((c) => c !== item));

  const clearCart = () => {
    if (cart.length === 0) return;
    Swal.fire({
      title: 'Clear the whole order?',
      text: `${totalItems} ${totalItems === 1 ? 'item' : 'items'} will be removed from the cart.`,
      icon: 'warning',
      showCancelButton: true,
      reverseButtons: true,
      focusCancel: true,
      confirmButtonText: 'Yes, clear it',
      cancelButtonText: 'Keep order',
      customClass: { confirmButton: 'swal-danger' },
    }).then((result) => {
      if (result.isConfirmed) {
        setCart([]); setDiscount('0'); setAmountPaid(''); setCustomerId(''); setDiscountRemarks(''); setAppliedFeedback(null); setFeedbackCode(''); setAppliedGift(null); setGiftSerial('');
        setWalkinName(''); setSelectedRewards([]); setTierDiscountRate(0);
      }
    });
  };

  // ============ HOLD / RESUME ============
  const holdTransaction = () => {
    if (cart.length === 0) return;
    const held = {
      id: Date.now(),
      cart: [...cart],
      discount,
      amountPaid,
      customerId,
      walkinName,
      selectedRewards,
      tierDiscountRate,
      timestamp: new Date().toISOString(),
    };
    setHeldTransactions([...heldTransactions, held]);
    setCart([]); setDiscount('0'); setAmountPaid(''); setCustomerId(''); setDiscountRemarks(''); setAppliedFeedback(null); setFeedbackCode(''); setAppliedGift(null); setGiftSerial('');
    setWalkinName(''); setSelectedRewards([]); setTierDiscountRate(0);
    notify('success', 'Transaction held', `#${held.id} is on hold. Tap Resume to bring it back.`);
  };

  const resumeTransaction = (held) => {
    setCart(held.cart);
    setDiscount(held.discount);
    setAmountPaid(held.amountPaid);
    setCustomerId(held.customerId);
    setWalkinName(held.walkinName || '');
    setSelectedRewards(held.selectedRewards || []);
    setTierDiscountRate(held.tierDiscountRate || 0);
    setHeldTransactions(heldTransactions.filter((h) => h.id !== held.id));
    setStep('ORDER'); // let the cashier review the restored items first
  };

  // ============ PAYMENT ============
  const addPayment = (amount) => {
    const current = Number(amountPaid || 0);
    setAmountPaid(String(current + amount));
  };

  const setExactPayment = () => setAmountPaid(String(total));
  const clearPayment = () => setAmountPaid('');

  // ============ CUSTOMER DETECTION & REWARDS ============
  const checkCustomerRewards = async (custId) => {
    try {
      const [tierRes, rewardsRes] = await Promise.all([
        api.get(`/customer-tier/by-customer/${custId}/`),
        api.get(`/customer-rewards/?customer_id=${custId}&status=AVAILABLE`),
      ]);
      const rewards = rewardsRes.data.results || rewardsRes.data;

      if (rewards.length > 0 || tierRes.data.discount_rate > 0) {
        setNotifiedCustomer({
          full_name: tierRes.data.customer_name,
          loyalty_tier: tierRes.data.loyalty_tier,
          discount_rate: tierRes.data.discount_rate,
          total_spent: tierRes.data.total_spent,
        });
        setNotifiedRewards(rewards);
        setShowRewardNotification(true);
      }
    } catch (error) {
      console.warn('Could not check rewards:', error);
    }
  };

  // ============ PREVIOUS PURCHASE (auto-add, with confirmation) ============
  // POS comment: "History of Purchase and Auto Add in POS for next session with
  // confirmation of adding the previous purchase".
  const offerPreviousPurchase = async (custId, manual = false) => {
    const escapeHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    try {
      const res = await api.get(`/clients/${custId}/transactions/`);
      const history = (Array.isArray(res.data) ? res.data : res.data.results || [])
        .filter((t) => t.status === 'PAID' && (t.items || []).length > 0)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const last = history[0];
      if (!last) {
        if (manual) Swal.fire({ icon: 'info', title: 'No previous purchase', text: 'This customer has no recorded purchase yet.' });
        return;
      }

      // Match each old line to what is sold today (the price may have changed).
      const lookup = [['VSS', catalog.vss_services], ['VREAL', catalog.vreal_products], ['BB', catalog.bb_products]];
      const nameOf = (x) => String(x.description || x.product || x.product_name || '').trim().toLowerCase();
      const found = [];
      const missing = [];
      last.items.forEach((ti) => {
        const wanted = String(ti.description || ti.service_name || ti.product_name || '').trim().toLowerCase();
        let hit = null;
        for (const [tab, list] of lookup) {
          const m = (list || []).find((x) => nameOf(x) === wanted);
          if (m) { hit = { tab, m }; break; }
        }
        if (hit) {
          found.push({
            item_type: hit.tab,
            catalogId: hit.m.id,
            description: hit.m.description || hit.m.product || hit.m.product_name,
            price: Number(hit.m.price || 0),
            quantity: Number(ti.quantity) || 1,
          });
        } else {
          missing.push(ti.description || 'item');
        }
      });
      if (found.length === 0) {
        if (manual) Swal.fire({ icon: 'info', title: 'Nothing to add', text: 'The items from the last visit are not in this branch catalog anymore.' });
        return;
      }

      const rows = found
        .map((f) => `<div class="swal-line"><span>${f.quantity}× ${escapeHtml(f.description)}</span><b>₱${(f.price * f.quantity).toFixed(2)}</b></div>`)
        .join('');
      const sum = found.reduce((s, f) => s + f.price * f.quantity, 0);
      const result = await Swal.fire({
        icon: 'question',
        title: 'Add previous purchase?',
        html: `<div class="swal-card">
                 <div class="swal-card-head"><span>Last visit</span><span>${new Date(last.created_at).toLocaleDateString()}</span></div>
                 ${rows}
                 <div class="swal-line swal-total"><span>At today's prices</span><b>₱${sum.toFixed(2)}</b></div>
               </div>
               ${missing.length ? `<div class="swal-note">Not available anymore: ${missing.map(escapeHtml).join(', ')}</div>` : ''}`,
        showCancelButton: true,
        reverseButtons: true,
        confirmButtonText: 'Yes, add to cart',
        cancelButtonText: 'No, start fresh',
      });
      if (!result.isConfirmed) return;

      setCart((prev) => {
        const next = [...prev];
        found.forEach((f) => {
          const i = next.findIndex((c) => c.item_type === f.item_type && c.catalogId === f.catalogId);
          if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + f.quantity };
          else next.push(f);
        });
        return next;
      });
    } catch (error) {
      console.warn('Could not load purchase history:', error);
      if (manual) Swal.fire({ icon: 'error', title: 'Could not load history', text: error.response?.data?.detail || 'Try again.' });
    }
  };

  // ============ CUSTOMER PICK / CLEAR / NEW ============
  const resetCustomerState = () => {
    setCustomerId(''); setSelectedRewards([]); setTierDiscountRate(0); setShowCustomerDetails(false);
  };

  const selectCustomer = (c) => {
    // keep the picked record locally: birthday discount + the info card read it from here
    setCustomers((prev) => (prev.some((x) => x.id === c.id) ? prev.map((x) => (x.id === c.id ? c : x)) : [...prev, c]));
    setCustomerId(String(c.id));
    setWalkinName('');
    checkCustomerRewards(String(c.id));
    offerPreviousPurchase(String(c.id));
  };

  const openNewCustomer = (typedName = '') => {
    setNewCustomerName(typedName);
    setShowCustomerInfoModal(true);
  };

  // ============ SAVE NEW CUSTOMER (does NOT charge anything) ============
  const handleSaveCustomerInfo = async (formData) => {
    try {
      const customerRes = await api.post('/clients/', {
        first_name: formData.first_name,
        last_name: formData.last_name || 'Walk-in',
        age: formData.age ? parseInt(formData.age, 10) : null,
        birth_date: formData.birth_date || null,
        address: formData.address || '',
        phone_number: formData.phone_number || '',
        email: formData.email || '',
        gender: formData.gender || 'Female',
        // company-wide accounts have no active business, so they must name one
        ...(isCompanyWide && selectedBusinessId ? { business: selectedBusinessId } : {}),
      });
      const newCustomer = customerRes.data;
      setShowCustomerInfoModal(false);
      setNewCustomerName('');
      // Select the new customer; they are brand new, so no rewards / history to look up.
      setCustomers((prev) => [...prev, newCustomer]);
      setCustomerId(String(newCustomer.id));
      setWalkinName('');
      notify('success', 'Customer saved', newCustomer.full_name);
    } catch (error) {
      console.error('Save customer error:', error);
      const d = error.response?.data;
      Swal.fire({
        icon: 'error',
        title: 'Save Failed',
        text: d?.detail || (d && Object.values(d).flat().join(' ')) || 'Could not save customer info.',
      });
      throw error;
    }
  };

  // ============ PROCESS SALE ============
  const processSale = async (finalCustomerId, customerName) => {
    setSubmitting(true);
    // Reuse the key on retry: a submission that timed out may already be recorded,
    // and the backend replays a checkout carrying a key it has already seen.
    if (!saleKeyRef.current) saleKeyRef.current = newIdempotencyKey();
    try {
      const items = cart.map((item) => {
        if (item.item_type === 'VSS') {
          return { item_type: 'SERVICE', service: item.catalogId, quantity: item.quantity };
        } else {
          return { item_type: 'PRODUCT', product: item.catalogId, quantity: item.quantity };
        }
      });

      // Build checkout payload - include business_id for company-wide users
      const checkoutPayload = {
        branch: branch.id,
        customer: finalCustomerId || null,
        customer_name: customerName || '',
        discount: r2(Number(discount || 0) + birthdayDiscountAmount + giftAmount),
        payment_method: payMethod?.code || (paymentMethod === 'CASH' ? 'CASH' : paymentMethod),
        payment_reference: payRef,
        amount_paid: Number(amountPaid || 0),
        reward_ids: selectedRewards,
        apply_tier_discount: true,
        items,
        notes: [
          `Payment: ${payMethod?.name || paymentMethod}${payRef ? ` (${payRef})` : ''}`,
          isBirthday ? `Birthday discount ${BIRTHDAY_DISCOUNT_RATE}%` : '',
          appliedGift && giftAmount > 0 ? `Gift certificate ${appliedGift.serial}: ${giftAmount.toFixed(2)}` : '',
          discountRemarks.trim() ? `Discount remarks: ${discountRemarks.trim()}` : '',
        ].filter(Boolean).join(' | '),
      };

      // Include business_id for company-wide role users
      if (isCompanyWide && selectedBusinessId) {
        checkoutPayload.business_id = selectedBusinessId;
      }

      const res = await api.post('/transactions/checkout/', checkoutPayload, {
        headers: { 'Idempotency-Key': saleKeyRef.current },
      });

      setLastReceipt({
        transaction: res.data,
        branch,
        cashier: JSON.parse(localStorage.getItem('authUser') || '{}'),
        items: [...cart],
        subtotal,
        tierDiscount: tierDiscountAmount,
        birthdayDiscount: birthdayDiscountAmount,
        discountRemarks: discountRemarks.trim(),
        discount: Number(discount || 0),
        giftAmount,
        giftSerial: appliedGift?.serial || '',
        total,
        amountPaid: Number(amountPaid || 0),
        change,
        paymentMethod: payMethod?.name || (paymentMethod === 'CASH' ? 'Cash' : paymentMethod),
        paymentReference: payRef,
        selectedRewards,
        customerName: customerName || res.data.customer_name || 'Walk-in Customer',
        timestamp: new Date().toISOString(),
      });

      // Burn the feedback code now that the sale exists (single use, enforced by the server).
      if (appliedFeedback) {
        api.post('/feedback/redeem/', { code: appliedFeedback.code, transaction: res.data.id })
          .catch((err) => console.warn('Could not mark the feedback code as used:', err));
      }

      // Spend the gift certificate now that the sale exists. The server locks the
      // row, so two tills can never use the same balance twice.
      if (appliedGift && giftAmount > 0) {
        try {
          await api.post('/gift-certificates/redeem/', {
            serial: appliedGift.serial, amount: giftAmount, transaction: res.data.id,
          });
        } catch (err) {
          Swal.fire({
            icon: 'warning',
            title: 'Gift certificate balance not updated',
            text: err.response?.data?.detail || 'The sale was saved. Please tell the manager to check the certificate.',
          });
        }
      }

      setShowReceipt(true);
      const pointsEarned = Number(res.data.points_earned || 0);
      if (finalCustomerId && pointsEarned > 0) {
        notify(
          'success',
          'Rewards earned',
          `${customerName || res.data.customer_name || 'Customer'} earned ${pointsEarned} points.`,
        );
      }
      saleKeyRef.current = '';

      setCart([]); setDiscount('0'); setAmountPaid(''); setCustomerId(''); setDiscountRemarks(''); setAppliedFeedback(null); setFeedbackCode(''); setAppliedGift(null); setGiftSerial('');
      setWalkinName(''); setSelectedRewards([]); setTierDiscountRate(0);
      setPaymentMethod('CASH'); setPayMethod(cashMethod); setPayRef('');

    } catch (error) {
      Swal.fire({
        icon: 'error',
        title: 'Sale failed',
        text: error.response?.data?.detail || 'Unable to complete the sale.',
        confirmButtonText: 'Try again',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // ============ COMPLETE SALE ============
  const completeSale = async () => {
    if (cart.length === 0) {
      notify('warning', 'Cart is empty', 'Add items first.');
      return;
    }
    if (Number(amountPaid) < total) {
      const paid = Number(amountPaid || 0);
      Swal.fire({
        icon: 'warning',
        title: 'Insufficient payment',
        html: `<div class="swal-card">
                 <div class="swal-line"><span>Total due</span><b>₱${total.toFixed(2)}</b></div>
                 <div class="swal-line"><span>Received</span><b>₱${paid.toFixed(2)}</b></div>
                 <div class="swal-line swal-total swal-short"><span>Still needed</span><b>₱${r2(total - paid).toFixed(2)}</b></div>
               </div>`,
        confirmButtonText: 'OK, add payment',
      });
      return;
    }

    // QR / Card need proof of payment (reference / approval code) before the sale is saved.
    if (paymentMethod === 'QR' && !payRef) {
      if (payMethod) setShowQrModal(true);
      else notify('info', 'Choose a QR method', 'Select GCash, Maya or another wallet first.');
      return;
    }
    if (paymentMethod === 'CARD' && !payRef) {
      setShowCardModal(true);
      return;
    }

    // Registered customer, or blank = Walk-in. New customers are added with the "+" button
    // beside the search box, so checkout never has to stop and ask.
    const customer = customers.find((c) => String(c.id) === String(customerId));
    await processSale(customerId || null, customer?.full_name || '');
  };
  // ============ STEP SWITCHING ============
  const goCheckout = () => {
    if (cart.length === 0) {
      notify('warning', 'Cart is empty', 'Add at least one item first.');
      return;
    }
    setStep('CHECKOUT');
  };
  const backToItems = () => setStep('ORDER');

  // F4 = "Next" on the items page, "Complete Sale" on the checkout page. The ref
  // is written in an effect (never during render) so the keyboard handler
  // always calls the newest function with current state.
  useEffect(() => {
    completeSaleRef.current = step === 'ORDER' ? goCheckout : completeSale;
  });

  // ============ RENDER ============
  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <Loader2 className="animate-spin text-cyan-600" size={40} />
      </div>
    );
  }

  if (!branch) {
    return (
      <div className="text-center py-16 text-slate-500">
        <AlertCircle size={48} className="mx-auto mb-3 text-red-400" />
        <p>No branch assigned to your account.</p>
      </div>
    );
  }

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200';
  const input = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700';

  const availableTabs = [];
  if (branch.type === 'VSS' || branch.type === 'MIXED')
    availableTabs.push({ id: 'VSS', label: 'VSS Services', icon: <Scissors size={16} /> });
  if (branch.type === 'VREAL' || branch.type === 'MIXED')
    availableTabs.push({ id: 'VREAL', label: 'VReal Products', icon: <Sparkles size={16} /> });
  if (branch.type === 'BB' || branch.type === 'MIXED')
    availableTabs.push({ id: 'BB', label: 'BB Products', icon: <ShoppingBag size={16} /> });

  const formattedDate = currentDateTime.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const formattedTime = currentDateTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });

  const toggleCategory = (cat) => {
    setExpandedCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  // ============================================================
  // ============ RENDER (redesigned layout) ====================
  // Left : catalog (tabs, search, category pills, product cards)
  // Right: [scrolling] customer + cart   [fixed] totals + payment
  // ============================================================
  const ink = isDarkMode ? 'text-white' : 'text-slate-800';
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const soft = isDarkMode ? 'bg-slate-700/50 border-slate-600' : 'bg-slate-50 border-slate-200';
  const chip = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white hover:bg-slate-600'
    : 'bg-white border-slate-200 text-slate-700 hover:bg-cyan-50 hover:border-cyan-300';
  const discountCount = [Number(discount) > 0, appliedFeedback, appliedGift, isBirthday, tierDiscountRate > 0].filter(Boolean).length;
  const qtyInCart = (item) => cart.find((c) => c.item_type === activeTab && c.catalogId === item.id)?.quantity || 0;
  const methodBtn = (active) => `py-2.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 border-2 transition-all disabled:opacity-40 ${
    active
      ? 'border-cyan-500 bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-500/25'
      : isDarkMode ? 'border-slate-600 bg-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 bg-white text-slate-600 hover:border-cyan-300'
  }`;
  const headBtn = 'h-9 px-2.5 xl:px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 text-white transition-all active:scale-95 disabled:opacity-40 shrink-0';
  const hideSm = 'hidden xl:inline';
  const noBar = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

  // ============ TWO-STEP FLOW ============
  // Step 1 "ORDER"    : catalog + order list only (nothing covers the add-to-cart buttons)
  // Step 2 "CHECKOUT" : full-width customer, discounts, payment. "Add more items" goes back.
  // Both steps stay mounted (one is just hidden) so the catalog scroll position,
  // the customer search and the reward ticks survive switching back and forth.
  const hairline = isDarkMode ? 'border-slate-700' : 'border-slate-200';
  const stepPill = (active) => `flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-bold border transition-all active:scale-95 disabled:opacity-40 ${
    active
      ? 'bg-gradient-to-r from-cyan-600 to-blue-600 border-transparent text-white shadow-md shadow-cyan-500/25'
      : isDarkMode ? 'bg-slate-700 border-slate-600 text-slate-300 hover:bg-slate-600' : 'bg-white border-slate-200 text-slate-600 hover:bg-cyan-50'
  }`;
  const stepDot = (active) => `w-5 h-5 rounded-full text-[10px] flex items-center justify-center ${
    active ? 'bg-white/25' : isDarkMode ? 'bg-slate-600' : 'bg-slate-200'
  }`;

  const orderHeader = (
    <div className="flex items-center justify-between mb-2">
      <p className={`text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 ${muted}`}>
        <ShoppingBag size={13} /> Order
        {totalItems > 0 && <span className="px-1.5 rounded-full bg-cyan-600 text-white text-[10px]">{totalItems}</span>}
      </p>
      {cart.length > 0 && (
        <button
          type="button"
          onClick={clearCart}
          className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 transition active:scale-95 ${
            isDarkMode ? 'bg-rose-500/15 border-rose-400/40 text-rose-200 hover:bg-rose-500/30' : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
          }`}
        >
          <Trash2 size={12} /> Clear all
        </button>
      )}
    </div>
  );

  const emptyCart = (
    <div className={`text-center py-10 rounded-2xl border-2 border-dashed ${isDarkMode ? 'border-slate-700' : 'border-slate-200'} text-slate-400`}>
      <ShoppingBag size={32} className="mx-auto mb-2 opacity-40" />
      <p className="text-xs font-semibold">Cart is empty</p>
      <p className="text-[10px]">Tap an item to add it</p>
    </div>
  );

  const cartRows = (
    <div className="space-y-2">
      {cart.map((item) => (
        <div key={`${item.item_type}-${item.catalogId}`} className={`flex items-center gap-2 px-3 py-2 rounded-xl border ${soft}`}>
          <div className="flex-1 min-w-0">
            <p className={`text-xs font-bold truncate ${ink}`}>{item.description}</p>
            <p className={`text-[10px] ${muted}`}>₱{Number(item.price).toFixed(2)} each</p>
          </div>
          <div className={`flex items-center rounded-lg border ${isDarkMode ? 'border-slate-600 bg-slate-800' : 'border-slate-200 bg-white'}`}>
            <button type="button" onClick={() => updateQuantity(item, -1)} className={`w-7 h-7 flex items-center justify-center rounded-l-lg ${isDarkMode ? 'text-slate-200 hover:bg-slate-600' : 'text-slate-600 hover:bg-slate-100'}`}>
              <Minus size={11} />
            </button>
            <span className={`w-7 text-center text-xs font-extrabold tabular-nums ${ink}`}>{item.quantity}</span>
            <button type="button" onClick={() => updateQuantity(item, 1)} className={`w-7 h-7 flex items-center justify-center rounded-r-lg ${isDarkMode ? 'text-slate-200 hover:bg-slate-600' : 'text-slate-600 hover:bg-slate-100'}`}>
              <Plus size={11} />
            </button>
          </div>
          <span className={`w-[76px] text-right text-xs font-extrabold tabular-nums ${isDarkMode ? 'text-cyan-300' : 'text-cyan-600'}`}>
            ₱{(Number(item.price) * item.quantity).toFixed(2)}
          </span>
          <button
            type="button"
            onClick={() => removeFromCart(item)}
            aria-label={`Remove ${item.description}`}
            className={`w-7 h-7 rounded-lg border flex items-center justify-center transition active:scale-90 ${
              isDarkMode ? 'bg-rose-500/20 border-rose-400/40 text-rose-200 hover:bg-rose-500/40 hover:text-white' : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
            }`}
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}
    </div>
  );

  // customer pieces (step 2, left column): one slim bar; details live in a pop-up
  const cust = selectedCustomerRecord || null;
  const custName = cust
    ? (cust.full_name || `${cust.first_name || ''} ${cust.last_name || ''}`.trim() || 'Customer')
    : '';
  const custPoints = Number(cust?.loyalty_points || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 });
  const custRewards = cust ? Number(cust.available_rewards_count || 0) + Number(cust.free_items_available || 0) : 0;
  const ghostBtn = `h-9 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 shrink-0 transition active:scale-95 ${
    isDarkMode ? 'bg-slate-700 border-slate-600 text-slate-200 hover:bg-slate-600' : 'bg-white border-slate-200 text-slate-600 hover:bg-cyan-50'
  }`;

  const customerBlock = (
    <>
      {isCompanyWide && (
        <div className="mb-2">
          <BusinessPicker
            value={selectedBusinessId}
            onChange={handleBusinessChange}
            businesses={grantedBusinesses}
            label="Select business for this transaction"
            isDarkMode={isDarkMode}
          />
        </div>
      )}

      {cust ? (
        <div className={`rounded-2xl border p-2.5 flex items-center gap-3 ${
          isDarkMode ? 'bg-slate-700/40 border-slate-600' : 'bg-cyan-50/70 border-cyan-200'
        }`}>
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white font-extrabold flex items-center justify-center shrink-0 shadow-md shadow-cyan-500/25">
            {custName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-bold truncate ${ink}`}>{custName}</p>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              <CustomerTierBadge tier={cust.loyalty_tier || 'BRONZE'} size="sm" />
              <span className={`text-[11px] font-semibold ${isDarkMode ? 'text-amber-300' : 'text-amber-600'}`}>★ {custPoints} pts</span>
              {custRewards > 0 && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${isDarkMode ? 'bg-amber-400/15 text-amber-300' : 'bg-amber-100 text-amber-700'}`}>
                  🎁 {custRewards} reward{custRewards === 1 ? '' : 's'}
                </span>
              )}
              {selectedRewards.length > 0 && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${isDarkMode ? 'bg-emerald-400/15 text-emerald-300' : 'bg-emerald-100 text-emerald-700'}`}>
                  ✓ {selectedRewards.length} applied
                </span>
              )}
            </div>
          </div>
          <button type="button" onClick={() => setShowCustomerDetails(true)} className={ghostBtn} title="View customer details & rewards">
            <Eye size={14} /> <span className="hidden sm:inline">Details</span>
          </button>
          <button type="button" onClick={() => offerPreviousPurchase(customerId, true)} className={ghostBtn} title="Add previous purchase">
            <History size={14} /> <span className="hidden sm:inline">Previous</span>
          </button>
          <button
            type="button"
            onClick={resetCustomerState}
            title="Change customer / Walk-in"
            aria-label="Remove customer"
            className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 transition active:scale-95 ${
              isDarkMode ? 'bg-slate-700 border-slate-600 text-slate-300 hover:bg-rose-500/25 hover:text-rose-200 hover:border-rose-400/50' : 'bg-white border-slate-200 text-slate-500 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200'
            }`}
          >
            <X size={15} />
          </button>
        </div>
      ) : (
        <CustomerSearchBar
          customer={null}
          onSelect={selectCustomer}
          onClear={resetCustomerState}
          onAddNew={openNewCustomer}
          isDarkMode={isDarkMode}
        />
      )}

      {isBirthday && (
        <div className={`mt-2 rounded-xl border text-[11px] font-bold px-3 py-2 ${
          isDarkMode ? 'bg-pink-500/15 border-pink-400/30 text-pink-200' : 'bg-gradient-to-r from-pink-50 to-rose-50 border-pink-200 text-pink-700'
        }`}>
          🎂 Happy Birthday! {BIRTHDAY_DISCOUNT_RATE}% birthday discount applied automatically.
        </div>
      )}
    </>
  );

  // Pop-up with everything about the customer. Kept mounted (just hidden) while a
  // customer is selected, because CustomerRewardsPanel is what loads the tier
  // discount and the reward list for the sale.
  const detailRows = cust ? [
    ['Phone', cust.phone_number, Phone],
    ['Email', cust.email, Mail],
    ['Address', cust.address, MapPin],
    ['Birthday', cust.birth_date ? new Date(`${String(cust.birth_date).slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '', Gift],
    ['Age / Gender', [cust.age, cust.gender].filter(Boolean).join(' · '), Calendar],
  ].filter(([, v]) => v) : [];

  const customerDetailsModal = customerId && (
    <div
      className={showCustomerDetails ? 'fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4' : 'hidden'}
      onMouseDown={(e) => { if (e.target === e.currentTarget) setShowCustomerDetails(false); }}
    >
      <div className={`${panel} border rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl`}>
        <div className={`sticky top-0 z-10 ${panel} border-b ${hairline} p-4 flex items-center gap-3`}>
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white text-lg font-extrabold flex items-center justify-center shrink-0">
            {custName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className={`text-sm font-extrabold truncate ${ink}`}>{custName}</h3>
            <div className="mt-0.5"><CustomerTierBadge tier={cust?.loyalty_tier || 'BRONZE'} size="sm" /></div>
          </div>
          <button type="button" onClick={() => setShowCustomerDetails(false)} aria-label="Close"
            className={`w-8 h-8 rounded-lg flex items-center justify-center ${isDarkMode ? 'text-slate-300 hover:bg-slate-700' : 'text-slate-500 hover:bg-slate-100'}`}>
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Points', custPoints, isDarkMode ? 'text-amber-300' : 'text-amber-600'],
              ['Rewards', custRewards, isDarkMode ? 'text-emerald-300' : 'text-emerald-600'],
              ['Total spent', `₱${Number(cust?.total_spent || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`, isDarkMode ? 'text-cyan-300' : 'text-cyan-700'],
            ].map(([label, value, color]) => (
              <div key={label} className={`rounded-xl border py-2 ${soft}`}>
                <p className={`text-[9px] uppercase font-bold ${muted}`}>{label}</p>
                <p className={`text-sm font-extrabold ${color}`}>{value}</p>
              </div>
            ))}
          </div>

          {detailRows.length > 0 && (
            <div className={`rounded-xl border divide-y ${soft} ${isDarkMode ? 'divide-slate-600' : 'divide-slate-200'}`}>
              {detailRows.map(([label, value, RowIcon]) => (
                <div key={label} className="flex items-start gap-2.5 px-3 py-2">
                  <RowIcon size={13} className="mt-0.5 text-cyan-500 shrink-0" />
                  <span className={`text-[10px] uppercase font-bold w-20 shrink-0 pt-0.5 ${muted}`}>{label}</span>
                  <span className={`text-xs font-semibold break-words min-w-0 ${ink}`}>{value}</span>
                </div>
              ))}
            </div>
          )}

          <CustomerRewardsPanel
            customerId={customerId}
            isDarkMode={isDarkMode}
            onRewardsChange={setSelectedRewards}
            onTierDiscountChange={setTierDiscountRate}
          />
        </div>

        <div className={`sticky bottom-0 ${panel} border-t ${hairline} p-3`}>
          <button type="button" onClick={() => setShowCustomerDetails(false)}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 text-white text-xs font-bold">
            Done
          </button>
        </div>
      </div>
    </div>
  );

  // discounts (step 2, right column) -- always open now that there is room
  const discountsBlock = (
    <div className="space-y-1.5">
      <p className={`text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 mb-1 ${muted}`}>
        <Tag size={13} /> Discounts &amp; codes
        {discountCount > 0 && <span className="px-1.5 rounded-full bg-emerald-600 text-white text-[10px]">{discountCount}</span>}
      </p>
      <div className="flex items-center gap-2">
        <span className={`text-[11px] uppercase tracking-wide flex-1 ${muted}`}>Manual discount</span>
        <div className="relative">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₱</span>
          <input
            type="number"
            min="0"
            value={discount}
            onChange={(e) => setDiscount(e.target.value)}
            disabled={Boolean(appliedFeedback)}
            className={`${input} w-28 rounded-lg border py-1 pl-5 pr-2 text-xs text-right font-semibold disabled:opacity-60`}
          />
        </div>
      </div>
      <input
        type="text"
        value={discountRemarks}
        onChange={(e) => setDiscountRemarks(e.target.value)}
        disabled={Boolean(appliedFeedback)}
        placeholder="Discount remarks (e.g. Senior / PWD, promo)"
        className={`${input} w-full rounded-lg border py-1.5 px-2 text-[11px] disabled:opacity-60`}
      />
      {appliedFeedback ? (
        <div className={`flex items-center justify-between text-[11px] rounded-lg border px-2 py-1.5 font-semibold ${isDarkMode ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300' : 'border-emerald-300 bg-emerald-50 text-emerald-700'}`}>
          <span>🎁 {appliedFeedback.code} · {appliedFeedback.percent}% off</span>
          <button type="button" onClick={removeFeedbackCode} className="underline">Remove</button>
        </div>
      ) : (
        <div className="flex gap-1">
          <input
            type="text"
            value={feedbackCode}
            onChange={(e) => setFeedbackCode(e.target.value.toUpperCase())}
            placeholder="Feedback reward code (FB-XXXXXX)"
            className={`${input} flex-1 rounded-lg border py-1.5 px-2 text-[11px]`}
          />
          <button
            type="button"
            onClick={applyFeedbackCode}
            disabled={!feedbackCode.trim() || cart.length === 0}
            className="px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-40"
          >
            Apply
          </button>
        </div>
      )}
      {appliedGift ? (
        <div className={`flex items-center justify-between text-[11px] rounded-lg border px-2 py-1.5 font-semibold ${isDarkMode ? 'border-amber-400/30 bg-amber-500/15 text-amber-300' : 'border-amber-300 bg-amber-50 text-amber-700'}`}>
          <span>🎁 Gift cert {appliedGift.serial} · balance ₱{Number(appliedGift.balance).toFixed(2)}</span>
          <button type="button" onClick={removeGiftCertificate} className="underline">Remove</button>
        </div>
      ) : (
        <div className="flex gap-1">
          <input
            type="text"
            value={giftSerial}
            onChange={(e) => setGiftSerial(e.target.value.toUpperCase())}
            placeholder="Gift certificate serial (GC-XXXXXX)"
            className={`${input} flex-1 rounded-lg border py-1.5 px-2 text-[11px]`}
          />
          <button
            type="button"
            onClick={applyGiftCertificate}
            disabled={!giftSerial.trim() || cart.length === 0}
            className="px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold disabled:opacity-40"
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );

  // payment method + cash keypad / QR / card status (step 2, right column)
  const paymentBlock = (
    <div className="space-y-2">
      <p className={`text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 mb-1 ${muted}`}>
        <Banknote size={13} /> Payment
      </p>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={chooseCash} className={methodBtn(paymentMethod === 'CASH')}>
          <Banknote size={14} /> Cash
        </button>
        <button type="button" onClick={chooseQr} className={methodBtn(paymentMethod === 'QR')}>
          <QrCode size={14} /> QR
        </button>
        <button type="button" onClick={chooseCard} disabled={!cardMethod} className={methodBtn(paymentMethod === 'CARD')}>
          <CreditCard size={14} /> Card
        </button>
      </div>

      {paymentMethod === 'QR' && (
        <div className="flex flex-wrap gap-1.5">
          {qrMethods.length === 0 && (
            <p className="text-[10px] text-amber-600">No QR methods yet. Ask the owner to set them up (Payment QR).</p>
          )}
          {qrMethods.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => openQr(m)}
              className={`flex-1 min-w-[80px] py-1.5 rounded-xl text-[11px] font-bold border-2 transition-all ${
                payMethod?.id === m.id
                  ? 'border-cyan-500 bg-cyan-500/10 text-cyan-600'
                  : isDarkMode ? 'border-slate-600 text-slate-300' : 'border-slate-200 text-slate-600 hover:border-cyan-300'
              }`}
            >
              {m.name}{!m.qr_image && ' ⚠'}
            </button>
          ))}
        </div>
      )}

      {paymentMethod === 'CASH' ? (
        <>
          <div className="grid grid-cols-6 gap-1.5">
            {[20, 50, 100, 200, 500, 1000].map((amt) => (
              <button key={amt} type="button" onClick={() => addPayment(amt)} className={`col-span-1 py-2 rounded-lg text-[11px] font-bold border transition active:scale-95 ${chip}`}>
                ₱{amt}
              </button>
            ))}
            <button type="button" onClick={setExactPayment} className="col-span-3 py-2 rounded-lg text-[11px] font-bold bg-cyan-500 text-white hover:bg-cyan-600 transition active:scale-95">
              Exact
            </button>
            <button type="button" onClick={clearPayment} className="col-span-3 py-2 rounded-lg text-[11px] font-bold bg-red-500 text-white hover:bg-red-600 transition active:scale-95">
              Clear
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className={`rounded-xl p-2.5 border ${soft}`}>
              <p className={`text-[10px] uppercase font-bold ${muted}`}>Cash received</p>
              <p className={`text-lg font-black tabular-nums ${ink}`}>₱{Number(amountPaid || 0).toFixed(2)}</p>
            </div>
            <div className={`rounded-xl p-2.5 border ${isDarkMode ? 'bg-emerald-900/30 border-emerald-700/50' : 'bg-emerald-50 border-emerald-200'}`}>
              <p className="text-[10px] text-emerald-600 uppercase font-bold">Change</p>
              <p className="text-lg font-black tabular-nums text-emerald-600">₱{change.toFixed(2)}</p>
            </div>
          </div>
        </>
      ) : (
        <div className={`rounded-xl p-2.5 border text-center ${soft}`}>
          {payRef ? (
            <>
              <p className="text-[10px] uppercase font-extrabold text-emerald-600">✓ {payMethod?.name || paymentMethod} — payment confirmed</p>
              <p className={`text-[11px] font-mono break-all ${muted}`}>{payRef}</p>
              <button type="button" onClick={() => (paymentMethod === 'CARD' ? setShowCardModal(true) : setShowQrModal(true))} className="text-[10px] underline text-slate-500">
                Edit
              </button>
            </>
          ) : (
            <p className={`text-[11px] ${muted}`}>
              {paymentMethod === 'QR' && !payMethod
                ? 'Choose an e-wallet above.'
                : `Press Complete Sale to ${paymentMethod === 'QR' ? 'show the QR code.' : 'open the card form.'}`}
            </p>
          )}
        </div>
      )}
    </div>
  );

  // totals + the big green button: pinned to the bottom of step 2
  const totalsBlock = (
    <>
      <div className="space-y-0.5 px-1">
        <div className={`flex justify-between text-xs ${muted}`}>
          <span>Subtotal · {totalItems} {totalItems === 1 ? 'item' : 'items'}</span>
          <span className={`font-bold ${ink}`}>₱{subtotal.toFixed(2)}</span>
        </div>
        {tierDiscountRate > 0 && (
          <div className={`flex justify-between text-xs font-semibold ${isDarkMode ? 'text-emerald-300' : 'text-emerald-600'}`}>
            <span>Tier discount ({tierDiscountRate}%)</span><span>-₱{tierDiscountAmount.toFixed(2)}</span>
          </div>
        )}
        {Number(discount) > 0 && (
          <div className={`flex justify-between text-xs font-semibold ${isDarkMode ? 'text-emerald-300' : 'text-emerald-600'}`}>
            <span>Discount</span><span>-₱{Number(discount).toFixed(2)}</span>
          </div>
        )}
        {birthdayDiscountAmount > 0 && (
          <div className={`flex justify-between text-xs font-semibold ${isDarkMode ? 'text-pink-300' : 'text-pink-600'}`}>
            <span>🎂 Birthday ({BIRTHDAY_DISCOUNT_RATE}%)</span><span>-₱{birthdayDiscountAmount.toFixed(2)}</span>
          </div>
        )}
        {giftAmount > 0 && (
          <div className={`flex justify-between text-xs font-semibold ${isDarkMode ? 'text-amber-300' : 'text-amber-600'}`}>
            <span>🎁 Gift certificate</span><span>-₱{giftAmount.toFixed(2)}</span>
          </div>
        )}
      </div>

      <div className={`rounded-2xl px-4 py-3 flex items-center justify-between ${
        isDarkMode
          ? 'bg-gradient-to-r from-cyan-900/50 to-blue-900/50 border border-cyan-700/50'
          : 'bg-gradient-to-r from-cyan-50 to-blue-50 border border-cyan-200'
      }`}>
        <span className={`text-[11px] font-extrabold uppercase tracking-wider ${isDarkMode ? 'text-cyan-300' : 'text-cyan-700'}`}>Total due</span>
        <span className={`text-3xl font-black tabular-nums ${isDarkMode ? 'text-cyan-400' : 'text-cyan-700'}`}>₱{total.toFixed(2)}</span>
      </div>

      <button
        type="button"
        onClick={completeSale}
        disabled={submitting || cart.length === 0}
        className="w-full py-3.5 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700 text-white font-extrabold rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 transition active:scale-[0.98] disabled:opacity-40 disabled:shadow-none"
      >
        {submitting ? <Loader2 size={18} className="animate-spin" /> : <CreditCard size={18} />}
        {submitting ? 'Processing...' : `Complete Sale (F4) · ₱${total.toFixed(2)}`}
      </button>
    </>
  );

  return (
    <div
      ref={rootRef}
      style={!isFullScreen && rootH ? { height: rootH } : undefined}
      className={`flex flex-col gap-3 overflow-hidden ${
        isFullScreen
          ? `h-screen w-screen p-3 ${isDarkMode ? 'bg-slate-950' : 'bg-slate-100'}`
          : 'h-[calc(100dvh-1.5rem)]'
      }`}
    >

      {/* ================= HEADER ================= */}
      <div className={`${panel} border rounded-2xl px-4 py-2.5 flex items-center justify-between shrink-0 shadow-sm`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-xl flex items-center justify-center shadow-lg shadow-cyan-500/30 shrink-0">
            <CreditCard size={22} className="text-white" />
          </div>
          <div className="min-w-0">
            <h2 className={`font-extrabold leading-tight truncate ${ink}`}>{branch.name}</h2>
            <p className="text-[11px] text-cyan-600 font-semibold truncate">{branch.typeDisplay}</p>
          </div>
        </div>

        {/* step switcher: 1 Items -> 2 Checkout */}
        <div className="hidden lg:flex items-center gap-1.5 shrink-0">
          <button type="button" onClick={backToItems} className={stepPill(step === 'ORDER')}>
            <span className={stepDot(step === 'ORDER')}>1</span> Items
          </button>
          <ChevronRight size={14} className="text-slate-400" />
          <button type="button" onClick={goCheckout} disabled={cart.length === 0} className={stepPill(step === 'CHECKOUT')}>
            <span className={stepDot(step === 'CHECKOUT')}>2</span> Checkout
          </button>
        </div>

        <div className="flex items-center gap-1.5 xl:gap-2">
          <div className={`hidden xl:flex items-center gap-2 font-mono text-xs px-3 h-9 rounded-lg border ${soft}`}>
            <Clock size={13} className="text-cyan-600" />
            <span className={muted}>{formattedDate}</span>
            <span className="text-cyan-600 font-bold">{formattedTime}</span>
          </div>
          <button type="button" onClick={() => setShowReports(true)} className={`${headBtn} bg-indigo-600 hover:bg-indigo-700`}>
            <FileText size={14} /> <span className={hideSm}>Reports</span>
          </button>
          <button type="button" onClick={() => setShowGiftPage(true)} className={`${headBtn} bg-amber-500 hover:bg-amber-600`}>
            <Gift size={14} /> <span className={hideSm}>Gift Certs</span>
          </button>
          {canManagePayments && (
            <button type="button" onClick={() => setShowQrSettings(true)} title="Payment QR codes" className={`${headBtn} bg-teal-600 hover:bg-teal-700`}>
              <QrCode size={14} /> <span className={hideSm}>Payment QR</span>
            </button>
          )}
          {heldTransactions.length > 0 && (
            <button
              type="button"
              onClick={() => { const held = heldTransactions[0]; if (held) resumeTransaction(held); }}
              className={`${headBtn} bg-orange-500 hover:bg-orange-600 animate-pulse`}
            >
              <Clock size={14} /> <span className={hideSm}>Resume</span> ({heldTransactions.length})
            </button>
          )}
          <button type="button" onClick={holdTransaction} disabled={cart.length === 0} className={`${headBtn} bg-slate-600 hover:bg-slate-700`}>
            <Clock size={14} /> <span className={hideSm}>Hold</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleFullScreen?.()}
            title={isFullScreen ? 'Exit Full-Screen (Esc)' : 'Full-Screen (F11)'}
            aria-label={isFullScreen ? 'Exit Full-Screen' : 'Full-Screen'}
            className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-lg border transition-all ${
              isDarkMode ? 'bg-slate-700 border-slate-600 text-cyan-400 hover:bg-slate-600' : 'bg-cyan-50 border-cyan-200 text-cyan-700 hover:bg-cyan-100'
            }`}
          >
            {isFullScreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          {onExitPOS && (
            <button
              type="button"
              onClick={() => onExitPOS()}
              title="Log out"
              aria-label="Log out"
              className={`h-9 px-3 shrink-0 flex items-center gap-1.5 rounded-lg border text-xs font-bold transition-all ${
                isDarkMode ? 'bg-slate-700 border-slate-600 text-rose-400 hover:bg-slate-600' : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
              }`}
            >
              <LogOut size={14} /> <span className={hideSm}>Logout</span>
            </button>
          )}
        </div>
      </div>

      {/* ================= STEP 1: PICK ITEMS (catalog + order list) ================= */}
      <div className={`${step === 'ORDER' ? 'grid' : 'hidden'} flex-1 grid-cols-1 md:grid-cols-[minmax(0,1fr)_340px] lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_430px] gap-3 overflow-y-auto md:overflow-hidden min-h-0`}>

        {/* ---------- LEFT: CATALOG ---------- */}
        <div className={`${panel} border rounded-2xl p-3 xl:p-4 flex flex-col overflow-hidden min-h-[30rem] md:min-h-0 shadow-sm`}>
          <div className={`flex gap-2 mb-2 shrink-0 overflow-x-auto ${noBar}`}>
            {availableTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => { setActiveTab(tab.id); setSearch(''); setSelectedCategory('ALL'); }}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all ${
                  activeTab === tab.id
                    ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-md shadow-cyan-500/25'
                    : isDarkMode ? 'text-slate-400 hover:bg-slate-700' : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {tab.icon} {tab.label}
              </button>
            ))}
          </div>

          <div className="relative mb-2 shrink-0">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchRef}
              type="text"
              placeholder="Search product or service... (F2)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${input} w-full pl-10 pr-9 py-2.5 rounded-xl text-sm border outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 transition`}
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                <X size={14} />
              </button>
            )}
          </div>

          {/* category pills: one tidy row, expandable */}
          <div className="flex items-start gap-1.5 mb-2 shrink-0">
            <div className={`flex flex-wrap gap-1.5 flex-1 overflow-hidden ${showAllCats ? '' : 'max-h-[26px]'}`}>
              {['ALL', ...categories].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 h-[26px] rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${
                    selectedCategory === cat
                      ? 'bg-cyan-600 border-cyan-600 text-white'
                      : isDarkMode ? 'border-slate-600 text-slate-300 hover:bg-slate-700' : 'border-slate-200 text-slate-600 hover:bg-cyan-50'
                  }`}
                >
                  {cat === 'ALL' ? 'All' : cat}
                </button>
              ))}
            </div>
            {categories.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllCats((v) => !v)}
                className={`h-[26px] px-2 rounded-full text-[11px] font-bold border shrink-0 flex items-center gap-1 ${isDarkMode ? 'border-slate-600 text-slate-300' : 'border-slate-200 text-slate-600'}`}
              >
                {showAllCats ? 'Less' : 'All categories'} <ChevronDown size={11} className={showAllCats ? 'rotate-180' : ''} />
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto pr-1 min-h-0">
            {Object.keys(filteredGroups).length === 0 ? (
              <div className="text-center py-16 text-slate-400">
                <Package size={48} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm font-semibold">No items found</p>
                {(search || selectedCategory !== 'ALL') && (
                  <button type="button" onClick={() => { setSearch(''); setSelectedCategory('ALL'); }} className="mt-2 text-xs text-cyan-600 underline">
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              Object.entries(filteredGroups).map(([category, items]) => (
                <div key={category} className="mb-3">
                  <button
                    type="button"
                    onClick={() => toggleCategory(category)}
                    className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg mb-1.5 transition-all ${
                      isDarkMode ? 'bg-slate-700/60 hover:bg-slate-700' : 'bg-gradient-to-r from-cyan-50 to-blue-50 hover:from-cyan-100 hover:to-blue-100'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {(() => { const { Icon, grad } = categoryVisual(category); return (
                        <span className={`w-6 h-6 rounded-md bg-gradient-to-br ${grad} flex items-center justify-center shadow-sm`}><Icon size={13} className="text-white" /></span>
                      ); })()}
                      <span className={`text-xs font-extrabold uppercase tracking-wide ${isDarkMode ? 'text-cyan-400' : 'text-cyan-700'}`}>{category}</span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${isDarkMode ? 'bg-slate-600 text-slate-300' : 'bg-white text-slate-500'}`}>
                        {items.length} {items.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                    {expandedCategories[category] === false
                      ? <ChevronRight size={14} className="text-slate-400" />
                      : <ChevronDown size={14} className="text-slate-400" />}
                  </button>

                  {expandedCategories[category] !== false && (
                    <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(150px,1fr))]">
                      {items.map((item) => {
                        const name = item.description || item.product || item.product_name || 'Unknown';
                        const inCart = qtyInCart(item);
                        const { Icon, grad } = visualFor(name, category, activeTab);
                        return (
                          <button
                            type="button"
                            key={`${activeTab}-${item.id}`}
                            onClick={() => addToCart(item)}
                            className={`relative h-[96px] rounded-2xl border p-2.5 text-left flex flex-col justify-between overflow-hidden transition-all group active:scale-[0.97] hover:-translate-y-0.5 hover:shadow-lg ${
                              isDarkMode ? 'bg-gradient-to-br from-slate-800 to-slate-900' : 'bg-gradient-to-br from-white to-slate-50'
                            } ${inCart ? 'border-cyan-500 ring-2 ring-cyan-500/30' : isDarkMode ? 'border-slate-700 hover:border-cyan-500/60' : 'border-slate-200 hover:border-cyan-400'}`}
                          >
                            {/* soft glow of the item's colour in the corner */}
                            <span className={`pointer-events-none absolute -top-6 -right-6 w-20 h-20 rounded-full bg-gradient-to-br ${grad} opacity-10 group-hover:opacity-25 transition-opacity`} />
                            <div className="flex items-start gap-2">
                              <span className={`w-8 h-8 rounded-lg bg-gradient-to-br ${grad} flex items-center justify-center shrink-0 shadow-md`}>
                                <Icon size={16} className="text-white" />
                              </span>
                              <p className={`text-[12px] font-semibold leading-tight line-clamp-2 pt-0.5 ${inCart ? 'pr-5' : ''} ${ink}`}>{name}</p>
                            </div>
                            <div className="flex items-end justify-between gap-1">
                              <span className="text-[13px] font-extrabold text-emerald-500 tabular-nums">₱{Number(item.price).toFixed(2)}</span>
                              <span className="w-6 h-6 rounded-md bg-cyan-600 group-hover:bg-cyan-500 flex items-center justify-center shrink-0 transition-colors">
                                <Plus size={13} className="text-white" />
                              </span>
                            </div>
                            {inCart > 0 && (
                              <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-cyan-600 text-white text-[10px] font-bold flex items-center justify-center">
                                {inCart}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* ---------- RIGHT: ORDER LIST + "NEXT" ---------- */}
        <div className={`${panel} border rounded-2xl flex flex-col overflow-hidden min-h-[28rem] md:min-h-0 shadow-sm`}>
          <div className="flex-1 overflow-y-auto p-4 pb-2 min-h-0">
            {orderHeader}
            {cart.length === 0 ? emptyCart : cartRows}
          </div>

          <div className={`shrink-0 px-4 pt-3 pb-4 border-t space-y-2 ${hairline}`}>
            {selectedCustomerRecord && (
              <div className={`flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-lg border ${soft} ${muted}`}>
                <User size={12} className="text-cyan-600" />
                <span className="truncate">{selectedCustomerRecord.full_name || 'Customer selected'}</span>
              </div>
            )}
            <div className={`rounded-2xl px-4 py-3 flex items-center justify-between ${
              isDarkMode
                ? 'bg-gradient-to-r from-cyan-900/50 to-blue-900/50 border border-cyan-700/50'
                : 'bg-gradient-to-r from-cyan-50 to-blue-50 border border-cyan-200'
            }`}>
              <div>
                <p className={`text-[11px] font-extrabold uppercase tracking-wider ${isDarkMode ? 'text-cyan-300' : 'text-cyan-700'}`}>Subtotal</p>
                <p className={`text-[10px] ${muted}`}>{totalItems} {totalItems === 1 ? 'item' : 'items'} · discounts on the next page</p>
              </div>
              <span className={`text-2xl font-black tabular-nums ${isDarkMode ? 'text-cyan-400' : 'text-cyan-700'}`}>₱{subtotal.toFixed(2)}</span>
            </div>
            <button
              type="button"
              onClick={goCheckout}
              disabled={cart.length === 0}
              className="w-full py-3.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 text-white font-extrabold rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/25 transition active:scale-[0.98] disabled:opacity-40 disabled:shadow-none"
            >
              Next · Customer &amp; Payment (F4) <ArrowRight size={18} />
            </button>
          </div>
        </div>
      </div>

      {/* ================= STEP 2: CHECKOUT (full width, catalog hidden) ================= */}
      <div className={`${step === 'CHECKOUT' ? 'grid' : 'hidden'} flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 overflow-y-auto lg:overflow-hidden min-h-0`}>

        {/* ---------- LEFT: CUSTOMER + ORDER REVIEW ---------- */}
        <div className={`${panel} border rounded-2xl flex flex-col overflow-hidden min-h-[28rem] lg:min-h-0 shadow-sm`}>
          <div className={`shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b ${hairline}`}>
            <button type="button" onClick={backToItems} className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition active:scale-95 ${chip}`}>
              <ArrowLeft size={14} /> Add more items
            </button>
            <p className={`text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 ${muted}`}>
              <User size={13} /> Customer &amp; order
            </p>
          </div>
          <div className={`shrink-0 px-4 py-3 border-b ${hairline}`}>
            {customerBlock}
          </div>
          <div className="flex-1 overflow-y-auto px-4 pt-3 pb-4 min-h-0">
            {orderHeader}
            {cart.length === 0 ? emptyCart : cartRows}
          </div>
        </div>

        {/* ---------- RIGHT: DISCOUNTS + PAYMENT + TOTAL ---------- */}
        <div className={`${panel} border rounded-2xl flex flex-col overflow-hidden min-h-[32rem] lg:min-h-0 shadow-sm`}>
          <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0">
            {discountsBlock}
            {paymentBlock}
          </div>
          <div className={`shrink-0 px-4 pt-3 pb-4 border-t space-y-2 ${hairline}`}>
            {totalsBlock}
          </div>
        </div>
      </div>

      {/* QR / CARD PAYMENT */}
      <QrPaymentModal
        isOpen={showQrModal}
        method={payMethod}
        amount={total}
        isDarkMode={isDarkMode}
        onClose={() => setShowQrModal(false)}
        onConfirm={({ reference }) => { setPayRef(reference); setShowQrModal(false); }}
        canManage={canManagePayments}
        onManageQr={() => { setShowQrModal(false); setShowQrSettings(true); }}
      />
      {showQrSettings && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className={`${panel} border rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl p-4`}>
            <div className="flex justify-end mb-1">
              <button
                type="button"
                onClick={() => { setShowQrSettings(false); loadPaymentMethods(); }}
                className="px-3 py-1.5 rounded-lg bg-slate-600 hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1"
              >
                <X size={12} /> Done
              </button>
            </div>
            <PaymentMethodsSettings isDarkMode={isDarkMode} canEdit />
          </div>
        </div>
      )}
      <CardPaymentModal
        isOpen={showCardModal}
        method={payMethod || cardMethod}
        amount={total}
        isDarkMode={isDarkMode}
        onClose={() => setShowCardModal(false)}
        onConfirm={({ reference }) => { setPayRef(reference); setShowCardModal(false); }}
      />

      {/* CUSTOMER DETAILS POP-UP */}
      {customerDetailsModal}

      {/* NEW CUSTOMER (opened by the "+" beside the search box) */}
      <CustomerInfoModal
        isOpen={showCustomerInfoModal}
        initialName={newCustomerName}
        onClose={() => setShowCustomerInfoModal(false)}
        onSubmit={handleSaveCustomerInfo}
        isDarkMode={isDarkMode}
      />

      {/* REWARD NOTIFICATION MODAL */}
      <RewardNotificationModal
        isOpen={showRewardNotification}
        onClose={() => {
          setShowRewardNotification(false);
          setNotifiedCustomer(null);
          setNotifiedRewards([]);
        }}
        customer={notifiedCustomer}
        rewards={notifiedRewards}
        isDarkMode={isDarkMode}
      />

      {/* RECEIPT (split per business + customer feedback) */}
      {showReceipt && lastReceipt && (
        <ReceiptModal receipt={lastReceipt} onClose={() => setShowReceipt(false)} />
      )}

      {/* DAILY SETTLEMENT / TRANSACTION HISTORY */}
      {showReports && <ReportsPage isDarkMode={isDarkMode} onClose={() => setShowReports(false)} />}

      {/* GIFT CERTIFICATES (issue / track / look up) */}
      {showGiftPage && (
        <GiftCertificatesPage isDarkMode={isDarkMode} canVoid={false} onClose={() => setShowGiftPage(false)} />
      )}
    </div>
  );
}