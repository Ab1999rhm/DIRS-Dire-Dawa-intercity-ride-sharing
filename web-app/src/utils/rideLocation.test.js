import { isWithinDireDawa } from './rideLocation';

describe('isWithinDireDawa', () => {
  const localPlaceLabels = ['Sabian, Dire Dawa', 'Kezira, Dire Dawa'];

  test('classifies a neighborhood landmark as intra-city even when geocoding is outside the city bounds', () => {
    expect(isWithinDireDawa('Tsehay Bank Sabian Branch', [9.67, 41.93], localPlaceLabels)).toBe(true);
  });

  test('keeps an intercity destination outside Dire Dawa', () => {
    expect(isWithinDireDawa('Harar, Ethiopia', [9.31, 42.12], localPlaceLabels)).toBe(false);
  });
});
