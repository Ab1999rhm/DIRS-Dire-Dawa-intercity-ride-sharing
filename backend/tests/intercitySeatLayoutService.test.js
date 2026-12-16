const {
  getSeatPosition,
  makeDefaultSeatLayout,
  makeTripSeatLayout,
  normalizeVehicleSeatLayout
} = require('../src/services/intercitySeatLayoutService');

describe('intercity seat layout service', () => {
  it('generates a four-seat row with a physical aisle and continuous seat codes', () => {
    expect(makeDefaultSeatLayout(5)).toEqual([
      { seatId: '1A', row: 1, column: 1 },
      { seatId: '1B', row: 1, column: 2 },
      { seatId: '1C', row: 1, column: 4 },
      { seatId: '1D', row: 1, column: 5 },
      { seatId: '2A', row: 2, column: 1 }
    ]);
  });

  it('uses a configured vehicle map for trips and resets seat statuses to available', () => {
    const configuredLayout = [
      { seatId: 'L-01', row: 1, column: 1 },
      { seatId: 'R-01', row: 1, column: 3 }
    ];

    expect(makeTripSeatLayout(2, configuredLayout)).toEqual([
      { seatId: 'L-01', row: 1, column: 1, status: 'available' },
      { seatId: 'R-01', row: 1, column: 3, status: 'available' }
    ]);
  });

  it('rejects duplicate codes, duplicate positions, and layouts that do not match capacity', () => {
    expect(normalizeVehicleSeatLayout([
      { seatId: '1A', row: 1, column: 1 },
      { seatId: '1a', row: 1, column: 2 }
    ], 2).error).toMatch(/codes must be unique/i);

    expect(normalizeVehicleSeatLayout([
      { seatId: '1A', row: 1, column: 1 },
      { seatId: '1B', row: 1, column: 1 }
    ], 2).error).toMatch(/unique position/i);

    expect(normalizeVehicleSeatLayout([
      { seatId: '1A', row: 1, column: 1 }
    ], 2).error).toMatch(/exactly 2 seats/i);
  });

  it('derives physical positions for existing trips without stored coordinates', () => {
    expect(getSeatPosition({ seatId: '2D' })).toEqual({ row: 2, column: 4 });
    expect(getSeatPosition({ seatId: 'custom-seat' })).toEqual({ row: null, column: null });
  });
});
