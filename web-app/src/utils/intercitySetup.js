export const parseSeatLayout = (value) => {
  const rows = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!rows.length) return [];

  return rows.flatMap((line, rowIndex) => {
    const sides = line.split('|');
    if (sides.length > 2) throw new Error(`Row ${rowIndex + 1} can contain only one aisle separator`);
    const leftSeats = sides[0].split(/[\s,]+/).filter(Boolean);
    const rightSeats = sides.length === 2 ? sides[1].split(/[\s,]+/).filter(Boolean) : [];
    if (!leftSeats.length && !rightSeats.length) throw new Error(`Enter seats for row ${rowIndex + 1}`);
    return [
      ...leftSeats.map((seatId, index) => ({ seatId, row: rowIndex + 1, column: index + 1 })),
      ...rightSeats.map((seatId, index) => ({
        seatId,
        row: rowIndex + 1,
        column: leftSeats.length + index + 2
      }))
    ];
  });
};

export const formatSeatLayout = (layout = []) => {
  if (!Array.isArray(layout) || !layout.length) return '';
  const rows = new Map();
  layout.forEach(seat => {
    if (!rows.has(seat.row)) rows.set(seat.row, []);
    rows.get(seat.row).push(seat);
  });
  return [...rows.entries()]
    .sort(([firstRow], [secondRow]) => firstRow - secondRow)
    .map(([, seats]) => {
      const orderedSeats = seats.slice().sort((first, second) => first.column - second.column);
      const aisleIndex = orderedSeats.findIndex((seat, index) => (
        index > 0 && seat.column > orderedSeats[index - 1].column + 1
      ));
      if (aisleIndex === -1) return orderedSeats.map(seat => seat.seatId).join(' ');
      return `${orderedSeats.slice(0, aisleIndex).map(seat => seat.seatId).join(' ')} | ${orderedSeats.slice(aisleIndex).map(seat => seat.seatId).join(' ')}`;
    })
    .join('\n');
};

export const buildIntercityTariffPayload = ({
  vehicleType,
  zoneId,
  baseFare,
  perKmRate,
  perMinuteRate,
  minimumFare,
  maximumFare = 1000
}) => ({
  vehicleType,
  rideType: 'intercity',
  zoneId,
  baseFare: Number(baseFare),
  perKmRate: Number(perKmRate),
  perMinuteRate: Number(perMinuteRate),
  minimumFare: Number(minimumFare),
  maximumFare: Math.min(Number(maximumFare) || 1000, 1000),
  surgePricing: { enabled: false, multiplier: 1 }
});

export const isIntercitySetupReady = ({
  destinationCity,
  categoryName,
  vehicleId,
  driverId,
  fareQuote,
  departureTime,
  vehicleActive = true
}) => Boolean(
  destinationCity
  && categoryName
  && vehicleId
  && driverId
  && vehicleActive
  && fareQuote
  && departureTime
);

export const getAssignedDriverUserId = (vehicle) => {
  const assignedUser = vehicle?.driver?.user;
  if (typeof assignedUser === 'string') return assignedUser;
  return String(assignedUser?._id || assignedUser?.id || '');
};

export const getExistingVehicleSetup = (vehicle, categories = []) => {
  if (!vehicle) return null;
  const category = categories.find(item => item.name === vehicle.vehicleType);
  const driverId = getAssignedDriverUserId(vehicle);
  const fallbackCategory = {
    _id: '',
    name: vehicle.vehicleType || '',
    displayName: vehicle.vehicleType || '',
    capacity: Number(vehicle.capacity) || 30,
    serviceType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  };
  return {
    trip: {
      vehicle: String(vehicle._id || ''),
      driver: driverId
    },
    category: category ? {
      _id: category._id,
      name: category.name,
      displayName: category.displayName || category.name,
      capacity: category.capacity?.passengers || Number(vehicle.capacity) || 30,
      serviceType: 'intercity',
      supportsSharedSeats: true,
      supportsSeatSelection: true
    } : {
      ...fallbackCategory,
      _id: 'selected-vehicle-category'
    },
    vehicleForm: {
      vehicleType: vehicle.vehicleType || '',
      serviceType: vehicle.serviceType || 'intercity',
      make: vehicle.make || '',
      model: vehicle.model || '',
      year: Number(vehicle.year) || new Date().getFullYear(),
      color: vehicle.color || '',
      plateNumber: vehicle.plateNumber || '',
      capacity: Number(vehicle.capacity) || 1,
      driver: driverId,
      vehiclePhoto: vehicle.vehiclePhoto || '',
      registrationPhoto: vehicle.registrationPhoto || '',
      insurancePhoto: vehicle.insurancePhoto || '',
      registrationExpiry: vehicle.registrationExpiry ? String(vehicle.registrationExpiry).slice(0, 10) : '',
      insuranceExpiry: vehicle.insuranceExpiry ? String(vehicle.insuranceExpiry).slice(0, 10) : ''
    }
  };
};
