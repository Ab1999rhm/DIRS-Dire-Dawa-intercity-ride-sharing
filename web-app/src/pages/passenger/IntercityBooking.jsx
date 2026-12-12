import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { FaBus, FaCalendarAlt, FaChair, FaMapMarkerAlt, FaSearch, FaStar, FaTicketAlt, FaTimes } from 'react-icons/fa';
import { jsPDF } from 'jspdf';
import { ridesAPI } from '../../services/api';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import '../passenger/Passenger.css';
import './IntercityBooking.css';

const seatLayout = (capacity) => {
  const seats = [];
  for (let seatNumber = 1, row = 1; seatNumber <= capacity; row++) {
    const rowSeats = [];
    for (let col = 1; col <= 4 && seatNumber <= capacity; col++) {
      if (col === 3) rowSeats.push(null);
      else {
        rowSeats.push(`${row}${String.fromCharCode(64 + col)}`);
        seatNumber++;
      }
    }
    seats.push(rowSeats);
  }
  return seats;
};

const formatVehicleType = (vehicleType) => String(vehicleType || 'Vehicle')
  .replace(/_/g, ' ')
  .replace(/\b\w/g, character => character.toUpperCase())
  .replace(/\bVip\b/g, 'VIP');

const IntercityBooking = ({
  embedded = false,
  departureCity = 'Dire Dawa',
  destinationCity = ''
}) => {
  const { socket } = useAuth();
  const [search, setSearch] = useState({
    from: departureCity,
    to: destinationCity,
    date: ''
  });
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [reservation, setReservation] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [paymentChecking, setPaymentChecking] = useState(false);
  const [error, setError] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('chapa');

  useEffect(() => {
    if (!embedded) return;
    setTrips([]);
    setSelectedTrip(null);
    setSelectedSeats([]);
    setReservation(null);
    setSearch(current => {
      if (current.from === departureCity && current.to === destinationCity) return current;
      return { ...current, from: departureCity, to: destinationCity };
    });
  }, [departureCity, destinationCity, embedded]);

  const loadTrips = useCallback(async () => {
    if (embedded && (!search.to || !search.date)) {
      setTrips([]);
      setLoading(false);
      setError('');
      return;
    }
    setTrips([]);
    setLoading(true);
    setError('');
    try {
      const response = await ridesAPI.getIntercityTrips({
        departureCity: search.from,
        destinationCity: search.to || undefined,
        date: search.date || undefined
      });
      setTrips(response.data.trips || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load scheduled trips');
    } finally {
      setLoading(false);
    }
  }, [embedded, search.date, search.from, search.to]);

  const loadBookings = useCallback(async () => {
    try {
      const response = await ridesAPI.getMyIntercityBookings();
      setBookings(response.data.bookings || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load your bookings');
    }
  }, []);

  useEffect(() => {
    if (!embedded) loadTrips();
  }, [embedded, loadTrips]);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  useEffect(() => {
    if (!socket) return undefined;
    const handleSeatUpdate = (update) => {
      if (!update?.tripId || !Array.isArray(update.seats)) return;
      const updateTrip = trip => trip._id === update.tripId
        ? { ...trip, seats: update.seats, availableSeats: update.availableSeats, status: update.status }
        : trip;
      setTrips(current => current
        .map(updateTrip)
        .filter(trip => ['scheduled', 'boarding'].includes(trip.status) && trip.availableSeats > 0));
      setSelectedTrip(current => current ? updateTrip(current) : current);
    };
    socket.on('intercity_seats_updated', handleSeatUpdate);
    return () => socket.off('intercity_seats_updated', handleSeatUpdate);
  }, [socket]);

  useEffect(() => {
    const bookingId = new URLSearchParams(window.location.search).get('booking');
    if (!bookingId) return undefined;
    let active = true;
    let done = false;
    let checking = false;
    let timer;
    let attempts = 0;
    setPaymentChecking(true);
    const finish = () => {
      done = true;
      setPaymentChecking(false);
      if (timer) clearInterval(timer);
      window.history.replaceState({}, '', `${window.location.pathname}`);
    };
    const check = async () => {
      if (!active || done || checking) return;
      checking = true;
      attempts += 1;
      try {
        const response = await ridesAPI.intercityBookingPaymentStatus(bookingId);
        if (!active) return;
        if (response.data.booking) {
          setTicket(response.data.booking);
          setError('');
          finish();
          await loadBookings();
          return;
        }
        if (response.data.paymentStatus === 'refund_pending' || response.data.refundStatus === 'pending') {
          setError('Payment was received after the seat hold expired. A refund is pending administrator review.');
          finish();
          await loadBookings();
          return;
        }
        if (['failed', 'refunded'].includes(response.data.status) || attempts >= 60) {
          setError(response.data.status === 'failed' ? 'Payment was not completed.' : 'Payment verification timed out. Refresh your bookings to check the latest status.');
          finish();
          await loadBookings();
          return;
        }
      } catch (err) {
        if (active && attempts >= 60) {
          setError(err.response?.data?.error || 'Could not verify the payment. Check your bookings shortly.');
          finish();
        }
      } finally {
        checking = false;
      }
    };
    check();
    timer = setInterval(check, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [loadBookings]);

  const layout = useMemo(
    () => seatLayout(selectedTrip?.capacity || 16),
    [selectedTrip]
  );

  const reserve = async () => {
    if (!selectedSeats.length) return;
    try {
      const response = await ridesAPI.reserveIntercitySeats(selectedTrip._id, selectedSeats);
      setReservation(response.data.booking);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to reserve seats');
    }
  };

  const confirm = async () => {
    if (!reservation) return;
    try {
      const response = await ridesAPI.confirmIntercityBooking(reservation.rideRequestId, { method: paymentMethod });
      if (response.data.checkoutUrl) {
        window.location.assign(response.data.checkoutUrl);
        return;
      }
      if (response.data.ticket) {
        setTicket(response.data.ticket);
        setReservation(null);
        await loadBookings();
      } else {
        setError('Payment is being initialized. Your booking will update automatically.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Payment could not be started');
    }
  };

  const printTicket = () => {
    const cleanup = () => document.body.classList.remove('print-intercity-ticket');
    document.body.classList.add('print-intercity-ticket');
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    window.setTimeout(cleanup, 1000);
  };

  const downloadTicketPdf = () => {
    const qrCanvas = document.querySelector('.digital-ticket canvas');
    if (!qrCanvas) {
      setError('The ticket QR code is not ready. Please try again.');
      return;
    }

    const pdf = new jsPDF();
    const safeBookingId = String(ticket.bookingId || 'ticket').replace(/[^a-zA-Z0-9_-]/g, '-');
    pdf.setFontSize(18);
    pdf.text('DIRS Intercity Ticket', 20, 22);
    pdf.setFontSize(11);
    const details = [
      `Booking ID: ${ticket.bookingId}`,
      `Passenger: ${ticket.passengerName || 'Passenger'}`,
      `Route: ${ticket.from} to ${ticket.to}`,
      ticket.departureTerminal && `Departure terminal: ${ticket.departureTerminal}`,
      ticket.destinationTerminal && `Destination terminal: ${ticket.destinationTerminal}`,
      `Departure: ${new Date(ticket.departureTime).toLocaleString()}`,
      ticket.estimatedArrivalTime && `Estimated arrival: ${new Date(ticket.estimatedArrivalTime).toLocaleString()}`,
      `Seat(s): ${(ticket.seatNumbers || []).join(', ')}`,
      `Status: ${ticket.status || 'confirmed'}`
    ].filter(Boolean);
    let textY = 36;
    details.forEach(line => {
      const wrapped = pdf.splitTextToSize(line, 112);
      pdf.text(wrapped, 20, textY);
      textY += wrapped.length * 6 + 3;
    });
    pdf.addImage(qrCanvas.toDataURL('image/png'), 'PNG', 145, 34, 45, 45);
    pdf.save(`DIRS-ticket-${safeBookingId}.pdf`);
  };

  const cancelBooking = async (bookingId) => {
    try {
      const response = await ridesAPI.cancelIntercityBooking(bookingId);
      setError(response.data.refundStatus === 'pending'
        ? `Booking cancelled. Refund of ${response.data.refundAmount} ETB is pending administrator processing.`
        : 'Booking cancelled.');
      await loadBookings();
      await loadTrips();
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to cancel booking');
    }
  };

  return (
    <div className={embedded ? 'intercity-booking-embedded' : 'passenger-page'} style={{ paddingBottom: embedded ? 0 : 100 }}>
      {!embedded && <h1><FaBus /> Intercity Booking</h1>}
      {embedded && (
        <div style={{ marginBottom: 12 }}>
          <strong><FaBus /> Scheduled trips to {search.to || 'your destination'}</strong>
          <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 4 }}>
            Choose a travel date to see available vehicles, drivers, and seat prices.
          </div>
        </div>
      )}
      <div className="card" style={{ padding: 16, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))' }}>
        {!embedded && (
          <>
            <label>From<input value={search.from} onChange={e => setSearch({ ...search, from: e.target.value })} /></label>
            <label>To<input value={search.to} onChange={e => setSearch({ ...search, to: e.target.value })} placeholder="Addis Ababa" /></label>
          </>
        )}
        <label>
          Travel date
          <input
            type="date"
            min={new Date().toLocaleDateString('en-CA')}
            value={search.date}
            onChange={e => {
              setSearch({ ...search, date: e.target.value });
              if (embedded) setTrips([]);
            }}
          />
        </label>
        <button className="btn btn-primary" onClick={loadTrips} disabled={loading || (embedded && (!search.to || !search.date))}>
          <FaSearch /> Search Trips
        </button>
      </div>
      {error && <div style={{ color: 'var(--danger)', marginTop: 12 }}>{error}</div>}
      {paymentChecking && <div style={{ marginTop: 12 }}>Verifying your payment and preparing your ticket…</div>}
      {loading ? <p>Loading trips...</p> : (
        <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
          {trips.length === 0 && (
            <p>
              {embedded && (!search.to || !search.date)
                ? 'Select a destination and travel date to search scheduled trips.'
                : 'No available scheduled trips found for this route and date.'}
            </p>
          )}
          {trips.map(trip => {
            const vehiclePhoto = trip.vehicle?.photos?.[0] || trip.vehicle?.vehiclePhoto;
            const vehicleDetails = [
              trip.vehicle?.make,
              trip.vehicle?.model,
              trip.vehicle?.year,
              trip.vehicle?.color
            ].filter(Boolean).join(' · ');
            return (
            <div className="card" key={trip._id} style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <strong>{trip.departureCity} <FaMapMarkerAlt /> {trip.destinationCity}</strong>
                  {trip.departureTerminal && <div>Departure terminal: {trip.departureTerminal}</div>}
                  {trip.destinationTerminal && <div>Arrival terminal: {trip.destinationTerminal}</div>}
                  <div>Departure: {new Date(trip.departureTime).toLocaleString()}</div>
                  {trip.estimatedArrivalTime && <div>Estimated arrival: {new Date(trip.estimatedArrivalTime).toLocaleString()}</div>}
                  <div><strong>{formatVehicleType(trip.vehicleType)}</strong></div>
                  {vehicleDetails && <div>{vehicleDetails}</div>}
                  {trip.vehicle?.plateNumber && <div>Plate: {trip.vehicle.plateNumber}</div>}
                  {vehiclePhoto && (
                    <img
                      src={vehiclePhoto}
                      alt={`${trip.vehicle?.make || trip.vehicleType} vehicle`}
                      style={{ width: 120, height: 76, objectFit: 'cover', borderRadius: 8, marginTop: 8 }}
                    />
                  )}
                  {trip.baggagePolicy && <div>Baggage: {trip.baggagePolicy}</div>}
                  {trip.driver && (
                    <div className="intercity-driver">
                      {trip.driver.profilePhoto
                        ? <img className="intercity-driver-photo" src={trip.driver.profilePhoto} alt={`${trip.driver.firstName} ${trip.driver.lastName}`} />
                        : <div className="intercity-driver-photo intercity-driver-placeholder" aria-hidden="true">{trip.driver.firstName?.charAt(0) || 'D'}</div>}
                      <div>
                        <strong>{trip.driver.firstName} {trip.driver.lastName}</strong>
                        <div className="intercity-driver-rating">
                          <FaStar />
                          {trip.driver.totalRatings
                            ? `${Number(trip.driver.averageRating || 0).toFixed(1)} (${trip.driver.totalRatings} reviews)`
                            : 'No ratings yet'}
                        </div>
                      </div>
                    </div>
                  )}
                  {!!trip.driver?.recentReviews?.length && (
                    <div className="intercity-driver-reviews" aria-label="Recent passenger reviews">
                      {trip.driver.recentReviews.map((review, index) => (
                        <div className="intercity-driver-review" key={`${trip._id}-${review.createdAt}-${index}`}>
                          <span><FaStar /> {Number(review.rating).toFixed(1)} / 5</span>
                          <p>{review.comment}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <strong>
                    {trip.availableSeats ?? trip.seats?.filter(seat => seat.status === 'available').length}
                    {trip.capacity ? ` / ${trip.capacity}` : ''} seats available
                  </strong>
                  <div>{trip.farePerSeat} ETB / seat</div>
                  <button
                    className="btn btn-primary btn-sm"
                    style={{ marginTop: 8 }}
                    disabled={!trip.availableSeats}
                    onClick={() => { setSelectedTrip(trip); setSelectedSeats([]); }}
                  >
                    <FaChair /> Select Seats
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}

      <h2 style={{ marginTop: 24 }}>My Intercity Bookings</h2>
      <div style={{ display: 'grid', gap: 10 }}>
        {bookings.map(booking => (
          <div className="card" key={booking._id} style={{ padding: 14 }}>
            <strong>{booking.trip?.departureCity} → {booking.trip?.destinationCity}</strong>
            <div>{booking.trip?.departureTime ? new Date(booking.trip.departureTime).toLocaleString() : 'Trip details unavailable'}</div>
            <div>Seats: {booking.selectedSeats?.join(', ')} · {booking.estimatedFare} ETB</div>
            <div>Booking: {booking.bookingStatus} · Payment: {booking.paymentStatus}</div>
            {booking.refundStatus === 'pending' && <div>Refund: {booking.refundAmount} ETB pending admin processing</div>}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {booking.bookingCode && (
                <button className="btn btn-ghost btn-sm" onClick={() => setTicket({
                  bookingId: booking.bookingCode,
                  qrCode: booking.qrCode,
                  passengerName: `${booking.passenger?.firstName || ''} ${booking.passenger?.lastName || ''}`.trim(),
                  from: booking.trip?.departureCity,
                  to: booking.trip?.destinationCity,
                  departureTerminal: booking.trip?.departureTerminal,
                  destinationTerminal: booking.trip?.destinationTerminal,
                  departureTime: booking.trip?.departureTime,
                  estimatedArrivalTime: booking.trip?.estimatedArrivalTime,
                  seatNumbers: booking.selectedSeats,
                  status: booking.bookingStatus
                })}>
                  <FaTicketAlt /> View Ticket
                </button>
              )}
              {['reserved', 'confirmed'].includes(booking.bookingStatus) && (
                <button className="btn btn-ghost btn-sm" onClick={() => cancelBooking(booking._id)}>
                  <FaTimes /> Cancel Booking
                </button>
              )}
            </div>
          </div>
        ))}
        {!bookings.length && <p>No intercity bookings yet.</p>}
      </div>

      <Modal isOpen={!!selectedTrip} onClose={() => { setSelectedTrip(null); setReservation(null); }} title="Select Seats">
        {selectedTrip && (
          <div>
            <div style={{ display: 'grid', gap: 8, justifyContent: 'center' }}>
              {layout.map((row, rowIndex) => (
                <div key={rowIndex} style={{ display: 'flex', gap: 8 }}>
                  {row.map((seat, seatIndex) => seat ? (
                    <button
                      key={seat}
                      disabled={selectedTrip.seats?.some(item => item.seatId === seat && item.status !== 'available')}
                      onClick={() => setSelectedSeats(current => current.includes(seat) ? current.filter(item => item !== seat) : [...current, seat])}
                      className={`btn btn-sm ${selectedSeats.includes(seat) ? 'btn-primary' : 'btn-ghost'}`}
                    >
                      {seat}
                    </button>
                  ) : <span key={seatIndex} style={{ width: 24 }} />)}
                </div>
              ))}
            </div>
            {reservation ? (
              <div style={{ marginTop: 16 }}>
                <strong>Temporary hold until {new Date(reservation.holdExpiresAt).toLocaleTimeString()}</strong>
                <div style={{ marginTop: 8 }}>
                  <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} style={{ width: '100%', padding: 10 }}>
                    <option value="chapa">Chapa / Mobile Banking / Card</option>
                    <option value="wallet">Wallet</option>
                  </select>
                </div>
                <button className="btn btn-primary" style={{ width: '100%', marginTop: 10 }} onClick={confirm}>
                  Pay {reservation.amount} ETB
                </button>
              </div>
            ) : (
              <button className="btn btn-primary" style={{ width: '100%', marginTop: 16 }} disabled={!selectedSeats.length} onClick={reserve}>
                Hold {selectedSeats.length} Seat(s)
              </button>
            )}
          </div>
        )}
      </Modal>

      <Modal isOpen={!!ticket} onClose={() => setTicket(null)} title="Electronic Ticket">
        {ticket && (
          <div style={{ textAlign: 'center' }} className="digital-ticket">
            <FaTicketAlt size={32} />
            <h3>{ticket.bookingId}</h3>
            <QRCodeCanvas value={ticket.qrCode} size={180} includeMargin />
            <p>{ticket.passengerName}</p>
            <p>{ticket.from} → {ticket.to}</p>
            {ticket.departureTerminal && <p>Departure terminal: {ticket.departureTerminal}</p>}
            {ticket.destinationTerminal && <p>Arrival terminal: {ticket.destinationTerminal}</p>}
            <p><FaCalendarAlt /> {new Date(ticket.departureTime).toLocaleString()}</p>
            <p><FaChair /> {ticket.seatNumbers.join(', ')}</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={downloadTicketPdf}>Download PDF</button>
              <button className="btn btn-ghost" onClick={printTicket}>Print Ticket</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default IntercityBooking;
