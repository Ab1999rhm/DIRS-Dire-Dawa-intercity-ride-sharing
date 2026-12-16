import React, { useState, useEffect } from 'react';
import { FaCheck, FaTimes, FaCar, FaStar, FaEye, FaFileImage, FaSearch, FaFilter } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { adminAPI } from '../../services/api';
import { EmptyStateIllustration } from '../../components/common/Backgrounds';
import Badge, { StatusBadge } from '../../components/common/Badge';
import { useToast } from '../../components/common/Toast';
import { formatRating, getRatingValue } from '../../utils/ratingDisplay';
import './Admin.css';

const REJECTION_REASONS = [
  'License is expired',
  'Blurry / unreadable photo',
  'Vehicle insurance expired',
  'Plate number mismatch',
  'Driver is below minimum age',
  'Invalid police clearance record',
  'Vehicle in poor condition',
  'Other (custom)',
];

const getDriverDocs = (driver) => {
  const isApproved = driver.verificationStatus === 'approved';
  const hasUrl = (val) => Boolean(val && val !== 'pending');
  return [
    { title: 'Driving License', fileIcon: '🪪', url: driver.licensePhoto },
    { title: 'National ID (FAN)', fileIcon: '🆔', url: driver.nationalIdPhoto },
    { title: 'Vehicle Libre (Bolo)', fileIcon: '📄', url: driver.documents?.librePhoto?.data },
    { title: 'Commercial Insurance', fileIcon: '📋', url: driver.documents?.insurancePhoto?.data },
    { title: 'Police Clearance', fileIcon: '🛡️', url: driver.documents?.policeClearancePhoto?.data },
    { title: 'Vehicle Photo', fileIcon: '🚗', url: driver.vehicle?.vehiclePhoto },
    { title: 'Vehicle Registration', fileIcon: '📑', url: driver.vehicle?.registrationPhoto },
    { title: 'Vehicle Insurance', fileIcon: '🧾', url: driver.vehicle?.insurancePhoto },
  ].map(doc => ({
    ...doc,
    status: isApproved && hasUrl(doc.url) ? 'verified' : hasUrl(doc.url) ? 'uploaded' : 'pending',
    url: hasUrl(doc.url) ? doc.url : null,
  }));
};

const hasRequiredDriverDocuments = (driver) => {
  const vehicles = driver.vehicles?.length ? driver.vehicles : [driver.vehicle].filter(Boolean);
  const hasApprovedVehicle = vehicles.some(vehicle => (
    vehicle.isActive
    && vehicle.status === 'active'
    && (vehicle.ownershipType !== 'third_party_owned' || vehicle.ownerVerificationStatus === 'verified')
    && vehicle.make
    && vehicle.model
    && vehicle.year
    && vehicle.color
    && vehicle.plateNumber
    && vehicle.capacity
    && (vehicle.vehicleType || vehicle.type)
  ));
  return getDriverDocs(driver).every(doc => doc.url)
    && Boolean(driver.licenseNumber && !driver.licenseNumber.startsWith('PENDING-'))
    && Boolean(driver.licenseExpiry)
    && Boolean(driver.nationalId || driver.user?.nationalId)
    && hasApprovedVehicle;
};

const AdminDrivers = () => {
  const { t } = useLanguage();
  const { user } = useAuth();
  const toast = useToast();
  const [drivers, setDrivers] = useState([]);
  const [driverStats, setDriverStats] = useState({ total: 0, pending: 0, approved: 0, rejected: 0, active: 0, suspended: 0, banned: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filterStatus, setFilterStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Document Inspection Drawer state
  const [inspectDriver, setInspectDriver] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetchDrivers('all');
  }, []);

  const handleFilterChange = (status) => {
    setFilterStatus(status);
    fetchDrivers(status);
  };

  const fetchDrivers = async (statusFilter) => {
    try {
      setLoading(true);
      const params = {};
      if (statusFilter && statusFilter !== 'all') params.status = statusFilter;
      const res = await adminAPI.drivers(params);
      const d = res.data; const list = (Array.isArray(d) ? d : (d?.data || d?.drivers || [])).map(d => ({
        ...d,
        firstName: d.firstName || d.user?.firstName || '',
        lastName: d.lastName || d.user?.lastName || '',
        phoneNumber: d.phoneNumber || d.user?.phoneNumber || '',
        email: d.email || d.user?.email || '',
        profilePhoto: d.profilePhoto || d.user?.profilePhoto || '',
        isOnline: d.isOnline || d.user?.isOnline || false,
      }));
      setDrivers(list);
      if (res.data.stats) setDriverStats(res.data.stats);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load drivers');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (driverId, action, reason) => {
    setSubmitting(true);
    try {
      await adminAPI.verifyDriver(driverId, action, reason);
      setDrivers(prev => prev.map(d =>
        d._id === driverId
          ? { ...d, verificationStatus: action === 'approve' ? 'approved' : 'rejected' }
          : d
      ));
      toast.success(`Driver ${action === 'approve' ? 'approved ✅' : `rejected — "${reason}"`}`);
      setInspectDriver(null);
    } catch (err) {
      toast.error(err.response?.data?.error || err.response?.data?.message || `Failed to ${action} driver`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveFromDrawer = () => handleVerify(inspectDriver._id, 'approve', '');
  const handleRejectFromDrawer = () => {
    const reason = rejectionReason === 'Other (custom)' ? customReason : rejectionReason;
    if (!reason) { toast.error('Please select a rejection reason'); return; }
    handleVerify(inspectDriver._id, 'reject', reason);
  };

  // Filtering
  const filtered = drivers.filter(d => {
    const matchStatus = filterStatus === 'all' || (d.verificationStatus || 'pending') === filterStatus;
    const q = searchQuery.toLowerCase();
    const matchSearch = !q ||
      `${d.firstName} ${d.lastName}`.toLowerCase().includes(q) ||
      d.phoneNumber?.includes(q) ||
      d.vehicle?.plateNumber?.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  if (loading) {
    return (
      <div className="admin-page">
        <div className="admin-logo-bar">
          <img src="/logo.svg?v=2" alt="DIRS" className="admin-logo" />
        </div>
        <div className="admin-header"><h1>{t('admin.drivers')}</h1></div>
        <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--text-muted)' }}>{t('common.loading')}</div>
      </div>
    );
  }

  return (
    <div className="admin-page">
      <div className="admin-logo-bar">
        <img src="/logo.svg?v=2" alt="DIRS" className="admin-logo" />
      </div>
      <div className="admin-header admin-animate-in">
        <h1>{t('admin.drivers')}</h1>
        <button className="btn btn-primary" onClick={() => fetchDrivers(filterStatus)} style={{ fontSize: 13 }}>{t('common.refresh') || '🔄 Refresh'}</button>
      </div>

      {error && <div className="error-banner" onClick={() => setError(null)}>{error}</div>}

      {/* Search & Filter Bar */}
      <div className="admin-animate-in-delay-1" style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200, display: 'flex', alignItems: 'center', gap: 8, background: 'var(--card)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '8px 12px' }}>
          <FaSearch style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder={t('admin.searchDrivers') || 'Search by name, phone, or plate...'}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{ border: 'none', outline: 'none', fontSize: 13, width: '100%' }}
          />
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {[
            { key: 'all', label: t('admin.all') || 'All', count: driverStats.total },
            { key: 'active', label: t('admin.active') || 'Active', count: driverStats.active },
            { key: 'pending', label: t('admin.pending') || 'Pending', count: driverStats.pending },
            { key: 'suspended', label: t('admin.suspended') || 'Suspended', count: driverStats.suspended },
            { key: 'banned', label: t('admin.banned') || 'Banned', count: driverStats.banned },
          ].map(tab => (
            <button
              key={tab.key}
              type="button"
              className={`btn btn-sm ${filterStatus === tab.key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => handleFilterChange(tab.key)}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <EmptyStateIllustration type="users" />
          <h3 style={{ marginTop: 16, color: 'var(--text-secondary)' }}>{t('admin.noDrivers') || 'No drivers found'}</h3>
          <p style={{ color: 'var(--text-muted)' }}>{t('admin.adjustSearch') || 'Try adjusting your search or filter'}</p>
        </div>
      ) : (
        <div className="drivers-grid admin-animate-in-delay-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
          {filtered.map((driver) => {
            const docs = getDriverDocs(driver);
            const reviewDocs = docs.filter(d => d.status === 'uploaded').length;
            const missingDocs = docs.filter(d => d.status === 'pending').length;
            const canApprove = hasRequiredDriverDocuments(driver);
            return (
              <div key={driver._id} className="driver-verification-card" style={{ background: 'var(--card)', borderRadius: 14, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.08)', border: '1px solid var(--border-light)' }}>
                {/* Driver Header */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                  <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'linear-gradient(135deg, var(--primary), #7c3aed)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 800, fontSize: 16, flexShrink: 0 }}>
                    {driver.firstName?.[0]}{driver.lastName?.[0]}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>{driver.firstName} {driver.lastName}</h4>
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>{driver.phoneNumber}</p>
                    <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                      {driver.nationalId || driver.user?.nationalId ? `FAN: ${driver.nationalId || driver.user?.nationalId}` : 'No FAN number'}
                    </p>
                  </div>
                  <StatusBadge status={driver.verificationStatus || 'pending'} />
                </div>

                {/* Vehicle Info */}
                {driver.vehicle && (
                  <div style={{ marginBottom: 12, padding: '10px 12px', background: 'var(--bg-secondary)', borderRadius: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <FaCar style={{ color: 'var(--primary)', fontSize: 12 }} />
                      <strong style={{ fontSize: 12, color: 'var(--text-primary)' }}>{driver.vehicle.make} {driver.vehicle.model} — {driver.vehicle.plateNumber}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--text-muted)' }}>
                      <span>Year: {driver.vehicle.year}</span>
                      <span>Color: {driver.vehicle.color}</span>
                      <span>Type: {driver.vehicle.type}</span>
                    </div>
                  </div>
                )}

                {/* Document Status Mini-Badges */}
                <div style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>{t('admin.documents') || 'Documents'}</span>
                    {reviewDocs > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--warning-bg, #fef3c7)', color: 'var(--warning-text, #92400e)', padding: '1px 6px', borderRadius: 10 }}>
                        {reviewDocs} {t('admin.pendingReview') || 'Pending Review'}
                      </span>
                    )}
                    {missingDocs > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--danger-bg, #fee2e2)', color: 'var(--danger-text, #b91c1c)', padding: '1px 6px', borderRadius: 10 }}>
                        {missingDocs} Missing
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {docs.map((doc, idx) => (
                      <span key={idx} style={{
                        fontSize: 10, padding: '2px 7px', borderRadius: 20, fontWeight: 600,
                        background: doc.status === 'verified' ? 'var(--success-bg, #dcfce7)' : 'var(--warning-bg, #fef3c7)',
                        color: doc.status === 'verified' ? 'var(--success-text, #15803d)' : 'var(--warning-text, #b45309)'
                      }}>
                        {doc.fileIcon} {doc.title}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Rating & Trips */}
                <div style={{ display: 'flex', gap: 16, marginBottom: 14, fontSize: 12, color: 'var(--text-muted)' }}>
                  <span>{getRatingValue(driver) !== null && <FaStar style={{ color: 'var(--warning, #f59e0b)' }} />} {formatRating(driver)}</span>
                  <span>🚗 {driver.totalTrips || 0} trips</span>
                </div>

                {/* Actions */}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    style={{ flex: 1, padding: '8px', background: 'var(--bg-info, #eff6ff)', color: 'var(--primary)', border: '1px solid var(--border-info, #bfdbfe)', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
                    onClick={() => { setInspectDriver(driver); setRejectionReason(''); setCustomReason(''); }}
                  >
                    <FaFileImage /> {t('admin.inspectDocs') || 'Inspect Docs'}
                  </button>
                  {(driver.verificationStatus === 'pending' || !driver.verificationStatus) && (
                    <>
                      <button
                        type="button"
                        className="btn btn-success btn-sm"
                        style={{ flex: 1 }}
                        disabled={!canApprove}
                        title={!canApprove ? 'All required documents and vehicle details must be submitted before approval.' : undefined}
                        onClick={() => handleVerify(driver._id, 'approve', '')}
                      >
                        <FaCheck /> {t('admin.approve') || 'Approve'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => { setInspectDriver(driver); setRejectionReason('License is expired'); }}
                      >
                        <FaTimes /> {t('admin.reject') || 'Reject'}
                      </button>
                    </>
                  )}
                </div>
                {!canApprove && (driver.verificationStatus === 'pending' || !driver.verificationStatus) && (
                  <p style={{ margin: '8px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                    All required documents and vehicle details must be submitted before approval.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Document Inspection Drawer / Modal */}
      {inspectDriver && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', animation: 'fadeIn 0.2s ease' }} onClick={() => setInspectDriver(null)}>
          <div
            style={{ background: 'var(--card)', width: '100%', maxWidth: 600, borderRadius: '20px 20px 0 0', padding: 24, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 -8px 40px rgba(0,0,0,0.2)', animation: 'slideUp 0.3s ease' }}
            onClick={e => e.stopPropagation()}
          >
            {/* Drawer Handle */}
            <div style={{ width: 40, height: 4, background: 'var(--border-light)', borderRadius: 2, margin: '0 auto 20px' }} />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('admin.documentInspection') || '📋 Document Inspection'}</h3>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>{inspectDriver.firstName} {inspectDriver.lastName} · {inspectDriver.phoneNumber} · FAN: {inspectDriver.nationalId || inspectDriver.user?.nationalId || '—'}</p>
              </div>
              <StatusBadge status={inspectDriver.verificationStatus || 'pending'} />
            </div>

            {/* Documents Grid with Real Uploaded Image Display */}
            {(() => {
              const docList = [
                { key: 'licensePhoto', title: 'Driving License', fileIcon: '🪪', url: inspectDriver.licensePhoto },
                { key: 'nationalIdPhoto', title: 'National ID (FAN)', fileIcon: '🆔', url: inspectDriver.nationalIdPhoto },
                { key: 'librePhoto', title: 'Vehicle Libre (Bolo)', fileIcon: '📄', url: inspectDriver.documents?.librePhoto?.data },
                { key: 'insurancePhoto', title: 'Commercial Insurance', fileIcon: '📋', url: inspectDriver.documents?.insurancePhoto?.data },
                { key: 'policeClearancePhoto', title: 'Police Clearance', fileIcon: '🛡️', url: inspectDriver.documents?.policeClearancePhoto?.data },
                { key: 'vehiclePhoto', title: 'Vehicle Photo', fileIcon: '🚗', url: inspectDriver.vehicle?.vehiclePhoto },
                { key: 'registrationPhoto', title: 'Vehicle Registration', fileIcon: '📑', url: inspectDriver.vehicle?.registrationPhoto },
                { key: 'vehicleInsurancePhoto', title: 'Vehicle Insurance', fileIcon: '🧾', url: inspectDriver.vehicle?.insurancePhoto }
              ];

              return (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12, marginBottom: 20 }}>
                  {docList.map(item => {
                    const hasImage = Boolean(item.url && item.url !== 'pending');
                    const status = inspectDriver.verificationStatus === 'approved' && hasImage ? 'verified' : hasImage ? 'uploaded' : 'pending';

                    return (
                      <div key={item.key} style={{
                        border: `2px solid ${status === 'verified' ? 'var(--success, #86efac)' : hasImage ? 'var(--primary, #93c5fd)' : 'var(--warning, #fde68a)'}`,
                        borderRadius: 12,
                        padding: 14,
                        background: status === 'verified' ? 'var(--success-bg, #f0fdf4)' : hasImage ? 'var(--bg-info, #eff6ff)' : 'var(--warning-bg, #fffbeb)'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                          <span style={{ fontSize: 22 }}>{item.fileIcon}</span>
                          <span style={{
                            fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20,
                            background: status === 'verified' ? 'var(--success-bg, #dcfce7)' : 'var(--warning-bg, #fef3c7)',
                            color: status === 'verified' ? 'var(--success-text, #15803d)' : 'var(--warning-text, #b45309)'
                          }}>
                            {status === 'verified' ? (t('admin.verified') || '✅ VERIFIED') : hasImage ? (t('admin.uploadedReview') || '⏳ UPLOADED — REVIEW') : (t('admin.notUploaded') || '⚠️ NOT UPLOADED')}
                          </span>
                        </div>

                        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>{item.title}</div>

                        {/* Real Uploaded Photo Thumbnail */}
                        {hasImage ? (
                          <div style={{ borderRadius: 8, overflow: 'hidden', height: 120, background: 'var(--border-light)', margin: '8px 0', border: '1px solid var(--border-light)' }}>
                            <img src={item.url} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          </div>
                        ) : (
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic', margin: '8px 0' }}>{t('admin.noImage') || 'No image file attached'}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Rejection Reason Selector */}
            {(inspectDriver.verificationStatus === 'pending' || !inspectDriver.verificationStatus) && (
              <div style={{ background: 'var(--warning-bg, #fef9f0)', border: '1px solid var(--warning, #fde68a)', borderRadius: 12, padding: 16, marginBottom: 20 }}>
                <h4 style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 700, color: 'var(--warning-text, #92400e)' }}>{t('admin.rejectionReason') || '⚠️ Rejection Reason (required if rejecting)'}</h4>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: rejectionReason === 'Other (custom)' ? 10 : 0 }}>
                  {REJECTION_REASONS.map(reason => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setRejectionReason(reason)}
                      style={{
                        padding: '4px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                        background: rejectionReason === reason ? 'var(--danger)' : 'var(--card)',
                        color: rejectionReason === reason ? 'white' : 'var(--text-primary)',
                        border: `1px solid ${rejectionReason === reason ? 'var(--danger)' : 'var(--border-light)'}`
                      }}
                    >
                      {reason}
                    </button>
                  ))}
                </div>
                {rejectionReason === 'Other (custom)' && (
                  <input
                    type="text"
                    placeholder={t('admin.customReason') || 'Type custom rejection reason...'}
                    value={customReason}
                    onChange={e => setCustomReason(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border-light)', fontSize: 13, marginTop: 8 }}
                  />
                )}
              </div>
            )}

            {/* Drawer Action Buttons */}
            {(inspectDriver.verificationStatus === 'pending' || !inspectDriver.verificationStatus) && (
              <>
                {!hasRequiredDriverDocuments(inspectDriver) && (
                  <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                    Approval is disabled until all required documents and vehicle details are submitted.
                  </p>
                )}
                <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  disabled={submitting || !hasRequiredDriverDocuments(inspectDriver)}
                  onClick={handleApproveFromDrawer}
                  title={!hasRequiredDriverDocuments(inspectDriver) ? 'All required documents and vehicle details must be submitted before approval.' : undefined}
                  style={{ flex: 1, padding: '12px', background: 'var(--success, #16a34a)', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
                >
                  ✅ {submitting ? (t('admin.approving') || 'Approving...') : (t('admin.approveDriver') || 'Approve Driver')}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleRejectFromDrawer}
                  style={{ flex: 1, padding: '12px', background: 'var(--danger, #dc2626)', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
                >
                  ❌ {submitting ? (t('admin.rejecting') || 'Rejecting...') : (t('admin.rejectWithReason') || 'Reject with Reason')}
                </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDrivers;
