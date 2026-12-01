import { useCallback, useEffect, useRef, useState } from 'react';
import Swal from 'sweetalert2';
import { QrCode, Upload, Trash2, Plus, Loader2, Save, ImageOff } from 'lucide-react';
import { api } from '../utils/api';

const records = (res) => (Array.isArray(res.data) ? res.data : res.data.results || []);
const KIND_LABEL = { CASH: 'Cash', QR: 'QR / e-wallet', CARD: 'Card' };

/**
 * Owner screen: manage what the cashiers can accept and which QR they show.
 * Mount it inside AdministrationPage (e.g. a "Payment Methods" tab):
 *
 *     <PaymentMethodsSettings isDarkMode={isDarkMode} canEdit={canManagePayments} />
 *
 * Works on the ACTIVE business (the X-Business header already set by the app),
 * so each business keeps its own GCash / Maya QR.
 */
export default function PaymentMethodsSettings({ isDarkMode = false, canEdit = true }) {
  const [methods, setMethods] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800';
  const input = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/payment-methods/', { params: { all: 1 } });
      setMethods(records(res));
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'Could not load payment methods', text: e.response?.data?.detail || 'Try again.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const patch = async (m, data, okText) => {
    setBusyId(m.id);
    try {
      const isForm = data instanceof FormData;
      const res = await api.patch(`/payment-methods/${m.id}/`, data,
        isForm ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined);
      setMethods((prev) => prev.map((x) => (x.id === m.id ? res.data : x)));
      if (okText) Swal.fire({ icon: 'success', title: okText, timer: 1200, showConfirmButton: false });
    } catch (e) {
      const d = e.response?.data;
      Swal.fire({
        icon: 'error', title: 'Not saved',
        text: d?.detail || (d && Object.values(d).flat().join(' ')) || 'Try again.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const uploadQr = (m, file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      Swal.fire({ icon: 'warning', title: 'Please choose an image (PNG or JPG).' });
      return;
    }
    const fd = new FormData();
    fd.append('qr_image', file);
    patch(m, fd, 'QR updated — cashiers will see it now');
  };

  const removeQr = async (m) => {
    const ok = await Swal.fire({
      title: `Remove ${m.name} QR?`, text: 'Cashiers will not see a QR until you upload a new one.',
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Remove',
    });
    if (ok.isConfirmed) patch(m, { clear_qr: true }, 'QR removed');
  };

  const addMethod = async () => {
    const { value } = await Swal.fire({
      title: 'New QR payment',
      html: '<input id="pm-name" class="swal2-input" placeholder="Name (e.g. GoTyme, BPI QR)">',
      showCancelButton: true,
      confirmButtonText: 'Add',
      preConfirm: () => {
        const name = document.getElementById('pm-name').value.trim();
        if (!name) Swal.showValidationMessage('Name is required');
        return name;
      },
    });
    if (!value) return;
    try {
      const res = await api.post('/payment-methods/', {
        name: value, code: value.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 20), kind: 'QR', sort_order: 40,
      });
      setMethods((prev) => [...prev, res.data].sort((a, b) => a.sort_order - b.sort_order));
    } catch (e) {
      const d = e.response?.data;
      Swal.fire({ icon: 'error', title: 'Could not add', text: d?.detail || (d && Object.values(d).flat().join(' ')) || 'Try again.' });
    }
  };

  if (loading) return <div className="py-10 text-center"><Loader2 className="animate-spin inline text-cyan-600" /></div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-2"><QrCode size={16} /> Payment methods &amp; QR codes</h3>
          <p className="text-[11px] text-slate-500">
            Upload the current GCash / Maya / bank QR. Cashiers show this code when a customer pays by QR.
            If your QR changes, just upload the new image — it replaces the old one.
          </p>
        </div>
        {canEdit && (
          <button type="button" onClick={addMethod}
            className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1">
            <Plus size={14} /> Add QR method
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {methods.map((m) => (
          <MethodCard
            key={m.id} m={m} panel={panel} input={input} canEdit={canEdit}
            busy={busyId === m.id}
            onToggle={() => patch(m, { is_active: !m.is_active })}
            onUpload={(file) => uploadQr(m, file)}
            onRemove={() => removeQr(m)}
            onSaveDetails={(d) => patch(m, d, 'Saved')}
          />
        ))}
      </div>
    </div>
  );
}

function MethodCard({ m, panel, input, canEdit, busy, onToggle, onUpload, onRemove, onSaveDetails }) {
  const fileRef = useRef(null);
  const [acct, setAcct] = useState({
    account_name: m.account_name || '', account_number: m.account_number || '', instructions: m.instructions || '',
  });
  const dirty = ['account_name', 'account_number', 'instructions'].some((k) => acct[k] !== (m[k] || ''));
  const isQr = m.kind === 'QR';

  return (
    <div className={`${panel} border rounded-xl p-3 ${m.is_active ? '' : 'opacity-60'}`}>
      <div className="flex items-center justify-between mb-2">
        <div>
          <p className="text-sm font-bold">{m.name}</p>
          <p className="text-[10px] text-slate-500">{KIND_LABEL[m.kind] || m.kind} · code {m.code}</p>
        </div>
        {canEdit && m.code !== 'CASH' && (
          <label className="flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
            <input type="checkbox" checked={m.is_active} onChange={onToggle} disabled={busy} />
            {m.is_active ? 'Accepted' : 'Off'}
          </label>
        )}
      </div>

      {isQr && (
        <div className="flex gap-3">
          <div className="w-28 h-28 shrink-0 rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
            {m.qr_image ? (
              <img src={m.qr_image} alt={`${m.name} QR`} className="w-full h-full object-contain" />
            ) : (
              <div className="text-center text-slate-400 text-[10px]"><ImageOff size={22} className="mx-auto mb-1" />No QR</div>
            )}
          </div>
          <div className="flex-1 space-y-1.5 min-w-0">
            {canEdit && (
              <div className="flex gap-1.5">
                <input ref={fileRef} type="file" accept="image/*" className="hidden"
                  onChange={(e) => { onUpload(e.target.files?.[0]); e.target.value = ''; }} />
                <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50">
                  {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                  {m.qr_image ? 'Replace QR' : 'Upload QR'}
                </button>
                {m.qr_image && (
                  <button type="button" disabled={busy} onClick={onRemove}
                    className="px-2 py-1.5 rounded-lg border border-red-300 text-red-600 text-[11px] font-bold flex items-center gap-1">
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            )}
            <input value={acct.account_name} disabled={!canEdit} placeholder="Account name (optional)"
              onChange={(e) => setAcct({ ...acct, account_name: e.target.value })}
              className={`${input} w-full rounded border px-2 py-1 text-[11px]`} />
            <input value={acct.account_number} disabled={!canEdit} placeholder="Number (optional)"
              onChange={(e) => setAcct({ ...acct, account_number: e.target.value })}
              className={`${input} w-full rounded border px-2 py-1 text-[11px]`} />
            {dirty && canEdit && (
              <button type="button" disabled={busy} onClick={() => onSaveDetails(acct)}
                className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1">
                <Save size={11} /> Save details
              </button>
            )}
          </div>
        </div>
      )}

      {m.kind === 'CARD' && (
        <p className="text-[11px] text-slate-500">
          Cashiers charge the card on the bank terminal; the POS only records the card type, last 4 digits and approval code.
        </p>
      )}
      {m.kind === 'CASH' && <p className="text-[11px] text-slate-500">Cash — counted in the drawer when a shift closes.</p>}
    </div>
  );
}