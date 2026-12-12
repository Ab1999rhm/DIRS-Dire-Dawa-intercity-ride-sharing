import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBus, FaEdit, FaPlus, FaTimes } from 'react-icons/fa';
import { adminAPI, ridesAPI, vehiclesAPI } from '../../services/api';
import Modal from '../../components/common/Modal';
import './Admin.css';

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
  const [vehicle, setVehicle] = useState({ vehicleType: 'bus', make: '', model: '', year: new Date().getFullYear(), color: '', plateNumber: '', capacity: 30, serviceType: 'intercity', driver: '', photosText: '' });
  const [trip, setTrip] = useState(createEmptyTrip);
  const [error, setError] = useState('');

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
    try {
      const { photosText, ...data } = vehicle;
      data.photos = photosText.split(/\r?\n/).map(url => url.trim()).filter(Boolean);
      await vehiclesAPI.adminRegister(data);
      setShowVehicle(false);
      setVehicle({ vehicleType: 'bus', make: '', model: '', year: new Date().getFullYear(), color: '', plateNumber: '', capacity: 30, serviceType: 'intercity', driver: '', photosText: '' });
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to register vehicle');
    }
  };

  const saveTrip = async (event) => {
    event.preventDefault();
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
      setError(err.response?.data?.error || 'Failed to schedule trip');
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

  return (
    <div className="admin-page">
      <div className="admin-header"><h1><FaBus /> Intercity Operations</h1></div>
      {error && <div style={{ color: 'var(--danger)' }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button className="btn btn-primary" onClick={() => setShowVehicle(true)}><FaPlus /> Register Vehicle</button>
        <button className="btn btn-primary" onClick={() => { setEditingTrip(null); setTrip(createEmptyTrip()); setShowTrip(true); }}><FaPlus /> Schedule Trip</button>
        <button className="btn btn-ghost" onClick={() => navigate('/admin/configuration')}>Vehicle Categories</button>
        <button className="btn btn-ghost" onClick={() => navigate('/admin/places')}>Destinations & Terminals</button>
      </div>

      <h2>Intercity Performance</h2>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', marginBottom: 20 }}>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{report.totalTrips || 0}</div><div className="admin-stat-label">Trips</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{report.occupancyRate || 0}%</div><div className="admin-stat-label">Seat occupancy</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{Number(report.collectedAmount || 0).toFixed(2)} ETB</div><div className="admin-stat-label">Collected</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{Number(report.platformCommission || 0).toFixed(2)} ETB</div><div className="admin-stat-label">DIRS commission</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{Number(report.driverPayouts || 0).toFixed(2)} ETB</div><div className="admin-stat-label">Credited to driver wallets</div></div></div>
        <div className="admin-stat-card"><div><div className="admin-stat-value">{report.scheduledTrips || 0} / {report.completedTrips || 0} / {report.cancelledTrips || 0}</div><div className="admin-stat-label">Scheduled / completed / cancelled</div></div></div>
      </div>

      <h2>Vehicles</h2>
      <div className="admin-table">
        {vehicles.map(item => (
          <div className="admin-table-row" key={item._id}>
            <div>{item.make} {item.model}</div>
            <div>{item.plateNumber}</div>
            <div>{item.vehicleType} · {item.capacity} seats</div>
            <select value={item.status || (item.isActive ? 'active' : 'inactive')} onChange={e => updateVehicleStatus(item._id, e.target.value)}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        ))}
      </div>

      <h2 style={{ marginTop: 24 }}>Scheduled Trips</h2>
      <div className="admin-table">
        {trips.map(item => (
          <div className="admin-table-row" key={item._id}>
            <div>{item.departureCity} → {item.destinationCity}</div>
            <div>{new Date(item.departureTime).toLocaleString()}</div>
            <div>{item.vehicle?.plateNumber || '—'} · {item.farePerSeat} ETB</div>
            <div>{item.status} · {item.seats?.filter(seat => seat.status === 'available').length}/{item.capacity} available · {item.seats?.filter(seat => ['booked', 'occupied'].includes(seat.status)).length} booked</div>
            {item.status === 'scheduled' && item.seats?.every(seat => seat.status === 'available') && (
              <button className="btn btn-ghost btn-sm" onClick={() => beginEditTrip(item)}><FaEdit /> Edit</button>
            )}
            {['scheduled', 'boarding'].includes(item.status) && (
              <button className="btn btn-ghost btn-sm" onClick={() => cancelTrip(item)}><FaTimes /> Cancel & refund</button>
            )}
          </div>
        ))}
      </div>

      <h2 style={{ marginTop: 24 }}>Intercity Bookings</h2>
      <div className="admin-table">
        {bookings.map(item => (
          <div className="admin-table-row" key={item._id}>
            <div>{item.passenger?.firstName} {item.passenger?.lastName}</div>
            <div>{item.vehicleTrip?.departureCity} → {item.vehicleTrip?.destinationCity}</div>
            <div>{item.selectedSeats?.join(', ')} · {item.estimatedFare} ETB</div>
            <div>{item.bookingStatus} · {item.paymentStatus}</div>
            {item.refundStatus === 'pending' && (
              <button className="btn btn-primary btn-sm" onClick={() => processRefund(item._id)}>
                Credit {item.refundAmount} ETB to passenger DIRS wallet
              </button>
            )}
          </div>
        ))}
        {!bookings.length && <p>No intercity bookings.</p>}
      </div>

      <Modal isOpen={showVehicle} onClose={() => setShowVehicle(false)} title="Register Intercity Vehicle">
        <form onSubmit={registerVehicle} style={{ display: 'grid', gap: 10 }}>
          <select value={vehicle.vehicleType} onChange={e => setVehicle({
            ...vehicle,
            vehicleType: e.target.value,
            capacity: Math.min(vehicle.capacity, capacityByType[e.target.value] || 30)
          })}>
            <option value="minibus">Minibus</option><option value="hiace">Hiace</option><option value="bus">Bus</option><option value="coach_bus">Coach Bus</option><option value="vip_bus">VIP Bus</option>
          </select>
          <input required placeholder="Plate number" value={vehicle.plateNumber} onChange={e => setVehicle({ ...vehicle, plateNumber: e.target.value })} />
          <input required placeholder="Make" value={vehicle.make} onChange={e => setVehicle({ ...vehicle, make: e.target.value })} />
          <input required placeholder="Model" value={vehicle.model} onChange={e => setVehicle({ ...vehicle, model: e.target.value })} />
          <input required type="number" placeholder="Year" value={vehicle.year} onChange={e => setVehicle({ ...vehicle, year: Number(e.target.value) })} />
          <input required placeholder="Colour" value={vehicle.color} onChange={e => setVehicle({ ...vehicle, color: e.target.value })} />
          <input required type="number" min="1" max={capacityByType[vehicle.vehicleType] || 30} placeholder="Seat capacity" value={vehicle.capacity} onChange={e => setVehicle({ ...vehicle, capacity: Number(e.target.value) })} />
          <select value={vehicle.driver} onChange={e => setVehicle({ ...vehicle, driver: e.target.value })}>
            <option value="">Unassigned driver</option>
            {drivers.map(item => <option key={item._id} value={item._id}>{item.user?.firstName} {item.user?.lastName}</option>)}
          </select>
          <textarea placeholder="Vehicle photo URLs (one URL per line)" value={vehicle.photosText} onChange={e => setVehicle({ ...vehicle, photosText: e.target.value })} />
          <button className="btn btn-primary" type="submit">Register Vehicle</button>
        </form>
      </Modal>

      <Modal isOpen={showTrip} onClose={() => { setShowTrip(false); setEditingTrip(null); }} title={editingTrip ? 'Edit Intercity Trip' : 'Schedule Intercity Trip'}>
        <form onSubmit={saveTrip} style={{ display: 'grid', gap: 10 }}>
          <select required disabled={!!editingTrip} value={trip.vehicle} onChange={e => setTrip({ ...trip, vehicle: e.target.value })}>
            <option value="">Vehicle</option>{vehicles.filter(item => item.isActive !== false).map(item => <option key={item._id} value={item._id}>{item.plateNumber} · {item.make} {item.model}</option>)}
          </select>
          <select disabled={!!editingTrip} value={trip.driver} onChange={e => setTrip({ ...trip, driver: e.target.value })}>
            <option value="">Assigned driver (vehicle default)</option>{drivers.map(item => <option key={item._id} value={item.user?._id || item.user}>{item.user?.firstName || item.firstName} {item.user?.lastName || item.lastName}</option>)}
          </select>
          <input required placeholder="Departure city" value={trip.departureCity} onChange={e => setTrip({ ...trip, departureCity: e.target.value })} />
          <input required placeholder="Destination city" value={trip.destinationCity} onChange={e => setTrip({ ...trip, destinationCity: e.target.value })} />
          <input list="intercity-terminals" placeholder="Departure terminal" value={trip.departureTerminal} onChange={e => setTrip({ ...trip, departureTerminal: e.target.value })} />
          <input list="intercity-terminals" placeholder="Destination terminal" value={trip.destinationTerminal} onChange={e => setTrip({ ...trip, destinationTerminal: e.target.value })} />
          <datalist id="intercity-terminals">
            {terminals.map(item => <option key={item._id} value={item.name} label={item.city} />)}
          </datalist>
          <input required type="datetime-local" value={trip.departureTime} onChange={e => setTrip({ ...trip, departureTime: e.target.value, departureDate: e.target.value })} />
          <input type="datetime-local" value={trip.estimatedArrivalTime} onChange={e => setTrip({ ...trip, estimatedArrivalTime: e.target.value })} />
          <input required type="number" min="0" placeholder="Fare per seat" value={trip.farePerSeat} onChange={e => setTrip({ ...trip, farePerSeat: Number(e.target.value) })} />
          <input type="number" min="1" max="120" placeholder="Seat hold minutes" value={trip.holdDurationMinutes} onChange={e => setTrip({ ...trip, holdDurationMinutes: Number(e.target.value) })} />
          <textarea placeholder="Baggage policy" value={trip.baggagePolicy} onChange={e => setTrip({ ...trip, baggagePolicy: e.target.value })} />
          <button className="btn btn-primary" type="submit">{editingTrip ? 'Save Trip Changes' : 'Schedule Trip'}</button>
        </form>
      </Modal>
    </div>
  );
};

export default AdminIntercity;
