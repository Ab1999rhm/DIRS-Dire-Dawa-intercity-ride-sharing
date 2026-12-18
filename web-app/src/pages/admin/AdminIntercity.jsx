import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBus, FaCarSide, FaEdit, FaExchangeAlt, FaPlus, FaTimes, FaTrash } from 'react-icons/fa';
import { adminAPI, ridesAPI, vehiclesAPI } from '../../services/api';
import Modal from '../../components/common/Modal';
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
  holdDurationMinutes: 60
});

const AdminIntercity = () => {
  const navigate = useNavigate();
  const [vehicles, setVehicles] = useState([]);
  const [trips, setTrips] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [terminals, setTerminals] = useState([]);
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
  const [reassignTrip, setReassignTrip] = useState(null);
  const [reassignDriverId, setReassignDriverId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [reassignMarkNoShow, setReassignMarkNoShow] = useState(true);
  const [savingReassign, setSavingReassign] = useState(false);
  const [scheduleFilter, setScheduleFilter] = useState('all');
  const selectedVehicle = vehicles.find(item => String(item._id) === String(trip.vehicle));
  const assignedVehicleDriverId = selectedVehicle?.driver?.user
    ? String(selectedVehicle.driver.user?._id || selectedVehicle.driver.user)
    : '';
  const tripDriverOptions = assignedVehicleDriverId
    ? drivers.filter(item => String(item.user?._id || item.user) === assignedVehicleDriverId)
    : drivers;

  const load = async () => {
    try {
      const [vehicleResult, tripResult, driverResult, bookingResult, reportResult, placesResult] = await Promise.all([
        vehiclesAPI.adminList({ serviceType: 'intercity' }),
        ridesAPI.getIntercityTrips({ status: 'all' }),
        adminAPI.drivers({ status: 'active' }),
        adminAPI.intercityBookings(),
        adminAPI.intercityReport(),
        adminAPI.getPlaces({ type: 'intercity' })
      ]);
      setVehicles(vehicleResult.data.vehicles || []);
      setTrips(tripResult.data.trips || []);
      setDrivers(driverResult.data?.drivers || []);
      setBookings(bookingResult.data.bookings || []);
      setReport(reportResult.data || {});
      setTerminals((placesResult.data.places || []).filter(place => place.category === 'terminal' && place.isActive !== false));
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
        setTrip((current) => current.fareOverrideEnabled
          ? current
          : { ...current, farePerSeat: String(quote.farePerSeat) });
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
    trip.estimatedArrivalTime
  ]);

  const saveTrip = async (event) => {
    event.preventDefault();
    setFormError('');
    setSavingForm(true);
    try {
      if (editingTrip) {
        await ridesAPI.updateIntercityTrip(editingTrip._id, trip);
      } else {
        await ridesAPI.createIntercityTrip(trip);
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
      fareOverrideEnabled: item.farePricing?.source !== 'tariff',
      baggagePolicy: item.baggagePolicy || '',
      holdDurationMinutes: item.holdDurationMinutes || 60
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

  return (
    <div className="admin-page admin-intercity-page">
      <header className="admin-management-hero intercity-management-hero">
        <div className="admin-management-hero-icon"><FaBus /></div>
        <div className="admin-management-hero-copy">
          <span className="admin-management-eyebrow">TRANSPORT MANAGEMENT</span>
          <h1>Intercity Operations</h1>
          <p>Manage schedules, bookings, and settlement. Scheduled prices are calculated from the saved intercity vehicle tariff and locked per seat; a trip-specific override is available.</p>
        </div>
      </header>
      {error && <div className="intercity-page-error" role="alert">{error}</div>}
      <div className="intercity-page-actions">
        <button className="btn btn-ghost" onClick={() => navigate('/admin/configuration?tab=vehicles&view=fleet')}><FaBus /> Manage Fleet Vehicles</button>
        <button className="btn btn-primary" onClick={openTripForm}><FaPlus /> Schedule Trip</button>
        <button className="btn btn-ghost" onClick={() => navigate('/admin/configuration?tab=vehicles')}>Vehicle Categories</button>
        <button className="btn btn-ghost" onClick={() => navigate('/admin/places')}>Destinations & Terminals</button>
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
          <div><span className="intercity-eyebrow">FLEET</span><h2>Vehicles</h2></div>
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
          <div><span className="intercity-eyebrow">SCHEDULE</span><h2>Scheduled Trips</h2></div>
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
            <div><strong>{item.departureCity} → {item.destinationCity}</strong><small>{item.departureTerminal || 'Terminal not set'} → {item.destinationTerminal || 'Terminal not set'}</small></div>
            <div><span className="intercity-data-label">Departure</span>{new Date(item.departureTime).toLocaleString()}</div>
            <div>
              <span className="intercity-data-label">Vehicle · Fare</span>
              {item.vehicle?.plateNumber || '—'} · {item.farePerSeat} ETB / seat · {item.farePricing?.source === 'tariff' ? 'Tariff' : 'Manual'}
            </div>
            <div>
              <span className="intercity-data-label">Seats · Status</span>
              {item.status} · {item.seats?.filter(seat => seat.status === 'available').length}/{item.capacity} available · {item.seats?.filter(seat => ['booked', 'occupied'].includes(seat.status)).length} booked
              {['scheduled', 'boarding'].includes(item.status) && item.departureTime && new Date(item.departureTime) <= new Date() && (
                <small style={{ display: 'block', color: '#dc2626', fontWeight: 600 }}>Overdue / Not departed</small>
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
                  <button className="btn btn-ghost btn-sm" onClick={() => openReassignModal(item)} title="Reassign driver"><FaExchangeAlt /> Reassign Driver</button>
                  <button className="btn btn-ghost btn-sm intercity-cancel-button" onClick={() => cancelTrip(item)} title="Cancel trip and refund passengers"><FaTimes /> Cancel & refund</button>
                </>
              )}
              {['boarding', 'in_progress'].includes(item.status) && (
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
          <div><span className="intercity-eyebrow">PASSENGERS</span><h2>Intercity Bookings</h2></div>
          <span className="intercity-section-count">{bookings.length} bookings</span>
        </div>
        <div className="admin-table intercity-table">
        {bookings.map(item => (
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
        ))}
        {!bookings.length && <div className="intercity-empty-state">No intercity bookings yet.</div>}
        </div>
      </section>

      <Modal isOpen={showTrip} onClose={closeTripForm} title={editingTrip ? 'Edit Intercity Trip' : 'Schedule Intercity Trip'} size="lg">
        <form className="intercity-form" onSubmit={saveTrip}>
          <p className="intercity-form-intro">Set the route, departure, assigned vehicle, and booking rules for this service.</p>
          <p className="intercity-form-intro">The tariff-based seat price is saved with the trip, so later tariff changes do not alter existing bookings.</p>
          {formError && <div className="intercity-form-error" role="alert">{formError}</div>}
          <section className="intercity-form-section">
            <h4>Vehicle and route</h4>
            <div className="intercity-form-grid">
          <label className="intercity-field" htmlFor="intercity-trip-vehicle">Vehicle
          <select id="intercity-trip-vehicle" required value={trip.vehicle} onChange={e => {
            const selected = vehicles.find(item => String(item._id) === e.target.value);
            const assignedDriverId = selected?.driver?.user
              ? String(selected.driver.user?._id || selected.driver.user)
              : '';
            setTrip({ ...trip, vehicle: e.target.value, driver: assignedDriverId });
          }}>
            <option value="">Vehicle</option>{vehicles.filter(item => item.isActive !== false).map(item => <option key={item._id} value={item._id}>{item.plateNumber} · {item.make} {item.model}</option>)}
          </select>
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-driver">Driver <span className="intercity-optional">{assignedVehicleDriverId ? '(assigned to vehicle)' : '(required for an unassigned vehicle)'}</span>
          <select id="intercity-trip-driver" required={!assignedVehicleDriverId} value={trip.driver} onChange={e => setTrip({ ...trip, driver: e.target.value })}>
            {assignedVehicleDriverId
              ? tripDriverOptions.map(item => <option key={item._id} value={item.user?._id || item.user}>{item.user?.firstName || item.firstName} {item.user?.lastName || item.lastName}</option>)
              : <><option value="">Select a driver</option>{tripDriverOptions.map(item => <option key={item._id} value={item.user?._id || item.user}>{item.user?.firstName || item.firstName} {item.user?.lastName || item.lastName}</option>)}</>}
          </select>
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-from">Departure city
            <input id="intercity-trip-from" required value={trip.departureCity} onChange={e => setTrip({ ...trip, departureCity: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-to">Destination city
            <input id="intercity-trip-to" required placeholder="e.g. Harar" value={trip.destinationCity} onChange={e => setTrip({ ...trip, destinationCity: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-departure-terminal">Departure terminal <span className="intercity-optional">(optional)</span>
            <input id="intercity-trip-departure-terminal" list="intercity-terminals" placeholder="Choose or enter a terminal" value={trip.departureTerminal} onChange={e => setTrip({ ...trip, departureTerminal: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-destination-terminal">Destination terminal <span className="intercity-optional">(optional)</span>
            <input id="intercity-trip-destination-terminal" list="intercity-terminals" placeholder="Choose or enter a terminal" value={trip.destinationTerminal} onChange={e => setTrip({ ...trip, destinationTerminal: e.target.value })} />
          </label>
          <datalist id="intercity-terminals">
            {terminals.map(item => <option key={item._id} value={item.name} label={item.city} />)}
          </datalist>
            </div>
          </section>
          <section className="intercity-form-section">
            <h4>Departure and booking settings</h4>
            <div className="intercity-form-grid">
          <label className="intercity-field" htmlFor="intercity-trip-departure-time">Departure date and time
            <input id="intercity-trip-departure-time" required type="datetime-local" value={trip.departureTime} onChange={e => setTrip({ ...trip, departureTime: e.target.value, departureDate: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-arrival-time">Estimated arrival <span className="intercity-optional">(optional)</span>
            <input id="intercity-trip-arrival-time" type="datetime-local" value={trip.estimatedArrivalTime} onChange={e => setTrip({ ...trip, estimatedArrivalTime: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-fare">
            Ticket price per seat (ETB) {trip.fareOverrideEnabled ? '· Manual override' : '· From intercity tariff'}
            <input
              id="intercity-trip-fare"
              required={trip.fareOverrideEnabled}
              type="number"
              min="0.01"
              step="0.01"
              placeholder={fareQuoteLoading ? 'Calculating…' : 'Calculated from tariff'}
              value={trip.farePerSeat}
              readOnly={!trip.fareOverrideEnabled}
              onChange={e => setTrip({ ...trip, farePerSeat: e.target.value })}
            />
          </label>
          <label className="intercity-field intercity-field-full" htmlFor="intercity-trip-fare-override">
            <span>
              <input
                id="intercity-trip-fare-override"
                type="checkbox"
                checked={trip.fareOverrideEnabled}
                onChange={e => setTrip(current => ({
                  ...current,
                  fareOverrideEnabled: e.target.checked,
                  farePerSeat: !e.target.checked && fareQuote
                    ? String(fareQuote.farePerSeat)
                    : current.farePerSeat
                }))}
              />
              Set a manual per-seat price for this trip
            </span>
          </label>
          {(fareQuoteLoading || fareQuoteError || fareQuote?.farePricing?.fareBreakdown) && (
            <div className="intercity-field intercity-field-full" role={fareQuoteError ? 'alert' : 'status'}>
              {fareQuoteLoading && <small>Calculating the route fare from the saved intercity tariff…</small>}
              {fareQuoteError && (
                <small>
                  {trip.fareOverrideEnabled
                    ? `Tariff preview unavailable; the manual price will be used. ${fareQuoteError}`
                    : fareQuoteError}
                </small>
              )}
              {fareQuote?.farePricing?.fareBreakdown && (
                <small>
                  Calculated fare: {fareQuote.farePricing.distanceKm} km · {fareQuote.farePricing.durationMinutes} min ·
                  base {fareQuote.farePricing.fareBreakdown.baseFare} + distance {fareQuote.farePricing.fareBreakdown.distanceFare} +
                  time {fareQuote.farePricing.fareBreakdown.timeFare} ETB = {fareQuote.farePricing.calculatedFarePerSeat} ETB / seat
                  {fareQuote.pricingConfigured ? ' (saved category/zone tariff)' : ' (default intercity rates; no matching saved tariff)'}.
                  {trip.fareOverrideEnabled && ` Charged price: ${trip.farePerSeat} ETB / seat.`}
                </small>
              )}
            </div>
          )}
          <label className="intercity-field" htmlFor="intercity-trip-hold-duration">Seat hold duration (minutes)
            <input id="intercity-trip-hold-duration" type="number" min="1" max="120" value={trip.holdDurationMinutes} onChange={e => setTrip({ ...trip, holdDurationMinutes: Number(e.target.value) })} />
            <small>How long a passenger has to finish payment. Choose 1–120 minutes.</small>
          </label>
          <label className="intercity-field intercity-field-full" htmlFor="intercity-trip-baggage">Baggage policy <span className="intercity-optional">(optional)</span>
            <textarea id="intercity-trip-baggage" rows="3" placeholder="Describe baggage allowance or restrictions" value={trip.baggagePolicy} onChange={e => setTrip({ ...trip, baggagePolicy: e.target.value })} />
          </label>
            </div>
          </section>
          <div className="intercity-form-actions">
            <button className="btn btn-ghost" type="button" onClick={closeTripForm} disabled={savingForm}>Cancel</button>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={savingForm || fareQuoteLoading || (!trip.fareOverrideEnabled && !fareQuote)}
            >
              {savingForm ? 'Saving…' : editingTrip ? 'Save Trip Changes' : 'Schedule Trip'}
            </button>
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
