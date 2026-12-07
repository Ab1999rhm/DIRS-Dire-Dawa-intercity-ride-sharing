const {
  createLiveShareToken,
  hashLiveShareToken,
  distanceToRouteMeters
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
});
