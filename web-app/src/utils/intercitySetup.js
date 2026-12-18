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
  minimumFare
}) => ({
  vehicleType,
  rideType: 'intercity',
  zoneId,
  baseFare: Number(baseFare),
  perKmRate: Number(perKmRate),
  perMinuteRate: Number(perMinuteRate),
  minimumFare: Number(minimumFare),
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
