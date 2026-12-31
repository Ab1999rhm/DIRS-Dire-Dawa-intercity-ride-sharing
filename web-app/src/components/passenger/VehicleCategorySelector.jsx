import React from 'react';
import { FaCar, FaBus, FaTaxi } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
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
  const { t, translateVehicleType } = useLanguage();
  const availableCategories = categories.filter((cat) => {
    const supportsRideType = rideType === 'intercity' || rideType === 'interCity'
      ? cat.rideType === 'intercity' || cat.rideType === 'both'
      : cat.rideType === 'intra_city' || cat.rideType === 'both';
    return supportsRideType && Number(cat.capacity) >= Number(passengersCount || 1);
  });

  const getCategoryDesc = (cat) => {
    const keyMap = {
      bajaj: 'passenger.catBajajDesc',
      car: 'passenger.catCarDesc',
      minivan: 'passenger.catMinivanDesc',
      minibus: 'passenger.catMinibusDesc',
      bus: 'passenger.catBusDesc'
    };
    if (keyMap[cat.id]) return t(keyMap[cat.id]);
    if (!cat.desc || cat.desc === 'Available ride category') return t('passenger.availableRideCategory');
    return cat.desc;
  };

  return (
    <div className="vehicle-tier-container">
      <h4 className="tier-title">{t('passenger.selectRideCategory')}</h4>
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
                  <strong className="tier-name">{translateVehicleType(cat.id || cat.name)}</strong>
                  <span className="tier-price">
                    {Number.isFinite(estimatedCost) ? `ETB ${estimatedCost.toFixed(2)}` : '—'}
                  </span>
                </div>
                <span className="tier-sub">{`${cat.capacity} ${t('passenger.seatsLabel')}`} • {cat.eta === 'Scheduled' ? t('passenger.scheduledEta') : `ETA ${cat.eta || '4 min'}`}</span>
                {Number(passengersCount) > 1 && Number.isFinite(estimatedCost) && (
                  <span className="tier-price-per-person">
                    ETB {(estimatedCost / Number(passengersCount)).toFixed(2)} / {t('passenger.perPassenger')}
                  </span>
                )}
                <p className="tier-desc">{getCategoryDesc(cat)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default VehicleCategorySelector;
