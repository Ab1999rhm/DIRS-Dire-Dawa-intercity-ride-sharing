import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaHistory, FaSearch, FaCalendarAlt, FaRoute, FaWallet, FaStar, FaClock, FaCar, FaRedo, FaQuestionCircle, FaHandHoldingUsd } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { ridesAPI } from '../../services/api';
import { collapseExpiredUnpaidIntercityBookings, isExpiredUnpaidIntercityBooking } from '../../utils/intercityBookings';
import { Card, Button, Input, Badge, StatusBadge, SkeletonCard, Modal } from '../../components/common';
import { EmptyStateIllustration } from '../../components/common/Backgrounds';
import { useToast } from '../../components/common/Toast';
import './Passenger.css';

const PassengerHistory = () => {
  const { t } = useLanguage();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [stats, setStats] = useState({ totalTrips: 0, totalSpent: 0, avgRating: 0 });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [refundRequestTrip, setRefundRequestTrip] = useState(null);
  const [refundRequestReason, setRefundRequestReason] = useState('');
  const [submittingRefundRequest, setSubmittingRefundRequest] = useState(false);
  const limit = 10;

  useEffect(() => {
    setPage(1);
  }, [statusFilter, dateFilter, searchQuery, fromDate, toDate]);

  const exportCSV = () => {
    const headers = ['Date', 'Pickup', 'Dropoff', 'Distance', 'Duration', 'Fare', 'Status', 'Driver'];
    const rows = filteredTrips.map(trip => [
      new Date(trip.createdAt).toLocaleDateString(),
      trip.pickupLocation?.address || '',
      trip.dropoffLocation?.address || '',
      trip.distance || '',
      trip.duration || '',
      trip.fare?.totalFare || trip.fare?.total || 0,
      trip.status || '',
      trip.driver ? `${trip.driver.firstName} ${trip.driver.lastName}` : ''
    ]);
    const csv = [headers, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trip-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    fetchHistory();
  }, [page, statusFilter, searchQuery, fromDate, toDate]);

  const fetchHistory = async () => {
    setLoading(true);
    try {
      const params = {
        limit,
        page,
        includeIntercity: 'true',
        tzOffset: String(new Date().getTimezoneOffset()),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
      };
      const res = await ridesAPI.passengerTrips(params);
      const responseData = res.data;
      const standardTrips = Array.isArray(responseData)
        ? responseData
        : (responseData?.trips || []);
      const rawIntercityBookings = responseData?.intercityBookings || [];
      const collapsedIntercity = collapseExpiredUnpaidIntercityBookings(rawIntercityBookings);
      const intercityBookingIds = new Set(rawIntercityBookings.map(booking => String(booking._id)));
      const normalizedIntercityBookings = collapsedIntercity.map(({ booking, groupedCount }) => {
        const vehicleTrip = booking.vehicleTrip || {};
        const expiredUnpaid = isExpiredUnpaidIntercityBooking(booking);
        const departureMs = vehicleTrip.departureTime ? new Date(vehicleTrip.departureTime).getTime() : null;
        const isPastUnfinished = !expiredUnpaid
          && !['completed', 'cancelled'].includes(vehicleTrip.status)
          && ['confirmed', 'checked_in', 'reserved'].includes(booking.bookingStatus)
          && departureMs !== null
          && departureMs + 120 * 60_000 < Date.now();
        const status = ['cancelled', 'expired', 'refunded'].includes(booking.bookingStatus)
          || vehicleTrip.status === 'cancelled'
          || expiredUnpaid
          ? 'cancelled'
          : vehicleTrip.status === 'completed'
            ? 'completed'
            : ['reserved', 'confirmed', 'checked_in'].includes(booking.bookingStatus)
              ? 'active'
              : 'pending';
        const estimatedDuration = vehicleTrip.departureTime && vehicleTrip.estimatedArrivalTime
          ? Math.max(0, Math.round((new Date(vehicleTrip.estimatedArrivalTime) - new Date(vehicleTrip.departureTime)) / 60000))
          : null;
        return {
          ...booking,
          _id: booking._id,
          rideType: 'intercity',
          status,
          isExpiredUnpaid: expiredUnpaid,
          isOverdueUnfinished: isPastUnfinished || vehicleTrip.delayStatus === 'overdue',
          groupedAttemptsCount: Math.max(Number(booking.groupedAttemptsCount) || 1, groupedCount),
          pickupLocation: booking.pickupLocation || { address: vehicleTrip.departureCity || 'Dire Dawa' },
          dropoffLocation: booking.dropoffLocation || { address: vehicleTrip.destinationCity || 'Destination' },
          fare: { totalFare: booking.finalFare || booking.estimatedFare || 0 },
          vehicleType: vehicleTrip.vehicleType || 'Intercity',
          actualDuration: booking.checkedInAt && vehicleTrip.estimatedArrivalTime
            ? Math.max(0, Math.round((new Date(vehicleTrip.estimatedArrivalTime) - new Date(booking.checkedInAt)) / 60000))
            : estimatedDuration
        };
      });
      const standardTripsWithoutDuplicates = standardTrips.filter(trip => {
        const rideRequestId = trip.rideRequest?._id || trip.rideRequest;
        return !rideRequestId || !intercityBookingIds.has(String(rideRequestId));
      });
      const tripsData = [...standardTripsWithoutDuplicates, ...normalizedIntercityBookings]
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      setTrips(tripsData);
      const totalPagesFromApi = Number(responseData?.pages);
      const totalFromApi = Number(responseData?.total);
      setTotalPages(Math.max(1, totalPagesFromApi || Math.ceil((totalFromApi || tripsData.length) / limit)));

      if (responseData?.summary) {
        setStats({
          totalTrips: responseData.summary.totalTrips ?? tripsData.length,
          totalSpent: Number(responseData.summary.totalSpent || 0),
          avgRating: responseData.summary.avgRating ?? '—'
        });
      } else {
        const totalSpent = tripsData
          .filter(trip => {
            if (trip.rideType === 'intercity') {
              return trip.paymentStatus === 'completed' && trip.status !== 'cancelled';
            }
            return trip.status === 'completed';
          })
          .reduce((sum, trip) => sum + (Number(trip.fare?.total) || Number(trip.fare?.totalFare) || trip.estimatedFare || 0), 0);
        const ratedTrips = tripsData
          .map(trip => Number(trip.passengerRating?.rating ?? trip.rating?.rating ?? trip.rating))
          .filter(rating => Number.isFinite(rating) && rating > 0);
        const avgRating = ratedTrips.length > 0
          ? (ratedTrips.reduce((sum, rating) => sum + rating, 0) / ratedTrips.length).toFixed(1)
          : '—';
        setStats({
          totalTrips: totalFromApi || tripsData.length,
          totalSpent: Math.round(totalSpent * 100) / 100,
          avgRating
        });
      }
    } catch (err) {
      toast.error('Failed to load history');
    } finally {
      setLoading(false);
    }
  };

  const submitRefundRequest = async () => {
    const reason = refundRequestReason.trim();
    if (!refundRequestTrip || !reason) {
      toast.error('Enter a reason for your refund request');
      return;
    }

    setSubmittingRefundRequest(true);
    try {
      await ridesAPI.requestTripRefund(refundRequestTrip._id, { reason });
      toast.success('Refund request sent to the admin for review');
      setRefundRequestTrip(null);
      setRefundRequestReason('');
      await fetchHistory();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Unable to submit refund request');
    } finally {
      setSubmittingRefundRequest(false);
    }
  };

  const filteredTrips = trips.filter(trip => {
    const matchesSearch = !searchQuery ||
      trip.pickupLocation?.address?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      trip.dropoffLocation?.address?.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;

    if (statusFilter !== 'all') {
      const matchesStatus = statusFilter === 'active'
        ? trip.status === 'active' || ['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip.status)
        : trip.status === statusFilter;
      if (!matchesStatus) return false;
    }

    const tripDate = new Date(trip.createdAt);
    if (fromDate) {
      const from = /^\d{4}-\d{2}-\d{2}$/.test(fromDate)
        ? new Date(`${fromDate}T00:00:00`)
        : new Date(fromDate);
      from.setHours(0, 0, 0, 0);
      if (tripDate < from) return false;
    }
    if (toDate) {
      const to = /^\d{4}-\d{2}-\d{2}$/.test(toDate)
        ? new Date(`${toDate}T23:59:59.999`)
        : new Date(toDate);
      to.setHours(23, 59, 59, 999);
      if (tripDate > to) return false;
    }
    if (!fromDate && !toDate) {
      if (dateFilter === 'all') return true;
      const now = new Date();
      if (dateFilter === 'today') return tripDate.toDateString() === now.toDateString();
      if (dateFilter === 'week') {
        const weekAgo = new Date(now.setDate(now.getDate() - 7));
        return tripDate >= weekAgo;
      }
      if (dateFilter === 'month') {
        const monthAgo = new Date(now.setMonth(now.getMonth() - 1));
        return tripDate >= monthAgo;
      }
    }
    return true;
  });

  return (
    <div className="passenger-page passenger-history-page">
      <div className="history-page-header">
        <div>
          <span className="history-page-kicker">Passenger activity</span>
          <h1 className="page-title"><FaHistory /> {t('passenger.history') || 'Trip History'}</h1>
          <p>Review completed, active, and cancelled trips in one place.</p>
        </div>
      </div>

      <div className="history-stats">
        <Card className="history-stat stat-trips" hover>
          <div className="history-stat-icon"><FaCar /></div>
          <div className="history-stat-copy">
            <span className="history-stat-value">{stats.totalTrips}</span>
            <span className="history-stat-label">{t('passenger.totalTrips')}</span>
          </div>
        </Card>
        <Card className="history-stat stat-spent" hover>
          <div className="history-stat-icon"><FaWallet /></div>
          <div className="history-stat-copy">
            <span className="history-stat-value">ETB {stats.totalSpent.toLocaleString()}</span>
            <span className="history-stat-label">{t('passenger.totalSpent')}</span>
          </div>
        </Card>
        <Card className="history-stat stat-rating" hover>
          <div className="history-stat-icon"><FaStar /></div>
          <div className="history-stat-copy">
            <span className="history-stat-value">{stats.avgRating}</span>
            <span className="history-stat-label">{t('passenger.avgRating')}</span>
          </div>
        </Card>
      </div>

      <div className="history-status-tabs" role="tablist" aria-label="Filter by status">
        {[
          { key: 'all', labelKey: 'passenger.all' },
          { key: 'active', labelKey: 'passenger.activeStatus' },
          { key: 'completed', labelKey: 'passenger.completed' },
          { key: 'cancelled', labelKey: 'passenger.cancelled' },
        ].map(tab => (
          <button
            key={tab.key}
            role="tab"
            aria-selected={statusFilter === tab.key}
            className={`history-status-tab ${statusFilter === tab.key ? 'active' : ''}`}
            onClick={() => setStatusFilter(tab.key)}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <div className="search-box">
          <FaSearch />
          <input
            type="text"
            placeholder={t('passenger.searchTrips') || 'Search trips...'}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="history-date-filters">
          <div className="history-date-field">
            <label htmlFor="history-from-date" className="history-date-label">
              {t('passenger.fromDate') || 'From Date'}
            </label>
            <input
              id="history-from-date"
              type="date"
              className="history-date-input"
              value={fromDate}
              onChange={e => { setFromDate(e.target.value); setDateFilter('all'); }}
              aria-label={t('passenger.fromDate') || 'From Date'}
            />
          </div>
          <span className="history-date-separator">to</span>
          <div className="history-date-field">
            <label htmlFor="history-to-date" className="history-date-label">
              {t('passenger.toDate') || 'To Date'}
            </label>
            <input
              id="history-to-date"
              type="date"
              className="history-date-input"
              value={toDate}
              onChange={e => { setToDate(e.target.value); setDateFilter('all'); }}
              aria-label={t('passenger.toDate') || 'To Date'}
            />
          </div>
          {(fromDate || toDate) && (
            <button
              type="button"
              className="history-clear-dates-btn"
              onClick={() => { setFromDate(''); setToDate(''); }}
            >
              {t('passenger.clear') || 'Clear'}
            </button>
          )}
          <button
            type="button"
            className="history-export-btn"
            onClick={exportCSV}
          >
            {t('passenger.exportHistory') || 'Export CSV'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="trips-list">
          {[1, 2, 3, 4].map(i => <SkeletonCard key={i} lines={3} />)}
        </div>
      ) : filteredTrips.length === 0 ? (
        <Card>
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <EmptyStateIllustration type="history" />
            <h3 style={{ marginTop: 16, fontWeight: 700 }}>{t('passenger.noHistory')}</h3>
            <p className="text-muted" style={{ marginTop: 8 }}>{t('passenger.noHistoryDesc')}</p>
          </div>
        </Card>
      ) : (
        <div className="trips-list">
          {filteredTrips.map(trip => (
            <Card key={trip._id} className="trip-list-item" hover>
              <div className="trip-item-header">
                <div className="trip-item-date">
                  <FaClock size={12} />
                  {new Date(trip.createdAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </div>
                <StatusBadge status={trip.isExpiredUnpaid ? 'expired' : trip.status} />
              </div>
              {trip.isExpiredUnpaid && (
                <p style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--text-muted)' }}>
                  Unpaid seat hold expired{trip.groupedAttemptsCount > 1 ? ` (${trip.groupedAttemptsCount} attempts grouped)` : ''}
                </p>
              )}
              {trip.isOverdueUnfinished && (
                <p style={{ margin: '4px 0 8px', fontSize: 12, color: '#b45309' }}>
                  Scheduled departure passed — awaiting trip completion or cancellation
                </p>
              )}

              <div className="trip-item-route">
                <div className="route-point">
                  <div className="loc-dot pickup"></div>
                  <span>{trip.pickupLocation?.address || 'Pickup'}</span>
                </div>
                <div className="route-point">
                  <div className="loc-dot dropoff"></div>
                  <span>{trip.dropoffLocation?.address || 'Drop-off'}</span>
                </div>
              </div>

              <div className="trip-item-footer">
                <div className="trip-item-meta">
                  <span><FaCar size={12} /> {trip.vehicleType || 'Car'}</span>
                  <span className="history-trip-type">{trip.rideType === 'intercity' ? 'Intercity' : 'Intra-City'}</span>
                  <span><FaClock size={12} /> {trip.actualDuration || trip.duration
                    ? `${trip.actualDuration || trip.duration} min`
                    : (trip.status === 'cancelled' || trip.isExpiredUnpaid
                      ? 'Cancelled'
                      : trip.status === 'completed'
                        ? 'Duration n/a'
                        : 'Scheduled')}</span>
                  {(trip.passengerRating?.rating || trip.rating) && (
                   <span><FaStar size={12} style={{ color: 'var(--accent)' }} /> {trip.passengerRating?.rating || trip.rating}</span>
                  )}
                </div>
                <span className="trip-item-fare">ETB {Number(trip.fare?.total) || Number(trip.fare?.totalFare) || 0}</span>
              </div>
              {trip.passengerRating?.comment && (
                <p style={{ margin: '8px 0 0', color: 'var(--text-secondary)', fontSize: 13 }}>
                  Your review: “{trip.passengerRating.comment}”
                </p>
              )}
              {trip.rideType !== 'intercity'
                && ['completed', 'cancelled'].includes(trip.status)
                && Number(trip.remainingRefundableAmount) > 0
                && trip.refundStatus !== 'pending' && (
                  <button
                    type="button"
                    className="help-btn"
                    onClick={() => {
                      setRefundRequestTrip(trip);
                      setRefundRequestReason('');
                    }}
                  >
                    <FaHandHoldingUsd size={12} /> {trip.refundStatus === 'processed' ? 'Request remaining refund' : 'Request refund'}
                  </button>
                )}
              {trip.refundStatus === 'pending' && (
                <p className="intercity-refund-note" role="status">
                  Refund request pending admin review — ETB {Number(trip.refundAmount || 0).toFixed(2)}
                </p>
              )}
              {trip.refundStatus === 'rejected' && trip.refundDecisionReason && (
                <p style={{ margin: '8px 0 0', color: '#b91c1c', fontSize: 13 }}>
                  Refund request declined: {trip.refundDecisionReason}
                </p>
              )}
              {trip.driver && (
                <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text-secondary)' }}>
                  {(trip.driver.user?.profilePhoto || trip.driver.profilePhoto) ? (
                    <img src={trip.driver.user?.profilePhoto || trip.driver.profilePhoto} alt="Driver" style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }} />
                  ) : (
                    <div className="cell-avatar" style={{ width: 28, height: 28, fontSize: 10 }}>
                      {(trip.driver.user?.firstName || trip.driver.firstName)?.[0]}{(trip.driver.user?.lastName || trip.driver.lastName)?.[0]}
                    </div>
                  )}
                  {trip.driver.user?.firstName || trip.driver.firstName} {trip.driver.user?.lastName || trip.driver.lastName}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
                    <FaStar size={12} style={{ color: 'var(--accent)' }} />
                    {Number(trip.driver.user?.averageRating) > 0
                      ? Number(trip.driver.user.averageRating).toFixed(1)
                      : 'No ratings yet'}
                  </span>
                </div>
              )}

              <button
                onClick={() => {
                  const params = new URLSearchParams();
                  if (trip.pickupLocation?.address) params.set('pickup', trip.pickupLocation.address);
                  if (trip.dropoffLocation?.address) params.set('dropoff', trip.dropoffLocation.address);
                  const fixCoords = (loc) => {
                    if (!loc?.coordinates) return null;
                    const c = loc.coordinates.coordinates || loc.coordinates;
                    if (!Array.isArray(c) || c.length < 2) return null;
                    let [v1, v2] = [parseFloat(c[0]), parseFloat(c[1])];
                    if (v1 > 30 && v2 < 20) return [v2, v1];
                    return [v1, v2];
                  };
                  const pc = fixCoords(trip.pickupLocation);
                  const dc = fixCoords(trip.dropoffLocation);
                  if (pc) params.set('pickupCoords', JSON.stringify(pc));
                  if (dc) params.set('dropoffCoords', JSON.stringify(dc));
                  if (trip.pickupLocation?.placeId) params.set('pickupPlaceId', trip.pickupLocation.placeId);
                  if (trip.dropoffLocation?.placeId) params.set('dropoffPlaceId', trip.dropoffLocation.placeId);
                  const basePath = trip.rideType === 'intercity' ? '/passenger/intercity' : '/passenger';
                  navigate(`${basePath}?${params.toString()}`);
                }}
                style={{
                  marginTop: 10,
                  width: '100%',
                  padding: '8px 0',
                  borderRadius: 10,
                  border: '1px solid var(--primary)',
                  background: 'transparent',
                  color: 'var(--primary)',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
              >
                <FaRedo size={12} /> {t('passenger.rebook')}
              </button>
              {trip.status === 'completed' && (
                <button
                  className="help-btn"
                  onClick={() => navigate(`/passenger/trip/${trip._id}?help=true`)}
                >
                  <FaQuestionCircle size={12} /> {t('passenger.getHelp')}
                </button>
              )}
            </Card>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="history-pagination" aria-label="Pagination">
          <button
            className="pagination-btn"
            disabled={page <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
          >
            {t('common.previous')}
          </button>
          <span className="pagination-info">{t('passenger.pageOf', { current: page, total: totalPages })}</span>
          <button
            className="pagination-btn"
            disabled={page >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
          >
            {t('common.next')}
          </button>
        </div>
      )}

      <Modal
        isOpen={Boolean(refundRequestTrip)}
        onClose={() => {
          if (submittingRefundRequest) return;
          setRefundRequestTrip(null);
          setRefundRequestReason('');
        }}
        title="Request a trip refund"
        size="sm"
      >
        {refundRequestTrip && (
          <div>
            <p>
              Up to ETB {Number(refundRequestTrip.remainingRefundableAmount || 0).toFixed(2)} remains available.
              The admin will review your request and decide the amount.
            </p>
            <label htmlFor="trip-refund-request-reason">Why are you requesting a refund?</label>
            <textarea
              id="trip-refund-request-reason"
              value={refundRequestReason}
              onChange={event => setRefundRequestReason(event.target.value)}
              maxLength={1000}
              required
              rows={4}
              style={{ width: '100%', marginTop: 8, resize: 'vertical' }}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={submittingRefundRequest}
                onClick={() => {
                  setRefundRequestTrip(null);
                  setRefundRequestReason('');
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submittingRefundRequest || !refundRequestReason.trim()}
                onClick={submitRefundRequest}
              >
                {submittingRefundRequest ? 'Sending…' : 'Submit request'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default PassengerHistory;
