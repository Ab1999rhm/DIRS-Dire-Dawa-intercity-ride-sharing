const User = require('../../models/User');
const Driver = require('../../models/Driver');
const Vehicle = require('../../models/Vehicle');
const RideRequest = require('../../models/RideRequest');
const OtpCode = require('../../models/OtpCode');
const { generateTokens, verifyRefreshToken } = require('../../services/tokenService');
const { generateOTP, sendOTP: sendOTPSms, sendEmailOTP } = require('../../services/smsService');
const logger = require('../../config/logger');
const { asyncHandler } = require('../../middleware/errorHandler');
const { createNotification } = require('../../services/notificationService');
const { withDriverScheduleLocks } = require('../../services/intercityDriverScheduleService');

const MAX_OTP_ATTEMPTS = 5;

function generateReferralCode(firstName) {
  const prefix = (firstName || 'USER').toUpperCase().slice(0, 4);
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  const year = new Date().getFullYear();
  return `DIRS-${prefix}${random}${year}`;
}

async function canAttemptOTP(key) {
  const data = await OtpCode.findOne({ key }).lean();
  if (!data) return true;
  if (data.expiresAt && new Date(data.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key });
    return true;
  }
  return (data.attempts || 0) < MAX_OTP_ATTEMPTS;
}

async function incrementOTPAttempts(key) {
  await OtpCode.updateOne({ key }, { $inc: { attempts: 1 } });
}

async function saveOTP(key, { otp, userId = null, ttlMs = 5 * 60 * 1000, resetAttempts = false }) {
  const existing = resetAttempts ? null : await OtpCode.findOne({ key }).lean();
  const attempts = resetAttempts ? 0 : ((existing?.attempts || 0) + 1);
  await OtpCode.findOneAndUpdate(
    { key },
    { otp, userId, attempts, expiresAt: new Date(Date.now() + ttlMs) },
    { upsert: true, new: true }
  );
}

function maskEmail(email = '') {
  const at = email.indexOf('@');
  if (at <= 1) return email;
  return `${email[0]}${'*'.repeat(Math.min(4, at - 1))}@${email.slice(at + 1)}`;
}

exports.register = asyncHandler(async (req, res) => {
  const { firstName, lastName, phoneNumber, email, password, role, referralCode, otp, nationalId } = req.body;

  const [existingByPhone, existingByEmail] = await Promise.all([
    User.findOne({ phoneNumber }),
    email ? User.findOne({ email }) : Promise.resolve(null)
  ]);

  if (existingByPhone) {
    return res.status(400).json({ error: 'An account with this phone number is already registered. Please sign in or use a different one.' });
  }

  if (existingByEmail) {
    return res.status(400).json({ error: 'An account with this email is already registered. Please sign in or use a different one.' });
  }

  if (!(await canAttemptOTP(email))) {
    return res.status(429).json({ error: 'Too many OTP attempts. Please try again later.' });
  }

  const storedOTP = await OtpCode.findOne({ key: email }).lean();
  if (!storedOTP) {
    return res.status(400).json({ error: 'OTP not found. Request a code before completing registration.' });
  }
  if (new Date(storedOTP.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key: email });
    return res.status(400).json({ error: 'OTP expired. Request a new code.' });
  }
  if (storedOTP.otp !== otp) {
    await incrementOTPAttempts(email);
    return res.status(400).json({ error: 'Invalid OTP' });
  }
  await OtpCode.deleteOne({ key: email });

  const userReferralCode = generateReferralCode(firstName);

  const user = await User.create({
    firstName, lastName, phoneNumber, email, password, role, isVerified: true, referralCode: userReferralCode, nationalId
  });

  if (role === 'driver') {
    await Driver.create({
      user: user._id,
      licenseNumber: `PENDING-${user._id}`,
      licenseExpiry: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      licensePhoto: 'pending',
      nationalId: nationalId || 'PENDING',
      nationalIdPhoto: 'pending'
    });
  }

  if (referralCode) {
    try {
      const referralController = require('../referrals/referralController');
      await referralController.applyReferralCodeDuringRegistration(user._id, referralCode);
    } catch (err) {
      logger.warn('Failed to apply referral code during registration', { error: err.message });
    }
  }

  const { accessToken, refreshToken } = generateTokens(user._id);
  user.refreshToken = refreshToken;
  await user.save();

  let driverProfile = null;
  if (role === 'driver') {
    driverProfile = await Driver.findOne({ user: user._id });
  }

  logger.info('User registered with verified email', { userId: user._id, role: user.role });

  res.status(201).json({
    message: 'Registration successful',
    accessToken,
    refreshToken,
    user,
    driverProfile
  });
});

exports.checkDuplicate = asyncHandler(async (req, res) => {
  const { email, phoneNumber } = req.body;

  if (phoneNumber) {
    const byPhone = await User.findOne({ phoneNumber });
    if (byPhone) {
      return res.status(409).json({ error: 'An account with this phone number is already registered. Please sign in or use a different one.' });
    }
  }

  if (email) {
    const byEmail = await User.findOne({ email });
    if (byEmail) {
      return res.status(409).json({ error: 'An account with this email is already registered. Please sign in or use a different one.' });
    }
  }

  res.json({ available: true });
});

exports.login = asyncHandler(async (req, res) => {
  const { phoneNumber, password } = req.body;

  const user = await User.findOne({ phoneNumber }).select('+password');
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  if (!user.isVerified) {
    return res.status(403).json({ error: 'Account not verified. Please verify your email using the OTP sent during registration.' });
  }

  const { accessToken, refreshToken } = generateTokens(user._id);

  user.refreshToken = refreshToken;
  user.lastLogin = new Date();
  await user.save();

  logger.info('User logged in', { userId: user._id, role: user.role });

  let driverProfile = null;
  let vehicle = null;
  if (user.role === 'driver') {
    driverProfile = await Driver.findOne({ user: user._id });
    if (driverProfile) {
      vehicle = await Vehicle.findOne({ driver: driverProfile._id });
    }
  }

  res.json({
    message: 'Login successful',
    user,
    accessToken,
    refreshToken,
    driverProfile,
    vehicle
  });
});

exports.refreshToken = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return res.status(400).json({ error: 'Refresh token required' });
  }

  const decoded = verifyRefreshToken(refreshToken);
  const user = await User.findById(decoded.id).select('+refreshToken');

  if (!user || user.refreshToken !== refreshToken) {
    return res.status(401).json({ error: 'Invalid refresh token' });
  }

  const tokens = generateTokens(user._id);

  user.refreshToken = tokens.refreshToken;
  await user.save();

  res.json(tokens);
});

exports.sendOTP = asyncHandler(async (req, res) => {
  const { phoneNumber } = req.body;

  if (!(await canAttemptOTP(phoneNumber))) {
    return res.status(429).json({ error: 'Too many OTP attempts. Please try again later.' });
  }

  const otp = generateOTP();
  await saveOTP(phoneNumber, { otp });

  const result = await sendOTPSms(phoneNumber, otp);

  if (result.success) {
    res.json({ message: 'OTP sent successfully' });
  } else {
    res.status(500).json({ error: 'Failed to send OTP' });
  }
});

exports.sendEmailOTP = asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  if (!(await canAttemptOTP(email))) {
    return res.status(429).json({ error: 'Too many OTP attempts. Please try again later.' });
  }

  const otp = generateOTP();
  await saveOTP(email, { otp });

  const result = await sendEmailOTP(email, otp);

  if (result.success) {
    const response = {
      message: 'OTP sent to your email',
      previewUrl: result.previewUrl || null
    };
    if (process.env.NODE_ENV !== 'production' && result.otpCode) {
      response.otpCode = result.otpCode;
    }
    res.json(response);
  } else {
    res.status(500).json({ error: 'Failed to send OTP email', reason: result.error || 'Unknown error' });
  }
});

exports.verifyOTP = asyncHandler(async (req, res) => {
  const { phoneNumber, otp } = req.body;

  const storedOTP = await OtpCode.findOne({ key: phoneNumber }).lean();
  if (!storedOTP) {
    return res.status(400).json({ error: 'OTP not found' });
  }

  if (new Date(storedOTP.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key: phoneNumber });
    return res.status(400).json({ error: 'OTP expired' });
  }

  if (storedOTP.otp !== otp) {
    await incrementOTPAttempts(phoneNumber);
    return res.status(400).json({ error: 'Invalid OTP' });
  }

  await OtpCode.deleteOne({ key: phoneNumber });

  await User.findOneAndUpdate(
    { phoneNumber },
    { isVerified: true }
  );

  logger.info('Phone verified', { phoneNumber: phoneNumber.replace(/(\d{3})\d{4}(\d{3})/, '$1****$2') });

  res.json({ message: 'Phone number verified successfully' });
});

exports.verifyEmailOTP = asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    return res.status(400).json({ error: 'Email and OTP are required' });
  }

  const storedOTP = await OtpCode.findOne({ key: email }).lean();
  if (!storedOTP) {
    return res.status(400).json({ error: 'OTP not found' });
  }

  if (new Date(storedOTP.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key: email });
    return res.status(400).json({ error: 'OTP expired' });
  }

  if (storedOTP.otp !== otp) {
    await incrementOTPAttempts(email);
    return res.status(400).json({ error: 'Invalid OTP' });
  }

  await OtpCode.deleteOne({ key: email });

  const user = await User.findOneAndUpdate(
    { email },
    { isVerified: true },
    { new: true }
  );

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  const { accessToken, refreshToken } = generateTokens(user._id);
  user.refreshToken = refreshToken;
  await user.save();

  let driverProfile = null;
  if (user.role === 'driver') {
    driverProfile = await Driver.findOne({ user: user._id });
  }

  logger.info('Email verified and logged in', { email: email.replace(/(.{2})(.*)(@.*)/, '$1***$3') });
  res.json({
    message: 'Email verified successfully',
    accessToken,
    refreshToken,
    user: {
      _id: user._id,
      email: user.email,
      role: user.role,
    },
    driverProfile,
  });
});

exports.forgotPassword = asyncHandler(async (req, res) => {
  const { phoneNumber } = req.body;

  const user = await User.findOne({ phoneNumber });
  if (!user) {
    return res.status(404).json({ error: 'No account found with this phone number' });
  }

  const otp = generateOTP();
  await saveOTP(`reset_${phoneNumber}`, { otp, userId: user._id, resetAttempts: true });

  const result = await sendEmailOTP(user.email, otp);

  if (!result.success) {
    await OtpCode.deleteOne({ key: `reset_${phoneNumber}` });
    return res.status(500).json({ error: 'Failed to send OTP email', reason: result.error || 'Unknown error' });
  }

  const response = {
    message: 'We have sent an OTP to the email you registered with',
    email: maskEmail(user.email)
  };
  if (process.env.NODE_ENV !== 'production' && result.otpCode) {
    response.otpCode = result.otpCode;
  }

  logger.info('Password reset OTP sent', { userId: user._id });
  res.json(response);
});

exports.verifyResetOTP = asyncHandler(async (req, res) => {
  const { phoneNumber, otp } = req.body;

  const storedData = await OtpCode.findOne({ key: `reset_${phoneNumber}` }).lean();
  if (!storedData) {
    return res.status(400).json({ error: 'Reset OTP not found. Request a new code.' });
  }

  if (new Date(storedData.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key: `reset_${phoneNumber}` });
    return res.status(400).json({ error: 'OTP expired. Request a new code.' });
  }

  if (storedData.otp !== otp) {
    await incrementOTPAttempts(`reset_${phoneNumber}`);
    return res.status(400).json({ error: 'Invalid OTP' });
  }

  logger.info('Password reset OTP verified', { userId: storedData.userId });
  res.json({ message: 'OTP verified' });
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const { phoneNumber, otp, newPassword } = req.body;

  const storedData = await OtpCode.findOne({ key: `reset_${phoneNumber}` }).lean();
  if (!storedData) {
    return res.status(400).json({ error: 'Reset OTP not found' });
  }

  if (new Date(storedData.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key: `reset_${phoneNumber}` });
    return res.status(400).json({ error: 'OTP expired' });
  }

  if (storedData.otp !== otp) {
    await incrementOTPAttempts(`reset_${phoneNumber}`);
    return res.status(400).json({ error: 'Invalid OTP' });
  }

  const user = await User.findById(storedData.userId);
  if (!user) {
    await OtpCode.deleteOne({ key: `reset_${phoneNumber}` });
    return res.status(404).json({ error: 'User not found' });
  }

  user.password = newPassword;
  await user.save();

  await OtpCode.deleteOne({ key: `reset_${phoneNumber}` });
  logger.info('Password reset completed', { userId: user._id });
  res.json({ message: 'Password reset successful' });
});

exports.getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);

  let driverProfile = null;
  if (user.role === 'driver') {
    driverProfile = await Driver.findOne({ user: user._id });
  }

  let vehicle = null;
  if (driverProfile) {
    const Vehicle = require('../../models/Vehicle');
    vehicle = await Vehicle.findOne({ driver: driverProfile._id });
  }

  res.json({ user, driverProfile, vehicle });
});

exports.updateProfile = asyncHandler(async (req, res) => {
  const { firstName, lastName, email, preferredLanguage, emergencyContacts, favoriteLocations, favorites, preferences, paymentMethod, withdrawalAccount, withdrawalAccounts, settings } = req.body;

  const updateData = { preferredLanguage, emergencyContacts, favoriteLocations, favorites };
  const profileFieldsProvided = ['firstName', 'lastName', 'email']
    .some(field => Object.prototype.hasOwnProperty.call(req.body, field));

  if (['passenger', 'driver'].includes(req.user.role) && profileFieldsProvided) {
    const faydaId = String(req.body.faydaId || '').trim();
    if (!/^\d{16}$/.test(faydaId)) {
      return res.status(400).json({ error: 'A valid 16-digit Fayda ID is required to change profile information.' });
    }

    const currentUser = await User.findById(req.user._id);
    if (!currentUser) return res.status(404).json({ error: 'User not found' });

    updateData.pendingProfileUpdate = {
      firstName: firstName ?? currentUser.firstName,
      lastName: lastName ?? currentUser.lastName,
      email: email ?? currentUser.email,
      nationalId: faydaId,
      status: 'pending',
      requestedAt: new Date()
    };

    const admins = await User.find({ role: 'admin' }).select('_id');
    const isDriver = req.user.role === 'driver';
    await Promise.all(admins.map(admin => createNotification(
      admin._id,
      'profile_change_review',
      isDriver ? 'Driver profile change pending' : 'Passenger profile change pending',
      `${currentUser.firstName} ${currentUser.lastName} submitted a profile change for review.`,
      isDriver
        ? { userId: currentUser._id, driverId: currentUser._id, role: 'driver', faydaId }
        : { userId: currentUser._id, passengerId: currentUser._id, role: 'passenger', faydaId }
    )));
  } else {
    updateData.firstName = firstName;
    updateData.lastName = lastName;
    updateData.email = email;
  }
  if (preferences) updateData.preferences = preferences;
  if (paymentMethod) updateData.paymentMethod = paymentMethod;
  if (withdrawalAccounts) {
    updateData.withdrawalAccounts = withdrawalAccounts;
  } else if (withdrawalAccount) {
    updateData.withdrawalAccount = withdrawalAccount;
  }

  const user = await User.findByIdAndUpdate(
    req.user._id,
    updateData,
    { new: true, runValidators: true }
  );

  // If driver is updating settings, save to Driver model too
  if (req.user.role === 'driver' && settings) {
    await Driver.findOneAndUpdate(
      { user: req.user._id },
      { settings },
      { new: true }
    );
  }

  res.json({ user });
});

exports.updateLocation = asyncHandler(async (req, res) => {
  const { coordinates } = req.body;

  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    return res.status(400).json({ error: 'Valid coordinates [lng, lat] required' });
  }

  const [lng, lat] = coordinates;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return res.status(400).json({ error: 'Invalid coordinates' });
  }

  await User.findByIdAndUpdate(req.user._id, {
    currentLocation: {
      type: 'Point',
      coordinates,
      updatedAt: new Date()
    }
  });

  res.json({ message: 'Location updated' });
});

exports.logout = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+refreshToken');
  if (user) {
    user.refreshToken = null;
    await user.save();
  }
  res.json({ message: 'Logged out successfully' });
});

exports.sendPhoneOTP = asyncHandler(async (req, res) => {
  const { phoneNumber } = req.body;

  if (!phoneNumber) {
    return res.status(400).json({ error: 'Phone number is required' });
  }

  if (!(await canAttemptOTP(`phone_${phoneNumber}`))) {
    return res.status(429).json({ error: 'Too many OTP attempts. Please try again later.' });
  }

  const otp = generateOTP();
  await saveOTP(`phone_${phoneNumber}`, { otp });

  const result = await sendOTPSms(phoneNumber, otp);

  if (result.success) {
    const response = { message: 'OTP sent to your phone' };
    if (process.env.NODE_ENV !== 'production') {
      response.otpCode = otp;
    }
    res.json(response);
  } else if (process.env.NODE_ENV !== 'production') {
    res.json({ message: 'OTP sent (development mode)', otpCode: otp });
  } else {
    res.status(500).json({ error: 'Failed to send OTP' });
  }
});

exports.verifyPhoneOTP = asyncHandler(async (req, res) => {
  const { phoneNumber, otp } = req.body;

  if (!phoneNumber || !otp) {
    return res.status(400).json({ error: 'Phone number and OTP are required' });
  }

  const storedOTP = await OtpCode.findOne({ key: `phone_${phoneNumber}` }).lean();
  if (!storedOTP) {
    return res.status(400).json({ error: 'OTP not found' });
  }

  if (new Date(storedOTP.expiresAt).getTime() < Date.now()) {
    await OtpCode.deleteOne({ key: `phone_${phoneNumber}` });
    return res.status(400).json({ error: 'OTP expired' });
  }

  if (storedOTP.otp !== otp) {
    await incrementOTPAttempts(`phone_${phoneNumber}`);
    return res.status(400).json({ error: 'Invalid OTP' });
  }

  await OtpCode.deleteOne({ key: `phone_${phoneNumber}` });

  let user = await User.findOne({ phoneNumber });

  if (!user) {
    user = await User.create({
      phoneNumber,
      firstName: '',
      lastName: '',
      role: 'passenger',
      isVerified: true
    });
    logger.info('User created via phone OTP', { userId: user._id });
  } else {
    await User.findOneAndUpdate({ phoneNumber }, { isVerified: true });
  }

  const { accessToken, refreshToken } = generateTokens(user._id);
  user.refreshToken = refreshToken;
  user.lastLogin = new Date();
  await user.save();

  let driverProfile = null;
  if (user.role === 'driver') {
    driverProfile = await Driver.findOne({ user: user._id });
  }

  logger.info('Phone OTP verified', { userId: user._id });

  res.json({
    message: 'Phone verified successfully',
    accessToken,
    refreshToken,
    user,
    driverProfile
  });
});

exports.uploadProfilePhoto = asyncHandler(async (req, res) => {
  const { photoUrl } = req.body;
  if (!photoUrl) {
    return res.status(400).json({ error: 'photoUrl is required' });
  }

  await User.findByIdAndUpdate(req.user._id, { profilePhoto: photoUrl });

  res.json({ message: 'Profile photo uploaded', profilePhoto: photoUrl });
});

exports.updateDriverStatus = asyncHandler(async (req, res) => {
  const { isOnline, serviceType, intendedDestination, currentArea } = req.body;

  if (typeof isOnline !== 'boolean') {
    return res.status(400).json({ error: 'isOnline must be a boolean' });
  }

  const driverFound = await withDriverScheduleLocks([req.user._id], async () => {
    const driver = await Driver.findOne({ user: req.user._id });
    if (!driver) return false;

    driver.isOnline = isOnline;
    if (driver.currentTrip) {
      const Trip = require('../../models/Trip');
      const [activeRideRequest, activeTrip] = await Promise.all([
        RideRequest.exists({
          _id: driver.currentTrip,
          status: { $in: ['accepted', 'driver_arriving', 'driver_arrived', 'in_progress'] }
        }),
        Trip.exists({
          $or: [{ _id: driver.currentTrip }, { rideRequest: driver.currentTrip }],
          status: { $in: ['driver_arriving', 'driver_arrived', 'in_progress'] }
        })
      ]);
      if (!activeRideRequest && !activeTrip) driver.currentTrip = null;
    }
    driver.isAvailable = isOnline && !driver.currentTrip;
    await driver.save();
    return true;
  });
  if (!driverFound) return res.status(404).json({ error: 'Driver profile not found' });

  const userUpdate = {
    isOnline,
    currentLocation: {
      type: 'Point',
      coordinates: req.body.coordinates || [0, 0],
      updatedAt: new Date()
    }
  };

  if (serviceType) {
    userUpdate.serviceType = serviceType;
  }

  if (intendedDestination) {
    userUpdate.intendedDestination = {
      city: intendedDestination,
      updatedAt: new Date()
    };
  } else if (intendedDestination === null) {
    userUpdate.intendedDestination = {
      city: null,
      updatedAt: new Date()
    };
  }

  if (currentArea) {
    userUpdate.currentArea = {
      name: currentArea.name || currentArea,
      coordinates: currentArea.coordinates || null,
      updatedAt: new Date()
    };
  } else if (currentArea === null) {
    userUpdate.currentArea = {
      name: null,
      coordinates: null,
      updatedAt: null
    };
  }

  await User.findByIdAndUpdate(req.user._id, userUpdate);

  res.json({ message: 'Status updated', isOnline, serviceType, intendedDestination, currentArea });
});
