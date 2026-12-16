import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { notificationsAPI } from '../../services/api';
import { FaBell, FaGlobe, FaBars, FaTimes, FaUser, FaCar, FaShieldAlt, FaSun, FaMoon, FaCheckDouble, FaCheck } from 'react-icons/fa';
import './Navbar.css';

const Navbar = ({ onMenuToggle }) => {
  const { user, logout, unreadCount, notifications, setUnreadCount, loadNotifications } = useAuth();
  const { language, setLanguage, availableLanguages } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showLangDropdown, setShowLangDropdown] = useState(false);
  const notifRef = useRef(null);
  const langRef = useRef(null);

  const handleOpenNotifications = () => {
    setShowNotifications(!showNotifications);
    if (!showNotifications) loadNotifications();
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsAPI.markAllRead();
      setUnreadCount(0);
      loadNotifications();
    } catch {
      // ignore
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await notificationsAPI.markRead(id);
      loadNotifications();
    } catch {
      // ignore
    }
  };

  const formatTime = useCallback((iso) => {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      const diff = Date.now() - d.getTime();
      if (diff < 60000) return 'Just now';
      if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
      if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
      return d.toLocaleDateString();
    } catch {
      return '';
    }
  }, []);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setShowNotifications(false);
      if (langRef.current && !langRef.current.contains(e.target)) setShowLangDropdown(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleMenuToggle = () => {
    setMenuOpen(!menuOpen);
    onMenuToggle?.(!menuOpen);
  };

  const handleProfileClick = () => {
    const role = user?.role;
    if (role === 'driver') navigate('/driver/profile');
    else if (role === 'admin') navigate('/admin/users');
    else navigate('/passenger/profile');
  };

  const getNavItems = () => {
    if (user?.role === 'driver') {
      return [
        { path: '/driver', label: 'Dashboard', icon: <FaCar /> },
        { path: '/driver/trips', label: 'My Trips', icon: <FaCar /> },
        { path: '/driver/earnings', label: 'Earnings', icon: <FaCar /> },
      ];
    }
    if (user?.role === 'admin') {
      return [
        { path: '/admin', label: 'Dashboard', icon: <FaShieldAlt /> },
        { path: '/admin/users', label: 'Users', icon: <FaUser /> },
        { path: '/admin/driver-management', label: 'Driver & Vehicle Approvals', icon: <FaCar /> },
      ];
    }
    return [
      { path: '/passenger', label: 'Home', icon: <FaCar /> },
      { path: '/passenger/trips', label: 'My Trips', icon: <FaCar /> },
      { path: '/passenger/history', label: 'History', icon: <FaCar /> },
    ];
  };

  return (
    <nav className="navbar">
      <div className="navbar-container">
        <button className="nav-toggle" onClick={handleMenuToggle}>
          {menuOpen ? <FaTimes /> : <FaBars />}
        </button>

        <Link to="/" className="navbar-logo">
          <div className="logo-icon">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <span className="logo-text">DIRS</span>
        </Link>

        <div className="navbar-menu hide-mobile">
          {getNavItems().map((item) => (
            <Link
              key={item.path}
              to={item.path}
              className={`nav-item ${location.pathname === item.path ? 'active' : ''}`}
            >
              {item.icon}
              <span>{item.label}</span>
            </Link>
          ))}
        </div>

        <div className="navbar-actions">
          <div className="nav-lang-wrapper" ref={langRef}>
            <button className="nav-icon-btn" onClick={() => setShowLangDropdown(!showLangDropdown)}>
              <FaGlobe />
              <span className="lang-label">{availableLanguages.find(l => l.code === language)?.name || language}</span>
            </button>
            {showLangDropdown && (
              <div className="nav-lang-dropdown">
                {availableLanguages.map(lang => (
                  <button
                    key={lang.code}
                    className={`nav-lang-item ${language === lang.code ? 'active' : ''}`}
                    onClick={() => { setLanguage(lang.code); setShowLangDropdown(false); }}
                  >
                    <span className="nav-lang-flag">{lang.flag}</span>
                    <span>{lang.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="nav-icon-btn" onClick={toggleTheme} title={theme === 'light' ? 'Dark Mode' : 'Light Mode'}>
            {theme === 'light' ? <FaMoon /> : <FaSun />}
          </button>
          <div className="notif-wrapper" ref={notifRef}>
            <button className="nav-icon-btn" onClick={handleOpenNotifications}>
              <FaBell />
              {unreadCount > 0 && <span className="badge">{unreadCount}</span>}
            </button>
            {showNotifications && (
              <div className="notif-dropdown">
                <div className="notif-header">
                  <span>Notifications</span>
                  {unreadCount > 0 && (
                    <button className="notif-mark-all" onClick={handleMarkAllRead}>
                      <FaCheckDouble /> Mark all read
                    </button>
                  )}
                </div>
                <div className="notif-list">
                  {notifications.length === 0 ? (
                    <div className="notif-item empty">No notifications</div>
                  ) : (
                    notifications.slice(0, 15).map((n) => (
                      <div key={n._key || n._id} className={`notif-item ${n.isRead ? '' : 'unread'}`}>
                        <div className="notif-item-title">{n.title || 'DIRS Update'}</div>
                        <div className="notif-item-msg">{n.message || n.body || ''}</div>
                        <div className="notif-item-meta">
                          <span>{formatTime(n.createdAt || n.timestamp)}</span>
                          {!n.isRead && (
                            <button className="notif-read-one" onClick={() => handleMarkRead(n._id)}>
                              <FaCheck /> Read
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="nav-user" onClick={handleProfileClick} style={{ cursor: 'pointer' }}>
            <div className="nav-avatar">
              {user?.firstName?.[0]}{user?.lastName?.[0]}
            </div>
            <span className="nav-user-name hide-mobile">{user?.firstName}</span>
          </div>
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
