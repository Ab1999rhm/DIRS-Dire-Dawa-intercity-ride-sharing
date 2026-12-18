import {
  parsePassengerBookingDraft,
  passengerBookingDraftKey,
  serializePassengerBookingDraft
} from './passengerBookingDraft';

describe('passenger booking drafts', () => {
  it('stores drafts per passenger and restores the current wizard step and selected vehicle', () => {
    const key = passengerBookingDraftKey('passenger-123');
    const serialized = serializePassengerBookingDraft({
      pickup: 'Dire Dawa',
      dropoff: 'Harar',
      pickupCoords: [9.6, 41.85],
      dropoffCoords: [9.31, 42.12],
      pickupPlaceId: 'pickup-place',
      dropoffPlaceId: 'dropoff-place',
      rideType: 'intercity',
      selectedVehicleId: 'minibus',
      bookingStep: 6,
      paymentMethod: 'cash',
      selectedSeats: ['1A', '1B'],
      passengersCount: 2,
      scheduleEnabled: true,
      scheduledTime: '2026-12-10T09:00',
      promoCode: ''
    });

    const restored = parsePassengerBookingDraft(serialized, [
      { id: 'minibus', label: 'Minibus' }
    ]);

    expect(key).toBe('dirs-passenger-booking-draft-passenger-123');
    expect(restored).toMatchObject({
      pickup: 'Dire Dawa',
      dropoff: 'Harar',
      pickupCoords: [9.6, 41.85],
      dropoffCoords: [9.31, 42.12],
      rideType: 'intercity',
      selectedVehicle: { id: 'minibus', label: 'Minibus' },
      bookingStep: 6,
      selectedSeats: ['1A', '1B'],
      passengersCount: 2,
      scheduleEnabled: true,
      scheduledTime: '2026-12-10T09:00'
    });
  });

  it('safely rejects corrupt drafts and backs up to vehicle selection if the saved vehicle is no longer available', () => {
    expect(parsePassengerBookingDraft('{broken')).toBeNull();
    expect(parsePassengerBookingDraft(JSON.stringify({
      version: 1,
      pickup: 'Dire Dawa',
      dropoff: 'Harar',
      pickupCoords: ['invalid', 41.85],
      selectedVehicleId: 'removed-category',
      bookingStep: 7
    }), [])).toMatchObject({
      pickup: 'Dire Dawa',
      pickupCoords: null,
      selectedVehicle: null,
      bookingStep: 2
    });
    expect(serializePassengerBookingDraft({
      pickup: '',
      dropoff: '',
      pickupCoords: null,
      dropoffCoords: null,
      bookingStep: 1,
      selectedVehicleId: null,
      selectedSeats: [],
      scheduledTime: '',
      promoCode: ''
    })).toBeNull();
  });

  it('migrates saved intra-city steps after removing the promo step and drops saved promo codes', () => {
    const restored = parsePassengerBookingDraft(JSON.stringify({
      version: 1,
      rideType: 'intraCity',
      bookingStep: 8,
      promoCode: 'OLDPROMO'
    }));

    expect(restored.bookingStep).toBe(7);
    expect(restored.promoCode).toBeUndefined();
    expect(JSON.parse(serializePassengerBookingDraft({
      pickup: 'Dire Dawa',
      dropoff: 'Harar',
      pickupCoords: null,
      dropoffCoords: null,
      bookingStep: 5,
      selectedVehicleId: null,
      selectedSeats: [],
      scheduledTime: '',
      promoCode: 'OLDPROMO'
    }))).not.toHaveProperty('promoCode');
  });
});
