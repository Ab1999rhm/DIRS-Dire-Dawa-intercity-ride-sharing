const RideRequest = require('../models/RideRequest');
const Trip = require('../models/Trip');
const Driver = require('../models/Driver');
const User = require('../models/User');
const VehicleTrip = require('../models/VehicleTrip');
const Payment = require('../models/Payment');
const PlatformSettings = require('../models/PlatformSettings');
const logger = require('../config/logger');
const { createNotification, notifyRideUpdate } = require('./notificationService');
const socketManager = require('../sockets/socketManager');

const STALE_PENDING_PAYMENT_MINUTES = 30;

const DEFAULT_INTRA_SETTINGS = {
  driverAcceptTimeoutSeconds: 30,
  driverArrivalGraceMinutes: 10,
  autoCancelDriverNoShowMinutes: 20
};

async function getIntraCityWatchdogSettings() {
  const settings = await PlatformSettings.findOne({ isActive: true })
    .select('intraCity')
    .lean();
  const intraCity = settings?.intraCity || {};
  return {
    driverAcceptTimeoutSeconds: Number.isFinite(Number(intraCity.driverAcceptTimeoutSeconds))
      ? Number(intraCity.driverAcceptTimeoutSeconds)
      : DEFAULT_INTRA_SETTINGS.driverAcceptTimeoutSeconds,
    driverArrivalGraceMinutes: Number.isFinite(Number(intraCity.driverArrivalGraceMinutes))
      ? Number(intraCity.driverArrivalGraceMinutes)
      : DEFAULT_INTRA_SETTINGS.driverArrivalGraceMinutes,
    autoCancelDriverNoShowMinutes: Number.isFinite(Number(intraCity.autoCancelDriverNoShowMinutes))
      ? Number(intraCity.autoCancelDriverNoShowMinutes)
      : DEFAULT_INTRA_SETTINGS.autoCancelDriverNoShowMinutes
  };
}

function emitSocket(room, event, payload) {
  if (!socketManager.isInitialized()) return;
  socketManager.getIO().to(room).emit(event, payload);
}

async function expirePendingDriverSelections(now, acceptTimeoutSeconds) {
  const cutoff = new Date(now.getTime() - acceptTimeoutSeconds * 1000);
  const timedOutRequests = await RideRequest.find({
    status: 'pending',
    driverSelectionPending: true,
    selectedDriver: { $ne: null },
    driverSelectedAt: { $ne: null, $lte: cutoff }
  }).select('_id passenger selectedDriver');

  for (const reqDoc of timedOutRequests) {
    const previousDriverId = reqDoc.selectedDriver;
    const updated = await RideRequest.findOneAndUpdate(
      {
        _id: reqDoc._id,
        status: 'pending',
        driverSelectionPending: true,
        selectedDriver: previousDriverId,
        driverSelectedAt: { $lte: cutoff }
      },
      { $set: { selectedDriver: null, driverSelectedAt: null } },
      { new: true }
    );
    if (!updated) continue;

    const driver = await Driver.findById(previousDriverId).select('user');
    if (driver?.user) {
      emitSocket(`user_${driver.user}`, 'ride_request_expired', {
        rideRequestId: updated._id,
        reason: 'Driver did not respond in time'
      });
      await createNotification(
        driver.user,
        'ride_cancelled',
        'Ride request expired',
        'A ride request assigned to you timed out before acceptance.',
        { rideRequestId: updated._id },
        'in_app'
      );
    }

    emitSocket(`user_${updated.passenger}`, 'driver_selection_timeout', {
      rideRequestId: updated._id,
      message: 'The selected driver did not accept in time. Please choose another driver.'
    });
  }
}

async function handleDelayedAndNoShowTrips(now, { driverArrivalGraceMinutes, autoCancelDriverNoShowMinutes }) {
  const arrivingTrips = await Trip.find({ status: 'driver_arriving' })
    .populate('driver', 'user');

  const admins = await User.find({ role: 'admin' }).select('_id');

  for (const trip of arrivingTrips) {
    const acceptedAt = trip.acceptedAt ? new Date(trip.acceptedAt) : new Date(trip.createdAt);
    const baseEta = trip.estimatedArrivalAt
      ? new Date(trip.estimatedArrivalAt)
      : new Date(acceptedAt.getTime() + 10 * 60_000);
    const warningCutoff = new Date(baseEta.getTime() + driverArrivalGraceMinutes * 60_000);

    if (now >= warningCutoff && !trip.lateWarningSentAt) {
      const flagged = await Trip.findOneAndUpdate(
        { _id: trip._id, status: 'driver_arriving', lateWarningSentAt: null },
        { $set: { lateWarningSentAt: now } },
        { new: true }
      );
      if (flagged) {
        if (trip.driver?.user) {
          await createNotification(
            trip.driver.user,
            'driver_late_warning',
            'Pickup delay warning',
            'You are past the expected pickup time. Please proceed to the passenger or cancel the ride.',
            { tripId: trip._id },
            'in_app'
          );
          emitSocket(`user_${trip.driver.user}`, 'driver_late_warning', { tripId: trip._id });
        }

        await createNotification(
          trip.passenger,
          'driver_delayed',
          'Driver is running late',
          'Your driver is delayed beyond the expected arrival time. You may wait or cancel without penalty.',
          { tripId: trip._id },
          'in_app'
        );
        emitSocket(`user_${trip.passenger}`, 'driver_delayed', {
          tripId: trip._id,
          message: 'Your driver is running late. You can wait or cancel this ride.'
        });

        emitSocket('admins', 'trip_delay_alert', {
          tripId: trip._id,
          driverId: trip.driver?._id || null,
          passengerId: trip.passenger,
          acceptedAt,
          estimatedArrivalAt: baseEta
        });
        await Promise.all(admins.map(admin => createNotification(
          admin._id,
          'trip_delay_alert',
          'Driver late for pickup',
          `Driver has not arrived for trip #${trip._id} within the ${driverArrivalGraceMinutes}-minute grace window.`,
          { tripId: trip._id },
          'in_app'
        )));
      }
    }

    if (autoCancelDriverNoShowMinutes > 0) {
      const noShowCutoff = new Date(acceptedAt.getTime() + autoCancelDriverNoShowMinutes * 60_000);
      if (now >= noShowCutoff) {
        const reason = `Automatically cancelled: driver did not arrive within ${autoCancelDriverNoShowMinutes} minutes`;
        const cancelledTrip = await Trip.findOneAndUpdate(
          { _id: trip._id, status: 'driver_arriving' },
          {
            $set: {
              status: 'cancelled',
              noShow: true,
              noShowParty: 'driver',
              noShowReason: reason,
              cancellationReason: reason,
              cancelledBy: 'system',
              cancelledAt: now,
              routeDeviationActive: false,
              routeDeviationCount: 0
            },
            $unset: { liveShareTokenHash: 1 }
          },
          { new: true }
        );
        if (!cancelledTrip) continue;

        const rideRequest = await RideRequest.findByIdAndUpdate(
          trip.rideRequest,
          {
            $set: {
              status: 'cancelled',
              cancelledBy: 'system',
              cancellationReason: reason,
              cancelledAt: now
            }
          },
          { new: true }
        );

        if (rideRequest?.vehicleTrip && rideRequest.selectedSeats?.length) {
          const farePerSeat = (rideRequest.estimatedFare || 0) / Math.max(rideRequest.selectedSeats.length, 1);
          for (const seatId of rideRequest.selectedSeats) {
            await VehicleTrip.findOneAndUpdate(
              { _id: rideRequest.vehicleTrip, 'seats.seatId': seatId },
              {
                $set: { 'seats.$.status': 'available', 'seats.$.passenger': null, 'seats.$.rideRequest': null },
                $pull: { passengers: rideRequest._id },
                $inc: { totalCollected: -farePerSeat }
              }
            );
          }
          const updatedVT = await VehicleTrip.findById(rideRequest.vehicleTrip);
          if (updatedVT && updatedVT.passengers.length === 0 && ['scheduled', 'boarding'].includes(updatedVT.status)) {
            updatedVT.status = 'cancelled';
            updatedVT.cancelledBy = 'system';
            updatedVT.cancellationReason = reason;
            updatedVT.cancelledAt = now;
            await updatedVT.save();
          }
        }

        if (trip.driver?._id) {
          await Driver.findByIdAndUpdate(trip.driver._id, {
            $inc: { noShows: 1, cancelledTrips: 1 },
            $set: { isAvailable: true, currentTrip: null }
          });
          if (trip.driver.user) {
            await createNotification(
              trip.driver.user,
              'no_show',
              'Ride cancelled due to no-show',
              reason,
              { tripId: trip._id },
              'in_app'
            );
            emitSocket(`user_${trip.driver.user}`, 'trip_status', {
              tripId: trip._id,
              status: 'cancelled',
              reason
            });
          }
        }

        await notifyRideUpdate(trip.passenger, 'ride_cancelled', {
          tripId: trip._id,
          reason
        });
        emitSocket(`trip_${trip._id}`, 'trip_status', { tripId: trip._id, status: 'cancelled', reason });
        emitSocket(`user_${trip.passenger}`, 'trip_status', { tripId: trip._id, status: 'cancelled', reason });
        emitSocket('admins', 'trip_no_show_cancelled', { tripId: trip._id, party: 'driver', reason });
      }
    }
  }
}

async function expireStalePendingPayments(now, staleMinutes = STALE_PENDING_PAYMENT_MINUTES) {
  const cutoff = new Date(now.getTime() - staleMinutes * 60_000);
  const stalePayments = await Payment.find({
    type: { $in: ['trip_payment', 'top_up'] },
    status: { $in: ['pending', 'processing'] },
    createdAt: { $lte: cutoff }
  });

  if (!stalePayments.length) return 0;

  let expiredCount = 0;
  let verifyHelper = null;
  if (process.env.CHAPA_SECRET_KEY && process.env.NODE_ENV !== 'test') {
    try {
      verifyHelper = require('../controllers/payments/paymentController');
    } catch (_) {
      verifyHelper = null;
    }
  }

  for (const payment of stalePayments) {
    if (
      verifyHelper?.verifyAndSettlePendingPayment
      && payment.method === 'chapa'
      && payment.transactionId
      && !/^TEST-/i.test(payment.transactionId)
    ) {
      try {
        const settled = await verifyHelper.verifyAndSettlePendingPayment(payment);
        if (settled) continue;
      } catch (err) {
        logger.warn('Chapa verification during stale payment cleanup failed', {
          paymentId: payment._id,
          error: err.message
        });
      }
    }

    const updatedPayment = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: ['pending', 'processing'] } },
      {
        $set: {
          status: 'failed',
          updatedAt: now,
          paymentGatewayResponse: {
            ...(payment.paymentGatewayResponse && typeof payment.paymentGatewayResponse === 'object'
              ? payment.paymentGatewayResponse
              : {}),
            expiredAt: now,
            failureReason: 'Payment session expired without confirmation'
          }
        }
      },
      { new: true }
    );
    if (!updatedPayment) continue;
    expiredCount += 1;

    if (payment.rideRequest) {
      await RideRequest.updateOne(
        {
          _id: payment.rideRequest,
          paymentStatus: { $in: ['pending', 'processing'] }
        },
        { $set: { paymentStatus: 'failed' } }
      );
    }
  }

  return expiredCount;
}

async function expireOverdueScheduledIntraCityRequests(now, overdueMinutes = 20) {
  const graceMinutes = Math.max(15, Number(overdueMinutes) || 20);
  const cutoff = new Date(now.getTime() - graceMinutes * 60_000);
  const overdueRequests = await RideRequest.find({
    rideType: 'intra_city',
    status: 'pending',
    isScheduled: true,
    scheduledTime: { $ne: null, $lte: cutoff }
  }).select('_id passenger');

  for (const reqDoc of overdueRequests) {
    const reason = 'Scheduled ride expired with no driver assigned';
    const updated = await RideRequest.findOneAndUpdate(
      { _id: reqDoc._id, status: 'pending', isScheduled: true },
      {
        $set: {
          status: 'expired',
          driverSelectionPending: false,
          selectedDriver: null,
          driverSelectedAt: null,
          cancellationReason: reason,
          cancelledBy: 'system',
          cancelledAt: now
        }
      },
      { new: true }
    );
    if (!updated) continue;

    await notifyRideUpdate(updated.passenger, 'ride_cancelled', {
      rideRequestId: updated._id,
      reason
    });
    emitSocket(`user_${updated.passenger}`, 'trip_status', {
      rideRequestId: updated._id,
      status: 'expired',
      reason
    });
  }
}

async function processRideWatchdogs(now = new Date()) {
  const settings = await getIntraCityWatchdogSettings();
  await expirePendingDriverSelections(now, settings.driverAcceptTimeoutSeconds);
  await handleDelayedAndNoShowTrips(now, settings);
  await expireOverdueScheduledIntraCityRequests(now, settings.autoCancelDriverNoShowMinutes);
  await expireStalePendingPayments(now);
}

function startRideWatchdogService() {
  let sweepInProgress = false;
  const runSweep = async () => {
    if (sweepInProgress) return;
    sweepInProgress = true;
    try {
      await processRideWatchdogs();
    } catch (error) {
      logger.error('Ride watchdog sweep failed', { error: error.message });
    } finally {
      sweepInProgress = false;
    }
  };
  runSweep();
  return setInterval(runSweep, 30000);
}

module.exports = {
  processRideWatchdogs,
  startRideWatchdogService
};
