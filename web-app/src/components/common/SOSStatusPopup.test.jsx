import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import SOSStatusPopup from './SOSStatusPopup';
import { useAuth } from '../../context/AuthContext';

jest.mock('../../context/AuthContext', () => ({
  useAuth: jest.fn()
}));

describe('SOSStatusPopup', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  test('shows the admin response and dismisses it', async () => {
    const dismissSosUpdate = jest.fn();
    useAuth.mockReturnValue({
      user: { role: 'passenger' },
      sosUpdate: {
        type: 'sos_response',
        status: 'responded',
        action: 'called_user',
        notes: 'The admin called you.',
        message: 'An admin has responded to your SOS.'
      },
      dismissSosUpdate
    });

    await act(async () => {
      root.render(<SOSStatusPopup />);
    });

    expect(container.textContent).toContain('SOS response received');
    expect(container.textContent).toContain('User contacted');
    expect(container.textContent).toContain('The admin called you.');

    await act(async () => {
      container.querySelector('.modal-close').click();
    });
    expect(dismissSosUpdate).toHaveBeenCalledTimes(1);
  });

  test('does not show a safety update to an admin account', async () => {
    useAuth.mockReturnValue({
      user: { role: 'admin' },
      sosUpdate: { type: 'sos_resolved', status: 'resolved' },
      dismissSosUpdate: jest.fn()
    });

    await act(async () => {
      root.render(<SOSStatusPopup />);
    });

    expect(container.textContent).toBe('');
  });
});
