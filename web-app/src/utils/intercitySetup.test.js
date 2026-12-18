import {
  buildIntercityTariffPayload,
  formatSeatLayout,
  isIntercitySetupReady,
  parseSeatLayout
} from './intercitySetup';

describe('intercity setup utilities', () => {
  test('parses and formats a two-plus-two seat map', () => {
    const layout = parseSeatLayout('1A 1B | 1C 1D\n2A 2B | 2C 2D');
    expect(layout).toHaveLength(8);
    expect(layout[0]).toEqual({ seatId: '1A', row: 1, column: 1 });
    expect(layout[2]).toEqual({ seatId: '1C', row: 1, column: 4 });
    expect(formatSeatLayout(layout)).toBe('1A 1B | 1C 1D\n2A 2B | 2C 2D');
  });

  test('builds a tariff-only intercity payload', () => {
    expect(buildIntercityTariffPayload({
      vehicleType: 'bus',
      zoneId: 'zone-1',
      baseFare: '150',
      perKmRate: '20',
      perMinuteRate: '3',
      minimumFare: '100'
    })).toEqual({
      vehicleType: 'bus',
      rideType: 'intercity',
      zoneId: 'zone-1',
      baseFare: 150,
      perKmRate: 20,
      perMinuteRate: 3,
      minimumFare: 100,
      surgePricing: { enabled: false, multiplier: 1 }
    });
  });

  test('requires every setup prerequisite before scheduling', () => {
    expect(isIntercitySetupReady({
      destinationCity: 'Adama (Nazret)',
      categoryName: 'bus',
      vehicleId: 'vehicle-1',
      driverId: 'driver-1',
      fareQuote: { farePerSeat: 600 },
      departureTime: '2026-12-20T10:00',
      vehicleActive: true
    })).toBe(true);

    expect(isIntercitySetupReady({
      destinationCity: 'Adama (Nazret)',
      categoryName: 'bus',
      vehicleId: '',
      driverId: 'driver-1',
      fareQuote: { farePerSeat: 600 },
      departureTime: '2026-12-20T10:00',
      vehicleActive: true
    })).toBe(false);
  });
});
