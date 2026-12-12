import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import DriverTrips from './DriverTrips';
import { ridesAPI } from '../../services/api';

const mockScannerState = {};

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn()
}));

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({ t: key => key })
}));

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ socket: null, chatUnread: {}, emitLocationUpdate: () => {} })
}));

jest.mock('../../services/api', () => ({
  ridesAPI: {
    driverTrips: jest.fn(),
    verifyIntercityTicket: jest.fn(),
    startIntercityTrip: jest.fn()
  }
}));

jest.mock('../../components/common', () => ({
  Card: ({ children }) => children
}));

jest.mock('../../components/common/Modal', () => ({
  __esModule: true,
  default: ({ isOpen, children }) => (isOpen ? children : null)
}));

jest.mock('../../components/common/Badge', () => ({
  __esModule: true,
  default: ({ children }) => children
}));

jest.mock('../../components/common/Backgrounds', () => ({
  EmptyStateIllustration: () => null
}));

jest.mock('../../components/common/EmptyState', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../../components/passenger/InAppChat', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('@zxing/browser', () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice(_deviceId, _video, callback) {
      mockScannerState.callback = callback;
      return Promise.resolve({ stop: jest.fn() });
    }
    decodeFromImageUrl() {
      return Promise.resolve({ getText: () => 'DIRS-IMAGE' });
    }
  }
}));

describe('DriverTrips ticket scanner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ridesAPI.driverTrips.mockResolvedValue({ data: { trips: [], vehicleTrips: [] } });
    ridesAPI.verifyIntercityTicket.mockResolvedValue({ data: { bookingCode: 'DIRS-TEST' } });
    ridesAPI.startIntercityTrip.mockResolvedValue({ data: { trip: { status: 'in_progress' } } });
  });

  const renderDriverTrips = async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<DriverTrips />);
      await Promise.resolve();
    });

    return { container, root };
  };

  test('keeps the ticket scanner available after trips finish loading', async () => {
    const { container, root } = await renderDriverTrips();
    const scanButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Scan Boarding Ticket'));
    expect(scanButton).toBeTruthy();

    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain('ticket image or booking code below');
    act(() => root.unmount());
    container.remove();
  });

  test('scans and verifies a QR code when native BarcodeDetector is unavailable', async () => {
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn() }
    });

    const { container, root } = await renderDriverTrips();
    const scanButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Scan Boarding Ticket'));

    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(mockScannerState.callback).toBeInstanceOf(Function);

    await act(async () => {
      mockScannerState.callback(
        { getText: () => 'DIRS-TEST' },
        undefined,
        { stop: jest.fn() }
      );
      await Promise.resolve();
    });

    expect(ridesAPI.verifyIntercityTicket).toHaveBeenCalledWith({ bookingCode: 'DIRS-TEST' });
    expect(container.textContent).toContain('Ticket valid. Passenger checked in.');
    act(() => root.unmount());
    container.remove();

    if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    else delete navigator.mediaDevices;
  });

  test('lets a driver scan a QR code from a ticket image', async () => {
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:ticket-image');
    URL.revokeObjectURL = jest.fn();
    const { container, root } = await renderDriverTrips();
    const scanButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Scan Boarding Ticket'));

    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    const uploadInput = container.querySelector('input[type="file"]');
    const image = new File(['ticket'], 'ticket.png', { type: 'image/png' });
    await act(async () => {
      Object.defineProperty(uploadInput, 'files', { configurable: true, value: [image] });
      uploadInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ridesAPI.verifyIntercityTicket).toHaveBeenCalledWith({ bookingCode: 'DIRS-IMAGE' });
    expect(container.textContent).toContain('Ticket valid. Passenger checked in.');
    act(() => root.unmount());
    container.remove();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  });

  test('explains why an upcoming boarding trip cannot start yet', async () => {
    ridesAPI.driverTrips.mockResolvedValue({
      data: {
        trips: [],
        vehicleTrips: [{
          _id: 'trip-id',
          rideType: 'intercity',
          status: 'boarding',
          departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          seats: [],
          passengers: []
        }]
      }
    });

    const { container, root } = await renderDriverTrips();
    const startButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Start Trip'));

    expect(startButton).toBeTruthy();
    expect(startButton.disabled).toBe(true);
    expect(container.textContent).toContain('Starting opens 30 minutes before departure');
    expect(ridesAPI.startIntercityTrip).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });
});
