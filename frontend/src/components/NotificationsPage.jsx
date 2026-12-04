import { useState } from 'react';
import { useNotifications } from '../utils/useNotifications';
import { ArrowLeft, CheckCheck } from 'lucide-react';

export default function NotificationsPage({ isDarkMode, onBack }) {
  const { notifications, unread, markRead, markAllRead } = useNotifications();
  const [filter, setFilter] = useState('all');
  
  const shown = filter === 'unread' ? notifications.filter(n => !n.is_read) : notifications;

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <button onClick={onBack} className={`p-2 rounded-lg ${isDarkMode ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
          <ArrowLeft size={20} />
        </button>
        <h1 className={`text-2xl font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>Notifications</h1>
        <button onClick={markAllRead} className="ml-auto px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm rounded-lg flex items-center gap-2">
          <CheckCheck size={16} /> Mark all read
        </button>
      </div>

      <div className="flex gap-2">
        {['all', 'unread'].map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-4 py-1.5 rounded-lg text-sm font-medium ${
              filter === f ? 'bg-purple-600 text-white' : `${isDarkMode ? 'bg-slate-800 text-gray-300' : 'bg-gray-100 text-gray-600'}`
            }`}>
            {f === 'all' ? 'All' : `Unread (${unread})`}
          </button>
        ))}
      </div>

      <div className={`rounded-xl border ${isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'} divide-y ${isDarkMode ? 'divide-slate-700' : 'divide-gray-100'}`}>
        {shown.length === 0 && <p className="p-8 text-center text-gray-500">No notifications found.</p>}
        {shown.map(n => (
          <div key={n.id} className={`p-4 flex items-start gap-4 ${!n.is_read ? 'bg-purple-500/5' : ''}`}>
            <span className={`mt-2 w-2.5 h-2.5 rounded-full shrink-0 ${!n.is_read ? 'bg-purple-500' : 'bg-transparent'}`} />
            <div className="flex-1">
              <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>{n.title}</p>
              {n.message && <p className="text-gray-400 text-sm mt-1">{n.message}</p>}
              <p className="text-gray-500 text-xs mt-2">
                {new Date(n.created_at).toLocaleString()}
                {n.branch_name && ` • ${n.branch_name}`}
              </p>
            </div>
            {!n.is_read && (
              <button onClick={() => markRead(n.id)} className="text-xs text-purple-600 hover:text-purple-400 font-semibold">
                Mark read
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}