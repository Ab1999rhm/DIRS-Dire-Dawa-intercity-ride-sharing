const {
  calculateFare,
  calculateCommission,
  calculateTripPaymentBreakdown,
  getSurgeMultiplier,
  getPricingContext,
  selectPricingConfig
} = require('../src/services/pricingService');
const { calculateETA } = require('../src/services/rideMatchingService');
const { generateOTP } = require('../src/services/smsService');
const VehicleCategory = require('../src/models/VehicleCategory');
const PricingConfigModel = require('../src/models/PricingConfig');
const ServiceZone = require('../src/models/ServiceZone');
const {
  getVehicleCategories,
  supportsRideType
} = require('../src/services/vehicleCategoryService');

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

    it('prefers an exact route tariff over generic intercity tariffs', () => {
      const generic = { vehicleType: 'vip_bus', rideType: 'intercity', _id: 'generic' };
      const route = {
        vehicleType: 'vip_bus',
        rideType: 'intercity',
        departureCity: 'Dire Dawa',
        destinationCity: 'Adama',
        _id: 'route'
      };

      expect(selectPricingConfig(
        [generic, route],
        'intercity',
        'vip_bus',
        'Dire Dawa',
        'Adama'
      )._id).toBe('route');
    });

    it('prefers an exact route tariff over a generic tariff', () => {
      const generic = { vehicleType: 'vip_bus', rideType: 'intercity', _id: 'generic' };
      const route = {
        vehicleType: 'vip_bus',
        rideType: 'intercity',
        departureCity: 'Dire Dawa',
        destinationCity: 'Adama',
        _id: 'route'
      };

      expect(selectPricingConfig(
        [generic, route],
        'intercity',
        'vip_bus',
        'Dire Dawa',
        'Adama'
      )._id).toBe('route');
    });

    it('prefers an exact route tariff over generic intercity tariffs', () => {
      const generic = { vehicleType: 'vip_bus', rideType: 'intercity', _id: 'generic' };
      const route = {
        vehicleType: 'vip_bus',
        rideType: 'intercity',
        departureCity: 'Dire Dawa',
        destinationCity: 'Adama',
        _id: 'route'
      };

      expect(selectPricingConfig(
        [generic, route],
        'intercity',
        'vip_bus',
        'Dire Dawa',
        'Adama'
      )._id).toBe('route');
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
    it('adds admin-enabled VAT and Chapa processing fee without reducing driver earnings', () => {
      const result = calculateTripPaymentBreakdown(1000, 'chapa', {
        vatEnabled: true,
        vatRate: 10
      });
      expect(result).toEqual({
        fareAmount: 1000,
        platformCommission: 150,
        taxAmount: 100,
        paymentProcessingFee: 27,
        totalAmount: 1127,
        driverEarnings: 850
      });
    });

    it('uses the saved platform commission rate and gives the driver the remaining fare', () => {
      const result = calculateTripPaymentBreakdown(1000, 'wallet', {
        platformCommissionRate: 0.2
      });

      expect(result.platformCommission).toBe(200);
      expect(result.driverEarnings).toBe(800);
    });

    it('applies the Chapa fixed processing fee once to a multi-passenger transaction', () => {
      const result = calculateTripPaymentBreakdown(56.16, 'chapa', {
        vatEnabled: true,
        vatRate: 10
      });

      expect(result.fareAmount).toBe(56.16);
      expect(result.taxAmount).toBe(5.62);
      expect(result.paymentProcessingFee).toBe(3.4);
      expect(result.totalAmount).toBe(65.18);
    });

    it('applies enabled taxes to all payment methods but charges Chapa fees only for Chapa', () => {
      const result = calculateTripPaymentBreakdown(1000, 'wallet', {
        vatEnabled: true,
        vatRate: 10,
        serviceTaxEnabled: true,
        serviceTaxRate: 2
      });
      expect(result.totalAmount).toEqual(1120);
      expect(result.taxAmount).toEqual(120);
      expect(result.paymentProcessingFee).toEqual(0);
      expect(result.driverEarnings).toEqual(850);
    });

    it('does not add tax when all admin tax settings are disabled', () => {
      const result = calculateTripPaymentBreakdown(1000, 'chapa', {
        vatEnabled: false,
        vatRate: 10,
        serviceTaxEnabled: false,
        serviceTaxRate: 5
      });
      expect(result.taxAmount).toBe(0);
      expect(result.totalAmount).toBe(1027);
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

  describe('Vehicle Category Service', () => {
    afterEach(() => jest.restoreAllMocks());

    it('keeps built-in categories available and adds active admin-defined categories', async () => {
      jest.spyOn(VehicleCategory, 'find').mockReturnValue({
        sort: () => ({
          lean: async () => [{
            name: 'electric_car',
            displayName: 'Electric Car',
            capacity: { passengers: 4, luggage: 2 },
            serviceType: 'both',
            supportsSharedSeats: false,
            supportsSeatSelection: false,
            isActive: true
          }]
        })
      });

      const categories = await getVehicleCategories();
      const electricCar = categories.find((category) => category.name === 'electric_car');

      expect(categories.some((category) => category.name === 'car')).toBe(true);
      expect(electricCar.displayName).toBe('Electric Car');
      expect(supportsRideType(electricCar, 'intercity')).toBe(true);
      expect(supportsRideType(electricCar, 'intra_city')).toBe(true);
    });

    it('does not re-enable a built-in category that admin marked inactive', async () => {
      jest.spyOn(VehicleCategory, 'find').mockReturnValue({
        sort: () => ({
          lean: async () => [{ name: 'bus', isActive: false }]
        })
      });

      const categories = await getVehicleCategories();
      expect(categories.some((category) => category.name === 'bus')).toBe(false);
    });

    it('includes active custom categories when loading tariff configurations', async () => {
      jest.spyOn(VehicleCategory, 'find').mockReturnValue({
        sort: () => ({
          lean: async () => [{ name: 'electric_car', isActive: true }]
        })
      });
      jest.spyOn(ServiceZone, 'findOne').mockReturnValue({
        sort: () => ({
          select: () => ({
            lean: async () => ({ _id: 'zone-1' })
          })
        })
      });
      jest.spyOn(PricingConfigModel, 'find').mockReturnValue({
        sort: () => ({
          lean: async () => []
        })
      });

      const context = await getPricingContext([9.3, 41.1]);
      const pricingQuery = PricingConfigModel.find.mock.calls[0][0];

      expect(pricingQuery.vehicleType.$in).toContain('electric_car');
      expect(context.vehicleCategories.some((category) => category.name === 'electric_car')).toBe(true);
    });
  });
});
