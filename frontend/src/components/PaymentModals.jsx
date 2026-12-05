import { useEffect, useState } from 'react';
import { X, QrCode, CreditCard, CheckCircle2, ImageOff } from 'lucide-react';

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const shell = (isDarkMode) => ({
  panel: isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800',
  input: isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700',
});

/**
 * QR / e-wallet payment (GCash, Maya, GoTyme, bank QR, ...).
 *
 * The QR picture is whatever the OWNER uploaded for that method in
 * Administration -> Payment Methods; this modal only displays it, so when the
 * owner replaces the QR the till shows the new one on the next load.
 */
export function QrPaymentModal({ isOpen, method, amount, onClose, onConfirm, isDarkMode, canManage = false, onManageQr }) {
  const [reference, setReference] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setReference('');
      setImgFailed(false);
    }
  }, [isOpen, method?.id]);

  if (!isOpen || !method) return null;
  const { panel, input } = shell(isDarkMode);
  const hasQr = Boolean(method.qr_image) && !imgFailed;

  const submit = (e) => {
    e.preventDefault();
    if (reference.trim().length < 4) return;
    onConfirm({ reference: reference.trim() });
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
      <form onSubmit={submit} className={`${panel} border rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden`}>
        <div className="p-4 flex items-center justify-between border-b border-slate-200/20">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center">
              <QrCode size={18} className="text-white" />
            </div>
            <div>
              <h3 className="text-sm font-bold">{method.name} QR</h3>
              <p className="text-[10px] text-slate-500">Customer scans this code</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-500/20">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="text-center">
            <p className="text-[10px] uppercase font-bold text-slate-500">Amount to pay</p>
            <p className="text-3xl font-extrabold text-cyan-500">{peso(amount)}</p>
            {!(Number(amount) > 0) && <p className="text-[10px] text-amber-500 mt-1">Add items to the cart to enable payment.</p>}
          </div>

          <div className="mx-auto w-60 h-60 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden">
            {hasQr ? (
              <img
                src={method.qr_image}
                alt={`${method.name} QR code`}
                onError={() => setImgFailed(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="text-center px-4 text-slate-400">
                <ImageOff size={36} className="mx-auto mb-2" />
                <p className="text-[11px] font-semibold">No QR code uploaded yet.</p>
                {canManage ? (
                  <button type="button" onClick={onManageQr} className="mt-2 px-3 py-1.5 rounded-lg bg-cyan-600 text-white text-[11px] font-bold">
                    Upload QR now
                  </button>
                ) : (
                  <p className="text-[10px]">Ask the owner to upload it under Payment QR.</p>
                )}
              </div>
            )}
          </div>

          {(method.account_name || method.account_number) && (
            <div className="text-center text-[11px] text-slate-500">
              {method.account_name && <p className="font-semibold">{method.account_name}</p>}
              {method.account_number && <p>{method.account_number}</p>}
            </div>
          )}
          {method.instructions && (
            <p className="text-[10px] text-center text-slate-500 italic">{method.instructions}</p>
          )}

          <div>
            <label className="block text-[10px] font-bold uppercase mb-1 text-slate-500">
              Reference no. (from the customer&apos;s receipt / success screen) *
            </label>
            <input
              autoFocus
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. 1234 567 890123"
              maxLength={100}
              className={`${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
            />
            <p className="text-[10px] text-slate-500 mt-1">
              Check that the payment has arrived on the store phone before confirming.
            </p>
          </div>
        </div>

        <div className="p-4 pt-0 flex gap-2">
          <button type="button" onClick={onClose}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold border ${input}`}>
            Cancel
          </button>
          <button type="submit" disabled={!hasQr || reference.trim().length < 4 || !(Number(amount) > 0)}
            className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-500 to-green-600 disabled:opacity-40 flex items-center justify-center gap-1.5">
            <CheckCircle2 size={14} /> Payment received
          </button>
        </div>
      </form>
    </div>
  );
}

const BRANDS = ['Visa', 'Mastercard', 'JCB', 'Amex', 'Debit', 'Other'];

/**
 * Card payment. The bank's card terminal does the actual charge; the POS only
 * records the proof (brand, last 4, approval code) so the day can be reconciled
 * with the terminal's settlement slip. The full card number is never typed or stored.
 */
export function CardPaymentModal({ isOpen, method, amount, onClose, onConfirm, isDarkMode }) {
  const [brand, setBrand] = useState('Visa');
  const [last4, setLast4] = useState('');
  const [approval, setApproval] = useState('');

  useEffect(() => {
    if (isOpen) {
      setBrand('Visa');
      setLast4('');
      setApproval('');
    }
  }, [isOpen]);

  if (!isOpen) return null;
  const { panel, input } = shell(isDarkMode);
  const valid = /^\d{4}$/.test(last4) && approval.trim().length >= 4;

  const submit = (e) => {
    e.preventDefault();
    if (!valid) return;
    onConfirm({ reference: `${brand} ****${last4} AUTH ${approval.trim()}`.slice(0, 100) });
  };

  const label = 'block text-[10px] font-bold uppercase mb-1 text-slate-500';
  const field = `${input} w-full rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
      <form onSubmit={submit} className={`${panel} border rounded-2xl max-w-sm w-full shadow-2xl`}>
        <div className="p-4 flex items-center justify-between border-b border-slate-200/20">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center">
              <CreditCard size={18} className="text-white" />
            </div>
            <div>
              <h3 className="text-sm font-bold">{method?.name || 'Card'} payment</h3>
              <p className="text-[10px] text-slate-500">Swipe or tap on the card terminal first</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-500/20">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="text-center">
            <p className="text-[10px] uppercase font-bold text-slate-500">Amount to charge on the terminal</p>
            <p className="text-3xl font-extrabold text-violet-500">{peso(amount)}</p>
          </div>

          <div>
            <label className={label}>Card type</label>
            <div className="grid grid-cols-3 gap-1">
              {BRANDS.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBrand(b)}
                  className={`py-1.5 rounded text-[10px] font-bold ${
                    brand === b ? 'bg-violet-600 text-white' : isDarkMode ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={label}>Last 4 digits *</label>
              <input
                inputMode="numeric"
                maxLength={4}
                value={last4}
                onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="1234"
                className={field}
              />
            </div>
            <div>
              <label className={label}>Approval code *</label>
              <input
                value={approval}
                onChange={(e) => setApproval(e.target.value.toUpperCase())}
                placeholder="From terminal slip"
                maxLength={30}
                className={field}
              />
            </div>
          </div>
          <p className="text-[10px] text-slate-500">
            Never type the full card number. Only the last 4 digits and the approval code are saved.
          </p>
        </div>

        <div className="p-4 pt-0 flex gap-2">
          <button type="button" onClick={onClose} className={`flex-1 py-2.5 rounded-xl text-xs font-bold border ${input}`}>
            Cancel
          </button>
          <button type="submit" disabled={!valid || !(Number(amount) > 0)}
            className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-500 to-green-600 disabled:opacity-40 flex items-center justify-center gap-1.5">
            <CheckCircle2 size={14} /> Approved
          </button>
        </div>
      </form>
    </div>
  );
}