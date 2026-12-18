import { markNotificationRead, markAllNotificationsRead } from './notificationReadState';

describe('notification read state', () => {
  test('marks only the selected notification as read', () => {
    const result = markNotificationRead([
      { _id: 'one', isRead: false },
      { _id: 'two', isRead: false }
    ], 'one');

    expect(result).toEqual([
      { _id: 'one', isRead: true },
      { _id: 'two', isRead: false }
    ]);
  });

  test('marks every notification as read', () => {
    expect(markAllNotificationsRead([
      { _id: 'one', isRead: false },
      { _id: 'two', isRead: false }
    ])).toEqual([
      { _id: 'one', isRead: true },
      { _id: 'two', isRead: true }
    ]);
  });
});
