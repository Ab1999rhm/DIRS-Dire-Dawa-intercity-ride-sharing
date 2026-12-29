import React, { useEffect, useState } from 'react';
import {
  FaBus, FaCalendarAlt, FaCarSide, FaChair, FaCheckCircle, FaChevronLeft, FaChevronRight,
  FaEdit, FaExchangeAlt, FaMapMarkerAlt, FaMoneyBillWave, FaPlus, FaTimes, FaTrash
} from 'react-icons/fa';
import { adminAPI, ridesAPI, vehiclesAPI } from '../../services/api';
import { useLanguage } from '../../context/LanguageContext';
import Modal from '../../components/common/Modal';
import {
  findSavedIntercityTariff,
  formatSeatLayout,
  getExistingVehicleSetup,
  isIntercitySetupReady,
  parseSeatLayout
} from '../../utils/intercitySetup';
import './Admin.css';
import './AdminIntercity.css';

const createEmptyTrip = () => ({
  vehicle: '',
  driver: '',
  departureCity: 'Dire Dawa',
  destinationCity: '',
  departureTerminal: '',
  destinationTerminal: '',
  departureDate: '',
  departureTime: '',
  estimatedArrivalTime: '',
  farePerSeat: '',
  fareOverrideEnabled: false,
  baggagePolicy: '',
  holdDurationMinutes: 15
});

const createEmptyDestination = () => ({
  name: '',
  label: '',
  lat: '',
  lon: '',
  terminal: ''
});

const createEmptyCategory = () => ({
  _id: '',
  name: '',
  displayName: '',
  capacity: 30,
  serviceType: 'intercity',
  supportsSharedSeats: true,
  supportsSeatSelection: true
});

const createEmptyFleetVehicle = () => ({
  vehicleType: 'bus',
  serviceType: 'intercity',
  make: '',
  model: '',
  year: new Date().getFullYear(),
  color: '',
  plateNumber: '',
  capacity: 30,
  driver: '',
  vehiclePhoto: '',
  registrationPhoto: '',
  insurancePhoto: '',
  registrationExpiry: '',
  insuranceExpiry: ''
});

const createEmptyTariff = () => ({
  zoneId: '',
  baseFare: '',
  perKmRate: '',
  perMinuteRate: '',
  minimumFare: '',
  maximumFare: null
});

const AdminIntercity = () => {
  const { t, translateCity, translateVehicleType, translateStatus } = useLanguage();
  const [vehicles, setVehicles] = useState([]);
  const [trips, setTrips] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [terminals, setTerminals] = useState([]);
  const [destinationPlaces, setDestinationPlaces] = useState([]);
  const [vehicleCategories, setVehicleCategories] = useState([]);
  const [zones, setZones] = useState([]);
  const [pricingConfigs, setPricingConfigs] = useState([]);
  const [report, setReport] = useState({});
  const [editingTrip, setEditingTrip] = useState(null);
  const [showTrip, setShowTrip] = useState(false);
  const [trip, setTrip] = useState(createEmptyTrip);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [savingForm, setSavingForm] = useState(false);
  const [fareQuote, setFareQuote] = useState(null);
  const [fareQuoteError, setFareQuoteError] = useState('');
  const [fareQuoteLoading, setFareQuoteLoading] = useState(false);
  const [fareQuoteRefreshKey, setFareQuoteRefreshKey] = useState(0);
  const [reassignTrip, setReassignTrip] = useState(null);
  const [reassignDriverId, setReassignDriverId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [reassignMarkNoShow, setReassignMarkNoShow] = useState(true);
  const [savingReassign, setSavingReassign] = useState(false);
  const [scheduleFilter, setScheduleFilter] = useState('all');
  const [bookingFilter, setBookingFilter] = useState('current');
  const [bookingSearch, setBookingSearch] = useState('');
  const [setupStep, setSetupStep] = useState(0);
  const [destinationForm, setDestinationForm] = useState(createEmptyDestination);
  const [categoryForm, setCategoryForm] = useState(createEmptyCategory);
  const [fleetVehicleForm, setFleetVehicleForm] = useState(createEmptyFleetVehicle);
  const [seatLayoutDraft, setSeatLayoutDraft] = useState('');
  const [tariffForm, setTariffForm] = useState(createEmptyTariff);
  const [setupSaving, setSetupSaving] = useState(false);
  const selectedVehicle = vehicles.find(item => String(item._id) === String(trip.vehicle));
  const assignedVehicleDriverId = selectedVehicle?.driver?.user
    ? String(selectedVehicle.driver.user?._id || selectedVehicle.driver.user)
    : '';
  const tripDriverOptions = assignedVehicleDriverId
    ? drivers.filter(item => String(item.user?._id || item.user) === assignedVehicleDriverId)
    : drivers;

  const load = async () => {
    try {
      const [
        vehicleResult,
        tripResult,
        driverResult,
        bookingResult,
        reportResult,
        placesResult,
        categoryResult,
        zoneResult,
        pricingResult
      ] = await Promise.all([
        vehiclesAPI.adminList({ serviceType: 'intercity' }),
        ridesAPI.getIntercityTrips({ status: 'all' }),
        adminAPI.drivers({ status: 'active' }),
        adminAPI.intercityBookings(),
        adminAPI.intercityReport(),
        adminAPI.getPlaces({ type: 'intercity' }),
        adminAPI.getVehicleCategories({ serviceType: 'intercity' }),
        adminAPI.getServiceZones({ isActive: true }),
        adminAPI.getPricingConfigs({ rideType: 'intercity', limit: 500 })
      ]);
      setVehicles(vehicleResult.data.vehicles || []);
      setTrips(tripResult.data.trips || []);
      setDrivers(driverResult.data?.drivers || []);
      setBookings(bookingResult.data.bookings || []);
      setReport(reportResult.data || {});
      const intercityPlaces = placesResult.data.places || [];
      setDestinationPlaces(intercityPlaces.filter(place => place.category !== 'terminal'));
      setTerminals(intercityPlaces.filter(place => place.category === 'terminal' && place.isActive !== false));
      setVehicleCategories(categoryResult.data?.categories || []);
      setZones(zoneResult.data?.zones || []);
      setPricingConfigs(pricingResult.data?.configs || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load intercity operations');
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!showTrip || !trip.vehicle || !trip.destinationCity.trim()) {
      setFareQuote(null);
      setFareQuoteError('');
      setFareQuoteLoading(false);
      return undefined;
    }

    setFareQuote(null);
    setFareQuoteError('');
    setFareQuoteLoading(true);
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await ridesAPI.quoteIntercityTripFare({
          vehicle: trip.vehicle,
          departureCity: trip.departureCity,
          destinationCity: trip.destinationCity,
          departureTime: trip.departureTime,
          estimatedArrivalTime: trip.estimatedArrivalTime
        });
        if (!active) return;
        const quote = response.data;
        setFareQuote(quote);
        setTrip((current) => ({ ...current, farePerSeat: String(quote.farePerSeat) }));
      } catch (err) {
        if (!active) return;
        setFareQuote(null);
        setFareQuoteError(err.response?.data?.error || 'Unable to calculate the intercity tariff for this route');
      } finally {
        if (active) setFareQuoteLoading(false);
      }
    }, 350);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    showTrip,
    trip.vehicle,
    trip.departureCity,
    trip.destinationCity,
    trip.departureTime,
    trip.estimatedArrivalTime,
    fareQuoteRefreshKey
  ]);

  useEffect(() => {
    if (setupStep !== 4 || !categoryForm.name) return;
    const zoneId = tariffForm.zoneId || zones[0]?._id || '';
    if (!zoneId) return;
    const savedConfig = findSavedIntercityTariff(
      pricingConfigs,
      zoneId,
      categoryForm.name,
      trip.departureCity,
      trip.destinationCity
    );
    setTariffForm({
      zoneId,
      baseFare: savedConfig?.baseFare ?? '',
      perKmRate: savedConfig?.perKmRate ?? '',
      perMinuteRate: savedConfig?.perMinuteRate ?? '',
      minimumFare: savedConfig?.minimumFare ?? '',
      maximumFare: savedConfig?.maximumFare ?? null
    });
  }, [
    setupStep,
    categoryForm.name,
    tariffForm.zoneId,
    trip.departureCity,
    trip.destinationCity,
    zones,
    pricingConfigs
  ]);

  const savedTariffConfig = findSavedIntercityTariff(
    pricingConfigs,
    tariffForm.zoneId,
    categoryForm.name,
    trip.departureCity,
    trip.destinationCity
  );

  const toIsoOrEmpty = (value) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
  };

  const saveTrip = async (event) => {
    event.preventDefault();
    setFormError('');
    setSavingForm(true);
    try {
      const normalizedDeparture = toIsoOrEmpty(trip.departureTime);
      const tariffOnlyTrip = {
        ...trip,
        departureDate: normalizedDeparture || toIsoOrEmpty(trip.departureDate),
        departureTime: normalizedDeparture,
        estimatedArrivalTime: toIsoOrEmpty(trip.estimatedArrivalTime),
        holdDurationMinutes: Number(trip.holdDurationMinutes),
        fareOverrideEnabled: false,
        farePerSeat: fareQuote?.farePerSeat ?? trip.farePerSeat,
        farePricingSnapshot: fareQuote?.farePricing
      };
      if (editingTrip) {
        await ridesAPI.updateIntercityTrip(editingTrip._id, tariffOnlyTrip);
      } else {
        await ridesAPI.createIntercityTrip(tariffOnlyTrip);
      }
      setShowTrip(false);
      setEditingTrip(null);
      await load();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Failed to schedule trip');
    } finally {
      setSavingForm(false);
    }
  };

  const updateVehicleStatus = async (vehicleId, status) => {
    try {
      await vehiclesAPI.adminUpdate(vehicleId, { status });
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update vehicle status');
    }
  };

  const processRefund = async (bookingId) => {
    try {
      await adminAPI.processIntercityRefund(bookingId, { reason: 'Approved intercity cancellation refund' });
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to process refund');
    }
  };

  const beginEditTrip = (item) => {
    const toLocalInput = (value) => {
      if (!value) return '';
      const date = new Date(value);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };
    const assignedVehicle = vehicles.find(vehicle => String(vehicle._id) === String(item.vehicle?._id || item.vehicle));
    const assignedDriverId = assignedVehicle?.driver?.user
      ? String(assignedVehicle.driver.user?._id || assignedVehicle.driver.user)
      : '';
    setFormError('');
    setEditingTrip(item);
    setSetupStep(5);
    const itemCategory = vehicleCategories.find(category => category.name === assignedVehicle?.vehicleType);
    setCategoryForm(itemCategory ? {
      _id: itemCategory._id,
      name: itemCategory.name,
      displayName: itemCategory.displayName || itemCategory.name,
      capacity: itemCategory.capacity?.passengers || 30,
      serviceType: 'intercity',
      supportsSharedSeats: true,
      supportsSeatSelection: true
    } : createEmptyCategory());
    setTrip({
      vehicle: item.vehicle?._id || item.vehicle || '',
      driver: assignedDriverId || item.driver?._id || item.driver || '',
      departureCity: item.departureCity || 'Dire Dawa',
      destinationCity: item.destinationCity || '',
      departureTerminal: item.departureTerminal || '',
      destinationTerminal: item.destinationTerminal || '',
      departureDate: toLocalInput(item.departureTime),
      departureTime: toLocalInput(item.departureTime),
      estimatedArrivalTime: toLocalInput(item.estimatedArrivalTime),
      farePerSeat: item.farePerSeat || '',
      fareOverrideEnabled: false,
      baggagePolicy: item.baggagePolicy || '',
      holdDurationMinutes: item.holdDurationMinutes || 15
    });
    setFareQuote(null);
    setFareQuoteError('');
    setShowTrip(true);
  };

  const cancelTrip = async (item) => {
    const isPastDeparture = item.departureTime && new Date(item.departureTime) <= new Date();
    const confirmMessage = isPastDeparture
      ? `This trip to ${item.destinationCity} has passed its scheduled departure. Cancel it, mark driver no-show if applicable, and refund paid passengers to their DIRS wallets?`
      : `Cancel the trip to ${item.destinationCity}? Paid passengers will receive DIRS wallet refunds.`;
    if (!window.confirm(confirmMessage)) return;
    try {
      await adminAPI.cancelIntercityTrip(item._id, {
        reason: isPastDeparture ? 'Cancelled by administrator (driver did not depart on time)' : 'Cancelled by administrator',
        markDriverNoShow: Boolean(isPastDeparture)
      });
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to cancel intercity trip');
    }
  };

  const openReassignModal = (item) => {
    setError('');
    setReassignTrip(item);
    setReassignDriverId('');
    setReassignReason('Assigned driver unavailable or late');
    setReassignMarkNoShow(Boolean(item.departureTime && new Date(item.departureTime) <= new Date()));
  };

  const submitReassignDriver = async (event) => {
    event.preventDefault();
    if (!reassignTrip || !reassignDriverId) return;
    setSavingReassign(true);
    setError('');
    try {
      await adminAPI.reassignIntercityDriver(reassignTrip._id, {
        driverId: reassignDriverId,
        reason: reassignReason,
        markPreviousNoShow: reassignMarkNoShow
      });
      setReassignTrip(null);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to reassign driver');
    } finally {
      setSavingReassign(false);
    }
  };

  const deleteTrip = async (item) => {
    if (!window.confirm(`Permanently delete the empty scheduled trip to ${item.destinationCity}? This cannot be undone.`)) return;
    try {
      await adminAPI.deleteIntercityTrip(item._id);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete intercity trip');
    }
  };

  const completeStuckTrip = async (item) => {
    if (!window.confirm(`Mark trip ${item.departureCity} → ${item.destinationCity} as completed and credit driver earnings?`)) return;
    setError('');
    try {
      if (item.status === 'boarding') {
        await ridesAPI.startIntercityTrip(item._id);
      }
      await ridesAPI.completeIntercityTrip(item._id);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to complete intercity trip');
    }
  };

  const nowMs = Date.now();
  const filteredTrips = trips.filter(item => {
    const isPast = item.departureTime && new Date(item.departureTime).getTime() <= nowMs;
    if (scheduleFilter === 'upcoming') {
      return ['scheduled', 'boarding', 'in_progress'].includes(item.status) && (!isPast || item.status === 'in_progress');
    }
    if (scheduleFilter === 'overdue') {
      return ['scheduled', 'boarding'].includes(item.status) && isPast;
    }
    if (scheduleFilter === 'closed') {
      return ['completed', 'cancelled'].includes(item.status);
    }
    return true;
  });

  const openTripForm = () => {
    setFormError('');
    setEditingTrip(null);
    setTrip(createEmptyTrip());
    setSetupStep(0);
    setDestinationForm(createEmptyDestination());
    setCategoryForm(createEmptyCategory());
    setFleetVehicleForm(createEmptyFleetVehicle());
    setSeatLayoutDraft('');
    setTariffForm(createEmptyTariff());
    setFareQuote(null);
    setFareQuoteError('');
    setShowTrip(true);
  };

  const closeTripForm = () => {
    if (savingForm) return;
    setShowTrip(false);
    setEditingTrip(null);
    setFormError('');
    setFareQuote(null);
    setFareQuoteError('');
  };

  const setupSteps = [
    { label: 'Destination', icon: <FaMapMarkerAlt />, description: 'Choose the exact passenger-facing destination.' },
    { label: 'Vehicle category', icon: <FaBus />, description: 'Configure the category used by the vehicle and tariff.' },
    { label: 'Vehicle & driver', icon: <FaCarSide />, description: 'Select an active fleet vehicle and approved driver.' },
    { label: 'Seat map', icon: <FaChair />, description: 'Use automatic numbering or set a custom seat map.' },
    { label: 'Tariff', icon: <FaMoneyBillWave />, description: 'Save the intercity tariff for this category and zone.' },
    { label: 'Schedule', icon: <FaCalendarAlt />, description: 'Set departure, arrival, hold time, and baggage policy.' },
    { label: 'Review', icon: <FaCheckCircle />, description: 'Confirm readiness and schedule the trip.' }
  ];

  const selectedSetupVehicle = vehicles.find(item => String(item._id) === String(trip.vehicle));
  const setupReady = isIntercitySetupReady({
    destinationCity: trip.destinationCity,
    categoryName: categoryForm.name || selectedSetupVehicle?.vehicleType,
    vehicleId: trip.vehicle,
    driverId: trip.driver,
    fareQuote,
    departureTime: trip.departureTime,
    vehicleActive: Boolean(selectedSetupVehicle?.isActive && selectedSetupVehicle?.status !== 'inactive')
  });

  const saveDestinationSetup = async () => {
    const name = destinationForm.name.trim();
    const label = destinationForm.label.trim() || name;
    const lat = Number(destinationForm.lat);
    const lon = Number(destinationForm.lon);
    const normalizePlaceKey = (value) => String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ');
    const findPlace = (places, value) => places.find(place => (
      normalizePlaceKey(place.label || place.name) === normalizePlaceKey(value)
    ));
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setFormError('Enter destination name, latitude, and longitude.');
      return;
    }
    setSetupSaving(true);
    setFormError('');
    try {
      let destinationPlace = findPlace(destinationPlaces, label) || findPlace(destinationPlaces, name);
      if (!destinationPlace) {
        try {
          const destinationResponse = await adminAPI.createPlace({
            name,
            label,
            type: 'intercity',
            coordinates: { lat, lon },
            city: 'Dire Dawa',
            category: 'city',
            isActive: true
          });
          destinationPlace = destinationResponse.data?.place;
          if (destinationPlace) {
            setDestinationPlaces(current => [destinationPlace, ...current]);
          }
        } catch (destinationError) {
          if (destinationError.response?.status !== 400) throw destinationError;
          const refreshedPlaces = await adminAPI.getPlaces({ type: 'intercity' });
          destinationPlace = findPlace(
            (refreshedPlaces.data?.places || []).filter(place => place.category !== 'terminal'),
            label
          ) || findPlace(refreshedPlaces.data?.places || [], name);
          if (!destinationPlace) throw destinationError;
        }
      }
      const destinationTerminal = destinationForm.terminal.trim();
      if (destinationTerminal && !findPlace(terminals, destinationTerminal)) {
        try {
          const terminalResponse = await adminAPI.createPlace({
            name: destinationTerminal,
            label: destinationTerminal,
            type: 'intercity',
            coordinates: { lat, lon },
            city: name,
            category: 'terminal',
            isActive: true
          });
          if (terminalResponse.data?.place) {
            setTerminals(current => [terminalResponse.data.place, ...current]);
          }
        } catch (terminalError) {
          if (terminalError.response?.status !== 400) throw terminalError;
          const refreshedPlaces = await adminAPI.getPlaces({ type: 'intercity' });
          const refreshedTerminal = findPlace(
            (refreshedPlaces.data?.places || []).filter(place => place.category === 'terminal'),
            destinationTerminal
          );
          if (!refreshedTerminal) throw terminalError;
        }
      }
      setTrip(current => ({
        ...current,
        destinationCity: label,
        destinationTerminal
      }));
      setSetupStep(1);
      await load();
    } catch (err) {
      setFormError(err.response?.status === 503
        ? 'The backend service is temporarily unavailable (503). Please wait briefly and try again.'
        : err.response?.data?.error || 'Failed to save destination setup');
    } finally {
      setSetupSaving(false);
    }
  };

  const saveCategorySetup = async () => {
    const name = categoryForm.name.trim().toLowerCase();
    if (!name || !categoryForm.displayName.trim() || Number(categoryForm.capacity) < 1) {
      setFormError('Enter category key, display name, and capacity.');
      return;
    }
    setSetupSaving(true);
    setFormError('');
    try {
      const payload = {
        name,
        displayName: categoryForm.displayName.trim(),
        capacity: {
          passengers: Number(categoryForm.capacity),
          luggage: 0
        },
        serviceType: 'intercity',
        supportsSharedSeats: true,
        supportsSeatSelection: true,
        isActive: true
      };
      const isNewCategory = !categoryForm._id || categoryForm._id === 'selected-vehicle-category';
      const response = !isNewCategory
        ? await adminAPI.updateVehicleCategory(categoryForm._id, payload)
        : await adminAPI.createVehicleCategory(payload);
      const savedCategory = response.data?.category;
      if (savedCategory) {
        setVehicleCategories(current => !isNewCategory
          ? current.map(item => item._id === savedCategory._id ? savedCategory : item)
          : [savedCategory, ...current]);
      }
      setFleetVehicleForm(current => ({ ...current, vehicleType: name }));
      setSetupStep(2);
    } catch (err) {
      setFormError(err.response?.data?.error || 'Failed to save vehicle category');
    } finally {
      setSetupSaving(false);
    }
  };

  const saveFleetVehicleSetup = async () => {
    if (trip.vehicle && selectedSetupVehicle) {
      setSeatLayoutDraft(formatSeatLayout(selectedSetupVehicle.seatLayout));
      setSetupStep(3);
      return;
    }
    if (!fleetVehicleForm.make.trim() || !fleetVehicleForm.model.trim()
      || !fleetVehicleForm.color.trim() || !fleetVehicleForm.plateNumber.trim()
      || !fleetVehicleForm.driver || !fleetVehicleForm.vehiclePhoto.trim()
      || !fleetVehicleForm.registrationPhoto.trim() || !fleetVehicleForm.insurancePhoto.trim()
      || !fleetVehicleForm.registrationExpiry || !fleetVehicleForm.insuranceExpiry) {
      setFormError('Enter vehicle details, assigned driver, document URLs, and expiry dates.');
      return;
    }
    setSetupSaving(true);
    setFormError('');
    try {
      const payload = {
        ...fleetVehicleForm,
        capacity: Number(fleetVehicleForm.capacity),
        year: Number(fleetVehicleForm.year),
        vehicleType: categoryForm.name || fleetVehicleForm.vehicleType,
        serviceType: 'intercity',
        registrationExpiry: fleetVehicleForm.registrationExpiry || undefined,
        insuranceExpiry: fleetVehicleForm.insuranceExpiry || undefined,
        status: 'active',
        isActive: true
      };
      const response = await vehiclesAPI.adminRegister(payload);
      const savedVehicle = response.data?.vehicle;
      if (savedVehicle) {
        setVehicles(current => [savedVehicle, ...current]);
        setTrip(current => ({
          ...current,
          vehicle: savedVehicle._id,
          driver: savedVehicle.driver?.user?._id || savedVehicle.driver?.user || fleetVehicleForm.driver
        }));
      }
      setSeatLayoutDraft(formatSeatLayout(savedVehicle?.seatLayout || selectedSetupVehicle?.seatLayout));
      setSetupStep(3);
      await load();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Failed to register fleet vehicle');
    } finally {
      setSetupSaving(false);
    }
  };

  const saveSeatMapSetup = async () => {
    if (!selectedSetupVehicle) {
      setFormError('Select a fleet vehicle first.');
      return;
    }
    try {
      const layout = parseSeatLayout(seatLayoutDraft);
      if (layout.length && layout.length !== Number(selectedSetupVehicle.capacity)) {
        setFormError(`Enter exactly ${selectedSetupVehicle.capacity} seats or leave the map blank.`);
        return;
      }
      setSetupSaving(true);
      setFormError('');
      await vehiclesAPI.adminUpdate(selectedSetupVehicle._id, { seatLayout: layout });
      setSetupStep(4);
      await load();
    } catch (err) {
      setFormError(err.response?.data?.error || err.message || 'Failed to save seat map');
    } finally {
      setSetupSaving(false);
    }
  };

  const continueSetupStep = () => {
    setFormError('');
    if (setupStep === 0) {
      if (!trip.destinationCity) {
        setFormError('Select or create a destination first.');
        return;
      }
      setSetupStep(1);
      return;
    }
    if (setupStep === 1) {
      if (!categoryForm.name) {
        setFormError('Select or create a vehicle category.');
        return;
      }
      setSetupStep(2);
      return;
    }
    if (setupStep === 2) {
      if (!trip.vehicle || !trip.driver) {
        setFormError('Select a vehicle and driver.');
        return;
      }
      setSeatLayoutDraft(formatSeatLayout(selectedSetupVehicle?.seatLayout));
      setSetupStep(3);
      return;
    }
    if (setupStep === 3) {
      setSetupStep(4);
      return;
    }
    if (setupStep === 4) {
      const savedConfig = findSavedIntercityTariff(
        pricingConfigs,
        tariffForm.zoneId,
        categoryForm.name,
        trip.departureCity,
        trip.destinationCity
      );
      if (!savedConfig) {
        setFormError('Save the tariff before continuing.');
        return;
      }
      setFareQuoteRefreshKey(current => current + 1);
      setSetupStep(5);
      return;
    }
    if (setupStep === 5) {
      if (!trip.departureTime) {
        setFormError('Set a departure date and time.');
        return;
      }
      setSetupStep(6);
    }
  };

  return (
    <div className="admin-page admin-intercity-page">
      <header className="admin-management-hero intercity-management-hero">
        <div className="admin-management-hero-icon"><FaBus /></div>
        <div className="admin-management-hero-copy">
          <span className="admin-management-eyebrow">TRANSPORT MANAGEMENT</span>
          <h1>{t('admin.intercityOps')}</h1>
          <p>Use the setup wizard to configure destinations, vehicle categories, fleet vehicles, seat maps, tariffs, and scheduled trips in one ordered workflow.</p>
        </div>
      </header>
      {error && <div className="intercity-page-error" role="alert">{error}</div>}
      <div className="intercity-page-actions">
        <button className="btn btn-primary" onClick={openTripForm}><FaPlus /> Start Intercity Setup</button>
      </div>

      <section className="intercity-section">
        <div className="intercity-section-heading">
          <div><span className="intercity-eyebrow">OVERVIEW</span><h2>Intercity Performance</h2></div>
        </div>
        <div className="intercity-stats-grid">
        <div className="admin-stat-card"><div><div className="admin-stat-value">{report.totalTrips || 0}</div><div className="admin-stat-label">Trips</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{report.occupancyRate || 0}%</div><div className="admin-stat-label">Seat occupancy</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{Number(report.collectedAmount || 0).toFixed(2)} ETB</div><div className="admin-stat-label">Collected</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{Number(report.platformCommission || 0).toFixed(2)} ETB</div><div className="admin-stat-label">DIRS commission</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{Number(report.driverPayouts || 0).toFixed(2)} ETB</div><div className="admin-stat-label">Credited to driver wallets</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{report.scheduledTrips || 0} / {report.completedTrips || 0} / {report.cancelledTrips || 0}</div><div className="admin-stat-label">Scheduled / completed / cancelled</div></div></div>
        </div>
      </section>

      <section className="intercity-section">
        <div className="intercity-section-heading">
          <div><span className="intercity-eyebrow">FLEET</span><h2>{t('admin.vehicles')}</h2></div>
          <span className="intercity-section-count">{vehicles.length} registered</span>
        </div>
        <div className="admin-table intercity-table">
        {vehicles.map(item => (
          <div className="admin-table-row intercity-table-row intercity-vehicle-row" key={item._id}>
            <div className="intercity-vehicle-identity">
              <div className="intercity-vehicle-image">
                <FaCarSide aria-hidden="true" />
                {item.vehiclePhoto && (
                  <img
                    src={item.vehiclePhoto}
                    alt={`${item.make} ${item.model}`}
                    onError={(event) => { event.currentTarget.style.display = 'none'; }}
                  />
                )}
              </div>
              <div className="intercity-vehicle-copy">
                <strong>{item.make} {item.model}</strong>
                <small>{item.vehicleType} · {item.capacity} seats</small>
                <span className="intercity-vehicle-service">{(item.serviceType || 'both').replace('_', '-')}</span>
              </div>
            </div>
            <div className="intercity-vehicle-plate">
              <span className="intercity-data-label">Plate Number</span>
              <strong>{item.plateNumber}</strong>
            </div>
            <label className="intercity-status-control"><span className="intercity-data-label">Status</span>
              <select value={item.status || (item.isActive ? 'active' : 'inactive')} onChange={e => updateVehicleStatus(item._id, e.target.value)}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              </select>
            </label>
          </div>
        ))}
        {!vehicles.length && <div className="intercity-empty-state">No intercity vehicles registered yet.</div>}
        </div>
      </section>

      <section className="intercity-section">
        <div className="intercity-section-heading">
          <div><span className="intercity-eyebrow">SCHEDULE</span><h2>{t('admin.scheduledTrips')}</h2></div>
          <span className="intercity-section-count">{filteredTrips.length} of {trips.length} trips</span>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          {[
            { id: 'all', label: 'All' },
            { id: 'upcoming', label: 'Upcoming & In Progress' },
            { id: 'overdue', label: 'Overdue' },
            { id: 'closed', label: 'Completed & Cancelled' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`btn btn-sm ${scheduleFilter === tab.id ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setScheduleFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="admin-table intercity-table">
        {filteredTrips.map(item => {
          const departureMs = item.departureTime ? new Date(item.departureTime).getTime() : null;
          const isPast = departureMs !== null && departureMs <= Date.now();
          const scheduleTone = item.status === 'in_progress'
            ? 'active'
            : ['scheduled', 'boarding'].includes(item.status)
              ? isPast ? 'past' : 'upcoming'
              : '';
          return (
          <div
            className={`admin-table-row intercity-table-row intercity-trip-row${scheduleTone ? ` intercity-trip-row--${scheduleTone}` : ''}`}
            key={item._id}
          >
            <div><strong>{translateCity(item.departureCity)} → {translateCity(item.destinationCity)}</strong><small>{item.departureTerminal || 'Terminal not set'} → {item.destinationTerminal || 'Terminal not set'}</small></div>
            <div><span className="intercity-data-label">Departure</span>{new Date(item.departureTime).toLocaleString()}</div>
            <div>
              <span className="intercity-data-label">Vehicle · Fare</span>
              {item.vehicle?.plateNumber || '—'} · {item.farePerSeat} ETB / seat · {item.farePricing?.source === 'tariff' ? 'Tariff' : 'Manual'}
            </div>
            <div>
              <span className="intercity-data-label">Seats · Status</span>
              {item.status === 'in_progress' && (
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 9px',
                  marginRight: 6,
                  borderRadius: 999,
                  background: '#2563eb',
                  color: '#ffffff',
                  fontSize: 10,
                  fontWeight: 800,
                  letterSpacing: '0.04em',
                  verticalAlign: 'middle'
                }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#93c5fd' }} />
                  IN PROGRESS
                </span>
              )}
              {translateStatus(item.status)} · {item.seats?.filter(seat => seat.status === 'available').length}/{item.capacity} available · {item.seats?.filter(seat => ['booked', 'occupied'].includes(seat.status)).length} booked
              {['scheduled', 'boarding'].includes(item.status) && isPast && (
                <small style={{ display: 'block', color: '#dc2626', fontWeight: 600 }}>Overdue (Never departed — Cancel &amp; refund only)</small>
              )}
            </div>
            <div className="intercity-trip-actions">
              {item.status === 'scheduled' && item.seats?.every(seat => seat.status === 'available') && (
                <>
                  <button className="btn btn-ghost btn-sm" onClick={() => beginEditTrip(item)} title="Edit trip"><FaEdit /> Edit</button>
                  <button className="btn btn-ghost btn-sm intercity-delete-button" onClick={() => deleteTrip(item)} title="Delete empty trip"><FaTrash /> Delete</button>
                </>
              )}
              {['scheduled', 'boarding'].includes(item.status) && (
                <>
                  {(!departureMs || departureMs > Date.now() - 2 * 60 * 60 * 1000) && (
                    <button className="btn btn-ghost btn-sm" onClick={() => openReassignModal(item)} title="Reassign driver"><FaExchangeAlt /> Reassign Driver</button>
                  )}
                  <button className="btn btn-ghost btn-sm intercity-cancel-button" onClick={() => cancelTrip(item)} title="Cancel trip and refund passengers"><FaTimes /> Cancel & refund</button>
                </>
              )}
              {item.status === 'in_progress' && (
                <button className="btn btn-primary btn-sm" onClick={() => completeStuckTrip(item)} title="Complete trip and settle driver payout">
                  Complete & settle
                </button>
              )}
            </div>
          </div>
          );
        })}
        {!filteredTrips.length && <div className="intercity-empty-state">No intercity trips match this filter.</div>}
        </div>
      </section>

      <section className="intercity-section">
        <div className="intercity-section-heading">
          <div><span className="intercity-eyebrow">PASSENGERS</span><h2>{t('admin.intercityBookings')}</h2></div>
          {(() => {
            const isCurrentBooking = (item) => {
              const bStatus = (item.bookingStatus || '').toLowerCase();
              const tripStatus = (item.vehicleTrip?.status || '').toLowerCase();
              if (item.refundStatus === 'pending') return true;
              if (bStatus === 'cancelled' || bStatus === 'refunded' || bStatus === 'completed') return false;
              if (['completed', 'cancelled'].includes(tripStatus)) return false;
              return true;
            };
            const q = bookingSearch.trim().toLowerCase();
            const filteredBookings = bookings.filter((item) => {
              const matchesSearch = !q || [
                item.passenger?.firstName,
                item.passenger?.lastName,
                item.passenger?.phoneNumber,
                item.vehicleTrip?.departureCity,
                item.vehicleTrip?.destinationCity,
                ...(item.selectedSeats || [])
              ].some(val => String(val || '').toLowerCase().includes(q));
              if (!matchesSearch) return false;
              if (bookingFilter === 'all') return true;
              if (bookingFilter === 'current') return isCurrentBooking(item);
              if (bookingFilter === 'refund_pending') return item.refundStatus === 'pending';
              if (bookingFilter === 'cancelled') return item.bookingStatus === 'cancelled';
              return item.bookingStatus === bookingFilter;
            });
            return (
              <span className="intercity-section-count">
                {filteredBookings.length} of {bookings.length} bookings
              </span>
            );
          })()}
        </div>

        <div className="intercity-bookings-toolbar">
          <div className="intercity-bookings-filters">
            {[
              { key: 'current', label: 'Current' },
              { key: 'confirmed', label: 'Confirmed' },
              { key: 'checked_in', label: 'Checked In' },
              { key: 'refund_pending', label: 'Refund Pending' },
              { key: 'cancelled', label: 'Cancelled' },
              { key: 'all', label: 'All' },
            ].map(tab => (
              <button
                key={tab.key}
                type="button"
                className={`intercity-filter-chip ${bookingFilter === tab.key ? 'active' : ''}`}
                onClick={() => setBookingFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="intercity-bookings-search"
            placeholder="Search passenger, route, seat..."
            value={bookingSearch}
            onChange={(e) => setBookingSearch(e.target.value)}
            aria-label="Search intercity bookings"
          />
        </div>

        <div className="admin-table intercity-table">
        {(() => {
          const isCurrentBooking = (item) => {
            const bStatus = (item.bookingStatus || '').toLowerCase();
            const tripStatus = (item.vehicleTrip?.status || '').toLowerCase();
            if (item.refundStatus === 'pending') return true;
            if (bStatus === 'cancelled' || bStatus === 'refunded' || bStatus === 'completed') return false;
            if (['completed', 'cancelled'].includes(tripStatus)) return false;
            return true;
          };
          const q = bookingSearch.trim().toLowerCase();
          const filteredBookings = bookings.filter((item) => {
            const matchesSearch = !q || [
              item.passenger?.firstName,
              item.passenger?.lastName,
              item.passenger?.phoneNumber,
              item.vehicleTrip?.departureCity,
              item.vehicleTrip?.destinationCity,
              ...(item.selectedSeats || [])
            ].some(val => String(val || '').toLowerCase().includes(q));
            if (!matchesSearch) return false;
            if (bookingFilter === 'all') return true;
            if (bookingFilter === 'current') return isCurrentBooking(item);
            if (bookingFilter === 'refund_pending') return item.refundStatus === 'pending';
            if (bookingFilter === 'cancelled') return item.bookingStatus === 'cancelled';
            return item.bookingStatus === bookingFilter;
          });

          if (!filteredBookings.length) {
            return (
              <div className="intercity-empty-state">
                {bookings.length
                  ? 'No bookings match the current filter. Use the filter tabs or search above to view other bookings.'
                  : 'No intercity bookings yet.'}
              </div>
            );
          }

          return filteredBookings.map(item => (
            <div className="admin-table-row intercity-table-row intercity-booking-row" key={item._id}>
              <div><strong>{item.passenger?.firstName} {item.passenger?.lastName}</strong><small>{item.vehicleTrip?.departureCity} → {item.vehicleTrip?.destinationCity}</small></div>
              <div><span className="intercity-data-label">Seats · Fare</span>{item.selectedSeats?.join(', ')} · {item.estimatedFare} ETB</div>
              <div><span className="intercity-data-label">Booking · Payment</span>{item.bookingStatus} · {item.paymentStatus}</div>
              {item.refundStatus === 'pending' && (
                <div>
                  <span className="intercity-data-label">
                    {item.refundRequestSource === 'system' ? 'System refund review' : 'Passenger refund request'}
                  </span>
                  <small style={{ display: 'block', marginBottom: 8 }}>
                    {item.refundReason || item.cancellationReason || 'Reason not supplied'}
                  </small>
                  <button className="btn btn-primary btn-sm" onClick={() => processRefund(item._id)}>
                    Credit {item.refundAmount} ETB to passenger DIRS wallet
                  </button>
                </div>
              )}
            </div>
          ));
        })()}
        </div>
      </section>

      <Modal
        isOpen={showTrip}
        onClose={closeTripForm}
        title={editingTrip ? 'Edit Intercity Trip' : 'Intercity Setup Wizard'}
        size="lg"
      >
        <form className="intercity-form intercity-wizard" onSubmit={saveTrip}>
          <div className="intercity-wizard-header">
            <div>
              <span className="intercity-wizard-eyebrow">INTERCITY SETUP</span>
              <h3>{setupSteps[setupStep].label}</h3>
              <p>{setupSteps[setupStep].description}</p>
            </div>
            <span className="intercity-wizard-count">
              Step {setupStep + 1} of {setupSteps.length}
            </span>
            <div className="intercity-wizard-progress" aria-hidden="true">
              <span style={{ width: `${((setupStep + 1) / setupSteps.length) * 100}%` }} />
            </div>
          </div>
          <div className="intercity-wizard-steps" aria-label="Intercity setup steps">
            {setupSteps.map((step, index) => (
              <button
                type="button"
                key={step.label}
                className={`intercity-wizard-step${setupStep === index ? ' active' : ''}${setupStep > index ? ' complete' : ''}`}
                onClick={() => setSetupStep(index)}
                disabled={index > setupStep}
              >
                <span>{step.icon}</span>
                <small>{index + 1}. {step.label}</small>
              </button>
            ))}
          </div>

          {formError && <div className="intercity-form-error" role="alert">{formError}</div>}

          {setupStep === 0 && (
            <section className="intercity-form-section">
              <h4>1. Destination</h4>
              <p className="intercity-form-intro">Use the exact passenger-facing destination label. The current passenger search requires an exact match.</p>
              <div className="intercity-form-grid">
                <label className="intercity-field intercity-field-full">
                  Existing destination
                  <select value={destinationPlaces.some(item => item.label === trip.destinationCity) ? trip.destinationCity : ''} onChange={e => {
                    const place = destinationPlaces.find(item => item.label === e.target.value);
                    if (!place) return;
                    setTrip(current => ({ ...current, destinationCity: place.label }));
                    setDestinationForm(current => ({
                      ...current,
                      name: place.name || place.label,
                      label: place.label,
                      lat: place.coordinates?.lat || '',
                      lon: place.coordinates?.lon || ''
                    }));
                  }}>
                    <option value="">Select destination</option>
                    {destinationPlaces.map(place => <option key={place._id} value={place.label}>{place.label}</option>)}
                  </select>
                </label>
                <label className="intercity-field">
                  Destination name
                  <input value={destinationForm.name} onChange={e => setDestinationForm(current => ({ ...current, name: e.target.value }))} placeholder="Adama" />
                </label>
                <label className="intercity-field">
                  Passenger-facing label
                  <input value={destinationForm.label} onChange={e => setDestinationForm(current => ({ ...current, label: e.target.value }))} placeholder="Adama (Nazret)" />
                </label>
                <label className="intercity-field">
                  Latitude
                  <input type="number" step="any" value={destinationForm.lat} onChange={e => setDestinationForm(current => ({ ...current, lat: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Longitude
                  <input type="number" step="any" value={destinationForm.lon} onChange={e => setDestinationForm(current => ({ ...current, lon: e.target.value }))} />
                </label>
                <label className="intercity-field intercity-field-full">
                  Departure terminal
                  <input
                    list="intercity-terminals"
                    value={trip.departureTerminal}
                    onChange={e => setTrip(current => ({ ...current, departureTerminal: e.target.value }))}
                    placeholder="Select or enter a departure terminal"
                  />
                </label>
                <label className="intercity-field intercity-field-full">
                  Destination terminal (optional)
                  <input
                    list="intercity-terminals"
                    value={destinationForm.terminal}
                    onChange={e => setDestinationForm(current => ({ ...current, terminal: e.target.value }))}
                    placeholder="Select or enter a destination terminal"
                  />
                </label>
                <datalist id="intercity-terminals">
                  {terminals.map(terminal => (
                    <option key={terminal._id} value={terminal.label || terminal.name} />
                  ))}
                </datalist>
              </div>
              <button type="button" className="btn btn-primary" onClick={saveDestinationSetup} disabled={setupSaving}>
                {setupSaving ? 'Saving…' : 'Save destination and continue'}
              </button>
            </section>
          )}

          {setupStep === 1 && (
            <section className="intercity-form-section">
              <h4>2. Vehicle category</h4>
              <p className="intercity-form-intro">Configure the category used for the scheduled vehicle and tariff.</p>
              <div className="intercity-form-grid">
                <label className="intercity-field intercity-field-full">
                  Existing category
                  <select value={categoryForm._id} onChange={e => {
                    const category = vehicleCategories.find(item => item._id === e.target.value);
                    if (e.target.value === 'selected-vehicle-category') {
                      setCategoryForm({
                        _id: 'selected-vehicle-category',
                        name: selectedSetupVehicle?.vehicleType || '',
                        displayName: selectedSetupVehicle?.vehicleType || '',
                        capacity: Number(selectedSetupVehicle?.capacity) || 30,
                        serviceType: 'intercity',
                        supportsSharedSeats: true,
                        supportsSeatSelection: true
                      });
                      return;
                    }
                    setCategoryForm(category ? {
                      _id: category._id,
                      name: category.name,
                      displayName: category.displayName || category.name,
                      capacity: category.capacity?.passengers || 30,
                      serviceType: 'intercity',
                      supportsSharedSeats: true,
                      supportsSeatSelection: true
                    } : createEmptyCategory());
                  }}>
                    <option value="">Create or select category</option>
                    {vehicleCategories.map(category => <option key={category._id} value={category._id}>{category.displayName || category.name} · {category.capacity?.passengers} seats</option>)}
                    {selectedSetupVehicle?.vehicleType
                      && !vehicleCategories.some(category => category.name === selectedSetupVehicle.vehicleType)
                      && (
                        <option value="selected-vehicle-category">
                          {selectedSetupVehicle.vehicleType} · {selectedSetupVehicle.capacity} seats (from selected vehicle)
                        </option>
                      )}
                  </select>
                </label>
                <label className="intercity-field">
                  Category key
                  <input value={categoryForm.name} onChange={e => setCategoryForm(current => ({ ...current, name: e.target.value }))} placeholder="bus" />
                </label>
                <label className="intercity-field">
                  Display name
                  <input value={categoryForm.displayName} onChange={e => setCategoryForm(current => ({ ...current, displayName: e.target.value }))} placeholder="Bus" />
                </label>
                <label className="intercity-field">
                  Passenger capacity
                  <input type="number" min="1" max="30" value={categoryForm.capacity} onChange={e => setCategoryForm(current => ({ ...current, capacity: Number(e.target.value) }))} />
                </label>
              </div>
              <button type="button" className="btn btn-primary" onClick={saveCategorySetup} disabled={setupSaving}>
                {setupSaving ? 'Saving…' : 'Save category and continue'}
              </button>
            </section>
          )}

          {setupStep === 2 && (
            <section className="intercity-form-section">
              <h4>3. Vehicle & driver</h4>
              <div className="intercity-form-grid">
                <label className="intercity-field intercity-field-full">
                  Existing fleet vehicle
                  <select value={trip.vehicle} onChange={e => {
                    const selected = vehicles.find(item => String(item._id) === e.target.value);
                    const selection = getExistingVehicleSetup(selected, vehicleCategories);
                    if (!selection) {
                      setTrip(current => ({ ...current, vehicle: '', driver: '' }));
                      setFleetVehicleForm(createEmptyFleetVehicle());
                      return;
                    }
                    setTrip(current => ({ ...current, ...selection.trip }));
                    setFleetVehicleForm(selection.vehicleForm);
                    if (selection.category) setCategoryForm(selection.category);
                  }}>
                    <option value="">Select existing vehicle</option>
                    {vehicles.filter(item => item.isActive !== false).map(item => <option key={item._id} value={item._id}>{item.plateNumber} · {item.make} {item.model} · {item.capacity} seats</option>)}
                  </select>
                </label>
                <label className="intercity-field">
                  Driver
                  <select value={trip.driver} onChange={e => setTrip(current => ({ ...current, driver: e.target.value }))}>
                    <option value="">Select approved driver</option>
                    {drivers.map(item => <option key={item._id} value={item.user?._id || item.user}>{item.user?.firstName} {item.user?.lastName}</option>)}
                  </select>
                </label>
                <label className="intercity-field">
                  Plate number
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.plateNumber} onChange={e => setFleetVehicleForm(current => ({ ...current, plateNumber: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Make
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.make} onChange={e => setFleetVehicleForm(current => ({ ...current, make: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Model
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.model} onChange={e => setFleetVehicleForm(current => ({ ...current, model: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Year
                  <input disabled={Boolean(trip.vehicle)} type="number" value={fleetVehicleForm.year} onChange={e => setFleetVehicleForm(current => ({ ...current, year: Number(e.target.value) }))} />
                </label>
                <label className="intercity-field">
                  Color
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.color} onChange={e => setFleetVehicleForm(current => ({ ...current, color: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Capacity
                  <input disabled={Boolean(trip.vehicle)} type="number" min="1" max="30" value={fleetVehicleForm.capacity} onChange={e => setFleetVehicleForm(current => ({ ...current, capacity: Number(e.target.value) }))} />
                </label>
                <label className="intercity-field">
                  Vehicle photo URL
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.vehiclePhoto} onChange={e => setFleetVehicleForm(current => ({ ...current, vehiclePhoto: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Registration photo URL
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.registrationPhoto} onChange={e => setFleetVehicleForm(current => ({ ...current, registrationPhoto: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Insurance photo URL
                  <input disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.insurancePhoto} onChange={e => setFleetVehicleForm(current => ({ ...current, insurancePhoto: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Registration expiry
                  <input disabled={Boolean(trip.vehicle)} type="date" value={fleetVehicleForm.registrationExpiry} onChange={e => setFleetVehicleForm(current => ({ ...current, registrationExpiry: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Insurance expiry
                  <input disabled={Boolean(trip.vehicle)} type="date" value={fleetVehicleForm.insuranceExpiry} onChange={e => setFleetVehicleForm(current => ({ ...current, insuranceExpiry: e.target.value }))} />
                </label>
                <label className="intercity-field intercity-field-full">
                  Assigned driver for new vehicle
                  <select disabled={Boolean(trip.vehicle)} value={fleetVehicleForm.driver} onChange={e => setFleetVehicleForm(current => ({ ...current, driver: e.target.value }))}>
                    <option value="">Select driver</option>
                    {drivers.map(item => <option key={item._id} value={item.user?._id || item.user}>{item.user?.firstName} {item.user?.lastName}</option>)}
                  </select>
                </label>
              </div>
              <button type="button" className="btn btn-primary" onClick={saveFleetVehicleSetup} disabled={setupSaving}>
                {setupSaving ? 'Saving…' : trip.vehicle ? 'Use selected vehicle' : 'Register new vehicle'}
              </button>
            </section>
          )}

          {setupStep === 3 && (
            <section className="intercity-form-section">
              <h4>4. Seat map</h4>
              <p className="intercity-form-intro">Leave blank for automatic seat numbering, or enter exactly {selectedSetupVehicle?.capacity || 0} seats.</p>
              <textarea
                className="intercity-seat-map"
                rows="6"
                value={seatLayoutDraft}
                onChange={e => setSeatLayoutDraft(e.target.value)}
                placeholder={'1A 1B | 1C 1D\n2A 2B | 2C 2D'}
              />
              <button type="button" className="btn btn-primary" onClick={saveSeatMapSetup} disabled={setupSaving}>
                {setupSaving ? 'Saving…' : 'Save seat map and continue'}
              </button>
            </section>
          )}

          {setupStep === 4 && (
            <section className="intercity-form-section">
              <h4>5. Intercity tariff</h4>
              {savedTariffConfig ? (
                <div className="intercity-wizard-summary">
                  Saved intercity tariff loaded for {categoryForm.name} in {zones.find(zone => String(zone._id) === String(tariffForm.zoneId))?.name || 'the selected zone'}.
                  {savedTariffConfig.departureCity && savedTariffConfig.destinationCity
                    ? ` Route: ${savedTariffConfig.departureCity} → ${savedTariffConfig.destinationCity}.`
                    : ' Generic category tariff.'}
                </div>
              ) : (
                <div className="intercity-form-error">
                  No saved intercity tariff was found for this route/category and zone. Configure it on the Tariffs page.
                </div>
              )}
              <div className="intercity-form-grid">
                <label className="intercity-field intercity-field-full">
                  Service zone
                  <select disabled value={tariffForm.zoneId}>
                    <option value="">Select zone</option>
                    {zones.map(zone => <option key={zone._id} value={zone._id}>{zone.name || zone.label}</option>)}
                  </select>
                </label>
                {['baseFare', 'perKmRate', 'perMinuteRate', 'minimumFare'].map(field => (
                  <label className="intercity-field" key={field}>
                    {field === 'baseFare' ? 'Base fare' : field === 'perKmRate' ? 'Per km rate' : field === 'perMinuteRate' ? 'Per minute rate' : 'Minimum fare'}
                    <input type="number" min="0" step="0.01" value={tariffForm[field]} disabled />
                  </label>
                ))}
                <label className="intercity-field">
                  Maximum fare cap
                  <input type="number" value={tariffForm.maximumFare == null ? '' : tariffForm.maximumFare} disabled />
                  <small>{tariffForm.maximumFare == null ? 'No maximum fare cap.' : `Maximum fare: ${tariffForm.maximumFare} ETB.`}</small>
                </label>
              </div>
              <a className="btn btn-ghost" href="/admin/tariffs">Open Tariffs page</a>
            </section>
          )}

          {setupStep === 5 && (
            <section className="intercity-form-section">
              <h4>6. Schedule trip</h4>
              <div className="intercity-form-grid">
                <label className="intercity-field">
                  Departure date and time
                  <input required type="datetime-local" value={trip.departureTime} onChange={e => setTrip(current => ({ ...current, departureTime: e.target.value, departureDate: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Estimated arrival
                  <input type="datetime-local" value={trip.estimatedArrivalTime} onChange={e => setTrip(current => ({ ...current, estimatedArrivalTime: e.target.value }))} />
                </label>
                <label className="intercity-field">
                  Seat hold duration
                  <input type="number" min="1" max="120" value={trip.holdDurationMinutes} onChange={e => setTrip(current => ({ ...current, holdDurationMinutes: Number(e.target.value) }))} />
                </label>
                <label className="intercity-field intercity-field-full">
                  Baggage policy
                  <textarea rows="3" value={trip.baggagePolicy} onChange={e => setTrip(current => ({ ...current, baggagePolicy: e.target.value }))} />
                </label>
              </div>
              {fareQuote?.farePricing?.fareBreakdown && (() => {
                const breakdown = fareQuote.farePricing.fareBreakdown;
                const rawSubtotal = Number(breakdown.baseFare || 0)
                  + Number(breakdown.distanceFare || 0)
                  + Number(breakdown.timeFare || 0);
                const maxFare = breakdown.maximumFare == null ? null : Number(breakdown.maximumFare);
                const isCapped = maxFare !== null && Number.isFinite(maxFare) && rawSubtotal > maxFare;
                return (
                <div className="intercity-wizard-summary">
                  <strong>Calculated fare: {fareQuote.farePerSeat} ETB / seat</strong>
                  <span>
                    Route: {fareQuote.farePricing.distanceKm} km · {fareQuote.farePricing.durationMinutes} min
                  </span>
                  <span>
                    Base {breakdown.baseFare} ETB + distance {breakdown.distanceFare} ETB + time {breakdown.timeFare} ETB = {rawSubtotal.toFixed(2)} ETB
                  </span>
                  <span>
                    {isCapped
                      ? `Maximum fare cap applied: ${maxFare} ETB (raw estimate ${rawSubtotal.toFixed(2)} ETB was capped)`
                      : `Maximum fare cap: ${maxFare == null ? 'No cap' : `${maxFare} ETB`}`}
                  </span>
                  <small>
                    {fareQuote.pricingConfigured
                      ? 'Using the saved category/zone tariff.'
                      : 'No matching saved tariff found; using default intercity rates.'}
                  </small>
                </div>
                );
              })()}
            </section>
          )}

          {setupStep === 6 && (
            <section className="intercity-form-section">
              <h4>7. Review & schedule</h4>
              <div className="intercity-wizard-review">
                <span>Destination: <strong>{trip.destinationCity}</strong></span>
                <span>Vehicle: <strong>{selectedSetupVehicle ? `${selectedSetupVehicle.plateNumber} · ${selectedSetupVehicle.make} ${selectedSetupVehicle.model}` : 'Not selected'}</strong></span>
                <span>Category: <strong>{categoryForm.name || selectedSetupVehicle?.vehicleType}</strong></span>
                <span>Driver: <strong>{trip.driver || 'Not selected'}</strong></span>
                <span>Departure: <strong>{trip.departureTime ? new Date(trip.departureTime).toLocaleString() : 'Not set'}</strong></span>
                <span>Ticket fare: <strong>{fareQuote?.farePerSeat || trip.farePerSeat || '—'} ETB / seat</strong></span>
              </div>
              {!setupReady && <div className="intercity-form-error">Complete every required setup step before scheduling.</div>}
            </section>
          )}

          <div className="intercity-form-actions intercity-wizard-actions">
            <button type="button" className="btn btn-ghost" onClick={closeTripForm} disabled={savingForm || setupSaving}>Cancel</button>
            {setupStep > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => setSetupStep(step => Math.max(0, step - 1))}>
                <FaChevronLeft /> Back
              </button>
            )}
            {setupStep < 6 ? (
              <button type="button" className="btn btn-primary" onClick={continueSetupStep} disabled={setupSaving}>
                Continue <FaChevronRight />
              </button>
            ) : (
              <button type="submit" className="btn btn-primary" disabled={savingForm || fareQuoteLoading || !setupReady}>
                {savingForm ? 'Saving…' : editingTrip ? 'Save Trip Changes' : 'Schedule Trip'}
              </button>
            )}
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(reassignTrip)}
        onClose={() => !savingReassign && setReassignTrip(null)}
        title="Reassign Intercity Driver"
      >
        {reassignTrip && (
          <form className="intercity-form" onSubmit={submitReassignDriver}>
            <p className="intercity-form-intro">
              {reassignTrip.departureCity} → {reassignTrip.destinationCity} ({new Date(reassignTrip.departureTime).toLocaleString()})
            </p>
            <label className="intercity-field intercity-field-full" htmlFor="intercity-reassign-driver">
              Replacement driver
              <select
                id="intercity-reassign-driver"
                required
                value={reassignDriverId}
                onChange={e => setReassignDriverId(e.target.value)}
              >
                <option value="">Select an approved driver</option>
                {drivers.map(item => (
                  <option key={item._id} value={item._id}>
                    {item.user?.firstName} {item.user?.lastName} ({item.user?.phoneNumber || item.licenseNumber})
                  </option>
                ))}
              </select>
            </label>
            <label className="intercity-field intercity-field-full" htmlFor="intercity-reassign-reason">
              Reason
              <input
                id="intercity-reassign-reason"
                type="text"
                value={reassignReason}
                onChange={e => setReassignReason(e.target.value)}
              />
            </label>
            <label className="intercity-checkbox-field intercity-field-full">
              <input
                type="checkbox"
                checked={reassignMarkNoShow}
                onChange={e => setReassignMarkNoShow(e.target.checked)}
              />
              Mark previous driver as no-show
            </label>
            <div className="intercity-form-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setReassignTrip(null)} disabled={savingReassign}>Cancel</button>
              <button className="btn btn-primary" type="submit" disabled={savingReassign || !reassignDriverId}>
                {savingReassign ? 'Reassigning…' : 'Confirm Reassignment'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default AdminIntercity;
