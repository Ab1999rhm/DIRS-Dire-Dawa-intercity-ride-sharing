import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import PassengerHistory from './PassengerHistory';
import { ridesAPI } from '../../services/api';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('../../components/common/FlexibleMap', () => () => null);

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({ t: (key) => key })
}));

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { _id: 'passenger-1' } })
}));

jest.mock('../../components/common/Toast', () => ({
  useToast: () => ({ error: jest.fn(), success: jest.fn() })
}));

jest.mock('../../services/api', () => ({
  ridesAPI: {
    passengerTrips: jest.fn(),
    requestTripRefund: jest.fn()
  }
}));

describe('PassengerHistory deduplication and stats', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('collapses repeated expired unpaid intercity holds and excludes them from Total Spent', async () => {
    const expiredHold = (id, fare, offsetMs) => ({
      _id: id,
      bookingStatus: 'expired',
      paymentStatus: 'unpaid',
      estimatedFare: fare,
      createdAt: new Date(Date.now() - offsetMs).toISOString(),
      vehicleTrip: {
        _id: 'vt-same-trip',
        departureCity: 'Dire Dawa',
        destinationCity: 'Harar',
        vehicleType: 'vip_bus',
        status: 'scheduled'
      }
    });

    ridesAPI.passengerTrips.mockResolvedValue({
      data: {
        trips: [{
          _id: 'intra-1',
          status: 'completed',
          rideType: 'intra_city',
          pickupLocation: { address: 'Kezira' },
          dropoffLocation: { address: 'Sabian' },
          fare: { totalFare: 50 },
          createdAt: new Date(Date.now() - 10000).toISOString()
        }],
        intercityBookings: [
          expiredHold('exp-1', 300, 1000),
          expiredHold('exp-2', 600, 2000),
          expiredHold('exp-3', 900, 3000)
        ],
        total: 2,
        pages: 1
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <PassengerHistory />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Only 1 expired card + 1 completed card should render
    const cards = container.querySelectorAll('.trip-list-item');
    expect(cards).toHaveLength(2);
    expect(container.textContent).toContain('Unpaid seat hold expired (3 attempts grouped)');
    // Total spent should only include the completed 50 ETB ride (not 300+600+900)
    expect(container.textContent).toContain('ETB 50');

    act(() => root.unmount());
    container.remove();
  });

  test('navigates to /passenger/intercity when clicking Rebook on an intercity trip', async () => {
    ridesAPI.passengerTrips.mockResolvedValue({
      data: {
        trips: [],
        intercityBookings: [{
          _id: 'ic-completed-1',
          bookingStatus: 'completed',
          paymentStatus: 'completed',
          estimatedFare: 300,
          createdAt: new Date().toISOString(),
          pickupLocation: { address: 'Dire Dawa' },
          dropoffLocation: { address: 'Harar' },
          vehicleTrip: {
            _id: 'vt-completed-1',
            departureCity: 'Dire Dawa',
            destinationCity: 'Harar',
            vehicleType: 'vip_bus',
            status: 'completed'
          }
        }],
        total: 1,
        pages: 1
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <PassengerHistory />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const rebookBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('passenger.rebook'));
    expect(rebookBtn).toBeTruthy();

    await act(async () => {
      rebookBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockNavigate).toHaveBeenCalledWith(expect.stringContaining('/passenger/intercity?'));

    act(() => root.unmount());
    container.remove();
  });

  test('requires a passenger reason before submitting a local refund request', async () => {
    ridesAPI.passengerTrips.mockResolvedValue({
      data: {
        trips: [{
          _id: 'intra-refund-1',
          status: 'completed',
          rideType: 'intra_city',
          fare: { totalFare: 100 },
          remainingRefundableAmount: 100,
          refundStatus: 'none',
          createdAt: new Date().toISOString()
        }],
        intercityBookings: [],
        total: 1,
        pages: 1
      }
    });
    ridesAPI.requestTripRefund.mockResolvedValue({ data: { refundStatus: 'pending' } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <PassengerHistory />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const requestButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Request refund'));
    expect(requestButton).toBeTruthy();

    await act(async () => {
      requestButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const reasonInput = container.querySelector('#trip-refund-request-reason');
    const submitButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Submit request'));
    expect(submitButton.disabled).toBe(true);

    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => {
      nativeSetter.call(reasonInput, 'The completed ride fare was incorrect');
      reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(submitButton.disabled).toBe(false);

    await act(async () => {
      submitButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(ridesAPI.requestTripRefund).toHaveBeenCalledWith('intra-refund-1', {
      reason: 'The completed ride fare was incorrect'
    });
    act(() => root.unmount());
    container.remove();
  });

  test('renders visible From/To date labels, avoids Duration pending on cancelled trips, and passes date filter params to API', async () => {
    ridesAPI.passengerTrips.mockResolvedValue({
      data: {
        trips: [],
        intercityBookings: [{
          _id: 'ic-past-pending-1',
          bookingStatus: 'reserved',
          paymentStatus: 'pending',
          holdExpiresAt: new Date(Date.now() - 60_000).toISOString(),
          estimatedFare: 300,
          createdAt: new Date().toISOString(),
          vehicleTrip: {
            _id: 'vt-past-1',
            departureCity: 'Dire Dawa',
            destinationCity: 'Harar',
            departureTime: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
            vehicleType: 'vip_bus',
            status: 'scheduled'
          }
        }],
        total: 1,
        pages: 1
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <PassengerHistory />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const fromLabel = container.querySelector('label[for="history-from-date"]');
    const toLabel = container.querySelector('label[for="history-to-date"]');
    expect(fromLabel?.textContent).toContain('passenger.fromDate');
    expect(toLabel?.textContent).toContain('passenger.toDate');

    // Past expired reserved+pending booking should not stay active or show Duration pending
    expect(container.textContent).toContain('expired');
    expect(container.textContent).not.toContain('Duration pending');

    const fromInput = container.querySelector('#history-from-date');
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      nativeSetter.call(fromInput, '2026-12-12');
      fromInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ridesAPI.passengerTrips).toHaveBeenLastCalledWith(
      expect.objectContaining({ fromDate: '2026-12-12' })
    );

    act(() => root.unmount());
    container.remove();
  });

  test('uses backend overdue status for an unfinished intercity trip', async () => {
    ridesAPI.passengerTrips.mockResolvedValue({
      data: {
        trips: [],
        intercityBookings: [{
          _id: 'ic-backend-overdue',
          bookingStatus: 'confirmed',
          paymentStatus: 'paid',
          estimatedFare: 300,
          createdAt: new Date().toISOString(),
          vehicleTrip: {
            _id: 'vt-backend-overdue',
            departureCity: 'Dire Dawa',
            destinationCity: 'Harar',
            departureTime: new Date(Date.now() - 60 * 60_000).toISOString(),
            vehicleType: 'bus',
            status: 'scheduled',
            delayStatus: 'overdue'
          }
        }],
        total: 1,
        pages: 1
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<MemoryRouter><PassengerHistory /></MemoryRouter>);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Scheduled departure passed');
    act(() => root.unmount());
    container.remove();
  });
});
