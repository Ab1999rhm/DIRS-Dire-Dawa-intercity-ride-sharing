import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FaHome, FaListUl, FaWallet, FaUser } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';

const tabs = [
  { labelKey: 'driver.home', path: '/driver', icon: FaHome, matchExact: true },
  { labelKey: 'driver.trips', path: '/driver/trips', icon: FaListUl, matchExact: false },
  { labelKey: 'driver.earnings', path: '/driver/earnings', icon: FaWallet, matchExact: false },
  { labelKey: 'driver.profile', path: '/driver/profile', icon: FaUser, matchExact: false },
];

const DriverBottomNav = () => {
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();

  const isActive = (tab) => {
    if (tab.matchExact) {
      return location.pathname === '/driver' || location.pathname === '/driver/';
    }
    return location.pathname.startsWith(tab.path);
  };

  return (
    <nav className="driver-bottom-nav" role="navigation" aria-label="Driver navigation">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = isActive(tab);
        const label = t(tab.labelKey);
        return (
          <button
            key={tab.path}
            className={`bottom-nav-item ${active ? 'active' : ''}`}
            onClick={() => navigate(tab.path)}
            aria-label={`Navigate to ${label}`}
          >
            <Icon />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
};

export default DriverBottomNav;
