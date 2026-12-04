import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { PublicRoute } from './App';

jest.mock('./context/AuthContext', () => ({
  useAuth: jest.fn(),
  AuthProvider: ({ children }) => children,
}));

jest.mock('./services/offlineService', () => ({}));

const renderRoute = (user, driverProfile) => {
  useAuth.mockReturnValue({ user, driverProfile, loading: false });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route
            path="/register"
            element={
              <PublicRoute allowDriverOnboarding>
                <span>Driver documents</span>
              </PublicRoute>
            }
          />
          <Route path="/driver" element={<span>Driver dashboard</span>} />
          <Route path="/passenger" element={<span>Passenger home</span>} />
        </Routes>
      </MemoryRouter>
    );
  });

  return {
    container,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
};

describe('PublicRoute driver onboarding', () => {
  test('keeps an authenticated driver with missing documents on the registration step', () => {
    const view = renderRoute(
      { role: 'driver' },
      { licensePhoto: 'pending', nationalIdPhoto: 'pending', licenseNumber: 'PENDING-driver' }
    );

    expect(view.container.textContent).toContain('Driver documents');
    view.cleanup();
  });

  test('redirects a driver after required documents have been submitted', () => {
    const view = renderRoute(
      { role: 'driver' },
      {
        licensePhoto: 'https://example.com/license.jpg',
        nationalIdPhoto: 'https://example.com/id.jpg',
        licenseNumber: 'DD-12345',
      }
    );

    expect(view.container.textContent).toContain('Driver dashboard');
    view.cleanup();
  });

  test('continues redirecting other authenticated roles', () => {
    const view = renderRoute({ role: 'passenger' }, null);

    expect(view.container.textContent).toContain('Passenger home');
    view.cleanup();
  });
});
