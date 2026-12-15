import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Circle, useMap, useMapEvents } from 'react-leaflet';
import { useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  FaCog, FaMap, FaCar, FaMoneyBillWave, FaSearch,
  FaEdit, FaSave, FaPlus, FaTrash, FaTimes,
  FaMobileAlt, FaServer, FaBell, FaShieldAlt, FaFlag, FaTachometerAlt,
  FaGlobe, FaHistory, FaKey, FaLink, FaUsers, FaCreditCard, FaLock,
  FaEnvelope, FaEye, FaCheckCircle, FaCalendarAlt, FaCopy
} from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { adminAPI, vehiclesAPI } from '../../services/api';
import { uploadToCloudinary } from '../../services/cloudinary';
import { useToast } from '../../components/common/Toast';
import { getAuditChangeDetails, getAuditPerformerLabel } from './auditLogUtils';
import './Admin.css';

const opts = (arr) => arr.map(s => ({ v: s, l: s.replace(/_/g, ' ') }));

const cap = (s) => String(s || '')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/_/g, ' ')
  .replace(/^./, c => c.toUpperCase());

const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const createCircularZoneBoundary = (longitude, latitude, radiusKm) => {
  const latitudeRadius = radiusKm / 111.32;
  const longitudeRadius = radiusKm / (111.32 * Math.cos(latitude * Math.PI / 180));
  const ring = Array.from({ length: 48 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 48;
    return [
      Number((longitude + longitudeRadius * Math.cos(angle)).toFixed(6)),
      Number((latitude + latitudeRadius * Math.sin(angle)).toFixed(6)),
    ];
  });
  ring.push(ring[0]);
  return { type: 'Polygon', coordinates: [ring] };
};

const zoneCenterIcon = L.divIcon({
  className: 'zone-center-marker',
  html: '<div style="width:22px;height:22px;border-radius:50%;background:#dc2626;border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.55)"></div>',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
});

const ZoneMapClickHandler = ({ onChange }) => {
  useMapEvents({
    click(event) {
      onChange(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
};

const ZoneMapRecenter = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center[0], center[1], map]);
  return null;
};

const ZoneCenterPicker = ({ latitude, longitude, radiusKm, onChange }) => {
  const parsedLat = Number(latitude);
  const parsedLon = Number(longitude);
  const lat = String(latitude ?? '').trim() && Number.isFinite(parsedLat) ? parsedLat : 9.6009;
  const lon = String(longitude ?? '').trim() && Number.isFinite(parsedLon) ? parsedLon : 41.8508;
  const center = [lat, lon];
  const radiusMeters = Number(radiusKm) > 0 ? Number(radiusKm) * 1000 : 0;

  return (
    <div>
      <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--text-muted)' }}>
        Click the map or drag the marker to choose the zone center. The circle previews its coverage radius.
      </p>
      <div style={{ height: 280, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border-light)' }}>
        <MapContainer center={center} zoom={13} scrollWheelZoom style={{ height: '100%', width: '100%' }}>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <ZoneMapRecenter center={center} />
          <ZoneMapClickHandler onChange={onChange} />
          <Circle
            center={center}
            radius={radiusMeters}
            pathOptions={{ color: '#2563eb', fillColor: '#3b82f6', fillOpacity: 0.15 }}
          />
          <Marker
            position={center}
            icon={zoneCenterIcon}
            draggable
            eventHandlers={{
              dragend: (event) => {
                const position = event.target.getLatLng();
                onChange(position.lat, position.lng);
              },
            }}
          />
        </MapContainer>
      </div>
      <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-muted)' }}>
        Center: {lat.toFixed(6)}, {lon.toFixed(6)}
      </div>
    </div>
  );
};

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
  photosText: ''
});

const SystemConfiguration = () => {
  const [searchParams] = useSearchParams();
  const { t } = useLanguage();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [tariffs, setTariffs] = useState([]);
  const [serviceAreas, setServiceAreas] = useState([]);
  const [vehicleCategories, setVehicleCategories] = useState([]);
  const [availableVehicleCategories, setAvailableVehicleCategories] = useState([]);
  const [fleetVehicles, setFleetVehicles] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [platformSettings, setPlatformSettings] = useState(null);
  const [notificationSettings, setNotificationSettings] = useState(null);
  const [securitySettings, setSecuritySettings] = useState(null);
  const [featureFlags, setFeatureFlags] = useState([]);
  const [performanceConfig, setPerformanceConfig] = useState(null);
  const [localizationConfig, setLocalizationConfig] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [apiKeys, setApiKeys] = useState([]);
  const [webhooks, setWebhooks] = useState([]);
  const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') === 'vehicles' ? 'vehicles' : 'tariff');
  const [vehicleView, setVehicleView] = useState(() => searchParams.get('view') === 'fleet' ? 'fleet' : 'categories');
  const [showFleetVehicleForm, setShowFleetVehicleForm] = useState(false);
  const [editingFleetVehicleId, setEditingFleetVehicleId] = useState(null);
  const [deletingFleetVehicleId, setDeletingFleetVehicleId] = useState(null);
  const [fleetVehicle, setFleetVehicle] = useState(createEmptyFleetVehicle);
  const [fleetVehicleError, setFleetVehicleError] = useState('');
  const [savingFleetVehicle, setSavingFleetVehicle] = useState(false);
  const [uploadingFleetPhoto, setUploadingFleetPhoto] = useState(null);
  const [search, setSearch] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [editData, setEditData] = useState({});
  const [formData, setFormData] = useState({});
  const [generatedApiKey, setGeneratedApiKey] = useState(null);

  const updatePlatformTax = (key, value) => {
    setPlatformSettings((current) => ({
      ...current,
      taxes: { ...current?.taxes, [key]: value }
    }));
  };

  const ZONE_TYPE = opts(['city', 'region', 'highway', 'intercity']);
  const VEHICLE_TYPE = Array.from(new Set([
    'car', 'minivan', 'minibus', 'bajaj', 'bus',
    ...availableVehicleCategories.map((category) => category.name),
    'all'
  ])).map((name) => ({
    v: name,
    l: availableVehicleCategories.find((category) => category.name === name)?.displayName || name.replace(/_/g, ' ')
  }));
  const RIDE_SERVICE_TYPE = opts(['intra_city', 'intercity', 'both']);
  const FLAG_CATEGORY = opts(['core', 'marketing', 'analytics', 'security', 'ui', 'experimental']);

  useEffect(() => { fetchConfigurationData(); }, []);

  const fetchConfigurationData = async () => {
    setLoading(true);
    try {
      const [pricingRes, zonesRes, vehiclesRes, availableVehiclesRes, platformRes, notificationRes,
            securityRes, flagsRes, performanceRes, localizationRes, auditRes,
            keysRes, webhooksRes, fleetRes, driversRes] = await Promise.all([
        adminAPI.getPricingConfigs({}).catch(() => null),
        adminAPI.getServiceZones({}).catch(() => null),
        adminAPI.getVehicleCategories({}).catch(() => null),
        vehiclesAPI.getCategories().catch(() => null),
        adminAPI.getPlatformSettings().catch(() => null),
        adminAPI.getNotificationSettings().catch(() => null),
        adminAPI.getSecuritySettings().catch(() => null),
        adminAPI.getFeatureFlags({}).catch(() => null),
        adminAPI.getPerformanceConfig().catch(() => null),
        adminAPI.getLocalizationConfig().catch(() => null),
        adminAPI.getAuditLogs({}).catch(() => null),
        adminAPI.getAPIKeys({}).catch(() => null),
        adminAPI.getWebhooks({}).catch(() => null),
        vehiclesAPI.adminList({}).catch(() => null),
        adminAPI.drivers({ status: 'active' }).catch(() => null)
      ]);
      setTariffs(pricingRes?.data?.configs || []);
      setServiceAreas(zonesRes?.data?.zones || []);
      const configuredCategories = vehiclesRes?.data?.categories || [];
      const availableCategories = availableVehiclesRes?.data?.categories || configuredCategories;
      const categoriesByName = new Map(availableCategories.map((category) => [category.name, category]));
      configuredCategories.forEach((category) => categoriesByName.set(category.name, category));
      setVehicleCategories(Array.from(categoriesByName.values()));
      setAvailableVehicleCategories(availableCategories);
      setFleetVehicles(fleetRes?.data?.vehicles || []);
      setDrivers(driversRes?.data?.drivers || []);
      setPlatformSettings(platformRes?.data?.settings || null);
      setNotificationSettings(notificationRes?.data?.settings || null);
      setSecuritySettings(securityRes?.data?.settings || null);
      setFeatureFlags(flagsRes?.data?.flags || []);
      setPerformanceConfig(performanceRes?.data?.config || null);
      setLocalizationConfig(localizationRes?.data?.config || null);
      setAuditLogs(auditRes?.data?.logs || []);
      setApiKeys(keysRes?.data?.keys || []);
      setWebhooks(webhooksRes?.data?.webhooks || []);
    } catch (err) {
      console.error('Failed to fetch configuration data:', err);
    }
    setLoading(false);
  };

  const categoriesForService = (serviceType) => availableVehicleCategories.filter((category) => (
    category.isActive !== false
    && (category.serviceType === 'both' || category.serviceType === serviceType)
  ));

  const openFleetVehicleForm = () => {
    const category = categoriesForService('intercity').find((item) => item.name === 'bus')
      || categoriesForService('intercity')[0];
    if (!category) {
      toast.error('Create an active vehicle category for this service type first.');
      return;
    }
    setFleetVehicle({
      ...createEmptyFleetVehicle(),
      vehicleType: category.name,
      capacity: Number(category.capacity?.passengers) || 4
    });
    setEditingFleetVehicleId(null);
    setFleetVehicleError('');
    setShowFleetVehicleForm(true);
  };

  const openFleetVehicleEdit = (vehicle) => {
    setFleetVehicle({
      vehicleType: vehicle.vehicleType,
      serviceType: vehicle.serviceType || 'both',
      make: vehicle.make || '',
      model: vehicle.model || '',
      year: Number(vehicle.year) || new Date().getFullYear(),
      color: vehicle.color || '',
      plateNumber: vehicle.plateNumber || '',
      capacity: Number(vehicle.capacity) || 1,
      driver: vehicle.driver?._id || vehicle.driver || '',
      photosText: (vehicle.photos?.length ? vehicle.photos : [vehicle.vehiclePhoto])
        .filter(Boolean)
        .join('\n')
    });
    setEditingFleetVehicleId(vehicle._id);
    setFleetVehicleError('');
    setShowFleetVehicleForm(true);
  };

  const saveFleetVehicle = async (event) => {
    event.preventDefault();
    setSavingFleetVehicle(true);
    setFleetVehicleError('');
    try {
      const { photosText, ...data } = fleetVehicle;
      data.photos = photosText.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
      data.vehiclePhoto = data.photos[0] || null;
      if (editingFleetVehicleId) {
        const response = await vehiclesAPI.adminUpdate(editingFleetVehicleId, data);
        setFleetVehicles((current) => current.map((vehicle) => (
          vehicle._id === editingFleetVehicleId ? response.data.vehicle : vehicle
        )));
        toast.success('Fleet vehicle updated');
      } else {
        const response = await vehiclesAPI.adminRegister(data);
        setFleetVehicles((current) => [response.data.vehicle, ...current]);
        toast.success('Fleet vehicle registered');
      }
      setShowFleetVehicleForm(false);
      setEditingFleetVehicleId(null);
      setFleetVehicle(createEmptyFleetVehicle());
    } catch (err) {
      setFleetVehicleError(err.response?.data?.error || err.message || 'Failed to save fleet vehicle');
    } finally {
      setSavingFleetVehicle(false);
    }
  };

  const uploadFleetVehiclePhoto = async (event, vehicleId = null) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Choose an image file');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image size must be under 5MB');
      return;
    }

    const uploadKey = vehicleId || 'new';
    try {
      setUploadingFleetPhoto(uploadKey);
      const photoUrl = await uploadToCloudinary(file, 'dirs-vehicles');
      if (vehicleId) {
        await vehiclesAPI.adminUpdate(vehicleId, {
          vehiclePhoto: photoUrl,
          photos: [
            photoUrl,
            ...(fleetVehicles.find((vehicle) => vehicle._id === vehicleId)?.photos || [])
              .filter((photo) => photo !== photoUrl)
          ]
        });
        setFleetVehicles((current) => current.map((vehicle) => (
          vehicle._id === vehicleId
            ? { ...vehicle, vehiclePhoto: photoUrl, photos: [photoUrl, ...(vehicle.photos || []).filter((photo) => photo !== photoUrl)] }
            : vehicle
        )));
        toast.success('Fleet vehicle photo updated');
      } else {
        setFleetVehicle((current) => {
          const existingPhotos = current.photosText.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
          return { ...current, photosText: [photoUrl, ...existingPhotos.filter((url) => url !== photoUrl)].join('\n') };
        });
        toast.success('Vehicle photo uploaded');
      }
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Photo upload failed');
    } finally {
      setUploadingFleetPhoto(null);
    }
  };

  const updateFleetVehicleStatus = async (vehicleId, status) => {
    try {
      await vehiclesAPI.adminUpdate(vehicleId, { status });
      setFleetVehicles((current) => current.map((vehicle) => (
        vehicle._id === vehicleId ? { ...vehicle, status, isActive: status === 'active' } : vehicle
      )));
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update vehicle status');
    }
  };

  const deleteFleetVehicle = async (vehicle) => {
    if (!window.confirm(`Permanently delete fleet vehicle ${vehicle.plateNumber}? Vehicles with trip history must be marked inactive instead.`)) {
      return;
    }

    setDeletingFleetVehicleId(vehicle._id);
    try {
      await vehiclesAPI.adminDelete(vehicle._id);
      setFleetVehicles((current) => current.filter((item) => item._id !== vehicle._id));
      toast.success('Fleet vehicle deleted');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete fleet vehicle');
    } finally {
      setDeletingFleetVehicleId(null);
    }
  };

  const TAB_META = useMemo(() => ({
    tariff: {
      key: 'tariff', label: 'Tariffs', icon: <FaMoneyBillWave />, color: '#3b82f6', getItems: () => tariffs,
      createFn: adminAPI.createPricingConfig, updateFn: adminAPI.updatePricingConfig, deleteFn: adminAPI.deletePricingConfig,
    },
    service: {
      key: 'service', label: 'Service Areas', icon: <FaMap />, color: '#10b981', getItems: () => serviceAreas,
      createFn: adminAPI.createServiceZone, updateFn: adminAPI.updateServiceZone, deleteFn: adminAPI.deleteServiceZone,
    },
    vehicles: {
      key: 'vehicles', label: 'Vehicles', icon: <FaCar />, color: '#f59e0b', getItems: () => vehicleCategories,
      createFn: adminAPI.createVehicleCategory, updateFn: adminAPI.updateVehicleCategory, deleteFn: adminAPI.deleteVehicleCategory,
    },
    platform: { key: 'platform', label: 'Platform', icon: <FaCreditCard />, color: '#7c3aed', getItems: () => [], isSettings: true },
    notifications: { key: 'notifications', label: 'Notifications', icon: <FaBell />, color: '#f59e0b', getItems: () => [], isSettings: true },
    security: { key: 'security', label: 'Security', icon: <FaShieldAlt />, color: '#ef4444', getItems: () => [], isSettings: true },
    features: {
      key: 'features', label: 'Feature Flags', icon: <FaFlag />, color: '#6366f1', getItems: () => featureFlags,
      createFn: adminAPI.createFeatureFlag, updateFn: adminAPI.updateFeatureFlag, toggleFn: adminAPI.toggleFeatureFlag,
    },
    performance: { key: 'performance', label: 'Performance', icon: <FaTachometerAlt />, color: '#059669', getItems: () => [], isSettings: true },
    localization: { key: 'localization', label: 'Localization', icon: <FaGlobe />, color: '#0ea5e9', getItems: () => [], isSettings: true },
    audit: { key: 'audit', label: 'Audit Logs', icon: <FaHistory />, color: '#6366f1', getItems: () => auditLogs, isReadOnly: true },
    api: {
      key: 'api', label: 'API Keys', icon: <FaKey />, color: '#ec4899', getItems: () => apiKeys,
      createFn: adminAPI.createAPIKey,
    },
    webhooks: {
      key: 'webhooks', label: 'Webhooks', icon: <FaLink />, color: '#14b8a6', getItems: () => webhooks,
      createFn: adminAPI.createWebhook, updateFn: adminAPI.updateWebhook, deleteFn: adminAPI.deleteWebhook,
    },
  }), [tariffs, serviceAreas, vehicleCategories, featureFlags, auditLogs, apiKeys, webhooks]);

  const meta = TAB_META[activeTab];

  const buildCreateFields = (tab) => {
    switch (tab) {
      case 'tariff':
        return [
          { key: 'zoneId', label: 'Zone', type: 'select', required: true, options: serviceAreas.map(z => ({ v: z._id, l: z.name })) },
          { key: 'vehicleType', label: 'Vehicle Type', type: 'select', required: true, options: VEHICLE_TYPE, defaultValue: 'car' },
          { key: 'baseFare', label: 'Base Fare (ETB)', type: 'number', required: true },
          { key: 'perKmRate', label: 'Per Kilometer (ETB)', type: 'number', required: true },
          { key: 'perMinuteRate', label: 'Per Minute (ETB)', type: 'number' },
          { key: 'minimumFare', label: 'Minimum Fare (ETB)', type: 'number' },
        ];
      case 'service':
        return [
          { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Dire Dawa Central' },
          { key: 'zoneType', label: 'Zone Type', type: 'select', options: ZONE_TYPE, defaultValue: 'city' },
          { key: 'coverageRadius', label: 'Coverage Radius (km)', type: 'number', required: true, defaultValue: 5 },
          { key: 'priority', label: 'Priority', type: 'number' },
          { key: 'centerLon', label: 'Center Longitude', type: 'number', required: true, defaultValue: 41.8508 },
          { key: 'centerLat', label: 'Center Latitude', type: 'number', required: true, defaultValue: 9.6009 },
        ];
      case 'vehicles':
        return [
          { key: 'name', label: 'Vehicle Type Key', type: 'text', required: true, placeholder: 'e.g. electric_car' },
          { key: 'displayName', label: 'Display Name', type: 'text', required: true, placeholder: 'e.g. Bajaj (Auto)' },
          { key: 'capacityPassengers', label: 'Capacity (seats)', type: 'number', required: true },
          { key: 'capacityLuggage', label: 'Luggage Capacity', type: 'number' },
          { key: 'serviceType', label: 'Available For', type: 'select', options: RIDE_SERVICE_TYPE, defaultValue: 'both' },
          { key: 'supportsSharedSeats', label: 'Shared Seats', type: 'select', boolean: true, options: [{ v: 'true', l: 'Yes' }, { v: 'false', l: 'No' }], defaultValue: 'false' },
          { key: 'supportsSeatSelection', label: 'Seat Selection', type: 'select', boolean: true, options: [{ v: 'true', l: 'Yes' }, { v: 'false', l: 'No' }], defaultValue: 'false' },
        ];
      case 'features':
        return [
          { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Surge Pricing' },
          { key: 'key', label: 'Key', type: 'text', required: true, placeholder: 'e.g. surge_pricing' },
          { key: 'category', label: 'Category', type: 'select', options: FLAG_CATEGORY, defaultValue: 'core' },
          { key: 'description', label: 'Description', type: 'textarea' },
        ];
      case 'api':
        return [
          { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Payment Service' },
          { key: 'description', label: 'Description', type: 'text' },
        ];
      case 'webhooks':
        return [
          { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Payment Events' },
          { key: 'url', label: 'URL', type: 'text', required: true, placeholder: 'https://...' },
          { key: 'events', label: 'Events (comma separated)', type: 'text', placeholder: 'ride_completed, payment_processed' },
          { key: 'description', label: 'Description', type: 'text' },
        ];
      default:
        return [];
    }
  };

  const buildEditFields = (tab) => {
    switch (tab) {
      case 'tariff':
        return [
          { key: 'zoneId', label: 'Zone', type: 'select', options: serviceAreas.map(z => ({ v: z._id, l: z.name })) },
          { key: 'vehicleType', label: 'Vehicle Type', type: 'select', options: VEHICLE_TYPE },
          { key: 'baseFare', label: 'Base Fare (ETB)', type: 'number' },
          { key: 'perKmRate', label: 'Per Kilometer (ETB)', type: 'number' },
          { key: 'perMinuteRate', label: 'Per Minute (ETB)', type: 'number' },
          { key: 'minimumFare', label: 'Minimum Fare (ETB)', type: 'number' },
          { key: 'isActive', label: 'Status', type: 'select', boolean: true, options: [{ v: 'true', l: 'Active' }, { v: 'false', l: 'Inactive' }] },
        ];
      case 'service':
        return [
          { key: 'name', label: 'Name', type: 'text' },
          { key: 'zoneType', label: 'Zone Type', type: 'select', options: ZONE_TYPE },
          { key: 'coverageRadius', label: 'Coverage Radius (km)', type: 'number' },
          { key: 'priority', label: 'Priority', type: 'number' },
          { key: 'centerLon', label: 'Center Longitude', type: 'number' },
          { key: 'centerLat', label: 'Center Latitude', type: 'number' },
          { key: 'isActive', label: 'Status', type: 'select', boolean: true, options: [{ v: 'true', l: 'Active' }, { v: 'false', l: 'Inactive' }] },
        ];
      case 'vehicles':
        return [
          { key: 'displayName', label: 'Display Name', type: 'text' },
          { key: 'capacityPassengers', label: 'Capacity (seats)', type: 'number' },
          { key: 'capacityLuggage', label: 'Luggage Capacity', type: 'number' },
          { key: 'serviceType', label: 'Available For', type: 'select', options: RIDE_SERVICE_TYPE },
          { key: 'supportsSharedSeats', label: 'Shared Seats', type: 'select', boolean: true, options: [{ v: 'true', l: 'Yes' }, { v: 'false', l: 'No' }] },
          { key: 'supportsSeatSelection', label: 'Seat Selection', type: 'select', boolean: true, options: [{ v: 'true', l: 'Yes' }, { v: 'false', l: 'No' }] },
          { key: 'isActive', label: 'Status', type: 'select', boolean: true, options: [{ v: 'true', l: 'Active' }, { v: 'false', l: 'Inactive' }] },
        ];
      case 'features':
        return [
          { key: 'name', label: 'Name', type: 'text' },
          { key: 'key', label: 'Key', type: 'text' },
          { key: 'category', label: 'Category', type: 'select', options: FLAG_CATEGORY },
          { key: 'description', label: 'Description', type: 'textarea' },
          { key: 'enabled', label: 'Status', type: 'select', boolean: true, options: [{ v: 'true', l: 'Enabled' }, { v: 'false', l: 'Disabled' }] },
        ];
      case 'webhooks':
        return [
          { key: 'name', label: 'Name', type: 'text' },
          { key: 'url', label: 'URL', type: 'text' },
          { key: 'description', label: 'Description', type: 'text' },
          { key: 'isActive', label: 'Status', type: 'select', boolean: true, options: [{ v: 'true', l: 'Active' }, { v: 'false', l: 'Inactive' }] },
        ];
      default:
        return [];
    }
  };

  const cardInfo = (item) => {
    switch (activeTab) {
      case 'tariff':
        return {
          title: item.zoneId?.name || item.zone || '—',
          sub: `${item.rideType || 'all'} • ${item.vehicleType || '—'} • Base ${item.baseFare || 0} • km ${item.perKmRate || 0} • min ${item.perMinuteRate || 0}`,
          stats: [
            { icon: <FaMoneyBillWave />, text: `Min ${item.minimumFare || 0}` },
            { icon: <FaCalendarAlt />, text: `Eff ${fmtDate(item.effectiveFrom)}` },
          ],
        };
      case 'service':
        return {
          title: item.name,
          sub: `${item.zoneType || 'city'} • ${item.coverageRadius || 0} km radius`,
          stats: [
            { icon: <FaUsers />, text: `Priority ${item.priority ?? 0}` },
            { icon: <FaCheckCircle />, text: item.isBlackoutZone ? 'Blackout zone' : 'Active zone' },
          ],
        };
      case 'vehicles':
        return {
          title: item.displayName || item.name,
          sub: `${item.name} • ${item.capacity?.passengers ?? 0} seats • ${item.serviceType || 'both'}${item.supportsSeatSelection ? ' • seat selection' : ''}`,
          stats: [
            { icon: <FaUsers />, text: `${item.capacity?.luggage ?? '—'} luggage` },
          ],
        };
      case 'features':
        return {
          title: item.name,
          sub: `${item.key} • ${item.category}`,
          stats: [],
        };
      case 'audit':
        return {
          title: `${cap(item.action || '—')} ${cap(item.entityType || '')}`.trim(),
          sub: getAuditPerformerLabel(item.performedBy),
          stats: [{ icon: <FaHistory />, text: fmtDateTime(item.timestamp) }],
        };
      case 'api':
        return {
          title: item.name,
          sub: `${item.usageCount || 0} uses`,
          stats: [{ icon: <FaCalendarAlt />, text: `Last ${fmtDate(item.lastUsedAt)}` }],
        };
      case 'webhooks':
        return {
          title: item.name,
          sub: `${item.url?.substring(0, 38) || '—'}${item.url?.length > 38 ? '...' : ''}`,
          stats: [
            { icon: <FaLink />, text: `${item.events?.length || 0} events` },
            { icon: <FaCheckCircle />, text: `${item.successCount || 0} ok` },
          ],
        };
      default:
        return { title: item.name || item.title || '—', sub: '', stats: [] };
    }
  };

  const getStatus = (item) => {
    if (activeTab === 'features') return item.enabled ? 'active' : 'inactive';
    if (activeTab === 'api') return item.isActive ? 'active' : 'inactive';
    return item.isActive ? 'active' : 'inactive';
  };

  const filteredItems = useMemo(() => {
    const items = meta.getItems() || [];
    if (!search.trim()) return items;
    const q = search.trim().toLowerCase();
    return items.filter(it => [it.name, it.displayName, it.title, it.key, it.zone, it.url, it.zoneId?.name]
      .some(v => v && String(v).toLowerCase().includes(q)));
  }, [meta, activeTab, search]);

  const makeFormData = (fields) => {
    const fd = {};
    fields.forEach(f => { fd[f.key] = f.defaultValue !== undefined ? f.defaultValue : ''; });
    return fd;
  };

  const openCreate = () => {
    const fields = buildCreateFields(activeTab);
    if (activeTab === 'tariff' && serviceAreas.length === 0) {
      toast.error('Create a Service Area first');
      return;
    }
    setFormData(makeFormData(fields));
    setShowCreateModal(true);
  };

  const buildCreatePayload = (data) => {
    switch (activeTab) {
      case 'service': {
        const lon = Number(data.centerLon);
        const lat = Number(data.centerLat);
        const radiusKm = Number(data.coverageRadius);
        if (
          !Number.isFinite(lon) || lon < -180 || lon > 180
          || !Number.isFinite(lat) || lat < -90 || lat > 90
          || !Number.isFinite(radiusKm) || radiusKm <= 0
          || Math.abs(Math.cos(lat * Math.PI / 180)) < 0.000001
        ) {
          throw new Error('Enter valid center coordinates and a coverage radius greater than zero');
        }
        return {
          name: data.name,
          zoneType: data.zoneType,
          coverageRadius: radiusKm,
          priority: data.priority !== '' ? Number(data.priority) : undefined,
          boundaries: createCircularZoneBoundary(lon, lat, radiusKm),
          centerPoint: { type: 'Point', coordinates: [lon, lat] },
        };
      }
      case 'vehicles':
        return {
          name: data.name,
          displayName: data.displayName,
          capacity: { passengers: Number(data.capacityPassengers || 0), luggage: Number(data.capacityLuggage || 0) },
          serviceType: data.serviceType || 'both',
          supportsSharedSeats: data.supportsSharedSeats === 'true' || data.supportsSharedSeats === true,
          supportsSeatSelection: data.supportsSeatSelection === 'true' || data.supportsSeatSelection === true,
        };
      case 'webhooks':
        return {
          name: data.name,
          url: data.url,
          events: data.events ? data.events.split(',').map(e => e.trim()).filter(Boolean) : [],
          description: data.description || undefined,
        };
      default: {
        const payload = {};
        Object.entries(data).forEach(([k, v]) => {
          if (k === 'isActive' || k === 'enabled') return;
          if (v !== '' && v != null) payload[k] = v;
        });
        return payload;
      }
    }
  };

  const buildEditPayload = (data) => {
    switch (activeTab) {
      case 'service': {
        const payload = {};
        ['name', 'zoneType', 'coverageRadius', 'priority', 'isActive'].forEach((key) => {
          if (data[key] !== '' && data[key] != null) {
            if (key === 'coverageRadius' || key === 'priority') {
              payload[key] = Number(data[key]);
            } else if (key === 'isActive') {
              payload[key] = data[key] === 'true' || data[key] === true;
            } else {
              payload[key] = data[key];
            }
          }
        });
        const originalGeometry = data.originalServiceGeometry || {};
        const geometryChanged = Number(data.centerLon) !== Number(originalGeometry.longitude)
          || Number(data.centerLat) !== Number(originalGeometry.latitude)
          || Number(data.coverageRadius) !== Number(originalGeometry.radiusKm);
        if (geometryChanged) {
          const longitude = Number(data.centerLon);
          const latitude = Number(data.centerLat);
          const radiusKm = Number(data.coverageRadius);
          if (
            !String(data.centerLon ?? '').trim()
            || !String(data.centerLat ?? '').trim()
            || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
            || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
            || !Number.isFinite(radiusKm) || radiusKm <= 0
            || Math.abs(Math.cos(latitude * Math.PI / 180)) < 0.000001
          ) {
            throw new Error('Enter valid center coordinates and a coverage radius greater than zero');
          }
          payload.centerPoint = { type: 'Point', coordinates: [longitude, latitude] };
          payload.boundaries = createCircularZoneBoundary(longitude, latitude, radiusKm);
        }
        return payload;
      }
      case 'vehicles':
        return {
          displayName: data.displayName,
          capacity: { passengers: Number(data.capacityPassengers || 0), luggage: Number(data.capacityLuggage || 0) },
          serviceType: data.serviceType,
          supportsSharedSeats: data.supportsSharedSeats === 'true' || data.supportsSharedSeats === true,
          supportsSeatSelection: data.supportsSeatSelection === 'true' || data.supportsSeatSelection === true,
          isActive: data.isActive === 'true' || data.isActive === true,
        };
      default: {
        const payload = {};
        Object.entries(data).forEach(([k, v]) => {
          if (v !== '' && v != null) payload[k] = v;
        });
        if (payload.isActive !== undefined) payload.isActive = payload.isActive === 'true' || payload.isActive === true;
        if (payload.enabled !== undefined) payload.enabled = payload.enabled === 'true' || payload.enabled === true;
        return payload;
      }
    }
  };

  const handleCreate = async () => {
    const fields = buildCreateFields(activeTab);
    for (const f of fields) {
      if (f.required && !String(formData[f.key] ?? '').trim() && ![false, 0].includes(formData[f.key])) {
        toast.error(`${f.label} is required`);
        return;
      }
    }
    try {
      const res = await meta.createFn(buildCreatePayload(formData));
      if (activeTab === 'api' && res?.data?.key) {
        setGeneratedApiKey(res.data.key);
        setShowCreateModal(false);
        setFormData({});
        fetchConfigurationData();
        return;
      }
      toast.success(`${meta.label} created successfully`);
      setShowCreateModal(false);
      setFormData({});
      fetchConfigurationData();
    } catch (err) {
      toast.error(
        err.response?.data?.error
        || err.response?.data?.message
        || err.message
        || `Failed to create ${meta.label.toLowerCase()}`
      );
    }
  };

  const openEdit = (item) => {
    setSelectedItem(item);
    const d = { ...item };
    if (activeTab === 'vehicles') {
      d.capacityPassengers = item.capacity?.passengers || '';
      d.capacityLuggage = item.capacity?.luggage || '';
      d.supportsSharedSeats = String(Boolean(item.supportsSharedSeats));
      d.supportsSeatSelection = String(Boolean(item.supportsSeatSelection));
    }
    if (activeTab === 'service') {
      d.centerLon = item.centerPoint?.coordinates?.[0] ?? '';
      d.centerLat = item.centerPoint?.coordinates?.[1] ?? '';
      d.originalServiceGeometry = {
        longitude: item.centerPoint?.coordinates?.[0],
        latitude: item.centerPoint?.coordinates?.[1],
        radiusKm: item.coverageRadius,
      };
    }
    if (activeTab === 'features') d.enabled = String(item.enabled);
    if (activeTab === 'tariff') d.zoneId = item.zoneId?._id || item.zoneId || '';
    buildEditFields(activeTab).forEach(f => {
      if (f.boolean) d[f.key] = d[f.key] === undefined ? (f.key === 'enabled' ? 'false' : 'true') : String(d[f.key]);
    });
    setEditData(d);
    setShowEditModal(true);
  };

  const handleSaveEdit = async () => {
    try {
      const payload = buildEditPayload(editData);
      await meta.updateFn(selectedItem._id, payload);
      toast.success('Updated successfully');
      setShowEditModal(false);
      setEditData({});
      setSelectedItem(null);
      fetchConfigurationData();
    } catch (err) {
      toast.error(err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to save changes');
    }
  };

  const handleDelete = async () => {
    try {
      if (activeTab === 'api') {
        await adminAPI.revokeAPIKey(selectedItem._id);
      } else {
        await meta.deleteFn(selectedItem._id);
      }
      toast.success(activeTab === 'api' ? 'API key revoked' : 'Deleted successfully');
      setShowDeleteModal(false);
      setSelectedItem(null);
      fetchConfigurationData();
    } catch (err) { toast.error('Failed to delete'); }
  };

  const openView = (item) => { setSelectedItem(item); setShowDetailModal(true); };
  const openDelete = (item) => { setSelectedItem(item); setShowDeleteModal(true); };

  const saveSettings = async (updateFn, settings, label) => {
    try {
      await updateFn(settings);
      toast.success(`${label} saved successfully`);
      fetchConfigurationData();
    } catch (err) { toast.error(`Failed to save ${label.toLowerCase()}`); }
  };

  const detailRows = (item) => {
    if (activeTab === 'audit') {
      const changes = getAuditChangeDetails(item);
      const snapshotRow = (label, value) => ({
        label,
        val: value == null ? '—' : JSON.stringify(value, null, 2),
        isJson: value != null,
      });

      return [
        { label: 'Entity Type', val: cap(item.entityType) || '—' },
        { label: 'Entity ID', val: String(item.entityId || '—') },
        { label: 'Action', val: cap(item.action) || '—' },
        { label: 'Performed By', val: getAuditPerformerLabel(item.performedBy) },
        {
          label: 'Changed Fields',
          val: changes.noConfigurationChanges
            ? changes.metadataOnly
              ? 'No configuration fields changed; only audit metadata was updated.'
              : 'No configuration fields changed.'
            : changes.changedFields.length
              ? changes.changedFields.map(cap).join(', ')
              : '—',
        },
        ...(changes.previousValues != null ? [snapshotRow('Previous Values', changes.previousValues)] : []),
        ...(changes.newValues != null ? [snapshotRow('New Values', changes.newValues)] : []),
        { label: 'IP Address', val: item.ipAddress || '—' },
        { label: 'User Agent', val: item.userAgent || '—' },
        { label: 'Timestamp', val: fmtDateTime(item.timestamp) },
      ];
    }

    const rows = [];
    const skip = ['_id', '__v', 'createdBy', 'updatedBy', 'version', 'keyHash', 'secret'];
    Object.entries(item || {}).forEach(([key, val]) => {
      if (skip.includes(key)) return;
      if (typeof val === 'object' && val !== null) {
        if (val.name && val.zoneId === undefined) { rows.push({ label: cap(key), val: val.name }); return; }
        if (val.type === 'Point') { rows.push({ label: cap(key), val: `${val.coordinates?.[0]}, ${val.coordinates?.[1]}` }); return; }
        rows.push({ label: cap(key), val: JSON.stringify(val) });
      } else if (/At|From|Until|Date/.test(key) && val) {
        rows.push({ label: cap(key), val: fmtDateTime(val) });
      } else {
        rows.push({ label: cap(key), val: String(val ?? '—') });
      }
    });
    return rows;
  };

  const renderField = (f, value, onChange) => {
    const inputStyle = {
      width: '100%', padding: '12px', border: '2px solid var(--border-light)',
      borderRadius: 10, fontSize: 14, outline: 'none', background: 'var(--card)', color: 'var(--text)'
    };
    const label = (
      <label style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, display: 'block', color: 'var(--text)' }}>
        {f.label}{f.required ? ' *' : ''}
      </label>
    );
    if (f.type === 'textarea') {
      return (
        <div key={f.key}>
          {label}
          <textarea value={value ?? ''} onChange={e => onChange(f.key, e.target.value)} placeholder={f.placeholder || ''} style={{ ...inputStyle, minHeight: 80, resize: 'vertical' }} />
        </div>
      );
    }
    if (f.type === 'select') {
      return (
        <div key={f.key}>
          {label}
          <select value={value ?? ''} onChange={e => onChange(f.key, e.target.value)} style={inputStyle}>
            {!f.required && <option value="">—</option>}
            {f.options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        </div>
      );
    }
    if (f.type === 'number') {
      return (
        <div key={f.key}>
          {label}
          <input type="number" step="any" value={value ?? ''} onChange={e => onChange(f.key, e.target.value)} placeholder={f.placeholder || ''} style={inputStyle} />
        </div>
      );
    }
    return (
      <div key={f.key}>
        {label}
        <input type="text" value={value ?? ''} onChange={e => onChange(f.key, e.target.value)} placeholder={f.placeholder || ''} style={inputStyle} />
      </div>
    );
  };

  const renderCardItem = (item) => {
    const info = cardInfo(item);
    const isBuiltInVehicleCategory = activeTab === 'vehicles' && !item._id;
    const hasStatusBadge = activeTab !== 'audit';
    const status = hasStatusBadge ? getStatus(item) : null;
    const displayStatus = isBuiltInVehicleCategory
      ? 'Built-in'
      : activeTab === 'features' ? (item.enabled ? 'Enabled' : 'Disabled') : (item.isActive ? 'Active' : 'Inactive');
    return (
      <div key={item._id || item.name || item.key} className="config-card">
        <div className="config-card-header">
          <div className="config-card-icon" style={{ background: `${meta.color}14`, color: meta.color }}>{meta.icon}</div>
          <div className="config-card-info">
            <div className="config-card-title">{info.title}</div>
            <div className="config-card-subtitle">{info.sub}</div>
          </div>
          {hasStatusBadge && <span className={`status-badge ${status}`}>{displayStatus}</span>}
        </div>
        {info.stats.length > 0 && (
          <div className="config-card-stats">
            {info.stats.map((s, i) => <span key={i}>{s.icon} {s.text}</span>)}
          </div>
        )}
        <div className="config-card-actions">
          <button className="config-btn config-btn-view" onClick={() => openView(item)}><FaEye /> View</button>
          {meta.updateFn && !isBuiltInVehicleCategory && (
            <button className="config-btn config-btn-edit" onClick={() => openEdit(item)}><FaEdit /> Edit</button>
          )}
          {meta.deleteFn && !isBuiltInVehicleCategory && (
            <button className="config-btn config-btn-delete" onClick={() => openDelete(item)}><FaTrash /> Delete</button>
          )}
          {activeTab === 'api' && (
            <button className="config-btn config-btn-delete" onClick={() => openDelete(item)}><FaLock /> Revoke</button>
          )}
          {activeTab === 'features' && meta.toggleFn && (
            <button className={`config-btn ${item.enabled ? 'config-btn-disable' : 'config-btn-enable'}`}
              onClick={() => meta.toggleFn(item._id, { enabled: !item.enabled }).then(() => fetchConfigurationData())}>
              {item.enabled ? 'Disable' : 'Enable'}
            </button>
          )}
          {activeTab === 'webhooks' && (
            <button className="config-btn config-btn-view" onClick={() => adminAPI.testWebhook(item._id).then(() => toast.success('Webhook test sent')).catch(() => toast.error('Webhook test failed'))}><FaSearch /> Test</button>
          )}
        </div>
      </div>
    );
  };

  const tabs = [
    { key: 'tariff', icon: <FaMoneyBillWave />, label: 'Tariffs', count: tariffs.length },
    { key: 'service', icon: <FaMap />, label: 'Service Areas', count: serviceAreas.length },
    { key: 'vehicles', icon: <FaCar />, label: 'Vehicle Categories', count: vehicleCategories.length },
    { key: 'platform', icon: <FaCreditCard />, label: 'Platform' },
    { key: 'notifications', icon: <FaBell />, label: 'Notifications' },
    { key: 'security', icon: <FaShieldAlt />, label: 'Security' },
    { key: 'features', icon: <FaFlag />, label: 'Features', count: featureFlags.length },
    { key: 'performance', icon: <FaTachometerAlt />, label: 'Performance' },
    { key: 'localization', icon: <FaGlobe />, label: 'Localization' },
    { key: 'audit', icon: <FaHistory />, label: 'Audit', count: auditLogs.length },
    { key: 'api', icon: <FaKey />, label: 'API Keys', count: apiKeys.length },
    { key: 'webhooks', icon: <FaLink />, label: 'Webhooks', count: webhooks.length },
  ];

  if (loading) {
    return (
      <div className="admin-page">
        <div className="admin-skeleton" style={{ height: 60 }}></div>
        <div className="admin-skeleton" style={{ height: 200 }}></div>
        <div className="admin-skeleton" style={{ height: 300 }}></div>
      </div>
    );
  }

  const canCreate = ['tariff', 'service', 'vehicles', 'features', 'api', 'webhooks'].includes(activeTab);
  const showCategoryList = activeTab !== 'vehicles' || vehicleView === 'categories';
  const fleetCategoryOptions = categoriesForService(fleetVehicle.serviceType);
  const selectedFleetCategory = availableVehicleCategories.find((category) => category.name === fleetVehicle.vehicleType);

  return (
    <div className="admin-page">
      {/* Gradient Banner */}
      <div className="content-page-banner" style={{ background: `linear-gradient(135deg, #1e3a5f, ${meta.color})` }}>
        <div className="content-page-banner-icon"><FaCog /></div>
        <div className="content-page-banner-title">
          {t('admin.systemConfiguration') || 'System Configuration'}
          <span>{meta.label}</span>
        </div>
        <button className="content-banner-btn" onClick={fetchConfigurationData}>
          <FaSearch /> Refresh
        </button>
      </div>

      {/* Stats */}
      <div className="admin-stats-grid" style={{ marginBottom: 16 }}>
        {[
          { icon: <FaMoneyBillWave />, val: tariffs.length, label: 'Tariff Zones', color: '#3b82f6' },
          { icon: <FaMap />, val: serviceAreas.length, label: 'Service Areas', color: '#10b981' },
          { icon: <FaCar />, val: vehicleCategories.length, label: 'Vehicle Types', color: '#f59e0b' },
          { icon: <FaKey />, val: apiKeys.length, label: 'API Keys', color: '#7c3aed' },
        ].map((s, i) => (
          <div key={i} className="admin-stat-card" style={{ animationDelay: `${i * 0.1}s` }}>
            <div className="admin-stat-icon" style={{ background: `${s.color}12`, color: s.color }}>{s.icon}</div>
            <div><div className="admin-stat-value">{s.val}</div><div className="admin-stat-label">{s.label}</div></div>
          </div>
        ))}
      </div>

      {/* Pill Tabs */}
      <div className="content-tab-row">
        {tabs.map(tab => (
          <button key={tab.key} onClick={() => { setActiveTab(tab.key); setSearch(''); }} className={`analytics-tab-btn ${activeTab === tab.key ? 'active' : ''}`}>
            {tab.icon} {tab.label}{tab.count !== undefined ? ` (${tab.count})` : ''}
          </button>
        ))}
      </div>

      {activeTab === 'vehicles' && (
        <div className="content-tab-row" aria-label="Vehicle management sections">
          <button className={`analytics-tab-btn ${vehicleView === 'categories' ? 'active' : ''}`} onClick={() => setVehicleView('categories')}>
            Categories
          </button>
          <button className={`analytics-tab-btn ${vehicleView === 'fleet' ? 'active' : ''}`} onClick={() => setVehicleView('fleet')}>
            Registered Fleet ({fleetVehicles.length})
          </button>
        </div>
      )}

      {activeTab === 'vehicles' && vehicleView === 'categories' && (
        <div role="note" style={{
          margin: '0 0 16px',
          padding: 14,
          border: '1px solid #bfdbfe',
          borderRadius: 10,
          background: '#eff6ff',
          color: '#1e3a8a',
          fontSize: 13,
          lineHeight: 1.6
        }}>
          <strong>Vehicle Categories define vehicle types and eligibility</strong> (capacity, service type, and
          shared-seat support). Built-in categories are read-only; custom categories can be edited here. Only active
          categories matching the selected service type appear when registering a physical vehicle in
          <strong> Registered Fleet</strong>. Driver/platform commission is configured globally under Platform
          Settings; it is not controlled by vehicle categories.
        </div>
      )}

      {activeTab === 'service' && (
        <div role="note" style={{
          margin: '0 0 16px',
          padding: 14,
          border: '1px solid #bfdbfe',
          borderRadius: 10,
          background: '#eff6ff',
          color: '#1e3a8a',
          fontSize: 13,
          lineHeight: 1.6
        }}>
          <strong>Service Areas define map coverage, not trip schedules or fare type.</strong>
          {' '}Create a zone covering the pickup area (for example, Dire Dawa). The “Zone Type” is only a geographic
          classification; it does not select intra-city or intercity pricing. Configure those separately in
          <strong> Tariffs</strong>, where you choose both the zone and ride type. For scheduled intercity travel,
          create trips and set the fixed ticket price per seat in <strong>Intercity Operations</strong>.
        </div>
      )}

      {/* Search for list tabs */}
      {!meta.isSettings && showCategoryList && (
        <div className="content-search-bar">
          <FaSearch className="content-search-icon" />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder={`Search ${meta.label.toLowerCase()}...`} />
        </div>
      )}

      {/* ===== LIST TABS ===== */}
      {!meta.isSettings && showCategoryList && (
        filteredItems.length === 0 ? (
          <div className="content-empty-card">
            <div className="content-empty-icon">{meta.icon}</div>
            <span>{search.trim() ? `No ${meta.label.toLowerCase()} match "${search}"` : `No ${meta.label.toLowerCase()} available`}</span>
            {canCreate && !search.trim() && (
              <button className="content-action-btn content-action-primary" onClick={openCreate}>
                <FaPlus /> Add {meta.label.replace(/s$/, '')}
              </button>
            )}
          </div>
        ) : (
          <div className="config-card-grid">
            {filteredItems.map(renderCardItem)}
            {canCreate && (
              <button className="config-add-btn" onClick={openCreate}><FaPlus /> Add {meta.label.replace(/s$/, '')}</button>
            )}
          </div>
        )
      )}

      {activeTab === 'vehicles' && vehicleView === 'fleet' && (
        <section>
          <div role="note" style={{
            margin: '0 0 16px',
            padding: 14,
            border: '1px solid #bfdbfe',
            borderRadius: 10,
            background: '#eff6ff',
            color: '#1e3a8a',
            fontSize: 13,
            lineHeight: 1.6
          }}>
            Register each physical vehicle once here. Choose its service type; Intercity Operations will list vehicles
            enabled for intercity service when you schedule a trip.
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
            <button className="btn btn-primary" onClick={openFleetVehicleForm} disabled={!availableVehicleCategories.some((category) => category.isActive !== false)}>
              <FaPlus /> Register Fleet Vehicle
            </button>
          </div>
          {fleetVehicles.length ? (
            <div className="config-card-grid">
              {fleetVehicles.map((vehicle) => {
                const category = availableVehicleCategories.find((item) => item.name === vehicle.vehicleType);
                const status = vehicle.status || (vehicle.isActive ? 'active' : 'inactive');
                return (
                  <div key={vehicle._id} className="config-card">
                    <div className="config-card-header">
                      <div className="config-card-icon" style={{ background: '#f59e0b14', color: '#f59e0b' }}><FaCar /></div>
                      <div className="config-card-info">
                        <div className="config-card-title">{vehicle.plateNumber}</div>
                        <div className="config-card-subtitle">
                          {category?.displayName || vehicle.vehicleType} · {vehicle.make} {vehicle.model} · {vehicle.capacity} seats
                        </div>
                      </div>
                      <span className={`status-badge ${status}`}>{status === 'active' ? 'Active' : 'Inactive'}</span>
                    </div>
                    {(vehicle.vehiclePhoto || vehicle.photos?.[0]) && (
                      <img
                        src={vehicle.vehiclePhoto || vehicle.photos[0]}
                        alt={`${vehicle.make} ${vehicle.model}`}
                        onError={(event) => { event.currentTarget.hidden = true; }}
                        style={{ width: '100%', height: 140, objectFit: 'cover', borderRadius: 8, marginTop: 12 }}
                      />
                    )}
                    <div className="config-card-stats">
                      <span>Service: {vehicle.serviceType?.replace('_', '-') || 'both'}</span>
                    </div>
                    <div className="config-card-actions" style={{ alignItems: 'center', gap: 8 }}>
                      <label htmlFor={`fleet-status-${vehicle._id}`}>Status</label>
                      <select
                        id={`fleet-status-${vehicle._id}`}
                        value={status}
                        onChange={(event) => updateFleetVehicleStatus(vehicle._id, event.target.value)}
                        style={{ padding: '7px 10px', border: '1px solid var(--border-light)', borderRadius: 8, background: 'var(--card)', color: 'var(--text)' }}
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                      <input
                        id={`fleet-photo-${vehicle._id}`}
                        type="file"
                        accept="image/*"
                        hidden
                        disabled={uploadingFleetPhoto === vehicle._id}
                        onChange={(event) => uploadFleetVehiclePhoto(event, vehicle._id)}
                      />
                      <label
                        htmlFor={`fleet-photo-${vehicle._id}`}
                        className="btn btn-ghost"
                        style={{ cursor: uploadingFleetPhoto === vehicle._id ? 'wait' : 'pointer' }}
                      >
                        {uploadingFleetPhoto === vehicle._id ? 'Uploading…' : (vehicle.vehiclePhoto || vehicle.photos?.length ? 'Replace photo' : 'Upload photo')}
                      </label>
                      <button
                        type="button"
                        className="config-btn config-btn-edit"
                        onClick={() => openFleetVehicleEdit(vehicle)}
                      >
                        <FaEdit /> Edit
                      </button>
                      <button
                        type="button"
                        className="config-btn config-btn-delete"
                        onClick={() => deleteFleetVehicle(vehicle)}
                        disabled={deletingFleetVehicleId === vehicle._id}
                      >
                        <FaTrash /> {deletingFleetVehicleId === vehicle._id ? 'Deleting…' : 'Delete'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="content-empty-card">
              <FaCar className="content-empty-icon" />
              <span>No physical fleet vehicles registered yet.</span>
              <button className="content-action-btn content-action-primary" onClick={openFleetVehicleForm} disabled={!availableVehicleCategories.some((category) => category.isActive !== false)}>
                <FaPlus /> Register Fleet Vehicle
              </button>
            </div>
          )}
        </section>
      )}

      {/* ===== PLATFORM TAB ===== */}
      {activeTab === 'platform' && (
        <div className="config-settings-card">
          <div className="config-settings-header">
            <FaCreditCard style={{ color: '#7c3aed', fontSize: 16 }} />
            <span>Platform Settings</span>
          </div>
          <div className="config-settings-body">
            {platformSettings ? (
              <>
                <div className="config-field">
                  <label>Commission Rate ({((platformSettings.commission?.platformRate ?? 0.15) * 100).toFixed(1)}%)</label>
                  <input type="range" min="0" max="0.5" step="0.01" value={platformSettings.commission?.platformRate ?? 0.15}
                    onChange={(e) => setPlatformSettings({ ...platformSettings, commission: { ...platformSettings.commission, platformRate: parseFloat(e.target.value) } })} />
                </div>
                <div className="config-field">
                  <label>Driver Share ({((1 - (platformSettings.commission?.platformRate ?? 0.15)) * 100).toFixed(1)}%)</label>
                  <div>The driver receives the remainder after platform commission.</div>
                </div>
                <div className="config-field">
                  <label>Currency Code</label>
                  <input type="text" value={platformSettings.currency?.code || 'ETB'}
                    onChange={(e) => setPlatformSettings({ ...platformSettings, currency: { ...platformSettings.currency, code: e.target.value } })} />
                </div>
                <div className="config-field">
                  <label>Currency Symbol</label>
                  <input type="text" value={platformSettings.currency?.symbol || 'Br'}
                    onChange={(e) => setPlatformSettings({ ...platformSettings, currency: { ...platformSettings.currency, symbol: e.target.value } })} />
                </div>
                <div className="config-field">
                  <label htmlFor="intercity-trip-start-window">Intercity trip start window (minutes before departure)</label>
                  <input
                    id="intercity-trip-start-window"
                    type="number"
                    min="0"
                    max="180"
                    step="1"
                    value={platformSettings.intercity?.tripStartWindowMinutes ?? 30}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intercity: {
                        ...platformSettings.intercity,
                        tripStartWindowMinutes: Number(e.target.value)
                      }
                    })}
                  />
                  <p className="config-field-hint">
                    Choose 0–180 minutes. At 0, the driver can start at or after the scheduled departure; the default is 30 minutes.
                  </p>
                </div>
                <div className="config-field">
                  <label htmlFor="intercity-boarding-window-after">Intercity ticket boarding window (minutes after departure)</label>
                  <input
                    id="intercity-boarding-window-after"
                    type="number"
                    min="0"
                    max="720"
                    step="1"
                    value={platformSettings.intercity?.boardingWindowAfterMinutes ?? 120}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intercity: {
                        ...platformSettings.intercity,
                        boardingWindowAfterMinutes: Number(e.target.value)
                      }
                    })}
                  />
                  <p className="config-field-hint">
                    How long after departure a ticket can still be scanned for check-in (0–720 min, default 120). Lower this for short trips under 1 hour.
                  </p>
                </div>
                <div className="config-field">
                  <label htmlFor="intercity-driver-checkin-alert">Intercity driver check-in alert (minutes before departure)</label>
                  <input
                    id="intercity-driver-checkin-alert"
                    type="number"
                    min="0"
                    max="120"
                    step="1"
                    value={platformSettings.intercity?.driverCheckInAlertMinutesBefore ?? 15}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intercity: {
                        ...platformSettings.intercity,
                        driverCheckInAlertMinutesBefore: Number(e.target.value)
                      }
                    })}
                  />
                </div>
                <div className="config-field">
                  <label htmlFor="intercity-departure-grace">Intercity departure grace window (minutes after departure)</label>
                  <input
                    id="intercity-departure-grace"
                    type="number"
                    min="0"
                    max="240"
                    step="1"
                    value={platformSettings.intercity?.departureGraceMinutes ?? 30}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intercity: {
                        ...platformSettings.intercity,
                        departureGraceMinutes: Number(e.target.value)
                      }
                    })}
                  />
                </div>
                <div className="config-field">
                  <label htmlFor="intercity-auto-cancel-overdue">Intercity overdue auto-cancel (minutes after departure if boarding never started, 0 = manual)</label>
                  <input
                    id="intercity-auto-cancel-overdue"
                    type="number"
                    min="0"
                    max="720"
                    step="1"
                    value={platformSettings.intercity?.autoCancelOverdueMinutes ?? 120}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intercity: {
                        ...platformSettings.intercity,
                        autoCancelOverdueMinutes: Number(e.target.value)
                      }
                    })}
                  />
                </div>
                <div className="config-field">
                  <label htmlFor="intra-accept-timeout">Intra-city driver accept timeout (seconds)</label>
                  <input
                    id="intra-accept-timeout"
                    type="number"
                    min="10"
                    max="300"
                    step="1"
                    value={platformSettings.intraCity?.driverAcceptTimeoutSeconds ?? 30}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intraCity: {
                        ...platformSettings.intraCity,
                        driverAcceptTimeoutSeconds: Number(e.target.value)
                      }
                    })}
                  />
                </div>
                <div className="config-field">
                  <label htmlFor="intra-arrival-grace">Intra-city driver arrival grace (minutes after ETA)</label>
                  <input
                    id="intra-arrival-grace"
                    type="number"
                    min="1"
                    max="120"
                    step="1"
                    value={platformSettings.intraCity?.driverArrivalGraceMinutes ?? 10}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intraCity: {
                        ...platformSettings.intraCity,
                        driverArrivalGraceMinutes: Number(e.target.value)
                      }
                    })}
                  />
                </div>
                <div className="config-field">
                  <label htmlFor="intra-auto-cancel-noshow">Intra-city auto-cancel driver no-show (minutes after acceptance, 0 = off)</label>
                  <input
                    id="intra-auto-cancel-noshow"
                    type="number"
                    min="0"
                    max="180"
                    step="1"
                    value={platformSettings.intraCity?.autoCancelDriverNoShowMinutes ?? 20}
                    onChange={(e) => setPlatformSettings({
                      ...platformSettings,
                      intraCity: {
                        ...platformSettings.intraCity,
                        autoCancelDriverNoShowMinutes: Number(e.target.value)
                      }
                    })}
                  />
                </div>
                <div className="config-field">
                  <label>
                    <input
                      type="checkbox"
                      checked={platformSettings.taxes?.vatEnabled ?? false}
                      onChange={(e) => updatePlatformTax('vatEnabled', e.target.checked)}
                    />
                    Enable VAT
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    aria-label="VAT rate percent"
                    value={platformSettings.taxes?.vatRate ?? 0}
                    disabled={!platformSettings.taxes?.vatEnabled}
                    onChange={(e) => updatePlatformTax('vatRate', Number(e.target.value))}
                  />
                  <span>%</span>
                </div>
                <div className="config-field">
                  <label>
                    <input
                      type="checkbox"
                      checked={platformSettings.taxes?.serviceTaxEnabled ?? false}
                      onChange={(e) => updatePlatformTax('serviceTaxEnabled', e.target.checked)}
                    />
                    Enable Service Tax
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    aria-label="Service tax rate percent"
                    value={platformSettings.taxes?.serviceTaxRate ?? 0}
                    disabled={!platformSettings.taxes?.serviceTaxEnabled}
                    onChange={(e) => updatePlatformTax('serviceTaxRate', Number(e.target.value))}
                  />
                  <span>%</span>
                </div>
                <p className="config-field-hint">
                  Enabled taxes apply to all payment methods. Chapa processing fees are separate.
                </p>
              </>
            ) : (
              <div className="content-empty-card">
                <FaCreditCard className="content-empty-icon" />
                <span>No platform settings initialized</span>
                <button className="content-action-btn content-action-primary" onClick={() => setPlatformSettings({})}>Initialize</button>
              </div>
            )}
          </div>
          {platformSettings && (
            <div className="config-settings-footer">
              <button className="config-btn config-btn-save" onClick={() => saveSettings(adminAPI.updatePlatformSettings, platformSettings, 'Platform settings')}><FaSave /> Save Settings</button>
            </div>
          )}
        </div>
      )}

      {/* ===== NOTIFICATIONS TAB ===== */}
      {activeTab === 'notifications' && (
        <div className="config-settings-card">
          <div className="config-settings-header">
            <FaBell style={{ color: '#f59e0b', fontSize: 16 }} />
            <span>Notification Settings</span>
          </div>
          <div className="config-settings-body">
            {notificationSettings ? (
              [
                { key: 'pushNotifications', label: 'Push Notifications', icon: <FaBell /> },
                { key: 'sms', label: 'SMS Notifications', icon: <FaMobileAlt /> },
                { key: 'email', label: 'Email Notifications', icon: <FaEnvelope /> },
              ].map(({ key, label, icon }) => (
                <div key={key} className="config-toggle-row">
                  <span className="config-toggle-label">{icon} {label}</span>
                  <button className={`config-toggle-btn ${notificationSettings[key]?.enabled ? 'active' : ''}`}
                    onClick={() => setNotificationSettings({ ...notificationSettings, [key]: { ...notificationSettings[key], enabled: !notificationSettings[key]?.enabled } })}>
                    {notificationSettings[key]?.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              ))
            ) : (
              <div className="content-empty-card">
                <FaBell className="content-empty-icon" />
                <span>No notification settings initialized</span>
                <button className="content-action-btn content-action-primary" onClick={() => setNotificationSettings({})}>Initialize</button>
              </div>
            )}
          </div>
          {notificationSettings && (
            <div className="config-settings-footer">
              <button className="config-btn config-btn-save" onClick={() => saveSettings(adminAPI.updateNotificationSettings, notificationSettings, 'Notification settings')}><FaSave /> Save Settings</button>
            </div>
          )}
        </div>
      )}

      {/* ===== SECURITY TAB ===== */}
      {activeTab === 'security' && (
        <div className="config-settings-card">
          <div className="config-settings-header">
            <FaShieldAlt style={{ color: '#ef4444', fontSize: 16 }} />
            <span>Security Settings</span>
          </div>
          <div className="config-settings-body">
            {securitySettings ? (
              <>
                <div className="config-field">
                  <label>OTP Expiry Time ({securitySettings.otp?.expiryTime || 300}s)</label>
                  <input type="number" value={securitySettings.otp?.expiryTime || 300}
                    onChange={(e) => setSecuritySettings({ ...securitySettings, otp: { ...securitySettings.otp, expiryTime: parseInt(e.target.value) } })} />
                </div>
                <div className="config-field">
                  <label>OTP Length ({securitySettings.otp?.length || 6})</label>
                  <input type="number" value={securitySettings.otp?.length || 6}
                    onChange={(e) => setSecuritySettings({ ...securitySettings, otp: { ...securitySettings.otp, length: parseInt(e.target.value) } })} />
                </div>
                <div className="config-field">
                  <label>Session Duration ({securitySettings.session?.duration || 86400}s)</label>
                  <input type="number" value={securitySettings.session?.duration || 86400}
                    onChange={(e) => setSecuritySettings({ ...securitySettings, session: { ...securitySettings.session, duration: parseInt(e.target.value) } })} />
                </div>
                <div className="config-field">
                  <label>Password Min Length ({securitySettings.password?.minLength || 8})</label>
                  <input type="number" value={securitySettings.password?.minLength || 8}
                    onChange={(e) => setSecuritySettings({ ...securitySettings, password: { ...securitySettings.password, minLength: parseInt(e.target.value) } })} />
                </div>
              </>
            ) : (
              <div className="content-empty-card">
                <FaShieldAlt className="content-empty-icon" />
                <span>No security settings initialized</span>
                <button className="content-action-btn content-action-primary" onClick={() => setSecuritySettings({})}>Initialize</button>
              </div>
            )}
          </div>
          {securitySettings && (
            <div className="config-settings-footer">
              <button className="config-btn config-btn-save" onClick={() => saveSettings(adminAPI.updateSecuritySettings, securitySettings, 'Security settings')}><FaSave /> Save Settings</button>
            </div>
          )}
        </div>
      )}

      {/* ===== PERFORMANCE TAB ===== */}
      {activeTab === 'performance' && (
        <div className="config-settings-card">
          <div className="config-settings-header">
            <FaTachometerAlt style={{ color: '#059669', fontSize: 16 }} />
            <span>Performance Settings</span>
          </div>
          <div className="config-settings-body">
            {performanceConfig ? (
              <>
                <div className="config-toggle-row">
                  <span className="config-toggle-label"><FaServer /> Cache Enabled</span>
                  <button className={`config-toggle-btn ${performanceConfig.cache?.enabled ? 'active' : ''}`}
                    onClick={() => setPerformanceConfig({ ...performanceConfig, cache: { ...performanceConfig.cache, enabled: !performanceConfig.cache?.enabled } })}>
                    {performanceConfig.cache?.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
                <div className="config-field">
                  <label>Cache TTL ({performanceConfig.cache?.ttl?.default || 3600}s)</label>
                  <input type="number" value={performanceConfig.cache?.ttl?.default || 3600}
                    onChange={(e) => setPerformanceConfig({ ...performanceConfig, cache: { ...performanceConfig.cache, ttl: { ...performanceConfig.cache?.ttl, default: parseInt(e.target.value) } } })} />
                </div>
                <div className="config-field">
                  <label>Target Response Time ({performanceConfig.responseTime?.target || 200}ms)</label>
                  <input type="number" value={performanceConfig.responseTime?.target || 200}
                    onChange={(e) => setPerformanceConfig({ ...performanceConfig, responseTime: { ...performanceConfig.responseTime, target: parseInt(e.target.value) } })} />
                </div>
              </>
            ) : (
              <div className="content-empty-card">
                <FaTachometerAlt className="content-empty-icon" />
                <span>No performance settings initialized</span>
                <button className="content-action-btn content-action-primary" onClick={() => setPerformanceConfig({})}>Initialize</button>
              </div>
            )}
          </div>
          {performanceConfig && (
            <div className="config-settings-footer">
              <button className="config-btn config-btn-save" onClick={() => saveSettings(adminAPI.updatePerformanceConfig, performanceConfig, 'Performance settings')}><FaSave /> Save Settings</button>
            </div>
          )}
        </div>
      )}

      {/* ===== LOCALIZATION TAB ===== */}
      {activeTab === 'localization' && (
        <div className="config-settings-card">
          <div className="config-settings-header">
            <FaGlobe style={{ color: '#0ea5e9', fontSize: 16 }} />
            <span>Localization Settings</span>
          </div>
          <div className="config-settings-body">
            {localizationConfig ? (
              <>
                <div className="config-field">
                  <label>Default Timezone</label>
                  <input type="text" value={localizationConfig.timezone?.default || 'Africa/Addis_Ababa'}
                    onChange={(e) => setLocalizationConfig({ ...localizationConfig, timezone: { ...localizationConfig.timezone, default: e.target.value } })} />
                </div>
                <div className="config-field">
                  <label>Available Languages ({localizationConfig.languages?.length || 0})</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                    {localizationConfig.languages?.map((lang) => (
                      <span key={lang._id || lang.code} className="status-badge active" style={{ fontSize: 12 }}>{lang.name} ({lang.code})</span>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="content-empty-card">
                <FaGlobe className="content-empty-icon" />
                <span>No localization settings initialized</span>
                <button className="content-action-btn content-action-primary" onClick={() => setLocalizationConfig({})}>Initialize</button>
              </div>
            )}
          </div>
          {localizationConfig && (
            <div className="config-settings-footer">
              <button className="config-btn config-btn-save" onClick={() => saveSettings(adminAPI.updateLocalizationConfig, localizationConfig, 'Localization settings')}><FaSave /> Save Settings</button>
            </div>
          )}
        </div>
      )}

      {/* ===== VIEW DETAIL MODAL ===== */}
      {showDetailModal && selectedItem && (
        <div className="modal-overlay" onClick={() => setShowDetailModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                {activeTab === 'audit'
                  ? `${cap(selectedItem.action)} ${cap(selectedItem.entityType)}`.trim()
                  : selectedItem.name || selectedItem.displayName || selectedItem.title || 'Details'}
              </h3>
              <button className="modal-close" onClick={() => setShowDetailModal(false)}><FaTimes /></button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {detailRows(selectedItem).map((r, i) => (
                <div
                  key={i}
                  className="detail-row"
                  style={r.isJson ? { flexDirection: 'column', alignItems: 'stretch', gap: 8 } : undefined}
                >
                  <span className="detail-key">{r.label}</span>
                  {r.isJson ? (
                    <pre
                      className="detail-val"
                      style={{
                        maxWidth: '100%',
                        maxHeight: 280,
                        overflow: 'auto',
                        margin: 0,
                        padding: 12,
                        border: '1px solid var(--border-light)',
                        borderRadius: 8,
                        textAlign: 'left',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        fontSize: 12,
                        fontWeight: 400,
                      }}
                    >
                      {r.val}
                    </pre>
                  ) : (
                    <span className="detail-val">{r.val}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===== EDIT MODAL ===== */}
      {showEditModal && selectedItem && (
        <div className="modal-overlay" onClick={() => setShowEditModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Edit {meta.label.replace(/s$/, '')}</h3>
              <button className="modal-close" onClick={() => setShowEditModal(false)}><FaTimes /></button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {buildEditFields(activeTab)
                .filter((field) => !(activeTab === 'service' && ['centerLon', 'centerLat'].includes(field.key)))
                .map(f => renderField(f, editData[f.key], (key, val) => setEditData({ ...editData, [key]: val })))}
              {activeTab === 'service' && (
                <ZoneCenterPicker
                  latitude={editData.centerLat}
                  longitude={editData.centerLon}
                  radiusKm={editData.coverageRadius}
                  onChange={(latitude, longitude) => setEditData((prev) => ({
                    ...prev,
                    centerLat: latitude.toFixed(6),
                    centerLon: longitude.toFixed(6),
                  }))}
                />
              )}
              <button className="config-btn config-btn-save" style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', fontSize: 14 }} onClick={handleSaveEdit}>
                <FaSave /> Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== CREATE MODAL ===== */}
      {showFleetVehicleForm && (
        <div className="modal-overlay" onClick={() => {
          if (!savingFleetVehicle) {
            setShowFleetVehicleForm(false);
            setEditingFleetVehicleId(null);
          }
        }}>
          <div className="modal-content" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h3>{editingFleetVehicleId ? 'Edit Fleet Vehicle' : 'Register Fleet Vehicle'}</h3>
              <button className="modal-close" type="button" onClick={() => {
                setShowFleetVehicleForm(false);
                setEditingFleetVehicleId(null);
              }} disabled={savingFleetVehicle}><FaTimes /></button>
            </div>
            <form className="fleet-vehicle-form" onSubmit={saveFleetVehicle} style={{ display: 'grid', gap: 14 }}>
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>
                Register this physical vehicle once. Its service type controls which operations can assign it.
              </p>
              {fleetVehicleError && (
                <div role="alert" style={{ padding: 10, border: '1px solid #fecaca', borderRadius: 8, background: '#fef2f2', color: '#b91c1c' }}>
                  {fleetVehicleError}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <label className="config-field">
                  Service type
                  <select
                    required
                    value={fleetVehicle.serviceType}
                    onChange={(event) => {
                      const serviceType = event.target.value;
                      const categories = categoriesForService(serviceType);
                      const category = categories.find((item) => item.name === fleetVehicle.vehicleType) || categories[0];
                      setFleetVehicle((current) => ({
                        ...current,
                        serviceType,
                        vehicleType: category?.name || '',
                        capacity: Math.min(current.capacity, Number(category?.capacity?.passengers) || 30)
                      }));
                    }}
                  >
                    <option value="intra_city">Intra-city</option>
                    <option value="intercity">Intercity</option>
                    <option value="both">Both</option>
                  </select>
                </label>
                <label className="config-field">
                  Vehicle category
                  <select
                    required
                    value={fleetVehicle.vehicleType}
                    onChange={(event) => {
                      const category = fleetCategoryOptions.find((item) => item.name === event.target.value);
                      setFleetVehicle((current) => ({
                        ...current,
                        vehicleType: event.target.value,
                        capacity: Math.min(current.capacity, Number(category?.capacity?.passengers) || 30)
                      }));
                    }}
                  >
                    {fleetCategoryOptions.map((category) => (
                      <option key={category.name} value={category.name}>{category.displayName || category.name}</option>
                    ))}
                  </select>
                  <small>Only active categories for the selected service type are listed. Change Service type to see other eligible categories.</small>
                </label>
                {[
                  ['plateNumber', 'Plate number', 'e.g. 3-12345'],
                  ['make', 'Make', 'e.g. Toyota'],
                  ['model', 'Model', 'e.g. Coaster'],
                  ['color', 'Colour', 'e.g. White']
                ].map(([key, label, placeholder]) => (
                  <label className="config-field" key={key}>
                    {label}
                    <input
                      required
                      value={fleetVehicle[key]}
                      placeholder={placeholder}
                      onChange={(event) => setFleetVehicle((current) => ({ ...current, [key]: event.target.value }))}
                    />
                  </label>
                ))}
                <label className="config-field">
                  Manufacture year
                  <input
                    required
                    type="number"
                    min="2000"
                    max={new Date().getFullYear() + 1}
                    value={fleetVehicle.year}
                    onChange={(event) => setFleetVehicle((current) => ({ ...current, year: Number(event.target.value) }))}
                  />
                </label>
                <label className="config-field">
                  Passenger seat capacity
                  <input
                    required
                    type="number"
                    min="1"
                    max={Number(selectedFleetCategory?.capacity?.passengers) || 30}
                    value={fleetVehicle.capacity}
                    onChange={(event) => setFleetVehicle((current) => ({ ...current, capacity: Number(event.target.value) }))}
                  />
                  <small>Maximum {selectedFleetCategory?.capacity?.passengers || 30} seats for this category.</small>
                </label>
                <label className="config-field">
                  Assigned driver (optional)
                  <select value={fleetVehicle.driver} onChange={(event) => setFleetVehicle((current) => ({ ...current, driver: event.target.value }))}>
                    <option value="">Unassigned</option>
                    {drivers.map((driver) => (
                      <option key={driver._id} value={driver._id}>
                        {driver.user?.firstName || driver.firstName} {driver.user?.lastName || driver.lastName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="config-field" style={{ gridColumn: '1 / -1' }}>
                  Upload vehicle photo
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingFleetPhoto === 'new'}
                    onChange={(event) => uploadFleetVehiclePhoto(event)}
                  />
                  <small>Images are uploaded and attached to this vehicle. You can also enter direct image URLs below; product-page links are not image URLs.</small>
                </label>
                <label className="config-field" style={{ gridColumn: '1 / -1' }}>
                  Additional direct image URLs (optional; one URL per line)
                  <textarea
                    rows="3"
                    value={fleetVehicle.photosText}
                    onChange={(event) => setFleetVehicle((current) => ({ ...current, photosText: event.target.value }))}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn btn-ghost" type="button" onClick={() => {
                  setShowFleetVehicleForm(false);
                  setEditingFleetVehicleId(null);
                }} disabled={savingFleetVehicle}>Cancel</button>
                <button className="btn btn-primary" type="submit" disabled={savingFleetVehicle || uploadingFleetPhoto === 'new' || !fleetCategoryOptions.length}>
                  {savingFleetVehicle ? 'Saving…' : uploadingFleetPhoto === 'new' ? 'Uploading…' : (editingFleetVehicleId ? 'Save Changes' : 'Register Vehicle')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showCreateModal && (
        <div className="modal-overlay" onClick={() => setShowCreateModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Add {meta.label.replace(/s$/, '')}</h3>
              <button className="modal-close" onClick={() => setShowCreateModal(false)}><FaTimes /></button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {buildCreateFields(activeTab)
                .filter((field) => !(activeTab === 'service' && ['centerLon', 'centerLat'].includes(field.key)))
                .map(f => renderField(f, formData[f.key], (key, val) => setFormData({ ...formData, [key]: val })))}
              {activeTab === 'service' && (
                <ZoneCenterPicker
                  latitude={formData.centerLat}
                  longitude={formData.centerLon}
                  radiusKm={formData.coverageRadius}
                  onChange={(latitude, longitude) => setFormData((prev) => ({
                    ...prev,
                    centerLat: latitude.toFixed(6),
                    centerLon: longitude.toFixed(6),
                  }))}
                />
              )}
              <button className="config-btn config-btn-save" style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', fontSize: 14 }} onClick={handleCreate}>
                <FaPlus /> Create {meta.label.replace(/s$/, '')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== DELETE CONFIRMATION MODAL ===== */}
      {showDeleteModal && selectedItem && (
        <div className="modal-overlay" onClick={() => setShowDeleteModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{activeTab === 'api' ? 'Revoke API Key' : 'Delete Confirmation'}</h3>
              <button className="modal-close" onClick={() => setShowDeleteModal(false)}><FaTimes /></button>
            </div>
            <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 20 }}>
              {activeTab === 'api'
                ? `Are you sure you want to revoke key "${selectedItem.name}"? Webhooks and integrations using it will stop working.`
                : `Are you sure you want to delete "${selectedItem.name || selectedItem.displayName || selectedItem.title}"? This action cannot be undone.`}
            </p>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button className="config-btn config-btn-view" onClick={() => setShowDeleteModal(false)}>Cancel</button>
              <button className="config-btn config-btn-delete" onClick={handleDelete}>
                {activeTab === 'api' ? <><FaLock /> Revoke</> : <><FaTrash /> Delete</>}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ===== GENERATED API KEY MODAL ===== */}
      {generatedApiKey && (
        <div className="modal-overlay" onClick={() => setGeneratedApiKey(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3><FaKey /> API Key Created</h3>
              <button className="modal-close" onClick={() => setGeneratedApiKey(null)}><FaTimes /></button>
            </div>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
              Copy this key now. It will only be shown this once.
            </p>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              background: 'var(--bg-input, #f3f4f6)', border: '1px dashed var(--border-color, #d1d5db)',
              borderRadius: 8, padding: '12px 14px', marginBottom: 16, wordBreak: 'break-all'
            }}>
              <code style={{ fontSize: 13, flex: 1 }}>{generatedApiKey}</code>
              <button
                className="config-btn config-btn-view"
                onClick={() => { navigator.clipboard.writeText(generatedApiKey); toast.success('API key copied'); }}
                title="Copy"
              ><FaCopy /></button>
            </div>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
              <button className="config-btn config-btn-save" onClick={() => setGeneratedApiKey(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SystemConfiguration;