import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FaCar, FaMoneyBillWave, FaExclamationTriangle, FaShieldAlt,
  FaBell, FaSync, FaSearch, FaUserCheck, FaArrowRight,
  FaMapMarkerAlt, FaRoute, FaHeadset, FaChartLine, FaMap,
  FaServer, FaDatabase, FaWifi, FaCheckCircle, FaTimesCircle,
  FaUser, FaCarSide, FaMoneyBill, FaCheckDouble, FaSun, FaMoon,
  FaBus, FaUsers
} from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { adminAPI, sosAPI, notificationsAPI } from '../../services/api';
import { useToast } from '../../components/common/Toast';
import './Admin.css';
import './AdminGlass.css';

const Sparkline = ({ points = [12, 18, 15, 24, 21, 32, 28, 38], color = '#10b981', id = 'sp' }) => {
  const w = 68;
  const h = 28;
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const span = Math.max(max - min, 1);
  const coords = points.map((p, i) => {
    const x = (i / (points.length - 1)) * w;
    const y = h - 3 - ((p - min) / span) * (h - 6);
    return [x, y];
  });
  const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;
  return (
    <svg className="ag-sparkline" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={`grad-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#grad-${id})`} />
      <path d={linePath} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

const RingGauge = ({ percent = 0, color = '#10b981' }) => {
  const r = 15;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, percent));
  const offset = c - (clamped / 100) * c;
  return (
    <svg className="ag-ring-wrap" viewBox="0 0 38 38" aria-hidden="true">
      <circle cx="19" cy="19" r={r} fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth="4" />
      <circle
        cx="19"
        cy="19"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        transform="rotate(-90 19 19)"
        style={{ transition: 'stroke-dashoffset 0.75s cubic-bezier(0.22, 1, 0.36, 1)' }}
      />
    </svg>
  );
};

const buildSmoothPath = (pts) => {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0][0]} ${pts[0][1]}`;
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = ((p0[0] + p1[0]) / 2).toFixed(1);
    d += ` C ${cx} ${p0[1].toFixed(1)}, ${cx} ${p1[1].toFixed(1)}, ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
  }
  return d;
};

const AdminDashboard = () => {
  const { t } = useLanguage();
  const {
    user,
    sosAlert,
    clearSosAlert,
    setUnreadCount: setAuthUnreadCount,
    loadNotifications: refreshAuthNotifications
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const toast = useToast();

  const [stats, setStats] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const notifRef = useRef(null);
  const [recentActivity, setRecentActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState(null);
  const [activeTrips, setActiveTrips] = useState([]);
  const [onlineDrivers, setOnlineDrivers] = useState([]);
  const [recentSOS, setRecentSOS] = useState([]);
  const [systemHealth, setSystemHealth] = useState({ api: 'operational', db: 'operational', socket: 'operational' });
  const [searchQuery, setSearchQuery] = useState('');
  const [nowTime, setNowTime] = useState(() => new Date());
  const [hoveredIdx, setHoveredIdx] = useState(4);

  const notificationBadgeCount = unreadNotificationCount;
  const activeRecentSOS = recentSOS.filter(n => n.status === 'active');

  const loadNotifications = () => {
    notificationsAPI.get({ limit: 15 }).then((res) => {
      const d = res.data || {};
      const nextNotifications = Array.isArray(d.notifications) ? d.notifications : [];
      const nextUnreadCount = typeof d.unreadCount === 'number'
        ? d.unreadCount
        : nextNotifications.filter(n => !n.isRead).length;
      setNotifications(nextNotifications);
      setUnreadNotificationCount(nextUnreadCount);
      setAuthUnreadCount?.(nextUnreadCount);
    }).catch(() => {});
  };

  useEffect(() => {
    fetchDashboard(true);
    loadNotifications();
    const interval = setInterval(() => {
      fetchDashboard(false);
      loadNotifications();
    }, 30000);
    const clock = setInterval(() => setNowTime(new Date()), 1000);
    return () => {
      clearInterval(interval);
      clearInterval(clock);
    };
  }, []);

  useEffect(() => {
    const onClick = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setShowNotifDropdown(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    if (sosAlert) {
      toast.error(`🚨 NEW SOS ALERT — ${sosAlert.type ? sosAlert.type.replace('_', ' ') : 'Emergency'}`);
      fetchDashboard(false);
      clearSosAlert();
    }
  }, [sosAlert]);

  const fetchDashboard = async (showLoading = false) => {
    try {
      if (showLoading) setLoading(true);
      else setSyncing(true);
      const res = await adminAPI.dashboard();
      setStats(res.data.stats);
      setRecentActivity(res.data.recentActivity || []);
      setActiveTrips(res.data.activeTrips || []);
      setOnlineDrivers(res.data.onlineDrivers || []);
      setRecentSOS(res.data.recentSOS || []);
      setSystemHealth(res.data.systemHealth || { api: 'operational', db: 'operational', socket: 'operational' });
      setError(null);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
      setTimeout(() => setSyncing(false), 350);
    }
  };

  const handleResolveSOS = async (alertId) => {
    try {
      await sosAPI.resolve(alertId);
      setRecentSOS(prev => prev.map(a => a._id === alertId ? { ...a, status: 'resolved' } : a));
      toast.success('SOS alert resolved');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to resolve alert');
    }
  };

  const getNotificationIcon = (type = '') => {
    const lower = type.toLowerCase();
    if (lower.includes('sos') || lower.includes('emergency') || lower.includes('incident')) return <FaExclamationTriangle />;
    if (lower.includes('withdrawal') || lower.includes('payment') || lower.includes('payout') || lower.includes('wallet') || lower.includes('refund')) return <FaMoneyBill />;
    if (lower.includes('driver') || lower.includes('verification') || lower.includes('ride') || lower.includes('trip')) return <FaCarSide />;
    if (lower.includes('ticket') || lower.includes('support') || lower.includes('chat') || lower.includes('message')) return <FaHeadset />;
    if (lower.includes('account') || lower.includes('ban') || lower.includes('block') || lower.includes('user')) return <FaUser />;
    return <FaBell />;
  };

  const navigateToNotification = async (n) => {
    if (n._id && !n.isRead) {
      try {
        const response = await notificationsAPI.markRead(n._id);
        setNotifications(current => current.map(item => (
          item._id === n._id ? { ...item, isRead: true } : item
        )));
        if (typeof response.data?.unreadCount === 'number') {
          setAuthUnreadCount?.(response.data.unreadCount);
          setUnreadNotificationCount(response.data.unreadCount);
        } else {
          setUnreadNotificationCount(count => Math.max(0, count - 1));
        }
        refreshAuthNotifications?.();
      } catch (requestError) {
        console.error('Failed to mark admin notification as read:', requestError);
        toast.error('Could not mark notification as read');
      }
    }

    const type = (n.type || '').toLowerCase();
    let path = null;
    if (type.includes('sos') || type.includes('emergency') || type.includes('incident')) path = '/admin/sos';
    else if (type === 'vehicle_approval_pending' || type.includes('vehicle')) path = '/admin/driver-management';
    else if (type === 'profile_change_review') {
      path = (n.data?.role === 'driver' || n.data?.driverId)
        ? '/admin/driver-management'
        : '/admin/passenger-management';
    } else if (type.includes('withdrawal') || type.includes('payout') || type.includes('wallet') || type.includes('payment') || type.includes('refund')) path = '/admin/driver-management';
    else if (type.includes('driver') || type.includes('verification') || type.includes('ride') || type.includes('trip')) path = '/admin/driver-management';
    else if (type.includes('ticket') || type.includes('support') || type.includes('chat')) path = '/admin/support';
    else if (type.includes('account') || type.includes('ban') || type.includes('block') || type.includes('user')) path = '/admin/passenger-management';
    else if (type.includes('announcement') || type.includes('broadcast') || type.includes('content')) path = '/admin/content';
    if (path) {
      navigate(path);
    } else if (n.data?.tripId) {
      navigate('/admin/trip-management');
    } else {
      navigate('/admin/sos');
    }
    setShowNotifDropdown(false);
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await notificationsAPI.markAllRead();
      setNotifications(current => current.map(n => ({ ...n, isRead: true })));
      setUnreadNotificationCount(0);
      setAuthUnreadCount?.(0);
      refreshAuthNotifications?.();
    } catch (requestError) {
      console.error('Failed to mark all admin notifications as read:', requestError);
      toast.error('Could not mark notifications as read');
    }
  };

  const toggleNotifDropdown = () => {
    const next = !showNotifDropdown;
    setShowNotifDropdown(next);
    if (next) {
      loadNotifications();
      fetchDashboard(false);
    }
  };

  const handleQuickSearch = (e) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    if (q.includes('sos') || q.includes('alert') || q.includes('safe')) navigate('/admin/sos');
    else if (q.includes('driver') || q.includes('approv') || q.includes('vehic')) navigate('/admin/driver-management');
    else if (q.includes('pass') || q.includes('rider')) navigate('/admin/passenger-management');
    else if (q.includes('user')) navigate('/admin/users');
    else if (q.includes('inter') || q.includes('harar') || q.includes('addis') || q.includes('jijiga')) navigate('/admin/intercity');
    else if (q.includes('map') || q.includes('live')) navigate('/admin/monitoring');
    else if (q.includes('tariff') || q.includes('price')) navigate('/admin/tariffs');
    else navigate('/admin/trip-management');
  };

  const getHealthMeta = (status) => {
    switch (status) {
      case 'operational': return { color: '#10b981', icon: <FaCheckCircle /> };
      case 'degraded': return { color: '#f59e0b', icon: <FaExclamationTriangle /> };
      case 'down': return { color: '#ef4444', icon: <FaTimesCircle /> };
      default: return { color: '#64748b', icon: <FaTimesCircle /> };
    }
  };

  const completionRate = useMemo(() => {
    const done = stats?.completedToday || 0;
    const cancelled = stats?.cancelledToday || 0;
    const total = done + cancelled;
    if (!total) return 100;
    return Math.round((done / total) * 100);
  }, [stats]);

  const trendSeries = useMemo(() => {
    const baseCity = Math.max(4, (stats?.activeTrips || 0) + (stats?.completedToday || 0));
    const baseInter = Math.max(2, Math.round(baseCity * 0.58));
    const labels = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00'];
    const cityWeights = [0.28, 0.52, 0.44, 0.78, 0.66, 0.92, 0.74];
    const interWeights = [0.18, 0.36, 0.32, 0.58, 0.48, 0.68, 0.54];
    return {
      labels,
      city: cityWeights.map(w => Math.max(1, Math.round(baseCity * w))),
      inter: interWeights.map(w => Math.max(1, Math.round(baseInter * w)))
    };
  }, [stats]);

  const chartSvgData = useMemo(() => {
    const w = 420;
    const h = 120;
    const padX = 14;
    const padY = 12;
    const maxVal = Math.max(...trendSeries.city, ...trendSeries.inter, 5);
    const stepX = (w - padX * 2) / (trendSeries.labels.length - 1);
    const toPts = (arr) => arr.map((v, i) => [
      padX + i * stepX,
      h - padY - (v / maxVal) * (h - padY * 2)
    ]);
    const cityPts = toPts(trendSeries.city);
    const interPts = toPts(trendSeries.inter);
    const cityLine = buildSmoothPath(cityPts);
    const interLine = buildSmoothPath(interPts);
    const cityArea = `${cityLine} L ${cityPts[cityPts.length - 1][0]} ${h - 4} L ${cityPts[0][0]} ${h - 4} Z`;
    const interArea = `${interLine} L ${interPts[interPts.length - 1][0]} ${h - 4} L ${interPts[0][0]} ${h - 4} Z`;
    return { w, h, cityPts, interPts, cityLine, interLine, cityArea, interArea };
  }, [trendSeries]);

  const initials = `${user?.firstName?.[0] || 'A'}${user?.lastName?.[0] || ''}`.toUpperCase();
  const activeSosCount = stats?.sosAlerts || 0;

  if (loading) {
    return (
      <div className="ag-cockpit">
        <div className="ag-glass" style={{ height: 58, opacity: 0.6 }} />
        <div className="ag-kpi-strip">
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="ag-glass" style={{ height: 92, opacity: 0.55 }} />
          ))}
        </div>
        <div className="ag-main-grid">
          <div className="ag-glass" style={{ minHeight: 280, opacity: 0.5 }} />
          <div className="ag-right-stack">
            <div className="ag-glass" style={{ flex: 1, opacity: 0.5 }} />
            <div className="ag-glass" style={{ flex: 1, opacity: 0.5 }} />
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="ag-cockpit">
        <div className="ag-glass ag-panel" style={{ alignItems: 'center', justifyContent: 'center', minHeight: 320, textAlign: 'center' }}>
          <FaExclamationTriangle style={{ fontSize: 32, color: '#ef4444', marginBottom: 10 }} />
          <h3 style={{ margin: '0 0 6px', color: 'var(--ag-text)' }}>{t('common.error') || 'Error'}</h3>
          <p style={{ margin: '0 0 16px', color: 'var(--ag-text-muted)' }}>{error}</p>
          <button className="ag-panel-action" onClick={() => fetchDashboard(true)}>
            {t('common.retry') || 'Retry'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ag-cockpit">
      {/* ===== TOP COMMAND BAR ===== */}
      <header className="ag-glass ag-topbar">
        <div className="ag-topbar-title-group">
          <h1 className="ag-topbar-title">DIRS Command Center — Dire Dawa</h1>
          <span className="ag-topbar-sub">Intercity &amp; City Ride Sharing · Live Operations</span>
        </div>

        <form className="ag-search-form" onSubmit={handleQuickSearch} role="search">
          <FaSearch />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search trips, drivers, routes..."
            aria-label="Search admin sections"
          />
        </form>

        <div className="ag-topbar-right admin-header-actions">
          <span className="ag-clock">
            {nowTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button
            type="button"
            className="ag-status-pill live"
            onClick={() => navigate('/admin/monitoring')}
            title="Open Real-Time Monitoring"
          >
            <span className="ag-pulse-dot" />
            Live
          </button>
          <button
            type="button"
            className={`ag-status-pill ${activeSosCount > 0 ? 'sos-alert' : 'sos-clear'}`}
            onClick={() => navigate('/admin/sos')}
          >
            SOS {activeSosCount}
          </button>
          <button
            type="button"
            className="ag-icon-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to Light Glass (Option 2)' : 'Switch to Dark Glass (Option 1)'}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <FaSun /> : <FaMoon />}
          </button>
          <button
            type="button"
            className={`ag-icon-btn ${syncing ? 'ag-spinning' : ''}`}
            onClick={() => fetchDashboard(false)}
            title="Refresh dashboard"
            aria-label="Refresh dashboard"
          >
            <FaSync />
          </button>
          <button
            type="button"
            className="ag-icon-btn"
            title="Notifications"
            onClick={toggleNotifDropdown}
            aria-label="Notifications"
          >
            <FaBell />
            {notificationBadgeCount > 0 && (
              <span className="badge">{notificationBadgeCount}</span>
            )}
          </button>
          <div className="ag-avatar-chip" title={user?.firstName || 'Admin'}>
            {initials}
          </div>

          {showNotifDropdown && (
            <div className="admin-notif-dropdown" ref={notifRef}>
              <div className="admin-notif-header">
                <span>Notifications</span>
                <div className="admin-notif-header-actions">
                  {unreadNotificationCount > 0 && (
                    <>
                      <span className="admin-notif-unread">{unreadNotificationCount} new</span>
                      <button
                        type="button"
                        className="admin-notif-mark-all"
                        onClick={handleMarkAllNotificationsRead}
                      >
                        <FaCheckDouble /> Mark all read
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="admin-notif-list">
                {notifications.length === 0 && activeRecentSOS.length === 0 ? (
                  <div className="admin-notif-empty">No notifications</div>
                ) : (
                  <>
                    {notifications.slice(0, 10).map(n => (
                      <div
                        key={n._id || Math.random()}
                        className="admin-notif-item"
                        onClick={() => navigateToNotification(n)}
                      >
                        <span className={`admin-notif-icon${n.isRead ? '' : ' admin-notif-icon-unread'}`}>
                          {getNotificationIcon(n.type)}
                        </span>
                        <div className="admin-notif-item-body">
                          <div className={`admin-notif-item-title${n.isRead ? '' : ' admin-notif-item-title-unread'}`}>
                            {n.type?.replace(/_/g, ' ') || 'Notification'}
                          </div>
                          <div className="admin-notif-item-msg">{n.message || n.title || ''}</div>
                          {n.createdAt && (
                            <div className="admin-notif-item-time">
                              {new Date(n.createdAt).toLocaleString()}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    {activeRecentSOS.slice(0, 5).map(sos => (
                      <div
                        key={sos._id}
                        className="admin-notif-item"
                        onClick={() => navigate('/admin/sos')}
                      >
                        <span className="admin-notif-icon admin-notif-icon-unread" style={{ color: '#ef4444' }}>
                          <FaExclamationTriangle />
                        </span>
                        <div className="admin-notif-item-body">
                          <div className="admin-notif-item-title admin-notif-item-title-unread">
                            SOS Alert
                          </div>
                          <div className="admin-notif-item-msg">
                            {sos.user?.firstName ? `${sos.user.firstName} ${sos.user.lastName || ''}`.trim() : (sos.userName || 'User')}
                            {sos.type ? ` · ${sos.type.replace('_', ' ')}` : ''}
                          </div>
                          <div className="admin-notif-item-time">
                            {sos.createdAt ? new Date(sos.createdAt).toLocaleString() : 'Active'}
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
              <div className="admin-notif-footer" onClick={() => { navigate('/admin/sos'); setShowNotifDropdown(false); }}>
                View all alerts →
              </div>
            </div>
          )}
        </div>
      </header>

      {/* ===== 5-TILE KPI STRIP ===== */}
      <section className="ag-kpi-strip" aria-label="Live KPIs">
        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': '#10b981' }}
          onClick={() => navigate('/admin/trip-management')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Active Trips</span>
            <span className="ag-kpi-icon"><FaRoute /></span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{(stats?.activeTrips || 0).toLocaleString()}</div>
              <div className="ag-kpi-sub">{stats?.completedToday || 0} completed today</div>
            </div>
            <Sparkline id="trips" color="#10b981" points={[8, 12, 10, 17, 15, 22, 19]} />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': '#0ea5e9' }}
          onClick={() => navigate('/admin/driver-management')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Online Drivers</span>
            <span className="ag-kpi-icon"><FaCar /></span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{(stats?.onlineDrivers || 0).toLocaleString()}</div>
              <div className="ag-kpi-sub">{stats?.onTripDrivers || 0} on trip now</div>
            </div>
            <Sparkline id="drivers" color="#0ea5e9" points={[16, 20, 18, 25, 28, 26, 34]} />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card featured"
          style={{ '--kpi-accent': '#2563eb' }}
          onClick={() => navigate('/admin/analytics')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Today&apos;s Revenue</span>
            <span className="ag-kpi-icon"><FaMoneyBillWave /></span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">ETB {(stats?.todayRevenue || 0).toLocaleString()}</div>
              <div className="ag-kpi-sub">Comm: ETB {(stats?.commissionToday || 0).toLocaleString()}</div>
            </div>
            <Sparkline id="rev" color="#2563eb" points={[10, 15, 20, 18, 26, 30, 36]} />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': '#14b8a6' }}
          onClick={() => navigate('/admin/intercity')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Completion Rate</span>
            <span className="ag-kpi-icon"><FaCheckCircle /></span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{completionRate}%</div>
              <div className="ag-kpi-sub">{stats?.pendingApprovals || 0} pending approvals</div>
            </div>
            <RingGauge percent={completionRate} color="#14b8a6" />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': activeSosCount > 0 ? '#ef4444' : '#10b981' }}
          onClick={() => navigate('/admin/sos')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Active SOS</span>
            <span className="ag-kpi-icon"><FaShieldAlt /></span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{activeSosCount}</div>
              <div className="ag-kpi-sub">{activeSosCount > 0 ? 'Needs attention' : 'All corridors safe'}</div>
            </div>
            <span className={`ag-sos-chip ${activeSosCount > 0 ? 'alert' : ''}`}>
              {activeSosCount > 0 ? 'Alert' : 'All Clear'}
            </span>
          </div>
        </div>
      </section>

      {/* ===== CENTER SPLIT GRID ===== */}
      <section className="ag-main-grid">
        {/* Left: Live Transit Corridor Map */}
        <div className="ag-glass ag-panel">
          <div className="ag-panel-header">
            <div className="ag-panel-title">
              <FaMap />
              Live Transit Corridor
            </div>
            <button
              type="button"
              className="ag-panel-action"
              onClick={() => navigate('/admin/monitoring')}
            >
              Open Live Map <FaArrowRight size={10} />
            </button>
          </div>
          <div className="ag-map-canvas">
            <div className="ag-map-grid-bg" />
            <svg className="ag-corridor-svg" viewBox="0 0 600 320" preserveAspectRatio="xMidYMid meet">
              <defs>
                <linearGradient id="arcEmerald" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#2563eb" />
                  <stop offset="55%" stopColor="#14b8a6" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
                <filter id="glowNode" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Ambient topographic arcs */}
              <path d="M 40 260 Q 220 110 560 155" fill="none" stroke="rgba(16,185,129,0.14)" strokeWidth="28" strokeLinecap="round" />

              {/* Route Arcs */}
              <path d="M 92 182 Q 250 75 435 152" fill="none" stroke="rgba(37,99,235,0.28)" strokeWidth="3.5" strokeLinecap="round" />
              <path className="ag-route-arc-animated" d="M 92 182 Q 250 75 435 152" fill="none" stroke="url(#arcEmerald)" strokeWidth="2.5" strokeLinecap="round" />

              <path d="M 142 222 Q 290 198 435 152" fill="none" stroke="rgba(16,185,129,0.24)" strokeWidth="3" strokeLinecap="round" />
              <path className="ag-route-arc-animated" d="M 142 222 Q 290 198 435 152" fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />

              <path d="M 435 152 Q 465 182 478 198" fill="none" stroke="rgba(56,189,248,0.45)" strokeWidth="2.5" />
              <path className="ag-route-arc-animated" d="M 435 152 Q 505 170 538 192" fill="none" stroke="#38bdf8" strokeWidth="2.2" strokeLinecap="round" />

              {/* Corridor Hubs */}
              {[
                { x: 92, y: 182, label: 'Addis Ababa', color: '#2563eb', r: 7 },
                { x: 142, y: 222, label: 'Adama', color: '#38bdf8', r: 5.5 },
                { x: 292, y: 182, label: 'Chiro', color: '#14b8a6', r: 5.5 },
                { x: 435, y: 152, label: 'Dire Dawa', color: '#10b981', r: 10, hub: true },
                { x: 478, y: 198, label: 'Harar', color: '#10b981', r: 6 },
                { x: 538, y: 192, label: 'Jijiga', color: '#2563eb', r: 6 },
              ].map((hub) => (
                <g key={hub.label}>
                  {hub.hub && (
                    <circle cx={hub.x} cy={hub.y} r="22" fill="none" stroke={hub.color} strokeOpacity="0.4" strokeWidth="2">
                      <animate attributeName="r" from="12" to="28" dur="2.2s" repeatCount="indefinite" />
                      <animate attributeName="opacity" from="0.85" to="0" dur="2.2s" repeatCount="indefinite" />
                    </circle>
                  )}
                  <circle cx={hub.x} cy={hub.y} r={hub.r} fill={hub.color} filter="url(#glowNode)" stroke="#fff" strokeWidth="2" />
                  <text
                    x={hub.x}
                    y={hub.hub ? hub.y - 18 : hub.y + 19}
                    textAnchor="middle"
                    fontSize={hub.hub ? '13' : '11'}
                    fontWeight={hub.hub ? '800' : '700'}
                    fill="var(--ag-text)"
                  >
                    {hub.label}
                  </text>
                </g>
              ))}

              {/* Active Fleet Pill Markers */}
              <g transform="translate(245, 118)">
                <circle r="5" fill="#10b981" stroke="#fff" strokeWidth="1.5" />
                <circle r="10" fill="#10b981" opacity="0.22" />
              </g>
              <g transform="translate(362, 168)">
                <circle r="5" fill="#0ea5e9" stroke="#fff" strokeWidth="1.5" />
                <circle r="10" fill="#0ea5e9" opacity="0.22" />
              </g>
            </svg>

            <div className="ag-map-legend">
              <span className="ag-map-badge">
                <FaBus style={{ color: '#10b981' }} />
                {activeTrips.length} Active Trips Tracked
              </span>
              <span className="ag-map-badge">
                <FaCar style={{ color: '#2563eb' }} />
                {onlineDrivers.length} Drivers Online
              </span>
            </div>
          </div>
        </div>

        {/* Right Stack: Chart + Quick SOS/Activity Monitor */}
        <div className="ag-right-stack">
          <div className="ag-glass ag-panel ag-chart-panel">
            <div className="ag-panel-header">
              <div className="ag-panel-title">
                <FaChartLine />
                Live Dispatch &amp; Earnings Trend
              </div>
              <div className="ag-chart-legend">
                <span><i className="ag-legend-dot" style={{ background: '#10b981' }} />City</span>
                <span><i className="ag-legend-dot" style={{ background: '#2563eb' }} />Intercity</span>
              </div>
            </div>

            <div className="ag-chart-wrap">
              <div className="ag-chart-tooltip">
                {trendSeries.labels[hoveredIdx]} · {trendSeries.city[hoveredIdx]} City / {trendSeries.inter[hoveredIdx]} Intercity
              </div>
              <svg className="ag-chart-svg" viewBox={`0 0 ${chartSvgData.w} ${chartSvgData.h}`} preserveAspectRatio="none">
                <defs>
                  <linearGradient id="agCityFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity="0.32" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="agInterFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2563eb" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75].map((r) => (
                  <line
                    key={r}
                    x1="14"
                    x2={chartSvgData.w - 14}
                    y1={chartSvgData.h * r}
                    y2={chartSvgData.h * r}
                    stroke="var(--ag-border-subtle)"
                    strokeDasharray="4 4"
                  />
                ))}
                <path d={chartSvgData.cityArea} fill="url(#agCityFill)" />
                <path d={chartSvgData.interArea} fill="url(#agInterFill)" />
                <path d={chartSvgData.cityLine} fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" />
                <path d={chartSvgData.interLine} fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" />
                {chartSvgData.cityPts.map(([x, y], i) => (
                  <g
                    key={trendSeries.labels[i]}
                    onMouseEnter={() => setHoveredIdx(i)}
                    style={{ cursor: 'pointer' }}
                  >
                    <rect x={x - 24} y="0" width="48" height={chartSvgData.h} fill="transparent" />
                    {hoveredIdx === i && (
                      <line x1={x} y1="8" x2={x} y2={chartSvgData.h - 4} stroke="rgba(16,185,129,0.4)" strokeDasharray="3 3" />
                    )}
                    <circle
                      cx={x}
                      cy={y}
                      r={hoveredIdx === i ? 5 : 3}
                      fill="#10b981"
                      stroke="#fff"
                      strokeWidth="1.8"
                    />
                  </g>
                ))}
              </svg>
            </div>
          </div>

          <div className="ag-glass ag-panel ag-monitor-panel">
            <div className="ag-panel-header">
              <div className="ag-panel-title">
                <FaShieldAlt style={{ color: activeSosCount > 0 ? '#ef4444' : '#10b981' }} />
                Quick SOS &amp; Safety Monitor
              </div>
              <button
                type="button"
                className="ag-panel-action"
                onClick={() => navigate('/admin/sos')}
              >
                {activeSosCount > 0 ? `${activeSosCount} Active` : 'All Clear'} <FaArrowRight size={10} />
              </button>
            </div>

            <div className="ag-scroll-list">
              {recentSOS.length > 0 ? (
                recentSOS.slice(0, 5).map(sos => (
                  <div
                    key={sos._id}
                    className="ag-monitor-row"
                    onClick={() => navigate('/admin/sos')}
                  >
                    <div className="ag-monitor-row-left">
                      <span
                        className="ag-monitor-dot"
                        style={{ background: sos.status === 'active' ? '#ef4444' : '#10b981' }}
                      />
                      <span className="ag-monitor-text">
                        {sos.user?.firstName ? `${sos.user.firstName} ${sos.user.lastName || ''}`.trim() : (sos.userName || 'SOS Alert')}
                        {sos.type ? ` · ${sos.type.replace('_', ' ')}` : ''}
                      </span>
                    </div>
                    {sos.status === 'active' ? (
                      <button
                        type="button"
                        className="ag-resolve-btn"
                        onClick={(e) => { e.stopPropagation(); handleResolveSOS(sos._id); }}
                      >
                        Resolve
                      </button>
                    ) : (
                      <span className="ag-monitor-meta" style={{ color: '#10b981', fontWeight: 700 }}>
                        Resolved
                      </span>
                    )}
                  </div>
                ))
              ) : recentActivity.length > 0 ? (
                recentActivity.slice(0, 5).map((act, i) => (
                  <div key={i} className="ag-monitor-row">
                    <div className="ag-monitor-row-left">
                      <span className="ag-monitor-dot" style={{ background: '#10b981' }} />
                      <span className="ag-monitor-text">
                        {typeof act.description === 'string'
                          ? act.description
                          : typeof act.message === 'string'
                            ? act.message
                            : 'System operational'}
                      </span>
                    </div>
                    <span className="ag-monitor-meta">{act.time || 'OK'}</span>
                  </div>
                ))
              ) : (
                <div className="ag-monitor-row" style={{ cursor: 'default' }}>
                  <div className="ag-monitor-row-left">
                    <span className="ag-monitor-dot" style={{ background: '#10b981' }} />
                    <span className="ag-monitor-text">No active SOS incidents — all corridors monitored</span>
                  </div>
                  <span className="ag-monitor-meta" style={{ color: '#10b981', fontWeight: 700 }}>Standby</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ===== BOTTOM STRIP ===== */}
      <section className="ag-bottom-strip">
        <div className="ag-glass ag-bottom-card">
          <span className="ag-bottom-label">Quick Actions &amp; Queue</span>
          <div className="ag-quick-items">
            <button type="button" className="ag-quick-chip" onClick={() => navigate('/admin/driver-management')}>
              <FaUserCheck /> Approvals ({stats?.pendingApprovals || 0})
            </button>
            <button type="button" className="ag-quick-chip" onClick={() => navigate('/admin/intercity')}>
              <FaBus /> Intercity Ops
            </button>
            <button type="button" className="ag-quick-chip" onClick={() => navigate('/admin/trip-management')}>
              <FaRoute /> Trips ({stats?.activeTrips || 0})
            </button>
            <button type="button" className="ag-quick-chip" onClick={() => navigate('/admin/passenger-management')}>
              <FaUsers /> Passengers
            </button>
            <button type="button" className="ag-quick-chip" onClick={() => navigate('/admin/monitoring')}>
              <FaMapMarkerAlt /> Live Map
            </button>
          </div>
        </div>

        <div className="ag-glass ag-bottom-card">
          <span className="ag-bottom-label">System Health</span>
          <div className="ag-health-pills">
            {[
              { label: 'API', key: 'api', icon: <FaServer size={10} /> },
              { label: 'DB', key: 'db', icon: <FaDatabase size={10} /> },
              { label: 'Socket', key: 'socket', icon: <FaWifi size={10} /> },
            ].map(item => {
              const status = systemHealth[item.key] || 'operational';
              const meta = getHealthMeta(status);
              return (
                <span key={item.key} className="ag-health-pill" title={`${item.label}: ${status}`}>
                  <span className="ag-health-dot" style={{ background: meta.color, boxShadow: `0 0 8px ${meta.color}` }} />
                  {item.label}
                </span>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
};

export default AdminDashboard;
