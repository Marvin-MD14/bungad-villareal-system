import { useState, useEffect, useCallback } from 'react';
import { notificationsApi } from '../api/notifications';

export function useNotifications({ pollMs = 30000 } = {}) {
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [list, count] = await Promise.all([
        notificationsApi.list({ page_size: 20 }),
        notificationsApi.unreadCount(),
      ]);
      const items = Array.isArray(list) ? list : (list.results || []);
      setNotifications(items);
      setUnread(count);
    } catch (e) {
      console.error('Notification poll failed', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, pollMs);
    return () => clearInterval(t);
  }, [refresh, pollMs]);

  const markRead = async (id) => {
    await notificationsApi.markRead(id);
    setNotifications(prev =>
      prev.map(n => (n.id === id ? { ...n, is_read: true } : n)));
    setUnread(u => Math.max(0, u - 1));
  };

  const markAllRead = async () => {
    await notificationsApi.markAllRead();
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    setUnread(0);
  };

  return { notifications, unread, loading, refresh, markRead, markAllRead };
}