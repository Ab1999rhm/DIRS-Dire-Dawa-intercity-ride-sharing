import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import {
  FaBus, FaCalendarAlt, FaChair, FaCheckCircle, FaDownload, FaMapMarkerAlt,
  FaPrint, FaReceipt, FaShareAlt, FaStar, FaTicketAlt, FaTimes, FaTrashAlt, FaUser
} from 'react-icons/fa';
import { jsPDF } from 'jspdf';
import { ridesAPI } from '../../services/api';
import { collapseExpiredUnpaidIntercityBookings } from '../../utils/intercityBookings';
import { formatDateTime12h, formatTime12h } from '../../utils/dateTimeFormat';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import '../passenger/Passenger.css';
import './IntercityBooking.css';

const seatLayout = (seats = []) => {
  const rows = new Map();
  seats.forEach((seat, index) => {
    const match = /^(\d+)([A-Z])$/i.exec(String(seat.seatId || ''));
    const rowNumber = Number.isInteger(seat.row) && seat.row > 0
      ? seat.row
      : (match ? Number(match[1]) : Math.floor(index / 4) + 1);
    const columnNumber = Number.isInteger(seat.column) && seat.column > 0
      ? seat.column
      : (match ? match[2].toUpperCase().charCodeAt(0) - 64 : (index % 4) + 1);
    if (!rows.has(rowNumber)) rows.set(rowNumber, new Map());
    rows.get(rowNumber).set(columnNumber, seat);
  });

  return [...rows.entries()]
    .sort(([firstRow], [secondRow]) => firstRow - secondRow)
    .map(([, rowSeats]) => {
      const lastColumn = Math.max(...rowSeats.keys());
      return Array.from({ length: lastColumn }, (_, index) => rowSeats.get(index + 1) || null);
    });
};

const formatVehicleType = (vehicleType) => String(vehicleType || 'Vehicle')
  .replace(/_/g, ' ')
  .replace(/\b\w/g, character => character.toUpperCase())
  .replace(/\bVip\b/g, 'VIP');

const getVehiclePhotoSources = (vehicle, tripPhoto) => {
  const configuredApiUrl = process.env.REACT_APP_API_URL
    || 'https://dirs-dire-dawa-intercity-ride-sharing.onrender.com/api';
  const backendUrl = configuredApiUrl.replace(/\/api\/?$/, '');
  const configuredPhotos = Array.isArray(vehicle?.photos) ? vehicle.photos : [];
  const candidates = [...configuredPhotos, vehicle?.vehiclePhoto, vehicle?.photoUrl, tripPhoto]
    .map(photo => {
      if (typeof photo === 'string') return photo.trim();
      if (photo && typeof photo === 'object') return String(photo.url || photo.secure_url || photo.path || '').trim();
      return '';
    })
    .filter(Boolean);

  return [...new Set(candidates.map(photo => {
    try {
      return new URL(photo, backendUrl).toString();
    } catch (error) {
      return photo;
    }
  }))];
};

const createPassengerDrafts = (count, selectedSeats, user, bookerTravels, existing = []) => {
  const passengerTickets = Array.from({ length: count }, (_, index) => {
    const previous = existing[index];
    const isBooker = bookerTravels && index === 0;
    return {
      fullName: previous?.fullName || (isBooker ? `${user?.firstName || ''} ${user?.lastName || ''}`.trim() : ''),
      nationalId: previous?.nationalId || (isBooker ? user?.nationalId || '' : ''),
      isBooker,
      seatNumbers: []
    };
  });
  const selectedSeatSet = new Set(selectedSeats);
  const assignedSeats = new Set();
  passengerTickets.forEach((passenger, index) => {
    passenger.seatNumbers = (existing[index]?.seatNumbers || []).filter(seatId => (
      selectedSeatSet.has(seatId) && !assignedSeats.has(seatId)
    ));
    passenger.seatNumbers.forEach(seatId => assignedSeats.add(seatId));
  });
  selectedSeats.forEach((seatId, index) => {
    if (assignedSeats.has(seatId)) return;
    const passengerIndex = index < count ? index : 0;
    passengerTickets[passengerIndex].seatNumbers.push(seatId);
    assignedSeats.add(seatId);
  });
  passengerTickets.forEach((passenger, index) => {
    if (passenger.seatNumbers.length) return;
    const donor = passengerTickets.findIndex((candidate, candidateIndex) => (
      candidateIndex !== index && candidate.seatNumbers.length > 1
    ));
    if (donor !== -1) passenger.seatNumbers.push(passengerTickets[donor].seatNumbers.pop());
  });
  return passengerTickets;
};

const getTicketShareUrl = (ticket) => /^[a-f0-9]{64}$/i.test(ticket?.ticketToken || '')
  ? `${window.location.origin}/ticket/intercity/${ticket.ticketToken}`
  : '';

export { collapseExpiredUnpaidIntercityBookings };

const IntercityBooking = ({ departureCity = 'Dire Dawa', destinationCity = '' }) => {
  const { socket, user } = useAuth();
  const { t, translateCity, translateVehicleType, translateStatus } = useLanguage();
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [passengerCount, setPassengerCount] = useState(1);
  const [bookerTravels, setBookerTravels] = useState(true);
  const [passengerTickets, setPassengerTickets] = useState([]);
  const [reservation, setReservation] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [hidingBookingIds, setHidingBookingIds] = useState([]);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [cancellingBookingId, setCancellingBookingId] = useState('');
  const [paymentChecking, setPaymentChecking] = useState(false);
  const [error, setError] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('chapa');
  const [currentTime, setCurrentTime] = useState(Date.now());
  const tripsRequestId = useRef(0);

  const loadTrips = useCallback(async () => {
    const requestId = ++tripsRequestId.current;
    if (!destinationCity) {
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
        departureCity,
        destinationCity
      });
      if (requestId === tripsRequestId.current) setTrips(response.data.trips || []);
    } catch (err) {
      if (requestId === tripsRequestId.current) {
        setError(err.response?.data?.error || 'Failed to load scheduled trips');
      }
    } finally {
      if (requestId === tripsRequestId.current) setLoading(false);
    }
  }, [departureCity, destinationCity]);

  const loadBookings = useCallback(async () => {
    try {
      const response = await ridesAPI.getMyIntercityBookings();
      setBookings(response.data.bookings || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load your bookings');
    }
  }, []);

  useEffect(() => {
    setSelectedTrip(null);
    setSelectedSeats([]);
    setPassengerCount(1);
    setBookerTravels(true);
    setPassengerTickets([]);
    setReservation(null);
    loadTrips();
    return () => {
      tripsRequestId.current += 1;
    };
  }, [loadTrips]);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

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
          setTicket(response.data.booking.tickets?.[0] || response.data.booking);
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
    () => seatLayout(selectedTrip?.seats || []),
    [selectedTrip]
  );
  const displayedBookings = useMemo(
    () => collapseExpiredUnpaidIntercityBookings(bookings, currentTime),
    [bookings, currentTime]
  );

  const reserve = async () => {
    if (!selectedSeats.length) return;
    const assignedSeats = passengerTickets.flatMap(passenger => passenger.seatNumbers);
    if (
      passengerTickets.length !== passengerCount
      || passengerTickets.some(passenger => (
        !passenger.fullName.trim()
        || !/^\d{16}$/.test(passenger.nationalId)
        || !passenger.seatNumbers.length
      ))
      || assignedSeats.length !== selectedSeats.length
      || new Set(assignedSeats).size !== selectedSeats.length
    ) {
      setError('Enter each passenger’s full name and 16-digit National ID, then assign every selected seat.');
      return;
    }
    try {
      setError('');
      const response = await ridesAPI.reserveIntercitySeats(selectedTrip._id, selectedSeats, passengerTickets);
      setReservation(response.data.booking);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to reserve seats');
    }
  };

  const confirm = async () => {
    if (!reservation) return;
    if (new Date(reservation.holdExpiresAt).getTime() <= currentTime) {
      setError('This seat hold has expired. Select the seats again to make a new booking.');
      return;
    }
    try {
      const response = await ridesAPI.confirmIntercityBooking(reservation.rideRequestId, { method: paymentMethod });
      if (response.data.checkoutUrl) {
        window.location.assign(response.data.checkoutUrl);
        return;
      }
      if (response.data.ticket || response.data.tickets?.length) {
        setTicket(response.data.tickets?.[0] || response.data.ticket);
        setSelectedTrip(null);
        setSelectedSeats([]);
        setPassengerCount(1);
        setBookerTravels(true);
        setPassengerTickets([]);
        setReservation(null);
        await loadBookings();
      } else {
        setError('Payment is being initialized. Check your bookings shortly to continue or confirm payment.');
        await loadBookings();
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Payment could not be started');
    }
  };

  const resumeBookingPayment = (booking) => {
    if (!booking.trip) {
      setError('Trip details are unavailable. Refresh your bookings or contact support.');
      return;
    }
    setError('');
    setSelectedTrip(booking.trip);
    setSelectedSeats(booking.selectedSeats || []);
    const count = Math.max(1, booking.passengerTickets?.length || 1);
    const travels = booking.passengerTickets?.length
      ? Boolean(booking.passengerTickets.some(passenger => passenger.isBooker))
      : true;
    setPassengerCount(count);
    setBookerTravels(travels);
    setPassengerTickets(createPassengerDrafts(
      count,
      booking.selectedSeats || [],
      user,
      travels,
      booking.passengerTickets || []
    ));
    setReservation({
      rideRequestId: booking._id,
      amount: booking.estimatedFare,
      holdExpiresAt: booking.holdExpiresAt
    });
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
      `Departure: ${formatDateTime12h(ticket.departureTime)}`,
      ticket.estimatedArrivalTime && `Estimated arrival: ${formatDateTime12h(ticket.estimatedArrivalTime)}`,
      `Seat(s): ${(ticket.seatNumbers || []).join(', ')}`,
      `Status: ${ticket.status || 'confirmed'}`
    ].filter(Boolean);
    let textY = 36;
    details.forEach(line => {
      const wrapped = pdf.splitTextToSize(line, 112);
      pdf.text(wrapped, 20, textY);
      textY += wrapped.length * 6 + 3;
    });
    pdf.addImage(qrCanvas.toDataURL('image/png'), 'PNG', 140, 34, 58, 58);
    pdf.save(`DIRS-ticket-${safeBookingId}.pdf`);
  };

  const downloadTicketQr = () => {
    const qrCanvas = document.querySelector('.digital-ticket canvas');
    if (!qrCanvas) {
      setError('The ticket QR code is not ready. Please try again.');
      return;
    }
    const link = document.createElement('a');
    link.href = qrCanvas.toDataURL('image/png');
    link.download = `DIRS-ticket-${String(ticket.bookingId || 'ticket').replace(/[^a-zA-Z0-9_-]/g, '-')}-QR.png`;
    link.click();
  };

  const shareTicket = async (item) => {
    const url = getTicketShareUrl(item);
    if (!url) {
      setError('This older ticket does not have a shareable passenger link.');
      return;
    }
    setError('');
    setShareMessage('');
    try {
      if (navigator.share) {
        await navigator.share({ title: 'DIRS Intercity Ticket', text: 'My intercity passenger ticket', url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setShareMessage('Ticket link copied. You can paste it into WhatsApp, Telegram, or another app.');
      } else {
        window.prompt('Copy this passenger ticket link:', url);
      }
    } catch (shareError) {
      if (shareError.name !== 'AbortError') setError('Unable to share the passenger ticket link.');
    }
  };

  const updatePassengerCount = (nextCount) => {
    const count = Math.max(1, Math.min(Number(nextCount) || 1, selectedSeats.length));
    setPassengerCount(count);
    setPassengerTickets(current => createPassengerDrafts(count, selectedSeats, user, bookerTravels, current));
  };

  const toggleSeat = (seatId) => {
    const nextSeats = selectedSeats.includes(seatId)
      ? selectedSeats.filter(item => item !== seatId)
      : [...selectedSeats, seatId];
    const nextCount = Math.min(passengerCount, Math.max(nextSeats.length, 1));
    setSelectedSeats(nextSeats);
    setPassengerCount(nextCount);
    setPassengerTickets(current => createPassengerDrafts(nextCount, nextSeats, user, bookerTravels, current));
  };

  const assignSeat = (seatId, passengerIndex) => {
    setPassengerTickets(current => current.map((passenger, index) => ({
      ...passenger,
      seatNumbers: index === passengerIndex
        ? [...passenger.seatNumbers.filter(item => item !== seatId), seatId]
        : passenger.seatNumbers.filter(item => item !== seatId)
    })));
  };

  const makeBookingTicket = (booking, passengerTicket) => ({
    ticketId: passengerTicket?._id || booking._id,
    ticketToken: passengerTicket?.ticketToken || '',
    bookingId: booking.bookingCode,
    qrCode: passengerTicket?.ticketToken || booking.qrCode,
    passengerName: passengerTicket?.fullName
      || `${booking.passenger?.firstName || ''} ${booking.passenger?.lastName || ''}`.trim(),
    from: booking.trip?.departureCity,
    to: booking.trip?.destinationCity,
    departureTerminal: booking.trip?.departureTerminal,
    destinationTerminal: booking.trip?.destinationTerminal,
    departureTime: booking.trip?.departureTime,
    estimatedArrivalTime: booking.trip?.estimatedArrivalTime,
    seatNumbers: passengerTicket?.seatNumbers || booking.selectedSeats,
    status: passengerTicket?.checkedInAt ? 'checked_in' : booking.bookingStatus
  });

  const cancelBooking = async (bookingId, reason) => {
    setCancellingBookingId(bookingId);
    try {
      const response = await ridesAPI.cancelIntercityBooking(bookingId, { reason });
      setError(response.data.refundStatus === 'pending'
        ? `Booking cancelled. Refund of ${response.data.refundAmount} ETB is pending administrator processing.`
        : 'Booking cancelled.');
      setCancelTarget(null);
      setCancellationReason('');
      await loadBookings();
      await loadTrips();
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to cancel booking');
    } finally {
      setCancellingBookingId('');
    }
  };

  const hideBookingHistory = async (bookingIds) => {
    setHidingBookingIds(bookingIds);
    try {
      await ridesAPI.hideIntercityBookingHistory(bookingIds);
      const hidden = new Set(bookingIds.map(String));
      setBookings(previous => previous.filter(booking => !hidden.has(String(booking._id))));
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to hide booking history');
    } finally {
      setHidingBookingIds([]);
    }
  };

  return (
    <div className="intercity-booking-embedded">
      <div className="intercity-booking-heading">
        <span className="intercity-booking-heading-icon" aria-hidden="true"><FaBus /></span>
        <div>
          <strong className="intercity-booking-title">
            Upcoming trips to <span>{destinationCity || 'your destination'}</span>
          </strong>
          <p className="intercity-booking-subtitle">
            Choose a trip below to select seats and book your ticket.
          </p>
        </div>
      </div>
      {error && <div className="intercity-feedback intercity-feedback-error" role="alert">{error}</div>}
      {shareMessage && <div className="intercity-feedback intercity-feedback-info" role="status">{shareMessage}</div>}
      {paymentChecking && (
        <div className="intercity-feedback intercity-feedback-info" role="status">
          Verifying your payment and preparing your ticket…
        </div>
      )}
      {loading ? <p className="intercity-loading" role="status">Loading trips...</p> : (
        <div className="intercity-trip-list">
          {trips.length === 0 && (
            <p className="intercity-empty-state">
              {destinationCity
                ? 'No available upcoming trips found for this destination.'
                : 'Enter a destination above to see upcoming trips.'}
            </p>
          )}
          {trips.map(trip => {
            const vehiclePhotoSources = getVehiclePhotoSources(trip.vehicle, trip.vehiclePhoto);
            const latestReview = trip.driver?.recentReviews?.[0];
            const vehicleDetails = [
              trip.vehicle?.make,
              trip.vehicle?.model,
              trip.vehicle?.year,
              trip.vehicle?.color
            ].filter(Boolean).join(' · ');
            return (
            <article className="intercity-trip-card" key={trip._id}>
              <div className="intercity-trip-card-main">
                <div className="intercity-trip-card-details">
                  <div className="intercity-trip-route">
                    <span>{translateCity(trip.departureCity)}</span>
                    <FaMapMarkerAlt aria-hidden="true" />
                    <span>{translateCity(trip.destinationCity)}</span>
                  </div>
                  <div className="intercity-trip-schedule">
                    <span><FaCalendarAlt aria-hidden="true" /> {t('passenger.departureLabel')}: {formatDateTime12h(trip.departureTime)}</span>
                    {trip.estimatedArrivalTime && (
                      <span><FaCalendarAlt aria-hidden="true" /> {t('passenger.arrivalLabel')}: {formatDateTime12h(trip.estimatedArrivalTime)}</span>
                    )}
                    {trip.departureTerminal && <span>{t('passenger.departureTerminal')}: {trip.departureTerminal}</span>}
                    {trip.destinationTerminal && <span>{t('passenger.arrivalTerminal')}: {trip.destinationTerminal}</span>}
                  </div>
                  <div className="intercity-vehicle-summary">
                    {vehiclePhotoSources.length > 0 && (
                      <img
                        className="intercity-vehicle-photo"
                        src={vehiclePhotoSources[0]}
                        alt={`${trip.vehicle?.make || trip.vehicleType} vehicle`}
                        onError={event => {
                          const currentIndex = Number(event.currentTarget.dataset.photoIndex || 0);
                          if (currentIndex + 1 < vehiclePhotoSources.length) {
                            event.currentTarget.dataset.photoIndex = String(currentIndex + 1);
                            event.currentTarget.src = vehiclePhotoSources[currentIndex + 1];
                          } else {
                            event.currentTarget.hidden = true;
                            if (event.currentTarget.nextElementSibling) {
                              event.currentTarget.nextElementSibling.hidden = false;
                            }
                          }
                        }}
                      />
                    )}
                    <div
                      className="intercity-vehicle-photo-placeholder"
                      hidden={vehiclePhotoSources.length > 0}
                      aria-hidden="true"
                    >
                      <FaBus />
                    </div>
                    <div className="intercity-vehicle-details">
                      <strong>{translateVehicleType(trip.vehicleType)}</strong>
                      {vehicleDetails && <span>{vehicleDetails}</span>}
                      {trip.vehicle?.plateNumber && <span>{t('passenger.plateLabel')}: {trip.vehicle.plateNumber}</span>}
                      {trip.baggagePolicy && <span>{t('passenger.baggageLabel')}: {trip.baggagePolicy}</span>}
                    </div>
                  </div>
                  {trip.driver && (
                    <div className="intercity-driver">
                      {trip.driver.profilePhoto
                        ? <img className="intercity-driver-photo" src={trip.driver.profilePhoto} alt={`${trip.driver.firstName} ${trip.driver.lastName}`} />
                        : <div className="intercity-driver-photo intercity-driver-placeholder" aria-hidden="true">{trip.driver.firstName?.charAt(0) || 'D'}</div>}
                      <div>
                        <strong>{trip.driver.firstName} {trip.driver.lastName}</strong>
                        <span className="intercity-driver-approved">{t('passenger.approvedDriver')}</span>
                        <div className="intercity-driver-rating">
                          <FaStar />
                          {trip.driver.totalRatings
                            ? `${Number(trip.driver.averageRating || 0).toFixed(1)} (${trip.driver.totalRatings} reviews)`
                            : 'No ratings yet'}
                        </div>
                      </div>
                    </div>
                  )}
                  {latestReview && (
                    <div className="intercity-driver-reviews" aria-label="Latest passenger review">
                      <div className="intercity-driver-review">
                        <span><FaStar /> {Number(latestReview.rating).toFixed(1)} / 5</span>
                        <p>{latestReview.comment}</p>
                      </div>
                    </div>
                  )}
                </div>
                <aside className="intercity-trip-booking">
                  <span className="intercity-trip-seats">
                    {trip.availableSeats ?? trip.seats?.filter(seat => seat.status === 'available').length}
                    {trip.capacity ? ` / ${trip.capacity}` : ''} {t('passenger.seatsAvailableLabel')}
                  </span>
                  <strong className="intercity-trip-fare">{trip.farePerSeat} ETB <small>/ {t('passenger.perSeatLabel')}</small></strong>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!trip.availableSeats}
                    aria-label={`Select seats for ${trip.departureCity} to ${trip.destinationCity}`}
                    onClick={() => {
                      setSelectedTrip(trip);
                      setSelectedSeats([]);
                      setPassengerCount(1);
                      setBookerTravels(true);
                      setPassengerTickets([]);
                    }}
                  >
                    <FaChair /> {t('passenger.selectSeats')}
                  </button>
                </aside>
              </div>
            </article>
            );
          })}
        </div>
      )}

      <h2 className="intercity-bookings-title">My Intercity Bookings</h2>
      <div className="intercity-bookings-list">
        {displayedBookings.map(({ booking, bookings: groupedBookings, groupedCount }) => {
          const holdActive = booking.holdExpiresAt && new Date(booking.holdExpiresAt).getTime() > currentTime;
          const holdExpired = booking.bookingStatus === 'expired'
            || (booking.bookingStatus === 'reserved' && booking.holdExpiresAt && !holdActive);
          const canContinuePayment = booking.bookingStatus === 'reserved'
            && ['unpaid', 'failed', 'pending', 'processing'].includes(booking.paymentStatus)
            && holdActive;
          const canRebook = holdExpired
            && ['unpaid', 'failed'].includes(booking.paymentStatus)
            && ['scheduled', 'boarding'].includes(booking.trip?.status)
            && new Date(booking.trip.departureTime).getTime() > currentTime
            && booking.trip.seats?.some(seat => seat.status === 'available');
          const canHideHistory = booking.refundStatus !== 'pending'
            && !['pending', 'processing'].includes(booking.paymentStatus)
            && (
              ['expired', 'cancelled', 'refunded'].includes(booking.bookingStatus)
              || ['completed', 'cancelled'].includes(booking.trip?.status)
            );
          const departureMs = booking.trip?.departureTime ? new Date(booking.trip.departureTime).getTime() : null;
          const graceMinutes = Number.isFinite(Number(booking.departureGraceMinutes))
            ? Number(booking.departureGraceMinutes)
            : 30;
          const isPreDeparture = !departureMs || departureMs > currentTime;
          const isOverduePastGrace = Boolean(
            departureMs
            && ['scheduled', 'boarding'].includes(booking.trip?.status)
            && currentTime >= departureMs + graceMinutes * 60 * 1000
          );
          const isPastDepartureWaiting = Boolean(
            departureMs
            && departureMs <= currentTime
            && ['scheduled', 'boarding'].includes(booking.trip?.status)
            && ['reserved', 'confirmed'].includes(booking.bookingStatus)
          );
          const canCancelBooking = ['reserved', 'confirmed'].includes(booking.bookingStatus)
            && !booking.passengerTickets?.some(ticket => ticket.checkedInAt)
            && (isPreDeparture || isOverduePastGrace);
          const bookingIds = groupedBookings.map(item => String(item._id));
          const isHiding = bookingIds.some(id => hidingBookingIds.includes(id));
          return (
            <article className="intercity-booking-card" key={booking._id}>
              <strong className="intercity-booking-route">{translateCity(booking.trip?.departureCity)} → {translateCity(booking.trip?.destinationCity)}</strong>
              <div className="intercity-booking-details">
                <span>{booking.trip?.departureTime ? formatDateTime12h(booking.trip.departureTime) : 'Trip details unavailable'}</span>
                <span>Seats: {booking.selectedSeats?.join(', ')} · {booking.estimatedFare} ETB</span>
                <span>Booking: {translateStatus(booking.bookingStatus)} · Payment: {translateStatus(booking.paymentStatus)}</span>
                {booking.bookingStatus === 'reserved' && booking.holdExpiresAt && (
                  <span className={holdActive ? 'intercity-hold-active' : 'intercity-hold-expired'}>
                    {holdActive
                      ? `Seat hold expires at ${formatTime12h(booking.holdExpiresAt)}`
                      : 'Seat hold expired. Choose the seats again to book.'}
                  </span>
                )}
                {booking.bookingStatus === 'expired' && ['unpaid', 'failed'].includes(booking.paymentStatus) && (
                  <span className="intercity-hold-expired">Seat hold expired; the seats have been released.</span>
                )}
                {groupedCount > 1 && (
                  <span>{groupedCount} expired unpaid attempts for this trip are grouped here; showing the latest seats.</span>
                )}
                {booking.refundStatus === 'pending' && <span className="intercity-refund-note">Refund: {booking.refundAmount} ETB pending admin processing</span>}
                {isPastDepartureWaiting && (
                  <span className="intercity-hold-expired">
                    {isOverduePastGrace
                      ? 'Driver did not depart on time. You may cancel for a full refund.'
                      : 'Scheduled departure has passed; waiting for boarding to start.'}
                  </span>
                )}
              </div>
              <div className="intercity-booking-actions">
                {canRebook && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setError('');
                      setSelectedTrip(booking.trip);
                      const availableSeats = (booking.selectedSeats || []).filter(seatId => (
                        booking.trip.seats.some(seat => seat.seatId === seatId && seat.status === 'available')
                      ));
                      const count = Math.max(1, Math.min(booking.passengerTickets?.length || 1, availableSeats.length));
                      const travels = booking.passengerTickets?.length
                        ? Boolean(booking.passengerTickets.some(passenger => passenger.isBooker))
                        : true;
                      setSelectedSeats(availableSeats);
                      setPassengerCount(count);
                      setBookerTravels(travels);
                      setPassengerTickets(createPassengerDrafts(
                        count,
                        availableSeats,
                        user,
                        travels,
                        booking.passengerTickets || []
                      ));
                      setReservation(null);
                    }}
                  >
                    Rebook seats
                  </button>
                )}
                {canContinuePayment && (
                  <button className="btn btn-primary btn-sm" onClick={() => resumeBookingPayment(booking)}>
                    Continue payment
                  </button>
                )}
                {booking.bookingCode && (booking.passengerTickets?.length ? (
                  <div className="intercity-passenger-ticket-list">
                    <strong>Passenger tickets</strong>
                    {booking.passengerTickets.map(passengerTicket => {
                      const item = makeBookingTicket(booking, passengerTicket);
                      return (
                        <div className="intercity-passenger-ticket-row" key={passengerTicket._id || passengerTicket.ticketToken}>
                          <span>
                            {item.passengerName} · Seats: {item.seatNumbers.join(', ')}
                            {passengerTicket.checkedInAt ? ' · Checked in' : ''}
                          </span>
                          <button className="btn btn-ghost btn-sm" onClick={() => setTicket(item)}>
                            <FaTicketAlt /> View QR
                          </button>
                          {getTicketShareUrl(item) && (
                            <button className="btn btn-ghost btn-sm" onClick={() => shareTicket(item)}>Share</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <button className="btn btn-ghost btn-sm" onClick={() => setTicket(makeBookingTicket(booking))}>
                    <FaTicketAlt /> View Ticket
                  </button>
                ))}
                {canCancelBooking && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setError('');
                      setCancellationReason('');
                      setCancelTarget(booking);
                    }}
                  >
                    <FaTimes /> {isOverduePastGrace ? 'Cancel & Request Full Refund' : 'Cancel Booking'}
                  </button>
                )}
                {canHideHistory && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => hideBookingHistory(bookingIds)}
                    disabled={isHiding}
                    aria-label="Hide booking from history"
                  >
                    <FaTrashAlt /> {isHiding ? 'Hiding…' : 'Hide'}
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {!bookings.length && <p className="intercity-empty-state">No intercity bookings yet.</p>}
      </div>

      <Modal
        isOpen={Boolean(cancelTarget)}
        onClose={() => {
          if (cancellingBookingId) return;
          setCancelTarget(null);
          setCancellationReason('');
        }}
        title="Cancel intercity booking"
        size="sm"
      >
        {cancelTarget && (
          <div className="intercity-passenger-form">
            <p>
              Your cancellation refund, if eligible, will be calculated using the intercity refund policy
              and sent to the admin for review.
            </p>
            <label htmlFor="intercity-cancellation-reason">Reason for cancellation / refund request</label>
            <textarea
              id="intercity-cancellation-reason"
              value={cancellationReason}
              onChange={event => setCancellationReason(event.target.value)}
              maxLength={1000}
              required
              rows={4}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={Boolean(cancellingBookingId)}
                onClick={() => {
                  setCancelTarget(null);
                  setCancellationReason('');
                }}
              >
                Keep booking
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={Boolean(cancellingBookingId) || !cancellationReason.trim()}
                onClick={() => cancelBooking(cancelTarget._id, cancellationReason.trim())}
              >
                {cancellingBookingId ? 'Cancelling…' : 'Submit cancellation'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={!!selectedTrip} onClose={() => {
        setSelectedTrip(null);
        setSelectedSeats([]);
        setPassengerCount(1);
        setPassengerTickets([]);
        setReservation(null);
      }} title={reservation ? 'Complete Payment' : 'Select Seats and Passengers'}>
        {selectedTrip && (
          <div className="intercity-seat-modal">
            {!reservation && (
              <div className="intercity-seat-map" role="group" aria-label="Available seats">
                {layout.map((row, rowIndex) => (
                  <div className="intercity-seat-row" key={rowIndex}>
                    {row.map((seat, seatIndex) => seat ? (
                      <button
                        key={seat.seatId}
                        disabled={seat.status !== 'available'}
                        onClick={() => toggleSeat(seat.seatId)}
                        className={`btn btn-sm intercity-seat-button ${selectedSeats.includes(seat.seatId) ? 'btn-primary' : 'btn-ghost'}`}
                        aria-pressed={selectedSeats.includes(seat.seatId)}
                      >
                        {seat.seatId}
                      </button>
                    ) : <span className="intercity-seat-aisle" key={seatIndex} aria-hidden="true" />)}
                  </div>
                ))}
              </div>
            )}
            {!reservation && selectedSeats.length > 0 && (
              <section className="intercity-passenger-form" aria-label="Passenger details">
                <h3>Passenger details</h3>
                <p>Enter details for each person traveling. One traveler may be assigned multiple seats.</p>
                <label className="intercity-passenger-count" htmlFor="intercity-passenger-count">
                  Number of passengers
                  <select
                    id="intercity-passenger-count"
                    value={passengerCount}
                    onChange={event => updatePassengerCount(event.target.value)}
                  >
                    {Array.from({ length: selectedSeats.length }, (_, index) => (
                      <option key={index + 1} value={index + 1}>{index + 1}</option>
                    ))}
                  </select>
                </label>
                <label className="intercity-booker-toggle">
                  <input
                    type="checkbox"
                    checked={bookerTravels}
                    onChange={event => {
                      const travels = event.target.checked;
                      setBookerTravels(travels);
                      setPassengerTickets(current => {
                        const next = createPassengerDrafts(
                          passengerCount,
                          selectedSeats,
                          user,
                          travels,
                          current
                        );
                        next[0].isBooker = travels;
                        next[0].fullName = travels
                          ? `${user?.firstName || ''} ${user?.lastName || ''}`.trim()
                          : '';
                        next[0].nationalId = travels ? user?.nationalId || '' : '';
                        return next;
                      });
                    }}
                  />
                  I am one of the passengers
                </label>
                <div className="intercity-seat-assignments">
                  {selectedSeats.map(seatId => (
                    <label key={seatId} htmlFor={`seat-passenger-${seatId}`}>
                      Seat {seatId}
                      <select
                        id={`seat-passenger-${seatId}`}
                        value={passengerTickets.findIndex(passenger => passenger.seatNumbers.includes(seatId))}
                        onChange={event => assignSeat(seatId, Number(event.target.value))}
                      >
                        {passengerTickets.map((passenger, index) => (
                          <option key={index} value={index}>Passenger {index + 1}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="intercity-passenger-fields">
                  {passengerTickets.map((passenger, index) => (
                    <fieldset key={index}>
                      <legend>Passenger {index + 1}{passenger.isBooker ? ' (you)' : ''}</legend>
                      <label>
                        Full name
                        <input
                          type="text"
                          maxLength={100}
                          autoComplete="name"
                          value={passenger.fullName}
                          onChange={event => setPassengerTickets(current => current.map((item, itemIndex) => (
                            itemIndex === index ? { ...item, fullName: event.target.value } : item
                          )))}
                        />
                      </label>
                      <label>
                        National ID (16 digits)
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]{16}"
                          maxLength={16}
                          autoComplete="off"
                          value={passenger.nationalId}
                          onChange={event => setPassengerTickets(current => current.map((item, itemIndex) => (
                            itemIndex === index
                              ? { ...item, nationalId: event.target.value.replace(/\D/g, '').slice(0, 16) }
                              : item
                          )))}
                        />
                      </label>
                      <span>Seats: {passenger.seatNumbers.join(', ') || 'Assign at least one seat'}</span>
                    </fieldset>
                  ))}
                </div>
              </section>
            )}
            {reservation ? (
              <div className="intercity-hold-panel">
                <strong className={new Date(reservation.holdExpiresAt).getTime() > currentTime ? 'intercity-hold-active' : 'intercity-hold-expired'}>
                  {new Date(reservation.holdExpiresAt).getTime() > currentTime
                    ? `Seat held until ${formatTime12h(reservation.holdExpiresAt)}`
                    : 'This seat hold has expired. Close this window and select seats again.'}
                </strong>
                <div>
                  <label className="intercity-payment-label" htmlFor="intercity-payment-method">Payment method</label>
                  <select id="intercity-payment-method" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                    <option value="chapa">Chapa / Mobile Banking / Card</option>
                    <option value="wallet">Wallet</option>
                  </select>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={new Date(reservation.holdExpiresAt).getTime() <= currentTime}
                  onClick={confirm}
                >
                  Pay {reservation.amount} ETB
                </button>
              </div>
            ) : (
              <button className="btn btn-primary intercity-hold-button" disabled={!selectedSeats.length} onClick={reserve}>
                Hold {selectedSeats.length} Seat(s)
              </button>
            )}
          </div>
        )}
      </Modal>

      <Modal
        isOpen={!!ticket}
        onClose={() => setTicket(null)}
        title="DIRS Intercity Electronic Ticket"
        className="intercity-ticket-modal"
      >
        {ticket && (
          <div className="digital-ticket">
            <div className="digital-ticket-hero">
              <div className="digital-ticket-brand">
                <span className="digital-ticket-brand-icon"><FaBus /></span>
                <div>
                  <span>DIRS</span>
                  <strong>Intercity Electronic Ticket</strong>
                </div>
              </div>
              <span className="digital-ticket-status">
                <FaCheckCircle /> {ticket.status || 'Confirmed'}
              </span>
            </div>

            <div className="digital-ticket-qr-panel">
              <div className="digital-ticket-qr-frame">
                <QRCodeCanvas
                  value={getTicketShareUrl(ticket) || ticket.qrCode}
                  size={320}
                  includeMargin
                  style={{ maxWidth: '100%', height: 'auto' }}
                />
              </div>
              <div className="digital-ticket-qr-copy">
                <span>Booking ID</span>
                <strong>{ticket.bookingId}</strong>
                <small>Scan this code at the bus terminal</small>
              </div>
            </div>

            <div className="digital-ticket-passenger">
              <span className="digital-ticket-passenger-icon"><FaUser /></span>
              <div>
                <span>Passenger</span>
                <strong>{ticket.passengerName || 'Passenger'}</strong>
              </div>
            </div>

            <div className="digital-ticket-route">
              <div className="digital-ticket-route-point">
                <span className="digital-ticket-route-dot pickup" />
                <div>
                  <span>Departure</span>
                  <strong>{ticket.from}</strong>
                  {ticket.departureTerminal && <small>{ticket.departureTerminal}</small>}
                </div>
              </div>
              <div className="digital-ticket-route-line" />
              <div className="digital-ticket-route-point">
                <span className="digital-ticket-route-dot dropoff" />
                <div>
                  <span>Arrival</span>
                  <strong>{ticket.to}</strong>
                  {ticket.destinationTerminal && <small>{ticket.destinationTerminal}</small>}
                </div>
              </div>
            </div>

            <div className="digital-ticket-details">
              <div>
                <span><FaCalendarAlt /> Departure</span>
                <strong>{formatDateTime12h(ticket.departureTime)}</strong>
              </div>
              <div>
                <span><FaChair /> Seat(s)</span>
                <strong>{(ticket.seatNumbers || []).join(', ') || 'Not assigned'}</strong>
              </div>
              <div>
                <span><FaTicketAlt /> Ticket type</span>
                <strong>Intercity Passenger Ticket</strong>
              </div>
              <div>
                <span><FaReceipt /> Payment</span>
                <strong>Paid / Confirmed</strong>
              </div>
            </div>

            <div className="digital-ticket-actions">
              <button className="btn btn-ghost" onClick={downloadTicketQr}><FaDownload /> Download QR</button>
              <button className="btn btn-primary" onClick={downloadTicketPdf}><FaDownload /> Download PDF</button>
              {getTicketShareUrl(ticket) && <button className="btn btn-ghost" onClick={() => shareTicket(ticket)}><FaShareAlt /> Share Ticket</button>}
              <button className="btn btn-ghost" onClick={printTicket}><FaPrint /> Print Ticket</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default IntercityBooking;
