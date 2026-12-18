import {
  buildIntercityTariffPayload,
  findSavedIntercityTariff,
  findSavedRouteIntercityTariff,
  formatSeatLayout,
  getExistingVehicleSetup,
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
      minimumFare: '100',
      maximumFare: 1000
    })).toEqual({
      vehicleType: 'bus',
      rideType: 'intercity',
      zoneId: 'zone-1',
      baseFare: 150,
      perKmRate: 20,
      perMinuteRate: 3,
      minimumFare: 100,
      maximumFare: 1000,
      surgePricing: { enabled: false, multiplier: 1 }
    });
  });

  test('finds the exact saved intercity tariff for zone and vehicle category', () => {
    const config = findSavedIntercityTariff([
      { _id: 'intra', zone: 'zone-1', vehicleType: 'vip_bus', rideType: 'intra_city', baseFare: 15 },
      { _id: 'inter', zone: 'zone-1', vehicleType: 'vip_bus', rideType: 'intercity', baseFare: 150 },
      { _id: 'other', zone: 'zone-1', vehicleType: 'bus', rideType: 'intercity', baseFare: 200 }
    ], 'zone-1', 'vip_bus');

    expect(config?._id).toBe('inter');
  });

  test('prefers a route-specific tariff over the generic category tariff', () => {
    const configs = [
      { _id: 'generic', zoneId: 'zone-1', vehicleType: 'vip_bus', rideType: 'intercity', baseFare: 150 },
      {
        _id: 'route',
        zoneId: { _id: 'zone-1' },
        vehicleType: 'vip_bus',
        rideType: 'intercity',
        departureCity: 'Dire Dawa',
        destinationCity: 'Adama (Nazret)',
        baseFare: 300
      }
    ];

    expect(findSavedRouteIntercityTariff(configs, 'zone-1', 'vip_bus', 'Dire Dawa', 'Adama (Nazret)')?._id)
      .toBe('route');
    expect(findSavedIntercityTariff(configs, 'zone-1', 'vip_bus', 'Dire Dawa', 'Adama (Nazret)')?._id)
      .toBe('route');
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

  test('hydrates existing vehicle details and assigned driver', () => {
    const result = getExistingVehicleSetup({
      _id: 'vehicle-1',
      plateNumber: 'AA12345',
      make: 'Toyota',
      model: 'HiAce',
      year: 2026,
      color: 'White',
      capacity: 24,
      vehicleType: 'bus',
      serviceType: 'intercity',
      driver: { user: { _id: 'user-1', firstName: 'Abraham' } }
    }, [{
      _id: 'category-1',
      name: 'bus',
      displayName: 'Bus',
      capacity: { passengers: 30 }
    }]);

    expect(result.trip).toEqual({ vehicle: 'vehicle-1', driver: 'user-1' });
    expect(result.vehicleForm.plateNumber).toBe('AA12345');
    expect(result.vehicleForm.capacity).toBe(24);
    expect(result.vehicleForm.driver).toBe('user-1');
  });

  test('uses the selected vehicle category when the category API has no matching record', () => {
    const result = getExistingVehicleSetup({
      _id: 'vehicle-2',
      vehicleType: 'vip_bus',
      capacity: 24,
      plateNumber: 'AA12345',
      driver: { user: { _id: 'user-2' } }
    }, []);

    expect(result.category).toEqual({
      _id: 'selected-vehicle-category',
      name: 'vip_bus',
      displayName: 'vip_bus',
      capacity: 24,
      serviceType: 'intercity',
      supportsSharedSeats: true,
      supportsSeatSelection: true
    });
  });
});
