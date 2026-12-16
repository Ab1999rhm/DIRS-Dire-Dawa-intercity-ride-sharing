const { getVehicleExpiryIssue } = require('../src/services/vehicleComplianceService');

describe('vehicle compliance dates', () => {
  const referenceDate = new Date('2026-12-16T12:00:00.000Z');

  it('requires registration and insurance expiry dates', () => {
    expect(getVehicleExpiryIssue({}, referenceDate)).toMatch(/registration expiry date is required/i);
  });

  it('rejects expired documents', () => {
    expect(getVehicleExpiryIssue({
      registrationExpiry: '2026-12-15',
      insuranceExpiry: '2027-01-15'
    }, referenceDate)).toMatch(/registration has expired/i);
  });

  it('accepts documents valid through the current day', () => {
    expect(getVehicleExpiryIssue({
      registrationExpiry: '2026-12-16',
      insuranceExpiry: '2027-01-15'
    }, referenceDate)).toBeNull();
  });
});
