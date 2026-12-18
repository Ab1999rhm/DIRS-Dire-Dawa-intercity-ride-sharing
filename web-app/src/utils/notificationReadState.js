export const markNotificationRead = (notifications, notificationId) => (
  notifications.map(notification => (
    notification._id === notificationId
      ? { ...notification, isRead: true }
      : notification
  ))
);

export const markAllNotificationsRead = (notifications) => (
  notifications.map(notification => ({ ...notification, isRead: true }))
);
