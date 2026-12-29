import React, { useState, useEffect } from 'react';
import { FaSave, FaUndo, FaBolt, FaEdit, FaTrash } from 'react-icons/fa';
import { useToast } from '../../components/common/Toast';
import { useLanguage } from '../../context/LanguageContext';
import { adminAPI, vehiclesAPI } from '../../services/api';
import './Admin.css';

const DEFAULT_VEHICLES = [
  { name: 'bajaj', label: '🛺 Bajaj TukTuk', vehicleType: 'bajaj', capacity: 3, serviceType: 'intra_city' },
  { name: 'car', label: '🚗 Economy Sedan', vehicleType: 'car', capacity: 4, serviceType: 'both' },
  { name: 'minivan', label: '🚐 Minivan', vehicleType: 'minivan', capacity: 7, serviceType: 'both' },
  { name: 'minibus', label: '🚌 Minibus/Coaster', vehicleType: 'minibus', capacity: 16, serviceType: 'intercity' },
  { name: 'bus', label: '🚌 Bus', vehicleType: 'bus', capacity: 30, serviceType: 'intercity' },
];

const DEFAULT_RATES = {
  intra_city: { baseFare: 50, priceKm: 15, perMinuteRate: 2, minimumFare: 30, maximumFare: null },
  intercity: { baseFare: 150, priceKm: 20, perMinuteRate: 3, minimumFare: 100, maximumFare: null },
};

const makeVehicleOptions = (categories) => {
  const categoriesByName = new Map(categories.map((category) => [category.name, category]));
  const defaults = DEFAULT_VEHICLES.flatMap((vehicle) => {
    const category = categoriesByName.get(vehicle.name);
    if (category?.isActive === false) return [];
    return [{
      ...vehicle,
      label: category?.displayName || vehicle.label,
      capacity: category?.capacity?.passengers || vehicle.capacity,
      serviceType: category?.serviceType || vehicle.serviceType,
    }];
  });
  const custom = categories
    .filter((category) => category.isActive !== false && !DEFAULT_VEHICLES.some((item) => item.name === category.name))
    .map((category) => ({
      name: category.name,
      label: category.displayName || category.name,
      vehicleType: category.name,
      capacity: category.capacity?.passengers || 4,
      serviceType: category.serviceType || 'both',
    }));
  return [...defaults, ...custom];
};

const makeDefaultTariffs = (rideType, vehicles) => Object.fromEntries(
  vehicles.map((vehicle) => [
    vehicle.vehicleType,
    { ...vehicle, ...DEFAULT_RATES[rideType] }
  ])
);

const createRouteTariffDraft = () => ({
  departureCity: 'Dire Dawa',
  destinationCity: '',
  vehicleType: '',
  baseFare: 150,
  perKmRate: 20,
  perMinuteRate: 3,
  minimumFare: 100,
  maximumFare: null
});

const AdminTariffs = () => {
  const toast = useToast();
  const { t, translateCity, translateVehicleType } = useLanguage();
  const [vehicles, setVehicles] = useState(DEFAULT_VEHICLES);
  const [tariffs, setTariffs] = useState(() => makeDefaultTariffs('intra_city', DEFAULT_VEHICLES));
  const [configIds, setConfigIds] = useState({});
  const [configs, setConfigs] = useState([]);
  const [zones, setZones] = useState([]);
  const [places, setPlaces] = useState([]);
  const [zoneId, setZoneId] = useState('');
  const [rideType, setRideType] = useState('intra_city');
  const [surgeActive, setSurgeActive] = useState(false);
  const [surgeMultiplier, setSurgeMultiplier] = useState(1.5);
  const [saving, setSaving] = useState(false);
  const [routeDraft, setRouteDraft] = useState(createRouteTariffDraft);
  const [routeConfigId, setRouteConfigId] = useState(null);
  const [sampleDistanceKm, setSampleDistanceKm] = useState(150);
  const [sampleDurationMin, setSampleDurationMin] = useState(150);
  const [routeEstimateSource, setRouteEstimateSource] = useState('default');

  useEffect(() => {
    let mounted = true;
    Promise.all([
      adminAPI.getPricingConfigs({ limit: 500 }),
      adminAPI.getServiceZones(),
      vehiclesAPI.getCategories(),
      adminAPI.getPlaces({ type: 'intercity' }),
    ]).then(([pricingRes, zoneRes, vehicleRes, placeRes]) => {
      if (!mounted) return;
      const zones = zoneRes.data?.zones || [];
      setZones(zones);
      setZoneId(zones[0]?._id || '');
      setConfigs(pricingRes.data?.configs || []);
      setVehicles(makeVehicleOptions(vehicleRes.data?.categories || []));
      setPlaces((placeRes.data?.places || []).filter(place => place.category !== 'terminal'));
    }).catch((err) => {
      if (mounted) {
        toast.error(err.response?.data?.error || 'Failed to load pricing configuration');
      }
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const rideVehicles = vehicles.filter((vehicle) => (
      vehicle.serviceType === 'both' || vehicle.serviceType === rideType
    ));
    if (!zoneId) {
      setTariffs(makeDefaultTariffs(rideType, rideVehicles));
      setConfigIds({});
      return;
    }

    const now = Date.now();
    const zoneConfigs = configs.filter((config) => (
      String(config.zoneId?._id || config.zoneId) === String(zoneId)
      && !config.departureCity
      && !config.destinationCity
      && config.isActive !== false
      && (!config.effectiveFrom || new Date(config.effectiveFrom).getTime() <= now)
      && (!config.effectiveUntil || new Date(config.effectiveUntil).getTime() > now)
    ));
    const next = makeDefaultTariffs(rideType, rideVehicles);
    const ids = {};
    let surgeConfig = null;

    rideVehicles.forEach(({ vehicleType }) => {
      const byVehicle = zoneConfigs.filter((config) => (
        config.vehicleType === vehicleType
        || config.vehicleType === 'all'
      ));
      const config = byVehicle.find((item) => item.vehicleType === vehicleType && item.rideType === rideType)
        || byVehicle.find((item) => item.vehicleType === vehicleType && (!item.rideType || item.rideType === 'all'))
        || byVehicle.find((item) => item.vehicleType === 'all' && item.rideType === rideType)
        || byVehicle.find((item) => item.vehicleType === 'all');

      if (!config) return;
      if (config.vehicleType === vehicleType && config.rideType === rideType) {
        ids[vehicleType] = config._id;
      }
      next[vehicleType] = {
        ...next[vehicleType],
        baseFare: config.baseFare ?? next[vehicleType].baseFare,
        priceKm: config.perKmRate ?? next[vehicleType].priceKm,
        perMinuteRate: config.perMinuteRate == null
          || (Number(config.perMinuteRate) === 0 && (!config.rideType || config.rideType === 'all'))
          ? DEFAULT_RATES[rideType].perMinuteRate
          : config.perMinuteRate,
        minimumFare: config.minimumFare ?? next[vehicleType].minimumFare,
        maximumFare: config.maximumFare == null ? null : config.maximumFare,
      };
      if (!surgeConfig || (config.vehicleType === vehicleType && config.rideType === rideType)) {
        surgeConfig = config;
      }
    });

    setConfigIds(ids);
    setTariffs(next);
    setSurgeActive(Boolean(surgeConfig?.surgePricing?.enabled));
    setSurgeMultiplier(surgeConfig?.surgePricing?.multiplier || 1.5);
  }, [configs, rideType, vehicles, zoneId]);

  useEffect(() => {
    if (rideType !== 'intercity' || !routeDraft.destinationCity) return undefined;

    const normalizeCity = (name) => String(name || '')
      .trim()
      .toLowerCase()
      .replace(/,.*$/, '')
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ');

    const resolveCityCoords = (cityName) => {
      const target = normalizeCity(cityName);
      if (!target) return null;
      if (target === 'dire dawa' || target === 'dire') return { lat: 9.6009, lon: 41.8508 };
      const match = places.find((place) => {
        const label = normalizeCity(place.label);
        const name = normalizeCity(place.name);
        return label === target || name === target || label.includes(target) || target.includes(label);
      });
      const lat = Number(match?.coordinates?.lat);
      const lon = Number(match?.coordinates?.lon);
      return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    };

    const from = resolveCityCoords(routeDraft.departureCity);
    const to = resolveCityCoords(routeDraft.destinationCity);
    if (!from || !to) return undefined;

    let active = true;
    const controller = new AbortController();

    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(to.lat - from.lat);
    const dLon = toRad(to.lon - from.lon);
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLon / 2) ** 2;
    const straightKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const fallbackKm = Math.max(1, Math.round(straightKm * 1.28));
    const fallbackMin = Math.max(10, Math.round((fallbackKm / 65) * 60));

    const fetchRoadDistance = async () => {
      try {
        const timeout = setTimeout(() => controller.abort(), 3500);
        const url = `https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);
        if (!res.ok) throw new Error('OSRM error');
        const data = await res.json();
        const route = data?.routes?.[0];
        if (active && route?.distance > 0) {
          setSampleDistanceKm(Math.max(1, Math.round(route.distance / 1000)));
          setSampleDurationMin(Math.max(10, Math.round((route.duration || 0) / 60)));
          setRouteEstimateSource('road');
          return;
        }
      } catch (_) {
        // Fall back to road-adjusted Haversine estimate when offline or rate-limited
      }
      if (active) {
        setSampleDistanceKm(fallbackKm);
        setSampleDurationMin(fallbackMin);
        setRouteEstimateSource('estimated');
      }
    };

    fetchRoadDistance();
    return () => {
      active = false;
      controller.abort();
    };
  }, [rideType, routeDraft.departureCity, routeDraft.destinationCity, places]);

  const splitMaxIntoRates = (maxValue, distKm, durMin) => {
    const maxNum = Number(maxValue);
    if (!Number.isFinite(maxNum) || maxNum <= 0) return null;
    const dist = Math.max(Number(distKm) || 0, 0);
    const mins = Math.max(Number(durMin) || 0, 0);
    const perKmRate = dist > 0 ? Math.round(((maxNum * 0.55) / dist) * 100) / 100 : 0;
    const perMinuteRate = mins > 0 ? Math.round(((maxNum * 0.25) / mins) * 100) / 100 : 0;
    const baseFare = Math.max(
      0,
      Math.round((maxNum - dist * perKmRate - mins * perMinuteRate) * 100) / 100
    );
    const minimumFare = Math.round(Math.min(maxNum, Math.max(baseFare, maxNum * 0.25)) * 100) / 100;
    return { baseFare, perKmRate, perMinuteRate, minimumFare, maximumFare: maxNum };
  };

  const handleChange = (vehicle, field, value) => {
    if (field === 'maximumFare' && value === '') {
      setTariffs(prev => ({
        ...prev,
        [vehicle]: { ...prev[vehicle], [field]: null }
      }));
      return;
    }
    const numericValue = Number(value);
    if (field === 'maximumFare' && Number.isFinite(numericValue) && numericValue > 0) {
      const dist = rideType === 'intercity' ? sampleDistanceKm : 5;
      const mins = rideType === 'intercity' ? sampleDurationMin : 10;
      const split = splitMaxIntoRates(numericValue, dist, mins);
      if (split) {
        setTariffs(prev => ({
          ...prev,
          [vehicle]: {
            ...prev[vehicle],
            baseFare: split.baseFare,
            priceKm: split.perKmRate,
            perMinuteRate: split.perMinuteRate,
            minimumFare: split.minimumFare,
            maximumFare: split.maximumFare
          }
        }));
        return;
      }
    }
    setTariffs(prev => ({
      ...prev,
      [vehicle]: { ...prev[vehicle], [field]: numericValue }
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const entries = Object.entries(tariffs);
      const savedConfigIds = {};
      const payloadsByKey = {};
      if (!zoneId) {
        throw new Error('Create a service zone before adding pricing configurations');
      }

      for (const [key, tr] of entries) {
        const payload = {
          vehicleType: tr.vehicleType || key,
          rideType,
          baseFare: tr.baseFare,
          perKmRate: tr.priceKm,
          perMinuteRate: tr.perMinuteRate,
          minimumFare: tr.minimumFare,
          maximumFare: tr.maximumFare === '' || tr.maximumFare == null
            ? null
            : Number(tr.maximumFare),
          surgePricing: { enabled: surgeActive, multiplier: surgeMultiplier },
        };
        payloadsByKey[key] = payload;
        let response;
        if (configIds[key]) {
          response = await adminAPI.updatePricingConfig(configIds[key], payload);
        } else {
          response = await adminAPI.createPricingConfig({ ...payload, zoneId });
        }

        const savedConfig = response.data?.config;
        if (!savedConfig?._id) {
          throw new Error(`Tariff save response did not include a configuration for ${key}`);
        }
        savedConfigIds[key] = savedConfig._id;
      }

      const refreshedResponse = await adminAPI.getPricingConfigs({ zoneId, limit: 1000 });
      const refreshedConfigs = refreshedResponse.data?.configs;
      if (!Array.isArray(refreshedConfigs)) {
        throw new Error('Could not verify the saved tariffs. Refresh the page and try again.');
      }

      const verifiedConfigs = [];
      for (const [key] of entries) {
        const savedId = savedConfigIds[key];
        const config = refreshedConfigs.find((item) => String(item._id) === String(savedId));
        const expected = payloadsByKey[key];
        const valuesMatch = config
          && ['baseFare', 'perKmRate', 'perMinuteRate', 'minimumFare', 'maximumFare'].every(
            (field) => Number(config[field]) === Number(expected[field])
          )
          && Boolean(config.surgePricing?.enabled) === expected.surgePricing.enabled
          && Number(config.surgePricing?.multiplier) === Number(expected.surgePricing.multiplier);
        if (!valuesMatch) {
          throw new Error(`Saved tariff could not be verified for ${key}. Check the backend response and try again.`);
        }
        verifiedConfigs.push(config);
      }

      setConfigIds((prev) => ({ ...prev, ...savedConfigIds }));
      setConfigs((prev) => {
        const configsById = new Map(prev.map((config) => [String(config._id), config]));
        verifiedConfigs.forEach((config) => configsById.set(String(config._id), config));
        return Array.from(configsById.values());
      });
      toast.success('Tariff configuration saved and applied to new fare quotes.');
    } catch (err) {
      toast.error(
        err.response?.data?.error
        || err.response?.data?.message
        || err.message
        || 'Failed to save tariff configuration'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setTariffs(makeDefaultTariffs(
      rideType,
      vehicles.filter((vehicle) => vehicle.serviceType === 'both' || vehicle.serviceType === rideType)
    ));
    setSurgeActive(false);
    setSurgeMultiplier(1.5);
    toast.info('Form reset. Save to apply these defaults.');
  };

  const routeConfigs = configs.filter(config => (
    config.rideType === 'intercity'
    && config.departureCity
    && config.destinationCity
    && String(config.zoneId?._id || config.zoneId) === String(zoneId)
  ));

  const handleEditRouteTariff = (config) => {
    if (config.usedByTripsOrBookings) {
      toast.error('This route tariff is in use by scheduled trips or passenger bookings');
      return;
    }
    setRouteConfigId(config._id);
    setRouteDraft({
      departureCity: config.departureCity || 'Dire Dawa',
      destinationCity: config.destinationCity || '',
      vehicleType: config.vehicleType || '',
      baseFare: config.baseFare ?? 150,
      perKmRate: config.perKmRate ?? 20,
      perMinuteRate: config.perMinuteRate ?? 3,
      minimumFare: config.minimumFare ?? 100,
      maximumFare: config.maximumFare ?? null
    });
  };

  const handleDeleteRouteTariff = async (config) => {
    if (config.usedByTripsOrBookings) {
      toast.error('This route tariff is in use and cannot be deleted');
      return;
    }
    if (!window.confirm(`Delete the route tariff for ${config.departureCity} → ${config.destinationCity}?`)) return;
    try {
      await adminAPI.deletePricingConfig(config._id);
      setConfigs(current => current.filter(item => item._id !== config._id));
      if (routeConfigId === config._id) {
        setRouteConfigId(null);
        setRouteDraft(createRouteTariffDraft());
      }
      toast.success('Route tariff deleted');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete route tariff');
    }
  };

  const handleSaveRouteTariff = async () => {
    if (!zoneId || !routeDraft.destinationCity || !routeDraft.vehicleType) {
      toast.error('Select a zone, destination, and vehicle category');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        zoneId,
        vehicleType: routeDraft.vehicleType,
        rideType: 'intercity',
        departureCity: routeDraft.departureCity,
        destinationCity: routeDraft.destinationCity,
        baseFare: Number(routeDraft.baseFare),
        perKmRate: Number(routeDraft.perKmRate),
        perMinuteRate: Number(routeDraft.perMinuteRate),
        minimumFare: Number(routeDraft.minimumFare),
        maximumFare: routeDraft.maximumFare === '' || routeDraft.maximumFare == null
          ? null
          : Number(routeDraft.maximumFare),
        surgePricing: { enabled: surgeActive, multiplier: surgeMultiplier }
      };
      const response = routeConfigId
        ? await adminAPI.updatePricingConfig(routeConfigId, payload)
        : await adminAPI.createPricingConfig(payload);
      const savedConfig = response.data?.config;
      if (!savedConfig?._id) throw new Error('Route tariff save did not return a configuration');
      setConfigs(current => routeConfigId
        ? current.map(item => item._id === savedConfig._id ? savedConfig : item)
        : [savedConfig, ...current]);
      setRouteConfigId(savedConfig._id);
      toast.success('Route tariff saved');
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Failed to save route tariff');
    } finally {
      setSaving(false);
    }
  };

  const previewFare = (v, distKm = 5, durationMinutes = 10) => {
    const tr = tariffs[v];
    const surge = surgeActive ? surgeMultiplier : 1.0;
    const baseFare = Number(tr.baseFare) || 0;
    const distanceFare = distKm * (Number(tr.priceKm) || 0);
    const timeFare = durationMinutes * (Number(tr.perMinuteRate) || 0);
    const subtotal = baseFare + distanceFare + timeFare;
    return {
      baseFare,
      distanceFare,
      timeFare,
      subtotal,
      total:       tr.maximumFare == null || tr.maximumFare === ''
        ? Math.max(subtotal * surge, Number(tr.minimumFare) || 0)
        : Math.min(
            Math.max(subtotal * surge, Number(tr.minimumFare) || 0),
            Number(tr.maximumFare)
          ),
    };
  };

  const renderMaxBreakdown = (baseFareVal, perKmVal, perMinVal, maxFareVal, distKm, durMin) => {
    const base = Number(baseFareVal) || 0;
    const perKm = Number(perKmVal) || 0;
    const perMin = Number(perMinVal) || 0;
    const dist = Math.max(0, Number(distKm) || 0);
    const mins = Math.max(0, Number(durMin) || 0);
    const distPart = dist * perKm;
    const minPart = mins * perMin;
    const formulaTotal = base + distPart + minPart;
    const hasMax = maxFareVal !== '' && maxFareVal != null && Number.isFinite(Number(maxFareVal));
    const maxNum = hasMax ? Number(maxFareVal) : null;
    const remainingAfterBase = hasMax ? Math.max(0, maxNum - base) : null;
    const maxDistShare = hasMax && (distPart + minPart) > 0
      ? remainingAfterBase * (distPart / (distPart + minPart))
      : remainingAfterBase;
    const maxMinShare = hasMax && (distPart + minPart) > 0
      ? remainingAfterBase * (minPart / (distPart + minPart))
      : 0;
    const maxCoveredKm = hasMax && perKm > 0 ? (maxDistShare / perKm) : null;
    const maxCoveredMin = hasMax && perMin > 0 ? (maxMinShare / perMin) : null;
    const isCapped = hasMax && formulaTotal > maxNum;

    return (
      <div style={{
        marginTop: 10,
        padding: '10px 12px',
        borderRadius: 10,
        background: isCapped ? 'rgba(245, 158, 11, 0.12)' : 'rgba(37, 99, 235, 0.06)',
        border: `1px solid ${isCapped ? 'rgba(245, 158, 11, 0.45)' : 'rgba(37, 99, 235, 0.2)'}`,
        fontSize: 12,
        lineHeight: 1.5
      }}>
        <div style={{ fontWeight: 700, color: 'var(--text)' }}>
          Formula: Base ({base}) + ({dist} km × {perKm}) + ({mins} min × {perMin}) = <strong>{formulaTotal.toFixed(2)} ETB</strong>
        </div>
        {hasMax && (
          <div style={{ marginTop: 4, color: isCapped ? '#b45309' : 'var(--text-secondary)' }}>
            <strong>Max ({maxNum} ETB) breakdown:</strong> Base {Math.min(base, maxNum).toFixed(0)} + Distance {maxDistShare.toFixed(0)} ({maxCoveredKm !== null ? `${maxCoveredKm.toFixed(1)} km` : '—'}) + Time {maxMinShare.toFixed(0)} ({maxCoveredMin !== null ? `${maxCoveredMin.toFixed(0)} min` : '—'}) = <strong>{maxNum} ETB</strong>
            {isCapped && (
              <div style={{ fontWeight: 700, marginTop: 2 }}>
                ⚠️ Max {maxNum} ETB is lower than the {formulaTotal.toFixed(0)} ETB route calculation, so fares will be capped at {maxNum} ETB.
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="admin-page">
      <div className="admin-logo-bar">
        <img src="/logo.svg?v=2" alt="DIRS" className="admin-logo" />
      </div>
      <div className="admin-header admin-animate-in tariffs-header">
        <h1>{t('admin.tariffTitle') || '💰 Tariff & Dynamic Pricing Manager'}</h1>
        <div className="tariffs-header-controls">
          <label className="tariffs-control-field">
            Service zone
            <select
              value={zoneId}
              onChange={(event) => {
                setZoneId(event.target.value);
                setRouteConfigId(null);
                setRouteDraft(createRouteTariffDraft());
              }}
            >
              <option value="">Select a zone</option>
              {zones.map((zone) => <option key={zone._id} value={zone._id}>{zone.name}</option>)}
            </select>
          </label>
          <label className="tariffs-control-field">
            Ride type
            <select
              value={rideType}
              onChange={(event) => setRideType(event.target.value)}
            >
              <option value="intra_city">Intra-city</option>
              <option value="intercity">Intercity</option>
            </select>
          </label>
          <a href="/admin/configuration" className="btn btn-ghost tariffs-action-btn">
            Manage service zones
          </a>
          <button
            type="button"
            className="btn btn-ghost tariffs-action-btn"
            onClick={handleReset}
          >
            <FaUndo /> {t('admin.resetDefaults') || 'Reset Defaults'}
          </button>
          <button
            type="button"
            className="btn btn-primary tariffs-action-btn"
            onClick={handleSave}
            disabled={saving}
          >
            <FaSave /> {saving ? (t('admin.saving') || 'Saving...') : (t('admin.saveAllTariffs') || 'Save All Tariffs')}
          </button>
        </div>
      </div>

      {!zones.length && (
        <div role="alert" style={{ color: '#b91c1c', marginBottom: 16 }}>
          Create an active service zone before configuring fares. Open System Configuration and choose Service Areas.
        </div>
      )}

      <p role="note" style={{ color: 'var(--text-muted)', fontSize: 13, margin: '0 0 16px' }}>
        This page prices vehicle categories, not individual fleet vehicles or plates. Categories marked “Both” appear
        for both ride types. Newly registered fleet vehicles inherit the tariff for their category. Manage category
        availability under System Configuration → Vehicles → Vehicle Categories; active categories then appear here
        and in the booking flow. A fare quote uses these tariffs only when its
        pickup is inside the selected active service zone; outside a zone, default fares are used. Use this page for
        both intra-city and intercity tariff configuration. The Intercity Setup Wizard uses the saved intercity tariff
        and re-calculates the ticket fare after a tariff is saved.
      </p>

      {rideType === 'intercity' && (
      <section style={{
        marginBottom: 20,
        padding: 20,
        border: '1px solid var(--border-light)',
        borderRadius: 14,
        background: 'var(--card)'
      }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 17 }}>{t('admin.routeSpecificTitle')}</h2>
        <p style={{ margin: '0 0 16px', color: 'var(--text-muted)', fontSize: 12 }}>
          Configure a fare for a specific destination and vehicle category. Route tariffs override generic category tariffs.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Departure
            <input value={routeDraft.departureCity} onChange={(event) => setRouteDraft(current => ({ ...current, departureCity: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: 5, padding: 9, borderRadius: 8, border: '1px solid var(--border-light)' }} />
          </label>
          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Destination
            <select value={routeDraft.destinationCity} onChange={(event) => setRouteDraft(current => ({ ...current, destinationCity: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: 5, padding: 9, borderRadius: 8, border: '1px solid var(--border-light)' }}>
              <option value="">Select destination</option>
              {places.map(place => <option key={place._id} value={place.label || place.name}>{place.label || place.name}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Vehicle category
            <select value={routeDraft.vehicleType} onChange={(event) => setRouteDraft(current => ({ ...current, vehicleType: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: 5, padding: 9, borderRadius: 8, border: '1px solid var(--border-light)' }}>
              <option value="">Select category</option>
              {vehicles
                .filter(vehicle => vehicle.serviceType === 'both' || vehicle.serviceType === 'intercity')
                .map(vehicle => <option key={vehicle.vehicleType} value={vehicle.vehicleType}>{vehicle.label || vehicle.vehicleType}</option>)}
            </select>
          </label>
          {[
            ['baseFare', 'Base fare'],
            ['perKmRate', 'Per km rate'],
            ['perMinuteRate', 'Per minute rate'],
            ['minimumFare', 'Minimum fare'],
            ['maximumFare', 'Maximum fare']
          ].map(([field, label]) => (
            <label key={field} style={{ fontSize: 12, fontWeight: 600 }}>
              {label}
              <input
                type="number"
                min="0"
                step="0.01"
                value={routeDraft[field] ?? ''}
                onChange={(event) => {
                  const nextVal = event.target.value;
                  if (field === 'maximumFare' && nextVal !== '') {
                    const split = splitMaxIntoRates(nextVal, sampleDistanceKm, sampleDurationMin);
                    if (split) {
                      setRouteDraft(current => ({
                        ...current,
                        baseFare: split.baseFare,
                        perKmRate: split.perKmRate,
                        perMinuteRate: split.perMinuteRate,
                        minimumFare: split.minimumFare,
                        maximumFare: nextVal
                      }));
                      return;
                    }
                  }
                  setRouteDraft(current => ({
                    ...current,
                    [field]: nextVal
                  }));
                }}
                style={{ display: 'block', width: '100%', marginTop: 5, padding: 9, borderRadius: 8, border: '1px solid var(--border-light)' }}
              />
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>
            Preview Distance (km)
            <input
              type="number"
              min="1"
              value={sampleDistanceKm}
              onChange={e => setSampleDistanceKm(Number(e.target.value) || 0)}
              style={{ width: 80, marginLeft: 6, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border-light)' }}
            />
          </label>
          <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>
            Preview Time (min)
            <input
              type="number"
              min="1"
              value={sampleDurationMin}
              onChange={e => {
                setSampleDurationMin(Number(e.target.value) || 0);
                setRouteEstimateSource('manual');
              }}
              style={{ width: 80, marginLeft: 6, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border-light)' }}
            />
          </label>
          {routeEstimateSource === 'road' && (
            <span style={{ fontSize: 11, fontWeight: 700, color: '#059669' }}>
              ✓ Real road distance &amp; time loaded for {routeDraft.departureCity} → {routeDraft.destinationCity}
            </span>
          )}
          {routeEstimateSource === 'estimated' && (
            <span style={{ fontSize: 11, fontWeight: 600, color: '#2563eb' }}>
              ≈ Estimated distance from city coordinates
            </span>
          )}
        </div>
        {renderMaxBreakdown(
          routeDraft.baseFare,
          routeDraft.perKmRate,
          routeDraft.perMinuteRate,
          routeDraft.maximumFare,
          sampleDistanceKm,
          sampleDurationMin
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={handleSaveRouteTariff} disabled={saving}>
            <FaSave /> {routeConfigId ? 'Update route tariff' : 'Save route tariff'}
          </button>
          {routeConfigId && (
            <button type="button" className="btn btn-ghost" onClick={() => {
              setRouteConfigId(null);
              setRouteDraft(createRouteTariffDraft());
            }}>
              Cancel edit
            </button>
          )}
        </div>

        {routeConfigs.length > 0 && (
          <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
            {routeConfigs.map(config => (
              <div key={config._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '10px 12px', border: '1px solid var(--border-light)', borderRadius: 10 }}>
                <div>
                  <strong>{translateCity(config.departureCity)} → {translateCity(config.destinationCity)}</strong>
                  <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                    {translateVehicleType(config.vehicleType)} · Base {config.baseFare} · KM {config.perKmRate} · Minute {config.perMinuteRate} · Max {config.maximumFare == null ? 'No cap' : config.maximumFare}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {config.usedByTripsOrBookings && (
                    <span style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: 999,
                      background: '#fef3c7',
                      color: '#92400e'
                    }}>
                      {t('admin.lockedInUse')}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={config.usedByTripsOrBookings}
                    style={config.usedByTripsOrBookings ? { opacity: 0.45, cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                    title={config.usedByTripsOrBookings ? 'Used by scheduled trips or passenger bookings' : 'Edit route tariff'}
                    onClick={() => handleEditRouteTariff(config)}
                  ><FaEdit /> {t('admin.editLabel')}</button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={config.usedByTripsOrBookings}
                    style={config.usedByTripsOrBookings ? { opacity: 0.45, cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                    title={config.usedByTripsOrBookings ? 'Used by scheduled trips or passenger bookings' : 'Delete route tariff'}
                    onClick={() => handleDeleteRouteTariff(config)}
                  ><FaTrash /> {t('admin.deleteLabel')}</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}

      <p style={{ margin: '0 0 12px', color: 'var(--text-muted)', fontSize: 12 }}>
        <strong>Category fallback tariffs:</strong> the cards below are generic intra-city or intercity tariffs. A matching route-specific tariff above takes priority; otherwise these values are used.
      </p>

      {/* Surge Multiplier Toggle */}
      <div className="admin-animate-in-delay-1" style={{
        background: surgeActive ? 'linear-gradient(135deg, #fef3c7, #fffbeb)' : 'var(--card)',
        border: `2px solid ${surgeActive ? '#f59e0b' : 'var(--border-light)'}`,
        borderRadius: 14,
        padding: 20,
        marginBottom: 24,
        boxShadow: '0 1px 3px rgba(0,0,0,0.07)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <FaBolt style={{ color: surgeActive ? '#f59e0b' : '#94a3b8', fontSize: 18 }} />
              <strong style={{ fontSize: 16, color: 'var(--text)' }}>{t('admin.surgePricingMode') || 'Surge Pricing Mode'}</strong>
              <span style={{
                fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 20,
                background: surgeActive ? '#fef3c7' : '#f1f5f9',
                color: surgeActive ? '#92400e' : '#94a3b8',
                border: `1px solid ${surgeActive ? '#fde68a' : 'var(--border-light)'}`
              }}>
                {surgeActive ? (t('admin.active') || 'ACTIVE') : (t('admin.inactive') || 'INACTIVE')}
              </span>
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: 0 }}>
              Admin-controlled multiplier applied to new quotes for this zone and ride type.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>{t('admin.surgeMultiplier') || 'Surge Multiplier'}</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="range" min="1.1" max="3.0" step="0.1"
                  value={surgeMultiplier}
                  onChange={e => setSurgeMultiplier(Number(e.target.value))}
                  style={{ width: 120 }}
                />
                <span style={{ fontSize: 18, fontWeight: 800, color: '#f59e0b', minWidth: 40 }}>{surgeMultiplier}×</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSurgeActive(!surgeActive)}
              style={{
                padding: '10px 20px',
                background: surgeActive ? '#dc2626' : '#f59e0b',
                color: 'white',
                border: 'none',
                borderRadius: 8,
                fontWeight: 'bold',
                cursor: 'pointer',
                fontSize: 13
              }}
            >
              {surgeActive ? `🔴 ${t('admin.deactivateSurge') || 'Deactivate Surge'}` : `⚡ ${t('admin.activateSurge') || 'Activate Surge'}`}
            </button>
          </div>
        </div>
      </div>

      {/* Per-Vehicle Tariff Cards */}
      <div className="admin-animate-in-delay-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        {Object.entries(tariffs).map(([key, vehicle]) => (
          <div key={key} style={{ background: 'var(--card)', borderRadius: 14, padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.08)', border: '1px solid var(--border-light)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{vehicle.label}</h3>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>5 km / 10 min preview</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: surgeActive ? '#f59e0b' : '#2563eb' }}>
                  ETB {previewFare(key, 5).total.toFixed(0)}
                  {surgeActive && <span style={{ fontSize: 11, marginLeft: 4, color: '#f59e0b' }}>⚡ surge</span>}
                </div>
              </div>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: -10, marginBottom: 14 }}>
              ETB {vehicle.baseFare} + (5 × {vehicle.priceKm}) + (10 × {vehicle.perMinuteRate}) = ETB {previewFare(key, 5).subtotal.toFixed(2)} before surge/minimum
            </div>

            {[
              { field: 'baseFare', label: t('admin.baseFare') || 'Base Fare (ETB)', min: 10, max: 500, step: 5 },
              { field: 'priceKm', label: t('admin.perKmRate') || 'Per KM Rate (ETB/km)', min: 2, max: 100, step: 1 },
              { field: 'perMinuteRate', label: 'Per Minute Rate (ETB/min)', min: 0, max: 50, step: 1 },
              { field: 'minimumFare', label: 'Minimum Fare (ETB)', min: 0, max: 1000, step: 5 },
              { field: 'maximumFare', label: 'Maximum Fare (ETB, blank for no cap)', min: 0, step: 5 },
            ].map(({ field, label, min, max, step }) => (
              <div key={field} style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>{label}</label>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>
                    ETB {vehicle[field]}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {field !== 'maximumFare' && (
                    <input
                      type="range"
                      min={min} max={max} step={step}
                      value={vehicle[field]}
                      onChange={e => handleChange(key, field, e.target.value)}
                      style={{ flex: 1 }}
                    />
                  )}
                  <input
                    type="number"
                    min={min} step={step}
                    value={vehicle[field] ?? ''}
                    onChange={e => handleChange(key, field, e.target.value)}
                    placeholder={field === 'maximumFare' ? 'No cap' : undefined}
                    style={{ width: field === 'maximumFare' ? 100 : 60, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border-light)', fontSize: 12 }}
                  />
                </div>
              </div>
            ))}
            {vehicle.maximumFare !== '' && vehicle.maximumFare != null && renderMaxBreakdown(
              vehicle.baseFare,
              vehicle.priceKm,
              vehicle.perMinuteRate,
              vehicle.maximumFare,
              rideType === 'intercity' ? sampleDistanceKm : 5,
              rideType === 'intercity' ? sampleDurationMin : 10
            )}
          </div>
        ))}
      </div>

      {/* Save reminder */}
      <div style={{ background: 'var(--primary-50, rgba(37,99,235,0.05))', border: '1px solid var(--primary-100, rgba(37,99,235,0.15))', borderRadius: 10, padding: 14, marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: '#1d4ed8' }}>💡 Fare = base + distance + duration. Changes apply to new quotes after saving.</span>
        <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
          {saving ? (t('admin.saving') || 'Saving...') : `💾 ${t('admin.saveNow') || 'Save Now'}`}
        </button>
      </div>
    </div>
  );
};

export default AdminTariffs;
