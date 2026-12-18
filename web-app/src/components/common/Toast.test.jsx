import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, useToast } from './Toast';

const ToastTrigger = ({ message }) => {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.success(message)}>
      Show toast
    </button>
  );
};

describe('ToastProvider', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test('does not render duplicate identical active toasts', async () => {
    await act(async () => {
      root.render(
        <ToastProvider>
          <ToastTrigger message="Your driver has arrived!" />
        </ToastProvider>
      );
    });

    await act(async () => {
      container.querySelector('button').click();
      container.querySelector('button').click();
    });

    expect(container.querySelectorAll('.toast-message')).toHaveLength(1);
    expect(container.textContent).toContain('Your driver has arrived!');

  });
});
