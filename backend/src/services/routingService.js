const axios = require('axios');

const haversineDistanceKm = (coords1, coords2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const [lat1, lon1] = coords1;
  const [lat2, lon2] = coords2;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

/**
 * Computes road distance (km) and duration (minutes) via OSRM,
 * falling back to Haversine straight-line distance if OSRM is unavailable.
 * @param {[number, number]} pickupCoords - [lat, lon]
 * @param {[number, number]} dropoffCoords - [lat, lon]
 * @param {string} rideType
 */
const getRoadRoute = async (pickupCoords, dropoffCoords, rideType = 'intra_city') => {
  if (process.env.NODE_ENV !== 'test') {
    try {
      const [lat1, lon1] = pickupCoords;
      const [lat2, lon2] = dropoffCoords;
      const baseUrl = process.env.OSRM_URL || 'https://router.project-osrm.org';
      const url = `${baseUrl}/route/v1/driving/${lon1},${lat1};${lon2},${lat2}?overview=full&geometries=geojson`;
      const res = await axios.get(url, { timeout: 2500 });
      const route = res.data?.routes?.[0];
      if (route && typeof route.distance === 'number' && typeof route.duration === 'number') {
        const geometry = Array.isArray(route.geometry?.coordinates)
          ? route.geometry.coordinates.map(([lon, lat]) => [lat, lon])
          : [pickupCoords, dropoffCoords];
        return {
          distanceKm: Math.round((route.distance / 1000) * 100) / 100,
          durationMinutes: Math.max(Math.round(route.duration / 60), 1),
          geometry,
          source: 'osrm'
        };
      }
    } catch {
      // Fall back to Haversine estimate when OSRM is unreachable or rate-limited
    }
  }

  const distanceKm = Math.round(haversineDistanceKm(pickupCoords, dropoffCoords) * 100) / 100;
  const avgSpeedKmh = rideType === 'intercity' ? 60 : 30;
  const durationMinutes = Math.max(Math.round((distanceKm / avgSpeedKmh) * 60), 5);
  return { distanceKm, durationMinutes, geometry: [pickupCoords, dropoffCoords], source: 'haversine' };
};

module.exports = { haversineDistanceKm, getRoadRoute };
