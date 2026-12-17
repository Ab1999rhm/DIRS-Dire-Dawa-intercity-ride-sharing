import React, { useState, useEffect, useCallback } from 'react';
import {
  FaCar, FaUserCheck, FaUserTimes, FaFileAlt, FaStar, FaMoneyBillWave,
  FaSearch, FaFilter, FaEye, FaCheckCircle, FaTimesCircle, FaClock,
  FaExclamationTriangle, FaBan, FaWallet, FaChartLine, FaIdCard, FaCarSide,
  FaDownload, FaBell, FaComment, FaExclamationCircle, FaBoxOpen,
  FaHandshake, FaEnvelope, FaUserShield, FaCalendarAlt, FaToggleOn,
  FaToggleOff, FaRedo, FaLock, FaUnlock, FaTrash, FaBullhorn, FaPaperPlane,
  FaMapMarkerAlt, FaListUl, FaChartBar, FaUsers, FaSync, FaCog, FaEdit,
  FaReply, FaCheck, FaTimes, FaInfoCircle, FaFileExport,
  FaHistory, FaExchangeAlt, FaUserClock, FaFlag, FaBolt, FaFire,
  FaChartArea, FaClipboardList, FaUserGraduate, FaShieldAlt, FaFileImage
} from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { adminAPI, notificationsAPI, vehiclesAPI } from '../../services/api';
import { useToast } from '../../components/common/Toast';
import { getRatingValue } from '../../utils/ratingDisplay';
import { getAdminNotificationCounts } from '../../utils/adminNotificationCounts';
import './Admin.css';

const getAddisDateOnly = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const getExpiryStatus = (value) => {
  if (!value) return { status: 'missing', label: 'Not provided' };
  const parsedDate = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsedDate.getTime())) return { status: 'invalid', label: 'Invalid date' };
  const date = parsedDate.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { status: 'invalid', label: 'Invalid date' };

  const daysUntilExpiry = (
    new Date(`${date}T00:00:00Z`).getTime()
    - new Date(`${getAddisDateOnly()}T00:00:00Z`).getTime()
  ) / 86400000;
  const formattedDate = (() => {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString();
  })();

  if (daysUntilExpiry < 0) return { status: 'expired', label: `Expired ${formattedDate}` };
  if (daysUntilExpiry <= 30) return { status: 'expiring', label: `Expiring soon · ${formattedDate}` };
  return { status: 'valid', label: `Valid until ${formattedDate}` };
};

const getVehicleExpiryIssue = (vehicle) => {
  const registration = getExpiryStatus(vehicle.registrationExpiry);
  if (registration.status === 'missing' || registration.status === 'invalid') {
    return 'Registration expiry date is required before approval';
  }
  if (registration.status === 'expired') return 'Vehicle registration has expired';

  const insurance = getExpiryStatus(vehicle.insuranceExpiry);
  if (insurance.status === 'missing' || insurance.status === 'invalid') {
    return 'Insurance expiry date is required before approval';
  }
  if (insurance.status === 'expired') return 'Vehicle insurance has expired';
  return null;
};

const maskFaydaId = (value) => {
  if (!value) return '—';
  const id = String(value);
  return `${'*'.repeat(Math.max(0, id.length - 4))}${id.slice(-4)}`;
};

const parseVehicleSeatLayout = (value) => {
  const rows = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!rows.length) return [];
  return rows.flatMap((line, rowIndex) => {
    const sides = line.split('|');
    if (sides.length > 2) throw new Error(`Row ${rowIndex + 1} can contain only one aisle separator`);
    const leftSeats = sides[0].split(/[\s,]+/).filter(Boolean);
    const rightSeats = sides.length === 2 ? sides[1].split(/[\s,]+/).filter(Boolean) : [];
    if (!leftSeats.length && !rightSeats.length) throw new Error(`Enter seats for row ${rowIndex + 1}`);
    return [
      ...leftSeats.map((seatId, index) => ({ seatId, row: rowIndex + 1, column: index + 1 })),
      ...rightSeats.map((seatId, index) => ({
        seatId,
        row: rowIndex + 1,
        column: leftSeats.length + index + 2
      }))
    ];
  });
};

const formatVehicleSeatLayout = (layout = []) => {
  if (!Array.isArray(layout) || !layout.length) return '';
  const rows = new Map();
  layout.forEach(seat => {
    if (!rows.has(seat.row)) rows.set(seat.row, []);
    rows.get(seat.row).push(seat);
  });
  return [...rows.entries()]
    .sort(([firstRow], [secondRow]) => firstRow - secondRow)
    .map(([, seats]) => {
      const orderedSeats = seats.slice().sort((first, second) => first.column - second.column);
      const aisleIndex = orderedSeats.findIndex((seat, index) => (
        index > 0 && seat.column > orderedSeats[index - 1].column + 1
      ));
      if (aisleIndex === -1) return orderedSeats.map(seat => seat.seatId).join(' ');
      return `${orderedSeats.slice(0, aisleIndex).map(seat => seat.seatId).join(' ')} | ${orderedSeats.slice(aisleIndex).map(seat => seat.seatId).join(' ')}`;
    })
    .join('\n');
};

const getDriverApprovalIssue = (driver) => {
  const vehicles = driver.vehicles?.length ? driver.vehicles : [driver.vehicle].filter(Boolean);
  const hasApprovedVehicle = vehicles.some((vehicle) => (
    vehicle.isActive
    && vehicle.status === 'active'
    && (vehicle.ownershipType !== 'third_party_owned' || vehicle.ownerVerificationStatus === 'verified')
    && !getVehicleExpiryIssue(vehicle)
    && vehicle.vehicleType
    && vehicle.make
    && vehicle.model
    && vehicle.year
    && vehicle.color
    && vehicle.plateNumber
    && vehicle.capacity
    && vehicle.vehiclePhoto
    && (vehicle.registrationPhoto || driver.documents?.librePhoto?.data)
    && vehicle.insurancePhoto
  ));
  if (!hasApprovedVehicle) {
    return 'At least one fully documented, active vehicle with current expiry dates and verified third-party ownership is required.';
  }

  const requiredDriverDocuments = [
    driver.licensePhoto,
    driver.nationalIdPhoto,
    driver.documents?.librePhoto?.data,
    driver.documents?.insurancePhoto?.data,
    driver.documents?.policeClearancePhoto?.data
  ];
  if (
    requiredDriverDocuments.some((document) => !document || document === 'pending')
    || !driver.licenseNumber
    || driver.licenseNumber.startsWith('PENDING-')
    || !driver.licenseExpiry
    || !driver.nationalId
  ) {
    return 'Required driver identity documents and license details are incomplete.';
  }
  return null;
};

const DriverManagement = () => {
  const { t } = useLanguage();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('approvals');
  const [driverWithdrawals, setDriverWithdrawals] = useState([]);
  const [driverWithdrawalsLoading, setDriverWithdrawalsLoading] = useState(false);
  const [drivers, setDrivers] = useState([]);
  const [selectedDriver, setSelectedDriver] = useState(null);
  const [backgroundCheckStatus, setBackgroundCheckStatus] = useState('pending');
  const [safetyTrainingCompleted, setSafetyTrainingCompleted] = useState(false);
  const [safetyReviewSaving, setSafetyReviewSaving] = useState(false);
  const [filterStatus, setFilterStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showDetailModal, setShowDetailModal] = useState(false);
  const [detailTab, setDetailTab] = useState('overview');
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [showWarnModal, setShowWarnModal] = useState(false);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showBanModal, setShowBanModal] = useState(false);
  const [showAnnouncementModal, setShowAnnouncementModal] = useState(false);
  const [showDisputeModal, setShowDisputeModal] = useState(false);

  const [messageText, setMessageText] = useState('');
  const [warnReason, setWarnReason] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [banReason, setBanReason] = useState('');
  const [announcementText, setAnnouncementText] = useState('');
  const [announcementTarget, setAnnouncementTarget] = useState('all');
  const [disputeResolution, setDisputeResolution] = useState('');

  const [disputes, setDisputes] = useState([]);
  const [lostItems, setLostItems] = useState([]);
  const [issues, setIssues] = useState([]);
  const [driverHeatmap, setDriverHeatmap] = useState(null);
  const [driverRetention, setDriverRetention] = useState(null);
  const [peakHours, setPeakHours] = useState(null);
  const [fareAdjustment, setFareAdjustment] = useState(0);
  const [selectedDriverTrips, setSelectedDriverTrips] = useState([]);
  const [showTripsModal, setShowTripsModal] = useState(false);
  const [fleetVehicles, setFleetVehicles] = useState([]);
  const [vehicleAssignments, setVehicleAssignments] = useState([]);
  const [revealedOwnerIds, setRevealedOwnerIds] = useState({});
  const [seatLayoutDrafts, setSeatLayoutDrafts] = useState({});
  const [approvalDataErrors, setApprovalDataErrors] = useState({});
  const [tabNotificationCounts, setTabNotificationCounts] = useState({});

  useEffect(() => {
    let active = true;
    const fetchTabNotifications = async () => {
      try {
        const response = await notificationsAPI.get({ unreadOnly: true, limit: 100 });
        const notifications = response.data?.notifications || [];
        if (active) setTabNotificationCounts(getAdminNotificationCounts(notifications));
      } catch (error) {
        console.error('Failed to load admin tab notification counts:', error);
      }
    };

    fetchTabNotifications();
    const interval = setInterval(fetchTabNotifications, 15000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const fetchFleetVehicles = useCallback(async () => {
    try {
      const res = await vehiclesAPI.adminList({});
      setFleetVehicles(res.data?.vehicles || []);
      setApprovalDataErrors((current) => ({ ...current, vehicles: null }));
    } catch (err) {
      console.error('Failed to fetch driver vehicles for review:', err);
      setFleetVehicles([]);
      setApprovalDataErrors((current) => ({
        ...current,
        vehicles: err.response?.data?.error || 'Failed to load vehicle review data'
      }));
    }
  }, []);
  const fetchVehicleAssignments = useCallback(async () => {
    try {
      const res = await vehiclesAPI.adminListAssignments({});
      setVehicleAssignments(res.data?.assignments || []);
      setApprovalDataErrors((current) => ({ ...current, assignments: null }));
    } catch (err) {
      console.error('Failed to fetch vehicle assignments:', err);
      setVehicleAssignments([]);
      setApprovalDataErrors((current) => ({
        ...current,
        assignments: err.response?.data?.error || 'Failed to load vehicle assignment review data'
      }));
    }
  }, []);

  useEffect(() => {
    fetchDrivers();
    fetchFleetVehicles();
    fetchVehicleAssignments();
    fetchDisputes();
    fetchLostItems();
    fetchDriverIssues();
    fetchDriverAnalytics();
    fetchDriverWithdrawals();
  }, [fetchFleetVehicles, fetchVehicleAssignments]);

  const fetchDriverWithdrawals = async (status = 'pending') => {
    try {
      setDriverWithdrawalsLoading(true);
      const res = await adminAPI.getWithdrawals({ status, role: 'driver', limit: 100 });
      const d = res.data;
      const all = Array.isArray(d) ? d : (d?.withdrawals || []);
      setDriverWithdrawals(all.filter(w => w.driver));
    } catch (err) {
      setDriverWithdrawals([]);
    } finally {
      setDriverWithdrawalsLoading(false);
    }
  };

  const handleApproveDriverWithdrawal = async (wd) => {
    if (!window.confirm(`Send ETB ${(wd.amount || 0).toLocaleString()} to this driver's saved payout account via Chapa?`)) return;
    try {
      await adminAPI.approveWithdrawal(wd._id, 'Approved by admin');
      toast.success('Withdrawal approved');
      fetchDriverWithdrawals();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to approve');
    }
  };

  const handleRejectDriverWithdrawal = async (wd) => {
    const reason = window.prompt('Rejection reason:', 'Insufficient funds');
    if (reason === null) return;
    try {
      await adminAPI.rejectWithdrawal(wd._id, reason || 'Rejected by admin');
      toast.success('Withdrawal rejected and funds refunded');
      fetchDriverWithdrawals();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to reject');
    }
  };

  const fetchDrivers = async () => {
    try {
      const res = await adminAPI.drivers();
      const d = res.data;
      const list = (Array.isArray(d) ? d : (d?.data || d?.drivers || [])).map(driver => {
        let status = 'pending';
        if (driver.isBanned) status = 'banned';
        else if (driver.isSuspended) status = 'suspended';
        else if (driver.verificationStatus === 'approved') status = 'active';
        else if (driver.verificationStatus === 'rejected') status = 'banned';
        else status = 'pending';
        return { ...driver, status };
      });
      setDrivers(list);
      setApprovalDataErrors((current) => ({ ...current, drivers: null }));
    } catch (err) {
      console.error('Failed to fetch drivers:', err);
      setDrivers([]);
      setApprovalDataErrors((current) => ({
        ...current,
        drivers: err.response?.data?.error || 'Failed to load driver approval data'
      }));
    } finally {
      setLoading(false);
    }
  };

  const fetchDisputes = async () => {
    try {
      const res = await adminAPI.getDisputes();
      setDisputes(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to fetch disputes:', err);
    }
  };

  const fetchLostItems = async () => {
    try {
      const res = await adminAPI.getLostItems();
      setLostItems(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to fetch lost items:', err);
    }
  };

  const fetchDriverIssues = async () => {
    try {
      const res = await adminAPI.getDriverIssues();
      setIssues(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to fetch driver issues:', err);
    }
  };

  const fetchDriverAnalytics = async () => {
    try {
      const [heatmapRes, retentionRes, peakHoursRes] = await Promise.all([
        adminAPI.getDriverActivityHeatmap(),
        adminAPI.getDriverRetention(),
        adminAPI.getPeakHours()
      ]);
      setDriverHeatmap(heatmapRes.data);
      setDriverRetention(retentionRes.data);
      setPeakHours(peakHoursRes.data);
    } catch (err) {
      console.error('Failed to fetch driver analytics:', err);
    }
  };

  const fetchDriverTrips = async (driverId) => {
    try {
      const res = await adminAPI.getDriverPerformance(driverId);
      setSelectedDriverTrips(Array.isArray(res.data?.trips) ? res.data.trips : []);
    } catch (err) {
      console.error('Failed to fetch driver trips:', err);
      setSelectedDriverTrips([]);
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'active': return '#10b981';
      case 'pending': return '#f59e0b';
      case 'suspended': return '#ef4444';
      case 'banned': return '#7f1d1d';
      case 'inactive': return '#6b7280';
      default: return '#3b82f6';
    }
  };

  const getStatusBg = (status) => {
    switch (status) {
      case 'active': return '#dcfce7';
      case 'pending': return '#fef3c7';
      case 'suspended': return '#fef2f2';
      case 'banned': return '#7f1d1d15';
      case 'inactive': return '#f3f4f6';
      default: return '#eff6ff';
    }
  };

  const getDocStatusColor = (s) => {
    if (s === 'verified' || s === 'approved') return '#10b981';
    if (s === 'expired' || s === 'rejected') return '#ef4444';
    return '#f59e0b';
  };

  const filteredDrivers = drivers.filter(d => {
    const matchStatus = filterStatus === 'all' || d.status === filterStatus;
    const firstName = d.user?.firstName || d.firstName || '';
    const lastName = d.user?.lastName || d.lastName || '';
    const name = `${firstName} ${lastName}`.trim();
    const phone = d.user?.phoneNumber || d.phoneNumber || '';
    const matchSearch = name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      phone.includes(searchQuery) ||
      (d.vehicle?.plateNumber || '').toLowerCase().includes(searchQuery.toLowerCase());
    return matchStatus && matchSearch;
  });

  const activeCount = drivers.filter(d => d.status === 'active').length;
  const pendingCount = drivers.filter(d => d.status === 'pending').length;
  const suspendedCount = drivers.filter(d => d.status === 'suspended').length;
  const bannedCount = drivers.filter(d => d.status === 'banned').length;
  const getDriverRating = (d) => {
    return getRatingValue(d);
  };
  const ratedDrivers = drivers.filter((driver) => getDriverRating(driver) !== null);
  const avgRating = ratedDrivers.length
    ? (ratedDrivers.reduce((total, driver) => total + getDriverRating(driver), 0) / ratedDrivers.length).toFixed(1)
    : 'No ratings yet';
  const totalTrips = drivers.reduce((a, d) => a + (d.totalTrips || 0), 0);
  const totalRevenue = drivers.reduce((a, d) => a + (d.totalEarnings || 0), 0);

  const handleApprove = async (id) => {
    try {
      await adminAPI.approveDriver(id);
      toast.success('Driver approved');
      fetchDrivers();
      if (selectedDriver?._id === id) {
        setSelectedDriver(prev => ({ ...prev, verificationStatus: 'approved' }));
      }
    } catch (err) {
      console.error('Failed to approve driver:', err);
      toast.error(err.response?.data?.error || 'Failed to approve driver');
    }
  };
  const handleReject = async (id, reason) => {
    try {
      await adminAPI.rejectDriver(id, reason);
      toast.success('Driver rejected');
      fetchDrivers();
      if (selectedDriver?._id === id) {
        setSelectedDriver(prev => ({ ...prev, verificationStatus: 'rejected' }));
      }
    } catch (err) {
      console.error('Failed to reject driver:', err);
      toast.error('Failed to reject driver');
    }
  };
  const handleReactivate = async (id) => {
    try {
      await adminAPI.reactivateDriver(id);
      toast.success('Driver reactivated');
      fetchDrivers();
    } catch (err) {
      console.error('Failed to reactivate driver:', err);
      toast.error('Failed to reactivate driver');
    }
  };
  const handleSuspend = async (id, reason) => {
    try {
      await adminAPI.suspendDriver(id, reason);
      toast.success('Driver suspended');
      fetchDrivers();
      setShowSuspendModal(false); setSuspendReason('');
    } catch (err) {
      console.error('Failed to suspend driver:', err);
      toast.error('Failed to suspend driver');
    }
  };
  const handleBan = async (id, reason) => {
    try {
      await adminAPI.banDriver(id, reason);
      toast.success('Driver permanently banned');
      fetchDrivers();
      setShowBanModal(false); setBanReason('');
    } catch (err) {
      console.error('Failed to ban driver:', err);
      toast.error('Failed to ban driver');
    }
  };
  const handleSendMessage = async (id) => {
    try {
      await adminAPI.sendDriverMessage(id, messageText);
      toast.success('Message sent to driver');
      setShowMessageModal(false); setMessageText('');
    } catch (err) {
      console.error('Failed to send message:', err);
      toast.error('Failed to send message');
    }
  };
  const handleWarn = async (id) => {
    try {
      await adminAPI.issueDriverWarning(id, warnReason);
      toast.success('Warning issued to driver');
      fetchDrivers();
      setShowWarnModal(false); setWarnReason('');
    } catch (err) {
      console.error('Failed to issue warning:', err);
      toast.error('Failed to issue warning');
    }
  };
  const handleSendAnnouncement = async () => {
    try {
      await adminAPI.sendDriverAnnouncement({ message: announcementText, target: announcementTarget });
      toast.success(`Announcement sent to ${announcementTarget === 'all' ? 'all drivers' : announcementTarget}`);
      setShowAnnouncementModal(false); setAnnouncementText('');
    } catch (err) {
      console.error('Failed to send announcement:', err);
      toast.error('Failed to send announcement');
    }
  };
  const handleResolveDispute = async (id) => {
    try {
      await adminAPI.resolveDispute(id, disputeResolution, fareAdjustment);
      toast.success('Dispute resolved');
      fetchDisputes();
      setShowDisputeModal(false); setDisputeResolution(''); setFareAdjustment(0);
    } catch (err) {
      console.error('Failed to resolve dispute:', err);
      toast.error('Failed to resolve dispute');
    }
  };
  const handleResolveLostItem = async (id) => {
    try {
      await adminAPI.resolveLostItem(id, 'returned');
      toast.success('Lost item marked as returned');
      fetchLostItems();
    } catch (err) {
      console.error('Failed to resolve lost item:', err);
      toast.error('Failed to resolve lost item');
    }
  };
  const handleResolveIssue = async (id) => {
    try {
      await adminAPI.resolveDriverIssue(id, 'Resolved by admin');
      toast.success('Issue resolved');
      fetchDriverIssues();
    } catch (err) {
      console.error('Failed to resolve issue:', err);
      toast.error('Failed to resolve issue');
    }
  };

  const handleRequestResubmit = async (id, docType) => {
    try {
      await adminAPI.requestDocumentResubmit(id, docType);
      toast.success(`Requested ${docType} resubmission from driver`);
    } catch (err) {
      console.error('Failed to request resubmit:', err);
      toast.error('Failed to request document resubmission');
    }
  };

  const handleSaveSafetyChecks = async () => {
    if (!selectedDriver) return;
    setSafetyReviewSaving(true);
    try {
      const response = await adminAPI.updateDriverSafetyChecks(selectedDriver._id, {
        backgroundCheckStatus,
        safetyTrainingCompleted
      });
      const updatedDriver = response.data.driver;
      const safetyFields = {
        backgroundCheckStatus: updatedDriver.backgroundCheckStatus,
        backgroundCheckDate: updatedDriver.backgroundCheckDate,
        backgroundCheckReviewedBy: updatedDriver.backgroundCheckReviewedBy,
        backgroundCheckReviewedAt: updatedDriver.backgroundCheckReviewedAt,
        safetyTrainingCompleted: updatedDriver.safetyTrainingCompleted,
        safetyTrainingDate: updatedDriver.safetyTrainingDate,
        safetyTrainingVerifiedBy: updatedDriver.safetyTrainingVerifiedBy,
        safetyTrainingReviewedAt: updatedDriver.safetyTrainingReviewedAt
      };
      setSelectedDriver(current => current ? { ...current, ...safetyFields } : current);
      setDrivers(current => current.map(driver => (
        driver._id === selectedDriver._id ? { ...driver, ...safetyFields } : driver
      )));
      toast.success('Driver safety checks updated');
    } catch (error) {
      console.error('Failed to update driver safety checks:', error);
      toast.error(error.response?.data?.error || 'Failed to update safety checks');
    } finally {
      setSafetyReviewSaving(false);
    }
  };

  const handleViewTrips = async (driverId) => {
    await fetchDriverTrips(driverId);
    setShowTripsModal(true);
  };

  const openDetail = (driver, tab = 'overview') => {
    setSelectedDriver(driver);
    setBackgroundCheckStatus(driver.backgroundCheckStatus || 'pending');
    setSafetyTrainingCompleted(Boolean(driver.safetyTrainingCompleted));
    setDetailTab(tab);
    setShowDetailModal(true);
  };

  const exportCSV = () => {
    const headers = ['Name', 'Phone', 'Vehicle', 'Status', 'Rating', 'Total Trips', 'Total Earnings', 'Commission', 'Joined'];
    const rows = filteredDrivers.map(d => [
      `${d.user?.firstName || d.firstName} ${d.user?.lastName || d.lastName}`, d.user?.phoneNumber || d.phoneNumber, `${d.vehicle?.make || ''} ${d.vehicle?.model || ''}`, d.status, d.rating || 0, d.totalTrips || 0, d.totalEarnings || 0, d.commissionPaid || 0, d.createdAt || ''
    ]);
    const csv = [headers, ...rows].map(r => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'drivers_export.csv'; a.click();
    URL.revokeObjectURL(url);
    toast.success('Driver data exported');
  };

  if (loading) {
    return (
      <div className="admin-page admin-management driver-management">
        <div className="admin-logo-bar" style={{ height: 48, borderRadius: 12, marginBottom: 16, background: 'linear-gradient(90deg, #f3f4f6 25%, #e5e7eb 50%, #f3f4f6 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.5s infinite' }} />
        <div className="admin-header" style={{ marginBottom: 16 }}>
          <div className="admin-header-left">
            <div className="admin-greeting admin-skeleton" style={{ width: 220, height: 24, borderRadius: 6 }} />
            <div className="admin-role-badge admin-skeleton" style={{ width: 160, height: 20, borderRadius: 10, marginTop: 6 }} />
          </div>
          <div className="admin-header-actions">
            <div className="admin-skeleton" style={{ width: 36, height: 36, borderRadius: 8 }} />
            <div className="admin-skeleton" style={{ width: 36, height: 36, borderRadius: 8 }} />
            <div className="admin-skeleton" style={{ width: 36, height: 36, borderRadius: 8 }} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
          {[1,2,3,4,5,6,7].map(i => (
            <div key={i} className="admin-skeleton" style={{ height: 90, borderRadius: 12 }} />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
          {[1,2,3,4,5,6,7].map(i => (
            <div key={i} className="admin-skeleton" style={{ width: 80, height: 32, borderRadius: 16 }} />
          ))}
        </div>
        <div className="admin-skeleton" style={{ height: 44, borderRadius: 12, marginBottom: 12 }} />
        <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
          {[1,2,3,4,5].map(i => (
            <div key={i} className="admin-skeleton" style={{ width: 70, height: 28, borderRadius: 14 }} />
          ))}
        </div>
        {[1,2,3,4,5].map(i => (
          <div key={i} className="admin-skeleton" style={{ height: 110, borderRadius: 12, marginBottom: 8 }} />
        ))}
      </div>
    );
  }

  const pendingProfileDrivers = drivers.filter((d) => {
    const pending = d.user?.pendingProfileUpdate;
    return pending?.status === 'pending'
      && Boolean(pending.nationalId || pending.firstName || pending.lastName || pending.email || pending.requestedAt);
  });
  const driverVehicles = fleetVehicles.filter((vehicle) => Boolean(vehicle.driver));
  const pendingApprovalVehicles = driverVehicles.filter(v => (
    !v.isActive
    || v.status === 'inactive'
    || (v.ownershipType === 'third_party_owned' && v.ownerVerificationStatus !== 'verified')
    || Boolean(getVehicleExpiryIssue(v))
  ));
  const pendingApprovalDrivers = drivers.filter((driver) => (
    driver.verificationStatus === 'pending'
    || driver.verificationStatus === 'under_review'
  ));
  const pendingAssignmentReviews = vehicleAssignments.filter(assignment => (
    ['pending_owner_review', 'pending_admin_review'].includes(assignment.status)
  ));
  const pendingApprovalCount = pendingApprovalDrivers.length
    + pendingApprovalVehicles.length
    + pendingAssignmentReviews.length;
  const openSupportCount = disputes.filter(dispute => dispute.status !== 'resolved').length
    + lostItems.filter(item => item.status !== 'returned').length
    + issues.filter(issue => issue.status !== 'resolved').length;
  const getTabCount = (id, pendingCountForTab = 0) => Math.max(
    pendingCountForTab,
    tabNotificationCounts[id] || 0
  );

  const handleReviewDriverProfile = async (driver, decision) => {
    const targetUserId = driver.user?._id || driver.user?.id;
    if (!targetUserId) return;
    let reason = '';
    if (decision === 'reject') {
      reason = window.prompt('Reason for rejecting this profile change:', 'Fayda ID or profile details could not be verified');
      if (reason === null) return;
    }
    try {
      await adminAPI.reviewPassengerProfile(targetUserId, decision, reason);
      toast.success(decision === 'approve' ? 'Driver profile change approved' : 'Driver profile change rejected');
      fetchDrivers();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to review driver profile change');
    }
  };

  const handleUpdateVehicleApproval = async (vehicle, nextStatus) => {
    try {
      await vehiclesAPI.adminUpdate(vehicle._id, {
        status: nextStatus,
        isActive: nextStatus === 'active'
      });
      toast.success(nextStatus === 'active' ? 'Vehicle approved for service' : 'Vehicle set inactive');
      await fetchFleetVehicles();
      await fetchVehicleAssignments();
      fetchDrivers();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update vehicle approval');
    }
  };

  const handleSaveVehicleSeatLayout = async (vehicle) => {
    try {
      const seatLayout = parseVehicleSeatLayout(
        seatLayoutDrafts[vehicle._id] ?? formatVehicleSeatLayout(vehicle.seatLayout)
      );
      if (seatLayout.length && seatLayout.length !== Number(vehicle.capacity)) {
        toast.error(`Enter exactly ${vehicle.capacity} seat codes, or leave the map blank to use automatic numbering.`);
        return;
      }
      await vehiclesAPI.adminUpdate(vehicle._id, { seatLayout });
      toast.success(seatLayout.length
        ? 'Seat map saved for future trips'
        : 'Automatic seat layout enabled for future trips');
      await fetchFleetVehicles();
    } catch (error) {
      toast.error(error.response?.data?.error || error.message || 'Failed to save vehicle seat layout');
    }
  };

  const handleReviewVehicleOwner = async (vehicle, action) => {
    let reason = '';
    if (action === 'reject') {
      reason = window.prompt('Reason for rejecting owner verification:');
      if (reason === null) return;
    }
    try {
      await vehiclesAPI.reviewOwner(vehicle._id, action, reason);
      toast.success(action === 'verify' ? 'Vehicle owner verified' : 'Owner verification rejected');
      await fetchFleetVehicles();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to review vehicle owner');
    }
  };

  const handleReviewVehicleAssignment = async (assignment, action) => {
    let reason = '';
    if (action === 'reject') {
      reason = window.prompt('Reason for rejecting this vehicle assignment:');
      if (reason === null) return;
    }
    try {
      await vehiclesAPI.reviewAssignment(assignment._id, action, reason);
      toast.success(
        action === 'verify_owner'
          ? 'Assignment owner verified; request is ready for final review'
          : action === 'approve'
            ? 'Vehicle assigned to the new driver'
            : 'Vehicle assignment rejected'
      );
      await Promise.all([fetchFleetVehicles(), fetchVehicleAssignments()]);
      fetchDrivers();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to review vehicle assignment');
    }
  };

  const tabs = [
    { id: 'approvals', label: 'Approvals', count: getTabCount('approvals', pendingApprovalCount), icon: <FaCheckCircle /> },
    { id: 'drivers', label: 'Drivers', count: getTabCount('drivers', pendingCount), icon: <FaCar /> },
    { id: 'profile-review', label: 'Profile Review', count: getTabCount('profile-review', pendingProfileDrivers.length), icon: <FaIdCard /> },
    { id: 'performance', label: 'Performance', count: getTabCount('performance'), icon: <FaChartLine /> },
    { id: 'financial', label: 'Financial', count: getTabCount('financial', driverWithdrawals.length), icon: <FaMoneyBillWave /> },
    { id: 'support', label: 'Support', count: getTabCount('support', openSupportCount), icon: <FaHandshake /> },
    { id: 'communication', label: 'Messages', count: getTabCount('messages'), icon: <FaEnvelope /> },
    { id: 'analytics', label: 'Analytics', count: getTabCount('analytics'), icon: <FaChartArea /> },
  ];

  const statCards = [
    { label: 'Total Drivers', value: drivers.length, color: '#3b82f6', icon: <FaUsers /> },
    { label: 'Active', value: activeCount, color: '#10b981', icon: <FaUserCheck /> },
    { label: 'Pending', value: pendingCount, color: '#f59e0b', icon: <FaClock /> },
    { label: 'Suspended/Banned', value: suspendedCount + bannedCount, color: '#ef4444', icon: <FaBan /> },
    { label: 'Avg Rating', value: avgRating, color: '#7c3aed', icon: <FaStar /> },
    { label: 'Total Trips', value: totalTrips.toLocaleString(), color: '#0891b2', icon: <FaChartLine /> },
    { label: 'Total Revenue', value: `ETB ${totalRevenue.toLocaleString()}`, color: '#10b981', icon: <FaMoneyBillWave /> },
  ];
  const heatmapDays = driverHeatmap?.heatmap || [];
  const maxDailyTrips = Math.max(1, ...heatmapDays.map(day => day.count || 0));

  return (
    <div className="admin-page admin-management driver-management">
      <header className="admin-management-hero driver-management-hero">
        <div className="admin-management-hero-icon"><FaShieldAlt /></div>
        <div className="admin-management-hero-copy">
          <span className="admin-management-eyebrow">FLEET OPERATIONS</span>
          <h1>{t('admin.driverManagement')}</h1>
          <p>Oversee driver onboarding, service quality, compliance, and payouts.</p>
        </div>
        <div className="admin-management-hero-actions">
          <span className="admin-management-total"><FaCar /> {drivers.length} {t('admin.totalDrivers') || 'Drivers'}</span>
          <button className="admin-management-hero-button" onClick={fetchDrivers} title="Refresh driver data">
            <FaSync /> <span>Refresh</span>
          </button>
          <button className="admin-management-hero-button admin-management-hero-button-light" onClick={exportCSV} title="Export driver data">
            <FaFileExport /> <span>Export CSV</span>
          </button>
          <button className="admin-management-hero-button admin-management-hero-button-light" onClick={() => setShowAnnouncementModal(true)} title="Send driver announcement">
            <FaBullhorn /> <span>Announce</span>
          </button>
        </div>
      </header>

      <div className="admin-stats-grid admin-management-kpis">
        {statCards.map((stat, idx) => (
          <div 
            key={stat.label} 
            className={`admin-stat-card admin-animate-in admin-animate-in-delay-${Math.min(idx + 1, 5)}`} 
            style={{ borderLeft: `4px solid ${stat.color}` }}
          >
            <div 
              className="admin-stat-icon" 
              style={{ 
                background: `${stat.color}15`, 
                color: stat.color, 
                borderRadius: '50%', 
                width: 40, 
                height: 40, 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center', 
                fontSize: 16,
                transition: 'all 0.3s ease'
              }}
            >
              {stat.icon}
            </div>
            <div>
              <div className="admin-stat-value" style={{ color: stat.color }}>{stat.value}</div>
              <div className="admin-stat-label">{stat.label}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="admin-management-tabs">
        {tabs.map(tab => (
          <button key={tab.id} className={`admin-management-tab ${activeTab === tab.id ? 'is-active' : ''}`} onClick={() => setActiveTab(tab.id)}>
            {tab.icon} {tab.label}
            {tab.count > 0 && <span className="admin-management-tab-count">{tab.count}</span>}
          </button>
        ))}
      </div>

      {/* ===== DRIVERS TAB ===== */}
      {activeTab === 'drivers' && (
        <>
          <div className="admin-search admin-management-search">
            <FaSearch />
            <input type="text" placeholder="Search by name, phone, plate number..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%' }} />
          </div>
          <div className="admin-filter-tabs admin-management-status-tabs">
            {['all', 'active', 'pending', 'suspended', 'banned'].map(s => {
              const count = s === 'all' ? drivers.length : drivers.filter(d => d.status === s).length;
              return (
              <button key={s} className={`admin-management-tab ${filterStatus === s ? 'is-active' : ''}`} onClick={() => setFilterStatus(s)}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                <span className="admin-management-tab-count">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="admin-section-title"><FaCar /> All Drivers ({filteredDrivers.length})</div>
          <div className="admin-management-list">
            {filteredDrivers.length === 0 ? (
              <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                <FaCar style={{ fontSize: 48, color: 'var(--text-muted)', marginBottom: 16 }} />
                <p style={{ color: 'var(--text-muted)' }}>No drivers found</p>
              </div>
            ) : filteredDrivers.map((driver) => (
              <div
                key={driver._id}
                className="admin-management-record driver-management-record"
                onClick={() => openDetail(driver)}
              >
                {/* Top row: Avatar, Name, Status, Rating */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div style={{ width: 36, height: 36, borderRadius: '50%', background: `${getStatusColor(driver.status)}15`, color: getStatusColor(driver.status), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <FaCarSide style={{ fontSize: 14 }} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text)' }}>{driver.user?.firstName || driver.firstName} {driver.user?.lastName || driver.lastName}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{driver.user?.phoneNumber || driver.phoneNumber}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12, fontWeight: 600, color: '#f59e0b' }}>
                      <FaStar style={{ fontSize: 11 }} /> {getDriverRating(driver)?.toFixed(1) || 'No ratings yet'}
                      {driver.totalRatings > 0 && ` (${driver.totalRatings})`}
                    </span>
                    <span style={{ background: getStatusBg(driver.status), color: getStatusColor(driver.status), fontSize: 10, padding: '4px 10px', borderRadius: 12, fontWeight: 700, textTransform: 'capitalize' }}>{driver.status}</span>
                    {driver.warnings > 0 && <span style={{ fontSize: 9, color: '#ef4444', display: 'flex', alignItems: 'center', gap: 2 }}><FaExclamationTriangle style={{ fontSize: 8 }} /> {driver.warnings}</span>}
                  </div>
                </div>

                {/* Middle row: Vehicle, Stats */}
                <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10, flexWrap: 'wrap' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><FaCar style={{ color: '#3b82f6', fontSize: 11 }} />{driver.vehicle?.make} {driver.vehicle?.model} · {driver.vehicle?.plateNumber}</span>
                  <span><FaCar style={{ color: '#3b82f6', marginRight: 4 }} />{driver.totalTrips || 0} trips</span>
                  <span><FaWallet style={{ color: '#10b981', marginRight: 4 }} />ETB {(driver.totalEarnings || 0).toLocaleString()}</span>
                </div>

                {/* Bottom row: Action Buttons */}
                <div onClick={e => e.stopPropagation()}>
                  <button className="admin-management-action is-view" onClick={() => openDetail(driver)}><FaEye /> View</button>
                  <button className="admin-management-action is-message" onClick={() => { setSelectedDriver(driver); setShowMessageModal(true); }}><FaPaperPlane /> Message</button>
                  <button className="admin-management-action is-warning" onClick={() => { setSelectedDriver(driver); setShowWarnModal(true); }}><FaExclamationTriangle /> Warn</button>
                  {driver.status === 'active' && <button className="admin-management-action is-neutral" onClick={() => { setSelectedDriver(driver); setShowSuspendModal(true); }}><FaBan /> Suspend</button>}
                  {driver.status !== 'banned' && <button className="admin-management-action is-danger" onClick={() => { setSelectedDriver(driver); setShowBanModal(true); }}><FaTrash /> Ban</button>}
                  {(driver.status === 'suspended' || driver.status === 'banned') && <button className="admin-management-action is-success" onClick={() => handleReactivate(driver._id)}><FaCheck /> Reactivate</button>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ===== CONSOLIDATED APPROVALS TAB ===== */}
      {activeTab === 'approvals' && (
        <>
          {Object.entries(approvalDataErrors).map(([key, message]) => message && (
            <div key={key} role="alert" className="error-banner" style={{ marginBottom: 10 }}>
              {message}
            </div>
          ))}
          <div className="admin-section-title" style={{ color: '#f59e0b', display: 'flex', alignItems: 'center', gap: 8 }}>
            <FaFileAlt /> Driver Identity Approvals
            <span style={{ background: '#fef3c7', color: '#d97706', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 12 }}>
              {pendingApprovalDrivers.length}
            </span>
          </div>
          <div className="admin-activity-list">
            {pendingApprovalDrivers.map((driver) => {
              const approvalIssue = getDriverApprovalIssue(driver);
              return (
              <div key={driver._id} style={{ background: '#fffbeb', borderLeft: '4px solid #f59e0b', borderRadius: 12, padding: 16, marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <div style={{ width: 40, height: 40, borderRadius: '50%', background: '#f59e0b15', color: '#f59e0b', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <FaIdCard />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{driver.user?.firstName || driver.firstName} {driver.user?.lastName || driver.lastName}</div>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>{driver.user?.phoneNumber || driver.phoneNumber}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
                    <button
                      onClick={() => handleApprove(driver._id)}
                      disabled={Boolean(approvalIssue)}
                      title={approvalIssue || 'Approve driver'}
                      style={{ padding: '8px 14px', fontSize: 12, borderRadius: 8, border: 'none', cursor: approvalIssue ? 'not-allowed' : 'pointer', opacity: approvalIssue ? 0.55 : 1, display: 'inline-flex', alignItems: 'center', gap: 4, background: '#10b981', color: 'white', fontWeight: 600 }}
                    >
                      <FaCheckCircle /> Approve
                    </button>
                    <button onClick={() => handleReject(driver._id, 'Documents not verified')} style={{ padding: '8px 14px', fontSize: 12, borderRadius: 8, border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, background: '#ef4444', color: 'white', fontWeight: 600 }}>
                      <FaTimesCircle /> Reject
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 10 }}>
                  {[
                    { label: 'Driving License', url: driver.licensePhoto },
                    { label: 'National ID', url: driver.nationalIdPhoto },
                    { label: 'Vehicle Photo', url: driver.vehicle?.vehiclePhoto },
                    { label: 'Vehicle Libre', url: driver.documents?.librePhoto?.data },
                    { label: 'Registration', url: driver.vehicle?.registrationPhoto },
                    { label: 'Insurance', url: driver.documents?.insurancePhoto?.data },
                    { label: 'Police Clearance', url: driver.documents?.policeClearancePhoto?.data },
                  ].map(doc => (
                    <div key={doc.label} style={{ borderRadius: 10, overflow: 'hidden', border: doc.url ? '2px solid #10b981' : '2px dashed #d1d5db', background: doc.url ? '#f0fdf4' : '#f9fafb', textAlign: 'center' }}>
                      {doc.url ? (
                        <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ display: 'block', textDecoration: 'none' }}>
                          <img src={doc.url} alt={doc.label} style={{ width: '100%', height: 100, objectFit: 'cover', display: 'block' }} />
                          <div style={{ fontSize: 10, fontWeight: 600, padding: '6px 4px', color: '#15803d' }}>{doc.label}</div>
                        </a>
                      ) : (
                        <div style={{ padding: '20px 8px', color: '#9ca3af' }}>
                          <FaFileImage style={{ fontSize: 20, marginBottom: 4, opacity: 0.4 }} />
                          <div style={{ fontSize: 10, fontWeight: 600 }}>{doc.label}</div>
                          <div style={{ fontSize: 9, color: '#b45309', marginTop: 2 }}>Not uploaded</div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {approvalIssue && (
                  <div style={{ marginTop: 10, fontSize: 12, fontWeight: 600, color: '#b91c1c' }}>
                    Approval blocked: {approvalIssue}
                  </div>
                )}
              </div>
              );
            })}
            {pendingApprovalDrivers.length === 0 && (
              <div style={{ padding: '40px 20px', textAlign: 'center', color: '#6b7280' }}>
                <FaCheckCircle style={{ fontSize: 40, color: '#10b981', marginBottom: 12 }} />
                <p>All driver verifications are complete</p>
              </div>
            )}
          </div>
        </>
      )}

      {/* ===== PERFORMANCE TAB ===== */}
      {activeTab === 'performance' && (
        <>
          <div className="admin-section-title"><FaChartLine /> Driver Performance Metrics</div>
          <div className="admin-stats-grid" style={{ marginBottom: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            {[
              { label: 'Completed Trips', value: drivers.reduce((a, d) => a + (d.completedTrips || 0), 0).toLocaleString(), color: '#10b981', icon: <FaCheckCircle /> },
              { label: 'Cancelled Trips', value: drivers.reduce((a, d) => a + (d.cancelledTrips || 0), 0), color: '#ef4444', icon: <FaTimesCircle /> },
              { label: 'Total Complaints', value: drivers.reduce((a, d) => a + (d.complaints || 0), 0), color: '#f59e0b', icon: <FaExclamationTriangle /> },
            ].map((stat, idx) => (
              <div key={stat.label} className={`admin-stat-card admin-animate-in admin-animate-in-delay-${idx + 1}`} style={{ borderLeft: `4px solid ${stat.color}` }}>
                <div className="admin-stat-icon" style={{ background: `${stat.color}15`, color: stat.color, borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>{stat.icon}</div>
                <div>
                  <div className="admin-stat-value" style={{ color: stat.color }}>{stat.value}</div>
                  <div className="admin-stat-label">{stat.label}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="admin-activity-list">
            {drivers.filter(d => d.status === 'active').sort((a, b) => (b.rating || 0) - (a.rating || 0)).map(driver => {
              const completionRate = driver.totalTrips > 0 ? ((driver.completedTrips / driver.totalTrips) * 100).toFixed(1) : null;
              const barColor = completionRate > 90 ? '#10b981' : completionRate > 70 ? '#f59e0b' : '#ef4444';
              return (
                <div key={driver._id} className="admin-activity-item" style={{ cursor: 'pointer', borderLeft: `3px solid ${barColor}`, borderRadius: 10, padding: 14, marginBottom: 8 }} onClick={() => openDetail(driver, 'performance')}>
                  <div className="admin-activity-icon" style={{ background: 'rgba(59,130,246,0.08)', color: '#3b82f6' }}><FaChartBar /></div>
                  <div className="admin-activity-info" style={{ flex: 1 }}>
                    <div className="admin-activity-text" style={{ fontWeight: 700 }}>{driver.user?.firstName || driver.firstName} {driver.user?.lastName || driver.lastName}</div>
                    <div style={{ display: 'flex', gap: 10, marginTop: 4, flexWrap: 'wrap', fontSize: 11, color: '#6b7280' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><FaStar style={{ color: '#f59e0b', fontSize: 9 }} /> {getDriverRating(driver)?.toFixed(1) || 'No ratings yet'}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><FaCheckCircle style={{ color: '#10b981', fontSize: 9 }} /> {completionRate !== null ? `${completionRate}% completion` : 'No trips'}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><FaCar style={{ color: '#3b82f6', fontSize: 9 }} /> {driver.totalTrips || 0} trips</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><FaTimesCircle style={{ color: '#ef4444', fontSize: 9 }} /> {driver.cancelledTrips || 0} cancelled</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><FaClock style={{ color: '#6b7280', fontSize: 9 }} /> {driver.avgResponseTime > 0 ? `${driver.avgResponseTime} min avg` : 'No response data yet'}</span>
                      {driver.complaints > 0 && <span style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: 2 }}><FaEnvelope style={{ fontSize: 9 }} /> {driver.complaints} complaints</span>}
                      {driver.totalRatings > 0 && driver.rating < 3.5 && <span style={{ color: '#dc2626', fontWeight: 700 }}>LOW RATING</span>}
                    </div>
                    {completionRate !== null && (
                      <>
                        <div style={{ marginTop: 8, height: 6, borderRadius: 3, background: '#e5e7eb', overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${completionRate}%`, background: barColor, borderRadius: 3, transition: 'width 0.6s ease' }} />
                        </div>
                        <div style={{ fontSize: 9, color: '#9ca3af', marginTop: 2 }}>{completionRate}% completion rate</div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ===== FINANCIAL TAB ===== */}
      {activeTab === 'financial' && (
        <>
          <div className="admin-section-title"><FaMoneyBillWave /> Financial Overview</div>
          <div className="admin-stats-grid" style={{ marginBottom: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            {[
              { label: 'Total Driver Earnings', value: `ETB ${drivers.reduce((a, d) => a + (d.totalEarnings || 0), 0).toLocaleString()}`, color: '#10b981', icon: <FaMoneyBillWave /> },
              { label: 'Total Commission', value: `ETB ${drivers.reduce((a, d) => a + (d.commissionPaid || 0), 0).toLocaleString()}`, color: '#7c3aed', icon: <FaWallet /> },
              { label: 'This Month', value: `ETB ${drivers.reduce((a, d) => a + (d.monthlyEarnings || 0), 0).toLocaleString()}`, color: '#059669', icon: <FaChartLine /> },
            ].map((stat, idx) => (
              <div key={stat.label} className={`admin-stat-card admin-animate-in admin-animate-in-delay-${idx + 1}`} style={{ borderLeft: `4px solid ${stat.color}` }}>
                <div className="admin-stat-icon" style={{ background: `${stat.color}15`, color: stat.color, borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>{stat.icon}</div>
                <div>
                  <div className="admin-stat-value" style={{ color: stat.color }}>{stat.value}</div>
                  <div className="admin-stat-label">{stat.label}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="admin-activity-list">
            {drivers.filter(d => d.status === 'active').sort((a, b) => (b.totalEarnings || 0) - (a.totalEarnings || 0)).map(driver => (
              <div key={driver._id} className="admin-activity-item" style={{ cursor: 'pointer', borderLeft: '3px solid #10b981', borderRadius: 10, padding: 14, marginBottom: 8 }} onClick={() => openDetail(driver, 'financial')}>
                <div className="admin-activity-icon" style={{ background: 'rgba(16,185,129,0.08)', color: '#10b981' }}><FaMoneyBillWave /></div>
                <div className="admin-activity-info" style={{ flex: 1 }}>
                  <div className="admin-activity-text" style={{ fontWeight: 700 }}>{driver.user?.firstName || driver.firstName} {driver.user?.lastName || driver.lastName}</div>
                  <div style={{ display: 'flex', gap: 12, marginTop: 4, flexWrap: 'wrap', fontSize: 11, color: '#6b7280' }}>
                    <span>Total: <strong style={{ color: '#10b981' }}>ETB {(driver.totalEarnings || 0).toLocaleString()}</strong></span>
                    <span>Commission: <strong style={{ color: '#7c3aed' }}>ETB {(driver.commissionPaid || 0).toLocaleString()}</strong></span>
                    <span>Net: ETB {(driver.netEarnings || 0).toLocaleString()}</span>
                    <span>Monthly: <strong style={{ color: '#059669' }}>ETB {(driver.monthlyEarnings || 0).toLocaleString()}</strong></span>
                  </div>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#10b981' }}>ETB {(driver.totalEarnings || 0).toLocaleString()}</div>
              </div>
            ))}
          </div>

          {/* Driver Withdrawal Requests */}
          <div className="admin-section-title" style={{ marginTop: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
            <FaWallet /> Driver Withdrawal Requests
            <button onClick={() => fetchDriverWithdrawals()} style={{ marginLeft: 'auto', padding: '4px 12px', borderRadius: 12, border: '1px solid #e5e7eb', fontSize: 11, fontWeight: 600, cursor: 'pointer', background: 'white', color: '#6b7280' }}>Refresh</button>
          </div>
          <div style={{ background: 'var(--card)', borderRadius: 12, border: '1px solid var(--border-light)', overflow: 'hidden' }}>
            {driverWithdrawalsLoading ? (
              <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading...</div>
            ) : driverWithdrawals.length === 0 ? (
              <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                <FaWallet style={{ fontSize: 48, color: 'var(--text-muted)', marginBottom: 16 }} />
                <p style={{ color: 'var(--text-muted)' }}>No pending driver withdrawal requests</p>
              </div>
            ) : driverWithdrawals.map((wd, idx) => (
              <div key={wd._id} style={{ padding: '14px 16px', borderBottom: idx < driverWithdrawals.length - 1 ? '1px solid var(--border-light)' : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(59,130,246,0.12)', color: '#3b82f6', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><FaWallet style={{ fontSize: 14 }} /></div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{wd.driver?.user?.firstName || 'Driver'} {wd.driver?.user?.lastName || ''}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{wd.method || 'N/A'} · {wd.transactionId || ''}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: '#3b82f6' }}>ETB {(wd.amount || 0).toLocaleString()}</span>
                    <span style={{ background: 'rgba(245,158,11,0.15)', color: '#d97706', fontSize: 10, padding: '4px 10px', borderRadius: 12, fontWeight: 700 }}>{wd.status}</span>
                    <button onClick={() => handleApproveDriverWithdrawal(wd)} style={{ padding: '6px 12px', fontSize: 11, borderRadius: 6, border: 'none', cursor: 'pointer', background: '#10b981', color: 'white', fontWeight: 600 }}>Approve &amp; Send</button>
                    <button onClick={() => handleRejectDriverWithdrawal(wd)} style={{ padding: '6px 12px', fontSize: 11, borderRadius: 6, border: 'none', cursor: 'pointer', background: '#ef4444', color: 'white', fontWeight: 600 }}>Reject</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {activeTab === 'support' && (
        <>
          <div className="admin-section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FaHandshake /> Disputes
            <span style={{ background: '#fef2f2', color: '#dc2626', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 12 }}>
              {disputes.filter(d => d.status !== 'resolved').length} open
            </span>
          </div>
          <div className="admin-activity-list">
            {disputes.map(d => {
              const borderColor = d.status === 'resolved' ? '#10b981' : d.status === 'investigating' ? '#f59e0b' : '#ef4444';
              return (
                <div key={d._id} className="admin-activity-item" style={{ borderLeft: `4px solid ${borderColor}`, borderRadius: 10, padding: 14, marginBottom: 8 }}>
                  <div className="admin-activity-icon" style={{ background: d.status === 'resolved' ? '#10b98115' : '#ef444415', color: d.status === 'resolved' ? '#10b981' : '#ef4444' }}><FaExclamationCircle /></div>
                  <div className="admin-activity-info" style={{ flex: 1 }}>
                    <div className="admin-activity-text" style={{ fontWeight: 700 }}>{d.issue}</div>
                    <div className="admin-activity-time">Driver: {d.driverName} · Passenger: {d.passengerName} · Trip: {d.tripId} · {d.date}</div>
                    {d.amount > 0 && <div style={{ fontSize: 11, color: '#7c3aed', marginTop: 4, fontWeight: 600 }}>Amount disputed: ETB {d.amount}</div>}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                    <span className="status-badge" style={{ background: d.status === 'resolved' ? '#dcfce7' : d.status === 'investigating' ? '#fef3c7' : '#fef2f2', color: d.status === 'resolved' ? '#15803d' : d.status === 'investigating' ? '#92400e' : '#dc2626', fontSize: 10, padding: '3px 10px', borderRadius: 12, fontWeight: 600 }}>{d.status}</span>
                    {d.status !== 'resolved' && <button className="btn btn-sm" style={{ background: '#3b82f6', color: 'white', fontSize: 10, borderRadius: 8, padding: '4px 10px' }} onClick={() => { setSelectedDriver(d); setShowDisputeModal(true); }}>Resolve</button>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="admin-section-title" style={{ marginTop: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
            <FaBoxOpen /> Lost & Found
            <span style={{ background: '#fef3c7', color: '#d97706', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 12 }}>{lostItems.length}</span>
          </div>
          <div className="admin-activity-list">
            {lostItems.map(l => (
              <div key={l._id} className="admin-activity-item" style={{ borderLeft: `4px solid ${l.status === 'returned' ? '#10b981' : '#f59e0b'}`, borderRadius: 10, padding: 14, marginBottom: 8 }}>
                <div className="admin-activity-icon" style={{ background: l.status === 'returned' ? '#10b98115' : '#f59e0b15', color: l.status === 'returned' ? '#10b981' : '#f59e0b' }}><FaBoxOpen /></div>
                <div className="admin-activity-info" style={{ flex: 1 }}>
                  <div className="admin-activity-text" style={{ fontWeight: 700 }}>{l.description}</div>
                  <div className="admin-activity-time">Driver: {l.driverName} · Passenger: {l.passengerName} · {l.date}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                  <span className="status-badge" style={{ background: l.status === 'returned' ? '#dcfce7' : '#fef3c7', color: l.status === 'returned' ? '#15803d' : '#92400e', fontSize: 10, padding: '3px 10px', borderRadius: 12, fontWeight: 600 }}>{l.status === 'returned' ? 'Returned' : 'In Transit'}</span>
                  {l.status !== 'returned' && <button className="btn btn-sm" style={{ background: '#10b981', color: 'white', fontSize: 10, borderRadius: 8, padding: '4px 10px' }} onClick={() => handleResolveLostItem(l._id)}>Mark Returned</button>}
                </div>
              </div>
            ))}
          </div>
          <div className="admin-section-title" style={{ marginTop: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
            <FaExclamationTriangle /> Driver-Reported Issues
            <span style={{ background: '#eff6ff', color: '#2563eb', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 12 }}>{issues.length}</span>
          </div>
          <div className="admin-activity-list">
            {issues.map(i => (
              <div key={i._id} className="admin-activity-item" style={{ borderLeft: `4px solid ${i.status === 'resolved' ? '#10b981' : '#3b82f6'}`, borderRadius: 10, padding: 14, marginBottom: 8 }}>
                <div className="admin-activity-icon" style={{ background: i.status === 'resolved' ? '#10b98115' : '#3b82f615', color: i.status === 'resolved' ? '#10b981' : '#3b82f6' }}><FaExclamationTriangle /></div>
                <div className="admin-activity-info" style={{ flex: 1 }}>
                  <div className="admin-activity-text" style={{ fontWeight: 700 }}>{i.type}</div>
                  <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>{i.description}</div>
                  <div className="admin-activity-time">Driver: {i.driverName} · {i.date}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                  <span className="status-badge" style={{ background: i.status === 'resolved' ? '#dcfce7' : '#eff6ff', color: i.status === 'resolved' ? '#15803d' : '#2563eb', fontSize: 10, padding: '3px 10px', borderRadius: 12, fontWeight: 600 }}>{i.status}</span>
                  {i.status !== 'resolved' && <button className="btn btn-sm" style={{ background: '#10b981', color: 'white', fontSize: 10, borderRadius: 8, padding: '4px 10px' }} onClick={() => handleResolveIssue(i._id)}>Resolve</button>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ===== COMMUNICATION TAB ===== */}
      {activeTab === 'communication' && (
        <>
          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <button className="btn btn-primary" style={{ background: 'linear-gradient(135deg, #3b82f6, #7c3aed)', display: 'flex', alignItems: 'center', gap: 6, borderRadius: 10, padding: '10px 18px' }} onClick={() => setShowAnnouncementModal(true)}>
              <FaBullhorn /> Send Announcement
            </button>
            <button className="btn" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: 'white', display: 'flex', alignItems: 'center', gap: 6, borderRadius: 10, padding: '10px 18px' }} onClick={() => setShowAnnouncementModal(true)}>
              <FaFileAlt /> Broadcast Policy Update
            </button>
          </div>
          <div className="admin-section-title"><FaEnvelope /> Individual Driver Communication</div>
          <div className="admin-activity-list">
            {drivers.filter(d => d.status === 'active').map(driver => (
              <div key={driver._id} className="admin-activity-item" style={{ borderLeft: '3px solid #3b82f6', borderRadius: 10, padding: 14, marginBottom: 8 }}>
                <div className="admin-activity-icon" style={{ background: 'rgba(37,99,235,0.08)', color: '#2563eb' }}><FaCarSide /></div>
                <div className="admin-activity-info" style={{ flex: 1 }}>
                  <div className="admin-activity-text" style={{ fontWeight: 700 }}>{driver.user?.firstName || driver.firstName} {driver.user?.lastName || driver.lastName}</div>
                  <div className="admin-activity-time">{driver.user?.phoneNumber || driver.phoneNumber} · Warnings: <span style={{ color: (driver.warnings || 0) > 0 ? '#ef4444' : '#10b981', fontWeight: 600 }}>{driver.warnings || 0}</span></div>
                </div>
                <div style={{ display: 'flex', gap: 4 }} onClick={e => e.stopPropagation()}>
                  <button className="admin-icon-btn" style={{ width: 30, height: 30, fontSize: 12, borderRadius: 8 }} title="Send Message" onClick={() => { setSelectedDriver(driver); setShowMessageModal(true); }}><FaPaperPlane /></button>
                  <button className="admin-icon-btn" style={{ width: 30, height: 30, fontSize: 12, borderRadius: 8 }} title="Issue Warning" onClick={() => { setSelectedDriver(driver); setShowWarnModal(true); }}><FaExclamationTriangle /></button>
                  {driver.status === 'active' && <button className="admin-icon-btn" style={{ width: 30, height: 30, fontSize: 12, borderRadius: 8, color: '#ef4444' }} title="Suspend" onClick={() => { setSelectedDriver(driver); setShowSuspendModal(true); }}><FaBan /></button>}
                  {driver.status !== 'banned' && <button className="admin-icon-btn" style={{ width: 30, height: 30, fontSize: 12, borderRadius: 8, color: '#7f1d1d' }} title="Permanent Ban" onClick={() => { setSelectedDriver(driver); setShowBanModal(true); }}><FaTrash /></button>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ===== ANALYTICS TAB ===== */}
      {activeTab === 'analytics' && (
        <>
          <div className="admin-section-title"><FaChartArea /> Driver Analytics</div>
          <div className="admin-stats-grid" style={{ marginBottom: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            {[
              { label: 'Active Drivers', value: driverRetention?.activeDrivers || 0, color: '#10b981', icon: <FaUsers /> },
              { label: 'Retention Rate', value: `${driverRetention?.avgRetentionRate || 0}%`, color: '#f59e0b', icon: <FaUserClock /> },
              { label: 'New This Month', value: driverRetention?.newDriversThisMonth || 0, color: '#3b82f6', icon: <FaClipboardList /> },
            ].map((stat, idx) => (
              <div key={stat.label} className={`admin-stat-card admin-animate-in admin-animate-in-delay-${idx + 1}`} style={{ borderLeft: `4px solid ${stat.color}` }}>
                <div className="admin-stat-icon" style={{ background: `${stat.color}15`, color: stat.color, borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>{stat.icon}</div>
                <div>
                  <div className="admin-stat-value" style={{ color: stat.color }}>{stat.value}</div>
                  <div className="admin-stat-label">{stat.label}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="admin-section-title" style={{ marginTop: 20 }}><FaMapMarkerAlt /> Activity Heatmap</div>
          <div style={{ padding: 24, background: '#f9fafb', borderRadius: 12, textAlign: 'center', color: '#6b7280', border: '1px dashed #e5e7eb' }}>
            {driverHeatmap ? (
              <div>
                <div style={{ fontSize: 24, fontWeight: 700, color: '#3b82f6', marginBottom: 4 }}>{driverHeatmap.totalTrips || 0}</div>
                <div style={{ fontSize: 12 }}>completed trips in the last 28 days</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginTop: 12, maxWidth: 280, margin: '12px auto 0' }}>
                  {heatmapDays.map(day => (
                    <div
                      key={day.date}
                      title={`${day.date}: ${day.count} trips`}
                      style={{
                        width: '100%',
                        aspectRatio: '1',
                        borderRadius: 3,
                        background: `rgba(59,130,246,${day.count ? 0.15 + (day.count / maxDailyTrips) * 0.75 : 0.06})`
                      }}
                    />
                  ))}
                </div>
              </div>
            ) : <div>Loading activity heatmap...</div>}
          </div>
          <div className="admin-section-title" style={{ marginTop: 24 }}><FaClock /> Peak Hours Performance</div>
          <div className="admin-stats-grid" style={{ marginBottom: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
            {(peakHours?.hours || []).slice(0, 6).map((hour, idx) => (
              <div key={idx} className={`admin-stat-card admin-animate-in admin-animate-in-delay-${Math.min(idx + 1, 5)}`} style={{ borderLeft: '4px solid #3b82f6', textAlign: 'center' }}>
                <div className="admin-stat-icon" style={{ background: '#3b82f615', color: '#3b82f6', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, margin: '0 auto' }}><FaClock /></div>
                <div className="admin-stat-value" style={{ color: '#3b82f6' }}>{hour.hour}:00</div>
                <div className="admin-stat-label">{hour.trips || 0} trips</div>
              </div>
            )) || <div style={{ padding: 24, background: '#f9fafb', borderRadius: 12, textAlign: 'center', color: '#6b7280' }}>Loading peak hours...</div>}
          </div>
        </>
      )}

      {activeTab === 'profile-review' && (
        <>
          <div className="admin-section-title"><FaIdCard /> Pending Driver Profile Changes ({pendingProfileDrivers.length})</div>
          {pendingProfileDrivers.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>
              No driver profile changes are waiting for review.
            </div>
          ) : pendingProfileDrivers.map((driver) => {
            const pending = driver.user?.pendingProfileUpdate || {};
            return (
              <div key={driver._id} style={{ padding: 16, marginBottom: 12, border: '1px solid var(--border-light)', borderRadius: 14, background: 'var(--card)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
                  <div>
                    <strong>{driver.user?.firstName} {driver.user?.lastName}</strong>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{driver.user?.phoneNumber}</div>
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#0f766e' }}>
                    Fayda ID: {pending.nationalId || '—'}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, marginBottom: 12, fontSize: 13 }}>
                  <div><strong>Requested Name:</strong> {pending.firstName} {pending.lastName}</div>
                  <div><strong>Requested Email:</strong> {pending.email || '—'}</div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="admin-management-action is-success" onClick={() => handleReviewDriverProfile(driver, 'approve')}>
                    <FaCheck /> Approve Change
                  </button>
                  <button className="admin-management-action is-danger" onClick={() => handleReviewDriverProfile(driver, 'reject')}>
                    <FaTimes /> Reject Change
                  </button>
                </div>
              </div>
            );
          })}
        </>
      )}

      {activeTab === 'approvals' && (
        <>
          <div className="admin-section-title"><FaCarSide /> Vehicle Approvals and Driver Assignments ({pendingApprovalVehicles.length + pendingAssignmentReviews.length} pending review)</div>
          {driverVehicles.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>
              No driver vehicles registered yet.
            </div>
          ) : (
            <div className="admin-activity-list">
              {driverVehicles
                .slice()
                .sort((a, b) => Number(a.isActive && a.status !== 'inactive') - Number(b.isActive && b.status !== 'inactive'))
                .map((vehicle) => {
                  const assignedDriverUser = vehicle.driver?.user;
                  const isThirdParty = vehicle.ownershipType === 'third_party_owned';
                  const ownerVerified = !isThirdParty || vehicle.ownerVerificationStatus === 'verified';
                  const isOperationallyActive = vehicle.isActive && vehicle.status === 'active';
                  const expiryIssue = getVehicleExpiryIssue(vehicle);
                  const registrationExpiry = getExpiryStatus(vehicle.registrationExpiry);
                  const insuranceExpiry = getExpiryStatus(vehicle.insuranceExpiry);
                  const isApproved = isOperationallyActive && ownerVerified && !expiryIssue;
                  const libreUrl = vehicle.registrationPhoto || vehicle.driver?.documents?.librePhoto?.data;
                  const missingVehicleDocuments = (
                    !libreUrl
                    || !vehicle.vehiclePhoto
                    || !vehicle.insurancePhoto
                  );
                  const missingThirdPartyDocs = isThirdParty && (
                    !libreUrl
                    || !vehicle.ownerNationalIdPhoto
                    || !vehicle.authorizationLetterPhoto
                  );
                  const docLinks = [
                    { label: 'Libre / Registration', url: libreUrl },
                    ...(isThirdParty ? [
                      { label: 'Owner Fayda ID', url: vehicle.ownerNationalIdPhoto },
                      { label: 'Authorization Letter', url: vehicle.authorizationLetterPhoto }
                    ] : []),
                    { label: 'Vehicle Photo', url: vehicle.vehiclePhoto },
                    { label: 'Insurance', url: vehicle.insurancePhoto }
                  ];
                  return (
                    <div key={vehicle._id} style={{ padding: 16, marginBottom: 12, border: `1px solid ${isApproved ? 'var(--border-light)' : '#f59e0b'}`, borderRadius: 14, background: isApproved ? 'var(--card)' : '#fffbeb' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700, fontSize: 15 }}>
                              {vehicle.make} {vehicle.model} {vehicle.year ? `(${vehicle.year})` : ''} · {vehicle.plateNumber}
                            </span>
                            <span style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: 999,
                              background: isThirdParty ? '#ede9fe' : '#e0f2fe',
                              color: isThirdParty ? '#6d28d9' : '#0369a1'
                            }}>
                              {isThirdParty ? 'Third-Party Owned' : 'Self-Owned'}
                            </span>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                            {vehicle.color || 'Color not provided'} · {vehicle.vehicleType} · {(vehicle.serviceType || 'both').replace('_', '-')} · {vehicle.capacity} seats
                            {assignedDriverUser ? ` · Driver: ${assignedDriverUser.firstName || ''} ${assignedDriverUser.lastName || ''} (${assignedDriverUser.phoneNumber || 'no phone'})` : ' · No driver assigned'}
                            {vehicle.driver?.verificationStatus ? ` · Driver verification: ${vehicle.driver.verificationStatus}` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '4px 10px',
                            borderRadius: 999,
                            background: isApproved ? '#dcfce7' : '#fef3c7',
                            color: isApproved ? '#15803d' : '#92400e'
                          }}>
                            {isApproved ? 'Approved (Active)' : isOperationallyActive ? 'Active · Review required' : 'Pending Approval'}
                          </span>
                          {isThirdParty && vehicle.ownerVerificationStatus !== 'verified' && (
                            <>
                              <button
                                className="admin-management-action is-success"
                                disabled={missingThirdPartyDocs}
                                title={missingThirdPartyDocs ? 'Owner ID, registration, and authorization must be uploaded first' : 'Verify owner identity and authorization'}
                                style={missingThirdPartyDocs ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                                onClick={() => handleReviewVehicleOwner(vehicle, 'verify')}
                              >
                                <FaUserCheck /> Verify Owner
                              </button>
                              <button
                                className="admin-management-action is-danger"
                                onClick={() => handleReviewVehicleOwner(vehicle, 'reject')}
                              >
                                <FaTimesCircle /> Reject Owner
                              </button>
                            </>
                          )}
                          {isOperationallyActive ? (
                            <button
                              className="admin-management-action is-danger"
                              onClick={() => handleUpdateVehicleApproval(vehicle, 'inactive')}
                            >
                              <FaTimesCircle /> Deactivate
                            </button>
                          ) : (
                              <button
                                className="admin-management-action is-success"
                                disabled={missingVehicleDocuments || missingThirdPartyDocs || !ownerVerified || Boolean(expiryIssue)}
                                title={expiryIssue || (!ownerVerified ? 'Verify the third-party owner first' : missingThirdPartyDocs ? 'Owner ID, Libre, and authorization documents are required' : missingVehicleDocuments ? 'Vehicle photo, Libre, and insurance documents are required' : 'Approve Vehicle')}
                                style={missingVehicleDocuments || missingThirdPartyDocs || !ownerVerified || expiryIssue ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                                onClick={() => handleUpdateVehicleApproval(vehicle, 'active')}
                              >
                                <FaCheckCircle /> Approve Vehicle
                              </button>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8, marginTop: 12, fontSize: 12 }}>
                        <div><strong>Registration expires:</strong> <span style={{ color: ['missing', 'invalid', 'expired'].includes(registrationExpiry.status) ? '#b91c1c' : registrationExpiry.status === 'expiring' ? '#b45309' : '#15803d' }}>{registrationExpiry.label}</span></div>
                        <div><strong>Insurance expires:</strong> <span style={{ color: ['missing', 'invalid', 'expired'].includes(insuranceExpiry.status) ? '#b91c1c' : insuranceExpiry.status === 'expiring' ? '#b45309' : '#15803d' }}>{insuranceExpiry.label}</span></div>
                      </div>

                      <details style={{ marginTop: 12 }}>
                        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Configure seat map for future trips</summary>
                        <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          Enter one row per line; separate the aisle with |. Example: 1A 1B | 1C 1D.
                          Leave blank to use automatic 2+2 seat numbering. Existing trips are unchanged.
                        </p>
                        <textarea
                          aria-label={`Seat map for ${vehicle.plateNumber}`}
                          rows={4}
                          value={seatLayoutDrafts[vehicle._id] ?? formatVehicleSeatLayout(vehicle.seatLayout)}
                          onChange={event => setSeatLayoutDrafts(current => ({
                            ...current,
                            [vehicle._id]: event.target.value
                          }))}
                          placeholder={'1A 1B | 1C 1D\n2A 2B | 2C 2D'}
                          style={{ width: '100%', boxSizing: 'border-box', marginTop: 4, padding: 8 }}
                        />
                        <button
                          type="button"
                          className="admin-management-action is-success"
                          onClick={() => handleSaveVehicleSeatLayout(vehicle)}
                        >
                          Save seat map
                        </button>
                      </details>

                      {isThirdParty && (
                        <div style={{
                          marginTop: 10,
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'rgba(255, 255, 255, 0.8)',
                          border: '1px solid #e2e8f0',
                          fontSize: 12,
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                          gap: 8
                        }}>
                          <div><strong>Owner Name:</strong> {vehicle.ownerFullName || '—'}</div>
                          <div><strong>Owner Phone:</strong> {vehicle.ownerPhoneNumber || '—'}</div>
                          <div>
                            <strong>Owner Fayda ID:</strong> {revealedOwnerIds[vehicle._id] ? vehicle.ownerNationalId || '—' : maskFaydaId(vehicle.ownerNationalId)}
                            {vehicle.ownerNationalId && (
                              <button
                                type="button"
                                onClick={() => setRevealedOwnerIds((current) => ({ ...current, [vehicle._id]: !current[vehicle._id] }))}
                                style={{ marginLeft: 8, border: 0, background: 'transparent', color: '#2563eb', cursor: 'pointer' }}
                              >
                                {revealedOwnerIds[vehicle._id] ? 'Hide' : 'Reveal'}
                              </button>
                            )}
                          </div>
                          <div><strong>Owner Review:</strong> {vehicle.ownerVerificationStatus || 'pending'}</div>
                          {vehicle.ownerVerifiedAt && <div><strong>Owner reviewed:</strong> {new Date(vehicle.ownerVerifiedAt).toLocaleString()}</div>}
                          {vehicle.ownerVerifiedBy && <div><strong>Reviewed by:</strong> {vehicle.ownerVerifiedBy.firstName} {vehicle.ownerVerifiedBy.lastName}</div>}
                          {vehicle.ownerVerificationNotes && <div><strong>Review note:</strong> {vehicle.ownerVerificationNotes}</div>}
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 12 }}>
                        {docLinks.map((doc) => (
                          doc.url ? (
                            <a
                              key={doc.label}
                              href={doc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: '#2563eb', fontWeight: 600, textDecoration: 'none', border: '1px solid #dbeafe', borderRadius: 8, overflow: 'hidden', background: '#fff' }}
                            >
                              <img src={doc.url} alt={doc.label} style={{ width: '100%', height: 92, objectFit: 'cover', display: 'block' }} />
                              <span style={{ display: 'block', padding: '7px 8px' }}>View {doc.label}</span>
                            </a>
                          ) : (
                            <span key={doc.label} style={{ color: '#b91c1c', border: '1px dashed #fca5a5', borderRadius: 8, padding: 10, fontSize: 12 }}>
                              {doc.label}: Missing
                            </span>
                          )
                        ))}
                      </div>

                      {missingThirdPartyDocs && !isApproved && (
                        <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: '#b45309' }}>
                          Waiting for owner ID, Libre (Registration), and signed Owner Authorization Letter.
                        </div>
                      )}
                      {missingVehicleDocuments && !isApproved && (
                        <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: '#b45309' }}>
                          Vehicle photo, registration (Libre), and insurance must be uploaded before approval.
                        </div>
                      )}
                      {expiryIssue && (
                        <div style={{ marginTop: 8, fontSize: 12, fontWeight: 700, color: '#b91c1c' }}>
                          {expiryIssue}
                        </div>
                      )}
                      {isThirdParty && vehicle.ownerVerificationStatus === 'rejected' && !isApproved && (
                        <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: '#b91c1c' }}>
                          Owner verification was rejected: {vehicle.ownerVerificationNotes || 'Review the submitted documents again.'}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}

          <div className="admin-section-title" style={{ marginTop: 28 }}>
            <FaExchangeAlt /> Driver-to-Vehicle Assignment Requests
          </div>
          {vehicleAssignments.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>No vehicle assignment requests or history yet.</p>
          ) : (
            <div className="admin-activity-list">
              {vehicleAssignments.map((assignment) => {
                const requestedDriver = assignment.driver?.user;
                const previousDriver = assignment.previousDriver?.user;
                const ownerFields = assignment.ownershipType === 'third_party_owned';
                const assignmentOwnerKey = `assignment-${assignment._id}`;
                const assignmentVehicle = assignment.vehicle || {};
                const assignmentRegistrationExpiry = getExpiryStatus(assignmentVehicle.registrationExpiry);
                const assignmentInsuranceExpiry = getExpiryStatus(assignmentVehicle.insuranceExpiry);
                const assignmentExpiryIssue = getVehicleExpiryIssue(assignmentVehicle);
                const assignmentRegistrationPhoto = assignmentVehicle.registrationPhoto
                  || assignmentVehicle.driver?.documents?.librePhoto?.data;
                const assignmentMissingVehicleDocuments = (
                  !assignmentVehicle.vehiclePhoto
                  || !assignmentRegistrationPhoto
                  || !assignmentVehicle.insurancePhoto
                );
                const assignmentMissingOwnerDocuments = ownerFields && (
                  !assignment.ownerNationalIdPhoto || !assignment.authorizationLetterPhoto || !assignmentRegistrationPhoto
                );
                return (
                  <div key={assignment._id} style={{ padding: 16, marginBottom: 12, border: '1px solid var(--border-light)', borderRadius: 14, background: 'var(--card)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <strong>{assignmentVehicle.make} {assignmentVehicle.model} {assignmentVehicle.year ? `(${assignmentVehicle.year})` : ''} · {assignmentVehicle.plateNumber}</strong>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                          Requested driver: {requestedDriver ? `${requestedDriver.firstName || ''} ${requestedDriver.lastName || ''}`.trim() : 'Unknown'}
                          {requestedDriver?.phoneNumber ? ` (${requestedDriver.phoneNumber})` : ''}
                          {previousDriver ? ` · Previous driver: ${previousDriver.firstName || ''} ${previousDriver.lastName || ''} (${previousDriver.phoneNumber || 'no phone'})` : ''}
                          {' · '}{ownerFields ? `Third-party owner: ${assignment.ownerFullName || '—'}` : 'Self-owned by requesting driver'}
                        </div>
                        <div style={{ fontSize: 12, marginTop: 4 }}>
                          Status: {assignment.status.replace(/_/g, ' ')}
                          {' · '}Driver verification: {assignment.driver?.verificationStatus || 'pending'}
                          {assignment.driver?.nationalId ? ` · Driver Fayda ID: ${revealedOwnerIds[`driver-${assignment._id}`] ? assignment.driver.nationalId : maskFaydaId(assignment.driver.nationalId)}` : ''}
                          {assignment.driver?.nationalId && (
                            <button
                              type="button"
                              onClick={() => setRevealedOwnerIds((current) => ({ ...current, [`driver-${assignment._id}`]: !current[`driver-${assignment._id}`] }))}
                              style={{ marginLeft: 6, border: 0, background: 'transparent', color: '#2563eb', cursor: 'pointer' }}
                            >
                              {revealedOwnerIds[`driver-${assignment._id}`] ? 'Hide' : 'Reveal'}
                            </button>
                          )}
                          {assignment.driver?.nationalIdPhoto && (
                            <> · <a href={assignment.driver.nationalIdPhoto} target="_blank" rel="noopener noreferrer">View driver ID</a></>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {assignment.status === 'pending_owner_review' && (
                          <button
                            className="admin-management-action is-success"
                            disabled={assignmentMissingOwnerDocuments}
                            title={assignmentMissingOwnerDocuments ? 'Owner ID, registration, and signed authorization must be uploaded first' : 'Verify owner identity and authorization'}
                            onClick={() => handleReviewVehicleAssignment(assignment, 'verify_owner')}
                          >
                            <FaUserCheck /> Verify Owner
                          </button>
                        )}
                        {assignment.status === 'pending_admin_review' && (
                          <button
                            className="admin-management-action is-success"
                            disabled={Boolean(assignmentExpiryIssue) || assignmentMissingVehicleDocuments}
                            title={assignmentExpiryIssue || (assignmentMissingVehicleDocuments ? 'Vehicle photo, Libre, and insurance documents are required' : 'Approve assignment')}
                            onClick={() => handleReviewVehicleAssignment(assignment, 'approve')}
                          >
                            <FaCheckCircle /> Approve Assignment
                          </button>
                        )}
                        {['pending_owner_review', 'pending_admin_review'].includes(assignment.status) && (
                          <button className="admin-management-action is-danger" onClick={() => handleReviewVehicleAssignment(assignment, 'reject')}>
                            <FaTimesCircle /> Reject
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8, marginTop: 12, fontSize: 12 }}>
                      <div><strong>Color:</strong> {assignmentVehicle.color || '—'}</div>
                      <div><strong>Type:</strong> {assignmentVehicle.vehicleType || '—'}</div>
                      <div><strong>Service:</strong> {(assignmentVehicle.serviceType || 'both').replace('_', '-')}</div>
                      <div><strong>Capacity:</strong> {assignmentVehicle.capacity || '—'} seats</div>
                      <div><strong>Registration expires:</strong> {assignmentRegistrationExpiry.label}</div>
                      <div><strong>Insurance expires:</strong> {assignmentInsuranceExpiry.label}</div>
                      <div><strong>Request submitted:</strong> {assignment.createdAt ? new Date(assignment.createdAt).toLocaleString() : '—'}</div>
                      {assignment.ownerVerifiedAt && <div><strong>Owner verified:</strong> {new Date(assignment.ownerVerifiedAt).toLocaleString()}</div>}
                      {assignment.ownerVerifiedBy && <div><strong>Owner reviewed by:</strong> {assignment.ownerVerifiedBy.firstName} {assignment.ownerVerifiedBy.lastName}</div>}
                      {assignment.reviewedAt && <div><strong>Admin reviewed:</strong> {new Date(assignment.reviewedAt).toLocaleString()}</div>}
                      {assignment.reviewedBy && <div><strong>Reviewed by:</strong> {assignment.reviewedBy.firstName} {assignment.reviewedBy.lastName}</div>}
                      {assignment.assignedAt && <div><strong>Assigned:</strong> {new Date(assignment.assignedAt).toLocaleString()}</div>}
                    </div>
                    {assignmentExpiryIssue && (
                      <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 12, fontWeight: 700 }}>
                        {assignmentExpiryIssue}
                      </div>
                    )}
                    {assignmentMissingVehicleDocuments && (
                      <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 12, fontWeight: 700 }}>
                        Vehicle photo, registration (Libre), and insurance documents are required before reassignment.
                      </div>
                    )}
                    {assignmentMissingOwnerDocuments && (
                      <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 12, fontWeight: 700 }}>
                        Owner ID, registration (Libre), and signed authorization are required before owner review.
                      </div>
                    )}
                    {ownerFields && (
                      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 10, fontSize: 12 }}>
                        <span><strong>Owner phone:</strong> {assignment.ownerPhoneNumber || '—'}</span>
                        <span>
                          <strong>Owner Fayda ID:</strong> {revealedOwnerIds[assignmentOwnerKey] ? assignment.ownerNationalId || '—' : maskFaydaId(assignment.ownerNationalId)}
                          {assignment.ownerNationalId && (
                            <button
                              type="button"
                              onClick={() => setRevealedOwnerIds((current) => ({ ...current, [assignmentOwnerKey]: !current[assignmentOwnerKey] }))}
                              style={{ marginLeft: 6, border: 0, background: 'transparent', color: '#2563eb', cursor: 'pointer' }}
                            >
                              {revealedOwnerIds[assignmentOwnerKey] ? 'Hide' : 'Reveal'}
                            </button>
                          )}
                        </span>
                        {assignment.ownerFullName && <span><strong>Owner name:</strong> {assignment.ownerFullName}</span>}
                        {assignment.ownerNationalIdPhoto && <a href={assignment.ownerNationalIdPhoto} target="_blank" rel="noopener noreferrer">View owner ID</a>}
                        {assignment.authorizationLetterPhoto && <a href={assignment.authorizationLetterPhoto} target="_blank" rel="noopener noreferrer">View authorization</a>}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10, fontSize: 12 }}>
                      {[
                        ['Vehicle Photo', assignmentVehicle.vehiclePhoto],
                        ['Registration / Libre', assignmentRegistrationPhoto],
                        ['Insurance', assignmentVehicle.insurancePhoto]
                      ].map(([label, url]) => (
                        url
                          ? <a key={label} href={url} target="_blank" rel="noopener noreferrer">{`View ${label}`}</a>
                          : <span key={label} style={{ color: '#b91c1c' }}>{label}: Missing</span>
                      ))}
                    </div>
                    {assignment.rejectionReason && (
                      <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 12 }}>
                        Rejected: {assignment.rejectionReason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ===== DRIVER DETAIL MODAL ===== */}
      {showDetailModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowDetailModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 600, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ width: 44, height: 44, borderRadius: '50%', background: `${getStatusColor(selectedDriver.status)}15`, color: getStatusColor(selectedDriver.status), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}><FaCarSide /></div>
                <div>
                  <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>{selectedDriver.user?.firstName || selectedDriver.firstName} {selectedDriver.user?.lastName || selectedDriver.lastName}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <span className="status-badge" style={{ background: getStatusBg(selectedDriver.status), color: getStatusColor(selectedDriver.status), fontSize: 10, padding: '2px 8px', borderRadius: 8, fontWeight: 600, textTransform: 'capitalize' }}>{selectedDriver.status}</span>
                    <span style={{ fontSize: 11, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: 2 }}>{getDriverRating(selectedDriver) !== null && <FaStar style={{ fontSize: 10 }} />} {getDriverRating(selectedDriver)?.toFixed(1) || 'No ratings yet'}</span>
                    <span style={{ fontSize: 11, color: '#6b7280' }}>{selectedDriver.vehicle?.make} {selectedDriver.vehicle?.model}</span>
                  </div>
                </div>
              </div>
              <button className="modal-close" onClick={() => setShowDetailModal(false)}><FaTimes /></button>
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 16, overflowX: 'auto', paddingBottom: 4 }}>
              {['overview', 'documents', 'safety', 'performance', 'financial', 'actions'].map(tab => (
                <button key={tab} onClick={() => setDetailTab(tab)} style={{ padding: '6px 14px', borderRadius: 14, border: 'none', fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', background: detailTab === tab ? 'linear-gradient(135deg, #3b82f6, #7c3aed)' : '#f3f4f6', color: detailTab === tab ? 'white' : '#6b7280', transition: 'all 0.2s ease' }}>{tab === 'safety' ? 'Safety Checks' : tab.charAt(0).toUpperCase() + tab.slice(1)}</button>
              ))}
            </div>

            {detailTab === 'overview' && (
              <div className="driver-detail">
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Phone</span><span className="detail-val">{selectedDriver.user?.phoneNumber || selectedDriver.phoneNumber}</span></div>
                <div style={{ margin: '10px 0 14px' }}>
                  <strong style={{ display: 'block', marginBottom: 8 }}>Registered vehicles ({selectedDriver.vehicles?.length || 0})</strong>
                  {selectedDriver.vehicles?.length ? selectedDriver.vehicles.map(vehicle => (
                    <div key={vehicle._id} style={{ padding: 10, marginBottom: 6, borderRadius: 8, background: 'white', border: '1px solid #e5e7eb' }}>
                      <strong>{vehicle.make} {vehicle.model} · {vehicle.plateNumber}</strong>
                      <div style={{ marginTop: 4, fontSize: 12, color: '#6b7280' }}>
                        {vehicle.ownershipType === 'third_party_owned'
                          ? `Third-party owner: ${vehicle.ownerFullName || 'Not provided'} · Owner review: ${vehicle.ownerVerificationStatus || 'pending'}`
                          : 'Self-owned'}
                        {' · '}{vehicle.isActive && vehicle.status === 'active' ? 'Approved and active' : 'Pending / inactive'}
                      </div>
                    </div>
                  )) : <span style={{ color: '#6b7280', fontSize: 12 }}>No vehicle registered</span>}
                </div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Status</span><span className="detail-val" style={{ color: getStatusColor(selectedDriver.status), fontWeight: 600 }}>{selectedDriver.status}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Rating</span><span className="detail-val">{getDriverRating(selectedDriver) ? `⭐ ${getDriverRating(selectedDriver).toFixed(1)}` : 'No ratings yet'}</span></div>
                <div style={{ margin: '10px 0 14px' }}>
                  <strong style={{ display: 'block', marginBottom: 8 }}>Recent passenger reviews</strong>
                  {selectedDriver.recentReviews?.length ? selectedDriver.recentReviews.map((review, index) => (
                    <div key={`${review.createdAt}-${index}`} style={{ padding: 10, marginBottom: 6, borderRadius: 8, background: 'white' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                        <strong>{review.passengerName || 'Passenger'}</strong>
                        <span style={{ color: '#b45309' }}>★ {Number(review.rating).toFixed(1)}/5</span>
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: 12, color: '#4b5563', overflowWrap: 'anywhere' }}>{review.comment}</p>
                    </div>
                  )) : <span style={{ color: '#6b7280', fontSize: 12 }}>No written reviews yet</span>}
                </div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Joined</span><span className="detail-val">{selectedDriver.createdAt ? new Date(selectedDriver.createdAt).toLocaleDateString() : '—'}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Last Active</span><span className="detail-val">{selectedDriver.user?.lastSeen ? new Date(selectedDriver.user.lastSeen).toLocaleString() : 'No activity recorded'}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Total Trips</span><span className="detail-val">{selectedDriver.totalTrips || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Completed</span><span className="detail-val">{selectedDriver.completedTrips || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Cancelled</span><span className="detail-val">{selectedDriver.cancelledTrips || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Complaints</span><span className="detail-val">{selectedDriver.complaints || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Warnings</span><span className="detail-val">{selectedDriver.warnings || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Lost Items</span><span className="detail-val">{selectedDriver.lostItemReports || 0}</span></div>
              </div>
            )}

            {detailTab === 'documents' && (
              <div className="driver-detail">
                {[
                  { label: 'Driving License', url: selectedDriver.licensePhoto, status: selectedDriver.verificationStatus === 'approved' ? 'approved' : 'pending' },
                  { label: 'National ID', url: selectedDriver.nationalIdPhoto, status: selectedDriver.verificationStatus === 'approved' ? 'approved' : 'pending' },
                  { label: 'Vehicle Photo', url: selectedDriver.vehicle?.vehiclePhoto, status: selectedDriver.vehicle?.vehiclePhoto ? 'uploaded' : 'not uploaded' },
                  { label: 'Vehicle Libre', url: selectedDriver.documents?.librePhoto?.data, status: selectedDriver.documents?.librePhoto?.status || 'pending' },
                  { label: 'Registration', url: selectedDriver.vehicle?.registrationPhoto, status: selectedDriver.vehicle?.registrationPhoto ? 'uploaded' : 'not uploaded' },
                  { label: 'Insurance', url: selectedDriver.documents?.insurancePhoto?.data, status: selectedDriver.documents?.insurancePhoto?.status || 'pending' },
                  { label: 'Police Clearance', url: selectedDriver.documents?.policeClearancePhoto?.data, status: selectedDriver.documents?.policeClearancePhoto?.status || 'pending' },
                ].map(doc => (
                  <div key={doc.label} style={{ marginBottom: 12, padding: 14, background: '#f9fafb', borderRadius: 10, border: `1px solid ${getDocStatusColor(doc.status)}30` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{doc.label}</span>
                      <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 8, background: `${getDocStatusColor(doc.status)}15`, color: getDocStatusColor(doc.status), fontWeight: 600 }}>{doc.status}</span>
                    </div>
                    {doc.url ? (
                      <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ display: 'block', marginBottom: 8 }}>
                        <img src={doc.url} alt={doc.label} style={{ width: '100%', maxHeight: 150, objectFit: 'cover', borderRadius: 8, border: '1px solid #e5e7eb' }} />
                      </a>
                    ) : (
                      <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 8, fontStyle: 'italic' }}>No document uploaded</div>
                    )}
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn btn-sm" style={{ background: '#10b981', color: 'white' }} onClick={() => handleApprove(selectedDriver._id)}>Approve</button>
                      <button className="btn btn-sm" style={{ background: '#ef4444', color: 'white' }} onClick={() => handleReject(selectedDriver._id, `${doc.label} not verified`)}>Reject</button>
                      <button className="btn btn-sm" style={{ background: '#f59e0b15', color: '#d97706' }} onClick={() => handleRequestResubmit(selectedDriver._id, doc.label)}>Request Re-submit</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'safety' && (
              <div className="driver-detail">
                <p style={{ margin: '0 0 14px', color: '#6b7280', fontSize: 12 }}>
                  Review official background-check results and training evidence before updating these passenger-visible statuses.
                </p>
                <label style={{ display: 'block', fontWeight: 600, fontSize: 13, marginBottom: 6 }} htmlFor="driver-background-check">
                  Background check
                </label>
                <select
                  id="driver-background-check"
                  value={backgroundCheckStatus}
                  onChange={event => setBackgroundCheckStatus(event.target.value)}
                  style={{ width: '100%', padding: 10, border: '1px solid #d1d5db', borderRadius: 8, marginBottom: 8 }}
                >
                  <option value="pending">Pending review</option>
                  <option value="cleared">Cleared</option>
                  <option value="failed">Failed</option>
                  <option value="not_required">Not required</option>
                </select>
                {selectedDriver.backgroundCheckReviewedAt && (
                  <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 14 }}>
                    Last reviewed: {new Date(selectedDriver.backgroundCheckReviewedAt).toLocaleDateString()}
                    {selectedDriver.backgroundCheckReviewedBy?.firstName
                      ? ` by ${selectedDriver.backgroundCheckReviewedBy.firstName} ${selectedDriver.backgroundCheckReviewedBy.lastName || ''}`
                      : ''}
                  </div>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13, margin: '14px 0' }}>
                  <input
                    type="checkbox"
                    checked={safetyTrainingCompleted}
                    onChange={event => setSafetyTrainingCompleted(event.target.checked)}
                  />
                  Safety training completed and verified
                </label>
                {selectedDriver.safetyTrainingReviewedAt && (
                  <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 14 }}>
                    Last reviewed: {new Date(selectedDriver.safetyTrainingReviewedAt).toLocaleDateString()}
                    {selectedDriver.safetyTrainingVerifiedBy?.firstName
                      ? ` by ${selectedDriver.safetyTrainingVerifiedBy.firstName} ${selectedDriver.safetyTrainingVerifiedBy.lastName || ''}`
                      : ''}
                    {selectedDriver.safetyTrainingDate
                      ? ` · Completed ${new Date(selectedDriver.safetyTrainingDate).toLocaleDateString()}`
                      : ''}
                  </div>
                )}
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={safetyReviewSaving}
                  onClick={handleSaveSafetyChecks}
                >
                  {safetyReviewSaving ? 'Saving…' : 'Save Safety Checks'}
                </button>
              </div>
            )}

            {detailTab === 'performance' && (
              <div className="driver-detail">
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Rating</span><span className="detail-val">{getDriverRating(selectedDriver) ? `⭐ ${getDriverRating(selectedDriver).toFixed(1)}` : 'No ratings yet'}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Total Trips</span><span className="detail-val">{selectedDriver.totalTrips || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Completed</span><span className="detail-val">{selectedDriver.completedTrips || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Cancelled</span><span className="detail-val">{selectedDriver.cancelledTrips || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Completion Rate</span><span className="detail-val">{selectedDriver.totalTrips > 0 ? ((selectedDriver.completedTrips / selectedDriver.totalTrips) * 100).toFixed(1) : 0}%</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Avg Response Time</span><span className="detail-val">{selectedDriver.avgResponseTime > 0 ? `${selectedDriver.avgResponseTime} min` : 'No data yet'}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Complaints</span><span className="detail-val" style={{ color: (selectedDriver.complaints || 0) > 0 ? '#ef4444' : '#10b981' }}>{selectedDriver.complaints || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Warnings</span><span className="detail-val" style={{ color: (selectedDriver.warnings || 0) > 0 ? '#f59e0b' : '#10b981' }}>{selectedDriver.warnings || 0}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Lost Item Reports</span><span className="detail-val">{selectedDriver.lostItemReports || 0}</span></div>
                {selectedDriver.totalRatings > 0 && selectedDriver.rating < 3.5 && <div style={{ marginTop: 8, padding: 8, background: '#fef2f2', borderRadius: 6, border: '1px solid #fecaca' }}><span style={{ fontSize: 11, color: '#dc2626', fontWeight: 600 }}>Low Rating Flag - Driver requires attention</span></div>}
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Completion Rate</div>
                  <div style={{ height: 8, borderRadius: 4, background: '#e5e7eb', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${selectedDriver.totalTrips > 0 ? (selectedDriver.completedTrips / selectedDriver.totalTrips) * 100 : 0}%`, background: 'linear-gradient(90deg, #10b981, #059669)', borderRadius: 4 }} />
                  </div>
                </div>
                <div style={{ marginTop: 12 }}><button className="btn btn-primary" style={{ background: '#3b82f6' }} onClick={() => handleViewTrips(selectedDriver._id)}>View Trip Details</button></div>
              </div>
            )}

            {detailTab === 'financial' && (
              <div className="driver-detail">
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Total Earnings</span><span className="detail-val" style={{ color: '#10b981', fontWeight: 600 }}>ETB {(selectedDriver.totalEarnings || 0).toLocaleString()}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">Commission Paid</span><span className="detail-val" style={{ color: '#7c3aed' }}>ETB {(selectedDriver.commissionPaid || 0).toLocaleString()}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Net Earnings</span><span className="detail-val">ETB {(selectedDriver.netEarnings || 0).toLocaleString()}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: 'white', marginBottom: 6 }}><span className="detail-key">This Month</span><span className="detail-val" style={{ color: '#059669' }}>ETB {(selectedDriver.monthlyEarnings || 0).toLocaleString()}</span></div>
                <div className="detail-row" style={{ padding: '10px 12px', borderRadius: 8, background: '#f9fafb', marginBottom: 6 }}><span className="detail-key">Avg per Trip</span><span className="detail-val">ETB {selectedDriver.totalTrips > 0 ? Math.round((selectedDriver.totalEarnings || 0) / selectedDriver.totalTrips).toLocaleString() : 0}</span></div>
                <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => handleViewTrips(selectedDriver._id)}>View Trip Breakdown</button>
                </div>
              </div>
            )}

            {detailTab === 'actions' && (
              <div className="driver-detail">
                <div style={{ display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 12, background: '#f9fafb', borderRadius: 8 }}>
                    <span style={{ fontWeight: 600 }}>Account Status</span>
                    <button className="btn btn-sm" style={{ background: selectedDriver.status === 'active' ? '#10b981' : '#6b7280', color: 'white' }} onClick={() => selectedDriver.status === 'active' ? handleSuspend(selectedDriver._id, 'Deactivated by admin') : handleReactivate(selectedDriver._id)}>
                      {selectedDriver.status === 'active' ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                  <button className="btn" style={{ background: '#eff6ff', color: '#2563eb', display: 'flex', alignItems: 'center', gap: 8, padding: 12 }} onClick={() => setShowMessageModal(true)}><FaEnvelope /> Send Message</button>
                  <button className="btn" style={{ background: '#fef3c7', color: '#b45309', display: 'flex', alignItems: 'center', gap: 8, padding: 12 }} onClick={() => setShowWarnModal(true)}><FaExclamationTriangle /> Issue Warning</button>
                  <button className="btn" style={{ background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', gap: 8, padding: 12 }} onClick={() => setShowSuspendModal(true)}><FaBan /> Suspend Driver</button>
                  <button className="btn" style={{ background: '#7f1d1d15', color: '#7f1d1d', display: 'flex', alignItems: 'center', gap: 8, padding: 12 }} onClick={() => setShowBanModal(true)}><FaBan /> Permanently Ban</button>
                  {(selectedDriver.status === 'suspended' || selectedDriver.status === 'banned') && <button className="btn" style={{ background: '#dcfce7', color: '#15803d', display: 'flex', alignItems: 'center', gap: 8, padding: 12 }} onClick={() => handleReactivate(selectedDriver._id)}><FaCheck /> Reactivate Driver</button>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== MESSAGE MODAL ===== */}
      {showMessageModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowMessageModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 400, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3>Send Message to {selectedDriver.user?.firstName || selectedDriver.firstName}</h3>
              <button className="modal-close" onClick={() => setShowMessageModal(false)}><FaTimes /></button>
            </div>
            <textarea value={messageText} onChange={e => setMessageText(e.target.value)} placeholder="Type your message..." style={{ width: '100%', minHeight: 100, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, resize: 'vertical' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary" style={{ background: 'linear-gradient(135deg, #3b82f6, #7c3aed)' }} onClick={() => handleSendMessage(selectedDriver._id)}>Send</button>
              <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => setShowMessageModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ===== WARN MODAL ===== */}
      {showWarnModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowWarnModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 400, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3>Issue Warning to {selectedDriver.user?.firstName || selectedDriver.firstName}</h3>
              <button className="modal-close" onClick={() => setShowWarnModal(false)}><FaTimes /></button>
            </div>
            <div className="driver-detail">
              <div className="detail-row"><span className="detail-key">Current Warnings</span><span className="detail-val">{selectedDriver.warnings || 0}</span></div>
            </div>
            <textarea value={warnReason} onChange={e => setWarnReason(e.target.value)} placeholder="Reason for warning..." style={{ width: '100%', minHeight: 80, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, resize: 'vertical', marginTop: 12 }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary" style={{ background: '#f59e0b' }} onClick={() => handleWarn(selectedDriver._id)}>Issue Warning</button>
              <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => setShowWarnModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ===== SUSPEND MODAL ===== */}
      {showSuspendModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowSuspendModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 400, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3>Suspend {selectedDriver.user?.firstName || selectedDriver.firstName}'s Account</h3>
              <button className="modal-close" onClick={() => setShowSuspendModal(false)}><FaTimes /></button>
            </div>
            <div className="driver-detail">
              <div className="detail-row"><span className="detail-key">Status</span><span className="detail-val" style={{ color: getStatusColor(selectedDriver.status) }}>{selectedDriver.status}</span></div>
              <div className="detail-row"><span className="detail-key">Rating</span><span className="detail-val">{getDriverRating(selectedDriver) ? `⭐ ${getDriverRating(selectedDriver).toFixed(1)}` : 'No ratings yet'}</span></div>
              <div className="detail-row"><span className="detail-key">Complaints</span><span className="detail-val">{selectedDriver.complaints || 0}</span></div>
            </div>
            <textarea value={suspendReason} onChange={e => setSuspendReason(e.target.value)} placeholder="Reason for suspension..." style={{ width: '100%', minHeight: 80, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, resize: 'vertical', marginTop: 12 }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn btn-danger" onClick={() => handleSuspend(selectedDriver._id, suspendReason || 'Policy violation')}>Suspend</button>
              <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => setShowSuspendModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ===== BAN MODAL ===== */}
      {showBanModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowBanModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 400, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3>Permanently Ban {selectedDriver.user?.firstName || selectedDriver.firstName}</h3>
              <button className="modal-close" onClick={() => setShowBanModal(false)}><FaTimes /></button>
            </div>
            <div style={{ padding: '12px 0', color: '#ef4444', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
              <FaExclamationTriangle /> This action cannot be undone. The driver will be permanently removed from the platform.
            </div>
            <textarea value={banReason} onChange={e => setBanReason(e.target.value)} placeholder="Reason for permanent ban..." style={{ width: '100%', minHeight: 80, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, resize: 'vertical' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn btn-danger" onClick={() => handleBan(selectedDriver._id, banReason || 'Severe policy violation')}>Ban Permanently</button>
              <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => setShowBanModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ===== ANNOUNCEMENT MODAL ===== */}
      {showAnnouncementModal && (
        <div className="modal-overlay" onClick={() => setShowAnnouncementModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 450, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3><FaBullhorn /> Send Announcement</h3>
              <button className="modal-close" onClick={() => setShowAnnouncementModal(false)}><FaTimes /></button>
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Target Audience</label>
              <select value={announcementTarget} onChange={e => setAnnouncementTarget(e.target.value)} style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid #e5e7eb', fontSize: 13 }}>
                <option value="all">All Drivers</option>
                <option value="active">Active Drivers Only</option>
                <option value="suspended">Suspended Drivers Only</option>
                <option value="top_rated">Top Rated (4.5+)</option>
              </select>
            </div>
            <textarea value={announcementText} onChange={e => setAnnouncementText(e.target.value)} placeholder="Type your announcement..." style={{ width: '100%', minHeight: 120, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, resize: 'vertical' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary" style={{ background: 'linear-gradient(135deg, #3b82f6, #7c3aed)' }} onClick={handleSendAnnouncement}>Send Announcement</button>
              <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => setShowAnnouncementModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ===== DISPUTE RESOLVE MODAL ===== */}
      {showDisputeModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowDisputeModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 400, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3>Resolve Dispute</h3>
              <button className="modal-close" onClick={() => setShowDisputeModal(false)}><FaTimes /></button>
            </div>
            <div className="driver-detail">
              <div className="detail-row"><span className="detail-key">Issue</span><span className="detail-val">{selectedDriver.issue}</span></div>
              <div className="detail-row"><span className="detail-key">Amount</span><span className="detail-val">ETB {selectedDriver.amount || 0}</span></div>
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Fare Adjustment (ETB)</label>
              <input type="number" value={fareAdjustment} onChange={e => setFareAdjustment(Number(e.target.value))} placeholder="0" style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid #e5e7eb', fontSize: 13 }} />
            </div>
            <textarea value={disputeResolution} onChange={e => setDisputeResolution(e.target.value)} placeholder="Resolution notes..." style={{ width: '100%', minHeight: 80, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, resize: 'vertical', marginTop: 12 }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary" style={{ background: '#10b981' }} onClick={() => handleResolveDispute(selectedDriver._id)}>Mark Resolved</button>
              <button className="btn" style={{ background: '#f3f4f6' }} onClick={() => setShowDisputeModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ===== TRIPS BREAKDOWN MODAL ===== */}
      {showTripsModal && selectedDriver && (
        <div className="modal-overlay" onClick={() => setShowTripsModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ borderRadius: 20, padding: 24, maxWidth: 600, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div className="modal-header" style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 16, marginBottom: 20 }}>
              <h3>Trip Breakdown - {selectedDriver.user?.firstName || selectedDriver.firstName} {selectedDriver.user?.lastName || selectedDriver.lastName}</h3>
              <button className="modal-close" onClick={() => setShowTripsModal(false)}><FaTimes /></button>
            </div>
            {selectedDriverTrips.length > 0 ? (
              <div className="admin-activity-list">
                {selectedDriverTrips.map(trip => (
                  <div key={trip._id} className="admin-activity-item">
                    <div className="admin-activity-icon" style={{ background: 'rgba(16,185,129,0.08)', color: '#10b981' }}><FaCar /></div>
                    <div className="admin-activity-info" style={{ flex: 1 }}>
                      <div className="admin-activity-text">{trip.from} → {trip.to}</div>
                      <div className="admin-activity-time">{trip.date} · {trip.duration}</div>
                      <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>
                        Base Fare: ETB {trip.fare?.baseFare || 0} | Distance: ETB {trip.fare?.distanceFare || 0} | Commission: ETB {trip.fare?.commission || 0}
                      </div>
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#10b981' }}>
                      ETB {trip.fare?.totalFare || trip.fare || 0}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ padding: 32, textAlign: 'center', color: '#6b7280' }}>No trip data available</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default DriverManagement;
