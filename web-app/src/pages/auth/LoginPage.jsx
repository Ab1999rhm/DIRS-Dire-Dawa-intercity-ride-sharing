import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FaPhone, FaLock, FaEye, FaEyeSlash, FaSun, FaMoon, FaHome, FaCar, FaShieldAlt, FaMapMarkerAlt } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import safeErrorMessage from '../../utils/safeErrorMessage';
import { useAuth } from '../../context/AuthContext';
import { DireDawaLogo } from '../../components/common/Backgrounds';
import './Auth.css';
import './AuthGlassRedesign.css';

const LoginPage = () => {
  const { t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { login } = useAuth();
  const navigate = useNavigate();

  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!phoneNumber.trim()) {
      setError(t('auth.phoneRequired') || 'Phone number is required');
      return;
    }
    if (!/^(\+251|0)?[97]\d{8}$/.test(phoneNumber.trim())) {
      setError(t('auth.validPhoneRequired'));
      return;
    }
    if (!password.trim()) {
      setError(t('auth.passwordRequired') || 'Password is required');
      return;
    }

    setLoading(true);
    try {
      const userData = await login(phoneNumber, password);
      const userRole = userData?.role;
      if (userRole === 'driver') navigate('/driver');
      else if (userRole === 'admin') navigate('/admin');
      else navigate('/passenger');
    } catch (err) {
      console.error('Login error:', err);
      const msg = safeErrorMessage(err, t('auth.loginFailed') || 'Login failed. Please try again.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page auth-glass-page">
      <div className="auth-glass-orb auth-glass-orb-1" aria-hidden="true" />
      <div className="auth-glass-orb auth-glass-orb-2" aria-hidden="true" />

      <div className="auth-floating-controls">
        <Link to="/" className="auth-theme-pill">
          <FaHome /> Home
        </Link>
        <button type="button" className="auth-theme-pill" onClick={toggleTheme} aria-label="Toggle theme">
          {theme === 'dark' ? <><FaSun /> Light</> : <><FaMoon /> Dark</>}
        </button>
      </div>

      <div className="auth-split-shell">
        <div className="auth-visual-panel">
          <img src="/images/city-transport.jpg" alt="Dire Dawa Ride Sharing" className="auth-visual-img" />
          <div className="auth-visual-scrim" />
          <div className="auth-visual-top">
            <span className="auth-visual-brand"><FaCar /> DIRS · Dire Dawa</span>
            <h1 className="auth-visual-title">Move Across Dire Dawa &amp; Beyond</h1>
            <p className="auth-visual-sub">Live GPS tracking, verified drivers, and seamless city &amp; intercity rides.</p>
          </div>
          <div className="auth-visual-middle">
            <svg className="auth-visual-route-svg" viewBox="0 0 420 110" aria-hidden="true">
              <defs>
                <linearGradient id="loginRouteGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#34d399" />
                  <stop offset="50%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#2563eb" />
                </linearGradient>
              </defs>
              <path className="auth-visual-route-path" d="M 28 78 C 120 20, 260 95, 388 38" fill="none" stroke="url(#loginRouteGrad)" strokeWidth="3.5" strokeLinecap="round" />
              <circle cx="28" cy="78" r="7" fill="#34d399" stroke="#fff" strokeWidth="2" />
              <circle cx="206" cy="58" r="6" fill="#38bdf8" stroke="#fff" strokeWidth="2" />
              <circle cx="388" cy="38" r="7" fill="#2563eb" stroke="#fff" strokeWidth="2" />
              <text x="28" y="100" fontSize="11" fontWeight="700" fill="#a7f3d0">Dire Dawa</text>
              <text x="192" y="42" fontSize="11" fontWeight="700" fill="#bae6fd">Harar</text>
              <text x="326" y="24" fontSize="11" fontWeight="700" fill="#93c5fd">Addis Ababa</text>
            </svg>
          </div>
          <div className="auth-visual-bottom">
            <div className="auth-visual-pills">
              <span className="auth-visual-pill"><FaCar /> 200+ Drivers</span>
              <span className="auth-visual-pill"><FaMapMarkerAlt /> Live GPS</span>
              <span className="auth-visual-pill"><FaShieldAlt /> SOS Protected</span>
            </div>
          </div>
        </div>

        <div className="auth-right">
          <div className="auth-card">
          <div className="auth-header">
            <div className="auth-logo-wrapper">
              <DireDawaLogo />
            </div>
            <h2>{t('auth.loginTitle') || 'Welcome back'}</h2>
            <p>{t('auth.loginSubtitle') || 'Sign in to your account'}</p>
          </div>

          {error && <div className="error-message">{error}</div>}

          <form className="auth-form" onSubmit={handleSubmit}>
            <div className="input-group">
              <label>{t('auth.phoneNumber') || 'Phone Number'}</label>
              <div className="input-wrapper">
                <FaPhone className="input-icon" />
                <input
                  type="tel"
                  placeholder="+251 9XX XXX XXX"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                />
              </div>
            </div>

            <div className="input-group">
              <label>{t('auth.password') || 'Password'}</label>
              <div className="input-wrapper">
                <FaLock className="input-icon" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <FaEyeSlash /> : <FaEye />}
                </button>
              </div>
            </div>

            <div className="auth-options">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                {t('auth.rememberMe') || 'Remember me'}
              </label>
              <a href="/forgot-password" className="forgot-link">
                {t('auth.forgotPassword') || 'Forgot Password?'}
              </a>
            </div>

            <button type="submit" className="auth-submit" disabled={loading}>
              {loading ? (
                <span className="loading-dots">
                  <span></span><span></span><span></span>
                </span>
              ) : (
                t('auth.login') || 'Login'
              )}
            </button>
          </form>

          <div className="auth-footer">
            <p>
              {t('auth.noAccount') || "Don't have an account?"}{' '}
              <Link to="/register">{t('auth.register') || 'Register'}</Link>
            </p>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
