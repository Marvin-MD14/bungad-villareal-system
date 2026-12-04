import { useEffect, useState, useMemo } from 'react';
import { Search, UserPlus, Building2, ChevronLeft, ChevronRight, Users } from 'lucide-react';
import { api } from '../utils/api';
import BusinessPicker from './BusinessPicker';
import { getGrantedBusinesses, COMPANY_WIDE_ROLES } from '../utils/session';

const records = (response) => response.data.results || response.data;

// COMPANY_WIDE_ROLES imported from session.js (single source of truth)

export default function ClientsPage({ isDarkMode = false, readOnly = false, currentUserRoleCode = '', activeBusinessName, activeBusiness, isCompanyWideUser = false }) {
  const [clients, setClients] = useState([]);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ first_name: '', last_name: '', phone_number: '', email: '', address: '', business: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  
  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Determine if user is company-wide role (needs to select business explicitly)
  const isCompanyWide = COMPANY_WIDE_ROLES.has(String(currentUserRoleCode || '').toUpperCase());
  const grantedBusinesses = useMemo(() => getGrantedBusinesses(), []);

  // Auto-set business for non-company-wide roles (they get their business stamped by backend)
  useEffect(() => {
    if (!isCompanyWide && grantedBusinesses.length === 1 && !form.business) {
      setForm((prev) => ({ ...prev, business: String(grantedBusinesses[0].id) }));
    }
  }, [isCompanyWide, grantedBusinesses, form.business]);

  const loadClients = async (query = '') => {
    setLoading(true);
    try {
      const response = await api.get(query ? `/clients/search/?q=${encodeURIComponent(query)}` : '/clients/');
      setClients(records(response));
      setCurrentPage(1); // Reset to page 1 on new search/load
    } catch (error) {
      setMessage(error.response?.data?.detail || 'Unable to load clients.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClients();
  }, []);

  const saveClient = async (event) => {
    event.preventDefault();
    
    // Validate business selection for company-wide roles
    if (isCompanyWide && !form.business) {
      setMessage('Please select a business for this client.');
      return;
    }
    
    setSaving(true);
    setMessage('');
    try {
      const payload = { ...form };
      // Only include business in payload if it's set (company-wide roles)
      // For scoped roles, backend auto-stamps the business
      if (!payload.business) {
        delete payload.business;
      }
      await api.post('/clients/', payload);
      setForm({ first_name: '', last_name: '', phone_number: '', email: '', address: '', business: '' });
      setMessage('Client added successfully.');
      await loadClients(search);
    } catch (error) {
      setMessage(error.response?.data?.detail || 'Unable to save client.');
    } finally {
      setSaving(false);
    }
  };

  // --- Pagination Logic ---
  const totalPages = Math.ceil(clients.length / pageSize);
  const indexOfLastItem = currentPage * pageSize;
  const indexOfFirstItem = indexOfLastItem - pageSize;
  const currentClients = clients.slice(indexOfFirstItem, indexOfLastItem);

  const handlePageChange = (page) => {
    if (page >= 1 && page <= totalPages) {
      setCurrentPage(page);
    }
  };

  // Generate page numbers for pagination buttons
  const getPageNumbers = () => {
    const pages = [];
    for (let i = 1; i <= totalPages; i++) {
        // Show first, last, and pages around current
        if (i === 1 || i === totalPages || (i >= currentPage - 1 && i <= currentPage + 1)) {
            pages.push(i);
        } else if (pages[pages.length - 1] !== '...') {
            pages.push('...');
        }
    }
    return pages;
  };

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200';
  const input = isDarkMode ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-slate-200 text-slate-700';
  const textMuted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const tableHeader = isDarkMode ? 'bg-slate-700/50 text-slate-300' : 'bg-slate-50 text-slate-600';

  return (
    <div className="space-y-6">
      {activeBusinessName && (
        <div className={`flex items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg mb-3 ${isDarkMode ? "bg-slate-700 text-slate-300" : "bg-purple-50 text-purple-800"}`}>
          <div className="flex items-center gap-2">
            <Building2 size={13} className="text-purple-600 shrink-0" />
            <span>Showing data for <strong>{activeBusinessName}</strong></span>
          </div>
          {isCompanyWide && (
            <span className="text-[10px] font-bold text-purple-500 uppercase tracking-wide">Company-wide view</span>
          )}
        </div>
      )}

      <div className="flex items-center justify-between">
        <div>
            <h3 className={`text-lg font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>Clients</h3>
            <p className={`text-xs ${textMuted}`}>Find customer history and register walk-in clients.</p>
        </div>
        <Users className="text-cyan-600" size={24} />
      </div>
      
      {message && <div className="rounded-lg border border-cyan-200 bg-cyan-50 px-4 py-3 text-xs text-cyan-700">{message}</div>}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* FORM SECTION */}
        {!readOnly && (
          <form onSubmit={saveClient} className={`${panel} border rounded-xl p-5 space-y-3 h-fit`}>
            <h4 className={`font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>Register Client</h4>
            
            {/* BusinessPicker for company-wide roles */}
            {isCompanyWide && (
              <BusinessPicker
                value={form.business}
                onChange={(value) => setForm({ ...form, business: value })}
                businesses={grantedBusinesses}
                isDarkMode={isDarkMode}
                label="Select the business for this client"
                placeholder="Choose a business…"
                required={true}
              />
            )}
            
            {['first_name', 'last_name', 'phone_number', 'email', 'address'].map((field) => (
                <label key={field} className={`block text-xs font-semibold capitalize ${textMuted}`}>
                    {field.replace('_', ' ')}
                    <input 
                        required={field === 'first_name' || field === 'last_name'} 
                        value={form[field]} 
                        onChange={(event) => setForm({ ...form, [field]: event.target.value })} 
                        className={`${input} mt-1 w-full rounded-lg border p-2`} 
                    />
                </label>
            ))}
            <button disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 py-2 text-sm font-semibold text-white disabled:opacity-50">
                <UserPlus size={16} />{saving ? 'Saving...' : 'Add Client'}
            </button>
          </form>
        )}

        {/* TABLE SECTION */}
        <section className={`${panel} border rounded-xl p-5 lg:col-span-2 flex flex-col`}>
          {/* Search Bar */}
          <div className="mb-4 flex gap-2">
            <input 
                value={search} 
                onChange={(event) => setSearch(event.target.value)} 
                onKeyDown={(event) => event.key === 'Enter' && loadClients(search)} 
                placeholder="Search name or phone" 
                className={`${input} w-full rounded-lg border p-2 text-sm`} 
            />
            <button onClick={() => loadClients(search)} className="rounded-lg bg-slate-700 px-4 text-white hover:bg-slate-600 transition">
                <Search size={16} />
            </button>
          </div>

          {/* Controls (Show entries) */}
          <div className="flex items-center justify-between mb-3 text-xs">
            <div className={`flex items-center gap-2 ${textMuted}`}>
                Show
                <select 
                    value={pageSize} 
                    onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
                    className={`${input} rounded-md px-2 py-1`}
                >
                    {[10, 25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                entries
            </div>
            <span className={textMuted}>{clients.length} total clients</span>
          </div>

          {/* Data Table */}
          <div className="flex-1 overflow-x-auto">
            <table className="w-full text-sm text-left">
                <thead className={`${tableHeader} uppercase text-[10px] tracking-wider`}>
                    <tr>
                        <th className="px-4 py-3 font-semibold rounded-tl-lg">Name</th>
                        <th className="px-4 py-3 font-semibold">Contact</th>
                        <th className="px-4 py-3 font-semibold text-right">Points</th>
                        <th className="px-4 py-3 font-semibold text-right rounded-tr-lg">Spent</th>
                    </tr>
                </thead>
                <tbody className={`divide-y ${isDarkMode ? 'divide-slate-700' : 'divide-slate-200'}`}>
                    {loading && (
                        <tr><td colSpan={4} className={`text-center py-8 ${textMuted}`}>Loading clients...</td></tr>
                    )}
                    {!loading && clients.length === 0 && (
                        <tr><td colSpan={4} className={`text-center py-8 ${textMuted}`}>No clients found.</td></tr>
                    )}
                    {!loading && currentClients.map((client) => (
                        <tr key={client.id} className={`hover:${isDarkMode ? 'bg-slate-700/50' : 'bg-slate-50'} transition`}>
                            <td className={`px-4 py-3 font-medium ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>
                                {client.full_name || `${client.first_name} ${client.last_name}`}
                            </td>
                            <td className={`px-4 py-3 ${textMuted}`}>
                                {client.phone_number || 'No phone'}
                                {client.email && <span className="block text-[11px] opacity-75">{client.email}</span>}
                            </td>
                            <td className={`px-4 py-3 text-right ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                                {client.loyalty_points || 0}
                            </td>
                            <td className={`px-4 py-3 text-right font-medium ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`}>
                                ₱{Number(client.total_spent || 0).toFixed(2)}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className={`mt-4 pt-3 border-t flex items-center justify-between text-xs ${isDarkMode ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-500'}`}>
            <span>
                Showing {clients.length > 0 ? indexOfFirstItem + 1 : 0} to {Math.min(indexOfLastItem, clients.length)} of {clients.length} entries
            </span>
            <div className="flex items-center gap-1">
                <button 
                    onClick={() => handlePageChange(currentPage - 1)} 
                    disabled={currentPage === 1}
                    className={`px-2 py-1 rounded flex items-center gap-1 ${currentPage === 1 ? 'opacity-50 cursor-not-allowed' : `hover:${isDarkMode ? 'bg-slate-700' : 'bg-slate-100'}`}`}
                >
                    <ChevronLeft size={14} /> Prev
                </button>
                
                {getPageNumbers().map((num, idx) => (
                    <button
                        key={idx}
                        onClick={() => num !== '...' && handlePageChange(num)}
                        disabled={num === '...'}
                        className={`px-3 py-1 rounded ${
                            currentPage === num 
                                ? 'bg-cyan-600 text-white' 
                                : num === '...' ? 'cursor-default' : `hover:${isDarkMode ? 'bg-slate-700' : 'bg-slate-100'}`
                        }`}
                    >
                        {num}
                    </button>
                ))}

                <button 
                    onClick={() => handlePageChange(currentPage + 1)} 
                    disabled={currentPage === totalPages || totalPages === 0}
                    className={`px-2 py-1 rounded flex items-center gap-1 ${currentPage === totalPages || totalPages === 0 ? 'opacity-50 cursor-not-allowed' : `hover:${isDarkMode ? 'bg-slate-700' : 'bg-slate-100'}`}`}
                >
                    Next <ChevronRight size={14} />
                </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}