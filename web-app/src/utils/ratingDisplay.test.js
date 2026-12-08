import { formatRating, getRatingValue } from './ratingDisplay';

describe('rating display helpers', () => {
  test.each([
    [{ averageRating: 4.4 }, 4.4],
    [{ rating: 4.2 }, 4.2],
    [{ rating: { average: 3.8 } }, 3.8],
    [{ rating: { rating: 4.6 } }, 4.6],
  ])('reads supported rating shape %j', (person, expected) => {
    expect(getRatingValue(person)).toBe(expected);
    expect(formatRating(person)).toBe(expected.toFixed(1));
  });

  test('labels missing and zero ratings as not yet rated', () => {
    expect(getRatingValue({ averageRating: 0, totalRatings: 0 })).toBeNull();
    expect(formatRating({ averageRating: 0 })).toBe('No ratings yet');
    expect(formatRating(null)).toBe('No ratings yet');
  });
});
