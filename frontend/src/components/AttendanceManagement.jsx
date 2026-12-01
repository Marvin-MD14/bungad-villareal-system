import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Download, Search, ChevronLeft, ChevronRight, ChevronDown, Building2, Lock, X,
  Users, CheckCircle2, AlertTriangle, Clock, Timer, CalendarDays, UserCheck,
  Calendar, UserX, RefreshCw, Pause, Play,
} from 'lucide-react';

// -----------------------------------------------------------------------------
// Attendance — Owner / Superadmin / managers (VIEW ONLY, LIVE)
//
// Employees record their own Time In / Time Out in the Employee Portal.
// This screen never creates, edits or deletes attendance. Two pages:
//
//   1. List page   - stats, who has NOT timed in yet (by role), attendance tables.
//   2. Employee    - one person's calendar + attendance logs.
//
// LIVE: while the selected period includes today, the screen quietly re-fetches
// every LIVE_MS (and when you come back to the browser tab), so a time in / out
// made in the Employee Portal shows up here without a page reload.
//
// Backend (api/views.py AttendanceViewSet):
//   GET attendance/report/?date_from&date_to&branch&user
//   GET attendance/export/?...   (CSV)
// -----------------------------------------------------------------------------

const LIVE_MS = 15000; // refresh interval while viewing today

const ACCENT = '#7b61d9';
const LAVENDER = '#ece8fb';

const STATUS_LABEL = { PRESENT: 'Present', LATE: 'Late', ABSENT: 'Absent', HALF_DAY: 'Half day' };
const PILL = {
  PRESENT: { bg: '#d9f7e8', fg: '#1f9d62' },
  LATE: { bg: '#fff1c2', fg: '#a8710f' },
  ABSENT: { bg: '#ffe0e6', fg: '#cf2f5b' },
  HALF_DAY: { bg: '#dbeeff', fg: '#2b71b8' },
  DUTY: { bg: '#d6f5f2', fg: '#0f8a80' },
  NONE: { bg: '#eceaf7', fg: '#6b6a8c' },
};
const BAR = { present: '#10b981', late: '#fbbf24', absent: '#f43f5e', half: '#0ea5e9' };

const grad = (a, b) => `linear-gradient(135deg, ${a}, ${b})`;
const ROLE_TONE = {
  CASHIER: ['#fcd34d', '#fb923c', '#451a03'],
  STAFF: ['#7dd3fc', '#3b82f6', '#ffffff'],
  BUSINESS_MANAGER: ['#e879f9', '#9333ea', '#ffffff'],
  SUPERVISOR: ['#5eead4', '#10b981', '#022c22'],
};
const DEFAULT_TONE = ['#c4b5fd', '#7c3aed', '#ffffff'];
const STAT_GRAD = {
  timed: grad('#a855f7', '#4f46e5'),
  present: grad('#34d399', '#059669'),
  late: grad('#fcd34d', '#f59e0b'),
  missing: grad('#fb7185', '#e11d48'),
  people: grad('#60a5fa', '#4f46e5'),
  hours: grad('#38bdf8', '#2563eb'),
  ontime: grad('#e879f9', '#9333ea'),
};

const PER_PAGE_OPTIONS = [10, 25, 50, 100];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const QUICK = [
  ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['last30', 'Last 30 days'],
  ['lastmonth', 'Last month'], ['last3', 'Last 3 months'], ['year', 'This year'],
];

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
const lastDay = (y, m) => new Date(y, m, 0).getDate();

const fmtTime = (v) =>
  v ? new Date(v).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—';
const fmtDate = (d) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const fmtShort = (d) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '—';
const roleLabel = (r = '') => r.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

const presetRange = (key) => {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const back = (n) => { const x = new Date(now); x.setDate(x.getDate() - n); return x; };
  switch (key) {
    case 'yesterday': return { from: iso(back(1)), to: iso(back(1)) };
    case 'week': return { from: iso(back((now.getDay() + 6) % 7)), to: iso(now) }; // Monday
    case 'last7': return { from: iso(back(6)), to: iso(now) };
    case 'last30': return { from: iso(back(29)), to: iso(now) };
    case 'month': return { from: iso(new Date(y, m, 1)), to: iso(now) };
    case 'lastmonth': return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case 'last3': return { from: iso(new Date(y, m - 2, 1)), to: iso(now) };
    case 'year': return { from: `${y}-01-01`, to: iso(now) };
    default: return { from: iso(now), to: iso(now) }; // today
  }
};

// theme tokens shared by both pages
const tokens = (dark) => ({
  card: dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-transparent',
  shadow: dark ? undefined : { boxShadow: '0 6px 24px rgba(112,96,190,.10)' },
  muted: dark ? 'text-slate-400' : 'text-slate-500',
  text: dark ? 'text-slate-200' : 'text-slate-600',
  strong: dark ? 'text-white' : 'text-slate-800',
  line: dark ? 'border-slate-800' : 'border-slate-100',
  soft: dark ? 'bg-slate-800/60' : 'bg-purple-50/60',
  hover: dark ? 'hover:bg-slate-800/70' : 'hover:bg-purple-50/70',
  input: `${dark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-700'} border rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-purple-300`,
  chip: (on) => (on
    ? 'border-transparent text-white'
    : dark ? 'border-slate-700 bg-slate-800 text-slate-300 hover:border-purple-400' : 'border-slate-200 bg-white text-slate-500 hover:bg-purple-50'),
});
const chipStyle = (on) => (on ? { background: ACCENT, boxShadow: '0 4px 10px rgba(123,97,217,.30)' } : undefined);

// ------------------------------------------------------------------- live ---
// Calls `fn` every `ms` while enabled, skips while the tab is hidden and fires
// once when the tab becomes visible / focused again.
function useLive(fn, ms, enabled) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; }, [fn]);
  useEffect(() => {
    if (!enabled) return undefined;
    const run = () => { if (!document.hidden) ref.current(); };
    const id = setInterval(run, ms);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
    };
  }, [ms, enabled]);
}

// Own 1-second ticker so only this small pill re-renders each second.
function LiveBadge({ t, supported, paused, failed, refreshing, lastUpdated, onToggle, onRefresh }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const secs = lastUpdated ? Math.max(0, Math.round((Date.now() - lastUpdated) / 1000)) : null;
  const ago = secs == null ? '' : secs < 5 ? 'just now' : secs < 60 ? `${secs}s ago` : `${Math.floor(secs / 60)}m ago`;
  const live = supported && !paused && !failed;
  const dot = failed ? '#f43f5e' : live ? '#10b981' : '#94a3b8';
  const label = !supported ? 'Past dates' : failed ? 'Offline · retrying' : paused ? 'Paused' : 'Live';

  return (
    <div className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${t.line} ${t.soft}`}>
      <span className="relative flex h-2 w-2">
        {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-70" style={{ background: dot }} />}
        <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: dot }} />
      </span>
      <b className={t.strong}>{label}</b>
      {ago && <span className={t.muted}>· {ago}</span>}
      {supported && (
        <button onClick={onToggle} className={`rounded-md p-1 transition hover:bg-purple-100/20 ${t.muted}`} title={paused ? 'Resume live updates' : 'Pause live updates'} aria-label={paused ? 'Resume live updates' : 'Pause live updates'}>
          {paused ? <Play size={13} /> : <Pause size={13} />}
        </button>
      )}
      <button onClick={onRefresh} className={`rounded-md p-1 transition hover:bg-purple-100/20 ${t.muted}`} title="Refresh now" aria-label="Refresh now">
        <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- pieces ----
const Avatar = ({ name, role, size = 38 }) => {
  const [a, b, fg] = ROLE_TONE[(role || '').toUpperCase()] || DEFAULT_TONE;
  const initials = (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-extrabold shadow-sm"
      style={{ width: size, height: size, background: grad(a, b), color: fg, fontSize: size * 0.36 }}
    >
      {initials}
    </span>
  );
};

const Pill = ({ tone = 'NONE', children }) => {
  const c = PILL[tone] || PILL.NONE;
  return (
    <span className="inline-block shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold" style={{ background: c.bg, color: c.fg }}>
      {children}
    </span>
  );
};

const StatCard = ({ t, label, value, icon, bg }) => (
  <div className={`${t.card} flex items-center gap-3 rounded-2xl border p-3.5`} style={t.shadow}>
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-lg" style={{ background: bg }}>{icon}</span>
    <div className="min-w-0">
      <p className={`text-2xl font-black leading-none tabular-nums ${t.strong}`}>{value}</p>
      <p className={`mt-1 truncate text-xs font-semibold ${t.muted}`}>{label}</p>
    </div>
  </div>
);

// 1 … 4 5 6 … 20
const pageList = (page, total) => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(total - 1, page + 1);
  if (from > 2) out.push('…');
  for (let p = from; p <= to; p += 1) out.push(p);
  if (to < total - 1) out.push('…');
  out.push(total);
  return out;
};

function Footer({ t, total, page, perPage, onPage }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const start = total === 0 ? 0 : (page - 1) * perPage + 1;
  const end = Math.min(total, page * perPage);
  const off = `border-transparent bg-transparent ${t.muted} hover:bg-purple-50/10`;
  return (
    <div className={`flex flex-col items-center justify-between gap-3 border-t px-4 py-3 sm:flex-row ${t.line}`}>
      <p className={`text-xs ${t.muted}`}>
        Showing <b className={t.strong}>{start}</b> to <b className={t.strong}>{end}</b> of <b className={t.strong}>{total}</b> entries
      </p>
      <div className="flex items-center gap-1">
        <button disabled={page <= 1} onClick={() => onPage(page - 1)} className={`flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-35 ${off}`}>
          <ChevronLeft size={14} /> Prev
        </button>
        {pageList(page, pages).map((p, i) => (p === '…' ? (
          <span key={`d${i}`} className={`px-1 text-xs ${t.muted}`}>…</span>
        ) : (
          <button
            key={p}
            onClick={() => onPage(p)}
            className={`h-8 min-w-[32px] rounded-lg border px-2 text-xs font-bold transition ${p === page ? 'border-transparent text-white' : off}`}
            style={p === page ? { background: ACCENT, boxShadow: '0 4px 10px rgba(123,97,217,.35)' } : undefined}
          >
            {p}
          </button>
        )))}
        <button disabled={page >= pages} onClick={() => onPage(page + 1)} className={`flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-35 ${off}`}>
          Next <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

// "On duty" while today's record has a time in but no time out; "No time-out" on
// a past day (the employee forgot to time out - the owner cannot fix it).
function TimeOutCell({ r, todayIso, t }) {
  if (r.time_out) return <span>{fmtTime(r.time_out)}</span>;
  if (!r.time_in) return <span className={t.muted}>—</span>;
  if (r.date === todayIso) return <Pill tone="DUTY">On duty</Pill>;
  return <span className="text-xs font-semibold" style={{ color: PILL.ABSENT.fg }}>No time-out</span>;
}

// ============================================================================
// PAGE 2 — one employee
// ============================================================================
function EmployeeDetail({ api, employee, role, branch, startYM, onBack, dark, triggerSweetAlert }) {
  const t = tokens(dark);
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const todayIso = iso(now);
  const topRef = useRef(null);
  const seq = useRef(0);

  const [ym, setYm] = useState(startYM);
  const [data, setData] = useState({ summary: null, records: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  const [status, setStatus] = useState('');
  const [day, setDay] = useState('');
  const [perPage, setPerPage] = useState(10);
  const [page, setPage] = useState(1);

  useEffect(() => { topRef.current?.scrollIntoView({ block: 'start' }); }, []);

  const params = useMemo(() => {
    const p = {
      user: employee.id,
      date_from: `${ym.y}-${pad(ym.m)}-01`,
      date_to: `${ym.y}-${pad(ym.m)}-${pad(lastDay(ym.y, ym.m))}`,
    };
    if (branch) p.branch = branch;
    return p;
  }, [employee.id, ym, branch]);

  const load = useCallback(async (silent = false) => {
    seq.current += 1;
    const id = seq.current;
    if (silent) setRefreshing(true); else { setLoading(true); setError(''); }
    try {
      const res = await api.get('/attendance/report/', { params });
      if (id !== seq.current) return;
      setData(res.data);
      setLastUpdated(Date.now());
      setFailed(false);
      setError('');
    } catch (err) {
      if (id !== seq.current) return;
      if (silent) setFailed(true);
      else setError(err.response?.data?.detail || 'Could not load this employee’s attendance.');
    } finally {
      if (id === seq.current) { setLoading(false); setRefreshing(false); }
    }
  }, [api, params]);
  useEffect(() => { load(false); }, [load]);

  const isCurrentMonth = ym.y === curYear && ym.m === curMonth;
  useLive(() => load(true), LIVE_MS, isCurrentMonth && !paused);

  useEffect(() => { setPage(1); setDay(''); }, [ym, status, perPage]);
  useEffect(() => { setPage(1); }, [day]);

  const shiftMonth = (d) => {
    let y = ym.y;
    let m = ym.m + d;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    if (y > curYear || (y === curYear && m > curMonth)) return;
    setYm({ y, m });
  };
  const nextDisabled = ym.y > curYear || (ym.y === curYear && ym.m >= curMonth);

  const exportCsv = async () => {
    try {
      const res = await api.get('/attendance/export/', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance_${employee.username || employee.id}_${ym.y}-${pad(ym.m)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      triggerSweetAlert('error', 'Export Failed', 'Could not download the attendance file.');
    }
  };

  const records = data.records || [];
  const s = data.summary || { records: 0, present: 0, late: 0, hours: 0, on_time_rate: null };
  const worked = s.present + s.late + (s.half_day || 0);
  const avgHours = worked ? (s.hours / worked) : 0;
  const branchName = records[0]?.branch_name || employee.branch || '';

  const calendar = useMemo(() => {
    const byDate = {};
    records.forEach((r) => { byDate[r.date] = r; });
    const lead = new Date(ym.y, ym.m - 1, 1).getDay();
    const cells = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= lastDay(ym.y, ym.m); d += 1) {
      const key = `${ym.y}-${pad(ym.m)}-${pad(d)}`;
      cells.push({ key, d, rec: byDate[key] || null, isToday: key === todayIso, future: key > todayIso });
    }
    return cells;
  }, [records, ym, todayIso]);

  const rows = records.filter((r) => (!status || r.status === status) && (!day || r.date === day));
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const curPage = Math.min(page, pages);
  const pageRows = rows.slice((curPage - 1) * perPage, curPage * perPage);

  return (
    <div className="space-y-5" ref={topRef}>
      {/* header */}
      <div className={`${t.card} overflow-hidden rounded-2xl border`} style={t.shadow}>
        <div className="h-1.5" style={{ background: 'linear-gradient(90deg,#fcd34d,#e879f9,#7b61d9)' }} />
        <div className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <button onClick={onBack} className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold transition hover:bg-purple-50/10" style={{ color: ACCENT }}>
              <ArrowLeft size={15} /> Back to attendance
            </button>
            <LiveBadge t={t} supported={isCurrentMonth} paused={paused} failed={failed} refreshing={refreshing} lastUpdated={lastUpdated} onToggle={() => setPaused((p) => !p)} onRefresh={() => load(true)} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Avatar name={employee.name} role={role} size={60} />
              <div>
                <h3 className={`text-xl font-bold ${t.strong}`}>{employee.name}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {role && <Pill tone="NONE">{roleLabel(role)}</Pill>}
                  {employee.username && <span className={`text-xs ${t.muted}`}>@{employee.username}</span>}
                  {branchName && <span className={`inline-flex items-center gap-1 text-xs ${t.muted}`}><Building2 size={12} /> {branchName}</span>}
                </div>
              </div>
            </div>
            <button
              onClick={exportCsv}
              className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:opacity-90"
              style={{ background: ACCENT, boxShadow: '0 6px 14px rgba(123,97,217,.35)' }}
            >
              <Download size={13} /> Export this month
            </button>
          </div>
        </div>
      </div>

      {error && <p className="rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-600">{error}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard t={t} label="Days worked" value={worked} icon={<CalendarDays size={17} />} bg={STAT_GRAD.timed} />
        <StatCard t={t} label="On time" value={s.present} icon={<CheckCircle2 size={17} />} bg={STAT_GRAD.present} />
        <StatCard t={t} label="Late" value={s.late} icon={<AlertTriangle size={17} />} bg={STAT_GRAD.late} />
        <StatCard t={t} label="Hours worked" value={Number(s.hours || 0).toFixed(1)} icon={<Timer size={17} />} bg={STAT_GRAD.hours} />
        <StatCard t={t} label="Avg hours / day" value={avgHours.toFixed(1)} icon={<Clock size={17} />} bg={STAT_GRAD.people} />
        <StatCard t={t} label="On-time rate" value={s.on_time_rate == null ? '—' : `${s.on_time_rate}%`} icon={<UserCheck size={17} />} bg={STAT_GRAD.ontime} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[330px_minmax(0,1fr)]">
        {/* calendar */}
        <div className={`${t.card} h-fit rounded-2xl border p-5`} style={t.shadow}>
          <div className="flex items-center justify-between">
            <button onClick={() => shiftMonth(-1)} className="rounded-lg p-1.5 transition hover:bg-purple-50/10" style={{ color: ACCENT }} aria-label="Previous month"><ChevronLeft size={18} /></button>
            <div className="text-center">
              <p className="text-sm font-extrabold" style={{ color: ACCENT }}>{MONTHS_FULL[ym.m - 1]}</p>
              <p className={`text-xs ${t.muted}`}>{ym.y}</p>
            </div>
            <button onClick={() => shiftMonth(1)} disabled={nextDisabled} className="rounded-lg p-1.5 transition hover:bg-purple-50/10 disabled:opacity-30" style={{ color: ACCENT }} aria-label="Next month"><ChevronRight size={18} /></button>
          </div>

          <div className="mt-4 grid grid-cols-7 gap-y-1.5 text-center">
            {WEEK.map((w) => <span key={w} className={`pb-1 text-xs font-bold ${t.strong}`}>{w}</span>)}
            {calendar.map((c, i) => {
              if (!c) return <span key={`e${i}`} />;
              const tone = c.rec ? PILL[c.rec.status] || PILL.NONE : null;
              const picked = day === c.key;
              return (
                <span key={c.key} className="flex justify-center">
                  <button
                    type="button"
                    disabled={!c.rec}
                    onClick={() => setDay(picked ? '' : c.key)}
                    title={c.rec ? `${STATUS_LABEL[c.rec.status] || c.rec.status} · ${fmtTime(c.rec.time_in)} – ${fmtTime(c.rec.time_out)}` : (c.future ? '' : 'No record')}
                    className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold transition ${c.rec ? 'hover:scale-110' : 'cursor-default'} ${c.future ? 'opacity-40' : ''}`}
                    style={
                      c.isToday ? { background: ACCENT, color: '#fff', boxShadow: '0 4px 10px rgba(123,97,217,.4)' }
                        : tone ? { background: tone.bg, color: tone.fg, boxShadow: picked ? `0 0 0 2px ${ACCENT}` : undefined }
                          : { color: dark ? '#94a3b8' : '#64748b' }
                    }
                  >
                    {c.d}
                  </button>
                </span>
              );
            })}
          </div>

          <div className={`mt-4 flex flex-wrap justify-center gap-x-3 gap-y-1 border-t pt-3 text-[11px] ${t.muted} ${t.line}`}>
            {[['On time', PILL.PRESENT.fg], ['Late', PILL.LATE.fg], ['Today', ACCENT]].map(([k, c]) => (
              <span key={k} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: c }} />{k}</span>
            ))}
          </div>
          <p className={`mt-2 text-center text-[11px] ${t.muted}`}>Tap a colored day to see just that day.</p>
        </div>

        {/* logs */}
        <div className={`${t.card} flex flex-col rounded-2xl border`} style={t.shadow}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
            <div>
              <h4 className={`text-sm font-bold ${t.strong}`}>Attendance logs</h4>
              <p className={`text-xs ${t.muted}`}>{MONTHS_FULL[ym.m - 1]} {ym.y}{day ? ` · ${fmtShort(day)}` : ''}</p>
            </div>
            {day && (
              <button onClick={() => setDay('')} className="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold" style={{ background: LAVENDER, color: ACCENT }}>
                {fmtShort(day)} <X size={12} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <label className={`flex items-center gap-2 text-xs ${t.muted}`}>
              Show
              <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} className={t.input}>
                {PER_PAGE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              entries
            </label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={t.input}>
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className={`text-left text-xs ${t.muted} ${t.soft}`}>
                  {['Date', 'Time in', 'Time out', 'Hours', 'Status'].map((h) => <th key={h} className="px-5 py-3 font-bold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {loading && [0, 1, 2, 3].map((i) => (
                  <tr key={i}><td colSpan={5} className="px-5 py-2"><div className={`h-9 animate-pulse rounded-lg ${dark ? 'bg-slate-800' : 'bg-slate-100'}`} /></td></tr>
                ))}
                {!loading && pageRows.length === 0 && (
                  <tr><td colSpan={5} className={`px-5 py-12 text-center text-sm ${t.muted}`}>No attendance for this month yet.</td></tr>
                )}
                {!loading && pageRows.map((r) => (
                  <tr key={r.id} className={`border-t ${t.line}`}>
                    <td className={`whitespace-nowrap px-5 py-3 font-semibold ${t.strong}`}>{fmtDate(r.date)}</td>
                    <td className={`px-5 py-3 ${t.text}`}>{fmtTime(r.time_in)}</td>
                    <td className={`px-5 py-3 ${t.text}`}><TimeOutCell r={r} todayIso={todayIso} t={t} /></td>
                    <td className={`px-5 py-3 tabular-nums ${t.text}`}>{Number(r.hours_worked || 0) ? `${Number(r.hours_worked).toFixed(2)} h` : '—'}</td>
                    <td className="px-5 py-3"><Pill tone={r.status}>{STATUS_LABEL[r.status] || r.status}</Pill></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Footer t={t} total={rows.length} page={curPage} perPage={perPage} onPage={setPage} />
          <p className={`flex items-center gap-1.5 border-t px-5 py-3 text-xs ${t.muted} ${t.line}`}>
            <Lock size={12} /> View only. {employee.name.split(' ')[0]} records their own time in and out.
          </p>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// PAGE 1 — list
// ============================================================================
export default function AttendanceManagement({
  api,
  isDarkMode = false,
  branches = [],
  activeBusinessName = '',
  triggerSweetAlert = () => {},
}) {
  const dark = isDarkMode;
  const t = tokens(dark);
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const todayIso = iso(now);

  const [preset, setPreset] = useState('today');
  const [range, setRange] = useState(presetRange('today'));
  const [branch, setBranch] = useState('');
  const [view, setView] = useState('logs'); // logs | staff

  // month / year picker
  const [pickYear, setPickYear] = useState(curYear);
  const [pickMonth, setPickMonth] = useState(null);
  const [pickerView, setPickerView] = useState('months'); // months | years
  const [yearBase, setYearBase] = useState(curYear - 11);

  const [data, setData] = useState({ summary: null, records: [], per_staff: [], no_record: [], truncated: false });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [events, setEvents] = useState([]);
  const seq = useRef(0);
  const prevRef = useRef(null);
  const evTimer = useRef(null);

  // table controls (client-side)
  const [tSearch, setTSearch] = useState('');
  const [tStatus, setTStatus] = useState('');
  const [perPage, setPerPage] = useState(10);
  const [page, setPage] = useState(1);

  // "not timed in yet" panel
  const [roleTab, setRoleTab] = useState('ALL');
  const [missingSearch, setMissingSearch] = useState('');

  // page 2
  const [selected, setSelected] = useState(null);

  const params = useMemo(() => {
    const p = { date_from: range.from, date_to: range.to };
    if (branch) p.branch = branch;
    return p;
  }, [range, branch]);

  const load = useCallback(async (silent = false) => {
    seq.current += 1;
    const id = seq.current;
    if (silent) setRefreshing(true); else { setLoading(true); setError(''); prevRef.current = null; }
    try {
      const res = await api.get('/attendance/report/', { params });
      if (id !== seq.current) return; // a newer request superseded this one
      const d = res.data;

      // tell the owner what just happened (only on silent refreshes)
      if (silent && prevRef.current) {
        const ev = [];
        (d.records || []).forEach((r) => {
          if (!prevRef.current.has(r.id)) {
            if (r.time_in) ev.push(`${r.full_name} timed in at ${fmtTime(r.time_in)}`);
          } else if (!prevRef.current.get(r.id) && r.time_out) {
            ev.push(`${r.full_name} timed out at ${fmtTime(r.time_out)}`);
          }
        });
        if (ev.length) {
          setEvents(ev.slice(0, 4));
          clearTimeout(evTimer.current);
          evTimer.current = setTimeout(() => setEvents([]), 9000);
        }
      }
      const snap = new Map();
      (d.records || []).forEach((r) => snap.set(r.id, r.time_out || null));
      prevRef.current = snap;

      setData(d);
      setLastUpdated(Date.now());
      setFailed(false);
      setError('');
    } catch (err) {
      if (id !== seq.current) return;
      if (silent) setFailed(true);
      else setError(err.response?.data?.detail || 'Could not load attendance records.');
    } finally {
      if (id === seq.current) { setLoading(false); setRefreshing(false); }
    }
  }, [api, params]);
  useEffect(() => { load(false); }, [load]);
  useEffect(() => () => clearTimeout(evTimer.current), []);

  // live only makes sense while the period includes today
  const supportsLive = range.to >= todayIso;
  useLive(() => load(true), LIVE_MS, supportsLive && !paused && !selected);

  useEffect(() => { setPage(1); }, [view, tSearch, tStatus, perPage, range, branch]);

  // the browser Back button returns from the employee page to the list
  useEffect(() => {
    const onPop = () => setSelected(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const openEmployee = (emp) => {
    try { window.history.pushState({ attendanceEmployee: emp.id }, '', window.location.href); } catch { /* ignore */ }
    setSelected(emp);
  };
  const closeEmployee = () => {
    if (window.history.state?.attendanceEmployee != null) window.history.back();
    else setSelected(null);
  };

  const singleDay = range.from === range.to;
  const applyPreset = (key) => {
    setPreset(key);
    setPickMonth(null);
    if (key !== 'custom') setRange(presetRange(key));
  };
  const applyMonth = (m) => {
    const isCurrent = pickYear === curYear && m === curMonth;
    setPreset('pick');
    setPickMonth(m);
    setRange({
      from: `${pickYear}-${pad(m)}-01`,
      to: isCurrent ? todayIso : `${pickYear}-${pad(m)}-${pad(lastDay(pickYear, m))}`,
    });
  };

  const exportCsv = async () => {
    try {
      const res = await api.get('/attendance/export/', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance_${range.from}_${range.to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      triggerSweetAlert('error', 'Export Failed', 'Could not download the attendance file.');
    }
  };

  // ---- derived data ----
  const s = data.summary || { records: 0, present: 0, late: 0, absent: 0, hours: 0, on_time_rate: null };
  const missing = data.no_record || [];
  const roleMap = useMemo(() => {
    const m = {};
    missing.forEach((p) => { m[p.user] = p.role; });
    data.per_staff.forEach((p) => { if (p.role) m[p.user] = p.role; });
    return m;
  }, [missing, data.per_staff]);

  const onDutyNow = data.records.filter((r) => r.date === todayIso && r.time_in && !r.time_out).length;

  const roleGroups = useMemo(() => {
    const g = {};
    missing.forEach((p) => { const k = (p.role || 'OTHER').toUpperCase(); g[k] = (g[k] || 0) + 1; });
    return Object.entries(g).sort((a, b) => b[1] - a[1]);
  }, [missing]);

  const missingShown = useMemo(() => {
    const q = missingSearch.trim().toLowerCase();
    return missing
      .filter((p) => roleTab === 'ALL' || (p.role || 'OTHER').toUpperCase() === roleTab)
      .filter((p) => !q || p.full_name.toLowerCase().includes(q))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [missing, roleTab, missingSearch]);

  const checkedIn = s.records || 0;
  const totalStaff = checkedIn + missing.length;
  const checkedPct = totalStaff ? Math.round((checkedIn / totalStaff) * 100) : 0;

  const q = tSearch.trim().toLowerCase();
  const filteredLogs = useMemo(
    () => data.records.filter((r) => (!tStatus || r.status === tStatus)
      && (!q || [r.full_name, r.user_name, r.branch_name].some((v) => String(v || '').toLowerCase().includes(q)))),
    [data.records, tStatus, q],
  );
  const filteredStaff = useMemo(
    () => data.per_staff.filter((p) => !q || [p.full_name, p.username].some((v) => String(v || '').toLowerCase().includes(q))),
    [data.per_staff, q],
  );
  const activeRows = view === 'logs' ? filteredLogs : filteredStaff;
  const pages = Math.max(1, Math.ceil(activeRows.length / perPage));
  const curPage = Math.min(page, pages);
  const pageRows = activeRows.slice((curPage - 1) * perPage, curPage * perPage);

  const rangeLabel = singleDay ? fmtDate(range.from) : `${fmtShort(range.from)} – ${fmtDate(range.to)}`;

  // ---------------------------------------------------------------- page 2 --
  if (selected) {
    return (
      <EmployeeDetail
        api={api}
        employee={selected}
        role={selected.role || roleMap[selected.id] || ''}
        branch={branch}
        startYM={{ y: Number(range.from.slice(0, 4)), m: Number(range.from.slice(5, 7)) }}
        onBack={closeEmployee}
        dark={dark}
        triggerSweetAlert={triggerSweetAlert}
      />
    );
  }

  // ---------------------------------------------------------------- page 1 --
  const rowOpen = (emp) => ({
    role: 'button',
    tabIndex: 0,
    onClick: () => openEmployee(emp),
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEmployee(emp); } },
  });

  return (
    <div className="space-y-5">
      {/* header */}
      <div className={`${t.card} overflow-hidden rounded-2xl border`} style={t.shadow}>
        <div className="h-1.5" style={{ background: 'linear-gradient(90deg,#fcd34d,#e879f9,#7b61d9)' }} />
        <div className="p-5">
          <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
            <div>
              <h3 className={`text-xl font-bold ${t.strong}`}>Attendance</h3>
              <p className={`mt-0.5 flex flex-wrap items-center text-xs ${t.muted}`}>
                {activeBusinessName && (
                  <>
                    <span className="inline-flex items-center gap-1 font-semibold" style={{ color: ACCENT }}><Building2 size={12} /> {activeBusinessName}</span>
                    <span className="mx-2">·</span>
                  </>
                )}
                <span>{rangeLabel}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <LiveBadge t={t} supported={supportsLive} paused={paused} failed={failed} refreshing={refreshing} lastUpdated={lastUpdated} onToggle={() => setPaused((p) => !p)} onRefresh={() => load(true)} />
              <button
                onClick={exportCsv}
                className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:opacity-90"
                style={{ background: ACCENT, boxShadow: '0 6px 14px rgba(123,97,217,.35)' }}
              >
                <Download size={13} /> Export CSV
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']].map(([k, label]) => (
              <button key={k} onClick={() => applyPreset(k)} className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition ${t.chip(preset === k)}`} style={chipStyle(preset === k)}>
                {label}
              </button>
            ))}
            {preset === 'custom' && (
              <>
                <input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} className={t.input} />
                <span className={t.muted}>to</span>
                <input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} className={t.input} />
              </>
            )}
            <select value={branch} onChange={(e) => setBranch(e.target.value)} className={`${t.input} min-w-[150px]`}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* what just happened (live) */}
      {events.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-4 py-2.5 text-xs font-semibold" style={{ background: '#d9f7e8', color: '#14794b' }}>
          <CheckCircle2 size={15} />
          {events.map((e, i) => <span key={i}>{e}</span>)}
          <button onClick={() => setEvents([])} className="ml-auto" aria-label="Dismiss"><X size={13} /></button>
        </div>
      )}

      {error && <p className="rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-600">{error}</p>}

      {/* stats */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard t={t} label="Timed in" value={s.records} icon={<CalendarDays size={17} />} bg={STAT_GRAD.timed} />
        <StatCard t={t} label="On time" value={s.present} icon={<CheckCircle2 size={17} />} bg={STAT_GRAD.present} />
        <StatCard t={t} label="Late" value={s.late} icon={<AlertTriangle size={17} />} bg={STAT_GRAD.late} />
        {singleDay
          ? <StatCard t={t} label="Not timed in" value={missing.length} icon={<UserX size={17} />} bg={STAT_GRAD.missing} />
          : <StatCard t={t} label="Employees" value={data.per_staff.length} icon={<Users size={17} />} bg={STAT_GRAD.people} />}
        <StatCard t={t} label="Hours worked" value={Number(s.hours || 0).toFixed(1)} icon={<Timer size={17} />} bg={STAT_GRAD.hours} />
        <StatCard t={t} label="On-time rate" value={s.on_time_rate == null ? '—' : `${s.on_time_rate}%`} icon={<Clock size={17} />} bg={STAT_GRAD.ontime} />
      </div>

      {/* not timed in (left) + period picker (right) */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        {singleDay ? (
          <div className={`${t.card} rounded-2xl border p-5`} style={t.shadow}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl text-white shadow-lg" style={{ background: missing.length ? grad('#fb7185', '#fb923c') : grad('#34d399', '#059669') }}>
                  {missing.length ? <Users size={19} /> : <CheckCircle2 size={19} />}
                </span>
                <div>
                  <h4 className={`text-sm font-bold ${t.strong}`}>
                    {missing.length ? `Haven’t timed in yet · ${missing.length}` : 'Everyone has timed in'}
                  </h4>
                  <p className={`text-xs ${t.muted}`}>Tap a name to see that employee’s attendance.</p>
                </div>
              </div>
              <div className="w-full sm:w-60">
                <div className={`mb-1 flex justify-between text-xs font-semibold ${t.muted}`}>
                  <span>Timed in</span>
                  <span className={t.strong}>{checkedIn} of {totalStaff} · {checkedPct}%</span>
                </div>
                <div className={`h-2 overflow-hidden rounded-full ${dark ? 'bg-slate-800' : 'bg-purple-100'}`}>
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${checkedPct}%`, background: grad('#34d399', '#14b8a6') }} />
                </div>
                {onDutyNow > 0 && <p className="mt-1.5 text-xs font-semibold" style={{ color: PILL.DUTY.fg }}>{onDutyNow} on duty right now</p>}
              </div>
            </div>

            {missing.length > 0 && (
              <>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {[['ALL', 'All', missing.length], ...roleGroups.map(([k, n]) => [k, roleLabel(k), n])].map(([k, label, n]) => (
                    <button key={k} onClick={() => setRoleTab(k)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${t.chip(roleTab === k)}`} style={chipStyle(roleTab === k)}>
                      {label}
                      <span className={`rounded-full px-1.5 text-[10px] ${roleTab === k ? 'bg-white/25' : dark ? 'bg-slate-700' : 'bg-purple-100 text-purple-700'}`}>{n}</span>
                    </button>
                  ))}
                  <div className="relative ml-auto w-full sm:w-52">
                    <Search size={13} className={`absolute left-3 top-1/2 -translate-y-1/2 ${t.muted}`} />
                    <input value={missingSearch} onChange={(e) => setMissingSearch(e.target.value)} placeholder="Find a name…" style={{ paddingLeft: 32 }} className={`${t.input} w-full`} />
                  </div>
                </div>

                <div className={`mt-4 max-h-[330px] overflow-y-auto rounded-xl border ${t.line}`}>
                  {missingShown.length === 0 ? (
                    <p className={`py-8 text-center text-xs ${t.muted}`}>No one matches.</p>
                  ) : (
                    <ul className="grid md:grid-cols-2">
                      {missingShown.map((p) => (
                        <li key={p.user} className={`border-b ${t.line}`}>
                          <button
                            onClick={() => openEmployee({ id: p.user, name: p.full_name, username: p.username, role: p.role })}
                            className={`group flex w-full items-center gap-3 px-3 py-2.5 text-left transition ${t.hover}`}
                          >
                            <Avatar name={p.full_name} role={p.role} size={38} />
                            <span className="min-w-0 flex-1">
                              <span className={`block truncate text-sm font-semibold ${t.strong}`}>{p.full_name}</span>
                              <span className={`block truncate text-xs ${t.muted}`}>{roleLabel(p.role)}</span>
                            </span>
                            <ChevronRight size={16} className={`${t.muted} transition group-hover:translate-x-0.5`} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <p className={`mt-2 text-xs ${t.muted}`}>Showing {missingShown.length} of {missing.length}</p>
              </>
            )}
          </div>
        ) : (
          <div className={`${t.card} rounded-2xl border p-5`} style={t.shadow}>
            <h4 className={`text-sm font-bold ${t.strong}`}>Status breakdown</h4>
            <p className={`text-xs ${t.muted}`}>{rangeLabel}. Pick “Today” to see who hasn’t timed in yet.</p>
            {(() => {
              const half = Math.max(0, (s.records || 0) - s.present - s.late - s.absent);
              const seg = [['present', 'On time', s.present], ['late', 'Late', s.late], ['absent', 'Absent', s.absent], ['half', 'Half day', half]].filter((x) => x[0] === 'present' || x[0] === 'late' || x[2] > 0);
              const sum = seg.reduce((a, x) => a + x[2], 0) || 1;
              return (
                <>
                  <div className={`mt-5 flex h-4 overflow-hidden rounded-full ${dark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                    {seg.map(([k, , v]) => (v ? <div key={k} style={{ width: `${(v / sum) * 100}%`, background: BAR[k] }} /> : null))}
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {seg.map(([k, label, v]) => (
                      <div key={k} className={`${t.soft} rounded-xl p-3`}>
                        <p className={`flex items-center gap-1.5 text-xs font-semibold ${t.muted}`}><span className="h-2 w-2 rounded-full" style={{ background: BAR[k] }} /> {label}</p>
                        <p className={`mt-1 text-2xl font-black tabular-nums ${t.strong}`}>{v}</p>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {/* ---- period picker: year shortcut + months + quick ranges ---- */}
        <div className={`${t.card} overflow-hidden rounded-2xl border`} style={t.shadow}>
          <div className="px-5 py-4 text-white" style={{ background: `linear-gradient(135deg, ${ACCENT}, #5b45c4)` }}>
            <div className="flex items-center gap-2">
              <Calendar size={15} />
              <h4 className="text-sm font-bold">Pick a period</h4>
            </div>
            <p className="mt-1 text-[11px] opacity-80">{rangeLabel}</p>
          </div>

          <div className="p-4">
            {/* year bar: arrows + clickable year */}
            <div className={`flex items-center justify-between rounded-xl px-1.5 py-1 ${t.soft}`}>
              <button
                onClick={() => (pickerView === 'years' ? setYearBase((y) => y - 12) : setPickYear((y) => y - 1))}
                className="rounded-lg p-1.5 transition hover:bg-purple-600 hover:text-white"
                aria-label="Previous"
              ><ChevronLeft size={16} /></button>
              <button
                onClick={() => setPickerView((v) => (v === 'months' ? 'years' : 'months'))}
                className={`flex items-center gap-1 rounded-lg px-3 py-1 text-base font-black transition hover:bg-purple-100/20 ${t.strong}`}
                title="Jump to a year"
              >
                {pickerView === 'years' ? `${yearBase} – ${Math.min(curYear, yearBase + 11)}` : pickYear}
                <ChevronDown size={15} className={`transition ${pickerView === 'years' ? 'rotate-180' : ''}`} style={{ color: ACCENT }} />
              </button>
              <button
                onClick={() => (pickerView === 'years'
                  ? setYearBase((y) => Math.min(curYear - 11, y + 12))
                  : setPickYear((y) => Math.min(curYear, y + 1)))}
                disabled={pickerView === 'years' ? yearBase + 12 > curYear : pickYear >= curYear}
                className="rounded-lg p-1.5 transition hover:bg-purple-600 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent"
                aria-label="Next"
              ><ChevronRight size={16} /></button>
            </div>

            {pickerView === 'years' ? (
              <div className="mt-3 grid grid-cols-3 gap-2">
                {Array.from({ length: 12 }, (_, i) => yearBase + i).filter((y) => y <= curYear).map((y) => {
                  const active = y === pickYear;
                  return (
                    <button
                      key={y}
                      onClick={() => { setPickYear(y); setPickerView('months'); }}
                      className={`rounded-xl border py-3 text-sm font-bold transition hover:-translate-y-0.5 ${t.chip(active)}`}
                      style={chipStyle(active)}
                    >
                      {y}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-3 gap-2">
                {MONTHS.map((m, i) => {
                  const n = i + 1;
                  const future = pickYear === curYear && n > curMonth;
                  const active = preset === 'pick' && pickMonth === n && range.from.startsWith(String(pickYear));
                  const isNow = pickYear === curYear && n === curMonth;
                  return (
                    <button
                      key={m}
                      disabled={future}
                      title={`${MONTHS_FULL[i]} ${pickYear}`}
                      onClick={() => applyMonth(n)}
                      className={`relative rounded-xl border py-3 text-sm font-bold transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:translate-y-0 ${t.chip(active)}`}
                      style={chipStyle(active)}
                    >
                      {m}
                      {isNow && <span className={`absolute right-2 top-2 h-1.5 w-1.5 rounded-full ${active ? 'bg-amber-300' : 'bg-purple-500'}`} />}
                    </button>
                  );
                })}
              </div>
            )}

            <p className={`mb-2 mt-4 text-[11px] font-bold uppercase tracking-wide ${t.muted}`}>Quick ranges</p>
            <div className="grid grid-cols-2 gap-2">
              {QUICK.map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => applyPreset(k)}
                  className={`rounded-lg border px-2 py-2 text-xs font-semibold transition hover:-translate-y-0.5 ${t.chip(preset === k)}`}
                  style={chipStyle(preset === k)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* tables */}
      <div className={`${t.card} overflow-hidden rounded-2xl border`} style={t.shadow}>
        <div className={`flex gap-1 border-b px-3 pt-3 ${t.line}`}>
          {[['logs', 'Attendance logs'], ['staff', 'Per employee']].map(([k, label]) => (
            <button key={k} onClick={() => setView(k)} className={`border-b-2 px-4 py-2.5 text-sm font-bold transition ${view === k ? '' : `border-transparent ${t.muted}`}`} style={view === k ? { borderColor: ACCENT, color: ACCENT } : undefined}>
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <label className={`flex items-center gap-2 text-xs ${t.muted}`}>
            Show
            <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} className={t.input}>
              {PER_PAGE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            entries
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {view === 'logs' && (
              <select value={tStatus} onChange={(e) => setTStatus(e.target.value)} className={t.input}>
                <option value="">All statuses</option>
                {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            )}
            <div className="relative">
              <Search size={13} className={`absolute left-3 top-1/2 -translate-y-1/2 ${t.muted}`} />
              <input value={tSearch} onChange={(e) => setTSearch(e.target.value)} placeholder="Search employee or branch…" style={{ paddingLeft: 32 }} className={`${t.input} w-60`} />
              {tSearch && <button onClick={() => setTSearch('')} className={`absolute right-2 top-1/2 -translate-y-1/2 ${t.muted}`} aria-label="Clear search"><X size={13} /></button>}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          {view === 'logs' ? (
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className={`text-left text-xs ${t.muted} ${t.soft}`}>
                  {['Date', 'Employee', 'Branch', 'Time in', 'Time out', 'Hours', 'Status', ''].map((h) => <th key={h} className="px-4 py-3 font-bold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {loading && [0, 1, 2].map((i) => <tr key={i}><td colSpan={8} className="px-4 py-2"><div className={`h-10 animate-pulse rounded-lg ${dark ? 'bg-slate-800' : 'bg-slate-100'}`} /></td></tr>)}
                {!loading && pageRows.length === 0 && <tr><td colSpan={8} className={`px-4 py-12 text-center ${t.muted}`}>No attendance records for this filter.</td></tr>}
                {!loading && pageRows.map((r) => (
                  <tr
                    key={r.id}
                    {...rowOpen({ id: r.user, name: r.full_name, username: r.user_name, branch: r.branch_name })}
                    className={`cursor-pointer border-t transition ${t.line} ${t.hover}`}
                  >
                    <td className={`whitespace-nowrap px-4 py-3 ${t.strong}`}>{fmtDate(r.date)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={r.full_name} role={roleMap[r.user]} size={34} />
                        <div>
                          <p className={`font-semibold ${t.strong}`}>{r.full_name}</p>
                          <p className={`text-xs ${t.muted}`}>@{r.user_name}</p>
                        </div>
                      </div>
                    </td>
                    <td className={`px-4 py-3 ${t.muted}`}>{r.branch_name}</td>
                    <td className={`px-4 py-3 font-medium ${t.text}`}>{fmtTime(r.time_in)}</td>
                    <td className={`px-4 py-3 font-medium ${t.text}`}><TimeOutCell r={r} todayIso={todayIso} t={t} /></td>
                    <td className={`px-4 py-3 tabular-nums ${t.text}`}>{Number(r.hours_worked || 0) ? `${Number(r.hours_worked).toFixed(2)} h` : '—'}</td>
                    <td className="px-4 py-3"><Pill tone={r.status}>{STATUS_LABEL[r.status] || r.status}</Pill></td>
                    <td className="px-4 py-3 text-right"><ChevronRight size={16} className={`inline ${t.muted}`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className={`text-left text-xs ${t.muted} ${t.soft}`}>
                  {['Employee', 'Days', 'On time', 'Late', 'Hours', 'On-time rate', 'Mix', ''].map((h) => <th key={h} className="px-4 py-3 font-bold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {loading && [0, 1, 2].map((i) => <tr key={i}><td colSpan={8} className="px-4 py-2"><div className={`h-10 animate-pulse rounded-lg ${dark ? 'bg-slate-800' : 'bg-slate-100'}`} /></td></tr>)}
                {!loading && pageRows.length === 0 && <tr><td colSpan={8} className={`px-4 py-12 text-center ${t.muted}`}>No data for this filter.</td></tr>}
                {!loading && pageRows.map((p) => {
                  const total = (p.present || 0) + (p.late || 0) + (p.absent || 0) + (p.half_day || 0) || 1;
                  const seg = [['present', p.present], ['late', p.late], ['absent', p.absent], ['half', p.half_day]];
                  return (
                    <tr key={p.user} {...rowOpen({ id: p.user, name: p.full_name, username: p.username, role: p.role })} className={`cursor-pointer border-t transition ${t.line} ${t.hover}`}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={p.full_name} role={p.role || roleMap[p.user]} size={34} />
                          <div>
                            <p className={`font-semibold ${t.strong}`}>{p.full_name}</p>
                            <p className={`text-xs ${t.muted}`}>@{p.username}</p>
                          </div>
                        </div>
                      </td>
                      <td className={`px-4 py-3 ${t.text}`}>{p.days}</td>
                      <td className="px-4 py-3 font-semibold" style={{ color: PILL.PRESENT.fg }}>{p.present}</td>
                      <td className="px-4 py-3 font-semibold" style={{ color: PILL.LATE.fg }}>{p.late}</td>
                      <td className={`px-4 py-3 tabular-nums ${t.text}`}>{Number(p.hours || 0).toFixed(1)}</td>
                      <td className={`px-4 py-3 font-semibold ${t.strong}`}>{p.on_time_rate == null ? '—' : `${p.on_time_rate}%`}</td>
                      <td className="px-4 py-3">
                        <div className={`flex h-2 w-28 overflow-hidden rounded-full ${dark ? 'bg-slate-700' : 'bg-slate-100'}`}>
                          {seg.map(([k, v]) => (v ? <div key={k} style={{ width: `${(v / total) * 100}%`, background: BAR[k] }} /> : null))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right"><ChevronRight size={16} className={`inline ${t.muted}`} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <Footer t={t} total={activeRows.length} page={curPage} perPage={perPage} onPage={setPage} />
        <p className={`flex items-center gap-1.5 border-t px-4 py-3 text-xs ${t.muted} ${t.line}`}>
          <Lock size={12} /> View only. Employees record their own time in and out. Click a row to open that employee.
        </p>
        {data.truncated && <p className={`px-4 pb-3 text-xs ${t.muted}`}>Showing the first 2,000 records. Narrow the dates or export a smaller range.</p>}
      </div>
    </div>
  );
}