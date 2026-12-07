const {
  createLiveShareToken,
  hashLiveShareToken,
  distanceToRouteMeters,
  getDistanceTrackingUpdate
} = require('../src/services/routeTrackingService');

describe('Route tracking service', () => {
  it('creates an unguessable share token and stores only its one-way hash', () => {
    const first = createLiveShareToken();
    const second = createLiveShareToken();

    expect(first.token).toHaveLength(64);
    expect(first.tokenHash).toBe(hashLiveShareToken(first.token));
    expect(first.tokenHash).not.toBe(first.token);
    expect(second.token).not.toBe(first.token);
  });

  it('measures distance to the closest point on a route segment', () => {
    const route = [[9.6, 41.85], [9.6, 41.86]];

    expect(distanceToRouteMeters([9.601, 41.855], route)).toBeGreaterThan(100);
    expect(distanceToRouteMeters([9.601, 41.855], route)).toBeLessThan(120);
    expect(distanceToRouteMeters([9.61, 41.855], route)).toBeGreaterThan(1000);
  });

  it('rejects invalid route coordinates instead of reporting an on-route distance', () => {
    expect(distanceToRouteMeters([9.6, 41.85], [[9.6, 41.85]])).toBe(Infinity);
    expect(distanceToRouteMeters([NaN, 41.85], [[9.6, 41.85], [9.6, 41.86]])).toBe(Infinity);
  });

  it('accumulates movement across GPS samples smaller than the noise threshold', () => {
    const firstFix = getDistanceTrackingUpdate(null, [41.85, 9.6], 10);
    const shortMove = getDistanceTrackingUpdate(firstFix.nextTrackedLocation, [41.85005, 9.6], 10);
    const accumulatedMove = getDistanceTrackingUpdate(shortMove.nextTrackedLocation, [41.85011, 9.6], 10);

    expect(shortMove.distanceDeltaKm).toBe(0);
    expect(shortMove.nextTrackedLocation).toBe(firstFix.nextTrackedLocation);
    expect(accumulatedMove.distanceDeltaKm).toBeGreaterThan(0.01);
    expect(accumulatedMove.nextTrackedLocation.coordinates).toEqual([41.85011, 9.6]);
  });

  it('ignores inaccurate fixes without losing the last accurate distance anchor', () => {
    const firstFix = getDistanceTrackingUpdate(null, [41.85, 9.6], 10);
    const inaccurateFix = getDistanceTrackingUpdate(firstFix.nextTrackedLocation, [41.851, 9.6], 120);

    expect(inaccurateFix.distanceDeltaKm).toBe(0);
    expect(inaccurateFix.nextTrackedLocation).toBe(firstFix.nextTrackedLocation);
    expect(inaccurateFix.shouldUpdateTrackedLocation).toBe(false);
  });
});
