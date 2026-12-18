import React, { useState, useEffect, useRef } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { vehiclesAPI, documentsAPI } from '../../services/api';
import { uploadToCloudinary } from '../../services/cloudinary';
import { Card, Button, Input, Select } from '../../components/common';
import { FaCar, FaEdit, FaCheck, FaTimes, FaFileUpload, FaFileImage, FaShieldAlt, FaPlus, FaHandshake } from 'react-icons/fa';
import { useToast } from '../../components/common/Toast';
import { isValidEthiopianPhoneNumber, normalizeEthiopianPhoneNumber, sanitizeEthiopianPhoneInput } from '../../utils/ethiopianPhone';
import './Driver.css';

const DRIVER_VEHICLE_ICONS = {
  car: '🚗', minivan: '🚐', minibus: '🚌', bajaj: '🛺', bus: '🚌'
};

const DRIVER_VEHICLE_LABELS = {
  car: 'Car', minivan: 'Minivan', minibus: 'Minibus', bajaj: 'Bajaj', bus: 'Bus'
};

const DriverVehicle = () => {
  const { t } = useLanguage();
  const { user } = useAuth();
  const toast = useToast();

  const [vehicles, setVehicles] = useState([]);
  const [vehicleAssignments, setVehicleAssignments] = useState([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [editingVehicleId, setEditingVehicleId] = useState(null);
  const [vehicleCategories, setVehicleCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [showAssignmentForm, setShowAssignmentForm] = useState(false);
  const [assignmentDraft, setAssignmentDraft] = useState({
    plateNumber: '',
    ownershipType: 'third_party_owned',
    ownerFullName: '',
    ownerPhoneNumber: '',
    ownerNationalId: '',
    ownerNationalIdPhotoUrl: '',
    authorizationLetterPhotoUrl: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [documents, setDocuments] = useState({
    vehiclePhoto: null,
    registrationPhoto: null,
    insurancePhoto: null,
    authorizationLetterPhoto: null,
    ownerNationalIdPhoto: null
  });
  const [uploading, setUploading] = useState(null);

  const fileRefs = {
    vehiclePhoto: useRef(null),
    registrationPhoto: useRef(null),
    insurancePhoto: useRef(null),
    authorizationLetterPhoto: useRef(null),
    ownerNationalIdPhoto: useRef(null)
  };

  const [formData, setFormData] = useState({
    make: '', model: '', year: '', plateNumber: '', color: '', vehicleType: 'car',
    capacity: 4, serviceType: user?.serviceType || 'both', registrationExpiry: '', insuranceExpiry: '',
    ownershipType: 'self_owned', ownerFullName: '', ownerPhoneNumber: '', ownerNationalId: '',
    authorizationLetterPhotoUrl: ''
  });

  const vehicle = vehicles.find((item) => item._id === selectedVehicleId)
    || vehicles.find((item) => item.isActive && item.status !== 'inactive')
    || vehicles[0]
    || null;
  const categoriesForService = (serviceType) => vehicleCategories.filter((category) => (
    category.isActive !== false
    && (category.serviceType === 'both' || category.serviceType === serviceType)
  ));
  const vehicleTypes = vehicleCategories.filter((category) => category.isActive !== false).map((category) => ({
    value: category.name,
    label: category.displayName || category.name
  }));

  useEffect(() => {
    fetchVehicles();
    fetchVehicleAssignments();
    vehiclesAPI.getCategories()
      .then((res) => setVehicleCategories(res.data?.categories || []))
      .catch((err) => setError(err.response?.data?.error || 'Failed to load vehicle categories'));
  }, []);

  useEffect(() => {
    setDocuments({
      vehiclePhoto: vehicle?.vehiclePhoto || null,
      registrationPhoto: vehicle?.registrationPhoto || null,
      insurancePhoto: vehicle?.insurancePhoto || null,
      authorizationLetterPhoto: vehicle?.authorizationLetterPhoto || null,
      ownerNationalIdPhoto: vehicle?.ownerNationalIdPhoto || null
    });
  }, [vehicle?._id, vehicle?.vehiclePhoto, vehicle?.registrationPhoto, vehicle?.insurancePhoto, vehicle?.authorizationLetterPhoto, vehicle?.ownerNationalIdPhoto]);

  const fetchVehicles = async (preferredId = null) => {
    try {
      setLoading(true);
      const res = await vehiclesAPI.getMy();
      const vehicleList = res.data?.vehicles || [res.data?.vehicle].filter(Boolean);
      setVehicles(vehicleList);
      setSelectedVehicleId((current) => (
        vehicleList.some((item) => item._id === preferredId) ? preferredId
          : vehicleList.some((item) => item._id === current) ? current
            : vehicleList.find((item) => item.isActive && item.status !== 'inactive')?._id
              || vehicleList[0]?._id
              || null
      ));
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || 'Failed to load vehicles');
    } finally {
      setLoading(false);
    }
  };

  const fetchVehicleAssignments = async () => {
    try {
      const res = await vehiclesAPI.getMyAssignments();
      setVehicleAssignments(res.data?.assignments || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load vehicle assignment requests');
    }
  };

  const startAddVehicle = () => {
    const serviceType = user?.serviceType || 'both';
    const category = categoriesForService(serviceType)[0] || vehicleCategories.find((item) => item.isActive !== false);
    setSelectedVehicleId(null);
    setEditingVehicleId(null);
    setFormData({
      make: '',
      model: '',
      year: '',
      plateNumber: '',
      color: '',
      vehicleType: category?.name || '',
      capacity: Number(category?.capacity?.passengers) || 4,
      serviceType,
      registrationExpiry: '',
      insuranceExpiry: '',
      ownershipType: 'self_owned',
      ownerFullName: '',
      ownerPhoneNumber: '',
      ownerNationalId: '',
      authorizationLetterPhotoUrl: ''
    });
    setIsEditing(true);
  };

  const startEditVehicle = (item) => {
    setSelectedVehicleId(item._id);
    setEditingVehicleId(item._id);
    setFormData({
      make: item.make || '',
      model: item.model || '',
      year: item.year || '',
      plateNumber: item.plateNumber || '',
      color: item.color || '',
      vehicleType: item.vehicleType || 'car',
      capacity: item.capacity || 4,
      serviceType: item.serviceType || 'both',
      registrationExpiry: item.registrationExpiry ? item.registrationExpiry.split('T')[0] : '',
      insuranceExpiry: item.insuranceExpiry ? item.insuranceExpiry.split('T')[0] : '',
      ownershipType: item.ownershipType || 'self_owned',
      ownerFullName: item.ownerFullName || '',
      ownerPhoneNumber: normalizeEthiopianPhoneNumber(item.ownerPhoneNumber),
      ownerNationalId: item.ownerNationalId || '',
      authorizationLetterPhotoUrl: item.authorizationLetterPhoto || ''
    });
    setIsEditing(true);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'ownerPhoneNumber') {
      setFormData((previous) => ({
        ...previous,
        ownerPhoneNumber: sanitizeEthiopianPhoneInput(value)
      }));
      return;
    }
    if (name === 'ownerNationalId') {
      setFormData((previous) => ({ ...previous, ownerNationalId: value.replace(/\D/g, '').slice(0, 16) }));
      return;
    }
    if (name === 'serviceType') {
      const categories = categoriesForService(value);
      const category = categories.find((item) => item.name === formData.vehicleType) || categories[0];
      setFormData((previous) => ({
        ...previous,
        serviceType: value,
        vehicleType: category?.name || '',
        capacity: Math.min(Number(previous.capacity) || 1, Number(category?.capacity?.passengers) || 30)
      }));
      return;
    }
    if (name === 'vehicleType') {
      const category = vehicleCategories.find((item) => item.name === value);
      setFormData((previous) => ({
        ...previous,
        vehicleType: value,
        serviceType: category?.serviceType === 'both' ? previous.serviceType : category?.serviceType || previous.serviceType,
        capacity: category?.capacity?.passengers || previous.capacity
      }));
      return;
    }
    setFormData({ ...formData, [name]: value });
  };

  const handleFileUpload = async (docKey) => {
    if (!vehicle?._id) {
      toast.error('Save the vehicle before uploading its documents');
      return;
    }
    const file = fileRefs[docKey]?.current?.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image size must be under 5MB');
      return;
    }

    try {
      setUploading(docKey);
      const url = await uploadToCloudinary(file, 'dirs-documents');
      const urlField = docKey + 'Url';
      await documentsAPI.uploadVehicle({ [urlField]: url }, vehicle._id);
      setDocuments(prev => ({ ...prev, [docKey]: url }));
      setVehicles((current) => current.map((item) => (
        item._id === vehicle._id ? { ...item, [docKey]: url } : item
      )));
      toast.success('Document uploaded successfully');
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Upload failed');
    } finally {
      setUploading(null);
    }
  };

  const handleFormAuthLetterUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image size must be under 5MB');
      return;
    }
    try {
      setUploading('formAuthorizationLetterPhoto');
      const url = await uploadToCloudinary(file, 'dirs-documents');
      setFormData((previous) => ({ ...previous, authorizationLetterPhotoUrl: url }));
      toast.success('Owner Authorization Letter uploaded');
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Upload failed');
    } finally {
      setUploading(null);
    }
  };

  const handleAssignmentDocumentUpload = async (key, e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image size must be under 5MB');
      return;
    }
    try {
      setUploading(key);
      const url = await uploadToCloudinary(file, 'dirs-documents');
      setAssignmentDraft(previous => ({ ...previous, [`${key}Url`]: url }));
      toast.success(key === 'ownerNationalIdPhoto' ? 'Owner ID uploaded' : 'Authorization letter uploaded');
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Upload failed');
    } finally {
      setUploading(null);
      e.target.value = '';
    }
  };

  const handleRequestAssignment = async (e) => {
    e.preventDefault();
    if (!assignmentDraft.plateNumber.trim()) {
      setError('Enter the registered vehicle plate number');
      return;
    }
    if (assignmentDraft.ownershipType === 'third_party_owned') {
      if (!assignmentDraft.ownerFullName.trim() || !isValidEthiopianPhoneNumber(assignmentDraft.ownerPhoneNumber)) {
        setError('Enter the third-party owner name and a valid phone number');
        return;
      }
      if (!/^\d{16}$/.test(assignmentDraft.ownerNationalId.trim())) {
        setError("Enter the owner's 16-digit Fayda ID");
        return;
      }
      if (!assignmentDraft.ownerNationalIdPhotoUrl || !assignmentDraft.authorizationLetterPhotoUrl) {
        setError("Upload the owner's Fayda ID and signed authorization letter");
        return;
      }
    }
    try {
      setSubmitting(true);
      setError(null);
      await vehiclesAPI.requestAssignment({
        ...assignmentDraft,
        plateNumber: assignmentDraft.plateNumber.trim(),
        ownerPhoneNumber: assignmentDraft.ownerPhoneNumber.trim(),
        ownerNationalId: assignmentDraft.ownerNationalId.trim()
      });
      setAssignmentDraft({
        plateNumber: '',
        ownershipType: 'third_party_owned',
        ownerFullName: '',
        ownerPhoneNumber: '',
        ownerNationalId: '',
        ownerNationalIdPhotoUrl: '',
        authorizationLetterPhotoUrl: ''
      });
      setShowAssignmentForm(false);
      await fetchVehicleAssignments();
      toast.success('Vehicle assignment request submitted for admin review');
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || 'Failed to request vehicle assignment');
    } finally {
      setSubmitting(false);
    }
  };

  const updateAssignmentDraft = (name, value) => {
    setAssignmentDraft(previous => ({
      ...previous,
      [name]: name === 'ownerPhoneNumber'
        ? sanitizeEthiopianPhoneInput(value)
        : name === 'ownerNationalId'
          ? value.replace(/\D/g, '').slice(0, 16)
          : value
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const wasEditing = Boolean(editingVehicleId);
    if (formData.ownershipType === 'third_party_owned') {
      if (!formData.ownerFullName.trim()) {
        setError('Vehicle owner full name is required');
        return;
      }
      if (!isValidEthiopianPhoneNumber(formData.ownerPhoneNumber)) {
        setError('Enter a valid 10-digit Ethiopian phone number for the vehicle owner');
        return;
      }
      if (!/^\d{16}$/.test(formData.ownerNationalId.trim())) {
        setError('Enter the vehicle owner\'s 16-digit Fayda ID');
        return;
      }
    }
    try {
      setSubmitting(true);
      setError(null);
      const payload = {
        ...formData,
        ownerFullName: formData.ownershipType === 'third_party_owned' ? formData.ownerFullName.trim() : undefined,
        ownerPhoneNumber: formData.ownershipType === 'third_party_owned' ? formData.ownerPhoneNumber.trim() : undefined,
        ownerNationalId: formData.ownershipType === 'third_party_owned' ? formData.ownerNationalId.trim() : undefined,
        authorizationLetterPhotoUrl: formData.ownershipType === 'third_party_owned' && formData.authorizationLetterPhotoUrl
          ? formData.authorizationLetterPhotoUrl
          : undefined,
        year: Number(formData.year),
        capacity: Number(formData.capacity)
      };
      const response = editingVehicleId
        ? await vehiclesAPI.updateMine(editingVehicleId, payload)
        : await vehiclesAPI.register(payload);
      const savedVehicle = response.data?.vehicle;
      const savedVehicleId = savedVehicle?._id;
      setIsEditing(false);
      setEditingVehicleId(null);
      await fetchVehicles(savedVehicleId);
      const pendingApproval = !savedVehicle?.isActive || savedVehicle?.status === 'inactive';
      toast.success(
        pendingApproval
          ? (wasEditing
            ? 'Vehicle updated and submitted for admin approval.'
            : 'Vehicle submitted. An admin must activate it before it can receive rides.')
          : 'Vehicle updated successfully!'
      );
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || 'Failed to save vehicle');
    } finally {
      setSubmitting(false);
    }
  };

  const getTypeIcon = (type) => {
    return DRIVER_VEHICLE_ICONS[type] || '🚗';
  };

  const getTypeLabel = (type) => {
    return vehicleCategories.find((category) => category.name === type)?.displayName
      || DRIVER_VEHICLE_LABELS[type]
      || type
      || 'Unknown';
  };

  if (loading) {
    return (
      <div className="driver-page">
        <h1 className="page-title">{t('driver.vehicle')}</h1>
        <div className="skeleton-card" />
      </div>
    );
  }

  return (
    <div className="driver-page">
      <h1 className="page-title">{t('driver.vehicle')}</h1>

      {error && <div className="error-banner" onClick={() => setError(null)}>{error}</div>}

      {vehicles.length > 0 && !isEditing && (
        <Card padding="lg" className="driver-vehicle-list-card">
          <div className="driver-vehicle-list-header">
            <div>
              <h2 className="section-title" style={{ margin: 0 }}>My Vehicles <span className="driver-vehicle-count">{vehicles.length}</span></h2>
              <p>Manage the vehicles assigned to your driver account.</p>
            </div>
            <div className="driver-vehicle-list-actions">
              <Button onClick={() => setShowAssignmentForm(value => !value)} icon={<FaHandshake />}>
                Request Existing Vehicle
              </Button>
              <Button onClick={startAddVehicle} icon={<FaPlus />}>Add Vehicle</Button>
            </div>
          </div>
          <div className="driver-vehicle-list">
            {vehicles.map((item) => (
              <div
                key={item._id}
                className={`driver-vehicle-list-item${selectedVehicleId === item._id ? ' is-selected' : ''}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: 12,
                  border: `1px solid ${selectedVehicleId === item._id ? 'var(--primary, #2563eb)' : 'var(--border-light, #e2e8f0)'}`,
                  borderRadius: 10
                }}
              >
                <button
                  type="button"
                  onClick={() => setSelectedVehicleId(item._id)}
                  className="driver-vehicle-select"
                  aria-pressed={selectedVehicleId === item._id}
                >
                  <span className="driver-vehicle-list-name">{item.make} {item.model}</span>
                  <span className="driver-vehicle-list-meta">
                    {item.plateNumber} <span aria-hidden="true">·</span> {getTypeLabel(item.vehicleType)} <span aria-hidden="true">·</span> {item.serviceType?.replace('_', '-') || 'both'}
                  </span>
                  <span className={`driver-vehicle-list-status${item.isActive && item.status !== 'inactive' ? ' is-approved' : ' is-pending'}`}>
                    {item.isActive && item.status !== 'inactive' ? 'Approved · Active' : 'Pending Admin Approval'}
                  </span>
                </button>
                <Button variant="ghost" size="sm" onClick={() => startEditVehicle(item)} icon={<FaEdit />}>
                  {t('common.edit')}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {showAssignmentForm && !isEditing && (
        <Card padding="lg">
          <h2 className="section-title">Request an Existing Vehicle</h2>
          <p style={{ color: 'var(--text-muted)' }}>
            Enter the plate number of an already registered car. Do not register the same car again.
          </p>
          <form onSubmit={handleRequestAssignment}>
            <div className="form-grid">
              <Input
                label="Registered Plate Number"
                name="plateNumber"
                value={assignmentDraft.plateNumber}
                onChange={(event) => updateAssignmentDraft('plateNumber', event.target.value)}
                required
              />
              <Select
                label="Ownership"
                name="ownershipType"
                value={assignmentDraft.ownershipType}
                onChange={(event) => updateAssignmentDraft('ownershipType', event.target.value)}
                options={[
                  { value: 'self_owned', label: 'I own this car' },
                  { value: 'third_party_owned', label: 'Someone else owns this car' }
                ]}
                required
              />
              {assignmentDraft.ownershipType === 'third_party_owned' && (
                <>
                  <Input
                    label="Owner Full Name"
                    name="ownerFullName"
                    value={assignmentDraft.ownerFullName}
                    onChange={(event) => updateAssignmentDraft('ownerFullName', event.target.value)}
                    required
                  />
                  <Input
                    label="Owner Phone Number"
                    name="ownerPhoneNumber"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={assignmentDraft.ownerPhoneNumber}
                    onChange={(event) => updateAssignmentDraft('ownerPhoneNumber', event.target.value)}
                    required
                  />
                  <Input
                    label="Owner Fayda ID (16 digits)"
                    name="ownerNationalId"
                    maxLength={16}
                    value={assignmentDraft.ownerNationalId}
                    onChange={(event) => updateAssignmentDraft('ownerNationalId', event.target.value)}
                    required
                  />
                  <label>
                    Owner Fayda ID document
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(event) => handleAssignmentDocumentUpload('ownerNationalIdPhoto', event)}
                      disabled={uploading === 'ownerNationalIdPhoto'}
                      required={!assignmentDraft.ownerNationalIdPhotoUrl}
                    />
                    {assignmentDraft.ownerNationalIdPhotoUrl && <span> ID document uploaded</span>}
                  </label>
                  <label>
                    Signed authorization letter for this driver and car
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(event) => handleAssignmentDocumentUpload('authorizationLetterPhoto', event)}
                      disabled={uploading === 'authorizationLetterPhoto'}
                      required={!assignmentDraft.authorizationLetterPhotoUrl}
                    />
                    {assignmentDraft.authorizationLetterPhotoUrl && <span> Authorization uploaded</span>}
                  </label>
                </>
              )}
            </div>
            <div className="form-actions">
              <Button type="button" variant="ghost" onClick={() => setShowAssignmentForm(false)}>Cancel</Button>
              <Button type="submit" loading={submitting}>Submit Assignment Request</Button>
            </div>
          </form>
        </Card>
      )}

      {vehicleAssignments.length > 0 && !isEditing && (
        <Card padding="lg">
          <h2 className="section-title">Vehicle Assignment Requests and History</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            {vehicleAssignments.map((assignment) => (
              <div key={assignment._id} style={{ border: '1px solid var(--border-light, #e2e8f0)', borderRadius: 10, padding: 12 }}>
                <strong>{assignment.vehicle?.make} {assignment.vehicle?.model} · {assignment.vehicle?.plateNumber}</strong>
                <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 4 }}>
                  Status: {assignment.status.replace(/_/g, ' ')}
                  {assignment.rejectionReason ? ` · Reason: ${assignment.rejectionReason}` : ''}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!vehicles.length && !isEditing ? (
        <Card padding="lg">
          <div className="empty-vehicle">
            <FaCar size={48} color="var(--text-muted)" />
            <h3>{t('driver.noVehicle')}</h3>
            <p>{t('driver.registerVehicle')}</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Button onClick={() => setShowAssignmentForm(true)} icon={<FaHandshake />}>Request Existing Vehicle</Button>
              <Button onClick={startAddVehicle} icon={<FaPlus />}>{t('driver.addVehicle')}</Button>
            </div>
          </div>
        </Card>
      ) : isEditing ? (
        <Card padding="lg" className="driver-vehicle-form-card">
          <div className="driver-vehicle-form-header">
            <span className="driver-vehicle-form-icon"><FaCar /></span>
            <div>
              <span className="driver-vehicle-form-eyebrow">{editingVehicleId ? 'Vehicle details' : 'Get started'}</span>
              <h2 className="section-title">{editingVehicleId ? t('driver.editVehicle') : t('driver.addVehicle')}</h2>
              <p>{editingVehicleId ? 'Keep your vehicle information and documents up to date.' : 'Add your vehicle information so it can be reviewed and assigned to trips.'}</p>
            </div>
          </div>
          <form onSubmit={handleSubmit}>
            <div className="form-grid">
              <Input
                label={t('vehicle.make')}
                name="make"
                value={formData.make}
                onChange={handleChange}
                placeholder="Toyota"
                required
              />
              <Input
                label={t('vehicle.model')}
                name="model"
                value={formData.model}
                onChange={handleChange}
                placeholder="Corolla"
                required
              />
              <Input
                label={t('vehicle.year')}
                name="year"
                type="number"
                value={formData.year}
                onChange={handleChange}
                placeholder="2020"
                required
              />
              <Input
                label={t('vehicle.plateNumber')}
                name="plateNumber"
                value={formData.plateNumber}
                onChange={handleChange}
                placeholder="AA-12345"
                required
              />
              <Input
                label={t('vehicle.color')}
                name="color"
                value={formData.color}
                onChange={handleChange}
                placeholder="White"
                required
              />
              <Select
                label="Service type"
                name="serviceType"
                value={formData.serviceType}
                onChange={handleChange}
                options={[
                  { value: 'intra_city', label: 'In-city' },
                  { value: 'intercity', label: 'Intercity' },
                  { value: 'both', label: 'Both' }
                ]}
                required
              />
              <Select
                label={t('vehicle.type')}
                name="vehicleType"
                value={formData.vehicleType}
                onChange={handleChange}
                options={vehicleTypes}
                required
              />
              <Input
                label={t('vehicle.capacity') || 'Seating Capacity'}
                name="capacity"
                type="number"
                value={formData.capacity}
                onChange={handleChange}
                placeholder="4"
                min="1"
                max={vehicleCategories.find((category) => category.name === formData.vehicleType)?.capacity?.passengers || 30}
                required
              />
              <Input
                label={t('vehicle.registrationExpiry') || 'Registration Expiry'}
                name="registrationExpiry"
                type="date"
                value={formData.registrationExpiry}
                onChange={handleChange}
                required
              />
              <Input
                label="Insurance Expiry"
                name="insuranceExpiry"
                type="date"
                value={formData.insuranceExpiry}
                onChange={handleChange}
                required
              />
              <Select
                label="Vehicle Ownership"
                name="ownershipType"
                value={formData.ownershipType}
                onChange={handleChange}
                options={[
                  { value: 'self_owned', label: 'I am the owner (Self-owned)' },
                  { value: 'third_party_owned', label: 'Owned by someone else (Authorized driver)' }
                ]}
                required
              />
              {formData.ownershipType === 'third_party_owned' && (
                <>
                  <Input
                    label="Owner Full Name"
                    name="ownerFullName"
                    value={formData.ownerFullName}
                    onChange={handleChange}
                    placeholder="Abebe Bikila"
                    required
                  />
                  <Input
                    label="Owner Phone Number"
                    name="ownerPhoneNumber"
                    value={formData.ownerPhoneNumber}
                    onChange={handleChange}
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    placeholder="0911223344"
                    required
                  />
                  <Input
                    label="Owner Fayda ID (16 digits)"
                    name="ownerNationalId"
                    value={formData.ownerNationalId}
                    onChange={handleChange}
                    placeholder="1234567890123456"
                    maxLength={16}
                    required
                  />
                  <div style={{ gridColumn: '1 / -1', padding: '12px', borderRadius: 10, border: '1px solid var(--border-light, #e2e8f0)', background: 'var(--bg, #f8fafc)' }}>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                      Owner Authorization Letter (Signed consent / Power of attorney)
                    </label>
                    <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--text-muted, #64748b)' }}>
                      Upload a photo of the signed letter or rental agreement from the vehicle owner allowing you to drive this car.
                    </p>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFormAuthLetterUpload}
                      disabled={uploading === 'formAuthorizationLetterPhoto'}
                    />
                    {uploading === 'formAuthorizationLetterPhoto' && (
                      <div style={{ fontSize: 12, color: '#2563eb', marginTop: 6 }}>Uploading authorization letter...</div>
                    )}
                    {formData.authorizationLetterPhotoUrl && (
                      <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10 }}>
                        <img
                          src={formData.authorizationLetterPhotoUrl}
                          alt="Owner Authorization Letter"
                          style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }}
                        />
                        <span style={{ fontSize: 12, fontWeight: 600, color: '#15803d' }}>Authorization letter attached</span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="form-actions">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setIsEditing(false);
                  setEditingVehicleId(null);
                }}
                icon={<FaTimes />}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                loading={submitting}
                icon={<FaCheck />}
              >
                {t('common.save')}
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card padding="lg" className="driver-vehicle-detail-card">
          <div className="vehicle-detail-row">
            <span className="vehicle-detail-icon">{getTypeIcon(vehicle.vehicleType)}</span>
            <div className="vehicle-detail-heading">
              <h4 className="vehicle-detail-title">{vehicle.make} {vehicle.model}</h4>
              <p className="vehicle-detail-meta">{vehicle.year} <span>·</span> {vehicle.color} <span>·</span> {vehicle.serviceType?.replace('_', '-') || 'both'}</p>
            </div>
            <span className={`vehicle-detail-status${vehicle.isActive && vehicle.status !== 'inactive' ? ' is-approved' : ' is-pending'}`}>
              {vehicle.isActive && vehicle.status !== 'inactive' ? 'Approved · Active' : 'Pending Admin Approval'}
            </span>
          </div>

          <div className="vehicle-info-grid">
            <div className="vehicle-info-item">
              <span className="info-label">{t('vehicle.plateNumber')}</span>
              <span className="info-value driver-vehicle-info-value">{vehicle.plateNumber}</span>
            </div>
            <div className="vehicle-info-item">
              <span className="info-label">{t('vehicle.type')}</span>
              <span className="info-value driver-vehicle-info-value">{getTypeLabel(vehicle.vehicleType)}</span>
            </div>
            <div className="vehicle-info-item driver-vehicle-ownership">
              <span className="info-label">Ownership</span>
              {vehicle.ownershipType === 'third_party_owned' ? (
                <div className="driver-vehicle-owner">
                  <strong>{vehicle.ownerFullName || 'Third-party owner'}</strong>
                  <div className="driver-vehicle-owner-meta">
                    {vehicle.ownerPhoneNumber && <span>{vehicle.ownerPhoneNumber}</span>}
                    {vehicle.ownerNationalId && <span>Fayda ID: {vehicle.ownerNationalId}</span>}
                  </div>
                  <span className="driver-vehicle-owner-review">
                    Owner review: {(vehicle.ownerVerificationStatus || 'pending').replace(/_/g, ' ')}
                  </span>
                </div>
              ) : (
                <span className="info-value driver-vehicle-info-value">Self-owned by driver</span>
              )}
            </div>
          </div>

          {vehicle.ownershipType === 'third_party_owned' && (
            !documents.registrationPhoto
            || !documents.ownerNationalIdPhoto
            || !documents.authorizationLetterPhoto
          ) && (
            <div style={{
              marginTop: 14,
              padding: '10px 14px',
              borderRadius: 10,
              background: '#fffbeb',
              border: '1px solid #fcd34d',
              color: '#92400e',
              fontSize: 13
            }}>
              Third-party vehicle: an admin must review the owner's Fayda ID document, <strong>Registration / Libre</strong>, and signed <strong>Owner Authorization Letter</strong> before approving the vehicle.
            </div>
          )}

          {/* Document Upload Section */}
          <div style={{ marginTop: '24px', paddingTop: '20px', borderTop: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 'bold', margin: 0, color: 'var(--text, #1e293b)' }}>
                  {t('driver.vehicleDocuments') || 'Vehicle Documents'}
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>
                  {t('driver.uploadDocsDesc') || 'Upload photos of your vehicle registration (Libre), insurance, vehicle, and owner authorization letter if applicable'}
                </p>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              {[
                { key: 'vehiclePhoto', title: t('driver.vehiclePhoto') || 'Vehicle Photo' },
                { key: 'registrationPhoto', title: t('driver.registration') || 'Registration / Libre' },
                { key: 'insurancePhoto', title: t('driver.insurance') || 'Insurance' },
                ...(vehicle.ownershipType === 'third_party_owned'
                  ? [
                    { key: 'ownerNationalIdPhoto', title: 'Owner Fayda ID document' },
                    { key: 'authorizationLetterPhoto', title: 'Owner Authorization Letter' }
                  ]
                  : [])
              ].map(({ key, title }) => {
                const hasImage = Boolean(documents[key]);
                return (
                  <div key={key} className="vehicle-doc-card" style={{
                    background: 'var(--card, #fff)',
                    border: `2px solid ${hasImage ? '#93c5fd' : 'var(--border-light, #e2e8f0)'}`,
                    borderRadius: '12px',
                    padding: '14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                    transition: 'all 0.2s ease'
                  }}>
                    <strong style={{ fontSize: '13px', color: 'var(--text, #1e293b)', display: 'block', marginBottom: '8px' }}>{title}</strong>

                    {hasImage && (
                      <div style={{ marginBottom: '10px', borderRadius: '8px', overflow: 'hidden', height: '110px', background: '#f1f5f9', border: '1px solid #cbd5e1' }}>
                        <img src={documents[key]} alt={title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </div>
                    )}

                    <input
                      type="file"
                      accept="image/*"
                      ref={fileRefs[key]}
                      style={{ display: 'none' }}
                      onChange={() => handleFileUpload(key)}
                    />
                    <button
                      type="button"
                      onClick={() => fileRefs[key].current?.click()}
                      disabled={uploading === key}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '8px 12px',
                        background: hasImage ? '#f1f5f9' : '#eff6ff',
                        color: '#2563eb',
                        border: '1px solid #bfdbfe',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontWeight: 'bold',
                        cursor: uploading === key ? 'wait' : 'pointer',
                        textAlign: 'center',
                        width: '100%',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      <FaFileUpload /> {uploading === key ? 'Uploading...' : hasImage ? 'Replace' : 'Upload'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
};

export default DriverVehicle;
