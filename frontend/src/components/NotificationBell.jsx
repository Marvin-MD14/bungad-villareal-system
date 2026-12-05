import { useState, useRef, useEffect } from 'react';
import { Bell, CheckCheck, ExternalLink } from 'lucide-react';
import { useNotifications } from '../utils/useNotifications';
import { formatDistanceToNow } from 'date-fns';

export default function NotificationBell({ isDarkMode, setActiveTab, localAlerts = [] }) {
  const { notifications, unread, markRead, markAllRead, loading } = useNotifications();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('unread');
  const ref = useRef(null);

  useEffect(() => {
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const unreadList = notifications.filter(n => !n.is_read);
  const shown = tab === 'unread' ? unreadList : notifications;
  const totalUnread = unread + localAlerts.length;
  const hasVisibleNotifications = shown.length > 0 || localAlerts.length > 0;

  return (
    <div className="relative" ref={ref}>
      <button
        aria-label="Notifications"
        onClick={() => setOpen(o => !o)}
        className={`p-2 border ${isDarkMode ? 'border-purple-800 hover:bg-purple-900/40 text-purple-300' : 'border-purple-200 hover:bg-purple-50 text-purple-700'} rounded-xl relative transition-all`}
      >
        <Bell size={15} />
        {totalUnread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center shadow-md">
            {totalUnread > 9 ? '9+' : totalUnread}
          </span>
        )}
      </button>

      {open && (
        <div className={`absolute right-0 mt-2 w-80 max-h-[400px] ${isDarkMode ? 'bg-slate-800 border-purple-800' : 'bg-white border-purple-200'} border rounded-xl shadow-xl overflow-hidden z-50 flex flex-col`}>
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200/20">
            <h3 className={`text-xs font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>Notifications</h3>
            {unread > 0 && (
              <button onClick={markAllRead} className="text-[10px] text-purple-600 hover:text-purple-400 flex items-center gap-1">
                <CheckCheck size={12} /> Mark all read
              </button>
            )}
          </div>

          {/* Tabs */}
          <div className="flex border-b border-gray-200/20">
            {['unread', 'all'].map(t => (
              <button key={t} onClick={() => setTab(t)}
                className={`flex-1 py-2 text-[11px] font-semibold transition ${
                  tab === t ? 'text-purple-600 border-b-2 border-purple-600' : 'text-gray-400'
                }`}>
                {t === 'unread' ? `Unread (${totalUnread})` : 'All'}
              </button>
            ))}
          </div>

          {/* List */}
          <div className="overflow-y-auto flex-1">
            {tab === 'unread' || tab === 'all' ? localAlerts.map(alert => (
              <div key={`local-${alert.id}`} className={`px-4 py-3 border-b border-gray-200/10 flex items-start gap-3 ${isDarkMode ? 'bg-slate-700/30' : 'bg-orange-50/60'}`}>
                <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${alert.type === 'alert' ? 'bg-orange-500' : 'bg-purple-500'}`} />
                <div className="flex-1 min-w-0">
                  <p className={`text-xs font-semibold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>{alert.text}</p>
                  <p className="text-[9px] text-gray-500 mt-1">Dashboard alert</p>
                </div>
              </div>
            )) : null}
            {loading && !hasVisibleNotifications && <p className="p-4 text-center text-gray-500 text-xs">Loading…</p>}
            {!loading && !hasVisibleNotifications && <p className="p-6 text-center text-gray-500 text-xs">You’re all caught up 🎉</p>}
            {shown.map(n => (
              <button
                key={n.id}
                onClick={() => { if (!n.is_read) markRead(n.id); if (n.url) window.location.href = n.url; }}
                className={`w-full text-left px-4 py-3 border-b border-gray-200/10 hover:bg-gray-500/10 transition flex items-start gap-3 ${
                  !n.is_read ? 'bg-purple-500/5' : ''
                }`}
              >
                <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${!n.is_read ? 'bg-purple-500' : 'bg-transparent'}`} />
                <div className="flex-1 min-w-0">
                  <p className={`text-xs font-semibold truncate ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>{n.title}</p>
                  {n.message && <p className="text-[10px] text-gray-400 mt-0.5 line-clamp-2">{n.message}</p>}
                  <p className="text-[9px] text-gray-500 mt-1">
                    {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                    {n.branch_name && ` • ${n.branch_name}`}
                  </p>
                </div>
              </button>
            ))}
          </div>

          {/* Footer */}
          <button
            onClick={() => { setOpen(false); setActiveTab('notifications_page'); }}
            className="w-full py-2 text-[11px] text-purple-600 hover:bg-gray-500/10 flex items-center justify-center gap-2 border-t border-gray-200/20"
          >
            <ExternalLink size={12} /> View all notifications
          </button>
        </div>
      )}
    </div>
  );
}