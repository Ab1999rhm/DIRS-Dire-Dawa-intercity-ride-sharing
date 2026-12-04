export const isWithinDireDawa = (label, coords, localPlaceLabels = []) => {
  const normalizedLabel = typeof label === 'string' ? label.toLowerCase() : '';
  if (normalizedLabel.includes('dire dawa')) return true;

  const matchesKnownLocalPlace = localPlaceLabels.some((placeLabel) => {
    const localName = placeLabel.split(',')[0].trim().toLowerCase();
    return localName && normalizedLabel.includes(localName);
  });
  if (matchesKnownLocalPlace) return true;

  if (Array.isArray(coords) && coords.length === 2) {
    const [lat, lon] = coords.map(Number);
    return Number.isFinite(lat) && Number.isFinite(lon)
      && lat >= 9.55 && lat <= 9.66 && lon >= 41.80 && lon <= 41.92;
  }
  return false;
};
