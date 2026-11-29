import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Swal from 'sweetalert2';
import { Printer, Download, RefreshCw, X, Loader2, FileText } from 'lucide-react';
import { fetchAll } from '../utils/fetchAll';

// ---------------------------------------------------------------------------
// POS comments handled here:
//   * "Daily Settlement Report Generation"
//   * "Transaction History Report Generation – one file. Item – Purchase/Voided |
//      overall history with amount and total amount"
//
// Use as a page:   <ReportsPage isDarkMode={isDarkMode} />
// Use as a popup:  <ReportsPage isDarkMode={isDarkMode} onClose={() => ...} />
// ---------------------------------------------------------------------------

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n) => Number(n || 0);

const toYmd = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const today = () => toYmd(new Date());
const firstOfMonth = () => {
  const d = new Date();
  return toYmd(new Date(d.getFullYear(), d.getMonth(), 1));
};

const isVoided = (t) => t.status === 'VOIDED' || t.transaction_type === 'VOID';
const isSale = (t) => t.status === 'PAID' && t.transaction_type !== 'VOID';

// POS writes "Payment: CASH | ..." into notes. Fall back to the payments ledger.
const methodLabel = (code) => {
  const c = String(code || '').toUpperCase();
  if (c === 'CASH') return 'Cash';
  if (c === 'CARD') return 'Card';
  if (['QR', 'GCASH', 'MAYA', 'PAYMAYA'].includes(c)) return 'QR';
  return c ? c.charAt(0) + c.slice(1).toLowerCase() : 'Cash';
};
const paymentOf = (t) => {
  const m = /Payment:\s*([A-Za-z_]+)/i.exec(t.notes || '');
  if (m) return methodLabel(m[1]);
  const p = (t.payments || [])[0];
  return methodLabel(p?.method_code);
};

const businessOf = (item) => {
  const src = String(item.catalog_source || '').toUpperCase();
  if (src === 'VSS' || item.item_type === 'SERVICE') return 'VSS (Salon & Spa)';
  if (src === 'VREAL') return 'VReal (Products)';
  if (src === 'BB') return 'BB (Products)';
  return 'Other';
};

const voidReason = (t) => {
  const m = /\[VOIDED\]\s*([\s\S]*)$/.exec(t.notes || '');
  return (m && m[1].trim()) || '';
};

// ---------------------------------------------------------------------------
// Report builders -> { title, subtitle, sections: [{ heading, columns, rows, totals }] }
// The same structure feeds the screen, the print window and the CSV file.
// ---------------------------------------------------------------------------
function buildSettlement({ date, txns, expenses, shifts }) {
  const day = txns.filter((t) => toYmd(t.created_at) === date);
  const sales = day.filter(isSale);
  const voided = day.filter(isVoided);

  const gross = sales.reduce((s, t) => s + num(t.subtotal), 0);
  const net = sales.reduce((s, t) => s + num(t.total), 0);
  const discounts = Math.max(0, gross - net);
  const voidedAmt = voided.reduce((s, t) => s + num(t.total), 0);
  const dayExpenses = expenses.filter((e) => String(e.expense_date || '').slice(0, 10) === date);
  const expenseTotal = dayExpenses.reduce((s, e) => s + num(e.amount), 0);

  const byMethod = { Cash: 0, QR: 0, Card: 0 };
  sales.forEach((t) => {
    const label = paymentOf(t);
    byMethod[label] = (byMethod[label] || 0) + num(t.total);
  });

  const byBusiness = {};
  sales.forEach((t) => {
    (t.items || []).forEach((i) => {
      const key = businessOf(i);
      byBusiness[key] = byBusiness[key] || { count: 0, amount: 0 };
      byBusiness[key].count += num(i.quantity);
      byBusiness[key].amount += num(i.total);
    });
  });

  const byCashier = {};
  sales.forEach((t) => {
    const key = t.staff_name || 'Unknown';
    byCashier[key] = byCashier[key] || { count: 0, amount: 0 };
    byCashier[key].count += 1;
    byCashier[key].amount += num(t.total);
  });

  const dayShifts = shifts.filter((s) => toYmd(s.opened_at) === date);
  const openingFloat = dayShifts.reduce((s, x) => s + num(x.opening_float), 0);
  const counted = dayShifts.reduce((s, x) => s + num(x.closing_cash), 0);
  const expectedCash = openingFloat + byMethod.Cash - expenseTotal;

  const sections = [
    {
      heading: 'Summary',
      columns: ['Item', 'Amount'],
      rows: [
        ['Transactions (paid)', String(sales.length)],
        ['Gross sales', peso(gross)],
        ['Less: discounts', `-${peso(discounts)}`],
        ['NET SALES', peso(net)],
        [`Voided (${voided.length})`, peso(voidedAmt)],
        ['Expenses recorded', peso(expenseTotal)],
      ],
    },
    {
      heading: 'By Mode of Payment',
      columns: ['Mode', 'Amount'],
      rows: Object.entries(byMethod).map(([k, v]) => [k, peso(v)]),
      totals: [['Total collected', peso(Object.values(byMethod).reduce((a, b) => a + b, 0))]],
    },
    {
      heading: 'By Business (VSS / VReal)',
      columns: ['Business', 'Qty sold', 'Amount'],
      rows: Object.entries(byBusiness).map(([k, v]) => [k, String(v.count), peso(v.amount)]),
    },
    {
      heading: 'By Cashier',
      columns: ['Cashier', 'Transactions', 'Amount'],
      rows: Object.entries(byCashier).map(([k, v]) => [k, String(v.count), peso(v.amount)]),
    },
    {
      heading: 'Cash Reconciliation',
      columns: ['Item', 'Amount'],
      rows: [
        [dayShifts.length ? `Opening float (${dayShifts.length} shift/s)` : 'Opening float (no shift recorded)', peso(openingFloat)],
        ['Cash sales', peso(byMethod.Cash)],
        ['Less: expenses', `-${peso(expenseTotal)}`],
        ['EXPECTED CASH ON HAND', peso(expectedCash)],
        ...(dayShifts.length
          ? [
              ['Counted at closing', peso(counted)],
              ['Over / (short)', peso(counted - expectedCash)],
            ]
          : []),
      ],
    },
  ];

  if (voided.length) {
    sections.push({
      heading: 'Voided Transactions',
      columns: ['Time', 'Txn #', 'Customer', 'Amount', 'Reason'],
      rows: voided.map((t) => [
        new Date(t.created_at).toLocaleTimeString(),
        t.transaction_number,
        t.customer_name || 'Walk-in',
        peso(t.total),
        voidReason(t),
      ]),
    });
  }

  return {
    title: 'Daily Settlement Report',
    subtitle: new Date(`${date}T00:00:00`).toLocaleDateString('en-PH', { dateStyle: 'full' }),
    sections,
  };
}

function buildHistory({ from, to, statusFilter, txns }) {
  const inRange = txns
    .filter((t) => {
      const d = toYmd(t.created_at);
      return d >= from && d <= to;
    })
    .filter((t) => isSale(t) || isVoided(t))
    .filter((t) => (statusFilter === 'ALL' ? true : statusFilter === 'VOIDED' ? isVoided(t) : isSale(t)))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  const rows = [];
  inRange.forEach((t) => {
    const status = isVoided(t) ? 'Voided' : 'Purchased';
    const base = [
      new Date(t.created_at).toLocaleString(),
      t.transaction_number,
      t.customer_name || 'Walk-in',
      t.staff_name || '',
      status,
    ];
    if (!t.items || t.items.length === 0) {
      rows.push([...base, '(no items)', '', '', peso(t.total)]);
    } else {
      t.items.forEach((i) => {
        rows.push([...base, i.description || i.product_name || i.service_name || 'Item', String(i.quantity), peso(i.unit_price ?? i.price), peso(i.total)]);
      });
    }
  });

  const purchased = inRange.filter(isSale);
  const voided = inRange.filter(isVoided);
  const purchasedTotal = purchased.reduce((s, t) => s + num(t.total), 0);
  const voidedTotal = voided.reduce((s, t) => s + num(t.total), 0);

  return {
    title: 'Transaction History Report',
    subtitle: `${from} to ${to}`,
    sections: [
      {
        heading: 'Transaction History (items)',
        columns: ['Date / Time', 'Txn #', 'Customer', 'Cashier', 'Status', 'Item', 'Qty', 'Unit Price', 'Amount'],
        rows,
        totals: [
          [`Purchased (${purchased.length} transactions)`, peso(purchasedTotal)],
          [`Voided (${voided.length} transactions)`, peso(voidedTotal)],
          ['OVERALL TOTAL (purchased, net of discounts)', peso(purchasedTotal)],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function downloadCsv(report, filename) {
  const lines = [csvCell(report.title), csvCell(report.subtitle), ''];
  report.sections.forEach((s) => {
    lines.push(csvCell(s.heading));
    lines.push(s.columns.map(csvCell).join(','));
    s.rows.forEach((r) => lines.push(r.map(csvCell).join(',')));
    (s.totals || []).forEach(([label, value]) => {
      const pad = Array(Math.max(0, s.columns.length - 2)).fill('""');
      lines.push([csvCell(label), ...pad, csvCell(value)].join(','));
    });
    lines.push('');
  });
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function printReport(report) {
  const body = report.sections
    .map(
      (s) => `
      <h3>${esc(s.heading)}</h3>
      <table>
        <thead><tr>${s.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${s.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
        ${
          s.totals
            ? `<tfoot>${s.totals
                .map(([l, v]) => `<tr class="tot"><td colspan="${Math.max(1, s.columns.length - 1)}">${esc(l)}</td><td>${esc(v)}</td></tr>`)
                .join('')}</tfoot>`
            : ''
        }
      </table>`
    )
    .join('');
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) {
    Swal.fire({ icon: 'warning', title: 'Pop-up blocked', text: 'Allow pop-ups for this site to print the report.' });
    return;
  }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(report.title)}</title>
    <style>
      body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#111;margin:24px}
      h1{font-size:18px;margin:0}h2{font-size:12px;font-weight:normal;margin:2px 0 16px;color:#555}
      h3{font-size:13px;margin:18px 0 4px;border-bottom:1px solid #999;padding-bottom:2px}
      table{width:100%;border-collapse:collapse}th,td{padding:3px 6px;text-align:left;border-bottom:1px solid #ddd}
      th{background:#f3f3f3}td:last-child,th:last-child{text-align:right}
      tr.tot td{font-weight:bold;border-top:2px solid #333}
    </style></head><body>
    <h1>BUNGAD &amp; VILLAREAL — ${esc(report.title)}</h1><h2>${esc(report.subtitle)}</h2>${body}
    <script>window.onload=function(){window.print();}<\/script></body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function ReportsPage({ isDarkMode = false, onClose }) {
  const [tab, setTab] = useState('settlement'); // 'settlement' | 'history'
  const [date, setDate] = useState(today());
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(today());
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [data, setData] = useState({ txns: [], expenses: [], shifts: [] });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Needs the backend date filter; older backends ignore the params and the
      // client-side filter below still gives the right answer.
      const range = tab === 'settlement' ? { date_from: date, date_to: date } : { date_from: from, date_to: to };
      const txns = await fetchAll('/transactions/', range);
      // Expenses and shifts are nice-to-have: a role without access must not break the report.
      const [expenses, shifts] = await Promise.all([
        fetchAll('/expenses/').catch(() => []),
        fetchAll('/cashier-shifts/').catch(() => []),
      ]);
      setData({ txns, expenses, shifts });
    } catch (error) {
      Swal.fire({
        icon: 'error',
        title: 'Could not load report data',
        text: error.response?.data?.detail || 'Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }, [tab, date, from, to]);

  useEffect(() => {
    load();
  }, [load]);

  const report = useMemo(
    () =>
      tab === 'settlement'
        ? buildSettlement({ date, ...data })
        : buildHistory({ from, to, statusFilter, txns: data.txns }),
    [tab, date, from, to, statusFilter, data]
  );

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800';
  const input = isDarkMode ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-slate-200 text-slate-700';
  const th = isDarkMode ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600';
  const line = isDarkMode ? 'border-slate-700' : 'border-slate-100';

  const body = (
    <div className={`${panel} border rounded-2xl ${onClose ? 'w-full max-w-5xl max-h-[92vh] overflow-y-auto shadow-2xl' : ''}`}>
      {/* Toolbar */}
      <div className={`sticky top-0 z-10 ${panel} border-b p-4 flex flex-wrap items-center gap-3`}>
        <div className="flex items-center gap-2 mr-auto">
          <FileText size={18} className="text-cyan-600" />
          <h3 className="text-sm font-bold">Reports</h3>
        </div>

        <div className={`flex rounded-lg border overflow-hidden text-xs font-bold ${isDarkMode ? 'border-slate-600' : 'border-slate-200'}`}>
          {[['settlement', 'Daily Settlement'], ['history', 'Transaction History']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 ${tab === id ? 'bg-cyan-600 text-white' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'settlement' ? (
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className={`${input} rounded-lg border p-1.5 text-xs`} />
        ) : (
          <>
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={`${input} rounded-lg border p-1.5 text-xs`} />
            <span className="text-xs text-slate-400">to</span>
            <input type="date" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} className={`${input} rounded-lg border p-1.5 text-xs`} />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${input} rounded-lg border p-1.5 text-xs`}>
              <option value="ALL">Purchased + Voided</option>
              <option value="PAID">Purchased only</option>
              <option value="VOIDED">Voided only</option>
            </select>
          </>
        )}

        <button type="button" onClick={load} title="Reload data" className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600">
          <RefreshCw size={14} />
        </button>
        <button
          type="button"
          onClick={() => downloadCsv(report, `${tab === 'settlement' ? `daily-settlement-${date}` : `transaction-history-${from}_to_${to}`}.csv`)}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
        >
          <Download size={13} /> CSV
        </button>
        <button
          type="button"
          onClick={() => printReport(report)}
          className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1"
        >
          <Printer size={13} /> Print
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X size={16} />
          </button>
        )}
      </div>

      {/* Report */}
      <div className="p-4">
        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="animate-spin text-cyan-600" size={32} />
          </div>
        ) : (
          <>
            <h2 className="text-base font-bold">{report.title}</h2>
            <p className="text-xs text-slate-500 mb-4">{report.subtitle}</p>

            {report.sections.map((s) => (
              <div key={s.heading} className="mb-6">
                <h4 className="text-xs font-bold uppercase tracking-wide text-cyan-600 mb-1">{s.heading}</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr>
                        {s.columns.map((c, i) => (
                          <th key={c} className={`${th} px-2 py-1.5 font-bold ${i === s.columns.length - 1 ? 'text-right' : 'text-left'}`}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.rows.length === 0 && (
                        <tr><td colSpan={s.columns.length} className="px-2 py-4 text-center text-slate-400 italic">No records.</td></tr>
                      )}
                      {s.rows.map((r, ri) => (
                        <tr key={ri} className={`border-b ${line} ${/^(NET SALES|EXPECTED)/.test(String(r[0])) ? 'font-bold' : ''}`}>
                          {r.map((c, ci) => (
                            <td key={ci} className={`px-2 py-1.5 ${ci === r.length - 1 ? 'text-right' : ''} ${c === 'Voided' ? 'text-rose-600 font-bold' : ''}`}>{c}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {s.totals && (
                      <tfoot>
                        {s.totals.map(([label, value]) => (
                          <tr key={label} className="font-bold">
                            <td colSpan={Math.max(1, s.columns.length - 1)} className="px-2 py-1.5 text-right">{label}</td>
                            <td className="px-2 py-1.5 text-right">{value}</td>
                          </tr>
                        ))}
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );

  if (!onClose) return body;
  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[110] p-4">{body}</div>,
    document.body
  );
}