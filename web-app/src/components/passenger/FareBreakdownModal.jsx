import React from 'react';
import { FaTimes, FaBolt, FaTag, FaCalculator } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import './FareBreakdownModal.css';

const FareBreakdownModal = ({ isOpen, onClose, fareDetails }) => {
  const { t, translateVehicleType } = useLanguage();
  if (!isOpen || !fareDetails) return null;

  const {
    baseFare = 0,
    distanceKm = 0,
    distanceFare = 0,
    timeFare = 0,
    surgeMultiplier = 1.0,
    promoDiscount = 0,
    totalFare = 0,
    passengerCount = 1,
    perPassengerFare = totalFare / passengerCount,
    categoryName = 'Vehicle'
  } = fareDetails;

  const subtotal = baseFare + distanceFare + timeFare;

  return (
    <div className="modal-overlay">
      <div className="breakdown-card">
        <div className="breakdown-header">
          <h3><FaCalculator /> {t('passenger.itemizedFareBreakdown')}</h3>
          <button className="close-btn" onClick={onClose}><FaTimes /></button>
        </div>

        <div className="breakdown-body">
          <div className="tier-tag">{translateVehicleType(categoryName)}</div>

          <div className="breakdown-row">
            <span>{t('passenger.baseFare')}</span>
            <span>{baseFare} ETB</span>
          </div>

          <div className="breakdown-row">
            <span>{t('passenger.distanceFare')} ({distanceKm.toFixed(1)} km)</span>
            <span>{distanceFare.toFixed(2)} ETB</span>
          </div>

          <div className="breakdown-row">
            <span>{t('passenger.estimatedTime')}</span>
            <span>{timeFare.toFixed(2)} ETB</span>
          </div>

          {surgeMultiplier > 1 && (
            <div className="breakdown-row surge">
              <span><FaBolt /> {t('passenger.demandSurge')} ({surgeMultiplier}x)</span>
              <span>+{(subtotal * (surgeMultiplier - 1)).toFixed(0)} ETB</span>
            </div>
          )}

          {promoDiscount > 0 && (
            <div className="breakdown-row discount">
              <span><FaTag /> {t('passenger.promoCodeDiscount')}</span>
              <span>-{promoDiscount} ETB</span>
            </div>
          )}

          <div className="divider"></div>

          {passengerCount > 1 && (
            <div className="breakdown-row">
              <span>{t('passenger.perPassenger')}</span>
              <span>{perPassengerFare.toFixed(2)} ETB</span>
            </div>
          )}

          <div className="breakdown-row total">
            <span>{passengerCount > 1 ? `${t('passenger.estimatedTotal')} (${passengerCount})` : t('passenger.estimatedTotal')}</span>
            <span>{totalFare} ETB</span>
          </div>
        </div>

        <button className="gotit-btn" onClick={onClose}>
          {t('passenger.gotIt')}
        </button>
      </div>
    </div>
  );
};

export default FareBreakdownModal;
