export const getRatingValue = (person) => {
  const candidates = [person?.averageRating, person?.rating];
  for (const candidate of candidates) {
    const value = typeof candidate === 'number'
      ? candidate
      : Number(candidate?.average ?? candidate?.rating ?? candidate?.score);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
};

export const formatRating = (person) => {
  const rating = getRatingValue(person);
  return rating === null ? 'No ratings yet' : rating.toFixed(1);
};
