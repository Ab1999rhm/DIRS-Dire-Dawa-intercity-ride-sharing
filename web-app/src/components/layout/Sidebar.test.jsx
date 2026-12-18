import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from './Sidebar';
import { adminAPI, notificationsAPI } from '../../services/api';

let mockNotifications = [];

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { firstName: 'Admin', lastName: 'User' },
    logout: jest.fn(),
    notifications: mockNotifications
  })
}));

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({ t: key => key })
}));

jest.mock('../../services/api', () => ({
  adminAPI: { getSidebarStats: jest.fn().mockResolvedValue({ data: {} }) },
  notificationsAPI: { get: jest.fn() }
}));

describe('Sidebar notification badges', () => {
  let container;
  let root;

  beforeEach(() => {
    mockNotifications = [];
    adminAPI.getSidebarStats.mockResolvedValue({ data: {} });
    notificationsAPI.get.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('counts only unread notifications and refreshes when notifications change', async () => {
    notificationsAPI.get
      .mockResolvedValueOnce({
        data: {
          notifications: [
            { type: 'driver_verification' },
            { type: 'vehicle_review' },
            { type: 'driver_update' },
            { type: 'ticket_assigned' }
          ]
        }
      })
      .mockResolvedValueOnce({ data: { notifications: [] } });

    await act(async () => {
      root.render(<MemoryRouter><Sidebar /></MemoryRouter>);
      await Promise.resolve();
    });

    expect(notificationsAPI.get).toHaveBeenCalledWith({ unreadOnly: true, limit: 100 });
    expect(adminAPI.getSidebarStats).toHaveBeenCalledTimes(1);
    expect(container.querySelector('a[href="/admin/driver-management"] .sidebar-link-badge')?.textContent).toBe('4');
    expect(container.querySelector('a[href="/admin/support"]')).toBeNull();
    expect(container.querySelector('a[href="/admin/promos"]')).toBeNull();

    mockNotifications = [{ _id: 'read-notification', isRead: true }];
    await act(async () => {
      root.render(<MemoryRouter><Sidebar /></MemoryRouter>);
      await Promise.resolve();
    });

    expect(notificationsAPI.get).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.sidebar-link-badge')).toBeNull();
  });
});
