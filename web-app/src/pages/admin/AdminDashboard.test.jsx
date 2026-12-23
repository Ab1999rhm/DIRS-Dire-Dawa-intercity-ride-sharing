import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AdminDashboard from './AdminDashboard';
import { adminAPI, notificationsAPI } from '../../services/api';

const mockRefreshAuthNotifications = jest.fn();
const mockToast = { error: jest.fn(), success: jest.fn() };

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({ t: key => key })
}));

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: jest.fn(), setTheme: jest.fn() })
}));

jest.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div data-testid="live-map">{children}</div>,
  TileLayer: () => null,
  Marker: ({ children }) => <div>{children}</div>,
  Popup: ({ children }) => <div>{children}</div>,
  Polyline: () => null,
  useMap: () => ({ setView: jest.fn(), fitBounds: jest.fn() })
}));

jest.mock('leaflet', () => ({
  divIcon: jest.fn(() => ({})),
  latLngBounds: jest.fn(() => ({}))
}));

jest.mock('../../context/AuthContext', () => {
  const React = require('react');
  return {
    useAuth: () => {
      const [unreadCount, setUnreadCount] = React.useState(1);
      return {
        user: { firstName: 'Admin' },
        sosAlert: null,
        clearSosAlert: jest.fn(),
        unreadCount,
        setUnreadCount,
        loadNotifications: mockRefreshAuthNotifications
      };
    }
  };
});

jest.mock('../../components/common/Toast', () => ({
  useToast: () => mockToast
}));

jest.mock('../../services/api', () => ({
  adminAPI: { dashboard: jest.fn() },
  sosAPI: {},
  notificationsAPI: {
    get: jest.fn(),
    markRead: jest.fn(),
    markAllRead: jest.fn()
  }
}));

describe('AdminDashboard notifications', () => {
  let container;
  let root;

  beforeEach(() => {
    jest.clearAllMocks();
    adminAPI.dashboard.mockResolvedValue({
      data: {
        stats: { sosAlerts: 0 },
        recentActivity: [],
        activeTrips: [],
        onlineDrivers: [],
        recentSOS: [],
        systemHealth: {}
      }
    });
    notificationsAPI.get.mockResolvedValue({
      data: {
        unreadCount: 1,
        notifications: [
          { _id: 'notification-1', type: 'driver_update', message: 'Driver updated', isRead: false }
        ]
      }
    });
    notificationsAPI.markRead.mockResolvedValue({ data: { unreadCount: 0 } });
    notificationsAPI.markAllRead.mockResolvedValue({ data: { message: 'All notifications marked as read' } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderDashboard = async () => {
    await act(async () => {
      root.render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await act(async () => {
      container.querySelector('[title="Notifications"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  };

  it('marks all notifications read and refreshes the shared notification count', async () => {
    await renderDashboard();

    await act(async () => {
      container.querySelector('.admin-notif-mark-all')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(notificationsAPI.markAllRead).toHaveBeenCalledTimes(1);
    expect(mockRefreshAuthNotifications).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.admin-notif-unread')).toBeNull();
    expect(container.querySelector('.admin-header-actions .badge')).toBeNull();
  });

  it('marks an opened notification read before navigating', async () => {
    await renderDashboard();

    await act(async () => {
      container.querySelector('.admin-notif-item')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(notificationsAPI.markRead).toHaveBeenCalledWith('notification-1');
    expect(mockRefreshAuthNotifications).toHaveBeenCalledTimes(1);
  });

  it('does not show an unread badge when the server reports no unread notifications', async () => {
    adminAPI.dashboard.mockResolvedValue({
      data: {
        stats: { sosAlerts: 2 },
        recentActivity: [],
        activeTrips: [],
        onlineDrivers: [],
        recentSOS: [{ _id: 'sos-1', status: 'active' }],
        systemHealth: {}
      }
    });
    notificationsAPI.get.mockResolvedValue({
      data: { notifications: [], unreadCount: 0 }
    });

    await renderDashboard();

    expect(container.querySelector('.admin-header-actions .badge')).toBeNull();
  });
});
