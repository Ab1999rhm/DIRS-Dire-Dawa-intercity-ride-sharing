import React, { useState, useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  FaTachometerAlt, FaUsers, FaCar, FaMoneyBillWave,
  FaExclamationTriangle, FaFileAlt, FaCog, FaSignOutAlt, FaTimes,
  FaMapMarkerAlt, FaRoute, FaShieldAlt, FaHeadset, FaChartLine, FaBell,
  FaBolt, FaTag, FaHome, FaUser, FaChevronLeft, FaChevronRight,
  FaSiren, FaNewspaper, FaWrench, FaChartBar, FaChartPie,
  FaUserShield, FaUserTie, FaUserGraduate, FaCarSide, FaCarCrash,
  FaBullseye, FaFlag, FaGlobe, FaCheckCircle, FaDatabase,
  FaTools, FaServer, FaLock, FaPalette, FaPhone
} from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { adminAPI, notificationsAPI } from '../../services/api';
import './Sidebar.css';

const Sidebar = ({ mobileOpen, onClose }) => {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const location = useLocation();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [stats, setStats] = useState({ activeDrivers: 0, activeTrips: 0 });
  const [notifCounts, setNotifCounts] = useState({});

  useEffect(() => {
    let mounted = true;
    const fetchStats = async () => {
      try {
        const res = await adminAPI.getSystemHealth();
        const s = res.data;
        if (mounted && s) {
          setStats({
            activeDrivers: s.activeDrivers || 0,
            activeTrips: s.activeTrips || 0
          });
        }
      } catch (err) {
        console.error('Failed to fetch sidebar stats:', err);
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
        const res = await notificationsAPI.get({ isRead: false, limit: 100 });
        const notifs = Array.isArray(res.data) ? res.data : (res.data?.notifications || []);
        if (!mounted) return;
        const counts = {};
        notifs.forEach(n => {
          const type = (n.type || '').toLowerCase();
          let path = null;
          if (type.includes('sos') || type.includes('emergency') || type.includes('incident') || type.includes('safety')) path = '/admin/safety';
          else if (type.includes('driver') || type.includes('vehicle') || type.includes('verification')) path = '/admin/driver-management';
          else if (type.includes('passenger') || type.includes('wallet') || type.includes('user')) path = '/admin/passenger-management';
          else if (type.includes('trip') || type.includes('ride') || type.includes('booking')) path = '/admin/trip-management';
          else if (type.includes('withdrawal') || type.includes('payout') || type.includes('payment') || type.includes('refund')) path = '/admin/driver-management';
          else if (type.includes('support') || type.includes('ticket') || type.includes('chat')) path = '/admin/support';
          else if (type.includes('announcement') || type.includes('content') || type.includes('notification')) path = '/admin/content';
          else if (type.includes('dispatch')) path = '/admin/dispatch-contacts';
          else if (type.includes('analytics') || type.includes('report')) path = '/admin/analytics';
          if (path) counts[path] = (counts[path] || 0) + 1;
        });
        setNotifCounts(counts);
      } catch (err) {
        // silent
      }
    };
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 15000);
    return () => { mounted = false; clearInterval(interval); };
  }, []);

  useEffect(() => {
    if (mobileOpen) {
      document.body.classList.add('sidebar-open');
    } else {
      document.body.classList.remove('sidebar-open');
    }
    return () => document.body.classList.remove('sidebar-open');
  }, [mobileOpen]);
  const [activeGroup, setActiveGroup] = useState(null);

  const navGroups = [
    {
      id: 'overview',
      label: t('admin.overview') || 'Overview',
      color: '#2563eb',
      items: [
        { path: '/admin', icon: <FaTachometerAlt />, label: t('admin.dashboard'), end: true, badge: null },
        { path: '/admin/monitoring', icon: <FaMapMarkerAlt />, label: t('admin.realTimeMonitoring'), badge: null },
      ]
    },
    {
      id: 'operations',
      label: t('admin.operations') || 'Operations',
      color: '#059669',
      items: [
        { path: '/admin/driver-management', icon: <FaCarSide />, label: t('admin.driverManagement'), badge: null },
        { path: '/admin/drivers', icon: <FaUserShield />, label: t('admin.driverVerification') || 'Driver Verification', badge: null },
        { path: '/admin/passenger-management', icon: <FaUsers />, label: t('admin.passengerManagement'), badge: null },
        { path: '/admin/users', icon: <FaUsers />, label: t('admin.allUsers') || 'All Users', badge: null },
        { path: '/admin/trip-management', icon: <FaRoute />, label: t('admin.tripManagement'), badge: null },
        { path: '/admin/payments', icon: <FaMoneyBillWave />, label: t('admin.payments') || 'Payments', badge: null },
      ]
    },
    {
      id: 'finance',
      hidden: true,
    },
    {
      id: 'safety',
      label: t('admin.safetyLabel') || 'Safety & Response',
      color: '#dc2626',
      items: [
        { path: '/admin/safety', icon: <FaShieldAlt />, label: t('admin.safetySecurity'), badge: null },
        { path: '/admin/dispatch-contacts', icon: <FaPhone />, label: 'Dispatch Contacts', badge: null },
        { path: '/admin/support', icon: <FaHeadset />, label: t('admin.supportSystem'), badge: null },
      ]
    },
    {
      id: 'insights',
      label: t('admin.insights') || 'Insights',
      color: '#7c3aed',
      items: [
        { path: '/admin/analytics', icon: <FaChartLine />, label: t('admin.analyticsReporting'), badge: null },
      ]
    },
    {
      id: 'system',
      label: t('admin.system') || 'System',
      color: '#6366f1',
      items: [
        { path: '/admin/content', icon: <FaNewspaper />, label: t('admin.contentNotifications'), badge: null },
        { path: '/admin/places', icon: <FaMapMarkerAlt />, label: 'Places', badge: null },
        { path: '/admin/tariffs', icon: <FaBolt />, label: t('admin.tariffs') || 'Tariffs & Pricing', badge: null },
        { path: '/admin/promos', icon: <FaTag />, label: t('admin.promos') || 'Promo Codes', badge: null },
        { path: '/admin/configuration', icon: <FaWrench />, label: t('admin.systemConfiguration'), badge: null },
      ]
    },
  ];

  const getNotifBadge = (path) => notifCounts[path] || 0;

  const toggleCollapse = () => {
    setIsCollapsed(!isCollapsed);
  };

  const getTotalLinks = () => navGroups.reduce((sum, g) => sum + (g.items?.length || 0), 0);

  return (
    <>
      <div
        className={`sidebar-overlay ${mobileOpen ? 'open' : ''}`}
        onClick={onClose}
      />
      <aside className={`sidebar ${mobileOpen ? 'open' : ''} ${isCollapsed ? 'collapsed' : ''}`}>
        {/* Header */}
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <div className="sidebar-logo-wrapper">
              <img src="/logo.svg?v=2" alt="DIRS" className="sidebar-logo" />
              <span className="sidebar-logo-ring" />
            </div>
            {!isCollapsed && (
              <div className="sidebar-brand-text">
                <span className="sidebar-brand-name">DIRS</span>
                <span className="sidebar-brand-sub">Dire Dawa Admin</span>
              </div>
            )}
          </div>
          <button
            className="sidebar-collapse-btn"
            onClick={toggleCollapse}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isCollapsed ? <FaChevronRight /> : <FaChevronLeft />}
          </button>
          <button className="sidebar-close" onClick={onClose} aria-label="Close menu">
            <FaTimes />
          </button>
        </div>

        {/* User */}
        <div className="sidebar-user-section">
          <div className="sidebar-avatar-wrapper">
            <div className="sidebar-avatar">
              {user?.firstName?.[0]}{user?.lastName?.[0]}
            </div>
            <span className="sidebar-status-dot" />
          </div>
          {!isCollapsed && (
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.firstName} {user?.lastName}</div>
              <div className="sidebar-user-role">{t('admin.admin') || 'Super Admin'}</div>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="sidebar-nav">
          {navGroups.filter(g => !g.hidden).map((group) => (
            <div key={group.id} className="sidebar-group">
              {!isCollapsed && (
                <div className="sidebar-group-label">
                  <span className="sidebar-group-dot" style={{ background: group.color }} />
                  {group.label}
                </div>
              )}
              {isCollapsed && <div className="sidebar-group-divider" />}
              {(group.items || []).map((link) => (
                <NavLink
                  key={link.path}
                  to={link.path}
                  end={link.end}
                  className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
                  style={{ '--group-color': group.color }}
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
            </div>
          ))}
        </nav>

        {/* Quick Stats */}
        {!isCollapsed && (
          <div className="sidebar-stats">
            <div className="sidebar-stat">
              <span className="sidebar-stat-value">{stats.activeDrivers}</span>
              <span className="sidebar-stat-label">Active Drivers</span>
            </div>
            <div className="sidebar-stat">
              <span className="sidebar-stat-value">{stats.activeTrips}</span>
              <span className="sidebar-stat-label">Live Trips</span>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="sidebar-footer">
          <button className="sidebar-logout" onClick={logout} title={isCollapsed ? "Logout" : undefined}>
            <FaSignOutAlt />
            {!isCollapsed && <span>Sign Out</span>}
          </button>
          {!isCollapsed && (
            <div className="sidebar-version">DIRS v1.0</div>
          )}
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
