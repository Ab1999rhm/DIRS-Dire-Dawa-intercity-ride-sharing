const DEFAULT_SEATS_PER_ROW = 4;
const DEFAULT_AISLE_AFTER = 2;
const MAX_CAPACITY = 30;
const MAX_SEATS_PER_ROW = 8;

function makeDefaultSeatLayout(capacity) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
    throw new RangeError(`Vehicle capacity must be between 1 and ${MAX_CAPACITY} seats`);
  }

  const seats = [];
  for (let seatNumber = 1; seatNumber <= capacity; seatNumber += 1) {
    const row = Math.ceil(seatNumber / DEFAULT_SEATS_PER_ROW);
    const columnInRow = (seatNumber - 1) % DEFAULT_SEATS_PER_ROW;
    seats.push({
      seatId: `${row}${String.fromCharCode(65 + columnInRow)}`,
      row,
      column: columnInRow < DEFAULT_AISLE_AFTER ? columnInRow + 1 : columnInRow + 2
    });
  }
  return seats;
}

function normalizeVehicleSeatLayout(layout, capacity) {
  if (!Array.isArray(layout)) {
    return { error: 'Seat layout must be a list of seats' };
  }
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
    return { error: `Vehicle capacity must be between 1 and ${MAX_CAPACITY} seats` };
  }
  if (layout.length === 0) return { seatLayout: [] };
  if (layout.length !== capacity) {
    return { error: `Seat layout must contain exactly ${capacity} seats` };
  }

  const seatIds = new Set();
  const positions = new Set();
  const rows = new Set();
  const normalized = [];

  for (const seat of layout) {
    const seatId = typeof seat?.seatId === 'string' ? seat.seatId.trim() : '';
    const row = Number(seat?.row);
    const column = Number(seat?.column);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,11}$/.test(seatId)) {
      return { error: 'Each seat needs a valid code of 1 to 12 letters, numbers, hyphens, or underscores' };
    }
    if (!Number.isInteger(row) || row < 1 || row > MAX_CAPACITY) {
      return { error: 'Seat rows must be whole numbers between 1 and 30' };
    }
    if (!Number.isInteger(column) || column < 1 || column > MAX_SEATS_PER_ROW + 1) {
      return { error: `Seat columns must be whole numbers between 1 and ${MAX_SEATS_PER_ROW + 1}` };
    }

    const normalizedSeatId = seatId.toLowerCase();
    const position = `${row}:${column}`;
    if (seatIds.has(normalizedSeatId)) return { error: 'Seat codes must be unique' };
    if (positions.has(position)) return { error: 'Each seat must have a unique position in its row' };
    seatIds.add(normalizedSeatId);
    positions.add(position);
    rows.add(row);
    normalized.push({ seatId, row, column });
  }

  const rowNumbers = [...rows].sort((a, b) => a - b);
  if (rowNumbers.some((row, index) => row !== index + 1)) {
    return { error: 'Seat rows must be numbered consecutively starting at 1' };
  }
  if (rowNumbers.some(row => normalized.filter(seat => seat.row === row).length > MAX_SEATS_PER_ROW)) {
    return { error: `A seat row cannot contain more than ${MAX_SEATS_PER_ROW} seats` };
  }

  normalized.sort((a, b) => a.row - b.row || a.column - b.column);
  return { seatLayout: normalized };
}

function makeTripSeatLayout(capacity, configuredLayout = []) {
  const configured = normalizeVehicleSeatLayout(configuredLayout, capacity);
  if (configured.error) throw new Error(configured.error);
  const seats = configured.seatLayout.length
    ? configured.seatLayout
    : makeDefaultSeatLayout(capacity);
  return seats.map(seat => ({ ...seat, status: 'available' }));
}

function getSeatPosition(seat) {
  if (Number.isInteger(seat?.row) && Number.isInteger(seat?.column)) {
    return { row: seat.row, column: seat.column };
  }

  const legacySeatId = /^(\d+)([A-Z])$/i.exec(String(seat?.seatId || ''));
  if (!legacySeatId) return { row: null, column: null };
  return {
    row: Number(legacySeatId[1]),
    column: legacySeatId[2].toUpperCase().charCodeAt(0) - 64
  };
}

module.exports = {
  getSeatPosition,
  makeDefaultSeatLayout,
  makeTripSeatLayout,
  normalizeVehicleSeatLayout
};
