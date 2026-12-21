import React, { useCallback, useEffect, useState } from 'react';
import { FaCar, FaClock, FaExclamationTriangle, FaMapMarkerAlt, FaRoute } from 'react-icons/fa';
import FlexibleMap from '../../components/common/FlexibleMap';
import { ridesAPI } from '../../services/api';

const parseCoordinates = (location) => {
  const coordinates = location?.coordinates?.coordinates || location?.coordinates || location;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;

  let [first, second] = coordinates.map(Number);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
  if (first > 30 && second < 20) [first, second] = [second, first];
  if (first === 0 && second === 0) return null;
  return [first, second];
};

const statusLabels = {
  driver_arriving: 'Driver is heading to pickup',
  driver_arrived: 'Driver has arrived',
  in_progress: 'Trip in progress',
};

const cardStyle = {
  border: '1px solid var(--border-light, #e2e8f0)',
  borderRadius: 12,
  padding: 16,
  background: 'var(--card, #fff)',
  boxShadow: '0 2px 8px rgba(15, 23, 42, .06)',
};

const SharedTripPage = () => {
  const [token] = useState(() => window.location.hash.slice(1));
  const [trip, setTrip] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const refreshTrip = useCallback(async () => {
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      setError('This live trip link is invalid.');
      setLoading(false);
      return false;
    }
    try {
      const response = await ridesAPI.getSharedTrip(token);
      setTrip(response.data?.trip || null);
      setError('');
      return true;
    } catch (requestError) {
      const errorMessage = requestError.response?.data?.error || 'Live trip sharing is temporarily unavailable.';
      setError(errorMessage);
      const terminalResponse = requestError.response?.status === 410 ||
        (requestError.response?.status === 404 && /live trip not found|sharing has been revoked/i.test(errorMessage));
      if (terminalResponse) {
        setTrip(null);
        return false;
      }
      return true;
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    let timerId;

    const poll = async () => {
      const stillActive = await refreshTrip();
      if (active && stillActive) timerId = setTimeout(poll, 6000);
    };

    poll();
    return () => {
      active = false;
      clearTimeout(timerId);
    };
  }, [refreshTrip]);

  const driverCoordinates = parseCoordinates(trip?.driverLocation);
  const pickupCoordinates = parseCoordinates(trip?.pickupLocation);
  const dropoffCoordinates = parseCoordinates(trip?.dropoffLocation);
  const center = driverCoordinates || pickupCoordinates || dropoffCoordinates || [9.6009, 41.8508];
  const routeGeometry = trip?.route?.geometry?.length > 1
    ? trip.route.geometry
    : pickupCoordinates && dropoffCoordinates
      ? [pickupCoordinates, dropoffCoordinates]
      : [];
  const locationUpdatedAt = trip?.driverLocation?.updatedAt
    ? new Date(trip.driverLocation.updatedAt)
    : null;
  const locationIsStale = !locationUpdatedAt || Date.now() - locationUpdatedAt.getTime() > 30000;

  return (
    <main style={{ maxWidth: 760, margin: '0 auto', padding: '24px 16px', color: 'var(--text)' }}>
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 24 }}>Live trip tracking</h1>
        <p style={{ color: 'var(--text-muted)', margin: '8px 0 0' }}>
          This private link shows the driver's location while the passenger's trip is active.
        </p>
      </header>

      {loading && !trip ? (
        <div style={cardStyle}>Loading live trip...</div>
      ) : error && !trip ? (
        <div style={cardStyle} role="status">{error}</div>
      ) : trip ? (
        <>
          {error && <div style={{ ...cardStyle, marginBottom: 12 }} role="status">{error} Showing the last received location.</div>}
          {trip.routeDeviationActive && (
            <div
              role="alert"
              style={{ ...cardStyle, marginBottom: 12, border: '1px solid #f59e0b', color: '#92400e', background: '#fffbeb' }}
            >
              <FaExclamationTriangle /> Safety notice: the driver appears to be away from the planned route.
            </div>
          )}

          <div style={{ ...cardStyle, display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12 }}>
            <span><FaCar /> {statusLabels[trip.status] || 'Active trip'}</span>
            {trip.status === 'in_progress' && Number.isFinite(Number(trip.actualDistance)) && (
              <span><FaRoute /> {Number(trip.actualDistance).toFixed(1)} km traveled</span>
            )}
            <span>
              <FaClock /> {locationIsStale ? 'Waiting for a recent GPS update' : `Updated ${locationUpdatedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`}
            </span>
            {trip.driverLocation?.accuracy != null && Number.isFinite(Number(trip.driverLocation.accuracy)) && (
              <span>GPS accuracy about {Math.round(Number(trip.driverLocation.accuracy))} m</span>
            )}
          </div>

          <div style={{ ...cardStyle, padding: 0, overflow: 'hidden', height: 360 }}>
            <FlexibleMap
              center={center}
              zoom={14}
              defaultHeight="360px"
              markers={[
                ...(pickupCoordinates ? [{ position: pickupCoordinates, popup: `Pickup: ${trip.pickupLocation?.address || 'Pickup'}` }] : []),
                ...(dropoffCoordinates ? [{ position: dropoffCoordinates, popup: `Destination: ${trip.dropoffLocation?.address || 'Destination'}` }] : []),
                ...(driverCoordinates ? [{ position: driverCoordinates, popup: 'Live driver location' }] : []),
              ]}
              polylinePoints={routeGeometry}
              additionalPolylinePoints={(trip.actualRoute || []).map(parseCoordinates).filter(Boolean)}
              showControls
            />
          </div>
          {(trip.actualRoute || []).length > 1 && (
            <div style={{ ...cardStyle, marginTop: 12, fontSize: 13 }}>
              <span style={{ color: '#16a34a' }}>━</span> Green line: GPS-tracked path ·{' '}
              <span style={{ color: '#2563eb' }}>┄</span> Blue line: planned route
            </div>
          )}

          <div style={{ ...cardStyle, marginTop: 12, fontSize: 14 }}>
            <div><FaMapMarkerAlt /> {trip.pickupLocation?.address || 'Pickup location'}</div>
            <div style={{ marginTop: 8 }}><FaMapMarkerAlt /> {trip.dropoffLocation?.address || 'Destination'}</div>
          </div>
        </>
      ) : null}
    </main>
  );
};

export default SharedTripPage;
