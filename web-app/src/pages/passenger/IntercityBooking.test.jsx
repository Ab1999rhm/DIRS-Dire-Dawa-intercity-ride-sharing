import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import IntercityBooking from './IntercityBooking';
import { ridesAPI } from '../../services/api';

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ socket: null })
}));

jest.mock('../../services/api', () => ({
  ridesAPI: {
    getIntercityTrips: jest.fn(),
    getMyIntercityBookings: jest.fn()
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
    departureCity: 'Dire Dawa',
    destinationCity: 'Harar',
    departureTime: new Date(Date.now() + 60 * 60 * 1000).toISOString()
  }
});

const renderBookingPage = async (booking) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  ridesAPI.getIntercityTrips.mockResolvedValue({ data: { trips: [] } });
  ridesAPI.getMyIntercityBookings.mockResolvedValue({ data: { bookings: [booking] } });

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
});
