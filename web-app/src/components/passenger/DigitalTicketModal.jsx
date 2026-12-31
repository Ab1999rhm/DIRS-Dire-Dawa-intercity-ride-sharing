import React from 'react';
import { FaTimes, FaPrint, FaBus, FaCar, FaMapMarkerAlt, FaCheckCircle, FaReceipt } from 'react-icons/fa';
import { QRCodeSVG } from 'qrcode.react';
import { useLanguage } from '../../context/LanguageContext';
import './DigitalTicketModal.css';

const DigitalTicketModal = ({ isOpen, onClose, trip, passenger }) => {
  const { t, translateCity, translateVehicleType } = useLanguage();
  if (!isOpen || !trip) return null;

  const ticketId = `DIRS-${(trip._id || '883921').slice(-6).toUpperCase()}`;
  const isIntercity = ['intercity', 'inter_city'].includes(trip.rideType);
  const ticketType = isIntercity ? t('passenger.ticketIntercity') : t('passenger.ticketIntra');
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
              <span className="scan-label">{isIntercity ? t('passenger.scanAtTerminal') : t('passenger.showToDriver')}</span>
            </div>
          </div>

          <div className="ticket-passenger-summary">
            <span className="ticket-passenger-avatar">{passengerName.charAt(0).toUpperCase()}</span>
            <div>
              <span className="lbl">{t('passenger.passengersLabel')}</span>
              <strong>{passengerName}</strong>
            </div>
            <span className="ticket-status"><FaCheckCircle /> {t('passenger.confirmedBadge')}</span>
          </div>

          <div className="ticket-info-grid">
            <div className="info-item info-item-route">
              <span className="ticket-info-icon"><FaMapMarkerAlt /></span>
              <div>
                <span className="lbl">{t('passenger.pickupLabel')}</span>
                <strong className="val">{translateCity(trip.pickupLocation?.address || 'Dire Dawa')}</strong>
              </div>
            </div>
            <div className="info-item info-item-route">
              <span className="ticket-info-icon ticket-info-icon-dropoff"><FaMapMarkerAlt /></span>
              <div>
                <span className="lbl">{t('passenger.dropoffLabel')}</span>
                <strong className="val">{translateCity(trip.dropoffLocation?.address || 'Harar')}</strong>
              </div>
            </div>
            <div className="info-item">
              <span className="lbl">{isIntercity ? t('passenger.vehiclePlateLabel') : t('passenger.vehicleLabel')}</span>
              <strong className="val">{trip.vehicle?.plateNumber || (trip.vehicleType ? translateVehicleType(trip.vehicleType) : t('passenger.assignedOnPickup'))}</strong>
            </div>
            <div className="info-item">
              <span className="lbl">{t('passenger.totalPaidLabel')}</span>
              <strong className="val ticket-total"><FaReceipt /> {totalPaid} ETB</strong>
            </div>
          </div>
        </div>

        <div className="ticket-footer">
          <button className="print-btn" onClick={() => window.print()}>
            <FaPrint /> {t('passenger.printSaveTicket')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DigitalTicketModal;
