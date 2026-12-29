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
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { adminAPI, sosAPI, notificationsAPI } from '../../services/api';
import { useToast } from '../../components/common/Toast';
import './Admin.css';
import './AdminGlass.css';

const DIRE_DAWA_CENTER = [9.6009, 41.8508];

const extractLatLng = (loc) => {
  if (!loc) return null;
  const coords = Array.isArray(loc) ? loc : loc.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  return [lat, lng];
};

const makePulseIcon = (color, size = 16) => L.divIcon({
  className: 'ag-leaflet-pin',
  html: `<span style="display:block;width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 12px ${color},0 0 0 4px ${color}33;"></span>`,
  iconSize: [size, size],
  iconAnchor: [size / 2, size / 2],
});

const FitLiveBounds = ({ points }) => {
  const map = useMap();
  const key = points.map(p => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join('|');
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) {
      map.setView(points[0], 13, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: true });
  }, [key, map]);
  return null;
};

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
  const [hourlyTrends, setHourlyTrends] = useState([]);
  const [systemHealth, setSystemHealth] = useState({ api: 'operational', db: 'operational', socket: 'operational' });
  const [searchQuery, setSearchQuery] = useState('');
  const [nowTime, setNowTime] = useState(() => new Date());
  const [hoveredIdx, setHoveredIdx] = useState(0);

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
      const trends = Array.isArray(res.data.hourlyTrends) ? res.data.hourlyTrends : [];
      setHourlyTrends(trends);
      if (trends.length > 0) setHoveredIdx(trends.length - 1);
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

  // Real hourly trend data from backend (zero hardcoded fake curves)
  const trendSeries = useMemo(() => {
    if (hourlyTrends.length > 0) {
      return {
        labels: hourlyTrends.map(b => b.label),
        city: hourlyTrends.map(b => Number(b.city) || 0),
        inter: hourlyTrends.map(b => Number(b.intercity) || 0),
        revenue: hourlyTrends.map(b => Number(b.revenue) || 0),
      };
    }
    const nowHour = new Date().getHours();
    const emptyLabels = Array.from({ length: 7 }, (_, i) => {
      const h = (nowHour - 6 + i + 24) % 24;
      return `${String(h).padStart(2, '0')}:00`;
    });
    return {
      labels: emptyLabels,
      city: emptyLabels.map(() => 0),
      inter: emptyLabels.map(() => 0),
      revenue: emptyLabels.map(() => 0),
    };
  }, [hourlyTrends]);

  const chartSvgData = useMemo(() => {
    const w = 460;
    const h = 148;
    const padLeft = 30;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 24;
    const plotH = h - padTop - padBottom;
    const rawMax = Math.max(...trendSeries.city, ...trendSeries.inter, 1);
    const maxVal = rawMax <= 4 ? 4 : Math.ceil(rawMax / 5) * 5;
    const count = Math.max(trendSeries.labels.length - 1, 1);
    const stepX = (w - padLeft - padRight) / count;
    const toPts = (arr) => arr.map((v, i) => [
      padLeft + i * stepX,
      padTop + plotH - (v / maxVal) * plotH
    ]);
    const cityPts = toPts(trendSeries.city);
    const interPts = toPts(trendSeries.inter);
    const cityLine = buildSmoothPath(cityPts);
    const interLine = buildSmoothPath(interPts);
    const baseY = padTop + plotH;
    const cityArea = `${cityLine} L ${cityPts[cityPts.length - 1][0]} ${baseY} L ${cityPts[0][0]} ${baseY} Z`;
    const interArea = `${interLine} L ${interPts[interPts.length - 1][0]} ${baseY} L ${interPts[0][0]} ${baseY} Z`;
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map(ratio => ({
      val: Math.round(maxVal * ratio),
      y: padTop + plotH - plotH * ratio
    }));
    return { w, h, padLeft, padRight, baseY, maxVal, yTicks, cityPts, interPts, cityLine, interLine, cityArea, interArea };
  }, [trendSeries]);

  const liveMapPoints = useMemo(() => {
    const pts = [];
    onlineDrivers.forEach(d => {
      const p = extractLatLng(d.currentLocation || d.user?.currentLocation);
      if (p) pts.push(p);
    });
    activeTrips.forEach(tr => {
      const pickup = extractLatLng(tr.pickupLocation);
      const dropoff = extractLatLng(tr.dropoffLocation);
      if (pickup) pts.push(pickup);
      if (dropoff) pts.push(dropoff);
    });
    recentSOS.forEach(s => {
      const p = extractLatLng(s.location);
      if (p) pts.push(p);
    });
    return pts;
  }, [onlineDrivers, activeTrips, recentSOS]);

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
          <div className="ag-inline-health" title="Live System Status">
            {[
              { label: 'API', key: 'api' },
              { label: 'DB', key: 'db' },
              { label: 'WS', key: 'socket' },
            ].map(item => {
              const status = systemHealth[item.key] || 'operational';
              const meta = getHealthMeta(status);
              return (
                <span key={item.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <i className="ag-inline-health-dot" style={{ background: meta.color }} />
                  {item.label}
                </span>
              );
            })}
          </div>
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
            title={theme === 'dark' ? 'Switch to Daylight Frosted Pearl' : 'Switch to Midnight Emerald Glass'}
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
          style={{ '--kpi-accent': '#14b8a6' }}
          onClick={() => navigate('/admin/trip-management')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">{t('admin.activeTrips')}</span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{(stats?.activeTrips || 0).toLocaleString()}</div>
              <div className="ag-kpi-sub">{stats?.completedToday || 0} completed today</div>
            </div>
            <Sparkline id="trips" color="#14b8a6" points={trendSeries.city} />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': '#0ea5e9' }}
          onClick={() => navigate('/admin/driver-management')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">{t('admin.onlineDrivers')}</span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{(stats?.onlineDrivers || 0).toLocaleString()}</div>
              <div className="ag-kpi-sub">{stats?.onTripDrivers || 0} on trip now</div>
            </div>
            <Sparkline id="drivers" color="#0ea5e9" points={trendSeries.inter.map((v, i) => v + trendSeries.city[i])} />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card featured"
          style={{ '--kpi-accent': '#2563eb' }}
          onClick={() => navigate('/admin/analytics')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Revenue Today</span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">ETB {(stats?.todayRevenue || 0).toLocaleString()}</div>
              <div className="ag-kpi-sub">Comm: ETB {(stats?.commissionToday || 0).toLocaleString()}</div>
            </div>
            <Sparkline id="rev" color="#2563eb" points={trendSeries.revenue} />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': '#7c3aed' }}
          onClick={() => navigate('/admin/intercity')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Completion Rate</span>
          </div>
          <div className="ag-kpi-body">
            <div>
              <div className="ag-kpi-value">{completionRate}%</div>
              <div className="ag-kpi-sub">{stats?.pendingApprovals || 0} {t('admin.pendingApprovals')}</div>
            </div>
            <RingGauge percent={completionRate} color="#7c3aed" />
          </div>
        </div>

        <div
          className="ag-glass ag-glass-interactive ag-kpi-card"
          style={{ '--kpi-accent': activeSosCount > 0 ? '#ef4444' : '#10b981' }}
          onClick={() => navigate('/admin/sos')}
        >
          <div className="ag-kpi-head">
            <span className="ag-kpi-label">Active SOS</span>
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

      {/* ===== CENTER SPLIT GRID (NO FOOTER STRIP — FULL VIEWPORT HEIGHT) ===== */}
      <section className="ag-main-grid">
        {/* Left: REAL Live Transit Map (Light CartoDB Positron Leaflet) */}
        <div className="ag-glass ag-panel">
          <div className="ag-panel-header">
            <div className="ag-panel-title">
              <FaMap />
              {t('admin.liveTransitCorridor')}
            </div>
            <button
              type="button"
              className="ag-panel-action"
              onClick={() => navigate('/admin/monitoring')}
            >
              Full Live Map <FaArrowRight size={10} />
            </button>
          </div>
          <div className="ag-map-canvas">
            <MapContainer
              center={DIRE_DAWA_CENTER}
              zoom={12}
              scrollWheelZoom={true}
              zoomControl={false}
              style={{ height: '100%', width: '100%' }}
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <FitLiveBounds points={liveMapPoints} />

              {onlineDrivers.map((driver, idx) => {
                const pos = extractLatLng(driver.currentLocation || driver.user?.currentLocation);
                if (!pos) return null;
                const color = driver.isOnTrip ? '#2563eb' : '#10b981';
                return (
                  <Marker
                    key={driver._id || `drv-${idx}`}
                    position={pos}
                    icon={makePulseIcon(color, 14)}
                  >
                    <Popup>
                      <div style={{ fontSize: 12 }}>
                        <strong>
                          {driver.user?.firstName
                            ? `${driver.user.firstName} ${driver.user.lastName || ''}`.trim()
                            : 'Driver'}
                        </strong><br />
                        <span>{driver.isOnTrip ? 'On Trip' : 'Online'}</span>
                        {driver.vehicle?.type ? <><br /><span>{driver.vehicle.type}</span></> : null}
                      </div>
                    </Popup>
                  </Marker>
                );
              })}

              {activeTrips.map((trip, idx) => {
                const pickup = extractLatLng(trip.pickupLocation);
                const dropoff = extractLatLng(trip.dropoffLocation);
                return (
                  <React.Fragment key={trip._id || `trip-${idx}`}>
                    {pickup && dropoff && (
                      <Polyline
                        positions={[pickup, dropoff]}
                        pathOptions={{ color: '#2563eb', weight: 2.5, opacity: 0.8, dashArray: '6 6' }}
                      />
                    )}
                    {pickup && (
                      <Marker position={pickup} icon={makePulseIcon('#0ea5e9', 11)}>
                        <Popup>
                          <div style={{ fontSize: 12 }}>
                            <strong>Active Trip</strong><br />
                            Status: {trip.status}
                          </div>
                        </Popup>
                      </Marker>
                    )}
                  </React.Fragment>
                );
              })}

              {recentSOS.map((sos, idx) => {
                const pos = extractLatLng(sos.location);
                if (!pos) return null;
                return (
                  <Marker
                    key={sos._id || `sos-${idx}`}
                    position={pos}
                    icon={makePulseIcon('#ef4444', 18)}
                  >
                    <Popup>
                      <div style={{ fontSize: 12, color: '#dc2626' }}>
                        <strong>SOS Alert</strong><br />
                        {sos.status}
                      </div>
                    </Popup>
                  </Marker>
                );
              })}
            </MapContainer>

            <div className="ag-map-overlay-legend">
              <span className="ag-map-badge">
                <i className="ag-legend-dot" style={{ background: '#10b981' }} />
                {liveMapPoints.length > 0
                  ? `${onlineDrivers.length} Live Drivers`
                  : 'No live GPS pins yet — updates live'}
              </span>
              <span className="ag-map-badge">
                <i className="ag-legend-dot" style={{ background: '#2563eb' }} />
                {activeTrips.length} Active Trips
              </span>
              {activeSosCount > 0 && (
                <span className="ag-map-badge" style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#dc2626' }}>
                  <i className="ag-legend-dot" style={{ background: '#ef4444' }} />
                  {activeSosCount} SOS
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Stack: Chart + Quick SOS/Safety Monitor */}
        <div className="ag-right-stack">
          <div className="ag-glass ag-panel ag-chart-panel">
            <div className="ag-panel-header">
              <div className="ag-panel-title">
                <FaChartLine />
                {t('admin.liveDispatchTrend')}
              </div>
              <div className="ag-chart-legend">
                <span><i className="ag-legend-dot" style={{ background: '#2563eb' }} />Intercity</span>
                <span><i className="ag-legend-dot" style={{ background: '#14b8a6' }} />City</span>
              </div>
            </div>

            <div className="ag-chart-wrap">
              <div className="ag-chart-tooltip">
                {trendSeries.labels[hoveredIdx]} · {trendSeries.city[hoveredIdx]} City / {trendSeries.inter[hoveredIdx]} Intercity
              </div>
              <svg className="ag-chart-svg" viewBox={`0 0 ${chartSvgData.w} ${chartSvgData.h}`} preserveAspectRatio="xMidYMid meet">
                <defs>
                  <linearGradient id="agCityFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.30" />
                    <stop offset="100%" stopColor="#14b8a6" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="agInterFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2563eb" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {chartSvgData.yTicks.map((tick) => (
                  <g key={tick.val}>
                    <line
                      x1={chartSvgData.padLeft}
                      x2={chartSvgData.w - chartSvgData.padRight}
                      y1={tick.y}
                      y2={tick.y}
                      stroke="var(--ag-border-subtle)"
                      strokeDasharray={tick.val === 0 ? 'none' : '4 4'}
                    />
                    <text
                      x={chartSvgData.padLeft - 6}
                      y={tick.y + 3}
                      textAnchor="end"
                      fontSize="9.5"
                      fontWeight="600"
                      fill="#64748b"
                    >
                      {tick.val}
                    </text>
                  </g>
                ))}
                <path d={chartSvgData.cityArea} fill="url(#agCityFill)" />
                <path d={chartSvgData.interArea} fill="url(#agInterFill)" />
                <path d={chartSvgData.cityLine} fill="none" stroke="#14b8a6" strokeWidth="2.4" strokeLinecap="round" />
                <path d={chartSvgData.interLine} fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" />
                {chartSvgData.cityPts.map(([x, y], i) => (
                  <g
                    key={trendSeries.labels[i]}
                    onMouseEnter={() => setHoveredIdx(i)}
                    style={{ cursor: 'pointer' }}
                  >
                    <rect x={x - 22} y="0" width="44" height={chartSvgData.h} fill="transparent" />
                    {hoveredIdx === i && (
                      <line x1={x} y1="12" x2={x} y2={chartSvgData.baseY} stroke="rgba(37,99,235,0.35)" strokeDasharray="3 3" />
                    )}
                    <circle
                      cx={x}
                      cy={y}
                      r={hoveredIdx === i ? 4.5 : 2.8}
                      fill="#14b8a6"
                      stroke="#ffffff"
                      strokeWidth="1.6"
                    />
                    <text
                      x={x}
                      y={chartSvgData.h - 6}
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="600"
                      fill={hoveredIdx === i ? '#0f172a' : '#64748b'}
                    >
                      {trendSeries.labels[i]}
                    </text>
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
                recentSOS.slice(0, 6).map(sos => (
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
                      <span className="ag-monitor-meta" style={{ color: '#059669', fontWeight: 700 }}>
                        Resolved
                      </span>
                    )}
                  </div>
                ))
              ) : recentActivity.length > 0 ? (
                recentActivity.slice(0, 6).map((act, i) => (
                  <div key={i} className="ag-monitor-row">
                    <div className="ag-monitor-row-left">
                      <span className="ag-monitor-dot" style={{ background: '#14b8a6' }} />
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
                  <span className="ag-monitor-meta" style={{ color: '#059669', fontWeight: 700 }}>Standby</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default AdminDashboard;
