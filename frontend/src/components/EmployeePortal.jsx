import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar, Clock, LogIn, LogOut, ArrowLeft, Loader2, Building2,
  CheckCircle, AlertTriangle, Timer, TrendingUp, X, Award,
  ChevronLeft, ChevronRight, CalendarDays, Sparkles,
} from 'lucide-react';

// -----------------------------------------------------------------------------
// Employee Portal — /employee-portal
//
// Backend:
//   GET  attendance/my_records/?month=YYYY-MM   records for that month
//        (if the backend ignores ?month it still works: we filter client-side,
//         but you'll only see whatever the endpoint returns, e.g. last 30)
//   POST attendance/check_in/
//   POST attendance/check_out/
// -----------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHIFT_HOURS = 8; // target used for the progress ring

const pad = (n) => String(n).padStart(2, '0');
const monthKey = (y, m) => `${y}-${pad(m)}`;
const daysIn = (y, m) => new Date(y, m, 0).getDate(); // m is 1-12

const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—';

const fmtDate = (d) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const fmtLongDate = (d) =>
  d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

const fmtElapsed = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
};

const greeting = (date) => {
  const h = date.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
};

const initialsOf = (name) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'E';

const STATUS_STYLE = {
  PRESENT: 'bg-emerald-100 text-emerald-700 ring-emerald-200',
  LATE: 'bg-amber-100 text-amber-700 ring-amber-200',
  ABSENT: 'bg-rose-100 text-rose-700 ring-rose-200',
  HALF_DAY: 'bg-sky-100 text-sky-700 ring-sky-200',
};

const STATUS_FILTERS = [
  { key: 'ALL', label: 'All' },
  { key: 'PRESENT', label: 'Present' },
  { key: 'LATE', label: 'Late' },
  { key: 'ABSENT', label: 'Absent' },
  { key: 'HALF_DAY', label: 'Half day' },
];

const PERIODS = [
  { key: 'ALL', label: 'Whole month' },
  { key: 'H1', label: 'Days 1–15' },
  { key: 'H2', label: 'Days 16–end' },
];

const DOT_GRID = {
  backgroundImage: 'radial-gradient(rgba(255,255,255,0.10) 1px, transparent 1px)',
  backgroundSize: '26px 26px',
};

const dayOf = (dateStr) => Number(String(dateStr).slice(8, 10));

export default function EmployeePortal({
  api,
  isDarkMode = false,
  currentUser = {},
  activeBusinessName = '',
  backLabel = 'Back',
  onBack,
  onLogout,
}) {
  const [now, setNow] = useState(() => new Date());
  const [cache, setCache] = useState({}); // { 'YYYY-MM': [records] }
  const [loadingKey, setLoadingKey] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [message, setMessage] = useState({ type: '', text: '' });

  // live clock
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const today = now.toLocaleDateString('en-CA'); // YYYY-MM-DD (local)
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const currentKey = monthKey(curYear, curMonth);

  // month / filters
  const [viewYear, setViewYear] = useState(curYear);
  const [viewMonth, setViewMonth] = useState(curMonth);
  const [period, setPeriod] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const selKey = monthKey(viewYear, viewMonth);

  const loadMonth = useCallback(async (key) => {
    setLoadingKey(key);
    try {
      const res = await api.get('/attendance/my_records/', { params: { month: key } });
      const data = Array.isArray(res.data) ? res.data : res.data?.results ?? [];
      setCache((c) => ({ ...c, [key]: data }));
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.detail || 'Could not load your attendance records.' });
    } finally {
      setLoadingKey((k) => (k === key ? '' : k));
    }
  }, [api]);

  // always have the current month (drives today's card)
  useEffect(() => { loadMonth(currentKey); }, [loadMonth, currentKey]);
  // and whichever month is being viewed
  useEffect(() => { if (selKey !== currentKey) loadMonth(selKey); }, [loadMonth, selKey, currentKey]);

  const act = async (endpoint, okText) => {
    setBusyAction(endpoint);
    setMessage({ type: '', text: '' });
    try {
      await api.post(`/attendance/${endpoint}/`);
      setMessage({ type: 'success', text: okText });
      await loadMonth(currentKey);
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.detail || 'Request failed.' });
    } finally {
      setBusyAction('');
    }
  };

  // ---- today ----
  const todayRecord = (cache[currentKey] || []).find((r) => r.date === today) || null;
  const timedIn = Boolean(todayRecord?.time_in);
  const timedOut = Boolean(todayRecord?.time_out);
  const phase = !timedIn ? 'idle' : timedOut ? 'done' : 'on';
  const elapsedMs = timedIn && !timedOut ? now - new Date(todayRecord.time_in) : 0;
  const elapsed = timedIn && !timedOut ? fmtElapsed(elapsedMs) : null;
  const doneHours = Number(todayRecord?.hours_worked || 0);
  const ringPct =
    phase === 'on' ? Math.min(1, elapsedMs / 3600000 / SHIFT_HOURS)
      : phase === 'done' ? Math.min(1, doneHours / SHIFT_HOURS)
        : 0;
  const RING_R = 92;
  const RING_C = 2 * Math.PI * RING_R;

  // ---- selected month data ----
  const monthRecords = useMemo(
    () => (cache[selKey] || []).filter((r) => (r.date || '').startsWith(selKey)),
    [cache, selKey],
  );

  const inPeriod = useCallback((dateStr) => {
    const d = dayOf(dateStr);
    if (period === 'H1') return d <= 15;
    if (period === 'H2') return d >= 16;
    return true;
  }, [period]);

  const periodRecords = useMemo(
    () => monthRecords.filter((r) => inPeriod(r.date)),
    [monthRecords, inPeriod],
  );

  const summary = useMemo(() => {
    const present = periodRecords.filter((r) => ['PRESENT', 'LATE', 'HALF_DAY'].includes(r.status)).length;
    const late = periodRecords.filter((r) => r.status === 'LATE').length;
    const absent = periodRecords.filter((r) => r.status === 'ABSENT').length;
    const hours = periodRecords.reduce((sum, r) => sum + Number(r.hours_worked || 0), 0);
    return { present, late, absent, hours, onTime: present ? Math.round(((present - late) / present) * 100) : 0 };
  }, [periodRecords]);

  const statusCounts = useMemo(() => {
    const c = { ALL: periodRecords.length };
    periodRecords.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1; });
    return c;
  }, [periodRecords]);

  const tableRows = useMemo(
    () => periodRecords
      .filter((r) => statusFilter === 'ALL' || r.status === statusFilter)
      .sort((a, b) => (a.date < b.date ? 1 : -1)),
    [periodRecords, statusFilter],
  );

  // ---- calendar (1 … last day of the selected month) ----
  const calendar = useMemo(() => {
    const total = daysIn(viewYear, viewMonth);
    const lead = new Date(viewYear, viewMonth - 1, 1).getDay();
    const byDate = {};
    monthRecords.forEach((r) => { byDate[r.date] = r; });
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push(null);
    for (let d = 1; d <= total; d += 1) {
      const key = `${selKey}-${pad(d)}`;
      cells.push({
        key, day: d, record: byDate[key] || null,
        isToday: key === today, isFuture: key > today,
        outside: !inPeriod(key),
        weekend: [0, 6].includes(new Date(viewYear, viewMonth - 1, d).getDay()),
      });
    }
    return { cells, total };
  }, [monthRecords, viewYear, viewMonth, selKey, today, inPeriod]);

  const goMonth = (m) => { setViewMonth(m); setStatusFilter('ALL'); setPeriod('ALL'); };
  const shiftYear = (delta) => {
    const y = viewYear + delta;
    if (y > curYear) return;
    setViewYear(y);
    if (y === curYear && viewMonth > curMonth) setViewMonth(curMonth);
    setStatusFilter('ALL');
    setPeriod('ALL');
  };

  const name = [currentUser.first_name, currentUser.last_name].filter(Boolean).join(' ') || currentUser.username || 'Employee';
  const roleLabel = currentUser.role || currentUser.role_code || '';
  const branchName = todayRecord?.branch_name || currentUser.branch?.name || '';
  const isLoadingSel = loadingKey === selKey;

  // theme tokens
  const page = isDarkMode ? 'bg-slate-950 text-slate-200' : 'bg-gradient-to-b from-[#f5f0ff] via-purple-50/60 to-white text-slate-700';
  const card = isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-purple-100';
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const strong = isDarkMode ? 'text-white' : 'text-slate-900';
  const tile = isDarkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-gradient-to-b from-purple-50/80 to-white border-purple-100';
  const chipOff = isDarkMode
    ? 'border-slate-700 bg-slate-800 text-slate-300 hover:border-purple-400'
    : 'border-purple-100 bg-white text-slate-600 hover:border-purple-300 hover:bg-purple-50';
  const chipOn = 'border-transparent bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-md shadow-purple-600/30';

  const phaseUi = {
    idle: { label: 'Not timed in yet', pill: 'bg-amber-100 text-amber-800 ring-amber-200', dot: 'bg-amber-500' },
    on: { label: 'On duty', pill: 'bg-emerald-100 text-emerald-800 ring-emerald-200', dot: 'bg-emerald-500' },
    done: { label: 'Shift complete', pill: 'bg-purple-100 text-purple-800 ring-purple-200', dot: 'bg-purple-500' },
  }[phase];

  const statCards = [
    { label: 'Days present', value: summary.present, icon: <CheckCircle size={20} />, tone: 'from-emerald-400 to-emerald-600', glow: 'shadow-emerald-500/30' },
    { label: 'Late', value: summary.late, icon: <AlertTriangle size={20} />, tone: 'from-amber-300 to-amber-500', glow: 'shadow-amber-500/30' },
    { label: 'Hours worked', value: summary.hours.toFixed(1), icon: <Timer size={20} />, tone: 'from-purple-500 to-indigo-600', glow: 'shadow-purple-500/30' },
    { label: 'On-time rate', value: `${summary.onTime}%`, icon: <TrendingUp size={20} />, tone: 'from-sky-400 to-blue-600', glow: 'shadow-sky-500/30' },
  ];

  const calTone = (c) => {
    if (c.record) {
      if (c.record.status === 'LATE') return 'border-amber-300 bg-gradient-to-b from-amber-50 to-amber-100/70 text-amber-800';
      if (c.record.status === 'ABSENT') return 'border-rose-300 bg-gradient-to-b from-rose-50 to-rose-100/70 text-rose-800';
      if (c.record.status === 'HALF_DAY') return 'border-sky-300 bg-gradient-to-b from-sky-50 to-sky-100/70 text-sky-800';
      return 'border-emerald-300 bg-gradient-to-b from-emerald-50 to-emerald-100/70 text-emerald-800';
    }
    if (isDarkMode) return `border-slate-700 ${c.isFuture ? 'bg-slate-900 text-slate-600' : 'bg-slate-800/60 text-slate-400'}`;
    return `border-slate-200 ${c.isFuture ? 'bg-white text-slate-300' : 'bg-slate-50 text-slate-500'}`;
  };

  return (
    <div className={`min-h-screen w-full ${page} font-sans`}>
      {/* ============ HERO ============ */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#1b0838] via-purple-900 to-indigo-950 pb-32">
        <div className="pointer-events-none absolute inset-0 opacity-60" style={DOT_GRID} />
        <div className="pointer-events-none absolute -top-32 -left-24 h-[420px] w-[420px] rounded-full bg-fuchsia-600/30 blur-[110px]" />
        <div className="pointer-events-none absolute top-0 right-0 h-[380px] w-[380px] rounded-full bg-indigo-500/30 blur-[110px]" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-[300px] w-[300px] rounded-full bg-amber-400/20 blur-[100px]" />

        <div className="relative mx-auto max-w-5xl px-5 sm:px-8">
          <div className="flex items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-white px-3 py-1.5 shadow-lg shadow-black/20 ring-2 ring-amber-300/60">
                <img src="/villareal-logo.png" alt="Villareal Salon & Spa" className="h-9 w-auto max-w-[150px] object-contain" />
              </div>
              <div className="hidden border-l border-white/20 pl-3 sm:block">
                <p className="text-sm font-extrabold leading-none text-white">Employee Portal</p>
                <p className="mt-1 text-[10px] font-semibold tracking-[0.25em] text-amber-300">BUNGAD &amp; VILLAREAL</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {onBack && (
                <button
                  onClick={onBack}
                  className="flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-sm transition hover:border-amber-300 hover:text-amber-300"
                >
                  <ArrowLeft size={14} /> {backLabel}
                </button>
              )}
              <button
                onClick={onLogout}
                className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 to-amber-400 px-3.5 py-2 text-xs font-bold text-purple-950 shadow-lg shadow-amber-500/30 transition hover:from-amber-400 hover:to-amber-500"
              >
                <LogOut size={14} /> Logout
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-6 pb-2 pt-6 md:flex-row md:items-end md:justify-between">
            <div className="flex items-center gap-4">
              <div className="relative">
                <div className="absolute -inset-1.5 rounded-[1.4rem] bg-gradient-to-br from-amber-300 via-fuchsia-400 to-indigo-400 opacity-70 blur-md" />
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 to-amber-500 text-xl font-black text-purple-950 shadow-xl ring-4 ring-white/10">
                  {initialsOf(name)}
                </div>
              </div>
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-medium text-purple-200">
                  <Sparkles size={13} className="text-amber-300" /> {greeting(now)},
                </p>
                <h1 className="truncate text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{name}</h1>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {roleLabel && (
                    <span className="rounded-full border border-white/20 bg-white/10 px-3 py-0.5 text-[11px] font-semibold text-white backdrop-blur">{roleLabel}</span>
                  )}
                  {(activeBusinessName || branchName) && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-3 py-0.5 text-[11px] font-semibold text-purple-100 backdrop-blur">
                      <Building2 size={11} /> {[activeBusinessName, branchName].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="md:text-right">
              <p className="font-mono text-4xl font-black tabular-nums text-white drop-shadow sm:text-5xl">
                {now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}
              </p>
              <p className="mt-1 text-sm font-medium text-purple-200">{fmtLongDate(now)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* ============ CONTENT ============ */}
      <main className="relative z-10 mx-auto -mt-24 max-w-5xl space-y-6 px-5 pb-12 sm:px-8">
        {message.text && (
          <div
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm shadow-md ${
              message.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            <span className="flex items-start gap-2">
              {message.type === 'error' ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <CheckCircle size={16} className="mt-0.5 shrink-0" />}
              {message.text}
            </span>
            <button onClick={() => setMessage({ type: '', text: '' })} className="shrink-0 opacity-60 hover:opacity-100" title="Dismiss">
              <X size={16} />
            </button>
          </div>
        )}

        {/* ---- Today ---- */}
        <section className={`${card} overflow-hidden rounded-3xl border shadow-2xl shadow-purple-900/15`}>
          <div className="h-1.5 bg-gradient-to-r from-amber-300 via-fuchsia-400 to-lime-300" />
          <div className="p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Clock size={16} className="text-purple-600" />
                <h2 className={`text-sm font-bold ${strong}`}>Today · {fmtDate(today)}</h2>
              </div>
              <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold ring-1 ${phaseUi.pill}`}>
                <span className="relative flex h-2 w-2">
                  {phase === 'on' && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${phaseUi.dot}`} />}
                  <span className={`relative inline-flex h-2 w-2 rounded-full ${phaseUi.dot}`} />
                </span>
                {phaseUi.label}
              </span>
            </div>

            <div className="mt-6 grid items-center gap-8 md:grid-cols-[260px_1fr]">
              {/* progress ring */}
              <div className="relative mx-auto h-[236px] w-[236px]">
                <svg viewBox="0 0 220 220" className="h-full w-full -rotate-90">
                  <defs>
                    <linearGradient id="ringOn" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#14b8a6" />
                    </linearGradient>
                    <linearGradient id="ringDone" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#9333ea" />
                      <stop offset="100%" stopColor="#6366f1" />
                    </linearGradient>
                  </defs>
                  <circle cx="110" cy="110" r={RING_R} fill="none" strokeWidth="14" className={isDarkMode ? 'stroke-slate-800' : 'stroke-purple-100'} />
                  <circle
                    cx="110" cy="110" r={RING_R} fill="none" strokeWidth="14" strokeLinecap="round"
                    stroke={phase === 'done' ? 'url(#ringDone)' : 'url(#ringOn)'}
                    strokeDasharray={RING_C}
                    strokeDashoffset={RING_C * (1 - ringPct)}
                    style={{ transition: 'stroke-dashoffset 1s linear' }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  {phase === 'on' && (
                    <>
                      <p className={`text-xs font-semibold ${muted}`}>On shift for</p>
                      <p className="bg-gradient-to-r from-emerald-500 to-teal-500 bg-clip-text font-mono text-4xl font-black tabular-nums text-transparent">{elapsed}</p>
                      <p className={`mt-1 text-[11px] ${muted}`}>{Math.round(ringPct * 100)}% of {SHIFT_HOURS}h</p>
                    </>
                  )}
                  {phase === 'idle' && (
                    <>
                      <LogIn size={30} className="text-purple-400" />
                      <p className={`mt-2 text-lg font-extrabold ${strong}`}>Start your shift</p>
                      <p className={`px-6 text-[11px] ${muted}`}>Tap Time In to record your arrival</p>
                    </>
                  )}
                  {phase === 'done' && (
                    <>
                      <p className={`text-xs font-semibold ${muted}`}>Total today</p>
                      <p className="bg-gradient-to-r from-purple-600 to-indigo-500 bg-clip-text font-mono text-4xl font-black tabular-nums text-transparent">
                        {doneHours.toFixed(2)}
                      </p>
                      <p className={`text-xs font-semibold ${muted}`}>hours</p>
                    </>
                  )}
                </div>
              </div>

              <div>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: 'Time in', value: fmtTime(todayRecord?.time_in), icon: <LogIn size={15} />, tone: 'text-emerald-600' },
                    { label: 'Time out', value: fmtTime(todayRecord?.time_out), icon: <LogOut size={15} />, tone: 'text-purple-600' },
                    { label: 'Status', value: todayRecord?.status ? todayRecord.status.replace('_', ' ') : '—', icon: <Award size={15} />, tone: 'text-amber-600' },
                  ].map((t) => (
                    <div key={t.label} className={`${tile} rounded-2xl border p-3.5 text-center`}>
                      <p className={`flex items-center justify-center gap-1.5 text-[11px] font-bold ${t.tone}`}>{t.icon} {t.label}</p>
                      <p className={`mt-1.5 text-base font-extrabold sm:text-lg ${strong}`}>{t.value}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    disabled={Boolean(busyAction) || timedIn}
                    onClick={() => act('check_in', 'You are timed in. Have a great shift!')}
                    className="flex items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-700 py-4 text-sm font-extrabold text-white shadow-lg shadow-emerald-600/30 transition hover:-translate-y-0.5 hover:shadow-xl focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                  >
                    {busyAction === 'check_in' ? <Loader2 size={18} className="animate-spin" /> : <LogIn size={18} />} Time In
                  </button>
                  <button
                    disabled={Boolean(busyAction) || !timedIn || timedOut}
                    onClick={() => act('check_out', 'You are timed out. See you next shift!')}
                    className="flex items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-700 py-4 text-sm font-extrabold text-white shadow-lg shadow-purple-600/30 transition hover:-translate-y-0.5 hover:shadow-xl focus:outline-none focus-visible:ring-4 focus-visible:ring-purple-300 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                  >
                    {busyAction === 'check_out' ? <Loader2 size={18} className="animate-spin" /> : <LogOut size={18} />} Time Out
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---- Month picker (category) ---- */}
        <section className={`${card} rounded-3xl border p-5 shadow-sm sm:p-6`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays size={17} className="text-purple-600" />
              <h2 className={`text-sm font-bold ${strong}`}>Browse by month</h2>
            </div>
            <div className={`flex items-center gap-1 rounded-full border p-1 ${isDarkMode ? 'border-slate-700 bg-slate-800' : 'border-purple-100 bg-purple-50/60'}`}>
              <button onClick={() => shiftYear(-1)} className="rounded-full p-1.5 transition hover:bg-purple-600 hover:text-white" aria-label="Previous year">
                <ChevronLeft size={16} />
              </button>
              <span className={`min-w-[56px] text-center text-sm font-extrabold ${strong}`}>{viewYear}</span>
              <button
                onClick={() => shiftYear(1)}
                disabled={viewYear >= curYear}
                className="rounded-full p-1.5 transition hover:bg-purple-600 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-inherit"
                aria-label="Next year"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-12">
            {MONTHS.map((m, i) => {
              const n = i + 1;
              const future = viewYear === curYear && n > curMonth;
              const active = n === viewMonth;
              const isNow = viewYear === curYear && n === curMonth;
              return (
                <button
                  key={m}
                  disabled={future}
                  onClick={() => goMonth(n)}
                  className={`relative rounded-xl border px-2 py-2.5 text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:cursor-not-allowed disabled:opacity-35 ${active ? chipOn : chipOff}`}
                >
                  {m.slice(0, 3)}
                  {isNow && <span className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${active ? 'bg-amber-300' : 'bg-purple-500'}`} />}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className={`mr-1 text-xs font-semibold ${muted}`}>Range</span>
            {PERIODS.map((p) => (
              <button
                key={p.key}
                onClick={() => setPeriod(p.key)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${period === p.key ? chipOn : chipOff}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>

        {/* ---- Stats for selected month ---- */}
        <section>
          <div className="mb-3 flex items-baseline justify-between px-1">
            <h2 className={`text-lg font-extrabold ${strong}`}>
              {MONTHS[viewMonth - 1]} {viewYear}
            </h2>
            <span className={`text-xs font-medium ${muted}`}>
              {PERIODS.find((p) => p.key === period)?.label.toLowerCase()}
              {period === 'H2' ? ` (16–${calendar.total})` : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {statCards.map((k) => (
              <div key={k.label} className={`${card} group relative overflow-hidden rounded-2xl border p-4 shadow-sm transition hover:-translate-y-1 hover:shadow-lg sm:p-5`}>
                <div className={`mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${k.tone} text-white shadow-lg ${k.glow} transition group-hover:scale-110`}>{k.icon}</div>
                <p className={`text-3xl font-black tabular-nums ${strong}`}>{k.value}</p>
                <p className={`mt-0.5 text-xs font-semibold ${muted}`}>{k.label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ---- Calendar: day 1 → last day ---- */}
        <section className={`${card} rounded-3xl border p-5 shadow-sm sm:p-6`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar size={16} className="text-purple-600" />
              <h2 className={`text-sm font-bold ${strong}`}>Daily calendar · 1 to {calendar.total}</h2>
            </div>
            <div className={`flex flex-wrap items-center gap-3 text-[11px] font-medium ${muted}`}>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />Present</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-amber-400" />Late</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-rose-500" />Absent</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-sky-500" />Half day</span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {WEEKDAYS.map((w, i) => (
              <p key={w} className={`pb-1 text-center text-[11px] font-bold ${i === 0 || i === 6 ? 'text-purple-500' : muted}`}>{w}</p>
            ))}

            {isLoadingSel && calendar.cells.length === 0 ? null : calendar.cells.map((c, i) => (
              c === null ? (
                <div key={`e${i}`} />
              ) : (
                <div
                  key={c.key}
                  title={c.record ? `${fmtTime(c.record.time_in)} – ${fmtTime(c.record.time_out)} · ${Number(c.record.hours_worked || 0).toFixed(2)} h` : c.isFuture ? 'Upcoming' : 'No record'}
                  className={`relative flex aspect-square min-h-[52px] flex-col justify-between rounded-xl border p-1.5 text-left transition sm:p-2 ${calTone(c)} ${c.outside ? 'opacity-30' : ''} ${c.isToday ? 'ring-2 ring-purple-500 ring-offset-2 ring-offset-white dark:ring-offset-slate-900' : ''} ${isLoadingSel ? 'animate-pulse' : ''}`}
                >
                  <div className="flex items-start justify-between">
                    <span className={`text-sm font-extrabold leading-none sm:text-base ${c.weekend && !c.record ? 'text-purple-400' : ''}`}>{c.day}</span>
                    {c.record?.time_in && <CheckCircle size={13} className="shrink-0" />}
                  </div>
                  {c.record?.time_in ? (
                    <span className="hidden text-[10px] font-semibold leading-tight sm:block">
                      {fmtTime(c.record.time_in)}
                    </span>
                  ) : c.isToday ? (
                    <span className="text-[9px] font-bold text-purple-500">today</span>
                  ) : null}
                </div>
              )
            ))}
          </div>
        </section>

        {/* ---- Records table with status categories ---- */}
        <section className={`${card} rounded-3xl border p-5 shadow-sm sm:p-6`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar size={16} className="text-purple-600" />
              <h2 className={`text-sm font-bold ${strong}`}>Attendance records</h2>
            </div>
            <span className={`rounded-full px-3 py-1 text-[11px] font-semibold ${isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-purple-100 text-purple-700'}`}>
              {MONTHS[viewMonth - 1].slice(0, 3)} {viewYear} · {tableRows.length} {tableRows.length === 1 ? 'record' : 'records'}
            </span>
          </div>

          <div className="mb-4 flex flex-wrap gap-2">
            {STATUS_FILTERS.map((s) => (
              <button
                key={s.key}
                onClick={() => setStatusFilter(s.key)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${statusFilter === s.key ? chipOn : chipOff}`}
              >
                {s.label}
                <span className={`rounded-full px-1.5 text-[10px] ${statusFilter === s.key ? 'bg-white/25' : isDarkMode ? 'bg-slate-700' : 'bg-purple-100 text-purple-700'}`}>
                  {statusCounts[s.key] || 0}
                </span>
              </button>
            ))}
          </div>

          {isLoadingSel ? (
            <div className="space-y-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className={`h-10 animate-pulse rounded-xl ${isDarkMode ? 'bg-slate-800' : 'bg-purple-50'}`} />
              ))}
            </div>
          ) : tableRows.length === 0 ? (
            <div className="flex flex-col items-center py-10 text-center">
              <div className={`mb-3 flex h-14 w-14 items-center justify-center rounded-2xl ${isDarkMode ? 'bg-slate-800 text-slate-500' : 'bg-purple-100 text-purple-400'}`}>
                <Calendar size={26} />
              </div>
              <p className={`text-sm font-semibold ${strong}`}>No records for this view</p>
              <p className={`mt-1 text-xs ${muted}`}>Try another month, range or status.</p>
            </div>
          ) : (
            <div className="-mx-2 overflow-x-auto px-2">
              <table className="w-full min-w-[560px] border-separate border-spacing-y-1.5 text-sm">
                <thead>
                  <tr className={`text-left text-[11px] ${muted}`}>
                    {['Date', 'Branch', 'Time in', 'Time out', 'Hours', 'Status'].map((h) => (
                      <th key={h} className="px-3 py-1.5 font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((r) => {
                    const row = isDarkMode ? 'bg-slate-800/60' : 'bg-purple-50/50';
                    return (
                      <tr key={r.id ?? r.date} className={`${row} transition hover:shadow-md ${r.date === today ? 'ring-1 ring-purple-400' : ''}`}>
                        <td className={`rounded-l-xl px-3 py-2.5 font-semibold ${strong}`}>
                          {fmtDate(r.date)}
                          {r.date === today && <span className="ml-2 rounded-full bg-purple-600 px-2 py-0.5 text-[9px] font-bold uppercase text-white">Today</span>}
                        </td>
                        <td className={`px-3 py-2.5 ${muted}`}>
                          <span className="inline-flex items-center gap-1"><Building2 size={11} />{r.branch_name || '—'}</span>
                        </td>
                        <td className="px-3 py-2.5 font-medium">{fmtTime(r.time_in)}</td>
                        <td className="px-3 py-2.5 font-medium">{fmtTime(r.time_out)}</td>
                        <td className="px-3 py-2.5 font-mono">{Number(r.hours_worked || 0).toFixed(2)}</td>
                        <td className="rounded-r-xl px-3 py-2.5">
                          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ring-1 ${STATUS_STYLE[r.status] || 'bg-slate-100 text-slate-600 ring-slate-200'}`}>
                            {String(r.status || '—').replace('_', ' ')}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <p className={`pt-2 text-center text-[11px] ${muted}`}>
          © {new Date().getFullYear()} Bungad &amp; Villareal Group · Employee Portal
        </p>
      </main>
    </div>
  );
}