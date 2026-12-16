import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import DriverVehicle from './DriverVehicle';
import DriverProfile from './DriverProfile';
import { vehiclesAPI, documentsAPI, authAPI, paymentsAPI, placesAPI } from '../../services/api';

const mockToastError = jest.fn();
const mockToastInfo = jest.fn();

jest.mock('../../components/common/FlexibleMap', () => () => null);

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({
    t: (key) => key,
    language: 'en',
    setLanguage: jest.fn(),
    availableLanguages: [{ code: 'en', name: 'English', flag: 'US' }]
  })
}));

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { _id: 'drv-user-1', firstName: 'Abebe', lastName: 'Tadesse', email: 'abebe@dirs.et', phoneNumber: '+251911000001' },
    setUser: jest.fn(),
    logout: jest.fn(),
    driverProfile: { verificationStatus: 'approved' }
  })
}));

jest.mock('../../components/common/Toast', () => ({
  useToast: () => ({
    success: jest.fn(),
    error: mockToastError,
    info: mockToastInfo,
    warning: jest.fn()
  })
}));

jest.mock('../../services/api', () => ({
  vehiclesAPI: {
    getCategories: jest.fn(),
    getMy: jest.fn(),
    getMyAssignments: jest.fn(),
    requestAssignment: jest.fn(),
    register: jest.fn(),
    updateMine: jest.fn()
  },
  documentsAPI: {
    get: jest.fn(),
    uploadVehicle: jest.fn()
  },
  authAPI: {
    updateProfile: jest.fn()
  },
  paymentsAPI: {
    getBanks: jest.fn()
  },
  placesAPI: {
    getAll: jest.fn()
  }
}));

describe('DriverVehicle and DriverProfile updates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    vehiclesAPI.getCategories.mockResolvedValue({ data: { categories: [{ name: 'car', displayName: 'Car', serviceType: 'both', capacity: { passengers: 4 } }] } });
    vehiclesAPI.getMyAssignments.mockResolvedValue({ data: { assignments: [] } });
    documentsAPI.get.mockResolvedValue({ data: {} });
    paymentsAPI.getBanks.mockResolvedValue({ data: { banks: [] } });
    placesAPI.getAll.mockResolvedValue({ data: { places: [] } });
  });

  test('renders one Edit button per vehicle (no duplicate edit button) and shows Pending Admin Approval', async () => {
    vehiclesAPI.getMy.mockResolvedValue({
      data: {
        vehicles: [
          { _id: 'v-1', make: 'Toyota', model: 'Corolla', plateNumber: 'AA-1111', vehicleType: 'car', serviceType: 'intra_city', capacity: 4, status: 'active', isActive: true },
          { _id: 'v-2', make: 'Hyundai', model: 'H1', plateNumber: 'AA-2222', vehicleType: 'minivan', serviceType: 'intercity', capacity: 12, status: 'inactive', isActive: false }
        ]
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <DriverVehicle />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const editButtons = [...container.querySelectorAll('button')].filter(btn => btn.textContent.trim() === 'common.edit');
    expect(editButtons).toHaveLength(2);
    expect(container.textContent).toContain('Pending Admin Approval');

    act(() => root.unmount());
    container.remove();
  });

  test('lets a driver request an already registered vehicle without creating a duplicate car', async () => {
    vehiclesAPI.getMy.mockResolvedValue({ data: { vehicles: [] } });
    vehiclesAPI.getMyAssignments.mockResolvedValue({ data: { assignments: [] } });
    vehiclesAPI.requestAssignment.mockResolvedValue({ data: { assignment: { _id: 'assignment-1' } } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<MemoryRouter><DriverVehicle /></MemoryRouter>);
      await Promise.resolve();
      await Promise.resolve();
    });

    const requestButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.includes('Request Existing Vehicle'));
    await act(async () => {
      requestButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    const plateInput = container.querySelector('input[name="plateNumber"]');
    const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      valueSetter.call(plateInput, 'AA-12345');
      plateInput.dispatchEvent(new Event('input', { bubbles: true }));
      plateInput.dispatchEvent(new Event('change', { bubbles: true }));
      const ownershipInput = container.querySelector('select[name="ownershipType"]');
      ownershipInput.value = 'self_owned';
      ownershipInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const form = [...container.querySelectorAll('form')]
      .find(node => node.textContent.includes('Submit Assignment Request'));
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(vehiclesAPI.requestAssignment).toHaveBeenCalledWith(expect.objectContaining({
      plateNumber: 'AA-12345',
      ownershipType: 'self_owned'
    }));

    act(() => root.unmount());
    container.remove();
  });

  test('requires a 16-digit Fayda ID before submitting driver profile changes', async () => {
    authAPI.updateProfile.mockResolvedValue({ data: { user: { _id: 'drv-user-1', firstName: 'Abebe', lastName: 'Tadesse' } } });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <DriverProfile />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const form = container.querySelector('form');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(authAPI.updateProfile).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('16-digit Fayda ID'));

    const faydaInput = container.querySelector('input[name="faydaId"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setter.call(faydaInput, '1234567890123456');
      faydaInput.dispatchEvent(new Event('input', { bubbles: true }));
      faydaInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(authAPI.updateProfile).toHaveBeenCalledWith(expect.objectContaining({
      faydaId: '1234567890123456'
    }));

    act(() => root.unmount());
    container.remove();
  });

  test('displays third-party owner info and Owner Authorization Letter document upload card', async () => {
    vehiclesAPI.getMy.mockResolvedValue({
      data: {
        vehicles: [
          {
            _id: 'v-3rd',
            make: 'Toyota',
            model: 'Yaris',
            plateNumber: 'ET-3RD-1',
            vehicleType: 'car',
            serviceType: 'intra_city',
            capacity: 4,
            status: 'inactive',
            isActive: false,
            ownershipType: 'third_party_owned',
            ownerFullName: 'Kebede Tesfaye',
            ownerPhoneNumber: '+251911223344',
            ownerNationalId: '9876543210987654'
          }
        ]
      }
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <DriverVehicle />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Kebede Tesfaye');
    expect(container.textContent).toContain('9876543210987654');
    expect(container.textContent).toContain('Owner Authorization Letter');
    expect(container.textContent).toContain('Owner Fayda ID document');

    const editButton = [...container.querySelectorAll('button')]
      .find(button => button.textContent.trim() === 'common.edit');
    await act(async () => {
      editButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    const ownerPhoneInput = container.querySelector('input[name="ownerPhoneNumber"]');
    expect(ownerPhoneInput.maxLength).toBe(10);
    expect(ownerPhoneInput.value).toBe('0911223344');

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      valueSetter.call(ownerPhoneInput, '071122334455');
      ownerPhoneInput.dispatchEvent(new Event('input', { bubbles: true }));
      ownerPhoneInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(ownerPhoneInput.value).toBe('0711223344');

    act(() => root.unmount());
    container.remove();
  });
});
