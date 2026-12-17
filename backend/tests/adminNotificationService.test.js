const User = require('../src/models/User');
const logger = require('../src/config/logger');
const { createNotification } = require('../src/services/notificationService');
const notifyAdmins = require('../src/services/adminNotificationService');

jest.mock('../src/models/User', () => ({ find: jest.fn() }));
jest.mock('../src/config/logger', () => ({ warn: jest.fn() }));
jest.mock('../src/services/notificationService', () => ({ createNotification: jest.fn() }));

describe('adminNotificationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates an in-app notification for each admin', async () => {
    const admins = [{ _id: 'admin-1' }, { _id: 'admin-2' }];
    const query = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(admins)
    };
    User.find.mockReturnValue(query);

    await notifyAdmins({
      type: 'withdrawal_requested',
      title: 'Withdrawal pending',
      message: 'A withdrawal needs review',
      data: { withdrawalId: 'withdrawal-1' }
    });

    expect(User.find).toHaveBeenCalledWith({ role: 'admin' });
    expect(createNotification).toHaveBeenCalledTimes(2);
    expect(createNotification).toHaveBeenCalledWith(
      'admin-1',
      'withdrawal_requested',
      'Withdrawal pending',
      'A withdrawal needs review',
      { withdrawalId: 'withdrawal-1' },
      'in_app'
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs lookup failures without failing the user action', async () => {
    User.find.mockImplementation(() => {
      throw new Error('database unavailable');
    });

    await expect(notifyAdmins({ type: 'withdrawal_requested', title: 'Pending', message: 'Review' }))
      .resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Failed to create admin notifications', {
      type: 'withdrawal_requested',
      error: 'database unavailable'
    });
  });
});
