import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import RegisterPage from './RegisterPage';

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({ t: key => key })
}));

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: jest.fn(), setTheme: jest.fn() })
}));

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ completeRegistration: jest.fn(), user: null, driverProfile: null })
}));

jest.mock('../../components/common/Toast', () => ({
  useToast: () => ({ success: jest.fn(), error: jest.fn() })
}));

jest.mock('../../services/api', () => ({
  authAPI: {
    checkDuplicate: jest.fn(),
    sendEmailOTP: jest.fn(),
    register: jest.fn()
  },
  documentsAPI: {
    get: jest.fn(),
    submitDriverOnboarding: jest.fn()
  },
  vehiclesAPI: {
    getCategories: jest.fn()
  }
}));

jest.mock('../../services/cloudinary', () => ({
  uploadToCloudinary: jest.fn()
}));

describe('Registration phone input', () => {
  test('limits phone entry to ten digits', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <RegisterPage />
        </MemoryRouter>
      );
      await Promise.resolve();
    });

    const phoneInput = container.querySelector('input[name="phoneNumber"]');
    expect(phoneInput.maxLength).toBe(10);

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      valueSetter.call(phoneInput, '091122334455');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
      phoneInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(phoneInput.value).toBe('0911223344');

    act(() => root.unmount());
    container.remove();
  });
});
