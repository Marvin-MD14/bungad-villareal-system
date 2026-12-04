import { api } from './api'; // Yung existing axios instance mo

export const notificationsApi = {
  list: (params = {}) =>
    api.get('/notifications/', { params }).then(r => r.data),
  unreadCount: () =>
    api.get('/notifications/unread_count/').then(r => r.data.unread),
  markRead: (id) => api.post(`/notifications/${id}/mark_read/`),
  markAllRead: () => api.post('/notifications/mark_all_read/'),
};