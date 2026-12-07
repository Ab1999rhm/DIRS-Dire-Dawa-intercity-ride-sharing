import React from 'react';
import { FaTimes, FaBolt, FaTag, FaCalculator } from 'react-icons/fa';
import './FareBreakdownModal.css';

const FareBreakdownModal = ({ isOpen, onClose, fareDetails }) => {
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
          <h3><FaCalculator /> Itemized Fare Breakdown</h3>
          <button className="close-btn" onClick={onClose}><FaTimes /></button>
        </div>

        <div className="breakdown-body">
          <div className="tier-tag">{categoryName} Tier</div>

          <div className="breakdown-row">
            <span>Base Fare</span>
            <span>{baseFare} ETB</span>
          </div>

          <div className="breakdown-row">
            <span>Distance ({distanceKm.toFixed(1)} km)</span>
            <span>{distanceFare.toFixed(2)} ETB</span>
          </div>

          <div className="breakdown-row">
            <span>Estimated time</span>
            <span>{timeFare.toFixed(2)} ETB</span>
          </div>

          {surgeMultiplier > 1 && (
            <div className="breakdown-row surge">
              <span><FaBolt /> Demand Surge ({surgeMultiplier}x)</span>
              <span>+{(subtotal * (surgeMultiplier - 1)).toFixed(0)} ETB</span>
            </div>
          )}

          {promoDiscount > 0 && (
            <div className="breakdown-row discount">
              <span><FaTag /> Promo Code Discount</span>
              <span>-{promoDiscount} ETB</span>
            </div>
          )}

          <div className="divider"></div>

          {passengerCount > 1 && (
            <div className="breakdown-row">
              <span>Fare per passenger</span>
              <span>{perPassengerFare.toFixed(2)} ETB</span>
            </div>
          )}

          <div className="breakdown-row total">
            <span>{passengerCount > 1 ? `Estimated Total (${passengerCount} passengers)` : 'Estimated Total'}</span>
            <span>{totalFare} ETB</span>
          </div>
        </div>

        <button className="gotit-btn" onClick={onClose}>
          Got It
        </button>
      </div>
    </div>
  );
};

export default FareBreakdownModal;
