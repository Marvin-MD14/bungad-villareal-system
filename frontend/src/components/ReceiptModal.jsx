import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Swal from 'sweetalert2';
import { Printer, Star, Gift, Loader2 } from 'lucide-react';
import { api } from '../utils/api';

// ---------------------------------------------------------------------------
// POS comments handled here:
//   * "Division of Receipt - VReal and VSS"
//   * "Customer Feedback - with rewards/discount code"
// ---------------------------------------------------------------------------

// What the customer gets for leaving feedback. Edit the wording freely.
const FEEDBACK_REWARD_TEXT = '5% discount on your next visit';

const peso = (n) => `₱${Number(n || 0).toFixed(2)}`;

// Which business each cart line belongs to (item_type comes from the POS tab).
const GROUPS = {
  VSS: { title: 'VILLAREAL SALON & SPA', subtitle: 'Services (VSS)' },
  VREAL: { title: 'VREAL', subtitle: 'Products (VReal)' },
  BB: { title: 'BUNGAD', subtitle: 'Products (BB)' },
};

/**
 * Split one POS receipt into one receipt per business.
 * Discounts are shared out in proportion to each business's subtotal, and the
 * last receipt takes the rounding remainder so the pieces always add up to the
 * original total.
 */
export function splitReceipt(receipt) {
  const order = ['VSS', 'VREAL', 'BB'];
  const buckets = {};
  (receipt.items || []).forEach((item) => {
    const key = GROUPS[item.item_type] ? item.item_type : 'VSS';
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(item);
  });

  const keys = order.filter((k) => buckets[k]);
  const grandSubtotal = Number(receipt.subtotal || 0);
  let usedTier = 0;
  let usedBirthday = 0;
  let usedManual = 0;
  let usedGift = 0;

  return keys.map((key, idx) => {
    const items = buckets[key];
    const subtotal = items.reduce((s, i) => s + Number(i.price) * i.quantity, 0);
    const isLast = idx === keys.length - 1;
    const ratio = grandSubtotal > 0 ? subtotal / grandSubtotal : 0;

    const tier = isLast ? Number(receipt.tierDiscount || 0) - usedTier : Number(receipt.tierDiscount || 0) * ratio;
    const birthday = isLast ? Number(receipt.birthdayDiscount || 0) - usedBirthday : Number(receipt.birthdayDiscount || 0) * ratio;
    const manual = isLast ? Number(receipt.discount || 0) - usedManual : Number(receipt.discount || 0) * ratio;
    usedTier += tier;
    usedBirthday += birthday;
    usedManual += manual;
    const gift = isLast ? Number(receipt.giftAmount || 0) - usedGift : Number(receipt.giftAmount || 0) * ratio;
    usedGift += gift;

    return {
      key,
      ...GROUPS[key],
      items,
      subtotal,
      tier: Math.max(0, tier),
      birthday: Math.max(0, birthday),
      manual: Math.max(0, manual),
      gift: Math.max(0, gift),
      total: Math.max(0, subtotal - tier - birthday - manual - gift),
    };
  });
}

function Sheet({ receipt, part, skip, printLast, feedbackCode, rewardText, showPayment }) {
  const txn = receipt.transaction || {};
  return (
    <div className={`receipt-sheet p-6 font-mono text-sm text-slate-800 ${skip ? 'skip-print' : ''} ${printLast ? 'receipt-sheet-last' : ''}`}>
      <div className="text-center border-b-2 border-dashed pb-3 mb-3">
        <img
          src="/logo.png"
          alt=""
          className="h-14 mx-auto mb-1 object-contain"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
        <h1 className="text-xl font-bold">{part.title}</h1>
        <p className="text-xs">{receipt.branch?.name}</p>
        <p className="text-xs">{part.subtitle}</p>
        <p className="text-xs mt-1">Thank you! Please come again!</p>
      </div>

      <div className="text-xs mb-3 space-y-0.5">
        <div className="flex justify-between"><span>Transaction #:</span><span className="font-bold">{txn.transaction_number}</span></div>
        <div className="flex justify-between"><span>Date:</span><span>{new Date(receipt.timestamp).toLocaleString()}</span></div>
        <div className="flex justify-between"><span>Cashier:</span><span>{receipt.cashier?.username}</span></div>
        <div className="flex justify-between"><span>Customer:</span><span className="font-bold">{receipt.customerName || 'Walk-in Customer'}</span></div>
        {txn.customer_tier_at_purchase && (
          <div className="flex justify-between"><span>Tier:</span><span className="font-bold">{txn.customer_tier_at_purchase}</span></div>
        )}
      </div>

      <div className="border-t border-b border-dashed py-2 mb-3">
        {part.items.map((item, idx) => (
          <div key={idx} className="flex justify-between text-xs mb-1">
            <span className="flex-1">{item.quantity}× {item.description}</span>
            <span className="font-bold">{peso(Number(item.price) * item.quantity)}</span>
          </div>
        ))}
      </div>

      <div className="text-xs space-y-1">
        <div className="flex justify-between"><span>Subtotal:</span><span>{peso(part.subtotal)}</span></div>
        {part.tier > 0.004 && (
          <div className="flex justify-between"><span>Tier Discount:</span><span>-{peso(part.tier)}</span></div>
        )}
        {part.birthday > 0.004 && (
          <div className="flex justify-between"><span>Birthday Discount:</span><span>-{peso(part.birthday)}</span></div>
        )}
        {part.manual > 0.004 && (
          <div className="flex justify-between">
            <span>Discount{receipt.discountRemarks ? ` (${receipt.discountRemarks})` : ''}:</span>
            <span>-{peso(part.manual)}</span>
          </div>
        )}
        {part.gift > 0.004 && (
          <div className="flex justify-between">
            <span>Gift Cert{receipt.giftSerial ? ` (${receipt.giftSerial})` : ''}:</span>
            <span>-{peso(part.gift)}</span>
          </div>
        )}
        <div className="flex justify-between font-bold text-base border-t pt-1">
          <span>TOTAL:</span><span>{peso(part.total)}</span>
        </div>
        <div className="flex justify-between"><span>Payment:</span><span>{receipt.paymentMethod}</span></div>
        {showPayment && (
          <>
            <div className="flex justify-between"><span>Amount Paid (all receipts):</span><span>{peso(receipt.amountPaid)}</span></div>
            <div className="flex justify-between"><span>Change:</span><span>{peso(receipt.change)}</span></div>
          </>
        )}
      </div>

      {txn.points_earned > 0 && showPayment && (
        <div className="mt-3 pt-3 border-t border-dashed text-center">
          <p className="text-xs font-bold text-emerald-600">⭐ You earned {Number(txn.points_earned).toFixed(0)} points!</p>
        </div>
      )}

      {feedbackCode && (
        <div className="mt-3 pt-3 border-t border-dashed text-center">
          <p className="text-[10px] uppercase">Feedback reward code</p>
          <p className="text-base font-bold tracking-widest">{feedbackCode}</p>
          <p className="text-[10px]">{rewardText}</p>
        </div>
      )}

      <div className="text-center mt-4 pt-3 border-t border-dashed">
        <p className="text-xs">*** Thank you! ***</p>
        <p className="text-[10px] mt-1">This serves as an official receipt.</p>
      </div>
    </div>
  );
}

export default function ReceiptModal({ receipt, onClose }) {
  const parts = useMemo(() => splitReceipt(receipt), [receipt]);
  const [printIdx, setPrintIdx] = useState(null); // null = print every receipt
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [feedbackCode, setFeedbackCode] = useState('');
  const [rewardPercent, setRewardPercent] = useState(0);

  if (!receipt) return null;
  const txn = receipt.transaction || {};
  const rewardText = rewardPercent > 0 ? `${rewardPercent}% discount on your next visit` : FEEDBACK_REWARD_TEXT;

  const print = (idx) => {
    setPrintIdx(idx);
    // wait one tick so the "skip-print" classes are in the DOM
    setTimeout(() => {
      window.print();
      setPrintIdx(null);
    }, 60);
  };

  const submitFeedback = async () => {
    if (!rating) {
      Swal.fire({ icon: 'warning', title: 'Pick a star rating first' });
      return;
    }
    setSending(true);
    try {
      const res = await api.post('/feedback/', {
        customer: txn.customer || null,
        transaction: txn.id,
        branch: receipt.branch?.id,
        rating,
        comment: comment.trim(),
      });
      // The server issues the code (single use, expires). Never invent one here:
      // a made-up code would be rejected at the till on the next visit.
      setRewardPercent(Number(res.data?.reward_percent || 0));
      if (!res.data?.reward_code) {
        throw new Error('The server did not return a reward code.');
      }
      setFeedbackCode(res.data.reward_code);
    } catch (error) {
      Swal.fire({
        icon: 'error',
        title: 'Feedback not saved',
        text: error.response?.data?.detail || error.message || 'Please try again.',
      });
    } finally {
      setSending(false);
    }
  };

  const content = (
    <div className="receipt-portal fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
      <style>{`
        @media print {
          @page { margin: 0; }
          body > *:not(.receipt-portal) { display: none !important; }
          .receipt-portal { position: static !important; width: 58mm !important; background: none !important; backdrop-filter: none !important; padding: 0 !important; display: block !important; }
          .receipt-scroll { box-sizing: border-box !important; width: 58mm !important; max-height: none !important; overflow: visible !important; box-shadow: none !important; border-radius: 0 !important; max-width: 58mm !important; margin: 0 auto !important; }
          .receipt-sheet { box-sizing: border-box !important; width: 58mm !important; padding: 2mm 5mm !important; }
          .receipt-sheet .flex.justify-between { gap: 2mm; }
          .receipt-sheet .flex.justify-between > span:first-child { min-width: 0; overflow-wrap: anywhere; }
          .receipt-sheet:not(.receipt-sheet-last) { break-after: page; }
          .receipt-sheet.skip-print, .no-print { display: none !important; }
        }
      `}</style>

      <div className="receipt-scroll bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto">
        {parts.length > 1 && (
          <p className="no-print text-center text-[11px] font-bold text-cyan-700 bg-cyan-50 border-b border-cyan-100 py-2">
            This sale has {parts.length} receipts — one for each business.
          </p>
        )}

        {parts.map((part, idx) => (
          <div key={part.key} className="border-b border-dashed last:border-b-0">
            <Sheet
              receipt={receipt}
              part={part}
              skip={printIdx !== null && printIdx !== idx}
              printLast={printIdx === null ? idx === parts.length - 1 : idx === printIdx}
              feedbackCode={feedbackCode}
              rewardText={rewardText}
              showPayment={idx === parts.length - 1}
            />
            {parts.length > 1 && (
              <div className="no-print px-6 pb-3 -mt-2">
                <button
                  type="button"
                  onClick={() => print(idx)}
                  className="w-full py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1"
                >
                  <Printer size={12} /> Print {part.subtitle} only
                </button>
              </div>
            )}
          </div>
        ))}

        {/* FEEDBACK */}
        <div className="no-print px-6 pb-2">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            {feedbackCode ? (
              <div className="text-center">
                <Gift size={22} className="mx-auto text-amber-600 mb-1" />
                <p className="text-xs font-bold text-amber-800">Salamat sa feedback!</p>
                <p className="text-lg font-mono font-bold tracking-widest text-amber-900">{feedbackCode}</p>
                <p className="text-[11px] text-amber-700">{rewardText}. Show this code on your next visit.</p>
              </div>
            ) : (
              <>
                <p className="text-xs font-bold text-amber-800 mb-1">
                  How was your visit? Get a reward code — {FEEDBACK_REWARD_TEXT}.
                </p>
                <div className="flex gap-1 mb-2">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} star`}>
                      <Star
                        size={22}
                        className={n <= rating ? 'text-amber-500' : 'text-slate-300'}
                        fill={n <= rating ? 'currentColor' : 'none'}
                      />
                    </button>
                  ))}
                </div>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                  placeholder="Comments (optional)"
                  className="w-full rounded-lg border border-amber-200 bg-white p-2 text-xs text-slate-700"
                />
                <button
                  type="button"
                  disabled={sending}
                  onClick={submitFeedback}
                  className="mt-2 w-full py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-bold disabled:opacity-50 flex items-center justify-center gap-1"
                >
                  {sending ? <Loader2 size={13} className="animate-spin" /> : <Gift size={13} />}
                  Submit feedback &amp; get code
                </button>
              </>
            )}
          </div>
        </div>

        <div className="no-print flex gap-2 p-6 pt-3">
          <button
            type="button"
            onClick={() => print(null)}
            className="flex-1 py-2 bg-slate-700 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-2"
          >
            <Printer size={14} /> Print {parts.length > 1 ? 'all' : ''}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2 bg-cyan-600 text-white rounded-lg text-xs font-bold"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}