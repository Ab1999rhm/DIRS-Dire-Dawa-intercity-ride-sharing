const DRAFT_VERSION = 2;
const MAX_BOOKING_STEP = 7;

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
  if (!draft || ![1, DRAFT_VERSION].includes(draft.version)) return null;

  const selectedVehicleId = typeof draft.selectedVehicleId === 'string'
    ? draft.selectedVehicleId
    : null;
  const selectedVehicle = vehicleCategories.find(vehicle => vehicle.id === selectedVehicleId) || null;
  const requestedStep = Number(draft.bookingStep);
  let bookingStep = Number.isInteger(requestedStep)
    ? Math.max(1, Math.min(draft.version === 1 ? 8 : MAX_BOOKING_STEP, requestedStep))
    : 1;
  const rideType = ['intraCity', 'intercity'].includes(draft.rideType) ? draft.rideType : 'intraCity';
  if (draft.version === 1 && rideType !== 'intercity' && bookingStep >= 6) {
    bookingStep -= 1;
  }
  const passengersCount = Number(draft.passengersCount);

  return {
    pickup: typeof draft.pickup === 'string' ? draft.pickup : '',
    dropoff: typeof draft.dropoff === 'string' ? draft.dropoff : '',
    pickupCoords: normalizeCoordinates(draft.pickupCoords),
    dropoffCoords: normalizeCoordinates(draft.dropoffCoords),
    pickupPlaceId: typeof draft.pickupPlaceId === 'string' ? draft.pickupPlaceId : null,
    dropoffPlaceId: typeof draft.dropoffPlaceId === 'string' ? draft.dropoffPlaceId : null,
    rideType,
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
    scheduledTime: typeof draft.scheduledTime === 'string' ? draft.scheduledTime : ''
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
  );
  if (!hasDraft) return null;

  const serializedDraft = { ...draft, version: DRAFT_VERSION };
  delete serializedDraft.promoCode;
  return JSON.stringify(serializedDraft);
};
