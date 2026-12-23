import React, { useState, useCallback, useEffect, Suspense, useMemo } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './components/common/Toast';
import SOSStatusPopup from './components/common/SOSStatusPopup';
import ErrorBoundary from './components/common/ErrorBoundary';
import NetworkStatus from './components/common/NetworkStatus';
import PWAInstallPrompt from './components/common/PWAInstallPrompt';
import offlineService from './services/offlineService';
import './styles/pages.css';
import './pages/admin/AdminGlass.css';

const PassengerBottomNav = React.lazy(() => import('./components/layout/PassengerBottomNav'));
const DriverBottomNav = React.lazy(() => import('./components/layout/DriverBottomNav'));
const Sidebar = React.lazy(() => import('./components/layout/Sidebar'));
const AdminMobileHeader = React.lazy(() => import('./components/layout/AdminMobileHeader'));
const AdminBottomNav = React.lazy(() => import('./components/layout/AdminBottomNav'));
const GlobalPreferences = React.lazy(() => import('./components/layout/GlobalPreferences'));
const PublicLanding = React.lazy(() => import('./pages/public/PublicLanding'));
const PublicFAQ = React.lazy(() => import('./pages/public/PublicFAQ'));
const DownloadPage = React.lazy(() => import('./pages/public/DownloadPage'));
const SharedTripPage = React.lazy(() => import('./pages/public/SharedTripPage'));
const SharedIntercityTicketPage = React.lazy(() => import('./pages/public/SharedIntercityTicketPage'));
const LoginPage = React.lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = React.lazy(() => import('./pages/auth/RegisterPage'));
const ForgotPasswordPage = React.lazy(() => import('./pages/auth/ForgotPasswordPage'));
const PassengerHome = React.lazy(() => import('./pages/passenger/PassengerHome'));
const PassengerHistory = React.lazy(() => import('./pages/passenger/PassengerHistory'));
const PassengerFavorites = React.lazy(() => import('./pages/passenger/PassengerFavorites'));
const PassengerProfile = React.lazy(() => import('./pages/passenger/PassengerProfile'));
const PassengerWallet = React.lazy(() => import('./pages/passenger/PassengerWallet'));
const PassengerTripDetail = React.lazy(() => import('./pages/passenger/PassengerTripDetail'));
const DriverDashboard = React.lazy(() => import('./pages/driver/DriverDashboard'));
const DriverTrips = React.lazy(() => import('./pages/driver/DriverTrips'));
const DriverEarnings = React.lazy(() => import('./pages/driver/DriverEarnings'));
const DriverVehicle = React.lazy(() => import('./pages/driver/DriverVehicle'));
const DriverProfile = React.lazy(() => import('./pages/driver/DriverProfile'));
const AdminDashboard = React.lazy(() => import('./pages/admin/AdminDashboard'));
const AdminUsers = React.lazy(() => import('./pages/admin/AdminUsers'));
const AdminTrips = React.lazy(() => import('./pages/admin/AdminTrips'));
const AdminIntercity = React.lazy(() => import('./pages/admin/AdminIntercity'));
const AdminSOS = React.lazy(() => import('./pages/admin/AdminSOS'));
const AdminReports = React.lazy(() => import('./pages/admin/AdminReports'));
const AdminTariffs = React.lazy(() => import('./pages/admin/AdminTariffs'));
const AdminPlaces = React.lazy(() => import('./pages/admin/AdminPlaces'));
const RealTimeMonitoring = React.lazy(() => import('./pages/admin/RealTimeMonitoring'));
const DriverManagement = React.lazy(() => import('./pages/admin/DriverManagement'));
const PassengerManagement = React.lazy(() => import('./pages/admin/PassengerManagement'));
const TripManagement = React.lazy(() => import('./pages/admin/TripManagement'));
const SafetySecurity = React.lazy(() => import('./pages/admin/SafetyDashboard'));
const DispatchContacts = React.lazy(() => import('./pages/admin/DispatchContacts'));
const AnalyticsReporting = React.lazy(() => import('./pages/admin/AnalyticsReporting'));
const ContentNotifications = React.lazy(() => import('./pages/admin/ContentNotifications'));
const SystemConfiguration = React.lazy(() => import('./pages/admin/SystemConfiguration'));
const NotFound = React.lazy(() => import('./pages/NotFound'));

const LoadingSpinner = ({ waking }) => (
  <div className="loading-screen">
    <div className="loading-spinner"></div>
    {waking && (
      <div style={{
        marginTop: '20px',
        color: '#94a3b8',
        fontSize: '14px',
        textAlign: 'center',
        padding: '0 24px',
        lineHeight: '1.6'
      }}>
        ⏳ Waking up server...<br />
        <span style={{ fontSize: '12px', opacity: 0.7 }}>This takes up to 30 seconds on first load</span>
      </div>
    )}
  </div>
);

class LazyErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, chunkReloadFailed: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error) {
    const isChunkError = error?.name === 'ChunkLoadError'
      || /Loading chunk .* failed/.test(error?.message || '')
      || /chunk/i.test(error?.message || '') && /\.js/.test(error?.message || '');
    const lastChunkReload = Number(sessionStorage.getItem('chunkReloadedAt')) || 0;
    if (isChunkError && Date.now() - lastChunkReload > 60000) {
      sessionStorage.setItem('chunkReloadedAt', String(Date.now()));

      const clearStaticCaches = window.caches?.keys().then((cacheNames) => Promise.all(
        cacheNames
          .filter((name) => name.startsWith('dirs-static-'))
          .map((name) => window.caches.delete(name))
      )) || Promise.resolve();
      const updateServiceWorkers = navigator.serviceWorker?.getRegistrations?.()
        .then((registrations) => Promise.all(
          registrations.map((registration) => registration.update().catch((updateError) => {
            console.warn('Failed to check for a service worker update:', updateError);
          }))
        ))
        .catch((updateError) => {
          console.warn('Failed to check service worker registrations:', updateError);
        }) || Promise.resolve();

      Promise.all([clearStaticCaches, updateServiceWorkers])
        .catch((refreshError) => {
          console.warn('Failed to clear stale application assets:', refreshError);
        })
        .finally(() => {
          const freshUrl = new URL(window.location.href);
          freshUrl.searchParams.set('__chunk_reload', String(Date.now()));
          window.location.replace(freshUrl.toString());
        });
      return;
    }
    if (isChunkError) {
      this.setState({ chunkReloadFailed: true });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          minHeight: '60vh', padding: 20, textAlign: 'center'
        }}>
          <p style={{ fontSize: 16, marginBottom: 16 }}>
            {this.state.chunkReloadFailed
              ? 'The app files could not be refreshed. Reload to try again.'
              : 'Failed to load this page.'}
          </p>
          <button onClick={() => {
            sessionStorage.removeItem('chunkReloadedAt');
            this.setState({ hasError: false, chunkReloadFailed: false });
            window.location.reload();
          }}
            style={{ padding: '10px 24px', borderRadius: 8, border: 'none', background: '#2563eb', color: 'white', fontWeight: 600, cursor: 'pointer' }}>
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const PrivateRoute = React.memo(({ children }) => {
  const { user, loading, serverWaking } = useAuth();
  if (loading) return <LoadingSpinner waking={serverWaking} />;
  return user ? children : <Navigate to="/login" />;
});

const RoleRoute = React.memo(({ children, allowedRole }) => {
  const { user, loading, serverWaking } = useAuth();
  if (loading) return <LoadingSpinner waking={serverWaking} />;
  if (!user) return <Navigate to="/login" />;
  if (user.role !== allowedRole) {
    if (user.role === 'driver') return <Navigate to="/driver" />;
    if (user.role === 'admin') return <Navigate to="/admin" />;
    return <Navigate to="/passenger" />;
  }
  return children;
});

export const PublicRoute = React.memo(({ children, allowDriverOnboarding = false }) => {
  const { user, driverProfile, loading } = useAuth();
  if (loading) return <LoadingSpinner />;
  if (user) {
    if (
      allowDriverOnboarding
      && user.role === 'driver'
      && driverProfile?.verificationStatus !== 'approved'
    ) {
      return children;
    }
    if (user.role === 'driver') return <Navigate to="/driver" />;
    if (user.role === 'admin') return <Navigate to="/admin" />;
    return <Navigate to="/passenger" />;
  }
  return children;
});

const ShellScrollReset = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    const scroller = document.querySelector('.app-shell .app-body');
    if (scroller) scroller.scrollTop = 0;
  }, [pathname]);
  return null;
};

const AppLayout = React.memo(({ children, bottomNav, adminNav }) => {
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  return (
    <div className={`app-layout ${bottomNav ? 'app-shell' : ''} ${adminNav ? 'admin-shell-layout' : ''} ${sidebarOpen ? 'sidebar-open' : ''}`}>
      {adminNav && (
        <div className="admin-aurora-bg" aria-hidden="true">
          <span className="admin-aurora-orb admin-aurora-orb-1" />
          <span className="admin-aurora-orb admin-aurora-orb-2" />
          <span className="admin-aurora-orb admin-aurora-orb-3" />
        </div>
      )}
      {adminNav && (
        <Suspense fallback={null}>
          <Sidebar mobileOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
          <AdminMobileHeader onMenuClick={() => setSidebarOpen(true)} />
        </Suspense>
      )}
      <ShellScrollReset />
      <div className={adminNav ? 'app-body admin-shell-body' : 'app-body app-body-flush'}>
        <main className={(bottomNav || adminNav) ? `app-main has-bottom-nav${adminNav ? ' admin-shell-main' : ''}` : 'app-main'} style={(bottomNav || adminNav) ? { marginLeft: 0 } : {}}>
          <Suspense fallback={null}>
            <GlobalPreferences />
          </Suspense>
          <Suspense fallback={<LoadingSpinner />}>
            {children}
          </Suspense>
        </main>
      </div>
      {bottomNav && (
        <Suspense fallback={<LoadingSpinner />}>
          <PassengerBottomNav />
        </Suspense>
      )}
      {adminNav && (
        <Suspense fallback={null}>
          <AdminBottomNav onMenuClick={() => setSidebarOpen(true)} />
        </Suspense>
      )}
    </div>
  );
});

const PassengerRoutes = React.memo(() => (
  <Suspense fallback={<LoadingSpinner />}>
    <Routes>
      <Route index element={<PassengerHome />} />
      <Route path="intercity" element={<PassengerHome initialRideType="intercity" />} />
      <Route path="trip/:tripId" element={<PassengerTripDetail />} />
      <Route path="wallet" element={<PassengerWallet />} />
      <Route path="history" element={<PassengerHistory />} />
      <Route path="favorites" element={<PassengerFavorites />} />
      <Route path="profile" element={<PassengerProfile />} />
      <Route path="*" element={<Navigate to="/passenger" />} />
    </Routes>
  </Suspense>
));

const DriverRoutes = React.memo(() => (
  <div className="app-layout app-shell">
    <div className="app-body app-body-flush">
      <ShellScrollReset />
      <main className="app-main" style={{ marginLeft: 0 }}>
        <Suspense fallback={null}>
          <GlobalPreferences />
        </Suspense>
        <Suspense fallback={<LoadingSpinner />}>
          <Routes>
            <Route index element={<DriverDashboard />} />
            <Route path="trips" element={<DriverTrips />} />
            <Route path="earnings" element={<DriverEarnings />} />
            <Route path="vehicle" element={<DriverVehicle />} />
            <Route path="profile" element={<DriverProfile />} />
            <Route path="*" element={<Navigate to="/driver" />} />
          </Routes>
        </Suspense>
      </main>
    </div>
    <Suspense fallback={null}>
      <DriverBottomNav />
    </Suspense>
  </div>
));

const AdminRoutes = React.memo(() => (
  <Suspense fallback={<LoadingSpinner />}>
    <Routes>
      <Route index element={<AdminDashboard />} />
      <Route path="users" element={<AdminUsers />} />
      <Route path="drivers" element={<Navigate to="/admin/driver-management" replace />} />
      <Route path="trips" element={<AdminTrips />} />
      <Route path="intercity" element={<AdminIntercity />} />
      <Route path="sos" element={<AdminSOS />} />
      <Route path="reports" element={<AdminReports />} />
      <Route path="tariffs" element={<AdminTariffs />} />
      <Route path="monitoring" element={<RealTimeMonitoring />} />
      <Route path="driver-management" element={<DriverManagement />} />
      <Route path="passenger-management" element={<PassengerManagement />} />
      <Route path="trip-management" element={<TripManagement />} />
      <Route path="safety" element={<SafetySecurity />} />
      <Route path="dispatch-contacts" element={<DispatchContacts />} />
      <Route path="analytics" element={<AnalyticsReporting />} />
      <Route path="content" element={<ContentNotifications />} />
      <Route path="configuration" element={<SystemConfiguration />} />
      <Route path="places" element={<AdminPlaces />} />
      <Route path="*" element={<Navigate to="/admin" />} />
    </Routes>
  </Suspense>
));

const BanOverlay = React.memo(() => {
  const { accountBanned, logout } = useAuth();
  if (!accountBanned) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 99999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: 'white', borderRadius: 20, padding: 32, maxWidth: 400, width: '100%', textAlign: 'center' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 700, color: '#dc2626' }}>Account Banned</h2>
        <p style={{ margin: '0 0 16px', fontSize: 14, color: '#6b7280', lineHeight: 1.5 }}>{accountBanned.reason}</p>
        <p style={{ margin: '0 0 20px', fontSize: 12, color: '#9ca3af' }}>If you believe this is an error, please contact support.</p>
        <button onClick={logout} style={{ width: '100%', padding: '12px 0', background: '#dc2626', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>Sign Out</button>
      </div>
    </div>
  );
});

function App() {
  useEffect(() => {
    offlineService.init();
  }, []);

  const passengerRoute = useMemo(() => (
    <RoleRoute allowedRole="passenger">
      <AppLayout bottomNav>
        <PassengerRoutes />
      </AppLayout>
    </RoleRoute>
  ), []);

  const driverRoute = useMemo(() => (
    <RoleRoute allowedRole="driver">
      <DriverRoutes />
    </RoleRoute>
  ), []);

  const adminRoute = useMemo(() => (
    <RoleRoute allowedRole="admin">
      <AppLayout adminNav>
        <AdminRoutes />
      </AppLayout>
    </RoleRoute>
  ), []);

  const publicLanding = useMemo(() => <PublicLanding />, []);
  const loginPage = useMemo(() => <LoginPage />, []);
  const registerPage = useMemo(() => <RegisterPage />, []);
  const forgotPasswordPage = useMemo(() => <ForgotPasswordPage />, []);
  const notFoundPage = useMemo(() => <NotFound />, []);

  return (
    <ErrorBoundary>
      <AuthProvider>
        <LanguageProvider>
          <ThemeProvider>
            <ToastProvider>
              <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <NetworkStatus />
                <BanOverlay />
                <PWAInstallPrompt />
                <SOSStatusPopup />
                <a href="#main-content" className="skip-link" style={{
                  position: 'absolute', left: '-9999px', top: 'auto', width: '1px', height: '1px',
                  overflow: 'hidden', zIndex: 9999
                }}>
                  Skip to main content
                </a>
                <Routes>
                  <Route path="/" element={<PublicRoute><LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}>{publicLanding}</Suspense></LazyErrorBoundary></PublicRoute>} />
                  <Route path="/login" element={<PublicRoute><LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}>{loginPage}</Suspense></LazyErrorBoundary></PublicRoute>} />
                  <Route path="/register" element={<PublicRoute allowDriverOnboarding><LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}>{registerPage}</Suspense></LazyErrorBoundary></PublicRoute>} />
                  <Route path="/forgot-password" element={<PublicRoute><LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}>{forgotPasswordPage}</Suspense></LazyErrorBoundary></PublicRoute>} />
                  <Route path="/faq" element={<LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}><PublicFAQ /></Suspense></LazyErrorBoundary>} />
                  <Route path="/download" element={<LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}><DownloadPage /></Suspense></LazyErrorBoundary>} />
                  <Route path="/shared-trip" element={<LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}><SharedTripPage /></Suspense></LazyErrorBoundary>} />
                  <Route path="/ticket/intercity/:token" element={<LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}><SharedIntercityTicketPage /></Suspense></LazyErrorBoundary>} />
                  <Route path="/passenger/*" element={passengerRoute} />
                  <Route path="/driver/*" element={driverRoute} />
                  <Route path="/admin/*" element={adminRoute} />
                  <Route path="*" element={<LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}>{notFoundPage}</Suspense></LazyErrorBoundary>} />
                </Routes>
              </BrowserRouter>
            </ToastProvider>
          </ThemeProvider>
        </LanguageProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
