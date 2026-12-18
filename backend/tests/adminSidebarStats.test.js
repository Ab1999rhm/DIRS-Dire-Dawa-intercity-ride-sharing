jest.mock('../src/models/Driver', () => ({
  countDocuments: jest.fn()
}));
jest.mock('../src/models/Trip', () => ({
  countDocuments: jest.fn()
}));

const Driver = require('../src/models/Driver');
const Trip = require('../src/models/Trip');
const adminController = require('../src/controllers/admin/adminController');

const invoke = (handler) => new Promise((resolve, reject) => {
  const res = {
    json(body) {
      resolve(body);
      return this;
    }
  };
  handler({}, res, reject);
});

describe('admin sidebar stats', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns only online driver and active trip counts', async () => {
    Driver.countDocuments.mockResolvedValue(7);
    Trip.countDocuments.mockResolvedValue(3);

    await expect(invoke(adminController.getSidebarStats)).resolves.toEqual({
      activeDrivers: 7,
      activeTrips: 3
    });

    expect(Driver.countDocuments).toHaveBeenCalledWith({ isOnline: true });
    expect(Trip.countDocuments).toHaveBeenCalledWith({
      status: { $in: ['in_progress', 'boarding'] }
    });
  });
});
