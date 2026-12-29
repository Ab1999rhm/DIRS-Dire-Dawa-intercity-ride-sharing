import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  FaTachometerAlt, FaUsers, FaSignOutAlt, FaTimes,
  FaMapMarkerAlt, FaRoute, FaShieldAlt, FaChartLine,
  FaBolt, FaChevronLeft, FaChevronRight,
  FaNewspaper, FaWrench, FaCarSide, FaPhone, FaBus, FaStar
} from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { adminAPI, notificationsAPI } from '../../services/api';
import { getAdminSidebarNotificationCounts } from '../../utils/adminNotificationCounts';
import './Sidebar.css';

const Sidebar = ({ mobileOpen, onClose }) => {
  const { logout, notifications } = useAuth();
  const { t } = useLanguage();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [stats, setStats] = useState({ activeDrivers: 0, activeTrips: 0 });
  const [notifCounts, setNotifCounts] = useState({});

  useEffect(() => {
    let mounted = true;
    let requestInFlight = false;
    const fetchStats = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const res = await adminAPI.getSidebarStats();
        const s = res.data;
        if (mounted && s) {
          setStats({
            activeDrivers: s.activeDrivers || 0,
            activeTrips: s.activeTrips || 0
          });
        }
      } catch (err) {
        console.error('Failed to fetch sidebar stats:', err);
      } finally {
        requestInFlight = false;
      }
    };
    fetchStats();
    const interval = setInterval(fetchStats, 30000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    const fetchNotifications = async () => {
      try {
        const res = await notificationsAPI.get({ unreadOnly: true, limit: 100 });
        const notifs = Array.isArray(res.data) ? res.data : (res.data?.notifications || []);
        if (!mounted) return;
        setNotifCounts(getAdminSidebarNotificationCounts(notifs));
      } catch (err) {
        // silent
      }
    };
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 15000);
    return () => { mounted = false; clearInterval(interval); };
  }, [notifications]);

  useEffect(() => {
    if (mobileOpen) {
      document.body.classList.add('sidebar-open');
    } else {
      document.body.classList.remove('sidebar-open');
    }
    return () => document.body.classList.remove('sidebar-open');
  }, [mobileOpen]);

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--admin-sidebar-offset',
      isCollapsed ? '88px' : '256px'
    );
    return () => {
      document.documentElement.style.removeProperty('--admin-sidebar-offset');
    };
  }, [isCollapsed]);

  // Flat single list matching the mockup (no group headings, no user card)
  const navLinks = [
    { path: '/admin', icon: <FaTachometerAlt />, label: t('admin.dashboard'), end: true },
    { path: '/admin/monitoring', icon: <FaMapMarkerAlt />, label: t('admin.realTimeMap') },
    { path: '/admin/driver-management', icon: <FaCarSide />, label: t('admin.drivers') },
    { path: '/admin/passenger-management', icon: <FaUsers />, label: t('admin.passengers') },
    { path: '/admin/users', icon: <FaUsers />, label: t('admin.allUsers') },
    { path: '/admin/trip-management', icon: <FaRoute />, label: t('admin.trips') },
    { path: '/admin/intercity', icon: <FaBus />, label: t('admin.intercity') },
    { path: '/admin/safety', icon: <FaShieldAlt />, label: t('admin.safetySos') },
    { path: '/admin/dispatch-contacts', icon: <FaPhone />, label: t('admin.dispatch') },
    { path: '/admin/analytics', icon: <FaChartLine />, label: t('admin.analytics') },
    { path: '/admin/content', icon: <FaNewspaper />, label: t('admin.content') },
    { path: '/admin/places', icon: <FaMapMarkerAlt />, label: t('admin.places') },
    { path: '/admin/tariffs', icon: <FaBolt />, label: t('admin.tariffs') },
    { path: '/admin/configuration', icon: <FaWrench />, label: t('admin.settings') },
  ];

  const getNotifBadge = (path) => notifCounts[path] || 0;
  const activeFleetCount = (stats.activeDrivers || 0) + (stats.activeTrips || 0);

  return (
    <>
      <div
        className={`sidebar-overlay ${mobileOpen ? 'open' : ''}`}
        onClick={onClose}
      />
      <aside className={`sidebar ${mobileOpen ? 'open' : ''} ${isCollapsed ? 'collapsed' : ''}`}>
        {/* Brand Header: Star Emblem + Gold Text */}
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <div className="sidebar-star-emblem" aria-hidden="true">
              <FaStar />
            </div>
            {!isCollapsed && (
              <div className="sidebar-brand-text">
                <span className="sidebar-brand-name">DIRS</span>
                <span className="sidebar-brand-sub">{t('admin.direDawaAdmin')}</span>
              </div>
            )}
          </div>
          <button
            className="sidebar-collapse-btn"
            onClick={() => setIsCollapsed(c => !c)}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {isCollapsed ? <FaChevronRight /> : <FaChevronLeft />}
          </button>
          <button className="sidebar-close" onClick={onClose} aria-label="Close menu">
            <FaTimes />
          </button>
        </div>

        {/* Single Flat Navigation List */}
        <nav className="sidebar-nav">
          {navLinks.map((link) => (
            <NavLink
              key={link.path}
              to={link.path}
              end={link.end}
              className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
              onClick={() => {
                if (window.innerWidth < 768) onClose();
              }}
              title={isCollapsed ? link.label : undefined}
            >
              <span className="sidebar-link-icon">{link.icon}</span>
              {!isCollapsed && (
                <span className="sidebar-link-text">{link.label}</span>
              )}
              {!isCollapsed && getNotifBadge(link.path) > 0 && (
                <span className="sidebar-link-badge">{getNotifBadge(link.path)}</span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Single Active Fleet Pill */}
        {!isCollapsed && (
          <div className="sidebar-fleet-wrap">
            <div className="sidebar-fleet-pill">
              <FaCarSide />
              <span>{t('admin.activeFleet')}: <strong>{activeFleetCount}</strong></span>
            </div>
          </div>
        )}

        {/* Footer Sign Out */}
        <div className="sidebar-footer">
          <button className="sidebar-logout" onClick={logout} title={isCollapsed ? t('admin.signOut') : undefined}>
            <FaSignOutAlt />
            {!isCollapsed && <span>{t('admin.signOut')}</span>}
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
