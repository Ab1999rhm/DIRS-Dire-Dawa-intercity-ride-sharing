const {
  calculateFare,
  calculateCommission,
  calculateTripPaymentBreakdown,
  getSurgeMultiplier,
  selectPricingConfig
} = require('../src/services/pricingService');
const { calculateETA } = require('../src/services/rideMatchingService');
const { generateOTP } = require('../src/services/smsService');

describe('Pricing Service', () => {
  describe('calculateFare', () => {
    it('should calculate intra-city fare', () => {
      const fare = calculateFare('intra_city', 5, 10);
      expect(fare.baseFare).toEqual(50);
      expect(fare.distanceFare).toEqual(75);
      expect(fare.timeFare).toEqual(20);
      expect(fare.totalFare).toBeGreaterThan(0);
    });

    it('should calculate intercity fare', () => {
      const fare = calculateFare('intercity', 50, 60);
      expect(fare.baseFare).toEqual(150);
      expect(fare.distanceFare).toEqual(1000);
      expect(fare.totalFare).toBeGreaterThan(0);
    });

    it('should apply surge pricing', () => {
      const fare = calculateFare('intra_city', 5, 10, 1.5);
      expect(fare.surgeMultiplier).toEqual(1.5);
      expect(fare.totalFare).toBeGreaterThan(0);
    });

    it('should enforce minimum fare', () => {
      const fare = calculateFare('intra_city', 0.1, 1);
      expect(fare.totalFare).toBeGreaterThanOrEqual(fare.minimumFare);
    });

    it('uses the selected admin tariff and applies its surge and maximum fare', () => {
      const fare = calculateFare('intercity', 2, 5, 1, {
        baseFare: 50,
        perKmRate: 10,
        perMinuteRate: 2,
        minimumFare: 40,
        maximumFare: 120,
        surgePricing: { enabled: true, multiplier: 2 }
      });

      expect(fare.baseFare).toBe(50);
      expect(fare.distanceFare).toBe(20);
      expect(fare.timeFare).toBe(10);
      expect(fare.surgeMultiplier).toBe(2);
      expect(fare.totalFare).toBe(120);
    });
  });

  describe('selectPricingConfig', () => {
    it('prefers the active tariff for the requested ride and vehicle types', () => {
      const genericConfig = { vehicleType: 'all', rideType: 'all', _id: 'generic' };
      const vehicleConfig = { vehicleType: 'car', rideType: 'all', _id: 'vehicle' };
      const exactConfig = { vehicleType: 'car', rideType: 'intra_city', _id: 'exact' };

      expect(selectPricingConfig(
        [genericConfig, vehicleConfig, exactConfig],
        'intra_city',
        'car'
      )).toBe(exactConfig);
    });
  });

  describe('calculateCommission', () => {
    it('should calculate commission correctly', () => {
      const result = calculateCommission(100);
      expect(result.platformCommission).toEqual(15);
      expect(result.driverEarnings).toEqual(85);
    });

    it('should handle zero amount', () => {
      const result = calculateCommission(0);
      expect(result.platformCommission).toEqual(0);
      expect(result.driverEarnings).toEqual(0);
    });
  });

  describe('calculateTripPaymentBreakdown', () => {
    it('adds Chapa tax and processing fee to the passenger total without reducing driver earnings', () => {
      const result = calculateTripPaymentBreakdown(1000, 'chapa');
      expect(result).toEqual({
        fareAmount: 1000,
        platformCommission: 150,
        taxAmount: 100,
        paymentProcessingFee: 27,
        totalAmount: 1127,
        driverEarnings: 850
      });
    });

    it('does not apply Chapa surcharges to other payment methods', () => {
      const result = calculateTripPaymentBreakdown(1000, 'wallet');
      expect(result.totalAmount).toEqual(1000);
      expect(result.taxAmount).toEqual(0);
      expect(result.paymentProcessingFee).toEqual(0);
      expect(result.driverEarnings).toEqual(850);
    });
  });

  describe('getSurgeMultiplier', () => {
    it('should return 1 when demand is low', () => {
      const multiplier = getSurgeMultiplier('intra_city', 5, 10);
      expect(multiplier).toEqual(1);
    });

    it('should return surge when demand is high', () => {
      const multiplier = getSurgeMultiplier('intra_city', 10, 5);
      expect(multiplier).toBeGreaterThan(1);
    });
  });
});

describe('Ride Matching Service', () => {
  describe('calculateETA', () => {
    it('should calculate ETA based on distance', () => {
      const eta = calculateETA(5000);
      expect(eta).toBeGreaterThan(0);
      expect(eta).toBeLessThan(60);
    });
  });
});

describe('SMS Service', () => {
  describe('generateOTP', () => {
    it('should generate 6-digit OTP', () => {
      const otp = generateOTP();
      expect(otp).toHaveLength(6);
      expect(/^\d+$/.test(otp)).toBe(true);
    });

    it('should generate unique OTPs', () => {
      const otp1 = generateOTP();
      const otp2 = generateOTP();
      expect(otp1).not.toEqual(otp2);
    });
  });
});
