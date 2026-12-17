const ADMIN_MANAGEMENT_CATEGORIES = [
  'approvals',
  'drivers',
  'profile-review',
  'performance',
  'financial',
  'support',
  'messages',
  'analytics'
];

export const getAdminNotificationCategory = (notification = {}) => {
  const type = String(notification.type || '').toLowerCase();
  const role = String(notification.data?.role || '').toLowerCase();

  if (type === 'profile_change_review') {
    return role === 'passenger' ? 'passengers' : 'profile-review';
  }
  if (/vehicle|assignment_pending|driver_registration_pending|verification_pending|driver_verification/.test(type)) {
    return 'approvals';
  }
  if (/chat|message/.test(type)) return 'messages';
  if (/ticket|support|dispute|lost_item|driver_issue/.test(type)) return 'support';
  if (/withdrawal|payment|payout|wallet|refund|transaction|fraud/.test(type)) return 'financial';
  if (/performance|rating|trip_delay|driver_overdue|speed_violation|location_jump/.test(type)) {
    return 'performance';
  }
  if (/analytics|report/.test(type)) return 'analytics';
  if (/sos|emergency|safety|incident/.test(type)) return 'safety';
  if (/driver|verification/.test(type)) return 'drivers';
  if (/trip|ride|booking/.test(type)) return 'trips';
  if (/announcement|broadcast|content/.test(type)) return 'content';
  return null;
};

export const getAdminNotificationCounts = (notifications = []) => {
  const counts = {};
  notifications.forEach((notification) => {
    if (notification.isRead) return;
    const category = getAdminNotificationCategory(notification);
    if (category) counts[category] = (counts[category] || 0) + 1;
  });
  return counts;
};

export const getAdminSidebarNotificationCounts = (notifications = []) => {
  const categories = getAdminNotificationCounts(notifications);
  const managementCount = ADMIN_MANAGEMENT_CATEGORIES.reduce(
    (total, category) => total + (categories[category] || 0),
    0
  );

  return {
    '/admin/driver-management': managementCount,
    '/admin/passenger-management': categories.passengers || 0,
    '/admin/support': (categories.support || 0) + (categories.messages || 0),
    '/admin/analytics': categories.analytics || 0,
    '/admin/safety': categories.safety || 0,
    '/admin/trip-management': categories.trips || 0,
    '/admin/content': categories.content || 0
  };
};
