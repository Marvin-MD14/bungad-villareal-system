import { useEffect, useRef, useState } from 'react';
import { Search, Plus, X, Loader2, Star, Gift, Phone } from 'lucide-react';
import { api } from '../utils/api';
import CustomerTierBadge from './CustomerTierBadge';

const records = (res) => (Array.isArray(res.data) ? res.data : res.data.results || []);
const nameOf = (c) => c.full_name || `${c.first_name || ''} ${c.last_name || ''}`.trim();
const pts = (n) => Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 });

/**
 * Customer picker for the POS.
 *
 *  [ search box ........................ ] [Search] [+]
 *
 *  - Returning customer: type a name / phone / email, press Enter or Search,
 *    pick the row. (Also searches by itself after 2+ characters.)
 *  - First-time customer: press [+] to open the customer form; whatever was
 *    typed in the box is handed over so the cashier does not retype the name.
 *  - Once picked, the box is replaced by a card with tier, points and rewards.
 *
 * Searching is done by the server (/clients/search/), not by filtering a
 * pre-loaded list, so it keeps working once the business has more than one
 * page of customers.
 */
export default function CustomerSearchBar({ customer, onSelect, onClear, onAddNew, isDarkMode }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const seq = useRef(0); // ignore out-of-order responses

  const input = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700';

  const runSearch = async (text) => {
    const q = text.trim();
    if (!q) {
      setResults([]);
      setSearched(false);
      return;
    }
    const mine = ++seq.current;
    setBusy(true);
    try {
      const res = await api.get('/clients/search/', { params: { q } });
      if (mine !== seq.current) return;
      setResults(records(res).slice(0, 10));
      setSearched(true);
      setOpen(true);
    } catch {
      if (mine === seq.current) {
        setResults([]);
        setSearched(true);
      }
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  };

  // search-as-you-type, debounced
  useEffect(() => {
    if (customer) return undefined;
    if (query.trim().length < 2) {
      setResults([]);
      setSearched(false);
      return undefined;
    }
    const t = setTimeout(() => runSearch(query), 300);
    return () => clearTimeout(t);
  }, [query, customer]);

  const pick = (c) => {
    setOpen(false);
    setQuery('');
    setResults([]);
    setSearched(false);
    onSelect(c);
  };

  // ---------- selected customer card ----------
  if (customer) {
    const next = customer.next_tier_info;
    return (
      <div className={`rounded-xl border p-3 mb-2 shrink-0 ${isDarkMode ? 'bg-slate-700/50 border-slate-600' : 'bg-cyan-50/60 border-cyan-200'}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className={`text-sm font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>{nameOf(customer)}</p>
            {customer.phone_number && (
              <p className="text-[11px] text-slate-500 flex items-center gap-1"><Phone size={10} /> {customer.phone_number}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <CustomerTierBadge tier={customer.loyalty_tier || 'BRONZE'} size="md" />
            <button type="button" onClick={onClear} title="Change customer / Walk-in"
              className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-500/10">
              <X size={14} />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 mt-2 text-center">
          <div className={`rounded-lg py-1.5 ${isDarkMode ? 'bg-slate-800' : 'bg-white'}`}>
            <p className="text-[9px] uppercase font-bold text-slate-500 flex items-center justify-center gap-1"><Star size={9} /> Points</p>
            <p className="text-sm font-extrabold text-amber-500">{pts(customer.loyalty_points)}</p>
          </div>
          <div className={`rounded-lg py-1.5 ${isDarkMode ? 'bg-slate-800' : 'bg-white'}`}>
            <p className="text-[9px] uppercase font-bold text-slate-500 flex items-center justify-center gap-1"><Gift size={9} /> Rewards</p>
            <p className="text-sm font-extrabold text-emerald-500">
              {Number(customer.available_rewards_count || 0) + Number(customer.free_items_available || 0)}
            </p>
          </div>
          <div className={`rounded-lg py-1.5 ${isDarkMode ? 'bg-slate-800' : 'bg-white'}`}>
            <p className="text-[9px] uppercase font-bold text-slate-500">Total spent</p>
            <p className="text-sm font-extrabold text-cyan-600">₱{pts(customer.total_spent)}</p>
          </div>
        </div>
        {next?.next_tier && (
          <p className="text-[10px] text-slate-500 mt-1.5 text-center">
            ₱{pts(next.remaining_to_next)} more to reach {next.next_tier}
          </p>
        )}
      </div>
    );
  }

  // ---------- search row ----------
  return (
    <div className="relative mb-2 shrink-0">
      <div className="flex gap-1">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 z-10" />
          <input
            type="text"
            value={query}
            placeholder="Search customer — name, phone or email (blank = Walk-in)"
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); runSearch(query); }
            }}
            className={`${input} w-full pl-8 pr-7 rounded-lg border p-2 text-xs outline-none focus:border-cyan-500`}
          />
          {query && (
            <button type="button" onClick={() => { setQuery(''); setResults([]); setSearched(false); }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 z-10">
              <X size={13} />
            </button>
          )}
        </div>
        <button type="button" onClick={() => runSearch(query)} disabled={!query.trim() || busy}
          className="px-3 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-40">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Search
        </button>
        <button type="button" onClick={() => onAddNew(query.trim())} title="New customer"
          className="w-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center">
          <Plus size={16} />
        </button>
      </div>

      {open && searched && query.trim().length > 0 && (
        <div className={`absolute left-0 right-0 top-full mt-1 z-30 max-h-60 overflow-y-auto rounded-lg border shadow-xl ${isDarkMode ? 'bg-slate-800 border-slate-600' : 'bg-white border-slate-200'}`}>
          {results.length === 0 ? (
            <div className="px-3 py-3 text-[11px] text-slate-500">
              No customer found. New customer?{' '}
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onAddNew(query.trim())}
                className="font-bold text-emerald-600 underline">
                + Add &quot;{query.trim()}&quot;
              </button>
            </div>
          ) : (
            results.map((c) => (
              <button key={c.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}
                className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 ${isDarkMode ? 'hover:bg-slate-700' : 'hover:bg-cyan-50'}`}>
                <span className="min-w-0">
                  <span className="font-semibold block truncate">{nameOf(c)}</span>
                  <span className="text-[10px] text-slate-400">{c.phone_number || c.email || ''}</span>
                </span>
                <span className="text-[10px] text-amber-500 font-bold shrink-0">
                  {c.loyalty_tier && c.loyalty_tier !== 'BRONZE' ? `${c.loyalty_tier} · ` : ''}{pts(c.loyalty_points)} pts
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}