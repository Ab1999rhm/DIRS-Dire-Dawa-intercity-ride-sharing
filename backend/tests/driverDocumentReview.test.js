jest.mock('../src/models/Driver', () => ({
  findById: jest.fn()
}));
jest.mock('../src/services/notificationService', () => ({
  createNotification: jest.fn().mockResolvedValue(undefined)
}));

const Driver = require('../src/models/Driver');
const { createNotification } = require('../src/services/notificationService');
const adminController = require('../src/controllers/admin/adminController');

const invoke = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      resolve({ statusCode: this.statusCode, body });
      return this;
    }
  };
  handler(req, res, reject);
});

describe('admin driver document review', () => {
  const adminId = 'admin-id';
  let driver;

  beforeEach(() => {
    jest.clearAllMocks();
    driver = {
      _id: 'driver-id',
      user: 'driver-user-id',
      verificationStatus: 'approved',
      verifiedAt: new Date(),
      verifiedBy: 'previous-admin-id',
      licensePhoto: 'https://example.com/license.jpg',
      documents: {
        licensePhoto: {
          data: 'https://example.com/license.jpg',
          status: 'pending'
        }
      },
      save: jest.fn().mockResolvedValue(undefined)
    };
    Driver.findById.mockResolvedValue(driver);
  });

  it('saves an approved status and reviewer details on only the selected document', async () => {
    const result = await invoke(adminController.reviewDriverDocument, {
      params: { driverId: 'driver-id', docType: 'licensePhoto' },
      body: { status: 'approved' },
      user: { _id: adminId }
    });

    expect(result.statusCode).toBe(200);
    expect(driver.documents.licensePhoto).toMatchObject({
      data: 'https://example.com/license.jpg',
      status: 'approved',
      reviewedBy: adminId,
      reviewNotes: null
    });
    expect(driver.save).toHaveBeenCalledTimes(1);
    expect(createNotification).toHaveBeenCalledWith(
      'driver-user-id',
      'document_update',
      'Document Approved',
      'Your license document has been approved.'
    );
  });

  it('requires a rejection reason and rejects unsupported document types', async () => {
    const missingReason = await invoke(adminController.reviewDriverDocument, {
      params: { driverId: 'driver-id', docType: 'licensePhoto' },
      body: { status: 'rejected' },
      user: { _id: adminId }
    });
    const unsupported = await invoke(adminController.reviewDriverDocument, {
      params: { driverId: 'driver-id', docType: 'vehiclePhoto' },
      body: { status: 'approved' },
      user: { _id: adminId }
    });

    expect(missingReason.statusCode).toBe(400);
    expect(unsupported.statusCode).toBe(400);
    expect(driver.save).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('moves an approved driver back to review when a document is rejected', async () => {
    const result = await invoke(adminController.reviewDriverDocument, {
      params: { driverId: 'driver-id', docType: 'licensePhoto' },
      body: { status: 'rejected', reason: 'Image is unreadable' },
      user: { _id: adminId }
    });

    expect(result.statusCode).toBe(200);
    expect(driver.documents.licensePhoto).toMatchObject({
      status: 'rejected',
      reviewNotes: 'Image is unreadable'
    });
    expect(driver.verificationStatus).toBe('pending');
    expect(driver.verifiedAt).toBeNull();
    expect(driver.verifiedBy).toBeNull();
  });
});
