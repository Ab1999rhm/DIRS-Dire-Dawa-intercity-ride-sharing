import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import {
  FaMapMarkerAlt, FaCar, FaStar, FaPhone, FaShareAlt, FaExclamationTriangle,
  FaClock, FaCheckCircle, FaArrowLeft,
  FaRoute, FaUser, FaMotorcycle, FaShuttleVan, FaBus, FaBolt,
  FaPlay, FaFlag, FaSms, FaTimes, FaRoute as FaRouteIcon, FaDownload,
  FaQuestionCircle, FaSuitcase, FaDollarSign, FaShieldAlt, FaUserSlash, FaEllipsisH,
  FaComments, FaQrcode
} from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { ridesAPI, sosAPI, reportAPI, ratingsAPI, paymentsAPI } from '../../services/api';
import { useToast } from '../../components/common/Toast';
import { Button } from '../../components/common';
import Modal from '../../components/common/Modal';
import FlexibleMap from '../../components/common/FlexibleMap';
import DigitalTicketModal from '../../components/passenger/DigitalTicketModal';
import InAppChat from '../../components/passenger/InAppChat';
import './Passenger.css';

const pickupIcon = L.divIcon({
  className: 'custom-marker',
  html: '<div style="background:#16a34a;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">P</div>',
  iconSize: [28, 28], iconAnchor: [14, 14],
});
const dropoffIcon = L.divIcon({
  className: 'custom-marker',
  html: '<div style="background:#dc2626;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">D</div>',
  iconSize: [28, 28], iconAnchor: [14, 14],
});

const STATUS_STEPS = [
  { key: 'pending', labelKey: 'passenger.requested', icon: <FaClock /> },
  { key: 'driver_arriving', labelKey: 'passenger.accepted', icon: <FaCheckCircle /> },
  { key: 'driver_arrived', labelKey: 'passenger.arrived', icon: <FaMapMarkerAlt /> },
  { key: 'in_progress', labelKey: 'passenger.inProgress', icon: <FaCar /> },
  { key: 'completed', labelKey: 'passenger.completedStatus', icon: <FaFlag /> },
];

const parseTripCoordinates = (input) => {
  if (!input) return null;
  const coordinates = input.coordinates || input;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  let [first, second] = coordinates.map(Number);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
  if (first > 30 && second < 20) [first, second] = [second, first];
  return [first, second];
};

const getVehicleIcon = (type) => {
  switch (type) {
    case 'bajaj': return <FaShuttleVan />;
    case 'minivan': return <FaShuttleVan />;
    case 'minibus': return <FaBus />;
    case 'bus': return <FaBus />;
    default: return <FaCar />;
  }
};

const getDriverAverageRating = (driver) => {
  const value = Number(driver?.user?.averageRating ?? driver?.averageRating ?? driver?.rating);
  return Number.isFinite(value) && value > 0 ? value : null;
};

const PassengerTripDetail = () => {
  const { tripId } = useParams();
  const { t } = useLanguage();
  const { user, socket, driverLocation, tripStatusUpdate } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [searchParams] = useSearchParams();
  const isHelpMode = searchParams.get('help') === 'true';
  const isChapaReturn = searchParams.get('payment') === 'chapa';

  const [trip, setTrip] = useState(null);
  const [tripPayment, setTripPayment] = useState(null);
  const [paymentQuote, setPaymentQuote] = useState(null);
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [liveRoute, setLiveRoute] = useState(null);
  const [journeyPath, setJourneyPath] = useState([]);
  const [routeDeviationActive, setRouteDeviationActive] = useState(false);
  const [chapaPaymentStatus, setChapaPaymentStatus] = useState(null);
  const [paymentRetrying, setPaymentRetrying] = useState(false);
  const [paymentMethodOverride, setPaymentMethodOverride] = useState('');
  const [clockNow, setClockNow] = useState(Date.now());
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('trips');
  const [mapLoaded, setMapLoaded] = useState(false);

  // Real-world modals state
  const [showChat, setShowChat] = useState(false);
  const [showTicket, setShowTicket] = useState(false);
  const [showReportSection, setShowReportSection] = useState(false);

  // Report issue state
  const [reportCategory, setReportCategory] = useState('');
  const [reportDescription, setReportDescription] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  // SOS state
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [sosLocation, setSosLocation] = useState(null);
  const [sosSending, setSosSending] = useState(false);
  const [sosType, setSosType] = useState(null);
  const [sosDescription, setSosDescription] = useState('');
  const liveDriverCoordsRef = useRef(null);
  const liveRouteTargetCoordsRef = useRef(null);

  liveDriverCoordsRef.current = String(driverLocation?.tripId) === String(tripId)
    ? parseTripCoordinates(driverLocation.coordinates)
    : null;
  liveRouteTargetCoordsRef.current = parseTripCoordinates(
    trip?.status === 'in_progress' ? trip?.dropoffLocation : trip?.pickupLocation
  );

  const SOS_TYPES = [
    { type: 'accident', label: '🚗 Accident' },
    { type: 'medical', label: '🚑 Medical Emergency' },
    { type: 'harassment', label: '👮 Harassment / Security' },
    { type: 'theft', label: '💰 Theft' },
    { type: 'fire', label: '🔥 Fire' },
    { type: 'breakdown', label: '⚙️ Vehicle Breakdown' },
    { type: 'other', label: '⚠️ Other Emergency' },
  ];

  useEffect(() => {
    fetchTripDetail();
  }, [tripId]);

  useEffect(() => {
    if (!socket || !tripId) return undefined;
    const joinTrip = () => socket.emit('join_trip', tripId);
    if (socket.connected) joinTrip();
    socket.on('connect', joinTrip);
    return () => {
      socket.off('connect', joinTrip);
      if (socket.connected) socket.emit('leave_trip', tripId);
    };
  }, [socket, tripId]);

  useEffect(() => {
    if (
      trip?.status !== 'in_progress' ||
      String(driverLocation?.tripId) !== String(tripId)
    ) return;

    const coordinates = parseTripCoordinates(driverLocation.coordinates);
    if (!coordinates) return;

    setJourneyPath(previousPath => {
      const lastPoint = previousPath[previousPath.length - 1];
      if (
        lastPoint &&
        Math.abs(lastPoint[0] - coordinates[0]) < 0.00001 &&
        Math.abs(lastPoint[1] - coordinates[1]) < 0.00001
      ) {
        return previousPath;
      }
      return [...previousPath, coordinates].slice(-500);
    });
  }, [driverLocation, trip?.status, tripId]);

  useEffect(() => {
    if (!tripStatusUpdate || String(tripStatusUpdate.tripId || tripStatusUpdate._id) !== String(tripId)) return;
    setTrip(prev => prev ? {
      ...prev,
      ...(tripStatusUpdate.ride || {}),
      ...tripStatusUpdate,
      status: tripStatusUpdate.status || prev.status,
      isLiveShared: ['completed', 'cancelled'].includes(tripStatusUpdate.status)
        ? false
        : prev.isLiveShared
    } : prev);
  }, [tripStatusUpdate, tripId]);

  useEffect(() => {
    const activeStatus = ['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip?.status);
    if (!activeStatus || !liveDriverCoordsRef.current || !liveRouteTargetCoordsRef.current) {
      setLiveRoute(null);
      return undefined;
    }

    let cancelled = false;
    const refreshLiveRoute = async () => {
      const driverCoords = liveDriverCoordsRef.current;
      const targetCoords = liveRouteTargetCoordsRef.current;
      if (!driverCoords || !targetCoords) return;
      try {
        const isIntercity = ['intercity', 'inter_city'].includes(trip.rideType);
        const res = await ridesAPI.estimate({
          pickup: { coordinates: driverCoords },
          dropoff: { coordinates: targetCoords },
          vehicleType: isIntercity ? 'intercity' : 'intra_city'
        });
        if (!cancelled && Number.isFinite(Number(res.data?.distance))) {
          setLiveRoute({
            distKm: res.data.distance,
            durationMin: res.data.duration,
            geometry: res.data.geometry || null,
            source: res.data.routeSource || 'haversine'
          });
        }
      } catch (error) {
        if (!cancelled) {
          setLiveRoute(null);
          console.error('Failed to update live trip route:', error);
        }
      }
    };
    refreshLiveRoute();
    const intervalId = setInterval(refreshLiveRoute, 15000);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [
    trip?.status,
    trip?.rideType,
    tripId,
    Boolean(liveDriverCoordsRef.current)
  ]);

  useEffect(() => {
    if (!socket || !tripId) return undefined;
    const handleRouteDeviation = (event) => {
      if (String(event?.tripId) !== String(tripId)) return;
      setRouteDeviationActive(event.status === 'off_route');
    };
    socket.on('trip_route_deviation', handleRouteDeviation);
    return () => socket.off('trip_route_deviation', handleRouteDeviation);
  }, [socket, tripId]);

  useEffect(() => {
    if (!['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip?.status)) return undefined;
    const intervalId = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [trip?.status]);

  const fetchTripDetail = async () => {
    setLoading(true);
    try {
      const res = await ridesAPI.tripDetails(tripId);
      const loadedTrip = res.data.trip || res.data;
      setTrip(loadedTrip);
      setRatingValue(Number(loadedTrip.passengerRating?.rating) || 0);
      setRatingComment(loadedTrip.passengerRating?.comment || '');
      setJourneyPath((loadedTrip.actualRoute || [])
        .map(point => parseTripCoordinates(point.coordinates))
        .filter(Boolean));
      setRouteDeviationActive(Boolean(loadedTrip.routeDeviationActive));
    } catch (err) {
      toast.error('Failed to load trip details');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchChapaPaymentStatus = useCallback(async () => {
    const res = await paymentsAPI.verifyTrip(tripId);
    return res.data?.status || 'pending';
  }, [tripId]);

  const refreshTripPaymentStatus = useCallback(async () => {
    const res = await paymentsAPI.tripStatus(tripId);
    setTripPayment(res.data?.payment || null);
    setPaymentQuote(res.data?.quote || null);
    return res.data?.payment || null;
  }, [tripId]);

  useEffect(() => {
    if (trip?.status !== 'completed') return undefined;
    let active = true;
    refreshTripPaymentStatus().catch(error => {
      if (active) console.error('Unable to load trip payment status:', error);
    });
    return () => { active = false; };
  }, [trip?.status, refreshTripPaymentStatus]);

  useEffect(() => {
    if (!isChapaReturn) return undefined;

    let active = true;
    let attempts = 0;
    let timerId;
    setChapaPaymentStatus('checking');

    const pollStatus = async () => {
      try {
        const status = await fetchChapaPaymentStatus();
        if (!active) return;
        setChapaPaymentStatus(status);
        if (status === 'completed') {
          await refreshTripPaymentStatus();
          return;
        }
        if (status === 'failed') return;
      } catch (error) {
        if (active) {
          console.error('Unable to verify Chapa payment:', error);
          setChapaPaymentStatus('checking');
        }
      }

      attempts += 1;
      if (active && attempts < 12) {
        timerId = setTimeout(pollStatus, 5000);
      } else if (active) {
        setChapaPaymentStatus('pending');
      }
    };

    pollStatus();
    return () => {
      active = false;
      clearTimeout(timerId);
    };
  }, [fetchChapaPaymentStatus, isChapaReturn, refreshTripPaymentStatus]);

  const handleCheckChapaPayment = async () => {
    setPaymentRetrying(true);
    try {
      const status = await fetchChapaPaymentStatus();
      setChapaPaymentStatus(status);
      await refreshTripPaymentStatus();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Unable to verify payment right now.');
    } finally {
      setPaymentRetrying(false);
    }
  };

  const handleTripPayment = async () => {
    const method = paymentMethodOverride || tripPayment?.method || trip?.payment?.method || trip?.paymentMethod || 'cash';
    const checkoutUrl = tripPayment?.checkoutUrl;
    if (method === 'chapa' && ['pending', 'processing'].includes(tripPayment?.status)) {
      if (checkoutUrl) {
        window.location.assign(checkoutUrl);
      } else {
        toast.info('This payment is still pending. Check its status before trying again.');
      }
      return;
    }

    setPaymentRetrying(true);
    try {
      const res = await paymentsAPI.process(tripId, {
        method,
        amount: Number(trip?.fare?.totalFare) || Number(trip?.estimatedFare) || 0,
        email: user?.email || 'passenger@dirs.et'
      });
      const payment = res.data?.payment || null;
      setTripPayment(payment ? {
        ...payment,
        checkoutUrl: res.data?.checkoutUrl || payment.paymentGatewayResponse?.checkoutUrl || null
      } : null);

      if (method === 'chapa' && res.data?.checkoutUrl) {
        window.location.assign(res.data.checkoutUrl);
        return;
      }

      if (payment?.status === 'completed') {
        toast.success(res.data?.simulated ? 'Demo payment confirmed.' : 'Payment confirmed.');
        refreshTripPaymentStatus().catch(error => {
          console.error('Unable to refresh confirmed payment status:', error);
        });
      } else {
        toast.error(payment?.status === 'failed' ? 'Payment failed. Your trip remains completed and unpaid; you can retry.' : 'Payment is still processing.');
      }
    } catch (error) {
      toast.error(error.response?.data?.error || 'Payment failed. Your trip remains completed and unpaid; you can retry.');
      await refreshTripPaymentStatus().catch(statusError => {
        console.error('Unable to refresh payment status:', statusError);
      });
    } finally {
      setPaymentRetrying(false);
    }
  };

  const handleSubmitTripRating = async () => {
    if (tripPayment?.status !== 'completed' && trip?.payment?.status !== 'completed') {
      toast.error('Complete the trip payment before submitting a rating.');
      return;
    }
    if (ratingValue < 1) {
      toast.error('Select a star rating before submitting your review.');
      return;
    }
    setRatingSubmitting(true);
    try {
      const response = await ratingsAPI.create(tripId, {
        rating: ratingValue,
        comment: ratingComment.trim()
      });
      setTrip(prev => prev ? { ...prev, passengerRating: response.data?.rating } : prev);
      toast.success('Your rating and comment were saved.');
    } catch (error) {
      toast.error(error.response?.data?.error || error.response?.data?.message || 'Could not save your rating. Please try again.');
    } finally {
      setRatingSubmitting(false);
    }
  };

  const REPORT_OPTIONS = [
    { key: 'vehicle_damage', label: 'Lost item', icon: FaSuitcase },
    { key: 'payment_evasion', label: 'Fare dispute', icon: FaDollarSign },
    { key: 'harassment', label: 'Safety concern', icon: FaShieldAlt },
    { key: 'reckless_driving', label: 'Driver behavior', icon: FaUserSlash },
    { key: 'other', label: 'Other', icon: FaEllipsisH },
  ];

  const handleReportIssue = async () => {
    if (!reportCategory) {
      toast.error('Please select an issue type');
      return;
    }
    setSubmittingReport(true);
    try {
      const categoryLabel = REPORT_OPTIONS.find(o => o.key === reportCategory)?.label || 'Issue';

      let location = null;
      try {
        const pos = await new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 4000, enableHighAccuracy: true })
        );
        if (pos && pos.coords) {
          location = {
            coordinates: [pos.coords.longitude, pos.coords.latitude],
            address: `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`
          };
        }
      } catch (_) {}
      if (!location && (trip?.pickupLocation?.address || trip?.dropoffLocation?.address)) {
        location = {
          coordinates: trip?.pickupLocation?.coordinates?.coordinates || trip?.pickupLocation?.coordinates,
          address: `${trip?.pickupLocation?.address || ''} → ${trip?.dropoffLocation?.address || ''}`.trim()
        };
      }

      await reportAPI.create({
        tripId,
        category: reportCategory,
        description: reportDescription.trim() || categoryLabel,
        severity: reportCategory === 'harassment' ? 'high' : 'medium',
        location,
      });
      toast.success('Issue reported successfully. We will get back to you.');
      setReportCategory('');
      setReportDescription('');
      setShowReportSection(false);
    } catch (err) {
      toast.error('Failed to submit report');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleSOS = async () => {
    if (sosSending) return;
    setSosLocation(null);
    setSosType(null);
    setSosDescription('');
    try {
      const pos = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 4000, enableHighAccuracy: true })
      );
      if (pos && pos.coords) {
        setSosLocation({
          coordinates: [pos.coords.longitude, pos.coords.latitude],
          address: `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`
        });
      }
    } catch (_) {}
    setSosModalOpen(true);
  };

  const handleSOSClose = () => {
    if (sosSending) return;
    setSosModalOpen(false);
    setSosType(null);
    setSosDescription('');
  };

  const handleSendSOS = async () => {
    setSosSending(true);
    try {
      const desc = sosDescription.trim() || sosType.label;
      await sosAPI.trigger({
        type: sosType.type,
        description: desc,
        tripId,
        location: sosLocation || null,
      });
      const locTxt = sosLocation ? ` at ${sosLocation.address}` : '';
      toast.warning(`🚨 SOS alert sent — ${sosType.label}: "${desc}"${locTxt}!`);
      setSosModalOpen(false);
      setSosType(null);
      setSosDescription('');
    } catch (err) {
      toast.error('Failed to send SOS');
    } finally {
      setSosSending(false);
    }
  };

  const handleShare = async () => {
    try {
      const response = await ridesAPI.createLiveShare(tripId);
      const shareUrl = `${window.location.origin}/shared-trip#${response.data.token}`;
      setTrip(prev => prev ? { ...prev, isLiveShared: true } : prev);

      if (navigator.share) {
        try {
          await navigator.share({
            title: 'Live trip tracking',
            text: `Follow this live trip from ${trip?.pickupLocation?.address || 'pickup'} to ${trip?.dropoffLocation?.address || 'destination'}.`,
            url: shareUrl,
          });
        } catch (shareError) {
          if (shareError.name !== 'AbortError') throw shareError;
        }
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        toast.success('Live trip link copied. Only people with this link can follow the trip.');
      } else {
        throw new Error('Your browser cannot share or copy the live trip link');
      }
    } catch (error) {
      toast.error(error.response?.data?.error || error.message || 'Could not create a live trip link');
    }
  };

  const handleStopSharing = async () => {
    try {
      await ridesAPI.revokeLiveShare(tripId);
      setTrip(prev => prev ? { ...prev, isLiveShared: false } : prev);
      toast.success('Live trip sharing stopped');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not stop live trip sharing');
    }
  };

  const callDriver = () => {
    const phone = trip?.driver?.user?.phoneNumber || trip?.driver?.phone;
    if (phone) {
      window.location.href = `tel:${phone}`;
    } else {
      toast.info('Driver phone number is not available yet');
    }
  };

  const handleDownloadReceipt = () => {
    const fare = trip.fare || {};
    const driver = trip.driver || {};
    const driverRating = getDriverAverageRating(driver);
    const pickup = trip.pickupLocation?.address || 'N/A';
    const dropoff = trip.dropoffLocation?.address || 'N/A';
    const date = new Date(trip.createdAt).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });

    const receipt = `
========================================
           TRIP RECEIPT
========================================
Date: ${date}
Trip ID: ${trip._id}
----------------------------------------
FROM: ${pickup}
TO:   ${dropoff}
----------------------------------------
Vehicle: ${trip.vehicleType || 'N/A'}
Status: ${trip.status || 'N/A'}
----------------------------------------
Fare Breakdown:
  Base Fare:     ETB ${fare.baseFare || 0}
  Distance:      ETB ${fare.distanceFare || 0}
  Time:          ETB ${fare.timeFare || 0}
  Surge:         ETB ${fare.surge || 0}
  Platform Fee:  ETB ${fare.platformFee || 0}
----------------------------------------
TOTAL:           ETB ${fare.total || trip.estimatedFare || 0}
----------------------------------------
Driver: ${driver.user?.firstName || driver.firstName || 'N/A'} ${driver.user?.lastName || driver.lastName || ''}
Driver rating: ${driverRating ? `${driverRating.toFixed(1)}/5` : 'No ratings yet'}
========================================
        Thank you for riding!
========================================
    `.trim();

    const blob = new Blob([receipt], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `receipt-${trip._id || 'trip'}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('Receipt downloaded');
  };

  const getStatusIndex = (status) => {
    const statusAliases = { accepted: 'driver_arriving', arrived: 'driver_arrived' };
    const normalizedStatus = statusAliases[status] || status;
    const idx = STATUS_STEPS.findIndex(s => s.key === normalizedStatus);
    return idx >= 0 ? idx : 0;
  };

  const currentStep = trip ? getStatusIndex(trip.status) : 0;
  const selectedPaymentMethod = paymentMethodOverride || tripPayment?.method || trip?.payment?.method || trip?.paymentMethod || 'cash';
  const currentPaymentStatus = tripPayment?.status || trip?.payment?.status || null;
  const paymentIsComplete = currentPaymentStatus === 'completed';
  const paymentCheckoutUrl = tripPayment?.checkoutUrl || trip?.payment?.paymentGatewayResponse?.checkoutUrl || null;

  if (loading) {
    return (
      <div className="passenger-page">
        <div className="passenger-header-row">
          <button onClick={() => navigate(-1)} style={{ background: 'var(--card)', border: 'none', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <FaArrowLeft />
          </button>
          <h1 className="passenger-greeting" style={{ fontSize: 18 }}>{t('passenger.tripDetailLoading')}</h1>
        </div>
        <div className="trips-list">
          {[1, 2, 3].map(i => <div key={i} className="skeleton-card" />)}
        </div>
      </div>
    );
  }

  if (!trip) {
    return (
      <div className="passenger-page">
        <div className="passenger-header-row">
          <button onClick={() => navigate(-1)} style={{ background: 'var(--card)', border: 'none', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <FaArrowLeft />
          </button>
          <h1 className="passenger-greeting" style={{ fontSize: 18 }}>{t('passenger.tripNotFound')}</h1>
        </div>
        <div className="passenger-booking-card" style={{ textAlign: 'center', padding: 40 }}>
          <FaExclamationTriangle size={40} style={{ color: 'var(--text-muted)', marginBottom: 12 }} />
          <p style={{ color: 'var(--text-muted)' }}>{t('passenger.tripNotFoundDesc')}</p>
          <button className="passenger-primary-btn" onClick={() => navigate('/passenger/trips')} style={{ marginTop: 16 }}>
            {t('passenger.backToTrips')}
          </button>
        </div>
      </div>
    );
  }

  const fare = trip.fare || {};
  const driver = trip.driver || {};
  const pickup = trip.pickupLocation?.address || 'Pickup location';
  const dropoff = trip.dropoffLocation?.address || 'Drop-off location';
  const pickupCoords = parseTripCoordinates(trip.pickupLocation);
  const dropoffCoords = parseTripCoordinates(trip.dropoffLocation);
  const liveDriverCoords = String(driverLocation?.tripId) === String(tripId)
    ? parseTripCoordinates(driverLocation.coordinates)
    : null;
  const isActiveTrip = ['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip.status);
  const distanceToTargetKm = liveRoute?.distKm ?? null;
  const distanceTraveledKm = String(driverLocation?.tripId) === String(tripId)
    ? driverLocation.actualDistance
    : trip.actualDistance;
  const etaMinutes = liveRoute?.durationMin ?? null;
  const bookedRouteDistanceKm = Number(trip.rideRequest?.route?.distance) / 1000;
  const elapsedMinutes = trip.startTime
    ? Math.max(0, Math.floor((clockNow - new Date(trip.startTime).getTime()) / 60000))
    : 0;
  const mapCenter = liveDriverCoords || pickupCoords || dropoffCoords || [9.6009, 41.8508];

  return (
    <div className="passenger-page passenger-trip-detail-page">
      {/* Header */}
      <div className="passenger-header-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button onClick={() => navigate(-1)} style={{ background: 'var(--card)', border: '1px solid var(--border-light)', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <FaArrowLeft />
          </button>
          <div>
            <h1 className="passenger-greeting" style={{ fontSize: 18 }}>{t('passenger.tripDetails')}</h1>
            <p className="passenger-location" style={{ fontSize: 12 }}>
              <FaClock /> {new Date(trip.createdAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })}
            </p>
          </div>
        </div>
      </div>

      {/* Pickup/Dropoff Header Card */}
      <div className="passenger-booking-card trip-detail-route-card" style={{ padding: '12px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <div style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--secondary)', flexShrink: 0 }}></div>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{pickup}</span>
        </div>
        <div style={{ marginLeft: 4, width: 2, height: 12, background: 'var(--border)', borderRadius: 1 }}></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
          <div style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--danger)', flexShrink: 0 }}></div>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{dropoff}</span>
        </div>
      </div>

      {/* Map Area with FlexibleMap */}
      <div className="passenger-booking-card trip-detail-map-card" style={{ padding: 0, overflow: 'hidden', height: 320, borderRadius: 16 }}>
        <FlexibleMap
          center={mapCenter}
          zoom={14}
          defaultHeight="320px"
          markers={[
            ...(pickupCoords ? [{ position: pickupCoords, icon: pickupIcon, popup: `🟢 Pickup: ${pickup}` }] : []),
            ...(dropoffCoords ? [{ position: dropoffCoords, icon: dropoffIcon, popup: `🔴 Dropoff: ${dropoff}` }] : []),
            ...(liveDriverCoords ? [{
              position: liveDriverCoords,
              icon: L.divIcon({
                className: 'custom-marker',
                html: '<div style="background:#2563eb;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">D</div>',
                iconSize: [28, 28],
                iconAnchor: [14, 14],
              }),
              popup: 'Driver location',
            }] : []),
          ]}
          polylinePoints={
            liveRoute?.geometry ||
            trip.rideRequest?.route?.geometry ||
            (pickupCoords && dropoffCoords ? [pickupCoords, dropoffCoords] : [])
          }
          additionalPolylinePoints={trip.status === 'in_progress' ? journeyPath : null}
          showRecenter={true}
          showFullscreen={true}
          showZoomButtons={true}
        />
      </div>

      {isActiveTrip && (
        <div className="passenger-booking-card" style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          {routeDeviationActive && (
            <div role="alert" style={{ width: '100%', padding: 10, borderRadius: 8, background: '#fffbeb', color: '#92400e', border: '1px solid #f59e0b', fontWeight: 700 }}>
              <FaExclamationTriangle /> Safety alert: the driver appears to be away from the planned route. The driver and anyone following your live link have been notified.
            </div>
          )}
          {distanceToTargetKm !== null && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FaRoute />
              <span>
                {liveRoute?.source === 'haversine' ? 'Approx. straight-line distance: ' : ''}
                {distanceToTargetKm < 1
                  ? `${Math.round(distanceToTargetKm * 1000)} m`
                  : `${distanceToTargetKm.toFixed(1)} km`} to {trip.status === 'in_progress' ? 'drop-off' : 'pickup'}
                {etaMinutes !== null && ` · ${liveRoute?.source === 'haversine' ? 'approx. ' : ''}${etaMinutes} min`}
              </span>
            </div>
          )}
          {Number.isFinite(bookedRouteDistanceKm) && bookedRouteDistanceKm > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FaRoute />
              <span>
                Planned trip distance: {bookedRouteDistanceKm.toFixed(1)} km
                {trip.rideRequest?.route?.source === 'haversine' ? ' (approximate)' : ''}
              </span>
            </div>
          )}
          {trip.status === 'in_progress' && trip.startTime && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FaClock />
              <span>Trip time: {elapsedMinutes} min</span>
            </div>
          )}
          {trip.status === 'in_progress' && Number.isFinite(Number(distanceTraveledKm)) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FaRoute />
              <span>GPS-tracked distance traveled: {Number(distanceTraveledKm).toFixed(1)} km</span>
            </div>
          )}
          {trip.status === 'in_progress' && journeyPath.length > 1 && (
            <span><span style={{ color: '#16a34a' }}>━</span> Green line: GPS-tracked path · <span style={{ color: '#2563eb' }}>┄</span> Blue line: planned route</span>
          )}
          {driverLocation?.accuracy != null && Number.isFinite(Number(driverLocation.accuracy)) && (
            <span>Current GPS accuracy: about {Math.round(Number(driverLocation.accuracy))} m.</span>
          )}
          {!liveDriverCoords && <span>Waiting for the driver's live GPS location.</span>}
          {trip.status === 'driver_arrived' && <strong>Your driver has arrived. The trip will start after pickup.</strong>}
        </div>
      )}

      {/* Status Timeline */}
      <div className="passenger-booking-card trip-detail-status-card" style={{ marginTop: 12 }}>
        <h3 className="passenger-subsection" style={{ marginTop: 0 }}>{t('passenger.tripStatus')}</h3>
        <div className="trip-status-timeline">
          {/* Progress line */}
          <div className="trip-status-track">
            <div
              className="trip-status-progress"
              style={{ '--trip-progress': `${(currentStep / (STATUS_STEPS.length - 1)) * 100}%` }}
            />
          </div>
          {STATUS_STEPS.map((step, idx) => (
            <div key={step.key} className="trip-status-step">
              <div className={`trip-status-node ${idx <= currentStep ? 'active' : ''}`}>
                {step.icon}
              </div>
              <span className={`trip-status-label ${idx === currentStep ? 'active' : ''}`}>{t(step.labelKey)}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Driver Info Card */}
      {driver._id && (
        <div className="passenger-booking-card trip-detail-driver-card" style={{ marginTop: 12 }}>
          <h3 className="passenger-subsection" style={{ marginTop: 0 }}>{t('passenger.driverInfo')}</h3>
          <div className="driver-card" style={{ border: 'none', padding: 0, margin: 0, background: 'transparent' }}>
            {driver.profilePhoto ? (
              <img src={driver.profilePhoto} alt="Driver" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <div className="passenger-avatar-lg">
                {(driver.firstName || 'D')[0]}{(driver.lastName || '')[0]}
              </div>
            )}
            <div className="driver-info" style={{ flex: 1 }}>
              <h4>{driver.firstName} {driver.lastName}</h4>
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {getVehicleIcon(trip.vehicleType)} {trip.vehicleType || 'Car'} {driver.vehiclePlate && `• ${driver.vehiclePlate}`}
              </p>
              <span style={{ fontSize: 12, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <FaStar /> {getDriverAverageRating(driver)?.toFixed(1) || 'No ratings yet'}
              </span>
            </div>
            <a href={`tel:${driver.phone}`} className="call-btn-sm" onClick={callDriver}>
              <FaPhone />
            </a>
          </div>
        </div>
      )}

      {/* Fare Breakdown */}
      <div className="passenger-booking-card trip-detail-fare-card" style={{ marginTop: 12 }}>
        <h3 className="passenger-subsection" style={{ marginTop: 0 }}>{t('passenger.fareBreakdown')}</h3>
        <div className="fare-summary" style={{ background: 'transparent', padding: 0 }}>
          {fare.baseFare !== undefined && (
            <div className="fare-row"><span>{t('passenger.baseFare') || 'Base Fare'}</span><span>ETB {fare.baseFare || 0}</span></div>
          )}
          {fare.distanceFare !== undefined && (
            <div className="fare-row"><span>{t('passenger.distanceFare') || 'Distance'}</span><span>ETB {fare.distanceFare || 0}</span></div>
          )}
          {fare.timeFare !== undefined && (
            <div className="fare-row"><span>{t('passenger.timeFare') || 'Time'}</span><span>ETB {fare.timeFare || 0}</span></div>
          )}
          {fare.surge > 0 && (
            <div className="fare-row"><span>{t('passenger.surge')}</span><span>ETB {fare.surge}</span></div>
          )}
          {fare.platformFee !== undefined && (
            <div className="fare-row"><span>{t('passenger.platformFee') || 'Platform Fee'}</span><span>ETB {fare.platformFee || 0}</span></div>
          )}
          <div className="fare-total">
            <span>{t('passenger.totalFare') || 'Total'}</span>
            <span>ETB {fare.total || trip.estimatedFare || 0}</span>
          </div>
        </div>
      </div>

      {trip.status === 'completed' && (
        <div className="passenger-booking-card trip-detail-payment-card" style={{
          marginTop: 12,
          border: `1px solid ${paymentIsComplete ? '#86efac' : 'var(--border-light)'}`,
          color: paymentIsComplete ? '#15803d' : 'var(--text-secondary)'
        }}>
          <h3 className="passenger-subsection" style={{ marginTop: 0 }}>Trip payment</h3>
          {selectedPaymentMethod === 'chapa' && paymentQuote && (
            <div style={{
              background: 'var(--bg-secondary, #f8fafc)', border: '1px solid var(--border-light, #e2e8f0)',
              borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 13
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span>Trip fare</span><span>ETB {Number(paymentQuote.fareAmount || 0).toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span>Tax</span><span>ETB {Number(paymentQuote.taxAmount || 0).toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span>Chapa processing fee (per transaction)</span><span>ETB {Number(paymentQuote.paymentProcessingFee || 0).toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px solid var(--border-light, #cbd5e1)', paddingTop: 7 }}>
                <span>Total to pay</span><span>ETB {Number(paymentQuote.totalAmount || 0).toFixed(2)}</span>
              </div>
            </div>
          )}
          {paymentIsComplete ? (
            <strong>Payment confirmed. Thank you.</strong>
          ) : (
            <>
              {!['pending', 'processing'].includes(currentPaymentStatus) && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                  {['cash', 'wallet', 'chapa', 'telebirr'].map((methodOption) => (
                    <button
                      key={methodOption}
                      type="button"
                      onClick={() => setPaymentMethodOverride(methodOption)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 8,
                        border: selectedPaymentMethod === methodOption
                          ? '1.5px solid var(--primary)'
                          : '1px solid var(--border-light, #cbd5e1)',
                        background: selectedPaymentMethod === methodOption ? 'rgba(15, 118, 110, 0.1)' : 'transparent',
                        color: 'var(--text)',
                        fontSize: 12,
                        fontWeight: selectedPaymentMethod === methodOption ? 700 : 500,
                        cursor: 'pointer',
                        textTransform: 'capitalize'
                      }}
                    >
                      {methodOption}
                    </button>
                  ))}
                </div>
              )}
              {selectedPaymentMethod === 'cash' ? (
                <>
                  <p style={{ margin: '0 0 10px' }}>Pay ETB {fare.totalFare || fare.total || trip.estimatedFare || 0} directly to the driver in cash, then confirm it here.</p>
                  <Button variant="primary" loading={paymentRetrying} onClick={handleTripPayment}>
                    I paid in cash — record payment
                  </Button>
                </>
              ) : (
                <>
                  <p style={{ margin: '0 0 10px' }}>
                    {currentPaymentStatus === 'failed'
                      ? 'The last payment attempt failed or expired. Your trip is complete and remains unpaid.'
                      : currentPaymentStatus === 'pending'
                        ? 'Your payment is still pending. Continue checkout or check its status.'
                        : `Pay ETB ${selectedPaymentMethod === 'chapa'
                          ? Number(paymentQuote?.totalAmount ?? fare.totalFare ?? fare.total ?? trip.estimatedFare ?? 0).toFixed(2)
                          : fare.totalFare || fare.total || trip.estimatedFare || 0} using ${selectedPaymentMethod}.`}
                  </p>
                  {selectedPaymentMethod === 'chapa' && currentPaymentStatus === 'pending' ? (
                    paymentCheckoutUrl && (
                      <Button variant="primary" loading={paymentRetrying} onClick={handleTripPayment}>
                        Continue Chapa checkout
                      </Button>
                    )
                  ) : (
                    <Button variant="primary" loading={paymentRetrying} onClick={handleTripPayment}>
                      {currentPaymentStatus === 'failed' ? 'Retry payment' : 'Pay now'}
                    </Button>
                  )}
                  {selectedPaymentMethod === 'chapa' && currentPaymentStatus === 'pending' && (
                    <div style={{ marginTop: 10 }}>
                      <Button variant="outline" loading={paymentRetrying} onClick={handleCheckChapaPayment}>
                        Check payment status
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {isChapaReturn && (
        <div className="passenger-booking-card" style={{
          marginTop: 12,
          border: `1px solid ${chapaPaymentStatus === 'completed' ? '#86efac' : 'var(--border-light)'}`,
          color: chapaPaymentStatus === 'completed' ? '#15803d' : 'var(--text-secondary)'
        }}>
          <strong>
            {chapaPaymentStatus === 'completed'
              ? 'Chapa payment confirmed.'
              : chapaPaymentStatus === 'failed'
                ? 'Chapa did not confirm this payment.'
                : chapaPaymentStatus === 'checking'
                  ? 'Verifying your Chapa payment…'
                  : 'Payment is not confirmed yet.'}
          </strong>
          {chapaPaymentStatus !== 'completed' && (
            <div style={{ marginTop: 10 }}>
              <Button variant="outline" loading={paymentRetrying} onClick={handleCheckChapaPayment}>
                Check payment status
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Rating and review */}
      {trip.passengerRating?.rating ? (
        <div className="passenger-booking-card" style={{ marginTop: 12 }}>
          <h3 className="passenger-subsection" style={{ marginTop: 0 }}>{t('passenger.yourRating')}</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', gap: 4 }}>
              {[1, 2, 3, 4, 5].map(s => (
                <FaStar key={s} size={18} style={{ color: s <= trip.passengerRating.rating ? 'var(--accent)' : 'var(--text-muted)' }} />
              ))}
            </div>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{trip.passengerRating.rating}/5</span>
          </div>
          {trip.passengerRating.comment && (
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 8, fontStyle: 'italic' }}>"{trip.passengerRating.comment}"</p>
          )}
        </div>
      ) : trip.status === 'completed' && paymentIsComplete ? (
        <div className="passenger-booking-card" style={{ marginTop: 12 }}>
          <h3 className="passenger-subsection" style={{ marginTop: 0 }}>Rate your driver</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }} role="group" aria-label="Driver rating">
            {[1, 2, 3, 4, 5].map(value => (
              <button
                key={value}
                type="button"
                onClick={() => setRatingValue(value)}
                disabled={ratingSubmitting}
                aria-label={`Rate ${value} stars`}
                style={{ border: 0, background: 'transparent', padding: 2, cursor: 'pointer', color: value <= ratingValue ? 'var(--accent)' : 'var(--text-muted)' }}
              >
                <FaStar size={22} />
              </button>
            ))}
          </div>
          <textarea
            value={ratingComment}
            onChange={event => setRatingComment(event.target.value)}
            disabled={ratingSubmitting}
            placeholder="Share a comment about your trip"
            rows={3}
            style={{ width: '100%', boxSizing: 'border-box', marginBottom: 10, padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}
          />
          <Button variant="primary" loading={ratingSubmitting} onClick={handleSubmitTripRating}>
            Submit rating
          </Button>
        </div>
      ) : null}

      {/* Report Issue Section */}
      {(isHelpMode || showReportSection) && (
        <div className="report-issue-section" style={{ background: 'var(--card)', padding: 20, borderRadius: 14, boxShadow: '0 2px 8px rgba(0,0,0,0.06)', marginTop: 16 }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="report-section-icon"><FaQuestionCircle /></span> Report Issue
          </h3>
          <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 14px' }}>
            Select the issue you experienced with this trip
          </p>
          <div className="report-options-grid">
            {REPORT_OPTIONS.map(opt => {
              const IconComp = opt.icon;
              const isSelected = reportCategory === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  className={`report-option-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => setReportCategory(opt.key)}
                >
                  <span className="report-option-icon">
                    <IconComp />
                  </span>
                  <span className="report-option-label">{opt.label}</span>
                  {isSelected && <span className="report-option-check">✓</span>}
                </button>
              );
            })}
          </div>
          {reportCategory && (
            <>
              <textarea
                className="report-description"
                placeholder="Describe the issue in detail (optional)..."
                value={reportDescription}
                onChange={e => setReportDescription(e.target.value)}
              />
              <Button
                variant="primary"
                fullWidth
                loading={submittingReport}
                onClick={handleReportIssue}
                style={{ marginTop: 10 }}
              >
                Submit Report
              </Button>
            </>
          )}
        </div>
      )}

      {/* Action Buttons */}
      <div className="trip-detail-actions" style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
        <button type="button" className="passenger-action-btn" onClick={() => setShowChat(true)} style={{ flex: 1, background: '#2563eb', color: 'white' }}>
          <FaComments /> Chat with Driver
        </button>
        <button type="button" className="passenger-action-btn" onClick={() => setShowTicket(true)} style={{ flex: 1, background: '#1e293b', color: 'white' }}>
          <FaQrcode /> Digital Ticket
        </button>
        <button type="button" className="passenger-action-btn" onClick={callDriver} style={{ flex: 1 }}>
          <FaPhone /> {t('passenger.callDriver') || 'Call Driver'}
        </button>
        {isActiveTrip && (
          <>
            <button type="button" className="passenger-action-btn" onClick={handleShare} style={{ flex: 1 }}>
              <FaShareAlt /> {trip.isLiveShared ? 'Share Live Trip' : 'Share Live Location'}
            </button>
            {trip.isLiveShared && (
              <button type="button" className="passenger-action-btn" onClick={handleStopSharing} style={{ flex: 1, background: '#b91c1c', color: 'white' }}>
                Stop Sharing
              </button>
            )}
          </>
        )}
        <button type="button" className="passenger-action-btn" onClick={() => setShowReportSection(!showReportSection)} style={{ flex: 1, background: '#f59e0b', color: 'white' }}>
          <FaQuestionCircle /> Report Issue
        </button>
        <button type="button" className="passenger-action-btn danger" onClick={handleSOS}>
          <FaExclamationTriangle /> SOS
        </button>
      </div>

      {/* Real-World Modals */}
      <InAppChat
        isOpen={showChat}
        onClose={() => setShowChat(false)}
        tripId={tripId}
        driverName={trip?.driver?.user?.firstName ? `${trip.driver.user.firstName} ${trip.driver.user.lastName || ''}` : 'Driver'}
        socket={socket}
        tripStatus={trip?.status}
        route={trip?.pickup?.address && trip?.dropoff?.address ? `${trip.pickup.address} → ${trip.dropoff.address}` : ''}
      />

      <DigitalTicketModal
        isOpen={showTicket}
        onClose={() => setShowTicket(false)}
        trip={trip}
        passenger={user}
      />

      <Modal isOpen={sosModalOpen} onClose={handleSOSClose} title="🚨 Emergency SOS" size="sm">
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
          Select the type of emergency. Your live location is sent to the admin command center and your emergency contacts.
        </p>
        {sosLocation ? (
          <p style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 600, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            <FaMapMarkerAlt /> 📍 {sosLocation.address}
          </p>
        ) : (
          <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>⏳ Locating your position…</p>
        )}

        {!sosType ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {SOS_TYPES.map(item => (
              <button
                key={item.type}
                type="button"
                disabled={sosSending}
                onClick={() => setSosType(item)}
                style={{
                  padding: '12px 8px', borderRadius: 10, border: '1px solid var(--border-light)',
                  background: 'var(--card)', color: 'var(--text)', cursor: 'pointer',
                  fontWeight: 600, fontSize: 13, transition: 'all 0.15s',
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <strong style={{ fontSize: 14, color: '#dc2626' }}>{sosType.label}</strong>
              <button type="button" onClick={() => setSosType(null)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
                ← Change type
              </button>
            </div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
              Describe your location / situation (e.g. "Near Bole Bridge, red building")
            </label>
            <textarea
              value={sosDescription}
              onChange={e => setSosDescription(e.target.value)}
              placeholder="Write a short description so responders can find you…"
              rows={3}
              maxLength={300}
              style={{
                width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10,
                border: '1px solid var(--border)', background: 'var(--bg-secondary, #fff)', color: 'var(--text)',
                fontSize: 14, resize: 'vertical', marginBottom: 12,
              }}
            />
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                disabled={sosSending}
                onClick={handleSendSOS}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  borderRadius: 10,
                  border: 'none',
                  background: '#dc2626',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                {sosSending ? 'Sending…' : '🚨 Send SOS Alert'}
              </button>
            </div>
          </div>
        )}
        {sosSending && <p style={{ textAlign: 'center', marginTop: 12, fontSize: 13, color: 'var(--text-muted)' }}>Sending alert…</p>}
      </Modal>
    </div>
  );
};

export default PassengerTripDetail;
