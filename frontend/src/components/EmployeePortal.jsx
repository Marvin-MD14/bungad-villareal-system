import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, LogIn, LogOut, UserCheck, ArrowLeft, Loader2, Building2 } from 'lucide-react';

// -----------------------------------------------------------------------------
// Employee Portal — /employee-portal
// A cashier / staff member's own records: profile, today's time-in/out and
// their attendance history. Reached from its own login (/employee-portal/login)
// or by typing the URL while signed in. It has no POS and no admin sidebar.
//
// Backend (already exists in api/views.py AttendanceViewSet):
//   GET  attendance/my_records/   last 30 records for the signed-in user
//   POST attendance/check_in/     time in for today
//   POST attendance/check_out/   time out for today
// -----------------------------------------------------------------------------

const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—';

const fmtDate = (d) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const STATUS_STYLE = {
  PRESENT: 'bg-emerald-100 text-emerald-700',
  LATE: 'bg-amber-100 text-amber-700',
  ABSENT: 'bg-rose-100 text-rose-700',
  HALF_DAY: 'bg-sky-100 text-sky-700',
};

export default function EmployeePortal({
  api,
  isDarkMode = false,
  currentUser = {},
  activeBusinessName = '',
  backLabel = 'Back',
  onBack,
  onLogout,
}) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
  const todayRecord = records.find((r) => r.date === today) || null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/attendance/my_records/');
      const data = Array.isArray(res.data) ? res.data : res.data?.results ?? [];
      setRecords(data);
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.detail || 'Could not load your attendance records.' });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const act = async (endpoint, okText) => {
    setBusy(true);
    setMessage({ type: '', text: '' });
    try {
      await api.post(`/attendance/${endpoint}/`);
      setMessage({ type: 'success', text: okText });
      await load();
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.detail || 'Request failed.' });
    } finally {
      setBusy(false);
    }
  };

  const summary = useMemo(() => {
    const month = today.slice(0, 7);
    const mine = records.filter((r) => (r.date || '').startsWith(month));
    return {
      present: mine.filter((r) => r.status === 'PRESENT' || r.status === 'LATE' || r.status === 'HALF_DAY').length,
      late: mine.filter((r) => r.status === 'LATE').length,
      hours: mine.reduce((sum, r) => sum + Number(r.hours_worked || 0), 0),
    };
  }, [records, today]);

  const name = [currentUser.first_name, currentUser.last_name].filter(Boolean).join(' ') || currentUser.username || 'Employee';
  const roleLabel = currentUser.role || currentUser.role_code || '';

  const page = isDarkMode ? 'bg-slate-950 text-slate-200' : 'bg-gradient-to-br from-purple-50 to-purple-100 text-slate-700';
  const card = isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-purple-200';
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className={`min-h-screen w-full ${page} font-sans`}>
      <header className={`${isDarkMode ? 'bg-slate-900 border-purple-800/30' : 'bg-white border-purple-200'} border-b px-6 py-3 flex items-center justify-between`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-700 to-purple-900 flex items-center justify-center text-white">
            <UserCheck size={20} />
          </div>
          <div>
            <h1 className={`text-base font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>Employee Portal</h1>
            <p className={`text-[11px] ${muted}`}>{name} · {roleLabel}{activeBusinessName ? ` · ${activeBusinessName}` : ''}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onBack && (
            <button onClick={onBack} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-purple-100 text-purple-800 hover:bg-purple-200">
              <ArrowLeft size={14} /> {backLabel}
            </button>
          )}
          <button onClick={onLogout} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-rose-100 text-rose-700 hover:bg-rose-200">
            <LogOut size={14} /> Logout
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-6 space-y-6">
        {message.text && (
          <div className={`rounded-xl border px-4 py-3 text-sm ${message.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
            {message.text}
          </div>
        )}

        {/* Today */}
        <section className={`${card} border rounded-2xl p-5 shadow-sm`}>
          <div className="flex items-center gap-2 mb-4">
            <Clock size={16} className="text-purple-600" />
            <h2 className="text-xs font-bold uppercase tracking-wider">Today — {fmtDate(today)}</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 items-center">
            <div><p className={`text-[10px] uppercase ${muted}`}>Time In</p><p className="text-xl font-bold">{fmtTime(todayRecord?.time_in)}</p></div>
            <div><p className={`text-[10px] uppercase ${muted}`}>Time Out</p><p className="text-xl font-bold">{fmtTime(todayRecord?.time_out)}</p></div>
            <button
              disabled={busy || Boolean(todayRecord?.time_in)}
              onClick={() => act('check_in', 'You are timed in. Have a great shift!')}
              className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-500 to-emerald-700 disabled:opacity-40"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <LogIn size={14} />} Time In
            </button>
            <button
              disabled={busy || !todayRecord?.time_in || Boolean(todayRecord?.time_out)}
              onClick={() => act('check_out', 'You are timed out. See you next shift!')}
              className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-purple-600 to-purple-800 disabled:opacity-40"
            >
              <LogOut size={14} /> Time Out
            </button>
          </div>
        </section>

        {/* Month summary */}
        <section className="grid grid-cols-3 gap-4">
          {[
            { label: 'Days Present (this month)', value: summary.present },
            { label: 'Late', value: summary.late },
            { label: 'Hours Worked', value: summary.hours.toFixed(1) },
          ].map((k) => (
            <div key={k.label} className={`${card} border rounded-2xl p-4 shadow-sm`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>{k.label}</p>
              <p className="text-2xl font-bold mt-1">{k.value}</p>
            </div>
          ))}
        </section>

        {/* History */}
        <section className={`${card} border rounded-2xl p-5 shadow-sm`}>
          <div className="flex items-center gap-2 mb-4">
            <Calendar size={16} className="text-purple-600" />
            <h2 className="text-xs font-bold uppercase tracking-wider">My Attendance Records (last 30)</h2>
          </div>
          {loading ? (
            <p className={`text-sm ${muted}`}>Loading…</p>
          ) : records.length === 0 ? (
            <p className={`text-sm italic ${muted}`}>No attendance records yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className={`text-left text-[10px] uppercase ${muted}`}>
                    <th className="py-2">Date</th><th>Branch</th><th>Time In</th><th>Time Out</th><th>Hours</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.id} className={`border-t ${isDarkMode ? 'border-slate-700' : 'border-purple-100'}`}>
                      <td className="py-2 font-medium">{fmtDate(r.date)}</td>
                      <td className={muted}><span className="inline-flex items-center gap-1"><Building2 size={11} />{r.branch_name || '—'}</span></td>
                      <td>{fmtTime(r.time_in)}</td>
                      <td>{fmtTime(r.time_out)}</td>
                      <td>{Number(r.hours_worked || 0).toFixed(2)}</td>
                      <td><span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${STATUS_STYLE[r.status] || 'bg-slate-100 text-slate-600'}`}>{r.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}