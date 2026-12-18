jest.mock('../src/services/pricingService', () => ({
  calculateFare: jest.fn(),
  getPricingContext: jest.fn(),
  getSurgeMultiplierForConfig: jest.fn(),
  selectPricingConfig: jest.fn()
}));
jest.mock('../src/services/rideMatchingService', () => ({
  matchDestinationCity: jest.fn()
}));
jest.mock('../src/services/routingService', () => ({
  getRoadRoute: jest.fn()
}));

const pricingService = require('../src/services/pricingService');
const { matchDestinationCity } = require('../src/services/rideMatchingService');
const { getRoadRoute } = require('../src/services/routingService');
const { calculateScheduledIntercityFare } = require('../src/services/scheduledIntercityPricingService');

describe('scheduled intercity pricing', () => {
  const pricingConfig = {
    _id: 'pricing-config-id',
    baseFare: 100,
    perKmRate: 10,
    perMinuteRate: 2,
    minimumFare: 50
  };

  beforeEach(() => {
    jest.clearAllMocks();
    matchDestinationCity.mockResolvedValue({
      key: 'harar',
      coordinates: [42.12, 9.311]
    });
    getRoadRoute.mockResolvedValue({
      distanceKm: 50,
      durationMinutes: 50,
      source: 'test'
    });
    pricingService.getPricingContext.mockResolvedValue({
      zoneId: 'service-zone-id',
      configs: [pricingConfig]
    });
    pricingService.selectPricingConfig.mockReturnValue(pricingConfig);
    pricingService.getSurgeMultiplierForConfig.mockReturnValue(1.2);
    pricingService.calculateFare.mockReturnValue({
      baseFare: 100,
      distanceFare: 500,
      timeFare: 180,
      surgeMultiplier: 1.2,
      totalFare: 936,
      minimumFare: 50,
      maximumFare: null,
      currency: 'ETB'
    });
  });

  it('calculates and snapshots a scheduled fare from the saved intercity tariff', async () => {
    const result = await calculateScheduledIntercityFare({
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: '2026-12-13T10:00:00.000Z',
      estimatedArrivalTime: '2026-12-13T11:30:00.000Z',
      vehicleType: 'vip_bus'
    });

    expect(pricingService.getPricingContext).toHaveBeenCalledWith([9.6009, 41.8508]);
    expect(pricingService.selectPricingConfig).toHaveBeenCalledWith(
      [pricingConfig],
      'intercity',
      'vip_bus',
      'Dire Dawa',
      'Harar'
    );
    expect(pricingService.calculateFare).toHaveBeenCalledWith(
      'intercity',
      50,
      90,
      1.2,
      pricingConfig
    );
    expect(result.farePerSeat).toBe(936);
    expect(result.farePricing).toMatchObject({
      source: 'tariff',
      distanceKm: 50,
      durationMinutes: 90,
      pricingConfig: 'pricing-config-id',
      calculatedFarePerSeat: 936
    });
  });

  it('uses a manual per-seat override when a route cannot be resolved', async () => {
    matchDestinationCity.mockResolvedValue(null);

    const result = await calculateScheduledIntercityFare({
      departureCity: 'Dire Dawa',
      destinationCity: 'Unlisted City',
      vehicleType: 'vip_bus',
      fareOverrideEnabled: true,
      farePerSeat: 600
    });

    expect(result.farePerSeat).toBe(600);
    expect(result.farePricing).toMatchObject({
      source: 'override',
      distanceKm: null,
      calculatedFarePerSeat: null
    });
    expect(getRoadRoute).not.toHaveBeenCalled();
  });

  it('requires a manual override when the destination cannot be resolved', async () => {
    matchDestinationCity.mockResolvedValue(null);

    await expect(calculateScheduledIntercityFare({
      departureCity: 'Dire Dawa',
      destinationCity: 'Unlisted City',
      vehicleType: 'vip_bus'
    })).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('enable a manual price override')
    });
  });
});
