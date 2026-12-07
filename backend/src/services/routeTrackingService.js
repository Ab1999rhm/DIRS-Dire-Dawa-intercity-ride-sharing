const crypto = require('crypto');

const ROUTE_DEVIATION_METERS = 500;
const ROUTE_RECOVERY_METERS = 350;
const ROUTE_DEVIATION_CONFIRMATIONS = 3;
const MAX_TRACKED_GPS_ACCURACY_METERS = 80;
const MIN_TRACKED_DISTANCE_KM = 0.01;

const createLiveShareToken = () => {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  return { token, tokenHash };
};

const hashLiveShareToken = (token) => (
  crypto.createHash('sha256').update(token).digest('hex')
);

const distanceBetweenCoordinatesKm = (from, to) => {
  if (
    !Array.isArray(from) ||
    !Array.isArray(to) ||
    from.length < 2 ||
    to.length < 2 ||
    !from.slice(0, 2).every(Number.isFinite) ||
    !to.slice(0, 2).every(Number.isFinite)
  ) {
    return 0;
  }

  const toRadians = (degrees) => degrees * Math.PI / 180;
  const [fromLongitude, fromLatitude] = from;
  const [toLongitude, toLatitude] = to;
  const dLat = toRadians(toLatitude - fromLatitude);
  const dLon = toRadians(toLongitude - fromLongitude);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(fromLatitude)) *
    Math.cos(toRadians(toLatitude)) *
    Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const getDistanceTrackingUpdate = (previousPoint, coordinates, accuracy, timestamp = new Date()) => {
  const canTrackFix = !Number.isFinite(accuracy) || accuracy <= MAX_TRACKED_GPS_ACCURACY_METERS;
  if (!canTrackFix) {
    return { distanceDeltaKm: 0, nextTrackedLocation: previousPoint, shouldUpdateTrackedLocation: false };
  }

  const nextPoint = {
    coordinates,
    timestamp,
    accuracy: Number.isFinite(accuracy) ? accuracy : null
  };
  if (!previousPoint?.coordinates || previousPoint.coordinates.length < 2) {
    return { distanceDeltaKm: 0, nextTrackedLocation: nextPoint, shouldUpdateTrackedLocation: true };
  }

  const distanceDeltaKm = distanceBetweenCoordinatesKm(previousPoint.coordinates, coordinates);
  if (distanceDeltaKm < MIN_TRACKED_DISTANCE_KM) {
    return { distanceDeltaKm: 0, nextTrackedLocation: previousPoint, shouldUpdateTrackedLocation: false };
  }

  return { distanceDeltaKm, nextTrackedLocation: nextPoint, shouldUpdateTrackedLocation: true };
};

const distanceToRouteMeters = (point, route) => {
  if (
    !Array.isArray(point) ||
    point.length < 2 ||
    !point.every(Number.isFinite) ||
    !Array.isArray(route) ||
    route.length < 2
  ) {
    return Infinity;
  }

  const [latitude, longitude] = point;
  const metersPerLatitudeDegree = 111320;
  let minimumDistance = Infinity;

  for (let index = 1; index < route.length; index += 1) {
    const start = route[index - 1];
    const end = route[index];
    if (
      !Array.isArray(start) ||
      !Array.isArray(end) ||
      start.length < 2 ||
      end.length < 2 ||
      !start.every(Number.isFinite) ||
      !end.every(Number.isFinite)
    ) {
      continue;
    }

    const meanLatitude = ((latitude + start[0] + end[0]) / 3) * Math.PI / 180;
    const metersPerLongitudeDegree = metersPerLatitudeDegree * Math.cos(meanLatitude);
    const startX = start[1] * metersPerLongitudeDegree;
    const startY = start[0] * metersPerLatitudeDegree;
    const endX = end[1] * metersPerLongitudeDegree;
    const endY = end[0] * metersPerLatitudeDegree;
    const pointX = longitude * metersPerLongitudeDegree;
    const pointY = latitude * metersPerLatitudeDegree;
    const segmentX = endX - startX;
    const segmentY = endY - startY;
    const segmentLengthSquared = segmentX ** 2 + segmentY ** 2;
    const projection = segmentLengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((pointX - startX) * segmentX + (pointY - startY) * segmentY) / segmentLengthSquared));
    const nearestX = startX + projection * segmentX;
    const nearestY = startY + projection * segmentY;
    minimumDistance = Math.min(minimumDistance, Math.hypot(pointX - nearestX, pointY - nearestY));
  }

  return minimumDistance;
};

module.exports = {
  createLiveShareToken,
  hashLiveShareToken,
  distanceBetweenCoordinatesKm,
  getDistanceTrackingUpdate,
  distanceToRouteMeters,
  ROUTE_DEVIATION_METERS,
  ROUTE_RECOVERY_METERS,
  ROUTE_DEVIATION_CONFIRMATIONS
};
