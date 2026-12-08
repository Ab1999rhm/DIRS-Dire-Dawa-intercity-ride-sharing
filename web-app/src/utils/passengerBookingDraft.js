const DRAFT_VERSION = 1;
const MAX_BOOKING_STEP = 8;

export const passengerBookingDraftKey = (userId) => (
  userId ? `dirs-passenger-booking-draft-${userId}` : null
);

const normalizeCoordinates = (coordinates) => (
  Array.isArray(coordinates)
    && coordinates.length === 2
    && coordinates.every(value => Number.isFinite(Number(value)))
    ? coordinates.map(Number)
    : null
);

export const parsePassengerBookingDraft = (serializedDraft, vehicleCategories = []) => {
  let draft;
  try {
    draft = JSON.parse(serializedDraft);
  } catch (_) {
    return null;
  }
  if (!draft || draft.version !== DRAFT_VERSION) return null;

  const selectedVehicleId = typeof draft.selectedVehicleId === 'string'
    ? draft.selectedVehicleId
    : null;
  const selectedVehicle = vehicleCategories.find(vehicle => vehicle.id === selectedVehicleId) || null;
  const requestedStep = Number(draft.bookingStep);
  const bookingStep = Number.isInteger(requestedStep)
    ? Math.max(1, Math.min(MAX_BOOKING_STEP, requestedStep))
    : 1;
  const passengersCount = Number(draft.passengersCount);

  return {
    pickup: typeof draft.pickup === 'string' ? draft.pickup : '',
    dropoff: typeof draft.dropoff === 'string' ? draft.dropoff : '',
    pickupCoords: normalizeCoordinates(draft.pickupCoords),
    dropoffCoords: normalizeCoordinates(draft.dropoffCoords),
    pickupPlaceId: typeof draft.pickupPlaceId === 'string' ? draft.pickupPlaceId : null,
    dropoffPlaceId: typeof draft.dropoffPlaceId === 'string' ? draft.dropoffPlaceId : null,
    rideType: ['intraCity', 'intercity'].includes(draft.rideType) ? draft.rideType : 'intraCity',
    selectedVehicle,
    bookingStep: selectedVehicleId && !selectedVehicle ? Math.min(bookingStep, 2) : bookingStep,
    paymentMethod: typeof draft.paymentMethod === 'string' ? draft.paymentMethod : 'cash',
    selectedSeats: Array.isArray(draft.selectedSeats)
      ? draft.selectedSeats.filter(seat => typeof seat === 'string')
      : [],
    passengersCount: Number.isInteger(passengersCount) && passengersCount > 0 && passengersCount <= 30
      ? passengersCount
      : 1,
    scheduleEnabled: Boolean(draft.scheduleEnabled),
    scheduledTime: typeof draft.scheduledTime === 'string' ? draft.scheduledTime : '',
    promoCode: typeof draft.promoCode === 'string' ? draft.promoCode : ''
  };
};

export const serializePassengerBookingDraft = (draft) => {
  const hasDraft = Boolean(
    draft.pickup
    || draft.dropoff
    || draft.pickupCoords
    || draft.dropoffCoords
    || draft.bookingStep > 1
    || draft.selectedVehicleId
    || draft.selectedSeats.length
    || draft.scheduledTime
    || draft.promoCode
  );
  if (!hasDraft) return null;

  return JSON.stringify({ ...draft, version: DRAFT_VERSION });
};
