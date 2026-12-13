import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import IntercityBooking, { collapseExpiredUnpaidIntercityBookings } from './IntercityBooking';
import { ridesAPI } from '../../services/api';

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ socket: null })
}));

jest.mock('../../services/api', () => ({
  ridesAPI: {
    getIntercityTrips: jest.fn(),
    getMyIntercityBookings: jest.fn(),
    reserveIntercitySeats: jest.fn(),
    hideIntercityBookingHistory: jest.fn()
  }
}));

const createBooking = (holdExpiresAt) => ({
  _id: 'booking-id',
  bookingStatus: 'reserved',
  paymentStatus: 'unpaid',
  holdExpiresAt,
  selectedSeats: ['1A'],
  estimatedFare: 300,
  trip: {
  _id: 'trip-id',
  capacity: 4,
  status: 'scheduled',
  farePerSeat: 300,
    departureCity: 'Dire Dawa',
    destinationCity: 'Harar',
  departureTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  seats: [{ seatId: '1A', status: 'available' }, { seatId: '1B', status: 'available' }]
  }
});

const renderBookingPage = async (booking, trips = []) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  ridesAPI.getIntercityTrips.mockResolvedValue({ data: { trips } });
  ridesAPI.getMyIntercityBookings.mockResolvedValue({
    data: { bookings: Array.isArray(booking) ? booking : booking ? [booking] : [] }
  });

  await act(async () => {
    root.render(<IntercityBooking destinationCity="Harar" />);
    await Promise.resolve();
  });

  return {
    container,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
    }
  };
};

describe('IntercityBooking payment recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('lets a passenger reopen payment for a reserved booking with an active hold', async () => {
    const view = await renderBookingPage(createBooking(new Date(Date.now() + 10 * 60 * 1000).toISOString()));

    const continueButton = [...view.container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Continue payment'));
    expect(continueButton).toBeTruthy();

    await act(async () => {
      continueButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(view.container.textContent).toContain('Complete Payment');
    expect(view.container.textContent).toContain('Seat held until');
    expect(view.container.textContent).toContain('Pay 300 ETB');
    expect(view.container.querySelector('.intercity-seat-map')).toBeNull();
    view.cleanup();
  });

  test('does not offer payment after a reserved seat hold expires', async () => {
    const view = await renderBookingPage(createBooking(new Date(Date.now() - 60 * 1000).toISOString()));

    expect(view.container.textContent).toContain('Seat hold expired');
    expect(view.container.textContent).not.toContain('Continue payment');
    view.cleanup();
  });

  test('lets a passenger rebook available seats from an expired unpaid booking', async () => {
    const booking = createBooking(new Date(Date.now() - 60 * 1000).toISOString());
    booking.bookingStatus = 'expired';
    booking.holdExpiresAt = null;
    ridesAPI.reserveIntercitySeats.mockResolvedValue({
      data: {
        booking: {
          rideRequestId: 'new-booking-id',
          amount: 300,
          holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString()
        }
      }
    });
    const view = await renderBookingPage(booking);

    const rebookButton = [...view.container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Rebook seats'));
    expect(view.container.textContent).toContain('the seats have been released');
    expect(rebookButton).toBeTruthy();

    await act(async () => {
      rebookButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(view.container.textContent).toContain('Select Seats');
    expect(view.container.querySelector('button[aria-pressed="true"]').textContent).toBe('1A');

    const holdButton = [...view.container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Hold 1 Seat'));
    await act(async () => {
      holdButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(ridesAPI.reserveIntercitySeats).toHaveBeenCalledWith('trip-id', ['1A']);
    expect(view.container.textContent).toContain('Pay 300 ETB');
    view.cleanup();
  });

  test('groups repeated expired unpaid holds for the same trip and keeps the newest attempt', async () => {
    const olderBooking = createBooking(null);
    olderBooking._id = 'older-booking';
    olderBooking.bookingStatus = 'expired';
    olderBooking.createdAt = new Date(Date.now() - 60000).toISOString();
    const newerBooking = {
      ...olderBooking,
      _id: 'newer-booking',
      selectedSeats: ['2B', '4B', '3A'],
      createdAt: new Date().toISOString()
    };

    const collapsed = collapseExpiredUnpaidIntercityBookings([olderBooking, newerBooking]);
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0].groupedCount).toBe(2);
    expect(collapsed[0].bookings.map(booking => booking._id).sort()).toEqual(['newer-booking', 'older-booking']);
    expect(collapsed[0].booking._id).toBe('newer-booking');

    const view = await renderBookingPage([olderBooking, newerBooking]);
    expect(view.container.querySelectorAll('.intercity-booking-card')).toHaveLength(1);
    expect(view.container.textContent).toContain('2 expired unpaid attempts for this trip');
    expect(view.container.textContent).toContain('Seats: 2B, 4B, 3A');
    view.cleanup();
  });

  test('hides an expired booking from passenger history without deleting its record', async () => {
    const booking = createBooking(null);
    booking.bookingStatus = 'expired';
    booking._id = 'expired-booking';
    ridesAPI.hideIntercityBookingHistory.mockResolvedValue({ data: { hiddenCount: 1 } });
    const view = await renderBookingPage(booking);

    const hideButton = [...view.container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Hide'));
    expect(hideButton).toBeTruthy();

    await act(async () => {
      hideButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(ridesAPI.hideIntercityBookingHistory).toHaveBeenCalledWith(['expired-booking']);
    expect(view.container.querySelector('.intercity-booking-card')).toBeNull();
    view.cleanup();
  });

  test('loads backend-relative vehicle photos and tries the next photo if one fails', async () => {
    const view = await renderBookingPage(null, [{
      _id: 'trip-with-photo',
      status: 'scheduled',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      availableSeats: 2,
      capacity: 2,
      farePerSeat: 300,
      seats: [{ seatId: '1A', status: 'available' }],
      vehicle: {
        vehicleType: 'bus',
        make: 'Test',
        photos: ['/uploads/broken-vehicle.jpg', 'https://images.example.com/vehicle.jpg']
      }
    }]);
    const image = view.container.querySelector('.intercity-vehicle-photo');
    const apiUrl = process.env.REACT_APP_API_URL
      || 'https://dirs-dire-dawa-intercity-ride-sharing.onrender.com/api';
    const backendUrl = apiUrl.replace(/\/api\/?$/, '');

    expect(image).toBeTruthy();
    expect(image.src).toBe(new URL('/uploads/broken-vehicle.jpg', backendUrl).toString());

    await act(async () => {
      image.dispatchEvent(new Event('error'));
    });

    expect(image.src).toBe('https://images.example.com/vehicle.jpg');
    await act(async () => {
      image.dispatchEvent(new Event('error'));
    });
    expect(image.hidden).toBe(true);
    expect(view.container.querySelector('.intercity-vehicle-photo-placeholder').hidden).toBe(false);
    view.cleanup();
  });
});
