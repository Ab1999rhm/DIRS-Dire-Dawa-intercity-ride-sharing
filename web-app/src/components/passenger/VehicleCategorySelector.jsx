import React from 'react';
import { FaCar, FaBus, FaTaxi } from 'react-icons/fa';
import './VehicleCategorySelector.css';

const BajajIcon = () => <span style={{ fontSize: '1.4em' }}>🛺</span>;

export const VEHICLE_CATEGORIES = [
  {
    id: 'bajaj',
    name: 'Bajaj',
    icon: <BajajIcon />,
    capacity: 3,
    capacityLabel: '3 Seats',
    desc: 'Fast & affordable for intra-city',
    eta: '2 min',
    rideType: 'intra_city',
    supportsSharedSeats: false,
    supportsSeatSelection: false
  },
  {
    id: 'car',
    name: 'Car',
    icon: <FaTaxi />,
    capacity: 4,
    capacityLabel: '4 Seats',
    desc: 'Standard everyday rides',
    eta: '3 min',
    rideType: 'both',
    supportsSharedSeats: false,
    supportsSeatSelection: false
  },
  {
    id: 'minivan',
    name: 'Minivan',
    icon: <FaCar />,
    capacity: 7,
    capacityLabel: '7 Seats',
    desc: 'Spacious vehicle for groups',
    eta: '5 min',
    rideType: 'both',
    supportsSharedSeats: true,
    supportsSeatSelection: false
  },
  {
    id: 'minibus',
    name: 'Minibus',
    icon: <FaBus />,
    capacity: 16,
    capacityLabel: '12-16 Seats',
    desc: 'Group travel (Harar, Jigjiga)',
    eta: 'Scheduled',
    rideType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  },
  {
    id: 'bus',
    name: 'Bus',
    icon: <FaBus />,
    capacity: 30,
    capacityLabel: '20-30 Seats',
    desc: 'Large group intercity travel',
    eta: 'Scheduled',
    rideType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  }
];

const VehicleCategorySelector = ({ selectedCategory, onSelectCategory, getFareEstimate, rideType, passengersCount = 1, categories = VEHICLE_CATEGORIES }) => {
  const availableCategories = categories.filter((cat) => {
    const supportsRideType = rideType === 'intercity' || rideType === 'interCity'
      ? cat.rideType === 'intercity' || cat.rideType === 'both'
      : cat.rideType === 'intra_city' || cat.rideType === 'both';
    return supportsRideType && Number(cat.capacity) >= Number(passengersCount || 1);
  });

  return (
    <div className="vehicle-tier-container">
      <h4 className="tier-title">Select Ride Category</h4>
      <div className="tier-grid">
        {availableCategories.map((cat) => {
          const fareEstimate = getFareEstimate(cat);
          const estimatedCost = fareEstimate == null ? NaN : Number(fareEstimate);
          const isSelected = selectedCategory?.id === cat.id;

          return (
            <div
              key={cat.id}
              className={`tier-card ${isSelected ? 'selected' : ''}`}
              onClick={() => onSelectCategory(cat)}
            >
              <div className="tier-icon">{cat.icon}</div>
              <div className="tier-details">
                <div className="tier-name-row">
                  <strong className="tier-name">{cat.name}</strong>
                  <span className="tier-price">
                    {Number.isFinite(estimatedCost) ? `ETB ${estimatedCost.toFixed(2)}` : '—'}
                  </span>
                </div>
                <span className="tier-sub">{cat.capacityLabel || `${cat.capacity} Seats`} • ETA {cat.eta}</span>
                {Number(passengersCount) > 1 && Number.isFinite(estimatedCost) && (
                  <span className="tier-price-per-person">
                    ETB {(estimatedCost / Number(passengersCount)).toFixed(2)} per passenger
                  </span>
                )}
                <p className="tier-desc">{cat.desc}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default VehicleCategorySelector;
