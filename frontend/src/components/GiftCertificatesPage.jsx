import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Swal from 'sweetalert2';
import {
  Gift, Plus, Search, X, Loader2, Ban, ChevronDown, ChevronRight, RefreshCw,
} from 'lucide-react';
import { api } from '../utils/api';

// ---------------------------------------------------------------------------
// Gift certificates: issue, track by serial, see every redemption.
//   * Standalone page (sidebar tab)  -> <GiftCertificatesPage isDarkMode />
//   * Pop-up inside the POS          -> pass `onClose`
// `canVoid` hides the Void button for roles that may not void (the cashier);
// `canIssue` hides the Issue button for view-only roles (the accountant).
// ---------------------------------------------------------------------------

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_STYLE = {
  ISSUED: 'bg-emerald-100 text-emerald-700',
  REDEEMED: 'bg-slate-200 text-slate-600',
  VOID: 'bg-rose-100 text-rose-700',
};

// Read every page of a DRF list (works whether or not pagination is on).
async function loadAll(path) {
  const rows = [];
  let page = 1;
  for (let guard = 0; guard < 50; guard += 1) {
    const res = await api.get(path, { params: { page } });
    const data = res.data;
    if (Array.isArray(data)) return data;
    rows.push(...(data.results || []));
    if (!data.next) break;
    page += 1;
  }
  return rows;
}

const errorText = (error, fallback) => {
  const data = error?.response?.data;
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (data.detail) return String(data.detail);
  return Object.entries(data)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`)
    .join('\n') || fallback;
};

const emptyForm = {
  serial: '', amount: '', recipientId: '', recipientName: '', givenBy: '', expiresOn: '', notes: '',
};

export default function GiftCertificatesPage({ isDarkMode = false, onClose, canVoid = true, canIssue = true }) {
  const [rows, setRows] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [expanded, setExpanded] = useState({});
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const isModal = typeof onClose === 'function';
  const panel = isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800';
  const input = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700';
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await loadAll('/gift-certificates/'));
    } catch (error) {
      Swal.fire({ icon: 'error', title: 'Could not load gift certificates', text: errorText(error, 'Try again.') });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // customers are only needed for the "recipient" picker; ignore failures
    loadAll('/clients/').then(setCustomers).catch(() => setCustomers([]));
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((gc) => {
      if (statusFilter !== 'ALL' && gc.status !== statusFilter) return false;
      if (!q) return true;
      return [gc.serial, gc.recipient_display, gc.recipient_name, gc.given_by]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [rows, query, statusFilter]);

  const totals = useMemo(() => {
    const active = rows.filter((g) => g.status === 'ISSUED');
    return {
      issued: rows.length,
      active: active.length,
      outstanding: active.reduce((s, g) => s + Number(g.balance || 0), 0),
      used: rows.reduce((s, g) => s + (Number(g.amount || 0) - Number(g.balance || 0)), 0) ,
    };
  }, [rows]);

  const recipientMatches = useMemo(() => {
    const q = recipientQuery.trim().toLowerCase();
    if (!q || form.recipientId) return [];
    return customers
      .filter((c) => {
        const name = (c.full_name || `${c.first_name} ${c.last_name}`).toLowerCase();
        return name.includes(q) || String(c.phone_number || '').includes(q);
      })
      .slice(0, 6);
  }, [customers, recipientQuery, form.recipientId]);

  const setField = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const openForm = () => {
    setForm(emptyForm);
    setRecipientQuery('');
    setShowForm(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!(Number(form.amount) > 0)) {
      Swal.fire({ icon: 'warning', title: 'Enter the certificate amount' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        amount: Number(form.amount).toFixed(2),
        recipient: form.recipientId || null,
        recipient_name: form.recipientId ? '' : (form.recipientName || recipientQuery).trim(),
        given_by: form.givenBy.trim(),
        notes: form.notes.trim(),
        expires_at: form.expiresOn ? `${form.expiresOn}T23:59:59` : null,
      };
      // Blank serial = the system generates GC-XXXXXX; a typed one is for pre-printed certificates.
      if (form.serial.trim()) payload.serial = form.serial.trim().toUpperCase();

      const res = await api.post('/gift-certificates/', payload);
      setShowForm(false);
      await load();
      Swal.fire({
        icon: 'success',
        title: 'Gift certificate issued',
        html: `Serial: <b style="font-family:monospace;font-size:18px">${res.data.serial}</b><br/>Amount: ${peso(res.data.amount)}`,
      });
    } catch (error) {
      Swal.fire({ icon: 'error', title: 'Not saved', text: errorText(error, 'Could not issue the certificate.') });
    } finally {
      setSaving(false);
    }
  };

  const voidCertificate = async (gc) => {
    const ok = await Swal.fire({
      icon: 'warning',
      title: `Void ${gc.serial}?`,
      text: `The remaining ${peso(gc.balance)} can no longer be used. This cannot be undone.`,
      showCancelButton: true,
      confirmButtonColor: '#d33',
      confirmButtonText: 'Yes, void it',
    });
    if (!ok.isConfirmed) return;
    try {
      await api.post(`/gift-certificates/${gc.id}/void/`);
      await load();
    } catch (error) {
      Swal.fire({ icon: 'error', title: 'Could not void', text: errorText(error, 'Try again.') });
    }
  };

  const body = (
    <div className={`${isModal ? '' : 'space-y-4'}`}>
      {/* summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        {[
          ['Issued', totals.issued, 'text-cyan-600'],
          ['Still active', totals.active, 'text-emerald-600'],
          ['Outstanding balance', peso(totals.outstanding), 'text-amber-600'],
          ['Total used', peso(totals.used), 'text-slate-500'],
        ].map(([label, value, color]) => (
          <div key={label} className={`${panel} border rounded-xl p-3`}>
            <p className={`text-[10px] uppercase font-bold ${muted}`}>{label}</p>
            <p className={`text-lg font-bold ${color}`}>{value}</p>
          </div>
        ))}
      </div>

      {/* toolbar */}
      <div className="flex flex-col md:flex-row gap-2 mb-3">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search serial, recipient or giver…"
            className={`${input} w-full pl-8 pr-3 py-2 rounded-lg border text-xs outline-none focus:border-cyan-500`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className={`${input} rounded-lg border px-3 py-2 text-xs font-semibold`}
        >
          <option value="ALL">All statuses</option>
          <option value="ISSUED">Active</option>
          <option value="REDEEMED">Fully used</option>
          <option value="VOID">Void</option>
        </select>
        <button
          type="button"
          onClick={load}
          title="Refresh"
          className={`${input} rounded-lg border px-3 py-2 text-xs flex items-center justify-center`}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
        {canIssue && (
          <button
            type="button"
            onClick={openForm}
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-1"
          >
            <Plus size={14} /> Issue gift certificate
          </button>
        )}
      </div>

      {/* list */}
      <div className={`${panel} border rounded-xl overflow-hidden`}>
        {loading ? (
          <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-cyan-600" /></div>
        ) : visible.length === 0 ? (
          <div className={`py-12 text-center text-xs ${muted}`}>
            <Gift size={32} className="mx-auto mb-2 opacity-30" />
            No gift certificates found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className={`text-left uppercase text-[10px] ${muted} ${isDarkMode ? 'bg-slate-700/60' : 'bg-slate-50'}`}>
                  <th className="p-2 w-6" />
                  <th className="p-2">Serial</th>
                  <th className="p-2">Given to</th>
                  <th className="p-2">Given by</th>
                  <th className="p-2 text-right">Amount</th>
                  <th className="p-2 text-right">Balance</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Issued</th>
                  <th className="p-2">Expires</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {visible.map((gc) => {
                  const open = Boolean(expanded[gc.id]);
                  const uses = gc.uses || [];
                  return (
                    <FragmentRow key={gc.id}>
                      <tr className={`border-t ${isDarkMode ? 'border-slate-700' : 'border-slate-100'}`}>
                        <td className="p-2">
                          <button
                            type="button"
                            onClick={() => setExpanded((p) => ({ ...p, [gc.id]: !open }))}
                            className="text-slate-400 hover:text-slate-700"
                            title="Show usage history"
                          >
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        </td>
                        <td className="p-2 font-mono font-bold tracking-wide">{gc.serial}</td>
                        <td className="p-2">{gc.recipient_display || '—'}</td>
                        <td className="p-2">{gc.given_by || '—'}</td>
                        <td className="p-2 text-right">{peso(gc.amount)}</td>
                        <td className="p-2 text-right font-bold">{peso(gc.balance)}</td>
                        <td className="p-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_STYLE[gc.status] || ''}`}>
                            {gc.status_display || gc.status}
                          </span>
                        </td>
                        <td className="p-2 whitespace-nowrap">{gc.issued_at ? new Date(gc.issued_at).toLocaleDateString() : '—'}</td>
                        <td className="p-2 whitespace-nowrap">{gc.expires_at ? new Date(gc.expires_at).toLocaleDateString() : '—'}</td>
                        <td className="p-2 text-right">
                          {canVoid && gc.status === 'ISSUED' && (
                            <button
                              type="button"
                              onClick={() => voidCertificate(gc)}
                              className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-bold inline-flex items-center gap-1"
                            >
                              <Ban size={11} /> Void
                            </button>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr className={isDarkMode ? 'bg-slate-900/40' : 'bg-slate-50'}>
                          <td />
                          <td colSpan={9} className="p-3">
                            {gc.notes && <p className={`mb-2 ${muted}`}>Notes: {gc.notes}</p>}
                            {gc.issued_by_name && <p className={`mb-2 ${muted}`}>Issued by: {gc.issued_by_name}</p>}
                            {uses.length === 0 ? (
                              <p className={muted}>Not used yet.</p>
                            ) : (
                              <table className="w-full max-w-lg">
                                <thead>
                                  <tr className={`text-left text-[10px] uppercase ${muted}`}>
                                    <th className="py-1">Used on</th><th>Receipt #</th><th>Cashier</th><th className="text-right">Amount</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {uses.map((u) => (
                                    <tr key={u.id}>
                                      <td className="py-0.5">{new Date(u.used_at).toLocaleString()}</td>
                                      <td>{u.transaction_number || '—'}</td>
                                      <td>{u.used_by_name || '—'}</td>
                                      <td className="text-right font-semibold">{peso(u.amount)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </FragmentRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* issue form */}
      {showForm && createPortal(
        <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={submit} className={`${panel} border rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto shadow-2xl`}>
            <div className="flex items-center justify-between p-4 border-b border-inherit">
              <h3 className="text-sm font-bold flex items-center gap-2"><Gift size={16} className="text-amber-500" /> Issue gift certificate</h3>
              <button type="button" onClick={() => setShowForm(false)}><X size={16} className="text-slate-400" /></button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${muted}`}>Serial (leave blank to auto-generate)</label>
                <input
                  value={form.serial}
                  onChange={(e) => setField('serial', e.target.value.toUpperCase())}
                  placeholder="Type the pre-printed serial, or leave blank"
                  className={`${input} w-full rounded-lg border p-2 text-xs font-mono`}
                />
              </div>
              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${muted}`}>Amount (₱) *</label>
                <input
                  type="number" min="1" step="0.01" required
                  value={form.amount}
                  onChange={(e) => setField('amount', e.target.value)}
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                />
              </div>
              <div className="relative">
                <label className={`block text-[10px] font-bold uppercase mb-1 ${muted}`}>Given to (customer or name)</label>
                <input
                  value={recipientQuery}
                  onChange={(e) => { setRecipientQuery(e.target.value); setField('recipientId', ''); }}
                  placeholder="Search a customer, or just type a name"
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                />
                {form.recipientId && <p className="text-[10px] text-emerald-600 mt-1">Linked to a customer profile.</p>}
                {recipientMatches.length > 0 && (
                  <div className={`absolute left-0 right-0 top-full mt-1 z-10 rounded-lg border shadow-xl max-h-40 overflow-y-auto ${panel}`}>
                    {recipientMatches.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setField('recipientId', String(c.id));
                          setRecipientQuery(c.full_name || `${c.first_name} ${c.last_name}`);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs flex justify-between ${isDarkMode ? 'hover:bg-slate-700' : 'hover:bg-cyan-50'}`}
                      >
                        <span className="font-semibold">{c.full_name || `${c.first_name} ${c.last_name}`}</span>
                        <span className="text-[10px] text-slate-400">{c.phone_number || ''}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${muted}`}>Given by (who bought / gave it)</label>
                <input
                  value={form.givenBy}
                  onChange={(e) => setField('givenBy', e.target.value)}
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                />
              </div>
              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${muted}`}>Valid until (optional)</label>
                <input
                  type="date"
                  value={form.expiresOn}
                  onChange={(e) => setField('expiresOn', e.target.value)}
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                />
              </div>
              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${muted}`}>Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setField('notes', e.target.value)}
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                />
              </div>
            </div>
            <div className="flex gap-2 p-4 pt-0">
              <button type="button" onClick={() => setShowForm(false)} className={`flex-1 py-2 rounded-xl border text-xs font-bold ${input}`}>Cancel</button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Gift size={14} />} Issue
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}
    </div>
  );

  if (!isModal) return body;

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className={`${isDarkMode ? 'bg-slate-900' : 'bg-slate-50'} rounded-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto shadow-2xl`}>
        <div className={`sticky top-0 z-10 flex items-center justify-between p-4 border-b ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
          <h2 className={`text-base font-bold flex items-center gap-2 ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>
            <Gift size={18} className="text-amber-500" /> Gift Certificates
          </h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200/60"><X size={18} className="text-slate-500" /></button>
        </div>
        <div className="p-4">{body}</div>
      </div>
    </div>,
    document.body,
  );
}

// A table body needs several <tr> per record; React.Fragment keeps the keys valid.
function FragmentRow({ children }) {
  return <>{children}</>;
}