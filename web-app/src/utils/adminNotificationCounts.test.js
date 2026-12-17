import {
  getAdminNotificationCategory,
  getAdminNotificationCounts,
  getAdminSidebarNotificationCounts
} from './adminNotificationCounts';

describe('admin notification categories', () => {
  it('groups unread notifications by the matching admin section', () => {
    const notifications = [
      { type: 'vehicle_approval_pending', isRead: false },
      { type: 'profile_change_review', data: { role: 'driver' }, isRead: false },
      { type: 'withdrawal_requested', isRead: false },
      { type: 'ticket_message', isRead: false },
      { type: 'trip_delay_alert', isRead: false },
      { type: 'announcement', isRead: false },
      { type: 'withdrawal_failed', isRead: true },
      { type: 'unknown_event', isRead: false }
    ];

    expect(getAdminNotificationCounts(notifications)).toEqual({
      approvals: 1,
      'profile-review': 1,
      financial: 1,
      messages: 1,
      performance: 1,
      content: 1
    });
  });

  it('routes parent sidebar badges to the categories contained on each page', () => {
    const notifications = [
      { type: 'vehicle_assignment_pending', isRead: false },
      { type: 'payment_fraud', isRead: false },
      { type: 'ticket_assigned', isRead: false },
      { type: 'analytics_report_ready', isRead: false },
      { type: 'profile_change_review', data: { role: 'passenger' }, isRead: false }
    ];

    expect(getAdminNotificationCategory(notifications[4])).toBe('passengers');
    expect(getAdminSidebarNotificationCounts(notifications)).toEqual({
      '/admin/driver-management': 4,
      '/admin/passenger-management': 1,
      '/admin/support': 1,
      '/admin/analytics': 1,
      '/admin/safety': 0,
      '/admin/trip-management': 0,
      '/admin/content': 0
    });
  });
});
