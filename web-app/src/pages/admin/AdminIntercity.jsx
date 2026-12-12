import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBus, FaEdit, FaPlus, FaTimes } from 'react-icons/fa';
import { adminAPI, ridesAPI, vehiclesAPI } from '../../services/api';
import Modal from '../../components/common/Modal';
import './Admin.css';
import './AdminIntercity.css';

const createEmptyVehicle = () => ({
  vehicleType: 'bus',
  make: '',
  model: '',
  year: new Date().getFullYear(),
  color: '',
  plateNumber: '',
  capacity: 30,
  serviceType: 'intercity',
  driver: '',
  photosText: ''
});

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
  baggagePolicy: '',
  holdDurationMinutes: 60
});

const AdminIntercity = () => {
  const navigate = useNavigate();
  const capacityByType = { minibus: 16, hiace: 12, bus: 30, coach_bus: 30, vip_bus: 24 };
  const [vehicles, setVehicles] = useState([]);
  const [trips, setTrips] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [terminals, setTerminals] = useState([]);
  const [report, setReport] = useState({});
  const [editingTrip, setEditingTrip] = useState(null);
  const [showVehicle, setShowVehicle] = useState(false);
  const [showTrip, setShowTrip] = useState(false);
  const [vehicle, setVehicle] = useState(createEmptyVehicle);
  const [trip, setTrip] = useState(createEmptyTrip);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [savingForm, setSavingForm] = useState(false);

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

  const registerVehicle = async (event) => {
    event.preventDefault();
    setFormError('');
    setSavingForm(true);
    try {
      const { photosText, ...data } = vehicle;
      data.photos = photosText.split(/\r?\n/).map(url => url.trim()).filter(Boolean);
      await vehiclesAPI.adminRegister(data);
      setShowVehicle(false);
      setVehicle(createEmptyVehicle());
      await load();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Failed to register vehicle');
    } finally {
      setSavingForm(false);
    }
  };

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
    setEditingTrip(item);
    setTrip({
      vehicle: item.vehicle?._id || '',
      driver: item.driver?._id || '',
      departureCity: item.departureCity || 'Dire Dawa',
      destinationCity: item.destinationCity || '',
      departureTerminal: item.departureTerminal || '',
      destinationTerminal: item.destinationTerminal || '',
      departureDate: toLocalInput(item.departureTime),
      departureTime: toLocalInput(item.departureTime),
      estimatedArrivalTime: toLocalInput(item.estimatedArrivalTime),
      farePerSeat: item.farePerSeat || '',
      baggagePolicy: item.baggagePolicy || '',
      holdDurationMinutes: item.holdDurationMinutes || 60
    });
    setShowTrip(true);
  };

  const cancelTrip = async (item) => {
    if (!window.confirm(`Cancel the trip to ${item.destinationCity}? Paid passengers will receive DIRS wallet refunds.`)) return;
    try {
      await adminAPI.cancelIntercityTrip(item._id, { reason: 'Cancelled by administrator' });
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to cancel intercity trip');
    }
  };

  const openVehicleForm = () => {
    setFormError('');
    setVehicle(createEmptyVehicle());
    setShowVehicle(true);
  };

  const openTripForm = () => {
    setFormError('');
    setEditingTrip(null);
    setTrip(createEmptyTrip());
    setShowTrip(true);
  };

  const closeVehicleForm = () => {
    if (savingForm) return;
    setShowVehicle(false);
    setFormError('');
  };

  const closeTripForm = () => {
    if (savingForm) return;
    setShowTrip(false);
    setEditingTrip(null);
    setFormError('');
  };

  return (
    <div className="admin-page admin-intercity-page">
      <div className="admin-header intercity-page-header">
        <div>
          <span className="intercity-eyebrow">TRANSPORT MANAGEMENT</span>
          <h1><FaBus /> Intercity Operations</h1>
          <p>Manage your intercity fleet, schedules, bookings, and settlement overview.</p>
        </div>
      </div>
      {error && <div className="intercity-page-error" role="alert">{error}</div>}
      <div className="intercity-page-actions">
        <button className="btn btn-primary" onClick={openVehicleForm}><FaPlus /> Register Vehicle</button>
        <button className="btn btn-primary" onClick={openTripForm}><FaPlus /> Schedule Trip</button>
        <button className="btn btn-ghost" onClick={() => navigate('/admin/configuration')}>Vehicle Categories</button>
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
            <div><strong>{item.make} {item.model}</strong><small>{item.vehicleType} · {item.capacity} seats</small></div>
            <div><span className="intercity-data-label">Plate</span>{item.plateNumber}</div>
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
          <span className="intercity-section-count">{trips.length} trips</span>
        </div>
        <div className="admin-table intercity-table">
        {trips.map(item => (
          <div className="admin-table-row intercity-table-row intercity-trip-row" key={item._id}>
            <div><strong>{item.departureCity} → {item.destinationCity}</strong><small>{item.departureTerminal || 'Terminal not set'} → {item.destinationTerminal || 'Terminal not set'}</small></div>
            <div><span className="intercity-data-label">Departure</span>{new Date(item.departureTime).toLocaleString()}</div>
            <div><span className="intercity-data-label">Vehicle · Fare</span>{item.vehicle?.plateNumber || '—'} · {item.farePerSeat} ETB / seat</div>
            <div><span className="intercity-data-label">Seats · Status</span>{item.status} · {item.seats?.filter(seat => seat.status === 'available').length}/{item.capacity} available · {item.seats?.filter(seat => ['booked', 'occupied'].includes(seat.status)).length} booked</div>
            {item.status === 'scheduled' && item.seats?.every(seat => seat.status === 'available') && (
              <button className="btn btn-ghost btn-sm" onClick={() => beginEditTrip(item)}><FaEdit /> Edit</button>
            )}
            {['scheduled', 'boarding'].includes(item.status) && (
              <button className="btn btn-ghost btn-sm" onClick={() => cancelTrip(item)}><FaTimes /> Cancel & refund</button>
            )}
          </div>
        ))}
        {!trips.length && <div className="intercity-empty-state">No intercity trips scheduled.</div>}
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
              <button className="btn btn-primary btn-sm" onClick={() => processRefund(item._id)}>
                Credit {item.refundAmount} ETB to passenger DIRS wallet
              </button>
            )}
          </div>
        ))}
        {!bookings.length && <div className="intercity-empty-state">No intercity bookings yet.</div>}
        </div>
      </section>

      <Modal isOpen={showVehicle} onClose={closeVehicleForm} title="Register Intercity Vehicle" size="lg">
        <form className="intercity-form" onSubmit={registerVehicle}>
          <p className="intercity-form-intro">Add an active vehicle to the fleet before assigning it to scheduled intercity trips.</p>
          {formError && <div className="intercity-form-error" role="alert">{formError}</div>}
          <section className="intercity-form-section">
            <h4>Vehicle details</h4>
            <div className="intercity-form-grid">
          <label className="intercity-field" htmlFor="intercity-vehicle-type">Vehicle category
          <select id="intercity-vehicle-type" value={vehicle.vehicleType} onChange={e => setVehicle({
            ...vehicle,
            vehicleType: e.target.value,
            capacity: Math.min(vehicle.capacity, capacityByType[e.target.value] || 30)
          })}>
            <option value="minibus">Minibus</option><option value="hiace">Hiace</option><option value="bus">Bus</option><option value="coach_bus">Coach Bus</option><option value="vip_bus">VIP Bus</option>
          </select>
          </label>
          <label className="intercity-field" htmlFor="intercity-vehicle-plate">Plate number
            <input id="intercity-vehicle-plate" required placeholder="e.g. 3-12345" value={vehicle.plateNumber} onChange={e => setVehicle({ ...vehicle, plateNumber: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-vehicle-make">Make
            <input id="intercity-vehicle-make" required placeholder="e.g. Toyota" value={vehicle.make} onChange={e => setVehicle({ ...vehicle, make: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-vehicle-model">Model
            <input id="intercity-vehicle-model" required placeholder="e.g. Coaster" value={vehicle.model} onChange={e => setVehicle({ ...vehicle, model: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-vehicle-year">Manufacture year
            <input id="intercity-vehicle-year" required type="number" min="2000" max={new Date().getFullYear() + 1} value={vehicle.year} onChange={e => setVehicle({ ...vehicle, year: Number(e.target.value) })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-vehicle-color">Colour
            <input id="intercity-vehicle-color" required placeholder="e.g. White" value={vehicle.color} onChange={e => setVehicle({ ...vehicle, color: e.target.value })} />
          </label>
          <label className="intercity-field" htmlFor="intercity-vehicle-capacity">Passenger seat capacity
            <input id="intercity-vehicle-capacity" required type="number" min="1" max={capacityByType[vehicle.vehicleType] || 30} value={vehicle.capacity} onChange={e => setVehicle({ ...vehicle, capacity: Number(e.target.value) })} />
            <small>Maximum {capacityByType[vehicle.vehicleType] || 30} seats for this category.</small>
          </label>
            </div>
          </section>
          <section className="intercity-form-section">
            <h4>Driver and photos</h4>
            <div className="intercity-form-grid">
          <label className="intercity-field" htmlFor="intercity-vehicle-driver">Assigned driver <span className="intercity-optional">(optional)</span>
          <select id="intercity-vehicle-driver" value={vehicle.driver} onChange={e => setVehicle({ ...vehicle, driver: e.target.value })}>
            <option value="">Unassigned driver</option>
            {drivers.map(item => <option key={item._id} value={item._id}>{item.user?.firstName} {item.user?.lastName}</option>)}
          </select>
          </label>
          <label className="intercity-field intercity-field-full" htmlFor="intercity-vehicle-photos">Vehicle photo URLs <span className="intercity-optional">(optional)</span>
            <textarea id="intercity-vehicle-photos" rows="3" placeholder="Paste one publicly accessible image URL per line" value={vehicle.photosText} onChange={e => setVehicle({ ...vehicle, photosText: e.target.value })} />
            <small>Use one image URL per line. Local file paths are not supported here.</small>
          </label>
            </div>
          </section>
          <div className="intercity-form-actions">
            <button className="btn btn-ghost" type="button" onClick={closeVehicleForm} disabled={savingForm}>Cancel</button>
            <button className="btn btn-primary" type="submit" disabled={savingForm}>{savingForm ? 'Registering…' : 'Register Vehicle'}</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showTrip} onClose={closeTripForm} title={editingTrip ? 'Edit Intercity Trip' : 'Schedule Intercity Trip'} size="lg">
        <form className="intercity-form" onSubmit={saveTrip}>
          <p className="intercity-form-intro">Set the route, departure, assigned vehicle, and booking rules for this service.</p>
          {formError && <div className="intercity-form-error" role="alert">{formError}</div>}
          <section className="intercity-form-section">
            <h4>Vehicle and route</h4>
            <div className="intercity-form-grid">
          <label className="intercity-field" htmlFor="intercity-trip-vehicle">Vehicle
          <select id="intercity-trip-vehicle" required disabled={!!editingTrip} value={trip.vehicle} onChange={e => setTrip({ ...trip, vehicle: e.target.value })}>
            <option value="">Vehicle</option>{vehicles.filter(item => item.isActive !== false).map(item => <option key={item._id} value={item._id}>{item.plateNumber} · {item.make} {item.model}</option>)}
          </select>
          </label>
          <label className="intercity-field" htmlFor="intercity-trip-driver">Driver <span className="intercity-optional">(uses vehicle assignment if blank)</span>
          <select id="intercity-trip-driver" disabled={!!editingTrip} value={trip.driver} onChange={e => setTrip({ ...trip, driver: e.target.value })}>
            <option value="">Assigned driver (vehicle default)</option>{drivers.map(item => <option key={item._id} value={item.user?._id || item.user}>{item.user?.firstName || item.firstName} {item.user?.lastName || item.lastName}</option>)}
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
          <label className="intercity-field" htmlFor="intercity-trip-fare">Ticket price per seat (ETB)
            <input id="intercity-trip-fare" required type="number" min="0.01" step="0.01" placeholder="e.g. 800" value={trip.farePerSeat} onChange={e => setTrip({ ...trip, farePerSeat: e.target.value })} />
          </label>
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
            <button className="btn btn-primary" type="submit" disabled={savingForm}>{savingForm ? 'Saving…' : editingTrip ? 'Save Trip Changes' : 'Schedule Trip'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default AdminIntercity;
