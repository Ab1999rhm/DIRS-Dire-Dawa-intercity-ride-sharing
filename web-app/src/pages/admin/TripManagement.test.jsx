import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TripManagement from './TripManagement';
import { adminAPI, ridesAPI } from '../../services/api';

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({ t: (key) => key })
}));

jest.mock('../../components/common/Toast', () => ({
  useToast: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn()
  })
}));

jest.mock('../../services/api', () => ({
  adminAPI: {
    trips: jest.fn(),
    intercityBookings: jest.fn(),
    drivers: jest.fn(),
    reassignDriver: jest.fn(),
    cancelTrip: jest.fn(),
    completeTrip: jest.fn(),
    markNoShow: jest.fn(),
    processTripRefund: jest.fn(),
    processIntercityRefund: jest.fn(),
    rejectTripRefund: jest.fn(),
    rejectIntercityRefund: jest.fn()
  },
  ridesAPI: {
    completeIntercityTrip: jest.fn()
  }
}));

describe('TripManagement driver no-show and pre-trip controls', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders Cancel, Reassign, and No-Show actions for driver_arriving trips and populates real drivers', async () => {
    adminAPI.trips.mockResolvedValue({
      data: {
        trips: [{
          _id: 'trip-arriving-1',
          status: 'driver_arriving',
          rideType: 'intra_city',
          passenger: { firstName: 'Selam', lastName: 'Bekele' },
          driver: { _id: 'drv-1', user: { firstName: 'Abebe', lastName: 'Tadesse', averageRating: 4.8 } },
          vehicle: { vehicleType: 'car', make: 'Toyota', model: 'Vitz' },
          pickupLocation: { address: 'Kezira' },
          dropoffLocation: { address: 'Sabian' },
          fare: { totalFare: 120 },
          createdAt: new Date().toISOString()
        }]
      }
    });
    adminAPI.intercityBookings.mockResolvedValue({ data: { bookings: [] } });
    adminAPI.drivers.mockResolvedValue({
      data: {
        drivers: [
          {
            _id: 'drv-2',
            verificationStatus: 'approved',
            isSuspended: false,
            isBanned: false,
            isOnline: true,
            currentTrip: null,
            user: { firstName: 'Dawit', lastName: 'Mekonnen' }
          }
        ]
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TripManagement />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const buttons = [...container.querySelectorAll('button')];
    const cancelBtn = buttons.find(b => b.textContent.includes('Cancel'));
    const reassignBtn = buttons.find(b => b.textContent.includes('Reassign'));
    const noShowBtn = buttons.find(b => b.textContent.includes('No-Show'));

    expect(cancelBtn).toBeTruthy();
    expect(reassignBtn).toBeTruthy();
    expect(noShowBtn).toBeTruthy();
    expect(buttons.some(button => button.textContent.includes('Refund'))).toBe(false);

    await act(async () => {
      reassignBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.textContent).toContain('Dawit Mekonnen (Online)');
    expect(container.textContent).not.toContain('Ahmed Ali');

    act(() => root.unmount());
    container.remove();
  });

  test('shows refund actions only for pending passenger refund requests', async () => {
    adminAPI.trips.mockResolvedValue({
      data: {
        trips: [
          {
            _id: 'trip-completed-no-request',
            status: 'completed',
            rideType: 'intra_city',
            passenger: { firstName: 'Selam', lastName: 'Bekele' },
            driver: { _id: 'drv-1', user: { firstName: 'Abebe', lastName: 'Tadesse' } },
            vehicle: { vehicleType: 'car', make: 'Toyota', model: 'Vitz' },
            pickupLocation: { address: 'Kezira' },
            dropoffLocation: { address: 'Sabian' },
            fare: { totalFare: 120 },
            createdAt: new Date().toISOString()
          },
          {
            _id: 'trip-refund-requested',
            status: 'completed',
            rideType: 'intra_city',
            refundStatus: 'pending',
            refundAmount: 120,
            refundReason: 'The fare was charged twice',
            passenger: { firstName: 'Aster', lastName: 'Ali' },
            driver: { _id: 'drv-2', user: { firstName: 'Dawit', lastName: 'Mekonnen' } },
            vehicle: { vehicleType: 'car', make: 'Toyota', model: 'Vitz' },
            pickupLocation: { address: 'Kezira' },
            dropoffLocation: { address: 'Sabian' },
            fare: { totalFare: 120 },
            createdAt: new Date().toISOString()
          }
        ]
      }
    });
    adminAPI.intercityBookings.mockResolvedValue({ data: { bookings: [] } });
    adminAPI.drivers.mockResolvedValue({ data: { drivers: [] } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TripManagement />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const refundButtons = [...container.querySelectorAll('button')]
      .filter(button => button.textContent.includes('Refund'));
    expect(refundButtons.map(button => button.textContent.trim())).toEqual([
      'Process Refund',
      'Reject Refund'
    ]);
    expect(container.textContent).toContain('The fare was charged twice');

    act(() => root.unmount());
    container.remove();
  });

  test('shows the intercity driver average rating returned by the admin API', async () => {
    adminAPI.trips.mockResolvedValue({ data: { trips: [] } });
    adminAPI.intercityBookings.mockResolvedValue({
      data: {
        bookings: [{
          _id: 'booking-rated',
          bookingStatus: 'checked_in',
          driverAverageRating: 4.5,
          passenger: { firstName: 'Selam', lastName: 'Bekele' },
          vehicleTrip: {
            departureCity: 'Dire Dawa',
            destinationCity: 'Harar',
            status: 'completed'
          }
        }]
      }
    });
    adminAPI.drivers.mockResolvedValue({ data: { drivers: [] } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TripManagement />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('4.5');
    expect(container.textContent).not.toContain('N/A');

    act(() => root.unmount());
    container.remove();
  });

  test('calls adminAPI.completeTrip with trip id when clicking Complete directly on an in_progress row', async () => {
    adminAPI.trips.mockResolvedValue({
      data: {
        trips: [{
          _id: 'trip-inprog-1',
          status: 'in_progress',
          rideType: 'intra_city',
          passenger: { firstName: 'Selam', lastName: 'Bekele' },
          driver: { _id: 'drv-1', user: { firstName: 'Abebe', lastName: 'Tadesse', averageRating: 4.8 } },
          vehicle: { vehicleType: 'car', make: 'Toyota', model: 'Vitz' },
          pickupLocation: { address: 'Kezira' },
          dropoffLocation: { address: 'Sabian' },
          fare: { totalFare: 120 },
          createdAt: new Date().toISOString()
        }]
      }
    });
    adminAPI.intercityBookings.mockResolvedValue({ data: { bookings: [] } });
    adminAPI.drivers.mockResolvedValue({ data: { drivers: [] } });
    adminAPI.completeTrip.mockResolvedValue({ data: { success: true } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TripManagement />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const completeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Complete');
    expect(completeBtn).toBeTruthy();

    await act(async () => {
      completeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(adminAPI.completeTrip).toHaveBeenCalledWith('trip-inprog-1', 'Completed by admin');

    act(() => root.unmount());
    container.remove();
  });

  test('completes an in-progress intercity vehicle trip through its payout endpoint', async () => {
    adminAPI.trips.mockResolvedValue({ data: { trips: [] } });
    adminAPI.intercityBookings.mockResolvedValue({
      data: {
        bookings: [{
          _id: 'booking-in-progress',
          bookingStatus: 'checked_in',
          refundStatus: 'none',
          passenger: { firstName: 'Selam', lastName: 'Bekele' },
          vehicleTrip: {
            _id: 'vehicle-trip-in-progress',
            status: 'in_progress',
            departureCity: 'Dire Dawa',
            destinationCity: 'Harar'
          }
        }]
      }
    });
    adminAPI.drivers.mockResolvedValue({ data: { drivers: [] } });
    ridesAPI.completeIntercityTrip.mockResolvedValue({ data: { success: true } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TripManagement />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const completeButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.trim() === 'Complete');
    expect(completeButton).toBeTruthy();

    await act(async () => {
      completeButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(ridesAPI.completeIntercityTrip).toHaveBeenCalledWith('vehicle-trip-in-progress');
    expect(adminAPI.completeTrip).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  test('does not expose intercity completion before the vehicle trip is in progress', async () => {
    adminAPI.trips.mockResolvedValue({ data: { trips: [] } });
    adminAPI.intercityBookings.mockResolvedValue({
      data: {
        bookings: [{
          _id: 'booking-checked-in',
          bookingStatus: 'checked_in',
          passenger: { firstName: 'Selam', lastName: 'Bekele' },
          vehicleTrip: {
            _id: 'vehicle-trip-boarding',
            status: 'boarding',
            departureCity: 'Dire Dawa',
            destinationCity: 'Harar'
          }
        }]
      }
    });
    adminAPI.drivers.mockResolvedValue({ data: { drivers: [] } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TripManagement />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect([...container.querySelectorAll('button')].some(button => button.textContent.trim() === 'Complete')).toBe(false);
    act(() => root.unmount());
    container.remove();
  });
});
