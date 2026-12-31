import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FaCar, FaMapMarkerAlt, FaCreditCard, FaStar, FaHistory, FaExclamationTriangle,
  FaExchangeAlt, FaClock, FaMoneyBillWave, FaPhone, FaRoute, FaWallet,
  FaUserShield, FaShieldAlt, FaUsers, FaMobileAlt, FaBell, FaMotorcycle,
  FaShuttleVan, FaBus, FaBolt, FaShareAlt, FaTimes, FaCheck, FaChevronRight,
  FaLocationArrow, FaSpinner, FaTimesCircle, FaSmile, FaThumbsUp, FaTag, FaChair, FaComments, FaQrcode, FaWifi, FaSms, FaCalculator, FaArrowRight,
  FaHome, FaBuilding, FaSchool, FaBriefcase
} from 'react-icons/fa';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import FlexibleMap from '../../components/common/FlexibleMap';
import INTERCITY_DESTINATIONS_RAW from '../../constants/intercityDestinations';
import { isWithinDireDawa } from '../../utils/rideLocation';
import { getRideCancellationRequest } from '../../utils/rideCancellation';
import { markNotificationRead, markAllNotificationsRead } from '../../utils/notificationReadState';
import {
  parsePassengerBookingDraft,
  passengerBookingDraftKey,
  serializePassengerBookingDraft
} from '../../utils/passengerBookingDraft';
import { placesAPI, vehiclesAPI, notificationsAPI } from '../../services/api';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import DashboardContent from '../../components/common/DashboardContent';
import { ridesAPI, ratingsAPI, sosAPI, paymentsAPI } from '../../services/api';
import api from '../../services/api';
import { useToast } from '../../components/common/Toast';
import Modal, { ConfirmModal } from '../../components/common/Modal';
import VehicleCategorySelector from '../../components/passenger/VehicleCategorySelector';
import IntercityBooking from './IntercityBooking';
import SeatPickerModal from '../../components/passenger/SeatPickerModal';
import DigitalTicketModal from '../../components/passenger/DigitalTicketModal';
import FareBreakdownModal from '../../components/passenger/FareBreakdownModal';
import InAppChat from '../../components/passenger/InAppChat';
import { formatDateTime12h } from '../../utils/dateTimeFormat';
import './Passenger.css';

const SOS_TYPES = [
  { type: 'accident', label: '🚗 Accident' },
  { type: 'medical', label: '🚑 Medical Emergency' },
  { type: 'harassment', label: '👮 Harassment / Security' },
  { type: 'theft', label: '💰 Theft' },
  { type: 'fire', label: '🔥 Fire' },
  { type: 'breakdown', label: '⚙️ Vehicle Breakdown' },
  { type: 'other', label: '⚠️ Other Emergency' },
];

// Import VEHICLE_CATEGORIES as the single source of truth for vehicle data
import { VEHICLE_CATEGORIES } from '../../components/passenger/VehicleCategorySelector';

// Normalise VEHICLE_CATEGORIES into the shape PassengerHome expects.
const VEHICLES = VEHICLE_CATEGORIES.map(c => ({
  ...c,
  label: c.name,
  color: c.id === 'bajaj' ? '#10b981' : c.id === 'car' ? '#2563eb' : c.id === 'minivan' ? '#8b5cf6' : c.id === 'bus' ? '#ef4444' : '#f59e0b',
}));

const normalizeVehicleCategories = (categories) => categories.map((category) => {
  const fallback = VEHICLES.find((vehicle) => vehicle.id === category.name);
  const capacity = Number(category.capacity?.passengers) || fallback?.capacity || 4;
  return {
    ...(fallback || {}),
    id: category.name,
    name: category.displayName || category.name,
    label: category.displayName || category.name,
    capacity,
    capacityLabel: `${capacity} Seats`,
    eta: category.eta || fallback?.eta || (category.serviceType === 'intercity' ? 'Scheduled' : '4 min'),
    desc: category.description || fallback?.desc || '',
    rideType: category.serviceType || fallback?.rideType || 'both',
    supportsSharedSeats: category.supportsSharedSeats ?? fallback?.supportsSharedSeats ?? false,
    supportsSeatSelection: category.supportsSeatSelection ?? fallback?.supportsSeatSelection ?? false,
    icon: fallback?.icon || <FaCar />,
    color: fallback?.color || '#64748b',
  };
});

const pickupIcon = L.divIcon({
  className: 'custom-marker',
  html: '<div style="background:#16a34a;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">P</div>',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

const dropoffIcon = L.divIcon({
  className: 'custom-marker',
  html: '<div style="background:#dc2626;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">D</div>',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

const driverIcon = L.divIcon({
  className: 'custom-marker',
  html: '<div style="background:#2563eb;color:#fff;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.3);">&#128663;</div>',
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// ─── Dire Dawa Intra-City Locations (neighborhoods, markets, hospitals, schools, landmarks) ───
const DIRE_DAWA_PLACES = [
  // Neighborhoods / Ketena
  { label: 'Sabian, Dire Dawa', lat: 9.5950, lon: 41.8600 },
  { label: 'Kezira, Dire Dawa', lat: 9.6080, lon: 41.8450 },
  { label: 'Addis Ketema, Dire Dawa', lat: 9.5990, lon: 41.8530 },
  { label: 'Gendekore, Dire Dawa', lat: 9.6120, lon: 41.8390 },
  { label: 'Dire Dawa City Center', lat: 9.6009, lon: 41.8508 },
  { label: 'Melka Jebdu, Dire Dawa', lat: 9.5880, lon: 41.8700 },
  { label: 'Legehare, Dire Dawa', lat: 9.6050, lon: 41.8470 },
  { label: 'Taiwan, Dire Dawa', lat: 9.6030, lon: 41.8540 },
  { label: 'Ashewa, Dire Dawa', lat: 9.6090, lon: 41.8610 },
  { label: 'Megala, Dire Dawa', lat: 9.5910, lon: 41.8650 },
  { label: 'Buramedo, Dire Dawa', lat: 9.5870, lon: 41.8430 },
  { label: 'Kebele 01, Dire Dawa', lat: 9.6015, lon: 41.8495 },
  { label: 'Kebele 05, Dire Dawa', lat: 9.6035, lon: 41.8515 },
  { label: 'Kebele 08, Dire Dawa', lat: 9.5970, lon: 41.8560 },

  // Markets & Commercial
  { label: 'Dire Dawa Main Market (Kezira Market)', lat: 9.6072, lon: 41.8445 },
  { label: 'Taiwan Market, Dire Dawa', lat: 9.6028, lon: 41.8542 },
  { label: 'Sabian Market, Dire Dawa', lat: 9.5955, lon: 41.8605 },
  { label: 'Katar Market, Dire Dawa', lat: 9.5985, lon: 41.8480 },
  { label: 'Jijiga Ber Market, Dire Dawa', lat: 9.6100, lon: 41.8380 },

  // Hospitals & Health
  { label: 'Dire Dawa Referral Hospital', lat: 9.6015, lon: 41.8430 },
  { label: 'Dil Chora Hospital, Dire Dawa', lat: 9.6055, lon: 41.8555 },
  { label: 'Sabian Health Center, Dire Dawa', lat: 9.5940, lon: 41.8610 },
  { label: 'Dilchora Referral Hospital', lat: 9.6058, lon: 41.8558 },
  { label: 'Red Cross Clinic, Dire Dawa', lat: 9.6010, lon: 41.8470 },

  // Schools & Universities
  { label: 'Dire Dawa University', lat: 9.6133, lon: 41.8617 },
  { label: 'Dire Dawa Preparatory School', lat: 9.6020, lon: 41.8510 },
  { label: 'Kezira Primary School, Dire Dawa', lat: 9.6075, lon: 41.8448 },
  { label: 'Sabian Secondary School', lat: 9.5960, lon: 41.8595 },
  { label: 'Dire Dawa TVET College', lat: 9.6040, lon: 41.8500 },

  // Transport & Hotels
  { label: 'Dire Dawa Bus Station (Autobus Tera)', lat: 9.6005, lon: 41.8398 },
  { label: 'Dire Dawa Railway Station', lat: 9.5998, lon: 41.8462 },
  { label: 'Dire Dawa Airport', lat: 9.6247, lon: 41.8542 },
  { label: 'Samrat Hotel, Dire Dawa', lat: 9.6018, lon: 41.8488 },
  { label: 'Ras Hotel, Dire Dawa', lat: 9.6022, lon: 41.8505 },
  { label: 'Ethiopia Hotel, Dire Dawa', lat: 9.6012, lon: 41.8498 },

  // Government & Landmarks
  { label: 'Dire Dawa City Administration', lat: 9.6008, lon: 41.8492 },
  { label: 'Dire Dawa Police Station', lat: 9.6002, lon: 41.8478 },
  { label: 'Dire Dawa Post Office', lat: 9.6011, lon: 41.8501 },
  { label: 'Commercial Bank of Ethiopia, Dire Dawa', lat: 9.6015, lon: 41.8505 },
  { label: 'Awash Bank, Dire Dawa', lat: 9.6020, lon: 41.8510 },
  { label: 'Dire Dawa Stadium', lat: 9.6085, lon: 41.8440 },
  { label: 'Central Mosque, Dire Dawa', lat: 9.6009, lon: 41.8520 },
  { label: 'St. Gabriel Church, Dire Dawa', lat: 9.5995, lon: 41.8490 },
];

// ─── Intercity / National destinations ───
const INTERCITY_PLACES = INTERCITY_DESTINATIONS_RAW.map(d => ({
  label: `${d.label}, Ethiopia`,
  lat: d.lat,
  lon: d.lon,
  key: d.key,
}));

const DIRE_DAWA_PLACE_LABELS = DIRE_DAWA_PLACES.map(place => place.label);

const getIntercityDestinationCity = (place) => {
  const normalizedPlace = String(place || '').trim().toLowerCase();
  if (!normalizedPlace) return '';
  const destination = INTERCITY_DESTINATIONS_RAW.find(({ key, label }) => (
    normalizedPlace.includes(String(key || '').toLowerCase())
    || normalizedPlace.includes(String(label || '').toLowerCase())
  ));
  return destination
    ? destination.label.replace(/\s+\([^)]*\)$/, '')
    : String(place).split(',')[0].trim();
};

const PassengerHome = ({ initialRideType = 'intraCity' }) => {
  const { t, translateCity, translateVehicleType } = useLanguage();
  const {
    user, socket, tripStatusUpdate, rideAccepted, driverLocation, notifications,
    setNotifications, setUnreadCount
  } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const bookingDraftKey = passengerBookingDraftKey(user?._id || user?.id);
  const [vehicleCategoriesLoaded, setVehicleCategoriesLoaded] = useState(false);
  const [restoredBookingDraftKey, setRestoredBookingDraftKey] = useState(null);
  const hydratedBookingDraftKeyRef = useRef(null);
  const clearBookingDraft = useCallback(() => {
    if (!bookingDraftKey) return;
    try {
      localStorage.removeItem(bookingDraftKey);
    } catch (error) {
      console.error('Failed to clear passenger booking draft:', error);
    }
  }, [bookingDraftKey]);

  const [intraCityPlaces, setIntraCityPlaces] = useState(DIRE_DAWA_PLACES);
  const [intercityPlaces, setIntercityPlaces] = useState(INTERCITY_PLACES);
  const [savedPlaces, setSavedPlaces] = useState([]);
  const [recentPlaces, setRecentPlaces] = useState([]);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const [storedNotifications, setStoredNotifications] = useState([]);
  const notifRef = useRef(null);

  const [pickup, setPickup] = useState('');
  const [dropoff, setDropoff] = useState('');
  const [pickupCoords, setPickupCoords] = useState(null);
  const [dropoffCoords, setDropoffCoords] = useState(null);
  const [roadRoute, setRoadRoute] = useState(null);
  const [liveRoute, setLiveRoute] = useState(null);
  const liveRouteRequestRef = useRef(0);
  const [pickupPlaceId, setPickupPlaceId] = useState(null);
  const [dropoffPlaceId, setDropoffPlaceId] = useState(null);
  const [pickupSuggestions, setPickupSuggestions] = useState([]);
  const [dropoffSuggestions, setDropoffSuggestions] = useState([]);
  const [showPickupSuggestions, setShowPickupSuggestions] = useState(false);
  const [showDropoffSuggestions, setShowDropoffSuggestions] = useState(false);
  const [rideType, setRideType] = useState(initialRideType);
  const [vehicleCategories, setVehicleCategories] = useState(VEHICLES);
  const [selectedVehicle, setSelectedVehicle] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [rideState, setRideState] = useState('idle');
  const [noDriverReason, setNoDriverReason] = useState('');
  const [availableVehicles, setAvailableVehicles] = useState([]);
  const [availableDrivers, setAvailableDrivers] = useState([]);
  const [selectingDriverId, setSelectingDriverId] = useState(null);
  const [bookingStep, setBookingStep] = useState(initialRideType === 'intercity' ? 2 : 1);

  const [activeRide, setActiveRide] = useState(null);
  const [completedRide, setCompletedRide] = useState(null);
  const [rating, setRating] = useState(0);
  const [recentTrips, setRecentTrips] = useState([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState({ totalTrips: 0, totalSpent: 0, favoriteRoutes: 0 });
  const [mapCenter, setMapCenter] = useState([9.6009, 41.8508]);
  const [fareEstimateLoading, setFareEstimateLoading] = useState(false);
  const [fareEstimateError, setFareEstimateError] = useState('');
  const [ratingComment, setRatingComment] = useState('');
  const [ratingTags, setRatingTags] = useState([]);
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [showBookingConfirm, setShowBookingConfirm] = useState(false);
  const [driverLocationState, setDriverLocationState] = useState(null);
  const [searchingDrivers, setSearchingDrivers] = useState(0);
  const [foundDriverInfo, setFoundDriverInfo] = useState(null);
  const [driverArrived, setDriverArrived] = useState(false);
  const [liveFare, setLiveFare] = useState(0);
  const [tripTimer, setTripTimer] = useState(0);
  const [scheduledTime, setScheduledTime] = useState('');
  const [scheduleEnabled, setScheduleEnabled] = useState(false);

  // Real-world production state
  const [showSeatPicker, setShowSeatPicker] = useState(false);
  const [takenSeats, setTakenSeats] = useState([]);
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [passengersCount, setPassengersCount] = useState(1);
  const [showFareBreakdown, setShowFareBreakdown] = useState(false);
  const [showTicket, setShowTicket] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState(null);
  const [paymentQuote, setPaymentQuote] = useState(null);
  const [paymentQuoteLoading, setPaymentQuoteLoading] = useState(false);
  const [paymentQuoteError, setPaymentQuoteError] = useState('');
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [sosLocation, setSosLocation] = useState(null);
  const [sosSending, setSosSending] = useState(false);
  const [sosType, setSosType] = useState(null);
  const [sosDescription, setSosDescription] = useState('');

  useEffect(() => {
    let active = true;
    vehiclesAPI.getCategories()
      .then(({ data }) => {
        if (!active) return;
        const categories = normalizeVehicleCategories(data?.categories || []);
        if (categories.length) setVehicleCategories(categories);
        setVehicleCategoriesLoaded(true);
      })
      .catch((err) => {
        if (active) {
          toast.error(err.response?.data?.error || 'Could not load vehicle categories; showing standard types');
          setVehicleCategoriesLoaded(true);
        }
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!bookingDraftKey || !vehicleCategoriesLoaded || hydratedBookingDraftKeyRef.current === bookingDraftKey) return;
    const previousDraftKey = hydratedBookingDraftKeyRef.current;
    hydratedBookingDraftKeyRef.current = bookingDraftKey;

    if (previousDraftKey && previousDraftKey !== bookingDraftKey) {
      setPickup('');
      setDropoff('');
      setPickupCoords(null);
      setDropoffCoords(null);
      setPickupPlaceId(null);
      setDropoffPlaceId(null);
      setRideType('intraCity');
      setSelectedVehicle(null);
      setPaymentMethod(user?.paymentMethod || 'cash');
      setSelectedSeats([]);
      setPassengersCount(1);
      setScheduleEnabled(false);
      setScheduledTime('');
      setBookingStep(1);
    }

    if (initialRideType === 'intercity') {
      setRideType('intercity');
      setBookingStep(2);
      setRestoredBookingDraftKey(bookingDraftKey);
      return;
    }

    try {
      const serializedDraft = localStorage.getItem(bookingDraftKey);
      const draft = serializedDraft
        ? parsePassengerBookingDraft(serializedDraft, vehicleCategories)
        : null;
      if (draft) {
        setPickup(draft.pickup);
        setDropoff(draft.dropoff);
        setPickupCoords(draft.pickupCoords);
        setDropoffCoords(draft.dropoffCoords);
        setPickupPlaceId(draft.pickupPlaceId);
        setDropoffPlaceId(draft.dropoffPlaceId);
        setRideType(draft.rideType);
        setSelectedVehicle(draft.selectedVehicle);
        setPaymentMethod(draft.paymentMethod);
        setSelectedSeats(draft.selectedSeats);
        setPassengersCount(draft.passengersCount);
        setScheduleEnabled(draft.scheduleEnabled);
        setScheduledTime(draft.scheduledTime);
        setBookingStep(draft.bookingStep);
      } else if (serializedDraft) {
        localStorage.removeItem(bookingDraftKey);
      }
    } catch (error) {
      console.error('Failed to restore passenger booking draft:', error);
    }
    setRestoredBookingDraftKey(bookingDraftKey);
  }, [bookingDraftKey, initialRideType, user?.paymentMethod, vehicleCategoriesLoaded, vehicleCategories]);

  useEffect(() => {
    if (
      !bookingDraftKey
      || initialRideType === 'intercity'
      || restoredBookingDraftKey !== bookingDraftKey
      || rideState !== 'idle'
    ) return;

    const serializedDraft = serializePassengerBookingDraft({
      pickup,
      dropoff,
      pickupCoords,
      dropoffCoords,
      pickupPlaceId,
      dropoffPlaceId,
      rideType,
      selectedVehicleId: selectedVehicle?.id || null,
      bookingStep,
      paymentMethod,
      selectedSeats,
      passengersCount,
      scheduleEnabled,
      scheduledTime
    });

    try {
      if (serializedDraft) localStorage.setItem(bookingDraftKey, serializedDraft);
      else localStorage.removeItem(bookingDraftKey);
    } catch (error) {
      console.error('Failed to save passenger booking draft:', error);
    }
  }, [
    bookingDraftKey,
    initialRideType,
    restoredBookingDraftKey,
    rideState,
    pickup,
    dropoff,
    pickupCoords,
    dropoffCoords,
    pickupPlaceId,
    dropoffPlaceId,
    rideType,
    selectedVehicle?.id,
    bookingStep,
    paymentMethod,
    selectedSeats,
    passengersCount,
    scheduleEnabled,
    scheduledTime
  ]);

  useEffect(() => {
    if (!selectedVehicle) return;
    const category = vehicleCategories.find((item) => item.id === selectedVehicle.id);
    const normalizedRideType = rideType === 'intercity' || rideType === 'interCity'
      ? 'intercity'
      : 'intra_city';
    if (!category || (category.rideType !== 'both' && category.rideType !== normalizedRideType)) {
      setSelectedVehicle(null);
      setSelectedSeats([]);
      setBookingStep((current) => Math.min(current, 2));
    }
  }, [rideType, selectedVehicle, vehicleCategories]);

  useEffect(() => {
    if (dropoff) {
      const nextRideType = isWithinDireDawa(dropoff, dropoffCoords, DIRE_DAWA_PLACE_LABELS)
        ? 'intraCity'
        : 'intercity';
      setRideType(nextRideType);
      if (nextRideType === 'intercity') {
        setSelectedVehicle(null);
        setSelectedSeats([]);
        setBookingStep(2);
      } else {
        setBookingStep(prev => Math.max(prev, 2));
      }
    }
  }, [dropoff, dropoffCoords]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleSMSFallback = () => {
    const textBody = `DIRS RIDE ${rideType} ${selectedVehicle?.id || 'standard'} FROM ${pickup || 'Pickup'} TO ${dropoff || 'Dropoff'}`;
    window.location.href = `sms:+251911000000?body=${encodeURIComponent(textBody)}`;
  };

  const pickupInputRef = useRef(null);
  const dropoffInputRef = useRef(null);
  const searchingIntervalRef = useRef(null);
  const driverRequestTimeoutRef = useRef(null);
  const timerIntervalRef = useRef(null);

  useEffect(() => () => clearTimeout(driverRequestTimeoutRef.current), []);

  useEffect(() => { fetchRecentTrips(); fetchStats(); }, []);

  useEffect(() => {
    const fetchPlaces = async () => {
      try {
        const [intraRes, interRes] = await Promise.all([
          placesAPI.getAll({ type: 'intra_city' }),
          placesAPI.getAll({ type: 'intercity' })
        ]);
        const intra = (intraRes.data.places || []).map(p => ({
          label: p.label || p.name, lat: p.coordinates.lat, lon: p.coordinates.lon, key: p.key
        }));
        const inter = (interRes.data.places || []).map(p => ({
          label: p.label || p.name, lat: p.coordinates.lat, lon: p.coordinates.lon, key: p.key
        }));
        setIntraCityPlaces(intra);
        setIntercityPlaces(inter);
      } catch (_) {
        // Fallback to hardcoded lists
      }
    };
    fetchPlaces();
    const refreshInterval = setInterval(fetchPlaces, 30000);
    const refreshOnFocus = () => fetchPlaces();
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => {
      clearInterval(refreshInterval);
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
  }, []);

  useEffect(() => {
    if (user?.favoriteLocations?.length > 0) {
      const places = user.favoriteLocations.map(p => ({
        label: p.name, sublabel: p.address, lat: p.location?.coordinates?.[1], lon: p.location?.coordinates?.[0],
        key: `saved_${p._id}`, category: p.type || 'other', source: 'saved'
      })).filter(p => p.lat && p.lon);
      setSavedPlaces(places);
    }
  }, [user]);

  useEffect(() => {
    const loadRecentPlaces = async () => {
      try {
        const res = await ridesAPI.passengerTrips({ limit: 10, status: 'completed' });
        const trips = res.data.trips || [];
        const placeMap = new Map();
        for (const trip of trips) {
          if (trip.pickupLocation?.address && trip.pickupLocation?.coordinates) {
            const coords = trip.pickupLocation.coordinates.coordinates || trip.pickupLocation.coordinates;
            const key = trip.pickupLocation.address.substring(0, 40);
            if (!placeMap.has(key)) {
              placeMap.set(key, {
                label: trip.pickupLocation.address, lat: coords[1] ?? coords[0], lon: coords[0] ?? coords[1],
                key: `recent_pickup_${placeMap.size}`, category: 'recent', source: 'recent'
              });
            }
          }
          if (trip.dropoffLocation?.address && trip.dropoffLocation?.coordinates) {
            const coords = trip.dropoffLocation.coordinates.coordinates || trip.dropoffLocation.coordinates;
            const key = trip.dropoffLocation.address.substring(0, 40);
            if (!placeMap.has(key)) {
              placeMap.set(key, {
                label: trip.dropoffLocation.address, lat: coords[1] ?? coords[0], lon: coords[0] ?? coords[1],
                key: `recent_dropoff_${placeMap.size}`, category: 'recent', source: 'recent'
              });
            }
          }
        }
        setRecentPlaces(Array.from(placeMap.values()).slice(0, 6));
      } catch (_) {}
    };
    loadRecentPlaces();
  }, []);

  useEffect(() => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setMapCenter([lat, lng]);
        setPickupCoords([lat, lng]);
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 5000);
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
            { headers: { 'Accept-Language': 'en' }, signal: controller.signal }
          );
          clearTimeout(timeoutId);
          const data = await res.json();
          if (data.display_name) setPickup(data.display_name);
        } catch (_) {
          setPickup('Current Location');
        }
      },
      () => {
        setMapCenter([9.6009, 41.8508]);
        setPickupCoords([9.6009, 41.8508]);
        setPickup('Dire Dawa, Ethiopia');
      },
      { timeout: 8000 }
    );
  }, []);

  useEffect(() => {
    const activeRideRequestId = activeRide?.rideRequestId ||
      (activeRide?.status === 'pending' ? activeRide._id : null);
    if (
      rideAccepted &&
      activeRideRequestId &&
      String(rideAccepted.rideRequestId) === String(activeRideRequestId) &&
      ['searching', 'no_driver', 'choosing_driver'].includes(rideState)
    ) {
      clearTimeout(driverRequestTimeoutRef.current);
      driverRequestTimeoutRef.current = null;
      clearBookingDraft();
      setFoundDriverInfo(rideAccepted.driver || {
        name: rideAccepted.driverName || 'Driver',
        phone: rideAccepted.driverPhone || '',
        rating: rideAccepted.driverRating || 0,
        vehicle: rideAccepted.vehicle || { make: 'Car', model: '', color: 'White', plateNumber: '--' },
      });
      setRideState('driver_found');

      if (rideAccepted.tripId) {
        setActiveRide(prev => prev ? {
          ...prev,
          rideRequestId: rideAccepted.rideRequestId || prev.rideRequestId || prev._id,
          _id: rideAccepted.tripId,
          paymentMethod: prev.paymentMethod || paymentMethod
        } : prev);
        if (socket) socket.emit('join_trip', rideAccepted.tripId);
      }
    }
  }, [rideAccepted, activeRide, rideState, socket, paymentMethod, clearBookingDraft]);

  useEffect(() => {
    if (!socket) return undefined;
    const handleDriverSelectionTimeout = ({ rideRequestId, message } = {}) => {
      if (!activeRide || String(activeRide._id) !== String(rideRequestId)) return;
      clearTimeout(driverRequestTimeoutRef.current);
      driverRequestTimeoutRef.current = null;
      clearInterval(searchingIntervalRef.current);
      setNoDriverReason(message || 'The selected driver did not accept in time. Please choose another driver.');
      setRideState(currentState => (currentState === 'searching' ? 'no_driver' : currentState));
    };
    const handleDriverDelayed = ({ tripId, message } = {}) => {
      if (!activeRide || String(activeRide._id) !== String(tripId)) return;
      toast.warning(message || 'Your driver is running late. You can wait or cancel this ride.');
    };
    const handleDriverReassigned = ({ tripId, driver } = {}) => {
      if (!activeRide || String(activeRide._id) !== String(tripId)) return;
      if (driver) setFoundDriverInfo(driver);
      toast.info('Your ride has been reassigned to another driver.');
    };

    socket.on('driver_selection_timeout', handleDriverSelectionTimeout);
    socket.on('driver_delayed', handleDriverDelayed);
    socket.on('driver_reassigned', handleDriverReassigned);
    return () => {
      socket.off('driver_selection_timeout', handleDriverSelectionTimeout);
      socket.off('driver_delayed', handleDriverDelayed);
      socket.off('driver_reassigned', handleDriverReassigned);
    };
  }, [socket, activeRide, toast]);

  useEffect(() => {
    if (!activeRide?._id || !socket) return undefined;
    const joinTrip = () => socket.emit('join_trip', activeRide._id);
    if (socket.connected) joinTrip();
    socket.on('connect', joinTrip);
    return () => {
      socket.off('connect', joinTrip);
      if (socket.connected) socket.emit('leave_trip', activeRide._id);
    };
  }, [activeRide?._id, socket]);

  // Restore an existing active trip on mount so the passenger always sees
  // the live ride card (with Call / Chat / Share / SOS) after a reload.
  useEffect(() => {
    let cancelled = false;
    const restoreActiveRide = async () => {
      try {
        const res = await ridesAPI.passengerTrips({ limit: 100 });
        if (cancelled) return;
        const trips = res.data?.trips || [];
        const active = trips.find((t) => ['driver_arriving', 'driver_arrived', 'in_progress'].includes(t.status));
        if (!active) return;

        clearBookingDraft();
        const rawDriver = active.driver || {};
        const du = rawDriver.user || {};
        setActiveRide(active);
        setPaymentMethod(active.paymentMethod || 'cash');
        setFoundDriverInfo({
          id: rawDriver._id,
          name: (du.firstName ? `${du.firstName} ${du.lastName || ''}`.trim() : 'Driver'),
          phone: rawDriver.phoneNumber || du.phoneNumber || '',
            rating: du.averageRating ?? rawDriver.averageRating ?? 0,
          profilePhoto: du.profilePhoto || '',
          vehicle: {
            make: rawDriver.vehicle?.make || 'Car',
            model: rawDriver.vehicle?.model || '',
            color: rawDriver.vehicle?.color || 'White',
            plateNumber: rawDriver.vehicle?.plateNumber || '--'
          }
        });

        if (socket?.connected) socket.emit('join_trip', active._id);
        if (active.status === 'driver_arriving') {
          setRideState('driver_arriving');
        } else {
          if (active.status === 'driver_arrived') {
            setDriverArrived(true);
            setRideState('driver_arrived');
          } else {
            setRideState('in_trip');
          }
        }
        if (active.startTime && active.status === 'in_progress') {
          setTripTimer(Math.max(0, Math.floor((Date.now() - new Date(active.startTime).getTime()) / 1000)));
        }
        const fareVal = Number(active.fare?.totalFare) || Number(active.fare?.total) || Number(active.estimatedFare) || 0;
        if (fareVal) setLiveFare(fareVal);
      } catch (err) {
        console.error('Failed to restore active ride:', err);
      }
    };
    restoreActiveRide();
    return () => { cancelled = true; };
  }, [socket, clearBookingDraft]);

  useEffect(() => {
    if (
      driverLocation &&
      activeRide?._id &&
      driverLocation.tripId === activeRide._id &&
      Array.isArray(driverLocation.coordinates) &&
      driverLocation.coordinates.length >= 2 &&
      ['driver_found', 'driver_arriving', 'driver_arrived', 'in_trip'].includes(rideState)
    ) {
      const [longitude, latitude] = driverLocation.coordinates;
      setDriverLocationState({
        ...driverLocation,
        coordinates: [latitude, longitude]
      });
    }
  }, [driverLocation, activeRide?._id, rideState]);

  useEffect(() => {
    const updateTripId = tripStatusUpdate?.tripId || tripStatusUpdate?._id;
    if (tripStatusUpdate && activeRide && String(updateTripId) === String(activeRide._id)) {
      const status = tripStatusUpdate.status;
      setActiveRide(prev => prev ? {
        ...prev,
        ...tripStatusUpdate,
        status
      } : prev);
      if (status === 'driver_arriving') {
        setRideState('driver_arriving');
      } else if (status === 'driver_arrived') {
        setDriverArrived(true);
        setRideState('driver_arrived');
        toast.success('Your driver has arrived!');
      } else if (status === 'in_progress') {
        setRideState('in_trip');
        setTripTimer(tripStatusUpdate.startTime
          ? Math.max(0, Math.floor((Date.now() - new Date(tripStatusUpdate.startTime).getTime()) / 1000))
          : 0);
        if (activeRide?.estimatedFare) setLiveFare(activeRide.estimatedFare);
      } else if (status === 'completed') {
        const method = tripStatusUpdate.ride?.paymentMethod || activeRide.paymentMethod || paymentMethod;
        const completedTrip = {
          ...(tripStatusUpdate.ride || activeRide),
          _id: tripStatusUpdate.tripId || tripStatusUpdate.ride?._id || activeRide._id,
          paymentMethod: method
        };
        setPaymentMethod(method);
        setCompletedRide(completedTrip);
        setPaymentStatus(null);
        setPaymentQuote(null);
        setPaymentQuoteError('');
        setRideState('complete');
        clearInterval(timerIntervalRef.current);
      } else if (status === 'cancelled') {
        toast.warning('Ride was cancelled');
        resetBookingState();
      }
    }
  }, [tripStatusUpdate, activeRide?._id, activeRide?.paymentMethod, paymentMethod, toast]);

  useEffect(() => {
    const tripId = String(completedRide?._id || '');
    if (rideState !== 'complete' || paymentMethod !== 'chapa' || !tripId || tripId.startsWith('demo')) {
      return undefined;
    }

    let active = true;
    setPaymentQuoteLoading(true);
    setPaymentQuoteError('');
    paymentsAPI.tripStatus(tripId)
      .then(res => {
        if (active) setPaymentQuote(res.data?.quote || null);
      })
      .catch(error => {
        if (active) {
          const message = error.response?.data?.error || 'Unable to load the Chapa charge breakdown.';
          setPaymentQuoteError(message);
          console.error('Unable to load Chapa payment quote:', error);
        }
      })
      .finally(() => {
        if (active) setPaymentQuoteLoading(false);
      });

    return () => { active = false; };
  }, [completedRide?._id, paymentMethod, rideState]);

  useEffect(() => {
    if (rideState === 'in_trip') {
      timerIntervalRef.current = setInterval(() => {
        setTripTimer(prev => prev + 1);
      }, 1000);
    }
    return () => clearInterval(timerIntervalRef.current);
  }, [rideState]);

  const resetBookingState = () => {
    clearBookingDraft();
    setRideState('idle');
    setBookingStep(1);
    setActiveRide(null);
    setFoundDriverInfo(null);
    setDriverLocationState(null);
    setDriverArrived(false);
    setLiveFare(0);
    setTripTimer(0);
    setSearchingDrivers(0);
    setSelectedVehicle(null);
    setSelectedSeats([]);
    setTakenSeats([]);
    setPassengersCount(1);
    setPromoCode('');
    setScheduleEnabled(false);
    setScheduledTime('');
    setNoDriverReason('');
    setAvailableVehicles([]);
    setAvailableDrivers([]);
    setSelectingDriverId(null);
    setPickupPlaceId(null);
    setDropoffPlaceId(null);
    setPaymentMethod(user?.paymentMethod || 'cash');
    setPaymentStatus(null);
    setPaymentQuote(null);
    setPaymentQuoteError('');
    clearInterval(searchingIntervalRef.current);
    clearInterval(timerIntervalRef.current);
    clearTimeout(driverRequestTimeoutRef.current);
    driverRequestTimeoutRef.current = null;
  };

  const fetchRecentTrips = async () => {
    try {
      const res = await ridesAPI.passengerTrips({ limit: 3, status: 'completed' });
      setRecentTrips(res.data.trips || []);
    } catch (err) {
      console.error('Failed to fetch trips:', err);
    }
  };

  const fetchStats = async () => {
    try {
      const res = await ridesAPI.passengerTrips({ limit: 100 });
      const trips = res.data.trips || [];
      const totalSpent = trips.reduce((sum, t) => sum + (Number(t.fare?.totalFare) || Number(t.fare?.total) || 0), 0);
      const uniqueRoutes = new Set(
        trips.map((t) => `${t.pickupLocation?.address}-${t.dropoffLocation?.address}`)
      ).size;
      setStats({ totalTrips: trips.length, totalSpent, favoriteRoutes: uniqueRoutes });
    } catch (err) {
      console.error('Failed to fetch stats:', err);
    }
  };

  const fetchSuggestions = useCallback(
    debounce(async (query, setter) => {
      if (query.length < 2) {
        setter([]);
        return;
      }
      const lowerQuery = query.toLowerCase();

      // Saved places first, then recent, then local DB/hardcoded, then Nominatim
      const savedMatches = savedPlaces.filter(p =>
        p.label.toLowerCase().includes(lowerQuery) || (p.sublabel && p.sublabel.toLowerCase().includes(lowerQuery))
      ).map(p => ({ ...p, source: 'saved' }));

      const recentMatches = recentPlaces.filter(p =>
        p.label.toLowerCase().includes(lowerQuery)
      ).map(p => ({ ...p, source: 'recent' }));

      // For intraCity, only show Dire Dawa places first; for intercity show all
      const localPool = rideType === 'intraCity'
        ? [...intraCityPlaces, ...intercityPlaces]
        : [...intercityPlaces, ...intraCityPlaces];

      const localMatches = localPool.filter(c =>
        c.label.toLowerCase().includes(lowerQuery)
      ).map(p => ({ ...p, source: 'place' }));

      if (query.length < 3) {
        const combined = [...savedMatches, ...recentMatches, ...localMatches];
        setter(combined.slice(0, 10));
        return;
      }

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);

        // Bias search toward Dire Dawa bounding box for intraCity
        const isDireSearch = rideType === 'intraCity';
        const viewbox = isDireSearch
          ? '&viewbox=41.80,9.55,41.92,9.66&bounded=1'
          : '';
        const countrycodes = '&countrycodes=et';

        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=6${countrycodes}${viewbox}`,
          {
            headers: { 'Accept-Language': 'en' },
            signal: controller.signal,
          }
        );
        clearTimeout(timeoutId);
        const data = await res.json();
        const remoteResults = data.map((item) => ({
          label: item.display_name,
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon),
          source: 'nominatim'
        }));

        // Saved > Recent > Local > Remote
        const combined = [...savedMatches, ...recentMatches, ...localMatches, ...remoteResults];
        const seen = new Set();
        const unique = combined.filter(item => {
          const k = `${parseFloat(item.lat).toFixed(3)},${parseFloat(item.lon).toFixed(3)}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        setter(unique.slice(0, 10));
      } catch (_) {
        const combined = [...savedMatches, ...recentMatches, ...localMatches];
        setter(combined.slice(0, 10));
      }
    }, 400),
    [rideType, savedPlaces, recentPlaces]
  );

  const swapLocations = () => {
    setPickup(dropoff);
    setDropoff(pickup);
    setPickupCoords(dropoffCoords);
    setDropoffCoords(pickupCoords);
  };

  useEffect(() => {
    if (!pickupCoords || !dropoffCoords) {
      setRoadRoute(null);
      setFareEstimateLoading(false);
      setFareEstimateError('');
      return;
    }
    let cancelled = false;
    setRoadRoute(null);
    setFareEstimateLoading(true);
    setFareEstimateError('');
    ridesAPI.estimate({
      pickup: { coordinates: pickupCoords },
      dropoff: { coordinates: dropoffCoords },
      rideType,
      vehicleType: rideType,
      vehicleCategory: selectedVehicle?.id,
      passengersCount,
      selectedSeats,
      paymentMethod,
    })
      .then((res) => {
        if (!cancelled && Number.isFinite(Number(res.data?.estimatedFare))) {
          setRoadRoute({
            distKm: res.data.distance,
            durationMin: res.data.duration,
            geometry: res.data.geometry || null,
            source: res.data.routeSource || 'haversine',
            vehicleFares: res.data.vehicleFares || {},
            fareQuote: {
              ...(res.data.breakdown || {}),
              totalFare: Number(res.data.estimatedFare),
            },
            paymentQuote: res.data.paymentQuote || null,
          });
        } else if (!cancelled) {
          setFareEstimateError('The fare estimate was incomplete. Please try again.');
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setRoadRoute(null);
          setFareEstimateError(error.response?.data?.error || 'Unable to calculate a fare for this route.');
        }
      })
      .finally(() => {
        if (!cancelled) setFareEstimateLoading(false);
      });
    return () => { cancelled = true; };
  }, [pickupCoords, dropoffCoords, rideType, selectedVehicle?.id, passengersCount, selectedSeats, paymentMethod]);

  useEffect(() => {
    const driverCoords = driverLocationState?.coordinates;
    if (rideState !== 'in_trip' || !Array.isArray(driverCoords) || !dropoffCoords) {
      setLiveRoute(null);
      return undefined;
    }

    let cancelled = false;
    const requestId = ++liveRouteRequestRef.current;
    const timerId = setTimeout(async () => {
      try {
        const isIntercityTrip = ['intercity', 'inter_city'].includes(activeRide?.rideType) || rideType === 'intercity';
        const res = await ridesAPI.estimate({
          pickup: { coordinates: driverCoords },
          dropoff: { coordinates: dropoffCoords },
          vehicleType: isIntercityTrip ? 'intercity' : 'intra_city'
        });
        if (!cancelled && requestId === liveRouteRequestRef.current && res.data?.distance) {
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
          console.error('Failed to update live route:', error);
        }
      }
    }, 750);

    return () => {
      cancelled = true;
      clearTimeout(timerId);
    };
  }, [
    rideState,
    driverLocationState?.coordinates?.[0],
    driverLocationState?.coordinates?.[1],
    dropoffCoords,
    activeRide?.rideType,
    rideType
  ]);

  const calcFare = () => {
    const quote = roadRoute?.fareQuote || {};
    const total = Number(quote.totalFare) || 0;
    const passengerCount = Math.max(
      1,
      Number(rideType === 'intercity' && selectedSeats.length ? selectedSeats.length : passengersCount) || 1
    );
    return {
      base: Number(quote.baseFare) || 0,
      distance: Number(quote.distanceFare) || 0,
      time: Number(quote.timeFare) || 0,
      total,
      passengerCount,
      perPassengerTotal: total / passengerCount,
      payableTotal: Number(roadRoute?.paymentQuote?.totalAmount) || total,
      tax: Number(roadRoute?.paymentQuote?.taxAmount) || 0,
      paymentFee: Number(roadRoute?.paymentQuote?.paymentProcessingFee) || 0,
      promoDiscount: 0,
      distKm: Number(roadRoute?.distKm) || 0,
      surgeMultiplier: Number(quote.surgeMultiplier) || 1,
    };
  };

  const fare = calcFare();
  const fareEstimateReady = Number.isFinite(Number(roadRoute?.fareQuote?.totalFare));

  const maxPassengerCount = Math.max(1, ...vehicleCategories
    .filter(category => (
      rideType === 'intercity'
        ? category.rideType === 'intercity' || category.rideType === 'both'
        : category.rideType === 'intra_city' || category.rideType === 'both'
    ))
    .map(category => Number(category.capacity) || 1));

  const handlePassengerCountChange = (nextCount) => {
    const count = Math.min(maxPassengerCount, Math.max(1, Math.trunc(Number(nextCount) || 1)));
    if (count === passengersCount) return;
    setPassengersCount(count);
    setSelectedSeats([]);

    if (selectedVehicle && Number(selectedVehicle.capacity) < count) {
      setSelectedVehicle(null);
      setBookingStep(2);
      return;
    }

    if (selectedVehicle) {
      setBookingStep(selectedVehicle.supportsSeatSelection && rideType === 'intercity' ? 4 : 3);
    } else {
      setBookingStep(2);
    }
  };

  const handleOpenBookingConfirm = () => {
    if (!pickup.trim() || !dropoff.trim()) {
      toast.error('Please enter pickup and dropoff locations');
      return;
    }
    if (!pickupCoords || !dropoffCoords) {
      toast.error('Please select addresses from suggestions');
      return;
    }
    if (fareEstimateLoading || !fareEstimateReady) {
      toast.error(fareEstimateError || 'Please wait for the fare estimate before booking.');
      return;
    }
    if (!selectedVehicle) {
      setSelectedVehicle(vehicleCategories[0] || VEHICLES[0]);
    }
    setShowBookingConfirm(true);
  };

  const handleConfirmBooking = async () => {
    if (!fareEstimateReady || fareEstimateLoading) {
      toast.error('Please review the route and fare before booking.');
      return;
    }
    setShowBookingConfirm(false);
    setLoading(true);
    clearTimeout(driverRequestTimeoutRef.current);
    driverRequestTimeoutRef.current = null;
    setRideState('searching');
    setSearchingDrivers(1);
    setFoundDriverInfo(null);
    setDriverLocationState(null);

    searchingIntervalRef.current = setInterval(() => {
      setSearchingDrivers(prev => {
        if (prev >= 8) {
          clearInterval(searchingIntervalRef.current);
          return 8;
        }
        return prev + 1;
      });
    }, 600);

    const currentVehicle = selectedVehicle || vehicleCategories[0] || VEHICLES[0];
    const backendVehicleType = currentVehicle.id;

    try {
      const rideData = await ridesAPI.create({
        pickupLocation: { address: pickup, coordinates: pickupCoords, placeId: pickupPlaceId || undefined },
        dropoffLocation: { address: dropoff, coordinates: dropoffCoords, placeId: dropoffPlaceId || undefined },
        rideType,
        vehicleType: backendVehicleType,
        paymentMethod,
        estimatedFare: fare.total,
        passengersCount: passengersCount || 1,
        selectedSeats: selectedSeats.length > 0 ? selectedSeats : undefined,
        scheduledTime: scheduleEnabled ? scheduledTime : undefined,
      });

      clearBookingDraft();

      // Normalize: axios returns { data: { rideRequest, nearbyDriversCount } }
      const rideResponse = rideData?.data || rideData;
      const rideRequest = rideResponse?.rideRequest || rideResponse;
      setActiveRide(rideRequest);

      // Handle shared trip response — seats reserved immediately
      const vehicleTripInfo = rideResponse?.vehicleTrip;
      if (vehicleTripInfo) {
        const acceptedTrip = rideResponse?.trip;
        if (acceptedTrip?._id) {
          setActiveRide({
            ...acceptedTrip,
            rideRequestId: rideRequest._id,
            paymentMethod: acceptedTrip.paymentMethod || rideRequest.paymentMethod || paymentMethod
          });
          setPaymentMethod(acceptedTrip.paymentMethod || rideRequest.paymentMethod || paymentMethod);
        }
        setRideState('driver_found');
        setFoundDriverInfo({
          name: vehicleTripInfo.driver,
          rating: vehicleTripInfo.rating || 0,
          profilePhoto: vehicleTripInfo.profilePhoto || '',
          vehicle: vehicleTripInfo.vehicle,
          plateNumber: vehicleTripInfo.plateNumber,
          seats: vehicleTripInfo.seats,
          availableSeats: vehicleTripInfo.availableSeats,
          isShared: true
        });
        setSearchingDrivers(0);
        clearInterval(searchingIntervalRef.current);
        toast.success(`Seats ${vehicleTripInfo.seats.join(', ')} reserved on ${vehicleTripInfo.plateNumber}!`);
        return;
      }

      const driversCount = rideResponse?.nearbyDriversCount ?? 0;
      const reason = rideResponse?.noDriverReason || '';
      const vehicles = rideResponse?.availableVehicles || [];
      const drivers = rideResponse?.availableDrivers || [];
      clearInterval(searchingIntervalRef.current);
      setSearchingDrivers(0);

      if (drivers.length > 0) {
        setAvailableDrivers(drivers);
        setAvailableVehicles(vehicles);
        setRideState('choosing_driver');
        return;
      }

      if (driversCount === 0) {
        setNoDriverReason(reason || 'No drivers available');
        setAvailableVehicles(vehicles);
        setRideState('no_driver');
        return;
      }

      setNoDriverReason('No driver details were returned. Please try again.');
      setRideState('no_driver');

    } catch (err) {
      console.warn('Backend API error:', err);
      clearInterval(searchingIntervalRef.current);
      const msg = err?.response?.data?.message || err?.response?.data?.error || '';
      if (msg.includes('No drivers available')) {
        setNoDriverReason(msg);
      }
      setRideState('no_driver');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectDriver = async (driver) => {
    if (!activeRide?._id || selectingDriverId) return;
    setSelectingDriverId(String(driver.driverId));
    try {
      await ridesAPI.selectDriver(activeRide._id, driver.driverId);
      setFoundDriverInfo({
        name: driver.name,
        rating: driver.rating,
        profilePhoto: driver.profilePhoto,
        vehicle: driver.vehicle
      });
      setNoDriverReason(t('passenger.selectedDriverTimeout') || 'The selected driver did not accept in time. Please choose another driver.');
      setSearchingDrivers(99);
      setRideState('searching');
      clearTimeout(driverRequestTimeoutRef.current);
      driverRequestTimeoutRef.current = setTimeout(() => {
        driverRequestTimeoutRef.current = null;
        setRideState(currentState => {
          if (currentState === 'searching') {
            clearInterval(searchingIntervalRef.current);
            return 'no_driver';
          }
          return currentState;
        });
      }, 30000);
    } catch (error) {
      const message = error.response?.data?.error || 'Could not send the request to this driver.';
      setNoDriverReason(message);
      setRideState('no_driver');
    } finally {
      setSelectingDriverId(null);
    }
  };

  const handleCancelRide = async () => {
    const cancellationRequest = getRideCancellationRequest(activeRide);
    if (cancellationRequest && activeRide._id !== 'demo') {
      try {
        await api.post(cancellationRequest.url, cancellationRequest.data);
      } catch (err) {
        console.error('Cancel error:', err);
        toast.error('Failed to cancel ride');
        return;
      }
    }
    toast.success('Ride cancelled');
    resetBookingState();
  };

  const handleSubmitRating = async () => {
    if (paymentStatus !== 'completed') {
      toast.error('Complete the trip payment before finishing.');
      return;
    }
    if (rating === 0 && (ratingComment.trim() || ratingTags.length > 0)) {
      toast.error('Select a star rating before submitting your comment.');
      return;
    }

    const rideId = completedRide?._id || activeRide?._id;
    if (rideId && rideId !== 'demo' && rating > 0) {
      setRatingSubmitting(true);
      try {
        const fullComment = [...ratingTags, ratingComment.trim()].filter(Boolean).join(', ');
        const response = await ratingsAPI.create(rideId, { rating, comment: fullComment });
        if (response.data?.queued) {
          toast.info('Your rating will sync when your connection is restored.');
        } else {
          toast.success('Thank you for your feedback!');
        }
      } catch (err) {
        toast.error(err.response?.data?.error || err.response?.data?.message || 'Could not save your rating. Please try again.');
        return;
      } finally {
        setRatingSubmitting(false);
      }
    } else if (rideId === 'demo' && rating > 0) {
      toast.info('Ratings on demo trips are not saved.');
    } else if (rating > 0) {
      toast.error('This trip cannot be rated because its trip record is unavailable.');
      return;
    } else {
      toast.info('Trip finished without a rating.');
    }

    resetBookingState();
    setCompletedRide(null);
    setRating(0);
    setRatingComment('');
    setRatingTags([]);
    setPickup('');
    setDropoff('');
    setPickupCoords(null);
    setDropoffCoords(null);
    setSelectedVehicle(null);
    fetchRecentTrips();
    fetchStats();
  };

  const handleProcessPayment = async () => {
    const method = completedRide?.paymentMethod || activeRide?.paymentMethod || paymentMethod;
    const rideId = completedRide?._id || activeRide?._id;
    if (!rideId) {
      toast.error('Trip record is unavailable. Payment cannot be recorded.');
      return;
    }
    if (rideId.startsWith('demo')) {
      if (method === 'cash') {
        setPaymentStatus('completed');
        toast.success('Cash payment confirmed for this demo trip.');
      } else {
        toast.error('Online payment is unavailable for this demo trip.');
      }
      return;
    }

    setPaymentProcessing(true);
    try {
      if (method === 'cash') {
        const res = await paymentsAPI.process(rideId, { method });
        if (res.data?.payment?.status !== 'completed') {
          throw new Error(res.data?.error || 'Cash payment was not recorded.');
        }
        setPaymentStatus('completed');
        toast.success('Cash payment recorded.');
      } else if (method === 'wallet') {
        const res = await paymentsAPI.process(rideId, {
          method,
          amount: Number(completedRide?.fare?.totalFare) || fare.total,
        });
        const data = res.data;
        if (data.payment?.status === 'completed') {
          setPaymentStatus('completed');
          toast.success('Payment successful from wallet balance');
        } else {
          toast.error(data.error || 'Payment failed. Please try again.');
          setPaymentStatus('failed');
        }
      } else if (method === 'telebirr') {
        const res = await paymentsAPI.process(rideId, {
          method,
          amount: Number(completedRide?.fare?.totalFare) || fare.total,
          phoneNumber: user?.phoneNumber,
        });
        const data = res.data;
        if (data.payment?.status === 'completed') {
          setPaymentStatus('completed');
          toast.success('Telebirr payment confirmed.');
        } else if (['pending', 'processing'].includes(data.payment?.status)) {
          setPaymentStatus('processing');
          toast.info('Telebirr payment request sent. Check your phone for the USSD prompt.');
        } else {
          toast.error(data.error || 'Payment failed. Please try again.');
          setPaymentStatus('failed');
        }
      } else if (method === 'chapa') {
        const res = await paymentsAPI.process(rideId, {
          method,
          amount: Number(completedRide?.fare?.totalFare) || fare.total,
          email: user?.email || 'passenger@dirs.et',
        });
        const data = res.data;
        if (data.checkoutUrl) {
          setPaymentStatus('processing');
          window.location.assign(data.checkoutUrl);
        } else if (data.payment?.status === 'completed') {
          setPaymentStatus('completed');
          toast.success('Payment confirmed.');
        } else {
          toast.error(data.error || 'Payment failed. Please try again.');
          setPaymentStatus('failed');
        }
      }
    } catch (err) {
      console.error('Payment error:', err);
      toast.error('Payment processing failed. You can pay later from trip history.');
      setPaymentStatus('failed');
    } finally {
      setPaymentProcessing(false);
    }
  };

  const handleRefreshPaymentStatus = async () => {
    const rideId = completedRide?._id || activeRide?._id;
    if (!rideId || rideId === 'demo') return;
    try {
      const response = await paymentsAPI.tripStatus(rideId);
      const status = response.data?.payment?.status;
      setPaymentStatus(status === 'pending' ? 'processing' : status || null);
      if (status === 'completed') toast.success('Payment confirmed.');
      else toast.info('Payment is not confirmed yet.');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to verify payment right now.');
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

  const handleSOSTypeSelect = (item) => {
    setSosType(item);
    setSosDescription('');
  };

  const handleSOSClose = () => {
    if (sosSending) return;
    setSosModalOpen(false);
    setSosType(null);
    setSosDescription('');
  };

  const handleReportIssue = () => {
    if (activeTrip?._id) {
      navigate(`/passenger/trip/${activeTrip._id}`);
    } else {
      navigate('/passenger/history');
    }
  };

  const handleSendSOS = async () => {
    setSosSending(true);
    try {
      const desc = sosDescription.trim() || sosType.label;
      await sosAPI.trigger({
        type: sosType.type,
        description: desc,
        location: sosLocation || null,
      });
      const locTxt = sosLocation ? ` at ${sosLocation.address}` : '';
      toast.warning(`🚨 SOS alert sent — ${sosType.label}: "${desc}"${locTxt}!`);
      setSosModalOpen(false);
      setSosType(null);
      setSosDescription('');
    } catch (err) {
      toast.error('Failed to send SOS alert');
    } finally {
      setSosSending(false);
    }
  };

  const loadPassengerNotifications = useCallback(() => {
    notificationsAPI.get({ limit: 15 }).then((res) => {
      const items = res.data?.notifications;
      if (Array.isArray(items)) setStoredNotifications(items);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    loadPassengerNotifications();
    const timer = setInterval(loadPassengerNotifications, 30000);
    return () => clearInterval(timer);
  }, [loadPassengerNotifications]);

  useEffect(() => {
    const onOutsideClick = (event) => {
      if (notifRef.current && !notifRef.current.contains(event.target)) setShowNotifDropdown(false);
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const mergedNotifications = React.useMemo(() => {
    const byId = new Map();
    [...(notifications || []), ...storedNotifications].forEach((n, index) => {
      const key = n?._id || `${n?.type || 'n'}-${n?.createdAt || index}`;
      if (!byId.has(key)) byId.set(key, n);
    });
    return [...byId.values()].sort((a, b) => new Date(b?.createdAt || 0) - new Date(a?.createdAt || 0));
  }, [notifications, storedNotifications]);

  const unreadNotifCount = mergedNotifications.filter(n => !n?.isRead).length;

  const handleBellClick = () => {
    const next = !showNotifDropdown;
    setShowNotifDropdown(next);
    if (next) loadPassengerNotifications();
  };

  const handlePassengerNotifClick = async (item) => {
    if (item?._id && !item.isRead) {
      try {
        await notificationsAPI.markRead(item._id);
        setStoredNotifications(prev => markNotificationRead(prev, item._id));
        setNotifications(prev => markNotificationRead(prev, item._id));
        setUnreadCount(prev => Math.max(0, prev - 1));
      } catch (error) {
        console.error('Failed to mark notification as read:', error);
        toast.error('Failed to mark notification as read');
      }
    }
    setShowNotifDropdown(false);
    if (item?.data?.tripId) navigate(`/passenger/trip/${item.data.tripId}`);
    else if (item?.type?.includes('intercity')) navigate('/passenger/intercity');
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await notificationsAPI.markAllRead();
      setStoredNotifications(prev => markAllNotificationsRead(prev));
      setNotifications(prev => markAllNotificationsRead(prev));
      setUnreadCount(0);
    } catch (error) {
      console.error('Failed to mark notifications as read:', error);
      toast.error('Failed to mark notifications as read');
    }
  };

  const handleShareTrip = async () => {
    if (!activeRide) return;
    const shareData = {
      title: 'My Trip',
      text: `Trip from ${activeRide.pickupLocation?.address || 'pickup'} to ${activeRide.dropoffLocation?.address || 'dropoff'}. Fare: ETB ${activeRide.estimatedFare || 'N/A'}`,
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        if (err.name !== 'AbortError') {
          await navigator.clipboard.writeText(shareData.text);
          toast.success('Trip details copied to clipboard');
        }
      }
    } else {
      await navigator.clipboard.writeText(shareData.text);
      toast.success('Trip details copied to clipboard');
    }
  };

  const handleRetryFindDriver = () => {
    if (availableDrivers.length > 0) {
      clearTimeout(driverRequestTimeoutRef.current);
      driverRequestTimeoutRef.current = null;
      setRideState('choosing_driver');
      setNoDriverReason('');
      setFoundDriverInfo(null);
      return;
    }

    setRideState('searching');
    setSearchingDrivers(0);
    setFoundDriverInfo(null);
    setNoDriverReason('');

    searchingIntervalRef.current = setInterval(() => {
      setSearchingDrivers(prev => {
        if (prev >= 8) {
          clearInterval(searchingIntervalRef.current);
          return prev;
        }
        return prev + 1;
      });
    }, 800);

    setTimeout(() => {
      clearInterval(searchingIntervalRef.current);
      setFoundDriverInfo(null);
      setRideState('no_driver');
    }, 30000);
  };

  const userName = user?.firstName || user?.name || '';

  const getGreetingText = () => {
    const h = new Date().getHours();
    if (h < 12) return t('passenger.goodMorning') || 'Good Morning';
    if (h < 17) return t('passenger.goodAfternoon') || 'Good Afternoon';
    return t('passenger.goodEvening') || 'Good Evening';
  };

  const formatTimer = (seconds) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const getMapCenter = () => {
    if (activeRide) {
      if (driverLocationState?.coordinates) {
        return driverLocationState.coordinates;
      }
      if (pickupCoords) return pickupCoords;
    }
    return mapCenter;
  };

  const getMapMarkers = () => {
    if (!activeRide) return null;
    const markers = [];
    const pCoords = activeRide.pickupLocation?.coordinates?.coordinates || activeRide.pickupLocation?.coordinates || pickupCoords;
    const dCoords = activeRide.dropoffLocation?.coordinates?.coordinates || activeRide.dropoffLocation?.coordinates || dropoffCoords;
    if (pCoords) {
      markers.push(
        <Marker key="pickup" position={Array.isArray(pCoords[0]) ? pCoords[0] : pCoords} icon={pickupIcon}>
          <Popup>Pickup: {activeRide.pickupLocation?.address || 'Pickup'}</Popup>
        </Marker>
      );
    }
    if (dCoords && ['in_trip', 'complete', 'driver_arriving', 'driver_found'].includes(rideState)) {
      markers.push(
        <Marker key="dropoff" position={Array.isArray(dCoords[0]) ? dCoords[0] : dCoords} icon={dropoffIcon}>
          <Popup>Dropoff: {activeRide.dropoffLocation?.address || 'Dropoff'}</Popup>
        </Marker>
      );
    }
    if (driverLocationState?.coordinates && ['driver_found', 'driver_arriving', 'in_trip'].includes(rideState)) {
      markers.push(
        <Marker key="driver" position={driverLocationState.coordinates} icon={driverIcon}>
          <Popup>{foundDriverInfo?.name || 'Driver'}</Popup>
        </Marker>
      );
    }
    return markers;
  };

  const getPolyline = () => {
    if (!activeRide || !['in_trip', 'driver_arriving', 'driver_found'].includes(rideState)) return null;
    const pCoords = activeRide.pickupLocation?.coordinates?.coordinates || activeRide.pickupLocation?.coordinates || pickupCoords;
    const dCoords = activeRide.dropoffLocation?.coordinates?.coordinates || activeRide.dropoffLocation?.coordinates || dropoffCoords;
    if (pCoords && dCoords) {
      return (
        <Polyline
          positions={[pCoords, dCoords]}
          color="#2563eb"
          weight={4}
          dashArray="8 8"
        />
      );
    }
    return null;
  };

  if (rideState === 'choosing_driver') {
    return (
      <div className="passenger-page">
        <div className="driver-choice-header">
          <h2>{t('passenger.chooseDriver') || 'Choose your driver'}</h2>
          <p>{t('passenger.chooseDriverDescription') || 'Review nearby drivers and select who you want to send this ride request to.'}</p>
        </div>
        <div className="available-driver-list">
          {availableDrivers.map(driver => {
            const vType = String(driver.vehicle?.vehicleType || '').toLowerCase();
            const fallbackPhoto = vType.includes('bajaj')
              ? '/images/bajaj.jpg'
              : vType.includes('minivan')
                ? '/images/minivan.jpg'
                : vType.includes('bus')
                  ? '/images/bus.jpg'
                  : '/images/sedan.jpg';
            const carPhoto = driver.vehicle?.vehiclePhoto || fallbackPhoto;
            return (
            <article className="available-driver-card" key={driver.driverId}>
              <div className="available-driver-heading">
                {driver.profilePhoto ? (
                  <img className="available-driver-photo" src={driver.profilePhoto} alt="" />
                ) : (
                  <div className="available-driver-photo available-driver-placeholder">
                    {(driver.name || 'D').charAt(0)}
                  </div>
                )}
                <div className="available-driver-identity">
                  <h3>{driver.name}</h3>
                  <div className="available-driver-rating">
                    <FaStar />
                    {driver.rating > 0
                      ? `${Number(driver.rating).toFixed(1)} (${driver.ratingCount} ${t('passenger.reviews') || 'reviews'})`
                      : t('passenger.noRatingsYet') || 'No ratings yet'}
                  </div>
                </div>
                <span className="available-driver-distance">
                  {driver.distanceKm} km · {driver.etaMinutes} min
                </span>
              </div>
              <div className="available-driver-vehicle-panel">
                <img
                  className="available-driver-car-photo"
                  src={carPhoto}
                  alt={`${driver.vehicle?.make || ''} ${driver.vehicle?.model || 'Vehicle'}`}
                  onError={(e) => {
                    if (e.currentTarget.src !== window.location.origin + fallbackPhoto) {
                      e.currentTarget.src = fallbackPhoto;
                    }
                  }}
                />
                <div className="available-driver-vehicle-info">
                  <strong>
                    {[driver.vehicle?.color, driver.vehicle?.make, driver.vehicle?.model].filter(Boolean).join(' ') || translateVehicleType(driver.vehicle?.vehicleType || 'Vehicle')}
                    {driver.vehicle?.year ? ` · ${driver.vehicle.year}` : ''}
                  </strong>
                  <div className="available-driver-plate-row">
                    <span className="available-driver-plate-badge">
                      {t('passenger.plateLabel')}: {driver.vehicle?.plateNumber || t('passenger.noPlateListed')}
                    </span>
                    <span className="available-driver-trips-chip">
                      {t('passenger.completedTripsLabel', { count: driver.completedTrips })}
                    </span>
                  </div>
                  {driver.currentArea && (
                    <span className="available-driver-area-chip"><FaMapMarkerAlt /> {translateCity(driver.currentArea)}</span>
                  )}
                </div>
              </div>
              {driver.recentReview?.comment && (
                <div className="available-driver-review">
                  <strong>{t('passenger.latestReview') || 'Latest passenger review'}</strong>
                  <span><FaStar /> {Number(driver.recentReview.rating).toFixed(1)}/5</span>
                  <p>{driver.recentReview.comment}</p>
                </div>
              )}
              <div className="available-driver-safety">
                <span><FaUserShield /> {driver.safety?.verified
                  ? t('passenger.verifiedDriver') || 'Verified driver'
                  : t('passenger.verificationPending') || 'Verification pending'}</span>
                <span>
                  <FaShieldAlt />
                  {driver.safety?.backgroundCheckStatus === 'cleared'
                    ? t('passenger.backgroundCheckCleared') || 'Background check cleared'
                    : driver.safety?.backgroundCheckStatus === 'failed'
                      ? t('passenger.backgroundCheckFailed') || 'Background check failed'
                      : driver.safety?.backgroundCheckStatus === 'not_required'
                        ? t('passenger.backgroundCheckNotRequired') || 'Background check not required'
                        : driver.safety?.backgroundCheckStatus === 'pending'
                          ? t('passenger.backgroundCheckPending') || 'Background check pending'
                          : t('passenger.backgroundCheckNotCleared') || 'Background check not cleared'}
                </span>
                <span>
                  <FaCheck />
                  {driver.safety?.safetyTrainingCompleted
                    ? t('passenger.safetyTrainingCompleted') || 'Safety training completed'
                    : t('passenger.safetyTrainingIncomplete') || 'Safety training not completed'}
                </span>
              </div>
              <button
                className="passenger-primary-btn available-driver-select"
                onClick={() => handleSelectDriver(driver)}
                disabled={Boolean(selectingDriverId)}
              >
                {selectingDriverId === String(driver.driverId)
                  ? t('passenger.sendingRequest') || 'Sending request...'
                  : t('passenger.selectThisDriver') || 'Select this driver'}
              </button>
            </article>
            );
          })}
        </div>
        <button className="passenger-cancel-btn" onClick={handleCancelRide}>
          {t('passenger.cancelRide') || 'Cancel'}
        </button>
      </div>
    );
  }

  // ─── STATE: SEARCHING ───────────────────────────────────────────────
  if (rideState === 'searching') {
    return (
      <div className="passenger-page">
        <div className="ride-status">
          <div className="searching-animation">
            <div className="pulse-ring"></div>
            <div className="pulse-ring delay-1"></div>
            <div className="pulse-ring delay-2"></div>
            <div className="searching-car">
              <FaCar />
            </div>
          </div>
          <h3>{searchingDrivers >= 99
            ? t('passenger.waitingSelectedDriver') || 'Waiting for selected driver...'
            : t('passenger.findingDriver') || 'Finding your driver...'}</h3>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 8 }}>
            {searchingDrivers >= 99
              ? t('passenger.selectedDriverNotified', { name: foundDriverInfo?.name || 'Your selected driver' })
              : `Contacting ${searchingDrivers} nearby driver${searchingDrivers !== 1 ? 's' : ''}...`}
          </p>
          <div className="searching-route-summary">
            <div className="searching-route-point">
              <div className="loc-dot pickup"></div>
              <span>{pickup || 'Pickup'}</span>
            </div>
            <div className="searching-route-line"></div>
            <div className="searching-route-point">
              <div className="loc-dot dropoff"></div>
              <span>{dropoff || 'Dropoff'}</span>
            </div>
          </div>
          <div className="searching-fare-summary">
            <span>{selectedVehicle?.label || 'Vehicle'}</span>
            <span>ETB {fare.total}</span>
          </div>
          <button className="passenger-cancel-btn" onClick={handleCancelRide}>
            {t('passenger.cancelRide') || 'Cancel'}
          </button>
        </div>
      </div>
    );
  }

  // ─── STATE: NO DRIVER FOUND ────────────────────────────────────────
  if (rideState === 'no_driver') {
    const destLabel = dropoff ? dropoff.split(',')[0] : '';
    const hasAlternatives = availableVehicles.length > 0;
    const isVehicleMismatch = hasAlternatives && noDriverReason && noDriverReason.includes('No ');

    const switchVehicleType = (newType) => {
      const match = vehicleCategories.find((vehicle) => vehicle.id === newType);
      if (match) {
        setSelectedVehicle(match);
        setRideState('idle');
        setBookingStep(4);
        setShowBookingConfirm(true);
      }
    };

    return (
      <div className="passenger-page">
        <div className="ride-status">
          <div className="no-driver-icon">
            <FaTimesCircle />
          </div>
          <h3>{isVehicleMismatch ? noDriverReason : noDriverReason && noDriverReason.includes('heading to') ? `No Drivers Going to ${destLabel}` : 'No Drivers Available'}</h3>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 20 }}>
            {hasAlternatives
              ? `But we found other vehicles heading to ${destLabel}:`
              : noDriverReason || 'No nearby drivers could be found. Please try again or choose a different destination.'}
          </p>

          {hasAlternatives && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginBottom: 20 }}>
              {availableVehicles.map(v => (
                <button
                  key={v.type}
                  onClick={() => switchVehicleType(v.type)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '10px 16px', borderRadius: 12,
                    border: '2px solid var(--primary)', background: 'var(--primary-50, #eff6ff)',
                    cursor: 'pointer', fontWeight: 600, fontSize: 13, color: 'var(--primary)',
                    transition: 'all 0.2s'
                  }}
                >
                  {v.label} <span style={{ background: 'var(--primary)', color: '#fff', borderRadius: 8, padding: '2px 8px', fontSize: 11 }}>{v.count}</span>
                </button>
              ))}
            </div>
          )}

          <div className="no-driver-actions">
            <button className="passenger-primary-btn" onClick={handleRetryFindDriver}>
              <FaCar /> Try Again
            </button>
            <button className="passenger-cancel-btn" onClick={resetBookingState}>
              {t('passenger.cancelRide') || 'Cancel'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─── STATE: DRIVER FOUND / ARRIVING ─────────────────────────────────
  if (rideState === 'driver_found' || rideState === 'driver_arriving' || rideState === 'driver_arrived') {
    const driver = foundDriverInfo || {};
    const vehicleInfo = driver.vehicle || {};
    const liveDistKm = driverLocationState?.coordinates && pickupCoords ? haversineDistance(driverLocationState.coordinates[0], driverLocationState.coordinates[1], pickupCoords[0], pickupCoords[1]) : null;
    const etaMin = driverLocationState?.eta || (liveDistKm !== null ? Math.max(1, Math.round((liveDistKm / 25) * 60)) : 3);

    return (
      <div className="passenger-page">
        <div className="ride-active">
          <FlexibleMap
            center={getMapCenter()}
            zoom={15}
            defaultHeight="280px"
            markers={[
              ...(getMapMarkers() || []).map(m => ({
                position: m.props?.position || m.key,
                icon: m.props?.icon,
                popup: m.props?.children?.props?.children || '',
              })),
            ]}
            polylinePoints={activeRide ? (liveRoute?.geometry || roadRoute?.geometry || [pickupCoords, dropoffCoords].filter(Boolean)) : null}
          />

          <div className={`driver-arriving-badge ${rideState === 'driver_arriving' ? 'arriving' : ''}`}>
            <FaCar />
            <span>
              {rideState === 'driver_arrived'
                ? 'Your driver has arrived at pickup'
                : rideState === 'driver_arriving'
                ? `Driver is on the way${liveDistKm !== null ? ` — ${liveDistKm < 1 ? `${Math.round(liveDistKm * 1000)} m` : `${liveDistKm.toFixed(1)} km`} away` : ''} (~${etaMin} min)`
                : `Driver found!${liveDistKm !== null ? ` ${liveDistKm < 1 ? `${Math.round(liveDistKm * 1000)} m` : `${liveDistKm.toFixed(1)} km`} away ·` : ''} ETA ~${etaMin} min`}
            </span>
          </div>

          <div className="driver-card">
            {driver.profilePhoto ? (
              <img src={driver.profilePhoto} alt="Driver" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <div className="passenger-avatar-lg">
                {(driver.name || 'D')[0]}
              </div>
            )}
            <div className="driver-info">
              <h4>{driver.name || 'Driver'}</h4>
              <p>{vehicleInfo.color} {vehicleInfo.make || ''} {vehicleInfo.model || ''}</p>
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>{vehicleInfo.plateNumber || '--'}</p>
              <span>
                <FaStar /> {Number(driver.rating) > 0 ? Number(driver.rating).toFixed(1) : 'No ratings yet'}
              </span>
              {driver.isShared && driver.seats && (
                <div style={{ marginTop: 8, padding: '8px 12px', background: 'var(--primary-50)', borderRadius: 8, fontSize: 12 }}>
                  <div style={{ fontWeight: 600, color: 'var(--primary)' }}>
                    <FaChair /> Seats: {driver.seats.join(', ')}
                  </div>
                  <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                    {driver.availableSeats} more seats available on this vehicle
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="ride-actions-row">
            <button className="passenger-action-btn" onClick={() => navigate('/passenger/history')}>
              <FaPhone /> {t('passenger.callDriver') || 'Call'}
            </button>
            <button className="passenger-action-btn" onClick={() => setShowChat(true)}>
              <FaComments /> {t('passenger.chatDriver') || 'Chat'}
            </button>
            <button className="passenger-action-btn" onClick={handleShareTrip}>
              <FaShareAlt /> Share Trip
            </button>
            <button className="passenger-action-btn danger" onClick={() => navigate('/passenger/history')}>
              <FaExclamationTriangle /> SOS
            </button>
          </div>

          <button className="passenger-cancel-btn" onClick={() => setShowCancelConfirm(true)}>
            {t('passenger.cancelRide') || 'Cancel Ride'}
          </button>
        </div>

        <ConfirmModal
          isOpen={showCancelConfirm}
          onClose={() => setShowCancelConfirm(false)}
          onConfirm={() => { setShowCancelConfirm(false); handleCancelRide(); }}
          title="Cancel Ride"
          message="Are you sure you want to cancel this ride? A cancellation fee may apply."
          confirmText="Cancel Ride"
          danger
        />

        <InAppChat
          isOpen={showChat}
          onClose={() => setShowChat(false)}
          tripId={activeRide?._id}
          driverName={foundDriverInfo?.name}
          socket={socket}
          tripStatus={activeRide?.status}
          route={activeRide?.pickupLocation?.address && activeRide?.dropoffLocation?.address ? `${activeRide.pickupLocation.address} → ${activeRide.dropoffLocation.address}` : ''}
        />
      </div>
    );
  }

  // ─── STATE: IN TRIP ─────────────────────────────────────────────────
  if (rideState === 'in_trip') {
    const driver = foundDriverInfo || {};
    const statusSteps = ['Driver Arriving', 'In Progress', 'Arrived'];
    const currentStep = 1;
    const progressPercent = 50;

    return (
      <div className="passenger-page">
        <div className="ride-active">
          <FlexibleMap
            center={driverLocationState?.coordinates || getMapCenter()}
            zoom={15}
            defaultHeight="280px"
            markers={[
              ...(getMapMarkers() || []).map(m => ({
                position: m.props?.position || m.key,
                icon: m.props?.icon,
                popup: m.props?.children?.props?.children || '',
              })),
            ]}
            polylinePoints={activeRide ? (roadRoute?.geometry || [pickupCoords, dropoffCoords].filter(Boolean)) : null}
          />

          <h2 className="passenger-section-title">
            <FaCar /> {t('passenger.rideActive') || 'Ride in Progress'}
            {driverLocationState?.coordinates && dropoffCoords && (() => {
              const remKm = liveRoute?.distKm;
              const remMin = liveRoute?.durationMin;
              return (
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)', marginLeft: 8 }}>
                  {remKm === undefined
                    ? '• Updating road distance…'
                    : `• ${remKm < 1 ? `${Math.round(remKm * 1000)} m` : `${remKm.toFixed(1)} km`} to destination (~${remMin} min)${liveRoute.source === 'haversine' ? ' · straight-line estimate' : ''}`}
                </span>
              );
            })()}
          </h2>

          <div style={{ padding: '8px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              {statusSteps.map((label, idx) => (
                <span key={label} style={{
                  fontSize: 11,
                  fontWeight: idx === currentStep ? 700 : 400,
                  color: idx <= currentStep ? 'var(--primary)' : 'var(--text-muted)',
                  textAlign: 'center',
                  flex: 1,
                }}>{label}</span>
              ))}
            </div>
            <div style={{ height: 6, background: 'var(--border)', borderRadius: 3, overflow: 'hidden' }}>
              <div style={{
                width: `${progressPercent}%`,
                height: '100%',
                background: 'linear-gradient(90deg, var(--primary), var(--secondary))',
                borderRadius: 3,
                transition: 'width 0.5s ease',
              }} />
            </div>
          </div>

          <div className="trip-timer">
            <FaClock />
            <span>{formatTimer(tripTimer)}</span>
          </div>
          {Number.isFinite(Number(driverLocationState?.actualDistance)) && (
            <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-secondary)', margin: '6px 0' }}>
              GPS distance recorded: {Number(driverLocationState.actualDistance).toFixed(1)} km
            </div>
          )}
          {rideState === 'in_trip' && (
            <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-muted)', margin: '4px 0 8px' }}>
              {driverLocationState?.timestamp
                ? (() => {
                    const updatedAt = new Date(driverLocationState.timestamp);
                    const ageSeconds = Number.isFinite(updatedAt.getTime())
                      ? Math.max(0, Math.floor((Date.now() - updatedAt.getTime()) / 1000))
                      : null;
                    const accuracy = Number(driverLocationState.accuracy);
                    const ageLabel = ageSeconds === null
                      ? 'recently'
                      : ageSeconds < 60 ? `${ageSeconds}s ago` : `${Math.floor(ageSeconds / 60)}m ago`;
                    return `Driver GPS updated ${ageLabel}${Number.isFinite(accuracy) ? ` · accuracy ±${Math.round(accuracy)}m` : ''}${ageSeconds !== null && ageSeconds > 30 ? ' · location may be stale' : ''}`;
                  })()
                : 'Waiting for live driver GPS. Driver location access must stay enabled.'}
            </div>
          )}

          <div className="trip-fare-live">
            <span>Current Fare</span>
            <span className="fare-live-amount">ETB {liveFare || activeRide?.estimatedFare || fare.total}</span>
          </div>

          <div className="driver-card">
            {driver.profilePhoto ? (
              <img src={driver.profilePhoto} alt="Driver" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <div className="passenger-avatar-lg">
                {(driver.name || 'D')[0]}
              </div>
            )}
            <div className="driver-info">
              <h4>{driver.name || 'Driver'}</h4>
              <p>{driver.vehicle?.plateNumber || '--'}</p>
              <span><FaStar /> {Number(driver.rating) > 0 ? Number(driver.rating).toFixed(1) : 'No ratings yet'}</span>
            </div>
          </div>

          <div className="ride-actions-row">
            <button className="passenger-action-btn" onClick={() => navigate('/passenger/history')}>
              <FaPhone /> {t('passenger.callDriver') || 'Call'}
            </button>
            <button className="passenger-action-btn" onClick={() => setShowChat(true)}>
              <FaComments /> {t('passenger.chatDriver') || 'Chat'}
            </button>
            <button className="passenger-action-btn" onClick={handleShareTrip}>
              <FaShareAlt /> Share Trip
            </button>
            <button className="passenger-action-btn danger" onClick={() => navigate('/passenger/history')}>
              <FaExclamationTriangle /> SOS
            </button>
          </div>

          <p className="trip-cancellation-locked">
            This trip has started and can no longer be cancelled. Use SOS if you need urgent help.
          </p>
        </div>

        <InAppChat
          isOpen={showChat}
          onClose={() => setShowChat(false)}
          tripId={activeRide?._id}
          driverName={foundDriverInfo?.name}
          socket={socket}
          tripStatus={activeRide?.status}
          route={activeRide?.pickupLocation?.address && activeRide?.dropoffLocation?.address ? `${activeRide.pickupLocation.address} → ${activeRide.dropoffLocation.address}` : ''}
        />
      </div>
    );
  }

  // ─── STATE: COMPLETE + RATING ──────────────────────────────────────
  if (rideState === 'complete' && completedRide) {
    const presetTags = ['Clean car', 'Great driving', 'Friendly', 'Good music', 'On time', 'Safe'];
    const toggleTag = (tag) => {
      setRatingTags(prev => prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]);
    };
    const rideFare = Number(completedRide.fare?.totalFare) || Number(completedRide.fare?.total) || completedRide.estimatedFare || fare.total;

    return (
      <div className="passenger-page">
        <div className="ride-complete">
          <div className="complete-icon">
            <FaCheck />
          </div>
          <h3>{t('passenger.rideComplete') || 'Trip Complete!'}</h3>
          <p className="fare-display">ETB {rideFare}</p>

          {paymentMethod === 'chapa' && paymentQuote && (
            <div style={{
              background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10,
              padding: '12px 16px', marginBottom: 12, fontSize: 13, textAlign: 'left'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span>Trip fare</span><span>ETB {paymentQuote.fareAmount.toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span>Tax</span><span>ETB {paymentQuote.taxAmount.toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span>Chapa processing fee (per transaction)</span><span>ETB {paymentQuote.paymentProcessingFee.toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px solid #cbd5e1', paddingTop: 7 }}>
                <span>Total to pay</span><span>ETB {paymentQuote.totalAmount.toFixed(2)}</span>
              </div>
            </div>
          )}
          {paymentMethod === 'chapa' && paymentQuoteLoading && (
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading Chapa payment total...</p>
          )}
          {paymentMethod === 'chapa' && paymentQuoteError && (
            <p role="alert" style={{ fontSize: 13, color: '#b91c1c' }}>{paymentQuoteError}</p>
          )}

          {paymentMethod !== 'cash' && !paymentStatus && (
            <button
              className="passenger-primary-btn"
              onClick={handleProcessPayment}
              disabled={paymentProcessing || (paymentMethod === 'chapa' && !paymentQuote)}
              style={{
                background: paymentMethod === 'telebirr' ? '#1a8917' : '#1a8917',
                marginBottom: 12,
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8
              }}
            >
              {paymentProcessing ? (
                <><FaSpinner className="fa-spin" /> Processing...</>
              ) : paymentMethod === 'telebirr' ? (
                <><FaMobileAlt /> Pay {rideFare} ETB with Telebirr</>
              ) : paymentMethod === 'wallet' ? (
                <><FaWallet /> Pay {rideFare} ETB with Wallet</>
              ) : (
                <><FaCreditCard /> Pay {paymentQuote?.totalAmount?.toFixed(2) || rideFare} ETB with Chapa</>
              )}
            </button>
          )}

          {paymentMethod !== 'cash' && ['processing', 'completed'].includes(paymentStatus) && (
            <div style={{
              background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 10,
              padding: '12px 16px', marginBottom: 12, fontSize: 13, color: '#15803d', textAlign: 'center'
            }}>
              {paymentStatus === 'completed'
                ? '✓ Payment confirmed.'
                : paymentMethod === 'telebirr'
                ? '✓ Payment request sent! Check your phone for the Telebirr USSD prompt.'
                : paymentMethod === 'wallet'
                  ? '✓ Payment successful from your wallet balance.'
                  : 'Waiting for Chapa to confirm your payment.'}
            </div>
          )}
          {paymentMethod !== 'cash' && paymentStatus === 'processing' && (
            <button
              type="button"
              onClick={handleRefreshPaymentStatus}
              style={{ marginBottom: 12, background: 'transparent', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', cursor: 'pointer' }}
            >
              Check payment status
            </button>
          )}

          {paymentMethod !== 'cash' && paymentStatus === 'failed' && (
            <button
              className="passenger-primary-btn"
              onClick={handleProcessPayment}
              disabled={paymentProcessing}
              style={{ background: '#ef4444', marginBottom: 12 }}
            >
              <FaExclamationTriangle /> Retry Payment
            </button>
          )}

          {paymentMethod === 'cash' && (
            <div style={{
              background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10,
              padding: '12px 16px', marginBottom: 12, fontSize: 13, color: '#92400e', textAlign: 'center'
            }}>
              {paymentStatus === 'completed'
                ? '✓ Cash payment recorded.'
                : `Pay ETB ${rideFare} directly to the driver, then confirm below.`}
            </div>
          )}
          {paymentMethod === 'cash' && paymentStatus !== 'completed' && (
            <button
              className="passenger-primary-btn"
              onClick={handleProcessPayment}
              disabled={paymentProcessing}
              style={{ marginBottom: 12 }}
            >
              {paymentProcessing ? 'Recording cash payment…' : 'I paid the driver in cash'}
            </button>
          )}

          <div className="rating-section">
            <h4>{t('passenger.rateExperience') || 'Rate your experience'}</h4>
            <div className="rating-stars">
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  className={`star ${rating >= s ? 'active' : ''}`}
                  onClick={() => setRating(s)}
                  disabled={ratingSubmitting}
                  aria-label={`Rate ${s} stars`}
                >
                  <FaStar />
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, justifyContent: 'center' }}>
              {presetTags.map(tag => (
                <button
                  key={tag}
                  onClick={() => toggleTag(tag)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 20,
                    border: ratingTags.includes(tag) ? '2px solid var(--primary)' : '1px solid var(--border)',
                    background: ratingTags.includes(tag) ? 'var(--primary)' : 'transparent',
                    color: ratingTags.includes(tag) ? 'white' : 'var(--text)',
                    fontSize: 12,
                    cursor: 'pointer',
                    fontWeight: ratingTags.includes(tag) ? 600 : 400,
                  }}
                >
                  {tag}
                </button>
              ))}
            </div>
            <input
              type="text"
              placeholder="Add a comment..."
              value={ratingComment}
              onChange={(e) => setRatingComment(e.target.value)}
              disabled={ratingSubmitting}
              style={{
                marginTop: 12,
                width: '100%',
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid var(--border)',
                background: 'var(--bg-secondary)',
                fontSize: 14,
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {paymentStatus !== 'completed' && (
            <p role="status" style={{ fontSize: 13, color: 'var(--text-muted)', margin: '8px 0' }}>
              Complete payment before finishing this trip.
            </p>
          )}
          <button
            className="passenger-primary-btn"
            onClick={handleSubmitRating}
            disabled={paymentStatus !== 'completed' || paymentProcessing || ratingSubmitting}
          >
            <FaCheck /> {ratingSubmitting ? 'Saving rating…' : rating > 0 ? 'Submit rating & finish' : 'Skip rating & finish'}
          </button>
        </div>
      </div>
    );
  }

  // ─── STATE: IDLE (BOOKING FORM) ─────────────────────────────────────
  return (
    <div className="passenger-page passenger-dashboard-page">
      {!isOnline && (
        <div style={{ background: '#ef4444', color: 'white', padding: '10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderRadius: '8px', marginBottom: '12px', fontSize: '13px', fontWeight: 'bold' }}>
          <span><FaWifi /> {t('passenger.offlineBanner')}</span>
          <button onClick={handleSMSFallback} style={{ background: 'white', color: '#ef4444', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 'bold' }}><FaSms /> Book via SMS</button>
        </div>
      )}

      <section className="passenger-dashboard-hero">
        <div className="passenger-logo-bar">
          <img src="/logo.svg?v=2" alt="DIRS - Dire Dawa Ride Sharing" className="passenger-logo" />
          <span className="passenger-dashboard-brand-note">{t('passenger.brandNote')}</span>
        </div>
        <div className="passenger-header-row">
          <div>
            <span className="passenger-dashboard-kicker">{t('passenger.dashboardKicker')}</span>
            <h1 className="passenger-greeting">{getGreetingText()} {userName}</h1>
            <p className="passenger-dashboard-description">
              {t('passenger.dashboardDesc')}
            </p>
            <p className="passenger-location">
              <FaMapMarkerAlt /> {t('passenger.currentLocation') || 'Your current location'}
            </p>
          </div>
          <button className="passenger-bell-btn" onClick={handleBellClick} aria-label="View notifications">
            <FaBell />
            {unreadNotifCount > 0 && <span className="passenger-bell-badge">{unreadNotifCount}</span>}
          </button>
          {showNotifDropdown && (
            <div className="passenger-notif-dropdown" ref={notifRef}>
              <div className="passenger-notif-header">
                <span>{t('passenger.notifications')}</span>
                {unreadNotifCount > 0 && (
                  <button type="button" className="passenger-notif-mark-read" onClick={handleMarkAllNotificationsRead}>Mark all read</button>
                )}
              </div>
              <div className="passenger-notif-list">
                {mergedNotifications.length === 0 ? (
                  <div className="passenger-notif-empty">{t('passenger.noNotifications')}</div>
                ) : mergedNotifications.slice(0, 15).map((n, idx) => (
                  <div key={n._id || idx} className={`passenger-notif-item${n.isRead ? '' : ' unread'}`} onClick={() => handlePassengerNotifClick(n)}>
                    <div className="passenger-notif-item-title">{n.title || (n.type || 'Update').replace(/_/g, ' ')}</div>
                    <div className="passenger-notif-item-msg">{n.message || n.body || ''}</div>
                    {n.createdAt && <div className="passenger-notif-item-time">{formatDateTime12h(n.createdAt)}</div>}
                  </div>
                ))}
              </div>
              <div className="passenger-notif-footer" onClick={() => setShowNotifDropdown(false)}>{t('passenger.dismiss')}</div>
            </div>
          )}
        </div>
      </section>
      <DashboardContent role={user?.role} userId={user?._id || user?.id} />

      <div className="passenger-map-container passenger-dashboard-map">
        <FlexibleMap
          center={mapCenter}
          zoom={13}
          defaultHeight="280px"
          markers={[
            ...(pickupCoords ? [{ position: pickupCoords, icon: pickupIcon, popup: pickup || 'Pickup' }] : []),
            ...(dropoffCoords ? [{ position: dropoffCoords, icon: dropoffIcon, popup: dropoff || 'Dropoff' }] : []),
          ]}
          polylinePoints={roadRoute?.geometry || (pickupCoords && dropoffCoords ? [pickupCoords, dropoffCoords] : null)}
          showRecenter={true}
          showFullscreen={true}
          showZoomButtons={true}
        />
      </div>

      <div className="passenger-booking-card passenger-dashboard-booking">
        {/* STEP 1: Location Inputs — always shown */}
        <div className="booking-step">
          <div className="booking-step-header">
            <span className="booking-step-number">1</span>
            <span className="booking-step-label">{t('passenger.setLocations')}</span>
            {bookingStep > 1 && pickupCoords && dropoffCoords && (
              <span className="booking-step-done">✓ {pickup} → {dropoff}</span>
            )}
          </div>
          <div className="location-inputs">
            <div className="location-input-wrapper" style={{ position: 'relative' }}>
              <div className="location-dot pickup"></div>
              <input
                ref={pickupInputRef}
                className="location-input"
                type="text"
                placeholder={t('passenger.pickup') || 'Pickup location'}
                value={pickup}
                onChange={(e) => {
                  setPickup(e.target.value);
                  setPickupCoords(null);
                  setPickupPlaceId(null);
                  setShowPickupSuggestions(true);
                  fetchSuggestions(e.target.value, setPickupSuggestions);
                }}
                onFocus={() => setShowPickupSuggestions(true)}
                onBlur={() => setTimeout(() => setShowPickupSuggestions(false), 200)}
              />
              {showPickupSuggestions && pickupSuggestions.length > 0 && (
                <div className="suggestions-dropdown">
                  {pickupSuggestions.map((s, i) => (
                    <div
                      key={i}
                      className="suggestion-item"
                      onMouseDown={() => {
                        setPickup(s.label);
                        setPickupCoords([s.lat, s.lon]);
                        setPickupPlaceId(s.key || null);
                        setPickupSuggestions([]);
                        setShowPickupSuggestions(false);
                      }}
                    >
                      {s.source === 'saved' ? <FaHome className="suggestion-icon" style={{ color: '#2563eb' }} /> :
                       s.source === 'recent' ? <FaHistory className="suggestion-icon" style={{ color: '#10b981' }} /> :
                       s.category ? (() => {
                         const catIcons = { neighborhood: FaMapMarkerAlt, market: FaBuilding, hospital: FaSchool, school: FaSchool, transport: FaRoute, hotel: FaBuilding, government: FaBuilding, landmark: FaMapMarkerAlt };
                         const Icon = catIcons[s.category] || FaMapMarkerAlt;
                         return <Icon className="suggestion-icon" />;
                       })() : <FaMapMarkerAlt className="suggestion-icon" />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                        {s.sublabel && <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.sublabel}</span>}
                      </div>
                      {s.source === 'saved' && <span style={{ fontSize: 9, fontWeight: 700, color: '#2563eb', background: 'rgba(37,99,235,0.1)', padding: '2px 6px', borderRadius: 8, flexShrink: 0 }}>{t('passenger.savedBadge')}</span>}
                      {s.source === 'recent' && <span style={{ fontSize: 9, fontWeight: 700, color: '#10b981', background: 'rgba(16,185,129,0.1)', padding: '2px 6px', borderRadius: 8, flexShrink: 0 }}>{t('passenger.recentBadge')}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="location-divider">
              <div className="divider-line"></div>
              <button className="location-btn" onClick={swapLocations}>
                <FaExchangeAlt />
              </button>
              <div className="divider-line"></div>
            </div>
            <div className="location-input-wrapper" style={{ position: 'relative' }}>
              <div className="location-dot dropoff"></div>
              <input
                ref={dropoffInputRef}
                className="location-input"
                type="text"
                placeholder={t('passenger.dropoff') || 'Drop-off location'}
                value={dropoff}
                onChange={(e) => {
                  setDropoff(e.target.value);
                  setDropoffCoords(null);
                  setDropoffPlaceId(null);
                  setShowDropoffSuggestions(true);
                  fetchSuggestions(e.target.value, setDropoffSuggestions);
                }}
                onFocus={() => setShowDropoffSuggestions(true)}
                onBlur={() => setTimeout(() => setShowDropoffSuggestions(false), 200)}
              />
              {showDropoffSuggestions && dropoffSuggestions.length > 0 && (
                <div className="suggestions-dropdown">
                  {dropoffSuggestions.map((s, i) => (
                    <div
                      key={i}
                      className="suggestion-item"
                      onMouseDown={() => {
                        setDropoff(s.label);
                        setDropoffCoords([s.lat, s.lon]);
                        setDropoffPlaceId(s.key || null);
                        setDropoffSuggestions([]);
                        setShowDropoffSuggestions(false);
                      }}
                    >
                      {s.source === 'saved' ? <FaHome className="suggestion-icon" style={{ color: '#2563eb' }} /> :
                       s.source === 'recent' ? <FaHistory className="suggestion-icon" style={{ color: '#10b981' }} /> :
                       s.category ? (() => {
                         const catIcons = { neighborhood: FaMapMarkerAlt, market: FaBuilding, hospital: FaSchool, school: FaSchool, transport: FaRoute, hotel: FaBuilding, government: FaBuilding, landmark: FaMapMarkerAlt };
                         const Icon = catIcons[s.category] || FaMapMarkerAlt;
                         return <Icon className="suggestion-icon" />;
                       })() : <FaMapMarkerAlt className="suggestion-icon" />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                        {s.sublabel && <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.sublabel}</span>}
                      </div>
                      {s.source === 'saved' && <span style={{ fontSize: 9, fontWeight: 700, color: '#2563eb', background: 'rgba(37,99,235,0.1)', padding: '2px 6px', borderRadius: 8, flexShrink: 0 }}>{t('passenger.savedBadge')}</span>}
                      {s.source === 'recent' && <span style={{ fontSize: 9, fontWeight: 700, color: '#10b981', background: 'rgba(16,185,129,0.1)', padding: '2px 6px', borderRadius: 8, flexShrink: 0 }}>{t('passenger.recentBadge')}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          {bookingStep === 1 && pickupCoords && dropoffCoords && (
            <button className="booking-continue-btn" onClick={() => setBookingStep(2)}>
              {t('passenger.continueBtn')} <FaArrowRight />
            </button>
          )}
        </div>

        {bookingStep >= 2 && rideType === 'intercity' && (
          <div className="booking-step">
            <div className="booking-step-header">
              <span className="booking-step-number">2</span>
              <span className="booking-step-label">{t('passenger.scheduledIntercityTrips')}</span>
            </div>
            <IntercityBooking
              departureCity="Dire Dawa"
              destinationCity={getIntercityDestinationCity(dropoff)}
            />
          </div>
        )}

        {/* STEP 2: Intra-city ride type and vehicle selector */}
        {bookingStep >= 2 && rideType !== 'intercity' && (
          <div className="booking-step">
            <div className="booking-step-header">
              <span className="booking-step-number">2</span>
              <span className="booking-step-label">
                {rideType === 'intercity' ? t('passenger.intercityRide') : t('passenger.intraCityRide')}
              </span>
              {bookingStep > 2 && selectedVehicle && (
                <span className="booking-step-done">✓ {selectedVehicle.name}</span>
              )}
            </div>
            <div className="passenger-tab-bar" style={{ marginBottom: 12 }}>
              <button
                className={`passenger-tab ${rideType === 'intraCity' ? 'active' : ''}`}
                disabled
              >
                {t('passenger.intraCity') || 'Intra-City'}
              </button>
              <button
                className={`passenger-tab ${rideType === 'intercity' ? 'active' : ''}`}
                disabled
              >
                {t('passenger.intercity') || 'Intercity'}
              </button>
            </div>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              padding: '12px 14px',
              marginBottom: 12,
              border: '1px solid var(--border-light, #e2e8f0)',
              borderRadius: 10,
              background: 'var(--bg-secondary, #f8fafc)'
            }}>
              <div>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 7 }}><FaUsers /> {t('passenger.passengersLabel')}</strong>
                <small style={{ color: 'var(--text-muted)' }}>{t('passenger.farePerPassengerNote')}</small>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button
                  type="button"
                  onClick={() => handlePassengerCountChange(passengersCount - 1)}
                  disabled={passengersCount <= 1}
                  aria-label="Remove one passenger"
                  style={{ width: 34, height: 34, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card, #fff)', cursor: passengersCount <= 1 ? 'not-allowed' : 'pointer' }}
                >
                  −
                </button>
                <output aria-live="polite" style={{ minWidth: 18, textAlign: 'center', fontWeight: 700 }}>
                  {passengersCount}
                </output>
                <button
                  type="button"
                  onClick={() => handlePassengerCountChange(passengersCount + 1)}
                  disabled={passengersCount >= maxPassengerCount}
                  aria-label="Add one passenger"
                  style={{ width: 34, height: 34, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card, #fff)', cursor: passengersCount >= maxPassengerCount ? 'not-allowed' : 'pointer' }}
                >
                  +
                </button>
              </div>
            </div>
            <VehicleCategorySelector
              selectedCategory={selectedVehicle || null}
              onSelectCategory={(cat) => {
                setSelectedVehicle(cat);
                setSelectedSeats([]);
                setBookingStep(3);
              }}
              getFareEstimate={(category) => {
                const categoryFare = Number(roadRoute?.vehicleFares?.[category.id]?.totalFare);
                return Number.isFinite(categoryFare) ? categoryFare : null;
              }}
              rideType={rideType}
              passengersCount={passengersCount}
              categories={vehicleCategories}
            />
          </div>
        )}

        {/* STEP 3: Fare Breakdown */}
        {bookingStep >= 3 && rideType !== 'intercity' && selectedVehicle && (
          <div className="booking-step">
            <div className="booking-step-header">
              <span className="booking-step-number">3</span>
              <span className="booking-step-label">{t('passenger.fareBreakdownTitle')}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 8px 0' }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>{t('passenger.estimatedTotal')}</span>
              <button
                type="button"
                disabled={!fareEstimateReady || fareEstimateLoading}
                onClick={() => setShowFareBreakdown(true)}
                style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: '12px', fontWeight: 'bold', cursor: fareEstimateReady && !fareEstimateLoading ? 'pointer' : 'not-allowed', opacity: fareEstimateReady && !fareEstimateLoading ? 1 : 0.5, display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <FaCalculator /> {t('passenger.viewItemizedBreakdown')}
              </button>
            </div>
            <div className="fare-summary">
              <div className="fare-row">
                <span>{t('passenger.baseFare') || 'Base Fare'}</span>
                <span>ETB {fare.base}</span>
              </div>
              <div className="fare-row">
                <span>{t('passenger.distanceFare') || 'Distance'}</span>
                <span>ETB {fare.distance}</span>
              </div>
              <div className="fare-row">
                <span>{t('passenger.timeFare') || 'Time'}</span>
                <span>ETB {fare.time}</span>
              </div>
              {fare.surgeMultiplier > 1 && (
                <div className="fare-row surge">
                  <span>Demand adjustment ({fare.surgeMultiplier}x)</span>
                  <span style={{ color: 'var(--danger)' }}>Applied</span>
                </div>
              )}
              <div className="fare-total">
                <span>{fare.passengerCount > 1 ? `Ride fare (${fare.passengerCount} passengers)` : t('passenger.totalFare') || 'Ride fare'}</span>
                <span>ETB {fare.total}</span>
              </div>
              {fare.passengerCount > 1 && (
                <div className="fare-row">
                  <span>{t('passenger.perPassenger')}</span>
                  <span>ETB {fare.perPassengerTotal.toFixed(2)}</span>
                </div>
              )}
            </div>
            {fareEstimateLoading && <p className="fare-estimate-status">Calculating the server fare quote…</p>}
            {fareEstimateError && <p className="fare-estimate-error" role="alert">{fareEstimateError}</p>}
            {bookingStep === 3 && (
              <button className="booking-continue-btn" disabled={!fareEstimateReady || fareEstimateLoading} onClick={() => {
                const hasSeats = rideType === 'intercity' && selectedVehicle?.supportsSeatSelection;
                if (hasSeats) {
                  setBookingStep(4); // Go to seat picker for shared vehicles
                } else {
                  setBookingStep(5);
                }
              }}>
                {t('passenger.continueBtn')} <FaArrowRight />
              </button>
            )}
          </div>
        )}

        {/* STEP 4: Seat Picker (intercity minibus/bus) */}
        {bookingStep >= 4 && rideType !== 'intercity' && selectedVehicle?.supportsSeatSelection && (
          <div className="booking-step">
            <div className="booking-step-header">
              <span className="booking-step-number">4</span>
              <span className="booking-step-label">{t('passenger.selectBusSeats')}</span>
              {bookingStep > 4 && selectedSeats.length > 0 && (
                <span className="booking-step-done">✓ Seats: {selectedSeats.join(', ')}</span>
              )}
            </div>
            <button
              type="button"
              onClick={async () => {
                // Fetch taken seats from existing shared trips for this destination
                try {
                  const { ridesAPI } = await import('../../services/api');
                  const dropoffKey = dropoffPlaceId || dropoff;
                  const res = await ridesAPI.getSharedTrips({ vehicleType: selectedVehicle?.id, rideType: 'intercity' });
                  const sharedTrips = res.data?.sharedTrips || [];
                  const taken = [];
                  for (const st of sharedTrips) {
                    for (const seat of (st.seats || [])) {
                      if (seat.status === 'reserved' || seat.status === 'occupied') {
                        taken.push(seat.seatId);
                      }
                    }
                  }
                  setTakenSeats(taken);
                } catch (_) {
                  setTakenSeats([]);
                }
                setShowSeatPicker(true);
              }}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: 8,
                border: '1px solid var(--border-light)',
                background: 'var(--bg-secondary, #f9fafb)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                fontSize: 14
              }}
            >
              <FaChair /> {selectedSeats.length > 0 ? `${t('passenger.seatsLabel')}: ${selectedSeats.join(', ')}` : t('passenger.pickIntercityBusSeats')}
            </button>
            {bookingStep === 4 && selectedSeats.length > 0 && (
              <button className="booking-continue-btn" onClick={() => setBookingStep(5)}>
                {t('passenger.continueBtn')} <FaArrowRight />
              </button>
            )}
          </div>
        )}

        {/* STEP 5: Schedule Ride */}
        {bookingStep >= 5 && rideType !== 'intercity' && (
          <div className="booking-step">
            <div className="booking-step-header">
              <span className="booking-step-number">5</span>
              <span className="booking-step-label">{t('passenger.scheduleRideTitle')}</span>
              {scheduleEnabled && scheduledTime && (
                <span className="booking-step-done">✓ {formatDateTime12h(scheduledTime)}</span>
              )}
            </div>
            <div className="schedule-ride-toggle">
              <span className="schedule-toggle-label">
                <FaClock /> {t('passenger.scheduleForLater')}
              </span>
              <button
                className={`schedule-toggle-switch ${scheduleEnabled ? 'active' : ''}`}
                onClick={() => setScheduleEnabled(!scheduleEnabled)}
              />
            </div>
            {scheduleEnabled && (
              <input
                type="datetime-local"
                className="schedule-datetime-input"
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                style={{ marginTop: 8 }}
              />
            )}
            {bookingStep === 5 && (
              <button className="booking-continue-btn" onClick={() => setBookingStep(6)}>
                {t('passenger.continueBtn')} <FaArrowRight />
              </button>
            )}
          </div>
        )}

        {/* STEP 6: Payment Method */}
        {bookingStep >= 6 && rideType !== 'intercity' && (
          <div className="booking-step">
            <div className="booking-step-header">
              <span className="booking-step-number">6</span>
              <span className="booking-step-label">{t('passenger.paymentMethodTitle')}</span>
            </div>
            <div className="passenger-payment-grid">
              {[
                { id: 'cash', icon: <FaMoneyBillWave />, label: t('passenger.cash') || 'Cash' },
                { id: 'telebirr', icon: <FaMobileAlt />, label: t('passenger.telebirr') || 'Telebirr' },
                { id: 'chapa', icon: <FaCreditCard />, label: t('passenger.chapa') || 'Chapa' },
                { id: 'wallet', icon: <FaWallet />, label: 'Wallet' },
              ].map((p) => (
                <div
                  key={p.id}
                  className={`passenger-payment-option ${paymentMethod === p.id ? 'selected' : ''}`}
                  onClick={() => setPaymentMethod(p.id)}
                >
                  <div className="payment-icon">{p.icon}</div>
                  <span className="payment-label">{p.label}</span>
                </div>
              ))}
            </div>
            {bookingStep === 6 && (
              <button className="booking-continue-btn" onClick={() => setBookingStep(7)}>
                {t('passenger.continueBtn')} <FaArrowRight />
              </button>
            )}
          </div>
        )}

        {/* STEP 7: Book Now */}
        {bookingStep >= 7 && rideType !== 'intercity' && (
          <div className="booking-step booking-final-step">
            <div className="booking-step-header">
              <span className="booking-step-number">7</span>
              <div>
                <span className="booking-step-label">{t('passenger.reviewBookingTitle')}</span>
                <p className="booking-final-subtitle">{t('passenger.reviewBookingSub')}</p>
              </div>
            </div>
            <div className="booking-final-route">
              <div className="booking-final-route-point">
                <span className="booking-route-dot pickup"></span>
                <div><small>{t('passenger.pickupLabel')}</small><strong>{translateCity(pickup)}</strong></div>
              </div>
              <div className="booking-final-route-line"></div>
              <div className="booking-final-route-point">
                <span className="booking-route-dot dropoff"></span>
                <div><small>{t('passenger.dropoffLabel')}</small><strong>{translateCity(dropoff)}</strong></div>
              </div>
            </div>
            <div className="booking-final-details">
              <div><span>{t('passenger.vehicleLabel')}</span><strong>{translateVehicleType(selectedVehicle?.id || selectedVehicle?.name || '') || '—'}</strong></div>
              <div><span>{t('passenger.passengersLabel')}</span><strong>{fare.passengerCount}</strong></div>
              <div><span>{t('passenger.paymentMethodTitle')}</span><strong style={{ textTransform: 'capitalize' }}>{paymentMethod}</strong></div>
            </div>
            <div className="booking-final-fare">
              {fare.passengerCount > 1 && (
                <div className="booking-final-fare-row"><span>Fare per passenger</span><strong>ETB {fare.perPassengerTotal.toFixed(2)}</strong></div>
              )}
              <div className="booking-final-fare-row"><span>{fare.passengerCount > 1 ? `Ride fare (${fare.passengerCount} passengers)` : 'Ride fare'}</span><strong>ETB {fare.total.toFixed(2)}</strong></div>
              {paymentMethod === 'chapa' && (
                <>
                  <div className="booking-final-fare-row"><span>Tax</span><strong>ETB {fare.tax.toFixed(2)}</strong></div>
                  <div className="booking-final-fare-row"><span>Chapa processing fee (per transaction)</span><strong>ETB {fare.paymentFee.toFixed(2)}</strong></div>
                </>
              )}
              <div className="booking-final-fare-row total">
                <span>Total to pay</span>
                <strong>ETB {fare.payableTotal.toFixed(2)}</strong>
              </div>
            </div>
            <p className="booking-final-note">
              {paymentMethod === 'chapa'
                ? 'Chapa charges one processing fee per checkout: a percentage of the combined fare plus one fixed fee.'
                : 'The fare is calculated by DIRS. Payment-provider charges are shown separately when applicable.'}
            </p>
            {fareEstimateError && <p className="fare-estimate-error" role="alert">{fareEstimateError}</p>}
            <button
              className="passenger-primary-btn"
              disabled={loading || !selectedVehicle || !fareEstimateReady || fareEstimateLoading}
              onClick={handleOpenBookingConfirm}
              aria-label="Book ride"
              style={{ marginTop: 16 }}
            >
              <FaCar /> {t('passenger.bookNow') || 'Book Ride'} — ETB {fare.payableTotal.toFixed(2)}
            </button>
          </div>
        )}
      </div>

      {recentTrips.length > 0 && (
        <div className="passenger-recent passenger-dashboard-recent">
          <div className="passenger-section-header">
            <h2 className="passenger-section-title">
              <FaHistory /> {t('passenger.historyLabel') || 'Recent Trips'}
            </h2>
            <button className="see-all-btn" onClick={() => navigate('/passenger/history')}>
              {t('passenger.completed') || 'See All'} →
            </button>
          </div>
          <div className="passenger-trips-list">
            {recentTrips.map((trip) => (
              <div key={trip._id} className="passenger-trip-item">
                <div className="trip-route-info">
                  <div className="trip-point">
                    <div className="loc-dot pickup"></div>
                    <span>{trip.pickupLocation?.address || 'Pickup'}</span>
                  </div>
                  <div className="trip-point">
                    <div className="loc-dot dropoff"></div>
                    <span>{trip.dropoffLocation?.address || 'Dropoff'}</span>
                  </div>
                </div>
                <span className="trip-fare">ETB {Number(trip.fare?.totalFare) || Number(trip.fare?.total) || 0}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="passenger-quick-actions">
        <h2 className="passenger-section-title">
          <FaUserShield /> {t('passenger.manageAccount')}
        </h2>
        <div className="passenger-actions-grid">
          <div className="passenger-action-card" onClick={() => navigate('/passenger/history')}>
            <div className="action-icon">
              <FaHistory />
            </div>
            <span>{t('passenger.history') || 'History'}</span>
          </div>
          <div className="passenger-action-card" onClick={() => navigate('/passenger/favorites')}>
            <div className="action-icon">
              <FaStar />
            </div>
            <span>{t('passenger.favorites') || 'Favorites'}</span>
          </div>
          <div className="passenger-action-card" onClick={handleSOS}>
            <div className="action-icon danger">
              <FaExclamationTriangle />
            </div>
            <span>{t('passenger.emergency') || 'SOS'}</span>
          </div>
          <div className="passenger-action-card" onClick={() => navigate('/passenger/profile')}>
            <div className="action-icon">
              <FaUserShield />
            </div>
            <span>{t('passenger.settings') || 'Profile'}</span>
          </div>
        </div>
      </div>

      {/* ─── BOOKING CONFIRMATION MODAL ─── */}
      <Modal
        isOpen={showBookingConfirm}
        onClose={() => setShowBookingConfirm(false)}
        title={t('passenger.reviewRideRequest')}
        size="md"
      >
        <div className="booking-review-modal">
          <div className="booking-review-intro">
            <FaCar />
            <div>
              <strong>{t('passenger.looksRight')}</strong>
              <span>{t('passenger.looksRightSub')}</span>
            </div>
          </div>
          <div className="booking-review-route">
            <div className="booking-review-location">
              <span className="booking-route-dot pickup"></span>
              <div><small>Pickup</small><strong>{pickup}</strong></div>
            </div>
            <div className="booking-review-location">
              <span className="booking-route-dot dropoff"></span>
              <div><small>Drop-off</small><strong>{dropoff}</strong></div>
            </div>
          </div>
          <div className="booking-review-meta">
            <span>{selectedVehicle?.label || selectedVehicle?.name || 'Vehicle'}</span>
            <span>{fare.passengerCount} passenger{fare.passengerCount === 1 ? '' : 's'}</span>
            <span>{roadRoute?.distKm?.toFixed(1) || '—'} km</span>
            <span style={{ textTransform: 'capitalize' }}>{paymentMethod}</span>
          </div>
          <div className="booking-review-price">
            {fare.passengerCount > 1 && (
              <div><span>Fare per passenger</span><strong>ETB {fare.perPassengerTotal.toFixed(2)}</strong></div>
            )}
            <div><span>{fare.passengerCount > 1 ? `Ride fare (${fare.passengerCount} passengers)` : 'Ride fare'}</span><strong>ETB {fare.total.toFixed(2)}</strong></div>
            {paymentMethod === 'chapa' && (
              <>
                <div><span>Tax</span><strong>ETB {fare.tax.toFixed(2)}</strong></div>
                <div><span>Chapa processing fee (per transaction)</span><strong>ETB {fare.paymentFee.toFixed(2)}</strong></div>
              </>
            )}
            <div className="booking-review-grand-total"><span>Total to pay</span><strong>ETB {fare.payableTotal.toFixed(2)}</strong></div>
          </div>
          <p className="booking-review-footnote">
            {paymentMethod === 'chapa'
              ? 'Chapa charges one processing fee per checkout. Its percentage is based on the combined fare; the fixed fee is added once.'
              : 'No additional payment-provider fee is included for this payment method.'}
          </p>
          <div className="booking-review-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setShowBookingConfirm(false)}>{t('passenger.backToEdit')}</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || !fareEstimateReady || fareEstimateLoading}
              onClick={handleConfirmBooking}
            >
              {t('passenger.confirmBooking')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Real-World Modals */}
      <SeatPickerModal
        isOpen={showSeatPicker}
        onClose={() => setShowSeatPicker(false)}
        selectedSeats={selectedSeats}
        onConfirmSeats={(seats) => {
          setSelectedSeats(seats);
          if (Array.isArray(seats)) {
            setPassengersCount(seats.length || 1);
          }
          if (Array.isArray(seats) && seats.length > 0) setBookingStep(prev => Math.max(prev, 5));
        }}
        passengersCount={passengersCount}
        vehicleType={selectedVehicle?.id || 'minibus'}
        capacity={selectedVehicle?.capacity || 16}
        takenSeats={takenSeats}
      />

      <FareBreakdownModal
        isOpen={showFareBreakdown}
        onClose={() => setShowFareBreakdown(false)}
        fareDetails={{
          baseFare: fare.base,
          distanceFare: fare.distance,
          timeFare: fare.time,
          distanceKm: fare.distKm,
          surgeMultiplier: fare.surgeMultiplier,
          promoDiscount: fare.promoDiscount,
          totalFare: fare.total,
          passengerCount: fare.passengerCount,
          perPassengerFare: fare.perPassengerTotal,
          categoryName: (selectedVehicle || vehicleCategories[0] || VEHICLES[0]).label
        }}
      />

      <DigitalTicketModal
        isOpen={showTicket}
        onClose={() => setShowTicket(false)}
        trip={activeRide}
        passenger={user}
      />

      <InAppChat
        isOpen={showChat}
        onClose={() => setShowChat(false)}
        tripId={activeRide?._id}
        driverName={foundDriverInfo?.name}
        socket={socket}
        tripStatus={activeRide?.status}
        route={activeRide?.pickupLocation?.address && activeRide?.dropoffLocation?.address ? `${activeRide.pickupLocation.address} → ${activeRide.dropoffLocation.address}` : ''}
      />

      <Modal isOpen={sosModalOpen} onClose={handleSOSClose} title={`🚨 ${t('passenger.emergencySos')}`} size="sm">
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
          {t('passenger.sosDesc')}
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
                onClick={() => handleSOSTypeSelect(item)}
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
                {sosSending ? t('passenger.sendingAlert') : `🚨 ${t('passenger.sendSosAlert')}`}
              </button>
            </div>
          </div>
        )}
        {sosSending && <p style={{ textAlign: 'center', marginTop: 12, fontSize: 13, color: 'var(--text-muted)' }}>Sending alert…</p>}
      </Modal>
    </div>
  );
};

export default PassengerHome;
