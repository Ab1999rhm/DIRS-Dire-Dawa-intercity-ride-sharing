import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import DigitalTicketModal from './components/passenger/DigitalTicketModal';
import safeErrorMessage from './utils/safeErrorMessage';

describe('Web App Smoke Tests', () => {
  test('safeErrorMessage extracts string safely', () => {
    expect(safeErrorMessage({ response: { data: { error: 'Bad request' } } })).toBe('Bad request');
    expect(safeErrorMessage(new Error('Network fail'))).toBe('Network fail');
    expect(safeErrorMessage(null, 'Fallback')).toBe('Fallback');
  });

  test('DigitalTicketModal renders QR code and trip details when open', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const trip = {
      _id: '65a1b2c3d4e5f60000883921',
      pickupLocation: { address: 'Dire Dawa' },
      dropoffLocation: { address: 'Harar' },
      vehicle: { plateNumber: 'DIR-3-A9999' },
      fare: { totalFare: 250 },
      rideType: 'intra_city',
    };
    const passenger = { firstName: 'Abebe', lastName: 'Kebede' };

    const root = createRoot(container);
    act(() => {
      root.render(
        <DigitalTicketModal isOpen={true} onClose={() => {}} trip={trip} passenger={passenger} />
      );
    });

    expect(container.textContent).toContain('DIRS-883921');
    expect(container.textContent).toContain('Abebe Kebede');
    expect(container.textContent).toContain('250 ETB');
    expect(container.textContent).toContain('Intra-City Digital Ticket');
    expect(container.textContent).not.toContain('Intercity Boarding Ticket');
    expect(container.querySelector('svg.qr-code-svg')).not.toBeNull();

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
