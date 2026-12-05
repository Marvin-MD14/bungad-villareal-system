import { useState } from 'react';
import { useNotifications } from '../hooks/useNotifications';

export default function NotificationsPage() {
  const { notifications, unread, markRead, markAllRead } = useNotifications();
  const [filter, setFilter] = useState('all');
  const shown = filter === 'unread'
    ? notifications.filter(n => !n.is_read)
    : notifications;

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-white">Notifications</h1>
        <button onClick={markAllRead}
                className="px-4 py-2 bg-violet-600 hover:bg-violet-700
                           text-white text-sm rounded-lg">
          Mark all read
        </button>
      </div>

      <div className="flex gap-2 mb-4">
        {['all', 'unread'].map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-4 py-1.5 rounded-lg text-sm ${
              filter === f ? 'bg-violet-600 text-white' : 'bg-white/5 text-gray-300'
            }`}>
            {f === 'all' ? 'All' : `Unread (${unread})`}
          </button>
        ))}
      </div>

      <div className="bg-[#1a1c2e] rounded-xl border border-white/10 divide-y divide-white/5">
        {shown.length === 0 && (
          <p className="p-8 text-center text-gray-500">No notifications.</p>
        )}
        {shown.map(n => (
          <div key={n.id}
            className={`p-4 flex items-start gap-3 ${!n.is_read ? 'bg-violet-500/5' : ''}`}>
            <span className={`mt-2 w-2 h-2 rounded-full ${
              !n.is_read ? 'bg-violet-400' : 'bg-transparent'}`} />
            <div className="flex-1">
              <p className="text-white font-medium">{n.title}</p>
              {n.message && <p className="text-gray-400 text-sm mt-0.5">{n.message}</p>}
              <p className="text-gray-500 text-xs mt-1">
                {new Date(n.created_at).toLocaleString()}
                {n.branch_name && ` • ${n.branch_name}`}
              </p>
            </div>
            {!n.is_read && (
              <button onClick={() => markRead(n.id)}
                className="text-xs text-violet-400 hover:text-violet-300">
                Mark read
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}