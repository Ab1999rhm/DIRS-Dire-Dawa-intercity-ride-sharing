import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FaPhone, FaLock, FaEye, FaEyeSlash, FaUser, FaCheckCircle, FaEnvelope, FaExternalLinkAlt, FaGift, FaIdCard, FaFileUpload, FaShieldAlt, FaCalendarAlt, FaCar, FaSun, FaMoon, FaHome } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import safeErrorMessage from '../../utils/safeErrorMessage';
import { useAuth } from '../../context/AuthContext';
import { authAPI, documentsAPI, vehiclesAPI } from '../../services/api';
import { uploadToCloudinary } from '../../services/cloudinary';
import { DireDawaLogo } from '../../components/common/Backgrounds';
import { useToast } from '../../components/common/Toast';
import { isValidEthiopianPhoneNumber, sanitizeEthiopianPhoneInput } from '../../utils/ethiopianPhone';
import './Auth.css';
import './AuthGlassRedesign.css';

const toDateInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

const RegisterPage = () => {
  const { t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { completeRegistration, user, driverProfile } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phoneNumber: '',
    email: '',
    password: '',
    confirmPassword: '',
    role: 'passenger',
    referralCode: '',
    nationalId: '',
  });
  const [driverDocs, setDriverDocs] = useState({
    licensePhoto: '',
    nationalIdPhoto: '',
    librePhoto: '',
    commercialInsurancePhoto: '',
    policeClearancePhoto: '',
    vehiclePhoto: '',
    registrationPhoto: '',
    vehicleInsurancePhoto: '',
    licenseNumber: '',
    licenseExpiry: '',
  });
  const [driverVehicle, setDriverVehicle] = useState({
    vehicleType: '',
    make: '',
    model: '',
    year: '',
    color: '',
    plateNumber: '',
    capacity: '',
    serviceType: 'both',
    registrationExpiry: '',
    insuranceExpiry: '',
  });
  const [vehicleCategories, setVehicleCategories] = useState([]);
  const [uploadingDoc, setUploadingDoc] = useState(null);
  const [docsSubmitting, setDocsSubmitting] = useState(false);
  const driverDocRefs = {
    licensePhoto: useRef(null),
    nationalIdPhoto: useRef(null),
    librePhoto: useRef(null),
    commercialInsurancePhoto: useRef(null),
    policeClearancePhoto: useRef(null),
    vehiclePhoto: useRef(null),
    registrationPhoto: useRef(null),
    vehicleInsurancePhoto: useRef(null),
  };
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendTimer, setResendTimer] = useState(60);
  const emailTimerRef = useRef(null);

  useEffect(() => {
    const code = otpDigits.join('');
    if (code.length === 6 && !otpLoading) {
      handleVerifyOTP();
    }
  }, [otpDigits]);

  useEffect(() => {
    if (user?.role !== 'driver') return;

    setStep(3);
    let active = true;
    documentsAPI.get().then(({ data }) => {
      if (!active) return;
      const driver = data.driver || {};
      const vehicle = data.vehicle || {};
      const hasSavedLicense = driver.licenseNumber && !driver.licenseNumber.startsWith('PENDING-');
      const hasSavedVehicle = vehicle.make
        && vehicle.make !== 'Pending'
        && vehicle.plateNumber
        && !vehicle.plateNumber.startsWith('PENDING-');
      setFormData(prev => ({
        ...prev,
        role: 'driver',
        nationalId: driver.nationalId || driverProfile?.nationalId || user.nationalId || prev.nationalId,
      }));
      setDriverDocs(prev => ({
        ...prev,
        licensePhoto: driver.licensePhoto && driver.licensePhoto !== 'pending' ? driver.licensePhoto : prev.licensePhoto,
        nationalIdPhoto: driver.nationalIdPhoto && driver.nationalIdPhoto !== 'pending' ? driver.nationalIdPhoto : prev.nationalIdPhoto,
        librePhoto: driver.librePhoto || prev.librePhoto,
        commercialInsurancePhoto: driver.insurancePhoto || prev.commercialInsurancePhoto,
        policeClearancePhoto: driver.policeClearancePhoto || prev.policeClearancePhoto,
        vehiclePhoto: vehicle.vehiclePhoto || prev.vehiclePhoto,
        registrationPhoto: vehicle.registrationPhoto || prev.registrationPhoto,
        vehicleInsurancePhoto: vehicle.insurancePhoto || prev.vehicleInsurancePhoto,
        licenseNumber: hasSavedLicense ? driver.licenseNumber : prev.licenseNumber,
        licenseExpiry: hasSavedLicense ? toDateInput(driver.licenseExpiry) || prev.licenseExpiry : prev.licenseExpiry,
      }));
      if (data.vehicle) {
        setDriverVehicle(prev => ({
          ...prev,
          vehicleType: hasSavedVehicle ? vehicle.vehicleType || prev.vehicleType : prev.vehicleType,
          make: hasSavedVehicle ? vehicle.make : prev.make,
          model: hasSavedVehicle ? vehicle.model : prev.model,
          year: hasSavedVehicle ? vehicle.year || prev.year : prev.year,
          color: hasSavedVehicle ? vehicle.color || prev.color : prev.color,
          plateNumber: hasSavedVehicle ? vehicle.plateNumber : prev.plateNumber,
          capacity: hasSavedVehicle ? vehicle.capacity || prev.capacity : prev.capacity,
          serviceType: hasSavedVehicle ? vehicle.serviceType || prev.serviceType : prev.serviceType,
          registrationExpiry: hasSavedVehicle ? toDateInput(vehicle.registrationExpiry) || prev.registrationExpiry : prev.registrationExpiry,
          insuranceExpiry: hasSavedVehicle ? toDateInput(vehicle.insuranceExpiry) || prev.insuranceExpiry : prev.insuranceExpiry,
        }));
      }
    }).catch(() => {
      if (active) toast.error('Could not load saved driver documents. Please re-upload the required files.');
    });

    return () => {
      active = false;
    };
  }, [user?.role, user?.nationalId, driverProfile]);

  useEffect(() => {
    if (formData.role !== 'driver') return undefined;
    let active = true;
    vehiclesAPI.getCategories()
      .then(({ data }) => {
        if (active) setVehicleCategories(data?.categories || []);
      })
      .catch((err) => {
        if (active) {
          setVehicleCategories([]);
          toast.error(err.response?.data?.error || 'Could not load vehicle categories');
        }
      });
    return () => { active = false; };
  }, [formData.role]);

  useEffect(() => {
    return () => {
      if (emailTimerRef.current) clearInterval(emailTimerRef.current);
    };
  }, []);

  const startCountdown = (setTimer, timerRef) => {
    if (timerRef.current) clearInterval(timerRef.current);
    setTimer(60);
    timerRef.current = setInterval(() => {
      setTimer(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current);
          timerRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const getPasswordStrength = (pwd) => {
    if (!pwd) return { level: 0, label: '', color: '' };
    let score = 0;
    if (pwd.length >= 8) score += 1;
    if (pwd.length >= 12) score += 1;
    if (/[A-Z]/.test(pwd)) score += 1;
    if (/[a-z]/.test(pwd)) score += 1;
    if (/[0-9]/.test(pwd)) score += 1;
    if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
    if (score <= 2) return { level: 1, label: t('auth.passwordWeak'), color: '#ef4444' };
    if (score <= 4) return { level: 2, label: t('auth.passwordMedium'), color: '#f59e0b' };
    return { level: 3, label: t('auth.passwordStrong'), color: '#10b981' };
  };

  const handleChange = (e) => {
    if (e.target.name === 'phoneNumber') {
      setFormData(previous => ({ ...previous, phoneNumber: sanitizeEthiopianPhoneInput(e.target.value) }));
      setError('');
      return;
    }
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setError('');
  };

  const validate = () => {
    if (!formData.firstName.trim()) return t('auth.firstName') + ' is required';
    if (!formData.lastName.trim()) return t('auth.lastName') + ' is required';
    if (!/^\d{16}$/.test(formData.nationalId.trim())) return 'FAN (National ID) number must be exactly 16 digits';
    if (!formData.phoneNumber.trim()) return t('auth.phoneRequired');
    if (!isValidEthiopianPhoneNumber(formData.phoneNumber)) return t('auth.validPhoneRequired');
    if (!formData.email.trim()) return t('auth.emailRequired');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) return t('auth.validEmailRequired');
    if (!formData.password) return t('auth.passwordRequired');
    if (formData.password.length < 8) return t('auth.passwordMinChars');
    if (formData.password !== formData.confirmPassword) return t('auth.passwordMismatch');
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    try {
      await authAPI.checkDuplicate(formData.email, formData.phoneNumber);
      const sent = await sendEmailOTP();
      if (sent) {
        setStep(2);
      } else {
        setError('We could not send the OTP email right now. No account was created — please try again in a moment.');
      }
    } catch (err) {
      const msg = err?.response?.data?.error ||
        safeErrorMessage(err, t('auth.registrationFailed') || 'Registration failed. Please try again.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const sendEmailOTP = async (overrideEmail) => {
    setOtpSending(true);
    try {
      const res = await authAPI.sendEmailOTP(overrideEmail || formData.email);
      setPreviewUrl(res.data.previewUrl || '');
      setOtpCode(res.data.otpCode || '');
      toast.success('OTP sent to your email!');
      startCountdown(setResendTimer, emailTimerRef);
      setOtpDigits(['', '', '', '', '', '']);
      return true;
    } catch (err) {
      setOtpCode('');
      setResendTimer(0);
      toast.error(`Could not send the OTP to ${overrideEmail || formData.email}. Please try again shortly.`);
      return false;
    } finally {
      setOtpSending(false);
    }
  };

  const handleOtpChange = (index, value) => {
    if (value.length > 1) value = value.slice(-1);
    if (value && !/^\d$/.test(value)) return;
    const newOtp = [...otpDigits];
    newOtp[index] = value;
    setOtpDigits(newOtp);
    if (value && index < 5) {
      document.getElementById(`otp-${index + 1}`)?.focus();
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      document.getElementById(`otp-${index - 1}`)?.focus();
    }
  };

  const handleVerifyOTP = async () => {
    const code = otpDigits.join('');
    if (code.length !== 6) {
      toast.error('Enter the 6-digit code');
      return;
    }

    setOtpLoading(true);
    try {
      const res = await authAPI.register({
        firstName: formData.firstName,
        lastName: formData.lastName,
        phoneNumber: formData.phoneNumber,
        email: formData.email,
        password: formData.password,
        role: formData.role,
        referralCode: formData.referralCode || undefined,
        nationalId: formData.nationalId,
        otp: code,
      });
      const { accessToken, refreshToken, user: verifiedUser, driverProfile } = res.data;
      completeRegistration(accessToken, refreshToken, verifiedUser, driverProfile);
      toast.success('Email verified! Registration complete.');
      if (formData.role === 'driver') setStep(3);
      else navigate('/passenger');
    } catch (err) {
      toast.error(err?.response?.data?.error || safeErrorMessage(err, 'Invalid OTP'));
    }
    setOtpLoading(false);
  };

  const handleDriverDocUpload = async (docKey) => {
    const input = driverDocRefs[docKey]?.current;
    const file = input?.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be under 5MB');
      return;
    }
    try {
      setUploadingDoc(docKey);
      const url = await uploadToCloudinary(file, 'dirs-documents');
      setDriverDocs(prev => ({ ...prev, [docKey]: url }));
      toast.success('Document uploaded');
    } catch (err) {
      toast.error(err.message || 'Upload failed');
    } finally {
      if (input) input.value = '';
      setUploadingDoc(null);
    }
  };

  const handleDriverVehicleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'vehicleType') {
      const category = vehicleCategories.find((item) => item.name === value);
      setDriverVehicle((previous) => ({
        ...previous,
        vehicleType: value,
        serviceType: category?.serviceType === 'both' ? previous.serviceType : category?.serviceType || previous.serviceType,
        capacity: Math.min(Number(previous.capacity) || Number(category?.capacity?.passengers) || 4, Number(category?.capacity?.passengers) || 30)
      }));
      return;
    }
    if (name === 'serviceType') {
      const categories = vehicleCategories.filter((category) => (
        category.isActive !== false
        && (category.serviceType === 'both' || category.serviceType === value)
      ));
      const category = categories.find((item) => item.name === driverVehicle.vehicleType) || categories[0];
      setDriverVehicle((previous) => ({
        ...previous,
        serviceType: value,
        vehicleType: category?.name || '',
        capacity: Math.min(Number(previous.capacity) || 1, Number(category?.capacity?.passengers) || 30)
      }));
      return;
    }
    setDriverVehicle(prev => ({ ...prev, [name]: value }));
  };

  const renderDocumentUpload = (docKey, label) => (
    <div className="input-group" key={docKey}>
      <label>{label} *</label>
      <input
        type="file"
        accept="image/*"
        ref={driverDocRefs[docKey]}
        style={{ display: 'none' }}
        onChange={() => handleDriverDocUpload(docKey)}
      />
      {driverDocs[docKey] ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
          <img
            src={driverDocs[docKey]}
            alt={label}
            style={{ width: 90, height: 60, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border-light)' }}
          />
          <span style={{ fontSize: 12, color: 'var(--success, #16a34a)' }}><FaCheckCircle /> Uploaded</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={uploadingDoc === docKey}
            onClick={() => driverDocRefs[docKey].current?.click()}
          >
            Replace
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="doc-upload-btn"
          style={{ width: '100%' }}
          disabled={uploadingDoc === docKey}
          onClick={() => driverDocRefs[docKey].current?.click()}
        >
          <FaFileUpload size={20} />
          <span>{uploadingDoc === docKey ? 'Uploading...' : `Upload ${label}`}</span>
        </button>
      )}
    </div>
  );

  const handleSubmitDriverDocs = async (e) => {
    e.preventDefault();
    const requiredUploads = [
      'licensePhoto',
      'nationalIdPhoto',
      'librePhoto',
      'commercialInsurancePhoto',
      'policeClearancePhoto',
      'vehiclePhoto',
      'registrationPhoto',
      'vehicleInsurancePhoto',
    ];
    if (
      requiredUploads.some(key => !driverDocs[key])
      || !driverDocs.licenseNumber.trim()
      || !driverDocs.licenseExpiry
      || !/^\d{16}$/.test(formData.nationalId)
      || !driverVehicle.make.trim()
      || !driverVehicle.model.trim()
      || !driverVehicle.year
      || !driverVehicle.color.trim()
      || !driverVehicle.plateNumber.trim()
      || !driverVehicle.capacity
    ) {
      toast.error('Complete all required driver documents and vehicle details before submitting.');
      return;
    }
    setDocsSubmitting(true);
    try {
      await documentsAPI.submitDriverOnboarding({
        licensePhotoUrl: driverDocs.licensePhoto,
        nationalIdPhotoUrl: driverDocs.nationalIdPhoto,
        licenseNumber: driverDocs.licenseNumber,
        licenseExpiry: driverDocs.licenseExpiry,
        nationalId: formData.nationalId,
        librePhotoUrl: driverDocs.librePhoto,
        commercialInsurancePhotoUrl: driverDocs.commercialInsurancePhoto,
        policeClearancePhotoUrl: driverDocs.policeClearancePhoto,
        vehiclePhotoUrl: driverDocs.vehiclePhoto,
        registrationPhotoUrl: driverDocs.registrationPhoto,
        vehicleInsurancePhotoUrl: driverDocs.vehicleInsurancePhoto,
        ...driverVehicle,
        year: Number(driverVehicle.year),
        capacity: Number(driverVehicle.capacity),
        registrationExpiry: driverVehicle.registrationExpiry || undefined,
        insuranceExpiry: driverVehicle.insuranceExpiry || undefined,
      });
      toast.success('All driver and vehicle documents submitted. Your account is pending admin verification.');
      navigate('/driver');
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || 'Failed to submit documents');
    } finally {
      setDocsSubmitting(false);
    }
  };

  const userRole = formData.role;
  const strength = getPasswordStrength(formData.password);

  return (
    <div className="auth-page auth-glass-page is-register">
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
          <img src="/images/ride-sharing.jpg" alt="DIRS Onboarding" className="auth-visual-img" />
          <div className="auth-visual-scrim" />
          <div className="auth-visual-top">
            <span className="auth-visual-brand"><FaCar /> DIRS Onboarding</span>
            <h1 className="auth-visual-title">
              {formData.role === 'driver' ? 'Drive & Earn Across Dire Dawa' : 'Your Ride, Seat & Ticket in Seconds'}
            </h1>
            <p className="auth-visual-sub">
              {formData.role === 'driver'
                ? 'Submit your account, license, Fayda ID, and vehicle documents for quick verification.'
                : 'Book city Bajaj or intercity buses with seat selection, digital QR tickets, and SOS safety.'}
            </p>
          </div>
          <div className="auth-visual-bottom">
            <div className="auth-visual-pills">
              <span className="auth-visual-pill"><FaCheckCircle /> Step 1: Account</span>
              <span className="auth-visual-pill">
                <FaShieldAlt /> {formData.role === 'driver' ? 'Step 2: Driver Docs' : 'Step 2: OTP Verify'}
              </span>
            </div>
          </div>
        </div>

        <div className="auth-right">
          <div className="auth-card">
          <div className="auth-header">
            <div className="auth-logo-wrapper">
              <DireDawaLogo />
            </div>
            <h2>{step === 1 ? (t('auth.registerTitle')) : step === 3 ? 'Driver Documents' : t('auth.verifyEmail')}</h2>
            <p>{step === 1 ? (t('auth.registerSubtitle')) : step === 3 ? 'Complete your driver documents and vehicle details for admin verification.' : `Enter the code sent to ${formData.email}`}</p>
          </div>

          <div className="step-indicator">
            <div className={`step ${step === 1 || step === 2 ? 'active' : 'completed'}`}>
              <div className="step-number">{step === 1 || step === 2 ? '1' : <FaCheckCircle />}</div>
              <span>{t('auth.stepAccount') || 'Account'}</span>
            </div>
            {formData.role === 'driver' ? (
              <div className={`step ${step === 3 ? 'active' : ''}`}>
                <div className="step-number">2</div>
                <span>{t('auth.stepDocuments') || 'Documents'}</span>
              </div>
            ) : (
              <div className={`step ${step === 2 ? 'active' : ''}`}>
                <div className="step-number">2</div>
                <span>{t('auth.stepOtp') || 'Verify'}</span>
              </div>
            )}
          </div>

          {error && <div className="error-message">{error}</div>}

          {step === 1 ? (
            <form className="auth-form" onSubmit={handleSubmit}>
              <div className="role-tabs">
                <button
                  type="button"
                  className={`role-tab ${formData.role === 'passenger' ? 'active' : ''}`}
                  onClick={() => setFormData({ ...formData, role: 'passenger' })}
                >
                  {t('auth.passenger') || 'Passenger'}
                </button>
                <button
                  type="button"
                  className={`role-tab ${formData.role === 'driver' ? 'active' : ''}`}
                  onClick={() => setFormData({ ...formData, role: 'driver' })}
                >
                  {t('auth.driver') || 'Driver'}
                </button>
              </div>

              <div className="input-row">
                <div className="input-group">
                  <label>{t('auth.firstName') || 'First Name'}</label>
                  <div className="input-wrapper">
                    <FaUser className="input-icon" />
                    <input
                      type="text"
                      name="firstName"
                      placeholder={t('auth.firstName') || 'First Name'}
                      value={formData.firstName}
                      onChange={handleChange}
                    />
                  </div>
                </div>
                <div className="input-group">
                  <label>{t('auth.lastName') || 'Last Name'}</label>
                  <div className="input-wrapper">
                    <FaUser className="input-icon" />
                    <input
                      type="text"
                      name="lastName"
                      placeholder={t('auth.lastName') || 'Last Name'}
                      value={formData.lastName}
                      onChange={handleChange}
                    />
                  </div>
                </div>
              </div>

              <div className="input-group">
                <label>{t('auth.phoneNumber') || 'Phone Number'}</label>
                <div className="input-wrapper">
                  <FaPhone className="input-icon" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    name="phoneNumber"
                    placeholder="0911223344"
                    value={formData.phoneNumber}
                    onChange={handleChange}
                  />
                </div>
              </div>

              <div className="input-group">
                <label>{t('auth.fanNumber') || 'FAN (National ID) Number'}</label>
                <div className="input-wrapper">
                  <FaIdCard className="input-icon" />
                  <input
                    type="text"
                    name="nationalId"
                    inputMode="numeric"
                    maxLength={16}
                    pattern="[0-9]{16}"
                    placeholder="Enter your 16-digit FAN / National ID"
                    value={formData.nationalId}
                    onChange={(e) => {
                      setFormData({ ...formData, nationalId: e.target.value.replace(/\D/g, '').slice(0, 16) });
                      setError('');
                    }}
                  />
                </div>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
                  Enter your 16-digit FAN (National ID). It will be verified by our team.
                </span>
              </div>

              <div className="input-group">
                <label>{t('auth.emailAddress')}</label>
                <div className="input-wrapper">
                  <FaEnvelope className="input-icon" />
                  <input
                    type="email"
                    name="email"
                    placeholder="you@example.com"
                    value={formData.email}
                    onChange={handleChange}
                  />
                </div>
              </div>

              <div className="input-group">
                <label>{t('auth.password') || 'Password'}</label>
                <div className="input-wrapper">
                  <FaLock className="input-icon" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    placeholder="••••••••"
                    value={formData.password}
                    onChange={handleChange}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <FaEyeSlash /> : <FaEye />}
                  </button>
                </div>
                {formData.password && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {[1, 2, 3].map(i => (
                        <div
                          key={i}
                          style={{
                            height: 4,
                            flex: 1,
                            borderRadius: 2,
                            background: strength.level >= i ? strength.color : 'var(--border)',
                            transition: 'background 0.2s'
                          }}
                        />
                      ))}
                    </div>
                    <div style={{ fontSize: 12, marginTop: 4, color: strength.color, fontWeight: 600 }}>
                      {strength.label}
                    </div>
                  </div>
                )}
              </div>

              <div className="input-group">
                <label>{t('auth.confirmPassword') || 'Confirm Password'}</label>
                <div className="input-wrapper">
                  <FaLock className="input-icon" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    name="confirmPassword"
                    placeholder="••••••••"
                    value={formData.confirmPassword}
                    onChange={handleChange}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  >
                    {showConfirmPassword ? <FaEyeSlash /> : <FaEye />}
                  </button>
                </div>
              </div>

              <div className="input-group">
                <label>Referral Code (optional)</label>
                <div className="input-wrapper">
                  <FaGift className="input-icon" />
                  <input
                    type="text"
                    name="referralCode"
                    placeholder="DIRS-XXXX00002026"
                    value={formData.referralCode}
                    onChange={handleChange}
                  />
                </div>
                {formData.referralCode && (
                  <span style={{ fontSize: '11px', color: '#4caf50', marginTop: '4px', display: 'block' }}>
                    You and your friend will earn credits after your first trip!
                  </span>
                )}
              </div>

              <button type="submit" className="auth-submit" disabled={loading}>
                {loading ? (
                  <span className="loading-dots">
                    <span></span><span></span><span></span>
                  </span>
                ) : (
                  t('auth.register') || 'Register'
                )}
              </button>
            </form>
          ) : step === 2 ? (
            <div className="auth-form">
              {otpCode && (
                <div
                  style={{
                    padding: '12px 16px', background: '#fef3c7', borderRadius: 8,
                    color: '#92400e', fontWeight: 700, fontSize: 20,
                    marginBottom: 16, border: '1px solid #fbbf24',
                    textAlign: 'center', letterSpacing: 6
                  }}
                >
                  Your OTP: {otpCode}
                </div>
              )}
              {previewUrl && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '12px 16px', background: '#eff6ff', borderRadius: 8,
                    color: '#2563eb', fontWeight: 600, fontSize: 14,
                    marginBottom: 16, textDecoration: 'none',
                    border: '1px solid #bfdbfe'
                  }}
                >
                  <FaExternalLinkAlt /> Open email to view OTP
                </a>
              )}

              <div className="otp-inputs" style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 16 }}>
                {otpDigits.map((digit, i) => (
                  <input
                    key={i}
                    id={`otp-${i}`}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={digit}
                    onChange={e => handleOtpChange(i, e.target.value)}
                    onKeyDown={e => handleOtpKeyDown(i, e)}
                    className="otp-input"
                    style={{
                      width: 48, height: 52, textAlign: 'center',
                      border: '2px solid var(--border)', borderRadius: 8,
                      fontSize: 20, fontWeight: 700, outline: 'none',
                      transition: 'border-color 0.2s'
                    }}
                  />
                ))}
              </div>

              <button
                className="auth-submit"
                onClick={handleVerifyOTP}
                disabled={otpLoading}
                style={{ width: '100%' }}
              >
                {otpLoading ? t('auth.verifying') : t('auth.verifyEmail')}
              </button>

              <div style={{ textAlign: 'center', marginTop: 16 }}>
                {resendTimer > 0 ? (
                  <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{t('auth.resendIn', { seconds: resendTimer })}</span>
                ) : (
                  <button
                    onClick={() => sendEmailOTP()}
                    disabled={otpSending}
                    style={{
                      background: 'none', border: 'none', color: 'var(--primary)',
                      fontWeight: 600, fontSize: 14, cursor: 'pointer'
                    }}
                  >
                    {otpSending ? t('auth.sendingCode') : t('auth.resendCode')}
                  </button>
                )}
              </div>

              <button
                onClick={() => setStep(1)}
                style={{
                  display: 'block', width: '100%', marginTop: 12,
                  padding: 12, background: 'var(--bg)', border: '2px solid var(--border)',
                  borderRadius: 8, fontWeight: 600, fontSize: 14,
                  color: 'var(--text-secondary)', cursor: 'pointer'
                }}
              >
                ← {t('auth.back')}
              </button>
            </div>
          ) : step === 3 ? (
            <form className="auth-form" onSubmit={handleSubmitDriverDocs}>
              <div style={{
                padding: '12px 14px', background: 'var(--bg-info, #eff6ff)',
                border: '1px solid var(--border-info, #bfdbfe)', borderRadius: 8,
                marginBottom: 16, fontSize: 13, color: 'var(--primary, #2563eb)'
              }}>
                <FaShieldAlt style={{ marginRight: 6 }} />
                Upload every required driver and vehicle document. Your account cannot be approved until all items are submitted.
              </div>

              <h3 style={{ margin: '8px 0 0' }}>Driver Documents</h3>
              {renderDocumentUpload('licensePhoto', 'Driving License Photo')}
              <div className="input-group">
                <label>Driving License Number *</label>
                <div className="input-wrapper">
                  <FaIdCard className="input-icon" />
                  <input
                    type="text"
                    value={driverDocs.licenseNumber}
                    onChange={e => setDriverDocs(prev => ({ ...prev, licenseNumber: e.target.value }))}
                    placeholder="Enter your license number"
                    required
                  />
                </div>
              </div>
              <div className="input-group">
                <label>Driving License Expiry Date *</label>
                <div className="input-wrapper">
                  <FaCalendarAlt className="input-icon" />
                  <input
                    type="date"
                    value={driverDocs.licenseExpiry}
                    onChange={e => setDriverDocs(prev => ({ ...prev, licenseExpiry: e.target.value }))}
                    required
                  />
                </div>
              </div>
              <div className="input-group">
                <label>FAN (National ID) Number *</label>
                <div className="input-wrapper">
                  <FaIdCard className="input-icon" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={16}
                    value={formData.nationalId}
                    onChange={e => setFormData(prev => ({ ...prev, nationalId: e.target.value.replace(/\D/g, '').slice(0, 16) }))}
                    required
                  />
                </div>
              </div>
              {renderDocumentUpload('nationalIdPhoto', 'FAN (National ID) Photo')}
              {renderDocumentUpload('librePhoto', 'Vehicle Libre (Bolo)')}
              {renderDocumentUpload('commercialInsurancePhoto', 'Commercial Insurance')}
              {renderDocumentUpload('policeClearancePhoto', 'Police Clearance')}

              <h3 style={{ margin: '12px 0 0' }}>Vehicle Details</h3>
              <div className="input-group">
                <label>Vehicle Type *</label>
                <div className="input-wrapper">
                  <FaCar className="input-icon" />
                  <select name="vehicleType" value={driverVehicle.vehicleType} onChange={handleDriverVehicleChange} required>
                    <option value="" disabled>Select vehicle type</option>
                    {vehicleCategories.filter((category) => category.isActive !== false).map((category) => (
                      <option key={category.name} value={category.name}>
                        {category.displayName || category.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="input-row">
                <div className="input-group">
                  <label>Make *</label>
                  <div className="input-wrapper"><input name="make" value={driverVehicle.make} onChange={handleDriverVehicleChange} required /></div>
                </div>
                <div className="input-group">
                  <label>Model *</label>
                  <div className="input-wrapper"><input name="model" value={driverVehicle.model} onChange={handleDriverVehicleChange} required /></div>
                </div>
              </div>
              <div className="input-row">
                <div className="input-group">
                  <label>Year *</label>
                  <div className="input-wrapper"><input type="number" name="year" min="2000" max={new Date().getFullYear() + 1} value={driverVehicle.year} onChange={handleDriverVehicleChange} required /></div>
                </div>
                <div className="input-group">
                  <label>Color *</label>
                  <div className="input-wrapper"><input name="color" value={driverVehicle.color} onChange={handleDriverVehicleChange} required /></div>
                </div>
              </div>
              <div className="input-row">
                <div className="input-group">
                  <label>Plate Number *</label>
                  <div className="input-wrapper"><input name="plateNumber" value={driverVehicle.plateNumber} onChange={handleDriverVehicleChange} required /></div>
                </div>
                <div className="input-group">
                  <label>Passenger Capacity *</label>
                  <div className="input-wrapper"><input type="number" name="capacity" min="1" max={vehicleCategories.find((category) => category.name === driverVehicle.vehicleType)?.capacity?.passengers || 30} value={driverVehicle.capacity} onChange={handleDriverVehicleChange} required /></div>
                </div>
              </div>
              <div className="input-group">
                <label>Service Area *</label>
                <div className="input-wrapper">
                  <FaCar className="input-icon" />
                  <select name="serviceType" value={driverVehicle.serviceType} onChange={handleDriverVehicleChange} required>
                    <option value="both">Intercity and in-city</option>
                    <option value="intercity">Intercity</option>
                    <option value="intra_city">In-city</option>
                  </select>
                </div>
              </div>
              {renderDocumentUpload('vehiclePhoto', 'Vehicle Photo')}
              {renderDocumentUpload('registrationPhoto', 'Vehicle Registration')}
              {renderDocumentUpload('vehicleInsurancePhoto', 'Vehicle Insurance')}
              <div className="input-row">
                <div className="input-group">
                  <label>Registration Expiry Date</label>
                  <div className="input-wrapper"><input type="date" name="registrationExpiry" value={driverVehicle.registrationExpiry} onChange={handleDriverVehicleChange} /></div>
                </div>
                <div className="input-group">
                  <label>Vehicle Insurance Expiry Date</label>
                  <div className="input-wrapper"><input type="date" name="insuranceExpiry" value={driverVehicle.insuranceExpiry} onChange={handleDriverVehicleChange} /></div>
                </div>
              </div>

              <button type="submit" className="auth-submit" disabled={docsSubmitting}>
                {docsSubmitting ? (
                  <span className="loading-dots"><span></span><span></span><span></span></span>
                ) : (
                  'Submit Documents & Finish'
                )}
              </button>
            </form>
          ) : null}

          <div className="auth-footer">
            <p>
              {t('auth.hasAccount') || 'Already have an account?'}{' '}
              <Link to="/login">{t('auth.login') || 'Login'}</Link>
            </p>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};

export default RegisterPage;
