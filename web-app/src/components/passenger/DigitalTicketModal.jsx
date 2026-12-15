import React from 'react';
import { FaTimes, FaPrint, FaBus, FaCar, FaMapMarkerAlt, FaCheckCircle, FaReceipt } from 'react-icons/fa';
import { QRCodeSVG } from 'qrcode.react';
import './DigitalTicketModal.css';

const DigitalTicketModal = ({ isOpen, onClose, trip, passenger }) => {
  if (!isOpen || !trip) return null;

  const ticketId = `DIRS-${(trip._id || '883921').slice(-6).toUpperCase()}`;
  const isIntercity = ['intercity', 'inter_city'].includes(trip.rideType);
  const ticketType = isIntercity ? 'Intercity Boarding Ticket' : 'Intra-City Digital Ticket';
  const passengerName = [passenger?.firstName, passenger?.lastName].filter(Boolean).join(' ') || 'Passenger';
  const totalPaid = trip.fare?.totalFare ?? trip.fare?.total ?? trip.estimatedFare ?? 0;

  return (
    <div className="modal-overlay ticket-modal-overlay">
      <div className={`ticket-card ${isIntercity ? 'ticket-card-intercity' : 'ticket-card-intra'}`}>
        <div className="ticket-header">
          <div className="ticket-brand">
            <span className="ticket-brand-icon">{isIntercity ? <FaBus /> : <FaCar />}</span>
            <div>
              <span className="ticket-brand-name">DIRS</span>
              <strong>{ticketType}</strong>
            </div>
          </div>
          <button className="close-btn" onClick={onClose} aria-label="Close digital ticket"><FaTimes /></button>
        </div>

        <div className="ticket-body">
          <div className="ticket-qr-section">
            <div className="ticket-qr-frame">
              <QRCodeSVG
                value={JSON.stringify({
                  ticketId,
                  tripId: trip._id,
                  plate: trip.vehicle?.plateNumber || '',
                })}
                size={132}
                className="qr-code-svg"
              />
            </div>
            <div className="ticket-qr-copy">
              <span className="ticket-id">{ticketId}</span>
              <span className="scan-label">{isIntercity ? 'Scan at Bus Terminal' : 'Show this ticket to your driver'}</span>
            </div>
          </div>

          <div className="ticket-passenger-summary">
            <span className="ticket-passenger-avatar">{passengerName.charAt(0).toUpperCase()}</span>
            <div>
              <span className="lbl">Passenger</span>
              <strong>{passengerName}</strong>
            </div>
            <span className="ticket-status"><FaCheckCircle /> Confirmed</span>
          </div>

          <div className="ticket-info-grid">
            <div className="info-item info-item-route">
              <span className="ticket-info-icon"><FaMapMarkerAlt /></span>
              <div>
                <span className="lbl">Pickup</span>
                <strong className="val">{trip.pickupLocation?.address || 'Dire Dawa'}</strong>
              </div>
            </div>
            <div className="info-item info-item-route">
              <span className="ticket-info-icon ticket-info-icon-dropoff"><FaMapMarkerAlt /></span>
              <div>
                <span className="lbl">Destination</span>
                <strong className="val">{trip.dropoffLocation?.address || 'Harar'}</strong>
              </div>
            </div>
            <div className="info-item">
              <span className="lbl">{isIntercity ? 'Vehicle Plate' : 'Vehicle'}</span>
              <strong className="val">{trip.vehicle?.plateNumber || trip.vehicleType || 'Assigned on pickup'}</strong>
            </div>
            <div className="info-item">
              <span className="lbl">Total Paid</span>
              <strong className="val ticket-total"><FaReceipt /> {totalPaid} ETB</strong>
            </div>
          </div>
        </div>

        <div className="ticket-footer">
          <button className="print-btn" onClick={() => window.print()}>
            <FaPrint /> Print / Save Ticket
          </button>
        </div>
      </div>
    </div>
  );
};

export default DigitalTicketModal;
