const { formatTripFare } = require('../src/services/notificationService');

describe('formatTripFare', () => {
  test('extracts the total fare from a completed-trip fare object', () => {
    expect(formatTripFare({
      baseFare: 10,
      distanceFare: 10.38,
      timeFare: 0,
      totalFare: 25,
      currency: 'ETB'
    })).toBe(25);
  });

  test('keeps numeric fares and falls back for invalid values', () => {
    expect(formatTripFare(25)).toBe(25);
    expect(formatTripFare({ baseFare: 10 })).toBe('N/A');
  });
});
