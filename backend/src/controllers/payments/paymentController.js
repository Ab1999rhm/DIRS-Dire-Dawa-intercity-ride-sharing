const Payment = require('../../models/Payment');
const Trip = require('../../models/Trip');
const Driver = require('../../models/Driver');
const User = require('../../models/User');
const FraudDetection = require('../../models/FraudDetection');
const {
  calculateTripPaymentBreakdown,
  getPlatformTaxSettings
} = require('../../services/pricingService');
const { notifyRideUpdate } = require('../../services/notificationService');
const notifyAdmins = require('../../services/adminNotificationService');
const { notifyIntercityPaymentReceived } = require('../../services/intercityPaymentNotificationService');
const { getIO, isInitialized } = require('../../sockets/socketManager');
const axios = require('axios');
const crypto = require('crypto');
const logger = require('../../config/logger');
const RideRequest = require('../../models/RideRequest');
const VehicleTrip = require('../../models/VehicleTrip');
const { confirmPaidBooking } = require('../../services/intercityBookingService');

const emitDriverEarningsUpdated = (userId, data) => {
  if (!isInitialized()) return;
  const io = getIO();
  if (io) io.to(`user_${userId}`).emit('driver_earnings_updated', data);
};
const { asyncHandler } = require('../../middleware/errorHandler');
const chapaService = require('../../services/chapaService');
const { dispatchWebhooks } = require('../../services/webhookService');
const IdempotencyRecord = require('../../models/IdempotencyRecord');

const PAYMENT_LOCK_TTL_MS = 10 * 60 * 1000;
const PAYMENT_RESULT_TTL_MS = 60 * 1000;
const STALE_PENDING_PAYMENT_MS = 30 * 60 * 1000;

const notifyAdminsOfWithdrawalRequest = (payment, role) => notifyAdmins({
  type: 'withdrawal_requested',
  title: 'Withdrawal request pending approval',
  message: `${role === 'driver' ? 'Driver' : 'Passenger'} requested a withdrawal of ETB ${payment.amount}.`,
  data: { withdrawalId: payment._id, role, amount: payment.amount }
});

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

async function claimPaymentKey(key) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = new Date();
    const lockExpiresAt = new Date(now.getTime() + PAYMENT_LOCK_TTL_MS);

    try {
      await IdempotencyRecord.create({
        key,
        status: 'processing',
        expiresAt: lockExpiresAt
      });
      return { claimed: true };
    } catch (error) {
      if (error.code !== 11000) throw error;
    }

    const existing = await IdempotencyRecord.findOne({ key }).lean();
    if (!existing) continue;

    if (
      existing.status === 'completed' &&
      existing.result?.payment?.status === 'failed'
    ) {
      const reclaimed = await IdempotencyRecord.findOneAndUpdate(
        {
          _id: existing._id,
          status: 'completed',
          'result.payment.status': 'failed'
        },
        {
          $set: {
            status: 'processing',
            result: null,
            expiresAt: lockExpiresAt
          }
        },
        { new: true }
      ).lean();
      if (reclaimed) return { claimed: true };
      continue;
    }

    if (new Date(existing.expiresAt).getTime() > now.getTime()) {
      if (existing.status !== 'processing' && existing.result) {
        return { result: existing.result };
      }
      return { processing: true };
    }

    const reclaimed = await IdempotencyRecord.findOneAndUpdate(
      { _id: existing._id, expiresAt: existing.expiresAt },
      {
        $set: {
          status: 'processing',
          result: null,
          expiresAt: lockExpiresAt
        }
      },
      { new: true }
    ).lean();
    if (reclaimed) return { claimed: true };
  }

  throw new Error('Unable to claim payment processing key');
}

async function completePaymentKey(key, result) {
  const update = await IdempotencyRecord.updateOne(
    { key, status: 'processing' },
    {
      $set: {
        status: 'completed',
        result,
        expiresAt: new Date(Date.now() + PAYMENT_RESULT_TTL_MS)
      }
    }
  );
  if (update.matchedCount !== 1) {
    throw new Error('Payment processing key was lost before completion');
  }
}

async function releasePaymentKey(key) {
  await IdempotencyRecord.deleteOne({ key, status: 'processing' });
}

exports.processPayment = asyncHandler(async (req, res) => {
  const { tripId } = req.params;
  const { method: requestedMethod } = req.body;

  const trip = await Trip.findById(tripId);
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  const isTripPassenger = trip.passenger && trip.passenger.toString() === req.user._id.toString();
  if (!isTripPassenger && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to pay for this trip' });
  }

  if (trip.status !== 'completed') {
    return res.status(409).json({ error: 'Payment is available after the trip is completed.' });
  }

  const method = requestedMethod || trip.paymentMethod;
  const supportedMethods = ['cash', 'telebirr', 'chapa', 'wallet'];
  if (!supportedMethods.includes(method)) {
    return res.status(400).json({ error: 'Select a supported payment method for this trip.' });
  }
  if (trip.paymentMethod !== method) {
    trip.paymentMethod = method;
  }

  const idempotencyKey = `payment_${tripId}`;
  const claim = await claimPaymentKey(idempotencyKey);
  if (claim.result) {
    return res.json(claim.result);
  }
  if (claim.processing) {
    return res.status(409).json({ error: 'Payment is already processing for this trip. Please retry shortly.' });
  }

  if (trip.payment) {
    await releasePaymentKey(idempotencyKey);
    return res.status(400).json({ error: 'Trip already paid' });
  }

  const existingPendingPayment = await Payment.findOne({
    trip: tripId,
    type: 'trip_payment',
    status: { $in: ['pending', 'processing'] }
  }).sort({ createdAt: -1 });
  if (existingPendingPayment) {
    const refreshedPending = await expireStalePendingTripPayment(existingPendingPayment);
    if (refreshedPending?.status === 'completed') {
      await releasePaymentKey(idempotencyKey);
      return res.status(400).json({ error: 'Trip already paid' });
    }
    if (['pending', 'processing'].includes(refreshedPending?.status)) {
      await releasePaymentKey(idempotencyKey);
      return res.status(409).json({ error: 'A payment for this trip is already pending.' });
    }
  }

  const taxSettings = await getPlatformTaxSettings();
  const paymentBreakdown = calculateTripPaymentBreakdown(trip.fare.totalFare, method, taxSettings);
  const {
    fareAmount,
    platformCommission,
    taxAmount,
    paymentProcessingFee,
    totalAmount,
    driverEarnings
  } = paymentBreakdown;

  let paymentStatus = 'pending';
  let transactionId = null;
  let gatewayResponse = null;

  if (method === 'cash') {
    paymentStatus = 'completed';
    transactionId = `CASH-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  } else if (method === 'wallet') {
    const updatedUser = await User.findOneAndUpdate(
      { _id: req.user._id, walletBalance: { $gte: totalAmount } },
      { $inc: { walletBalance: -totalAmount } },
      { new: true }
    );
    if (!updatedUser) {
      const exists = await User.exists({ _id: req.user._id });
      await releasePaymentKey(idempotencyKey);
      return res.status(400).json({ error: exists ? 'Insufficient wallet balance' : 'User not found' });
    }
    paymentStatus = 'completed';
    transactionId = `WALLET-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  } else if (method === 'telebirr') {
    const result = await processTelebirrPayment(totalAmount, req.user.phoneNumber);
    paymentStatus = result.success ? 'completed' : 'failed';
    transactionId = result.transactionId;
    gatewayResponse = result;
  } else if (method === 'chapa') {
    const allowDemoPayment = process.env.ALLOW_SIMULATED_PAYMENTS === 'true' &&
      process.env.NODE_ENV !== 'production';
    if (allowDemoPayment) {
      paymentStatus = 'completed';
      transactionId = `DEMO-CHAPA-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      gatewayResponse = {
        success: true,
        simulated: true,
        mode: process.env.PAYMENT_TEST_MODE || process.env.NODE_ENV
      };
    } else {
      const result = await processChapaPayment(
        totalAmount,
        req.user.email,
        `${process.env.FRONTEND_URL}/passenger/trip/${tripId}?payment=chapa`
      );
      paymentStatus = result.success ? 'pending' : 'failed';
      transactionId = result.transactionId;
      gatewayResponse = result;
    }
  }

  if (paymentStatus === 'failed') {
    const recentFailed = await Payment.countDocuments({
      passenger: req.user._id,
      status: 'failed',
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
    });
    if (recentFailed >= 3) {
      const existingFraud = await FraudDetection.findOne({
        user: req.user._id,
        type: 'payment_fraud',
        status: { $in: ['detected', 'investigating'] }
      });
      if (!existingFraud) {
        await FraudDetection.create({
          user: req.user._id,
          type: 'payment_fraud',
          severity: 'high',
          description: `${recentFailed} failed payment attempts in 24 hours`,
          evidence: { ipAddress: req.ip, userAgent: req.get('user-agent') },
          status: 'detected',
          failedPayments: [{ attemptDate: new Date(), amount: totalAmount, paymentMethod: method, failureReason: 'Gateway rejected' }]
        });
        logger.warn('Fraud detection: multiple failed payments', { userId: req.user._id, count: recentFailed });
      }
    }
  }

  const payment = await Payment.create({
    type: 'trip_payment',
    trip: tripId,
    passenger: req.user._id,
    driver: trip.driver,
    amount: totalAmount,
    fareAmount,
    taxAmount,
    paymentProcessingFee,
    method,
    status: paymentStatus,
    platformCommission,
    driverEarnings,
    transactionId,
    paymentGatewayResponse: gatewayResponse,
    paidAt: paymentStatus === 'completed' ? new Date() : null
  });

  if (paymentStatus === 'completed') {
    trip.payment = payment._id;
    await trip.save();

    const driver = await Driver.findById(trip.driver).select('user totalEarnings availableBalance');
    if (driver) {
      driver.totalEarnings += driverEarnings;
      driver.availableBalance += driverEarnings;
      await driver.save();

      await notifyRideUpdate(driver.user, 'payment_received', {
        tripId: trip._id,
        amount: driverEarnings,
        method
      });

      emitDriverEarningsUpdated(driver.user, {
        tripId: trip._id,
        amount: driverEarnings,
        method
      });
    }

    await notifyRideUpdate(req.user._id, 'payment_received', {
      tripId: trip._id,
      amount: totalAmount,
      method
    });

    dispatchWebhooks('payment_processed', {
      paymentId: payment._id,
      transactionId,
      amount: totalAmount,
      currency: 'ETB',
      status: 'completed',
      type: 'trip',
      passengerId: req.user._id,
      driverId: trip.driver,
      tripId: trip._id,
      processedAt: new Date()
    });
  }

  const result = {
    payment,
    checkoutUrl: gatewayResponse?.checkoutUrl || null,
    simulated: gatewayResponse?.simulated === true
  };
  await completePaymentKey(idempotencyKey, result);

  logger.info('Payment processed', {
    tripId,
    method,
    status: paymentStatus,
    amount: totalAmount
  });

  res.json(result);
});

exports.getPaymentDetails = asyncHandler(async (req, res) => {
  const { paymentId } = req.params;

  const payment = await Payment.findById(paymentId)
    .populate('trip')
    .populate('passenger', 'firstName lastName phoneNumber')
    .populate('driver', 'user')
    .populate({
      path: 'driver',
      populate: { path: 'user', select: 'firstName lastName phoneNumber' }
    });

  if (!payment) {
    return res.status(404).json({ error: 'Payment not found' });
  }

  const isOwner = payment.passenger && payment.passenger._id.toString() === req.user._id.toString();
  const isDriver = payment.driver && payment.driver.user && payment.driver.user._id.toString() === req.user._id.toString();
  if (!isOwner && !isDriver && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to view this payment' });
  }

  res.json({ payment });
});

exports.getPaymentHistory = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, status } = req.query;

  // Refresh this user's own pending withdrawals against Chapa so the status
  // is up to date whenever they view history.
  const { reconcileUserWithdrawals } = require('../../services/withdrawalReconciliation');
  await reconcileUserWithdrawals(req.user._id).catch(err => logger.warn('reconcile on getPaymentHistory failed', { error: err.message }));

  const query = { passenger: req.user._id };
  if (status) {
    query.status = status;
  }

  const payments = await Payment.find(query)
    .populate('trip', 'pickupLocation dropoffLocation createdAt')
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  const total = await Payment.countDocuments(query);

  res.json({ payments, total, page: parseInt(page), pages: Math.ceil(total / limit) });
});

exports.getWallet = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  // Refresh this user's own pending withdrawals against Chapa so the status
  // is up to date when they open the wallet (no need to wait for the cron).
  const { reconcileUserWithdrawals } = require('../../services/withdrawalReconciliation');
  await reconcileUserWithdrawals(user._id).catch(err => logger.warn('reconcile on getWallet failed', { error: err.message }));

  const transactions = await Payment.find({ passenger: user._id })
    .populate('trip', 'pickupLocation dropoffLocation createdAt')
    .sort({ createdAt: -1 })
    .limit(30);

  res.json({
    balance: user.walletBalance || 0,
    currency: 'ETB',
    transactions
  });
});

exports.deleteTransaction = asyncHandler(async (req, res) => {
  const { paymentId } = req.params;

  const payment = await Payment.findOne({ _id: paymentId, passenger: req.user._id });

  if (!payment) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  if (payment.status === 'completed' && payment.type === 'top_up') {
    return res.status(400).json({ error: 'Completed top-ups cannot be deleted' });
  }

  if (payment.type === 'trip_payment') {
    return res.status(400).json({ error: 'Trip payments cannot be deleted' });
  }

  await Payment.deleteOne({ _id: payment._id });

  res.json({ success: true, message: 'Transaction deleted' });
});

exports.walletTopUp = asyncHandler(async (req, res) => {
  const { amount, method } = req.body;

  if (!amount || Number(amount) <= 0) {
    return res.status(400).json({ error: 'Invalid amount' });
  }

  const user = await User.findById(req.user._id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  let paymentStatus = 'pending';
  let transactionId = null;
  let gatewayResponse = null;

  const allowSimulated = process.env.ALLOW_SIMULATED_PAYMENTS === 'true' && process.env.NODE_ENV !== 'production';

  if (method === 'chapa') {
    const result = await processChapaPayment(Number(amount), user.email);
    transactionId = result.transactionId || `CHA-${Date.now()}`;
    gatewayResponse = result;
    paymentStatus = result.success ? 'pending' : 'failed';
  } else if (allowSimulated && method === 'telebirr') {
    transactionId = `TLB-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    gatewayResponse = { simulated: true, mode: process.env.PAYMENT_TEST_MODE || 'test' };
    paymentStatus = 'completed';
  } else {
    return res.status(400).json({ error: 'Wallet top-up is only supported via Chapa checkout' });
  }

  if (paymentStatus === 'failed') {
    return res.status(400).json({ error: 'Payment gateway rejected the top-up' });
  }

  let updatedBalance = user.walletBalance || 0;
  if (paymentStatus === 'completed') {
    const updatedUser = await User.findByIdAndUpdate(
      user._id,
      { $inc: { walletBalance: Number(amount) } },
      { new: true }
    );
    updatedBalance = updatedUser.walletBalance;
  }

  const payment = await Payment.create({
    type: 'top_up',
    passenger: user._id,
    amount: Number(amount),
    method: method || 'chapa',
    status: paymentStatus,
    transactionId,
    paymentGatewayResponse: gatewayResponse,
    paidAt: paymentStatus === 'completed' ? new Date() : null
  });

  res.json({ payment, balance: updatedBalance, checkoutUrl: gatewayResponse?.checkoutUrl || null });
});

exports.walletWithdraw = asyncHandler(async (req, res) => {
  const { amount, method = 'telebirr', accountDetails = null } = req.body;

  const user = await User.findById(req.user._id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  // Backwards-compatible: older clients sent a string (phone/email) instead of an object
  const details = typeof accountDetails === 'string'
    ? { accountNumber: accountDetails || user.phoneNumber || user.email }
    : (accountDetails || {});

  const withdrawAmount = Number(amount);
  if (!withdrawAmount || withdrawAmount <= 0) {
    return res.status(400).json({ error: 'Invalid amount' });
  }

  if (withdrawAmount < 100) {
    return res.status(400).json({ error: 'Minimum withdrawal is 100 ETB' });
  }

  if (method === 'bank' && !details.bankCode) {
    return res.status(400).json({ error: 'Please select a bank for withdrawal' });
  }

  if (!details.accountNumber && !details.accountName) {
    return res.status(400).json({ error: 'Recipient account name and number are required' });
  }

  // Atomically hold the funds pending admin approval — Chapa transfer happens on approval.
  const updatedUser = await User.findOneAndUpdate(
    { _id: user._id, walletBalance: { $gte: withdrawAmount } },
    { $inc: { walletBalance: -withdrawAmount } },
    { new: true }
  );
  if (!updatedUser) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }

  const reference = `WD-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const payment = await Payment.create({
    type: 'withdrawal',
    passenger: user._id,
    amount: withdrawAmount,
    method,
    status: 'pending',
    transactionId: reference,
    paymentGatewayResponse: { accountDetails: details, requestedAt: new Date() }
  });

  logger.info('Wallet withdrawal requested (awaiting admin approval)', { userId: user._id, amount: withdrawAmount, method, reference });
  await notifyRideUpdate(user._id, 'withdrawal_requested', {
    amount: withdrawAmount,
    method,
    reference,
    estimatedProcessing: '1-3 business days'
  });
  await notifyAdminsOfWithdrawalRequest(payment, 'passenger');

  res.json({
    message: 'Withdrawal request submitted for admin approval',
    payment,
    balance: user.walletBalance,
    reference,
    estimatedProcessing: '1-3 business days'
  });
});

exports.getDriverEarnings = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver not found' });
  }

  const payments = await Payment.find({
    driver: driver._id,
    type: 'trip_payment',
    status: 'completed'
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const todayEarnings = payments
    .filter(p => p.paidAt >= today)
    .reduce((sum, p) => sum + p.driverEarnings, 0);

  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - today.getDay());
  const weekEarnings = payments
    .filter(p => p.paidAt >= weekStart)
    .reduce((sum, p) => sum + p.driverEarnings, 0);

  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthEarnings = payments
    .filter(p => p.paidAt >= monthStart)
    .reduce((sum, p) => sum + p.driverEarnings, 0);

  res.json({
    totalEarnings: driver.totalEarnings,
    availableBalance: driver.availableBalance,
    todayEarnings,
    weekEarnings,
    monthEarnings,
    totalTrips: driver.totalTrips
  });
});

exports.getDriverEarningsHistory = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, type } = req.query;

  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver not found' });
  }

  const query = {
    driver: driver._id,
    $or: [
      { type: { $ne: 'trip_payment' } },
      { type: 'trip_payment', status: 'completed' }
    ]
  };
  if (type) {
    query.type = type;
  }

  const payments = await Payment.find(query)
    .populate('trip', 'pickupLocation dropoffLocation createdAt vehicleType')
    .populate('vehicleTrip', 'departureCity destinationCity departureTime status payoutStatus escrowStatus')
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  const total = await Payment.countDocuments(query);

  res.json({ payments, total, page: parseInt(page), pages: Math.ceil(total / limit) });
});

exports.requestWithdrawal = asyncHandler(async (req, res) => {
  const { amount, method = 'telebirr', accountDetails = null } = req.body;
  const withdrawAmount = Number(amount);

  if (!withdrawAmount || withdrawAmount <= 0) {
    return res.status(400).json({ error: 'Invalid amount' });
  }

  if (withdrawAmount < 100) {
    return res.status(400).json({ error: 'Minimum withdrawal is 100 ETB' });
  }

  if (method === 'bank' && !accountDetails?.bankCode) {
    return res.status(400).json({ error: 'Please select a bank for withdrawal' });
  }

  if (!accountDetails?.accountNumber && !accountDetails?.accountName) {
    return res.status(400).json({ error: 'Recipient account name and number are required' });
  }

  const existingDriver = await Driver.findOne({ user: req.user._id });
  if (!existingDriver) {
    return res.status(404).json({ error: 'Driver not found' });
  }

  // Atomically hold the funds pending admin approval — Chapa transfer happens on approval.
  const driver = await Driver.findOneAndUpdate(
    { _id: existingDriver._id, availableBalance: { $gte: withdrawAmount } },
    { $inc: { availableBalance: -withdrawAmount } },
    { new: true }
  );
  if (!driver) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }

  const reference = `WD-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const payment = await Payment.create({
    type: 'withdrawal',
    passenger: req.user._id,
    driver: driver._id,
    amount,
    method,
    status: 'pending',
    transactionId: reference,
    paymentGatewayResponse: { accountDetails, requestedAt: new Date() }
  });

  logger.info('Driver withdrawal requested (awaiting admin approval)', { driverId: driver._id, amount, method, reference });
  await notifyRideUpdate(req.user._id, 'withdrawal_requested', {
    amount,
    method,
    reference,
    estimatedProcessing: '1-3 business days'
  });
  await notifyAdminsOfWithdrawalRequest(payment, 'driver');

  res.json({
    message: 'Withdrawal request submitted for admin approval',
    payment,
    amount,
    method,
    reference,
    estimatedProcessing: '1-3 business days'
  });
});

exports.getBanks = asyncHandler(async (req, res) => {
  const banks = await chapaService.listBanks();
  res.json({ banks });
});

exports.verifyWithdrawal = asyncHandler(async (req, res) => {
  const { reference } = req.params;
  const payment = await Payment.findOne({ transactionId: reference }).populate('driver', 'user');
  if (!payment) {
    return res.status(404).json({ error: 'Withdrawal not found' });
  }
  const isOwner = payment.passenger && payment.passenger.toString() === req.user._id.toString();
  const isDriver = payment.driver && payment.driver.user && payment.driver.user.toString() === req.user._id.toString();
  if (!isOwner && !isDriver && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to verify this withdrawal' });
  }
  const verify = await chapaService.verifyTransfer(reference);
  res.json({ reference, transfer: verify });
});

exports.reconcileWithdrawals = asyncHandler(async (req, res) => {
  const { reconcilePendingWithdrawals } = require('../../services/withdrawalReconciliation');
  const result = await reconcilePendingWithdrawals();
  res.json(result);
});

exports.getAdminWithdrawals = asyncHandler(async (req, res) => {
  const { status, page = 1, limit = 20, role } = req.query;

  const query = { type: 'withdrawal' };
  if (status) query.status = status;
  if (role === 'driver') query.driver = { $ne: null };
  if (role === 'passenger') query.driver = null;

  const withdrawals = await Payment.find(query)
    .populate('passenger', 'firstName lastName phoneNumber email')
    .populate({ path: 'driver', populate: { path: 'user', select: 'firstName lastName phoneNumber' } })
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  const total = await Payment.countDocuments(query);

  res.json({ withdrawals, total, page: parseInt(page), pages: Math.ceil(total / limit) });
});

exports.approveWithdrawal = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { note } = req.body || {};

  const payment = await Payment.findById(id);
  if (!payment || payment.type !== 'withdrawal') {
    return res.status(404).json({ error: 'Withdrawal not found' });
  }
  if (payment.status !== 'pending') {
    return res.status(400).json({ error: `Cannot approve a ${payment.status} withdrawal` });
  }

  const details = payment.paymentGatewayResponse?.accountDetails || {};
  let accountName = details.accountName;
  let accountNumber = details.accountNumber;
  let bankCode = details.bankCode;

  if (payment.driver) {
    const driver = await Driver.findById(payment.driver).populate('user', 'firstName lastName phoneNumber');
    if (!driver) {
      return res.status(404).json({ error: 'Driver not found' });
    }
    accountName = accountName || driver.bankAccount?.accountName || `${driver.user?.firstName || ''} ${driver.user?.lastName || ''}`.trim();
    accountNumber = accountNumber || driver.bankAccount?.accountNumber || chapaService.normalizeEthiopianPhone(driver.user?.phoneNumber);
  } else {
    const user = await User.findById(payment.passenger);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    accountName = accountName || `${user.firstName || ''} ${user.lastName || ''}`.trim();
    accountNumber = accountNumber || chapaService.normalizeEthiopianPhone(user.phoneNumber);
  }

  bankCode = bankCode || await chapaService.resolveBankCode(payment.method, details).catch(() => null);
  if (payment.method === 'bank' && !bankCode) {
    return res.status(400).json({ error: 'Bank code missing for bank withdrawal' });
  }

  const reference = `WD-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const transfer = await chapaService.initiateTransfer({
    accountName,
    accountNumber,
    amount: payment.amount,
    bankCode,
    reference
  });

  if (!transfer || transfer.status === 'failed') {
    logger.warn('Chapa transfer rejected on approval', { paymentId: payment._id, error: transfer?.error || transfer?.message });
    payment.status = 'failed';
    payment.paymentGatewayResponse = { ...(payment.paymentGatewayResponse || {}), transfer, adminNote: note, failureReason: transfer?.error || transfer?.message || 'Rejected by payment gateway' };
    await payment.save();
    await refundWithdrawal(payment);
    await notifyRideUpdate(payment.passenger, 'withdrawal_failed', { amount: payment.amount, reason: transfer?.error || 'Rejected by payment gateway' });
    return res.status(400).json({ error: transfer?.error || transfer?.message || 'Withdrawal rejected by payment gateway' });
  }

  payment.status = 'processing';
  payment.transactionId = transfer.reference || reference;
  payment.paymentGatewayResponse = {
    ...(payment.paymentGatewayResponse || {}),
    ...transfer,
    approvedBy: req.user._id,
    approvedAt: new Date(),
    adminNote: note
  };
  await payment.save();

  await notifyRideUpdate(payment.passenger, 'withdrawal_approved', {
    amount: payment.amount,
    reference: transfer.reference,
    estimatedProcessing: '1-3 business days'
  });
  logger.info('Withdrawal approved and sent to Chapa', { paymentId: payment._id, amount: payment.amount, reference: transfer.reference, admin: req.user._id });

  res.json({ message: 'Withdrawal approved and sent for processing', payment });
});

exports.rejectWithdrawal = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { reason, note } = req.body || {};

  const payment = await Payment.findById(id);
  if (!payment || payment.type !== 'withdrawal') {
    return res.status(404).json({ error: 'Withdrawal not found' });
  }
  if (payment.status !== 'pending') {
    return res.status(400).json({ error: `Cannot reject a ${payment.status} withdrawal` });
  }

  payment.status = 'failed';
  payment.paymentGatewayResponse = { ...(payment.paymentGatewayResponse || {}), rejectedBy: req.user._id, rejectedAt: new Date(), rejectReason: reason, adminNote: note };
  await payment.save();

  await refundWithdrawal(payment);
  await notifyRideUpdate(payment.passenger, 'withdrawal_failed', { amount: payment.amount, reason: reason || 'Rejected by admin' });
  logger.info('Withdrawal rejected by admin', { paymentId: payment._id, amount: payment.amount, reason, admin: req.user._id });

  res.json({ message: 'Withdrawal rejected and funds refunded', payment });
});

async function refundWithdrawal(payment) {
  if (payment.driver) {
    const driver = await Driver.findById(payment.driver);
    if (driver) {
      driver.availableBalance = (driver.availableBalance || 0) + payment.amount;
      await driver.save();
    }
    return;
  }
  const user = await User.findById(payment.passenger);
  if (user) {
    user.walletBalance = (user.walletBalance || 0) + payment.amount;
    await user.save();
  }
}

const processTelebirrPayment = async (amount, phoneNumber) => {
  try {
    const response = await axios.post(
      'https://api.ethiostamp.dev/v1/telebirr/payment',
      {
        appId: process.env.TELEBIRR_APP_ID,
        appKey: process.env.TELEBIRR_APP_KEY,
        shortCode: process.env.TELEBIRR_SHORT_CODE,
        phoneNumber,
        amount,
        subject: 'DIRS Ride Payment',
        body: `Payment for DIRS ride - ${amount} ETB`
      }
    );

    return {
      success: true,
      transactionId: response.data.transactionId,
      status: response.data.status
    };
  } catch (error) {
    logger.error('Telebirr payment error', { error: error.message });
    return { success: false, error: error.message };
  }
};

const processChapaPayment = async (amount, email, returnUrl = `${process.env.FRONTEND_URL}/passenger/wallet`) => {
  const tx_ref = `DIRS-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    const response = await axios.post(
      'https://api.chapa.co/v1/transaction/initialize',
      {
        amount: amount.toString(),
        currency: 'ETB',
        email,
        tx_ref,
        callback_url: `${process.env.BACKEND_URL}/api/payments/chapa/callback`,
        return_url: returnUrl
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    return {
      success: true,
      transactionId: tx_ref,
      checkoutUrl: response.data.data.checkout_url
    };
  } catch (error) {
    logger.error('Chapa payment error', { error: error.message });
    return { success: false, error: error.message };
  }
};

const verifyChapaTransaction = async (transactionId) => {
  if (!process.env.CHAPA_SECRET_KEY) {
    const error = new Error('Chapa verification is not configured');
    error.statusCode = 503;
    throw error;
  }
  const response = await axios.get(
    `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(transactionId)}`,
    { headers: { Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}` } }
  );
  return response.data?.data;
};

const settleChapaPayment = async (payment, verification) => {
  const verifiedReference = verification?.tx_ref;
  const verifiedAmount = Number(verification?.amount);
  if (
    verification?.status !== 'success' ||
    (verifiedReference && verifiedReference !== payment.transactionId) ||
    !Number.isFinite(verifiedAmount) ||
    Math.abs(verifiedAmount - payment.amount) > 0.01 ||
    (verification?.currency && verification.currency !== payment.currency)
  ) {
    return false;
  }

  const completedPayment = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $ne: 'completed' } },
    { $set: { status: 'completed', paidAt: new Date() } },
    { new: true }
  );
  if (!completedPayment && payment.status !== 'completed') return false;

  if (completedPayment && payment.type === 'top_up' && payment.passenger) {
    await User.findByIdAndUpdate(payment.passenger, {
      $inc: { walletBalance: payment.amount }
    });
    await notifyRideUpdate(payment.passenger, 'wallet_topup_confirmed', {
      amount: payment.amount,
      transactionId: payment.transactionId
    });
  }

  if (payment.type === 'trip_payment' && payment.rideRequest && payment.vehicleTrip) {
    const rideRequest = await RideRequest.findById(payment.rideRequest);
    if (rideRequest) {
      rideRequest.paymentStatus = 'completed';
      rideRequest.paymentId = payment._id;
      await rideRequest.save();
      const settlement = await confirmPaidBooking(rideRequest._id);
      if (settlement?.holdExpired) {
        logger.error('Intercity payment completed after the seat hold expired', {
          paymentId: payment._id,
          rideRequestId: rideRequest._id
        });
      } else if (completedPayment && settlement?.booking?.bookingCode) {
        const vehicleTrip = await VehicleTrip.findById(payment.vehicleTrip).select('driver');
        await notifyIntercityPaymentReceived({
          passengerId: rideRequest.passenger,
          driverId: vehicleTrip?.driver,
          tripId: payment.vehicleTrip,
          bookingCode: settlement.booking.bookingCode,
          amount: payment.amount
        });
      }
    }
  }

  if (payment.type === 'trip_payment' && payment.trip) {
    const trip = await Trip.findOneAndUpdate(
      {
        _id: payment.trip,
        $or: [{ payment: null }, { payment: { $exists: false } }]
      },
      { $set: { payment: payment._id } },
      { new: true }
    );
    if (trip) {
      const driver = await Driver.findById(payment.driver).select('user totalEarnings availableBalance');
      if (driver) {
        driver.totalEarnings += payment.driverEarnings;
        driver.availableBalance += payment.driverEarnings;
        await driver.save();

        await notifyRideUpdate(driver.user, 'payment_received', {
          tripId: trip._id,
          amount: payment.driverEarnings,
          method: payment.method
        });

        emitDriverEarningsUpdated(driver.user, {
          tripId: trip._id,
          amount: payment.driverEarnings,
          method: payment.method
        });
      }
    }
  }

  dispatchWebhooks('payment_processed', {
    paymentId: payment._id,
    transactionId: payment.transactionId,
    amount: payment.amount,
    currency: payment.currency || 'ETB',
    status: 'completed',
    type: payment.type,
    passengerId: payment.passenger,
    driverId: payment.driver,
    tripId: payment.trip,
    processedAt: new Date()
  });
  return true;
};

exports.chapaCallback = asyncHandler(async (req, res) => {
  const transactionId = req.query.trx_ref || req.query.tx_ref;
  const payment = transactionId
    ? await Payment.findOne({ transactionId })
    : null;

  if (!payment) {
    const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    return res.redirect(`${frontendUrl}/passenger/trips?payment=chapa&status=not_found`);
  }

  try {
    const verification = await verifyChapaTransaction(payment.transactionId);
    await settleChapaPayment(payment, verification);
  } catch (error) {
    logger.error('Chapa callback verification failed', {
      transactionId: payment.transactionId,
      error: error.message
    });
  }

  const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (payment.rideRequest) {
    return res.redirect(`${frontendUrl}/passenger/intercity?booking=${payment.rideRequest}`);
  }
  return res.redirect(`${frontendUrl}/passenger/trip/${payment.trip}?payment=chapa`);
});

exports.verifyIntercityBookingPayment = asyncHandler(async (req, res) => {
  const { rideRequestId } = req.params;
  const booking = await RideRequest.findById(rideRequestId);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.passenger.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to view this booking' });
  }

  const payment = await Payment.findOne({ rideRequest: booking._id });
  if (!payment) {
    return res.json({ status: booking.paymentStatus, bookingStatus: booking.bookingStatus });
  }
  if (payment.status === 'pending' && ['chapa', 'telebirr', 'bank'].includes(payment.method)) {
    const verification = await verifyChapaTransaction(payment.transactionId);
    await settleChapaPayment(payment, verification);
  }

  const refreshedBooking = await RideRequest.findById(booking._id);
  const refreshedPayment = await Payment.findById(payment._id).select('status paidAt paymentGatewayResponse refundedAmount');
  const trip = await VehicleTrip.findById(booking.vehicleTrip);
  const passengerTickets = refreshedBooking.passengerTickets?.length
    ? refreshedBooking.passengerTickets.map(ticket => ({
      ticketId: String(ticket._id),
      ticketToken: req.user.role === 'admin' ? null : ticket.ticketToken,
      qrCode: req.user.role === 'admin' ? null : ticket.ticketToken,
      bookingId: refreshedBooking.bookingCode,
      passengerName: ticket.fullName,
      nationalId: req.user.role === 'admin' ? null : ticket.nationalId,
      seatNumbers: ticket.seatNumbers,
      checkedInAt: ticket.checkedInAt || null,
      status: ticket.checkedInAt ? 'checked_in' : refreshedBooking.bookingStatus,
      from: trip?.departureCity,
      to: trip?.destinationCity,
      departureTerminal: trip?.departureTerminal,
      destinationTerminal: trip?.destinationTerminal,
      departureTime: trip?.departureTime,
      estimatedArrivalTime: trip?.estimatedArrivalTime
    }))
    : [{
      ticketId: String(refreshedBooking._id),
      ticketToken: refreshedBooking.qrCode,
      qrCode: refreshedBooking.qrCode,
      bookingId: refreshedBooking.bookingCode,
      passengerName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim(),
      nationalId: req.user.role === 'admin' ? null : req.user.nationalId || null,
      seatNumbers: refreshedBooking.selectedSeats,
      checkedInAt: refreshedBooking.checkedInAt || null,
      status: refreshedBooking.bookingStatus,
      from: trip?.departureCity,
      to: trip?.destinationCity,
      departureTerminal: trip?.departureTerminal,
      destinationTerminal: trip?.destinationTerminal,
      departureTime: trip?.departureTime,
      estimatedArrivalTime: trip?.estimatedArrivalTime
    }];
  res.json({
    status: refreshedPayment.status,
    paymentStatus: refreshedBooking.paymentStatus,
    bookingStatus: refreshedBooking.bookingStatus,
    refundStatus: refreshedBooking.refundStatus,
    booking: refreshedBooking.bookingStatus === 'confirmed' || refreshedBooking.bookingStatus === 'checked_in'
      ? {
          bookingId: refreshedBooking.bookingCode,
          qrCode: refreshedBooking.qrCode,
          passengerName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim(),
          tripId: trip?._id,
          from: trip?.departureCity,
          to: trip?.destinationCity,
          departureTime: trip?.departureTime,
          estimatedArrivalTime: trip?.estimatedArrivalTime,
          seatNumbers: refreshedBooking.selectedSeats,
          status: refreshedBooking.bookingStatus,
          tickets: passengerTickets
        }
      : null,
    paidAt: refreshedPayment.paidAt || null,
    checkoutUrl: refreshedPayment.paymentGatewayResponse?.checkoutUrl || null,
    refundedAmount: refreshedPayment.refundedAmount || 0
  });
});

exports.verifyTripPayment = asyncHandler(async (req, res) => {
  const { tripId } = req.params;
  const trip = await Trip.findById(tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (trip.passenger?.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to verify this payment' });
  }

  const payment = await Payment.findOne({
    trip: tripId,
    passenger: trip.passenger,
    type: 'trip_payment',
    method: 'chapa'
  }).sort({ createdAt: -1 });
  if (!payment) return res.status(404).json({ error: 'No Chapa payment found for this trip' });

  if (payment.status !== 'completed') {
    const verification = await verifyChapaTransaction(payment.transactionId);
    await settleChapaPayment(payment, verification);
    const refreshedPayment = await Payment.findById(payment._id).select('status paidAt');
    return res.json({
      status: refreshedPayment?.status || payment.status,
      paidAt: refreshedPayment?.paidAt || null
    });
  }

  return res.json({ status: payment.status, paidAt: payment.paidAt || null });
});

const expireStalePendingTripPayment = async (payment) => {
  if (!payment || !['pending', 'processing'].includes(payment.status)) return payment;
  const ageMs = Date.now() - new Date(payment.createdAt || Date.now()).getTime();
  if (ageMs < STALE_PENDING_PAYMENT_MS) return payment;

  if (
    payment.method === 'chapa'
    && payment.transactionId
    && process.env.CHAPA_SECRET_KEY
    && process.env.NODE_ENV !== 'test'
  ) {
    try {
      const verification = await verifyChapaTransaction(payment.transactionId);
      const settled = await settleChapaPayment(payment, verification);
      if (settled) {
        return Payment.findById(payment._id);
      }
    } catch (error) {
      logger.warn('Chapa verify before stale payment expiry failed', {
        paymentId: payment._id,
        error: error.message
      });
    }
  }

  return Payment.findOneAndUpdate(
    { _id: payment._id, status: { $in: ['pending', 'processing'] } },
    {
      $set: {
        status: 'failed',
        updatedAt: new Date(),
        paymentGatewayResponse: {
          ...(payment.paymentGatewayResponse && typeof payment.paymentGatewayResponse === 'object'
            ? payment.paymentGatewayResponse
            : {}),
          expiredAt: new Date(),
          failureReason: 'Payment session expired without confirmation'
        }
      }
    },
    { new: true }
  ) || payment;
};

exports.verifyAndSettlePendingPayment = async (payment) => {
  if (!payment?.transactionId || payment.method !== 'chapa') return false;
  const verification = await verifyChapaTransaction(payment.transactionId);
  return settleChapaPayment(payment, verification);
};

exports.getTripPaymentStatus = asyncHandler(async (req, res) => {
  const { tripId } = req.params;
  const trip = await Trip.findById(tripId).select('passenger payment fare paymentMethod');
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (trip.passenger?.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to view this payment' });
  }

  let payment = trip.payment
    ? await Payment.findById(trip.payment)
    : await Payment.findOne({ trip: tripId, type: 'trip_payment' }).sort({ createdAt: -1 });
  payment = await expireStalePendingTripPayment(payment);

  const method = payment?.method || trip.paymentMethod || 'cash';
  const taxSettings = await getPlatformTaxSettings();
  const calculatedQuote = calculateTripPaymentBreakdown(trip.fare?.totalFare || 0, method, taxSettings);
  const hasStoredBreakdown = payment && Number(payment.fareAmount) > 0;
  const quote = hasStoredBreakdown
    ? {
        fareAmount: payment.fareAmount,
        taxAmount: payment.taxAmount,
        paymentProcessingFee: payment.paymentProcessingFee,
        totalAmount: payment.amount
      }
    : payment
      ? {
          fareAmount: payment.amount,
          taxAmount: 0,
          paymentProcessingFee: 0,
          totalAmount: payment.amount
        }
      : calculatedQuote;

  if (!payment) return res.json({ payment: null, quote });
  res.json({
    payment: {
      _id: payment._id,
      status: payment.status,
      method: payment.method,
      paidAt: payment.paidAt || null,
      amount: payment.amount,
      fareAmount: payment.fareAmount,
      taxAmount: payment.taxAmount,
      paymentProcessingFee: payment.paymentProcessingFee,
      checkoutUrl: payment.paymentGatewayResponse?.checkoutUrl || null
    },
    quote
  });
});

exports.chapaApproval = asyncHandler(async (req, res) => {
  const approvalSecret = process.env.CHAPA_APPROVAL_SECRET;
  if (!approvalSecret) {
    if (process.env.NODE_ENV === 'production') {
      logger.error('CHAPA_APPROVAL_SECRET not configured — approval webhook rejected');
      return res.status(500).json({ approved: false, message: 'Approval webhook not configured' });
    }
  } else {
    const signature = req.headers['chapa-signature'] || req.headers['x-chapa-signature'];
    const bodyString = req.rawBody ? req.rawBody.toString() : JSON.stringify(req.body || {});
    const payloadHash = crypto.createHmac('sha256', approvalSecret).update(bodyString).digest('hex');
    if (!signature || !timingSafeEqualHex(String(signature), payloadHash)) {
      logger.warn('Chapa approval webhook rejected: bad signature', { ip: req.ip, reference: req.body?.reference });
      return res.status(400).json({ approved: false, message: 'Invalid signature' });
    }
  }

  const { reference, amount, bank } = req.body || {};
  logger.info('Chapa transfer pending server approval', { reference, amount, bank });

  const payment = await Payment.findOne({ transactionId: reference });
  if (!payment) {
    logger.warn('Chapa approval for unknown reference', { reference });
    return res.status(400).json({ approved: false, message: 'Unknown reference' });
  }

  payment.status = 'processing';
  await payment.save();

  res.json({ approved: true });
});

exports.chapaWebhook = asyncHandler(async (req, res) => {
  logger.info('Chapa webhook received', {
    event: req.body?.event,
    status: req.body?.status,
    tx_ref: req.body?.tx_ref,
    reference: req.body?.reference,
    method: req.body?.payment_method,
    ip: req.ip,
    headers: Object.keys(req.headers).filter(h => h.toLowerCase().includes('signature'))
  });

  const secret = process.env.CHAPA_WEBHOOK_SECRET;
  if (!secret) {
    logger.error('CHAPA_WEBHOOK_SECRET not configured — webhook disabled');
    return res.status(500).json({ error: 'Webhook not configured' });
  }

  const bodyString = req.rawBody ? req.rawBody.toString() : JSON.stringify(req.body);

  const payloadHash = crypto.createHmac('sha256', secret).update(bodyString).digest('hex');
  const secretHash = crypto.createHmac('sha256', secret).update(secret).digest('hex');

  const signatures = [req.headers['chapa-signature'], req.headers['x-chapa-signature']].filter(Boolean);
  const valid = signatures.some(
    s => timingSafeEqualHex(String(s), payloadHash) || timingSafeEqualHex(String(s), secretHash)
  );

  if (!valid) {
    logger.warn('Invalid Chapa webhook signature', { ip: req.ip, tx_ref: req.body?.tx_ref });
    return res.status(401).json({ error: 'Invalid signature' });
  }

  const { tx_ref, status } = req.body;
  if (status === 'success') {
    const payment = await Payment.findOne({ transactionId: tx_ref });
    if (!payment) {
      logger.warn('Chapa webhook: payment not found for tx_ref', { tx_ref });
      return res.json({ status: 'ok' });
    }

    const verification = await verifyChapaTransaction(tx_ref);
    const settled = await settleChapaPayment(payment, verification);
    if (!settled) {
      logger.warn('Chapa webhook verification did not match payment', { tx_ref, paymentId: payment._id });
    } else {
      logger.info('Chapa webhook payment confirmed', { tx_ref, paymentId: payment._id });
    }
  }

  res.json({ status: 'ok' });
});
