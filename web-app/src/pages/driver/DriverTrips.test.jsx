import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import DriverTrips from './DriverTrips';
import { ridesAPI } from '../../services/api';

const mockScannerState = {};

const createIntercityTrip = (status = 'scheduled', departureTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()) => ({
  _id: 'trip-id',
  rideType: 'intercity',
  status,
  departureCity: 'Dire Dawa',
  destinationCity: 'Harar',
  departureTime,
  seats: [],
  passengers: []
});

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
    checkInIntercityTicket: jest.fn(),
    startIntercityTrip: jest.fn()
  }
}));

jest.mock('../../components/common', () => ({
  Card: ({ children }) => children
}));

jest.mock('../../components/common/Modal', () => ({
  __esModule: true,
  default: ({ isOpen, title, children }) => (isOpen ? <div><h2>{title}</h2>{children}</div> : null)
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
    ridesAPI.driverTrips.mockResolvedValue({ data: { trips: [], vehicleTrips: [createIntercityTrip()] } });
    ridesAPI.verifyIntercityTicket.mockResolvedValue({
      data: {
        valid: true,
        checkedIn: false,
        ticket: {
          bookingCode: 'DIRS-TEST',
          passengerName: 'Test Passenger',
          nationalId: '1234567890123456',
          from: 'Dire Dawa',
          to: 'Harar',
          seatNumbers: ['1A']
        }
      }
    });
    ridesAPI.checkInIntercityTicket.mockResolvedValue({
      data: { valid: true, checkedIn: true, ticket: { passengerName: 'Test Passenger', nationalId: '1234567890123456', seatNumbers: ['1A'] } }
    });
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

  test('centers ticket scanning above the trip list on desktop and mobile layouts', async () => {
    const { container, root } = await renderDriverTrips();
    const scanButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Scan Boarding Ticket'));
    expect(scanButton).toBeTruthy();
    expect(scanButton.closest('.driver-scanner-launcher')).toBeTruthy();
    expect(container.querySelector('.driver-scanner-launcher__route')).toBeNull();

    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Scan ticket · Harar');
    expect(container.textContent).toContain('ticket image or booking code below');
    act(() => root.unmount());
    container.remove();
  });

  test('provides a Pending filter and requests unfinished trips', async () => {
    const { container, root } = await renderDriverTrips();
    const pendingTab = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Pending'));
    expect(pendingTab).toBeTruthy();

    await act(async () => {
      pendingTab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ridesAPI.driverTrips).toHaveBeenLastCalledWith({ status: 'pending' });
    act(() => root.unmount());
    container.remove();
  });

  test('requires choosing a trip when multiple intercity trips can be scanned', async () => {
    const secondTrip = {
      ...createIntercityTrip(),
      _id: 'second-trip-id',
      destinationCity: 'Jijiga'
    };
    ridesAPI.driverTrips.mockResolvedValue({
      data: { trips: [], vehicleTrips: [createIntercityTrip(), secondTrip] }
    });

    const { container, root } = await renderDriverTrips();
    const scanButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Scan Boarding Ticket'));
    const tripSelect = container.querySelector('select[aria-label="Select intercity trip to scan"]');
    expect(scanButton.disabled).toBe(true);

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      valueSetter.call(tripSelect, 'second-trip-id');
      tripSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(scanButton.disabled).toBe(false);

    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Scan ticket · Jijiga');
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

    expect(ridesAPI.verifyIntercityTicket).toHaveBeenCalledWith({ bookingCode: 'DIRS-TEST', tripId: 'trip-id' });
    expect(container.textContent).toContain('Confirm the passenger identity before check-in.');
    expect(container.textContent).toContain('National ID: 1234567890123456');
    const confirmButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Confirm passenger check-in'));
    expect(confirmButton).toBeTruthy();
    await act(async () => {
      confirmButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(ridesAPI.checkInIntercityTicket).toHaveBeenCalledWith({ ticketToken: 'DIRS-TEST', tripId: 'trip-id' });
    expect(container.textContent).toContain('Passenger checked in. Scan the next passenger ticket');
    expect(container.textContent).not.toContain('Camera paused');
    const scanNextButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Scan next ticket'));
    expect(scanNextButton).toBeTruthy();

    await act(async () => {
      scanNextButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Keep the passenger QR code well lit, steady, and centered inside the frame.');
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

    expect(ridesAPI.verifyIntercityTicket).toHaveBeenCalledWith({ bookingCode: 'DIRS-IMAGE', tripId: 'trip-id' });
    expect(container.textContent).toContain('Confirm the passenger identity before check-in.');
    expect(container.textContent).toContain('Confirm passenger check-in');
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
          ...createIntercityTrip('boarding')
        }]
      }
    });

    const { container, root } = await renderDriverTrips();
    const startButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Start Trip'));

    expect(startButton).toBeFalsy();
    expect(container.textContent).toContain('Starting opens 30 minutes before departure');
    expect(ridesAPI.startIntercityTrip).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  test('marks a boarding trip overdue and removes Start Trip after departure grace', async () => {
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    ridesAPI.driverTrips.mockResolvedValue({
      data: {
        trips: [],
        departureGraceMinutes: 30,
        vehicleTrips: [createIntercityTrip('boarding', yesterday)]
      }
    });

    const { container, root } = await renderDriverTrips();

    expect(container.textContent).toContain('Overdue');
    expect(container.textContent).toContain('departure grace period has passed');
    expect(container.textContent).toContain('await passenger refund requests and admin review');
    expect([...container.querySelectorAll('button')].some(button => button.textContent.includes('Start Trip'))).toBe(false);
    expect(ridesAPI.startIntercityTrip).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });
});
