import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrowserQRCodeReader } from '@zxing/browser';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { ridesAPI } from '../../services/api';
import { Card } from '../../components/common';
import Modal from '../../components/common/Modal';
import Badge from '../../components/common/Badge';
import { EmptyStateIllustration } from '../../components/common/Backgrounds';
import EmptyState from '../../components/common/EmptyState';
import InAppChat from '../../components/passenger/InAppChat';
import { FaCar, FaStar, FaMapMarkerAlt, FaCalendar, FaComment, FaEye, FaUser, FaMoneyBillWave, FaUsers, FaQrcode, FaCamera, FaImage, FaCheckCircle } from 'react-icons/fa';
import './Driver.css';

const formatTripStatus = (status) => {
  if (typeof status !== 'string' || !status) return 'Unknown';
  return status
    .split('_')
    .filter(Boolean)
    .map(word => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
};

const getTripStatusVariant = (status) => {
  if (status === 'completed') return 'success';
  if (status === 'cancelled') return 'danger';
  if (status === 'driver_arriving' || status === 'driver_arrived') return 'warning';
  if (status === 'in_progress' || status === 'accepted') return 'primary';
  return 'muted';
};

const formatFare = (value) => {
  const amount = Number(value);
  return (Number.isFinite(amount) ? amount : 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const ACTIVE_STATUSES = ['driver_arriving', 'driver_arrived', 'in_progress'];

const getNextStep = (status) => {
  if (status === 'driver_arriving') return 'Next: Confirm arrival at pickup';
  if (status === 'driver_arrived') return 'Next: Start the trip';
  if (status === 'in_progress') return 'Next: Complete the trip at drop-off';
  return '';
};

const getLocationCoordinates = (location) =>
  location?.coordinates?.coordinates || location?.coordinates || null;

const getDistanceKm = (from, to) => {
  if (!Array.isArray(from) || !Array.isArray(to) || from.length < 2 || to.length < 2) return null;
  const normalize = ([first, second]) => first > 30 && second < 20 ? [second, first] : [first, second];
  const [lat1, lon1] = normalize(from);
  const [lat2, lon2] = normalize(to);
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const DriverTrips = () => {
  const { t, translateCity = (v) => v, translateStatus = (v) => v } = useLanguage();
  const tr = (key, fallback) => {
    const val = t(key);
    return !val || val === key ? fallback : val;
  };
  const { socket, chatUnread, emitLocationUpdate } = useAuth();
  const navigate = useNavigate();

  const [trips, setTrips] = useState([]);
  const [tripStartWindowMinutes, setTripStartWindowMinutes] = useState(30);
  const [departureGraceMinutes, setDepartureGraceMinutes] = useState(30);
  const [currentLocation, setCurrentLocation] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('all');
  const [chatTrip, setChatTrip] = useState(null);
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [scannerTrip, setScannerTrip] = useState(null);
  const [scannerAttempt, setScannerAttempt] = useState(0);
  const [scanTripId, setScanTripId] = useState('');
  const [ticketCode, setTicketCode] = useState('');
  const [scanResult, setScanResult] = useState(null);
  const [pendingTicketCode, setPendingTicketCode] = useState('');
  const [checkInError, setCheckInError] = useState('');
  const [scannerReady, setScannerReady] = useState(false);
  const [scannerStatus, setScannerStatus] = useState('');
  const [verifyingTicket, setVerifyingTicket] = useState(false);
  const [tripActionId, setTripActionId] = useState(null);
  const videoRef = useRef(null);
  const ticketImageInputRef = useRef(null);
  const scannerControlsRef = useRef(null);
  const scannerSessionRef = useRef(0);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;

  const tabs = [
    { id: 'all', label: t('driver.all') },
    { id: 'pending', label: t('driver.pending') === 'driver.pending' ? 'Pending' : t('driver.pending') },
    { id: 'completed', label: t('driver.completed') },
    { id: 'cancelled', label: t('driver.cancelled') }
  ];

  useEffect(() => {
    setPage(1);
    fetchTrips();
    const refreshTimer = setInterval(() => fetchTrips(true), 15000);
    return () => clearInterval(refreshTimer);
  }, [activeTab]);

  const fetchTrips = async (backgroundRefresh = false) => {
    try {
      if (!backgroundRefresh) setLoading(true);
      const params = activeTab !== 'all' ? { status: activeTab } : {};
      const res = await ridesAPI.driverTrips(params);
      const regularTrips = res.data?.trips || [];
      const vehicleTrips = res.data?.vehicleTrips || [];
      const configuredStartWindow = res.data?.tripStartWindowMinutes;
      if (Number.isInteger(configuredStartWindow) && configuredStartWindow >= 0 && configuredStartWindow <= 180) {
        setTripStartWindowMinutes(configuredStartWindow);
      }
      const configuredDepartureGrace = res.data?.departureGraceMinutes;
      if (Number.isInteger(configuredDepartureGrace) && configuredDepartureGrace >= 0 && configuredDepartureGrace <= 240) {
        setDepartureGraceMinutes(configuredDepartureGrace);
      }
      
      // Normalize VehicleTrips for display
      const normalizedVT = vehicleTrips.map(vt => ({
        _id: vt._id,
        isVehicleTrip: true,
        status: vt.status,
        rideType: vt.rideType,
        passenger: vt.passengers?.[0] ? { firstName: `${vt.passengers.length} passengers`, lastName: '', averageRating: 0 } : { firstName: 'Shared', lastName: 'Trip', averageRating: 0 },
        vehicle: vt.vehicle,
        pickupLocation: { address: vt.departureCity || 'Dire Dawa' },
        dropoffLocation: { address: vt.destinationCity || '' },
        fare: { totalFare: vt.totalCollected || 0 },
        createdAt: vt.departureTime || vt.createdAt,
        seats: vt.seats,
        vehicleTrip: vt
      }));
      
      setTrips([...regularTrips, ...normalizedVT]);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load trips');
    } finally {
      if (!backgroundRefresh) setLoading(false);
    }
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const activeTrip = trips.find(trip => ACTIVE_STATUSES.includes(trip.status));
  const activeTripId = activeTrip?._id;

  useEffect(() => {
    if (!activeTripId || !navigator.geolocation) return undefined;
    const watchId = navigator.geolocation.watchPosition(
      position => {
        const coordinates = [position.coords.longitude, position.coords.latitude];
        setCurrentLocation([position.coords.latitude, position.coords.longitude]);
        emitLocationUpdate(coordinates, activeTripId);
      },
      error => console.error('Geolocation error:', error),
      { enableHighAccuracy: true, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeTripId, emitLocationUpdate]);

  const hasScheduledIntercityTrip = trips.some(trip => (
    trip.isVehicleTrip
    && trip.rideType === 'intercity'
    && ['scheduled', 'boarding'].includes(trip.status)
  ));

  useEffect(() => {
    if (activeTrip?.status !== 'in_progress' && !hasScheduledIntercityTrip) return undefined;
    const timerId = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(timerId);
  }, [activeTrip?._id, activeTrip?.status, hasScheduledIntercityTrip]);

  const activeTarget = activeTrip
    ? getLocationCoordinates(activeTrip.status === 'in_progress' ? activeTrip.dropoffLocation : activeTrip.pickupLocation)
    : null;
  const activeDistanceKm = currentLocation && activeTarget
    ? getDistanceKm(currentLocation, activeTarget)
    : null;
  const activeEtaMinutes = activeDistanceKm === null
    ? null
    : Math.max(1, Math.ceil(activeDistanceKm / (activeTrip?.rideType === 'intercity' ? 60 : 25) * 60));
  const activeDurationMinutes = activeTrip?.startTime
    ? Math.max(0, Math.floor((clockNow - new Date(activeTrip.startTime).getTime()) / 60000))
    : null;

  const sortedTrips = [...trips].sort((a, b) => {
    const aActive = ACTIVE_STATUSES.includes(a.status) ? 0 : 1;
    const bActive = ACTIVE_STATUSES.includes(b.status) ? 0 : 1;
    return aActive - bActive || new Date(b.createdAt) - new Date(a.createdAt);
  });
  const scannableTrips = trips.filter(trip => (
    trip.isVehicleTrip
    && trip.rideType === 'intercity'
    && ['scheduled', 'boarding'].includes(trip.status)
  ));
  const selectedScanTrip = scannableTrips.length === 1
    ? scannableTrips[0]
    : scannableTrips.find(trip => trip._id === scanTripId);
  const totalPages = Math.max(1, Math.ceil(sortedTrips.length / PAGE_SIZE));
  const pagedTrips = sortedTrips.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const verifyTicket = useCallback(async (code) => {
    const value = String(code || '').trim();
    if (!value) return;
    setVerifyingTicket(true);
    try {
      const request = { bookingCode: value };
      if (scannerTrip?._id) request.tripId = scannerTrip._id;
      const response = await ridesAPI.verifyIntercityTicket(request);
      setScanResult({ success: true, ...response.data });
      setPendingTicketCode(response.data.checkedIn ? '' : value);
      setCheckInError('');
      setScannerStatus(response.data.checkedIn
        ? 'This passenger ticket was already checked in.'
        : 'Review the passenger identity and seat assignment, then confirm check-in.');
      setTicketCode('');
    } catch (err) {
      setPendingTicketCode('');
      setScanResult({ success: false, message: err.response?.data?.error || 'Invalid or expired ticket' });
      setScannerStatus('Ticket not accepted. Resume the camera to try again.');
    } finally {
      setVerifyingTicket(false);
    }
  }, [scannerTrip]);

  const confirmPassengerCheckIn = async () => {
    if (!pendingTicketCode) return;
    setVerifyingTicket(true);
    setCheckInError('');
    try {
      const request = { ticketToken: pendingTicketCode };
      if (scannerTrip?._id) request.tripId = scannerTrip._id;
      const response = await ridesAPI.checkInIntercityTicket(request);
      setScanResult(current => ({ ...current, ...response.data, success: true }));
      setPendingTicketCode('');
      setScannerStatus('Passenger checked in. Scan the next passenger ticket or close the scanner.');
    } catch (err) {
      setCheckInError(err.response?.data?.error || 'Unable to check in this passenger. Verify the ticket and try again.');
    } finally {
      setVerifyingTicket(false);
    }
  };

  const startIntercityTrip = async (tripId) => {
    setTripActionId(tripId);
    try {
      await ridesAPI.startIntercityTrip(tripId);
      await fetchTrips(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to start trip');
    } finally {
      setTripActionId(null);
    }
  };

  const completeIntercityTrip = async (tripId) => {
    setTripActionId(tripId);
    try {
      await ridesAPI.completeIntercityTrip(tripId);
      await fetchTrips(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to complete trip');
    } finally {
      setTripActionId(null);
    }
  };

  const scanTicketImage = async (file) => {
    if (!file) return;
    stopScanner('Reading ticket image…');
    const imageUrl = URL.createObjectURL(file);
    setScanResult(null);
    setVerifyingTicket(true);
    try {
      const reader = new BrowserQRCodeReader();
      const result = await reader.decodeFromImageUrl(imageUrl);
      await verifyTicket(result.getText());
    } catch (scanError) {
      setScanResult({ success: false, message: 'No readable QR code found in that image. Try a clearer crop or use the camera.' });
    } finally {
      URL.revokeObjectURL(imageUrl);
      setVerifyingTicket(false);
      if (ticketImageInputRef.current) ticketImageInputRef.current.value = '';
    }
  };

  const stopScanner = useCallback((status = 'Camera paused') => {
    scannerSessionRef.current += 1;
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    setScannerReady(false);
    setScannerStatus(status);
  }, []);

  const startScanner = (trip) => {
    setScannerTrip(trip);
    setScannerAttempt((current) => current + 1);
    setScanResult(null);
    setPendingTicketCode('');
    setCheckInError('');
    setScannerReady(false);
    setScannerStatus('Requesting camera access…');
    setShowScanner(true);
  };

  useEffect(() => {
    if (!showScanner) return undefined;
    const sessionId = ++scannerSessionRef.current;
    let scanHandled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setScannerStatus('Camera unavailable here. Scan a ticket image or enter its code.');
      setScanResult({
        success: false,
        message: 'Camera scanning requires HTTPS and a supported browser. Enter the booking code manually.'
      });
      return () => {
        if (scannerSessionRef.current === sessionId) scannerSessionRef.current += 1;
      };
    }

    const reader = new BrowserQRCodeReader();
    reader.decodeFromVideoDevice(
      undefined,
      videoRef.current,
      (result, error, controls) => {
        if (!result || scanHandled || scannerSessionRef.current !== sessionId) return;
        scanHandled = true;
        controls.stop();
        stopScanner('Checking scanned ticket…');
        verifyTicket(result.getText());
      }
    ).then(controls => {
      if (scannerSessionRef.current !== sessionId) {
        controls.stop();
        return;
      }
      scannerControlsRef.current = controls;
      setScannerReady(true);
      setScannerStatus('Camera ready. Center the QR code in the frame.');
    }).catch(error => {
      if (scannerSessionRef.current !== sessionId) return;
      setScannerStatus(error.name === 'NotAllowedError'
        ? 'Camera permission denied. Allow camera access, or use an image/manual code.'
        : 'Could not start camera. Use an image or enter the booking code.');
      setScanResult({
        success: false,
        message: error.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access or enter the booking code manually.'
          : 'Unable to start the camera. Enter the booking code manually.'
      });
    });

    return () => {
      if (scannerSessionRef.current === sessionId) scannerSessionRef.current += 1;
      scannerControlsRef.current?.stop();
      scannerControlsRef.current = null;
      setScannerReady(false);
    };
  }, [showScanner, scannerAttempt, stopScanner, verifyTicket]);

  if (loading) {
    return (
      <div className="driver-page">
        <h1 className="page-title">{t('driver.myTrips')}</h1>
        <div className="driver-trips-list">
          {[1, 2, 3].map(i => (
            <div key={i} className="skeleton-card" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="driver-page">
      <h1 className="page-title">{t('driver.myTrips')}</h1>
      {scannableTrips.length > 0 && (
        <div className="driver-scanner-launcher">
          {scannableTrips.length > 1 && (
            <select
              aria-label="Select intercity trip to scan"
              value={selectedScanTrip?._id || ''}
              onChange={event => setScanTripId(event.target.value)}
            >
              <option value="">Select a trip to scan</option>
              {scannableTrips.map(trip => (
                <option key={trip._id} value={trip._id}>
                  {translateCity(trip.pickupLocation?.address || 'Dire Dawa')} → {translateCity(trip.dropoffLocation?.address || 'Destination')}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn btn-primary driver-scanner-launcher__button"
            disabled={!selectedScanTrip}
            onClick={() => startScanner(selectedScanTrip)}
          >
            <FaQrcode /> Scan Boarding Ticket
          </button>
        </div>
      )}

      <div className="tabs">
        {tabs.map(tab => (
          <button
            key={tab.id}
            className={`tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && <div className="error-banner" onClick={() => setError(null)}>{error}</div>}

      {trips.length === 0 ? (
        <EmptyState
          icon={<EmptyStateIllustration type="rides" />}
          title={t('driver.noTrips')}
          description={t('driver.noTripsDesc')}
        />
      ) : (
        <div className="driver-trips-list">
          {pagedTrips.map(trip => {
            const departureTime = new Date(trip.vehicleTrip?.departureTime).getTime();
            const startWindowOpensAt = departureTime - tripStartWindowMinutes * 60 * 1000;
            const departureGraceEndsAt = departureTime + departureGraceMinutes * 60 * 1000;
            const isIntercitySchedule = trip.isVehicleTrip && trip.rideType === 'intercity';
            const isPastDepartureGrace = isIntercitySchedule
              && Number.isFinite(departureTime)
              && clockNow > departureGraceEndsAt;
            const isBackendOverdue = isIntercitySchedule && trip.vehicleTrip?.delayStatus === 'overdue';
            const isOverdue = isPastDepartureGrace || isBackendOverdue;
            const canStartTrip = Number.isFinite(departureTime)
              && clockNow >= startWindowOpensAt
              && clockNow <= departureGraceEndsAt
              && !isBackendOverdue;
            const minutesUntilStart = Number.isFinite(departureTime)
              ? Math.max(0, Math.ceil((startWindowOpensAt - clockNow) / 60000))
              : null;
            return (
            <Card key={trip._id} className="driver-trip-item" padding="md">
              <div className="driver-trip-route">
                <div className="trip-point">
                  <div className="loc-dot pickup" />
                  <span>{translateCity(trip.pickup?.address || trip.pickupLocation?.address || 'Pickup')}</span>
                </div>
                <div className="trip-point">
                  <div className="loc-dot dropoff" />
                  <span>{translateCity(trip.dropoff?.address || trip.dropoffLocation?.address || 'Dropoff')}</span>
                </div>
                <div className="driver-trip-date">
                  <FaCalendar /> {formatDate(trip.createdAt)}
                </div>
              </div>
                {trip.isVehicleTrip && (
                <div style={{ padding: '6px 10px', background: 'var(--primary-50)', borderRadius: 6, margin: '6px 0', fontSize: 12, fontWeight: 600, color: 'var(--primary)' }}>
                  {trip.rideType === 'intercity' ? tr('driver.intercitySchedule', 'Intercity Schedule') : tr('driver.sharedRide', 'Shared Ride')} · {trip.seats?.filter(s => s.status === 'occupied' || s.status === 'booked' || s.status === 'reserved').length || 0} {tr('driver.ofLabel', 'of')} {trip.seats?.length || 0} {tr('driver.seatsLabel', 'seats')}
                </div>
              )}
              <div className="driver-trip-meta">
                <span className="driver-trip-fare">{trip.fare?.totalFare || trip.fare?.total || 0} ETB</span>
                {trip.rating?.driver && (
                  <span className="driver-trip-rating">
                    <FaStar /> {trip.rating.driver}
                  </span>
                )}
                {ACTIVE_STATUSES.includes(trip.status) && (
                  <span className="status-badge ongoing-badge">{tr('driver.ongoingBadge', 'ONGOING')}</span>
                )}
                <span className={`status-badge ${trip.status}`}>
                  {translateStatus(trip.status) !== trip.status ? translateStatus(trip.status) : formatTripStatus(trip.status)}
                </span>
                {isOverdue && ['scheduled', 'boarding'].includes(trip.status) && (
                  <span className="status-badge overdue">{tr('driver.overdueBadge', 'Overdue')}</span>
                )}
                <div className="driver-trip-actions">
                  <button
                    className="driver-chat-btn"
                    onClick={(e) => { e.stopPropagation(); setSelectedTrip(trip); setShowDetailModal(true); }}
                  >
                    <FaEye /> {tr('driver.detailsBtn', 'Details')}
                  </button>
                  {trip.isVehicleTrip && trip.rideType === 'intercity' && trip.status === 'boarding' && canStartTrip && (
                    <button
                      className="driver-chat-btn"
                      disabled={tripActionId === trip._id}
                      onClick={() => startIntercityTrip(trip._id)}
                    >
                      {tripActionId === trip._id ? tr('driver.startingTrip', 'Starting…') : tr('driver.startTripBtn', 'Start Trip')}
                    </button>
                  )}
                  {trip.isVehicleTrip && trip.rideType === 'intercity' && trip.status === 'in_progress' && (
                    <button className="driver-chat-btn" onClick={() => completeIntercityTrip(trip._id)}>{tr('driver.completeTripBtn', 'Complete Trip')}</button>
                  )}
                  <button
                    className="driver-chat-btn"
                    onClick={() => setChatTrip(trip)}
                  >
                    <FaComment /> {tr('driver.chatBtn', 'Chat')}
                    {chatUnread[trip._id] > 0 && (
                      <span className="chat-unread-badge" style={{ position: 'absolute', top: -6, right: -6 }}>{chatUnread[trip._id]}</span>
                    )}
                  </button>
                </div>
              </div>
              {isOverdue && ['scheduled', 'boarding'].includes(trip.status) ? (
                <p className="driver-intercity-trip-guidance driver-intercity-trip-guidance--overdue" role="status">
                  {tr('driver.overdueGuidance', 'The departure grace period has passed. This trip is overdue and cannot be started; await passenger refund requests and admin review.')}
                </p>
              ) : trip.isVehicleTrip && trip.rideType === 'intercity' && trip.status === 'scheduled' ? (
                <p className="driver-intercity-trip-guidance">
                  Scan and check in a passenger ticket to open boarding. The trip can start{' '}
                  {tripStartWindowMinutes === 0
                    ? 'at or after departure.'
                    : `within ${tripStartWindowMinutes} minutes of departure.`}
                </p>
              ) : trip.isVehicleTrip && trip.rideType === 'intercity' && trip.status === 'boarding' && !canStartTrip ? (
                <p className="driver-intercity-trip-guidance">
                  Starting opens {tripStartWindowMinutes === 0 ? 'at departure' : `${tripStartWindowMinutes} minutes before departure`}
                  {minutesUntilStart !== null ? ` (about ${minutesUntilStart} min from now)` : '.'}.
                </p>
              ) : null}
              {ACTIVE_STATUSES.includes(trip.status) && (
                <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, background: 'var(--bg-secondary)', color: 'var(--text-secondary)', fontSize: 13 }}>
                  <strong style={{ color: 'var(--primary)' }}>{getNextStep(trip.status)}</strong>
                  {trip._id === activeTripId && activeDistanceKm !== null && (
                    <div style={{ marginTop: 5 }}>
                      Approx. {activeDistanceKm < 1
                        ? `${Math.round(activeDistanceKm * 1000)} m`
                        : `${activeDistanceKm.toFixed(1)} km`} to {trip.status === 'in_progress' ? 'drop-off' : 'pickup'}
                      {activeEtaMinutes !== null && ` · about ${activeEtaMinutes} min`}
                    </div>
                  )}
                  {trip._id === activeTripId && trip.status === 'in_progress' && activeDurationMinutes !== null && (
                    <div style={{ marginTop: 4 }}>Trip time: {activeDurationMinutes} min</div>
                  )}
                  {trip._id === activeTripId && trip.status === 'in_progress' && Number.isFinite(Number(trip.actualDistance)) && (
                    <div style={{ marginTop: 4 }}>Distance traveled: {Number(trip.actualDistance).toFixed(1)} km</div>
                  )}
                  <button
                    type="button"
                    className="driver-chat-btn"
                    onClick={() => navigate('/driver')}
                    style={{ marginTop: 8 }}
                  >
                    Continue trip
                  </button>
                </div>
              )}
            </Card>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="driver-pagination" aria-label="Pagination">
          <button
            className="pagination-btn"
            disabled={page <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
          >
            {t('common.previous') || 'Previous'}
          </button>
          <span className="pagination-info">{t('passenger.pageOf', { current: page, total: totalPages })}</span>
          <button
            className="pagination-btn"
            disabled={page >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
          >
            {t('common.next') || 'Next'}
          </button>
        </div>
      )}

      {chatTrip && (
        <InAppChat
          isOpen={!!chatTrip}
          onClose={() => setChatTrip(null)}
          tripId={chatTrip._id}
          driverName={`${chatTrip.passenger?.firstName || ''} ${chatTrip.passenger?.lastName || ''}`.trim() || 'Passenger'}
          socket={socket}
          role="driver"
          isVehicleTrip={Boolean(chatTrip.isVehicleTrip)}
          tripStatus={chatTrip.status}
          route={
            (chatTrip.pickup?.address || chatTrip.pickupLocation?.address) &&
            (chatTrip.dropoff?.address || chatTrip.dropoffLocation?.address)
              ? `${chatTrip.pickup?.address || chatTrip.pickupLocation.address} → ${chatTrip.dropoff?.address || chatTrip.dropoffLocation.address}`
              : ''
          }
        />
      )}

      <Modal
        isOpen={showScanner}
        onClose={() => { stopScanner(); setShowScanner(false); setScannerTrip(null); }}
        title={`Scan ticket${scannerTrip?.dropoffLocation?.address ? ` · ${scannerTrip.dropoffLocation.address}` : ''}`}
      >
        <div className="driver-ticket-scanner">
          <div className="driver-ticket-scanner__viewport">
            <video ref={videoRef} autoPlay muted playsInline />
            <div className="driver-ticket-scanner__frame" aria-hidden="true"><span /></div>
            {!scannerReady && (
              <div className="driver-ticket-scanner__loading">
                <FaCamera />
                <span>{scannerStatus || 'Starting camera…'}</span>
              </div>
            )}
          </div>
          <p className="driver-ticket-scanner__hint" role="status">
            {scannerReady
              ? 'Keep the passenger QR code well lit, steady, and centered inside the frame.'
              : 'Allow camera access when prompted, or use a ticket image or booking code below.'}
          </p>
          <label className="driver-ticket-scanner__image-button">
            <FaImage /> Scan from ticket image
            <input
              ref={ticketImageInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={event => scanTicketImage(event.target.files?.[0])}
            />
          </label>
          <div className="driver-ticket-scanner__manual">
            <label htmlFor="driver-ticket-code">Or enter passenger ticket QR text or link</label>
            <div>
              <input
                id="driver-ticket-code"
                value={ticketCode}
                onChange={event => setTicketCode(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && ticketCode.trim() && !verifyingTicket) {
                    stopScanner('Checking booking code…');
                    verifyTicket(ticketCode);
                  }
                }}
                placeholder="DIRS-..."
              />
              <button
                className="btn btn-primary"
                disabled={!ticketCode.trim() || verifyingTicket}
                onClick={() => {
                  stopScanner('Checking booking code…');
                  verifyTicket(ticketCode);
                }}
              >
                {verifyingTicket ? 'Checking…' : 'Verify ticket'}
              </button>
            </div>
          </div>
          {scanResult && (
            <div className={`driver-ticket-scanner__result ${scanResult.success ? 'is-success' : 'is-error'}`} role={scanResult.success ? 'status' : 'alert'}>
              {scanResult.success && <FaCheckCircle />}
              <span>{scanResult.success
                ? scanResult.checkedIn
                  ? 'Passenger ticket is already checked in.'
                  : 'Ticket valid. Confirm the passenger identity before check-in.'
                : scanResult.message}</span>
            </div>
          )}
          {scanResult?.success && scanResult.ticket && (
            <div className="driver-ticket-scanner__passenger" aria-label="Passenger ticket details">
              <strong>Passenger identity — verify before boarding</strong>
              <span>Name: {scanResult.ticket.passengerName || 'Not provided'}</span>
              <span>National ID: {scanResult.ticket.nationalId || 'Not available on this legacy ticket'}</span>
              <span>Route: {scanResult.ticket.from} → {scanResult.ticket.to}</span>
              <span>Seat(s): {scanResult.ticket.seatNumbers?.join(', ') || 'Not listed'}</span>
              {scanResult.checkedIn
                ? <strong>Already checked in</strong>
                : pendingTicketCode && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={verifyingTicket}
                    onClick={confirmPassengerCheckIn}
                  >
                    {verifyingTicket ? 'Checking in…' : 'Confirm passenger check-in'}
                  </button>
                )}
              {checkInError && <span className="driver-ticket-scanner__checkin-error" role="alert">{checkInError}</span>}
            </div>
          )}
          {!scannerReady && !verifyingTicket && scannerTrip && (
            <button
              type="button"
              className="btn btn-primary driver-ticket-scanner__resume"
              onClick={() => startScanner(scannerTrip)}
            >
              {scanResult?.checkedIn ? 'Scan next ticket' : 'Resume camera'}
            </button>
          )}
        </div>
      </Modal>

      <Modal isOpen={showDetailModal} onClose={() => setShowDetailModal(false)} title={t('driver.tripDetails') || 'Trip Details'}>
        {selectedTrip && (
          <div className="driver-trip-detail">
            <div className="driver-trip-detail__status">
              <div>
                <span className="driver-trip-detail__eyebrow">{t('admin.status') || 'Trip status'}</span>
                <strong>{formatTripStatus(selectedTrip.status)}</strong>
              </div>
              <Badge variant={getTripStatusVariant(selectedTrip.status)} dot>
                {formatTripStatus(selectedTrip.status)}
              </Badge>
            </div>

            <div className="driver-trip-detail__route">
              <div className="driver-trip-detail__stop driver-trip-detail__stop--pickup">
                <span className="driver-trip-detail__stop-icon"><FaMapMarkerAlt /></span>
                <div className="driver-trip-detail__stop-copy">
                  <span>{t('admin.pickup') || 'Pickup'}</span>
                  <strong>{selectedTrip.pickup?.address || selectedTrip.pickupLocation?.address || 'N/A'}</strong>
                </div>
              </div>
              <div className="driver-trip-detail__route-line" />
              <div className="driver-trip-detail__stop driver-trip-detail__stop--dropoff">
                <span className="driver-trip-detail__stop-icon"><FaMapMarkerAlt /></span>
                <div className="driver-trip-detail__stop-copy">
                  <span>{t('admin.dropoff') || 'Dropoff'}</span>
                  <strong>{selectedTrip.dropoff?.address || selectedTrip.dropoffLocation?.address || 'N/A'}</strong>
                </div>
              </div>
            </div>

            <div className="driver-trip-detail__summary">
              <div className="driver-trip-detail__info">
                <span className="driver-trip-detail__info-icon"><FaUser /></span>
                <div>
                  <span className="driver-trip-detail__eyebrow">{t('admin.passenger') || 'Passenger'}</span>
                  <strong>
                    {`${selectedTrip.passenger?.firstName || ''} ${selectedTrip.passenger?.lastName || ''}`.trim() || 'Passenger'}
                  </strong>
                </div>
              </div>
              <div className="driver-trip-detail__info driver-trip-detail__info--fare">
                <span className="driver-trip-detail__info-icon"><FaMoneyBillWave /></span>
                <div>
                  <span className="driver-trip-detail__eyebrow">{t('admin.fare') || 'Fare'}</span>
                  <strong>ETB {formatFare(selectedTrip.fare?.totalFare ?? selectedTrip.fare?.total ?? 0)}</strong>
                </div>
              </div>
            </div>

            <div className="driver-trip-detail__date">
              <FaCalendar />
              <div>
                <span className="driver-trip-detail__eyebrow">{t('admin.date') || 'Trip date'}</span>
                <strong>
                  {selectedTrip.createdAt && !Number.isNaN(new Date(selectedTrip.createdAt).getTime())
                    ? new Date(selectedTrip.createdAt).toLocaleString()
                    : 'N/A'}
                </strong>
              </div>
            </div>

            {selectedTrip.isVehicleTrip && selectedTrip.vehicleTrip && (
              <div className="driver-trip-detail__extras">
                <div>
                  <FaCar />
                  <span>
                    {selectedTrip.vehicleTrip.vehicle?.plateNumber || 'N/A'}
                    {' · '}
                    {selectedTrip.vehicleTrip.vehicle?.vehicleType || 'Shared Ride'}
                  </span>
                </div>
                <div>
                  <FaUsers />
                  <span>
                    {selectedTrip.vehicleTrip.seats?.filter(seat => seat.status === 'occupied' || seat.status === 'reserved').length || 0}
                    {' of '}
                    {selectedTrip.vehicleTrip.seats?.length || 0} seats
                  </span>
                </div>
              </div>
            )}

            {selectedTrip.passengerRating?.rating && (
              <div className="driver-trip-detail__rating" style={{ alignItems: 'flex-start' }}>
                <FaStar />
                <div>
                  <span>Passenger review: {selectedTrip.passengerRating.rating}/5</span>
                  {selectedTrip.passengerRating.comment && (
                    <p style={{ margin: '6px 0 0', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                      “{selectedTrip.passengerRating.comment}”
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default DriverTrips;
