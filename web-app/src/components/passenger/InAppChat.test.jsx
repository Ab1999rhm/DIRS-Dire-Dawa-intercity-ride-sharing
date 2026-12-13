import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import InAppChat from './InAppChat';
import { chatAPI } from '../../services/api';

const mockMarkTripRead = jest.fn();

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ markTripRead: mockMarkTripRead })
}));

jest.mock('../../services/api', () => ({
  chatAPI: {
    getMessages: jest.fn(),
    sendMessage: jest.fn(),
    editMessage: jest.fn(),
    deleteMessage: jest.fn()
  }
}));

const messages = [
  { id: 'driver-one', senderRole: 'driver', text: 'I am here', timestamp: new Date().toISOString() },
  { id: 'driver-two', senderRole: 'driver', text: 'I am here', timestamp: new Date().toISOString() },
  { id: 'passenger-one', senderRole: 'passenger', text: 'On my way', timestamp: new Date().toISOString() }
];

const renderChat = async (role) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  chatAPI.getMessages.mockResolvedValue({ data: { messages } });

  await act(async () => {
    root.render(
      <InAppChat
        isOpen
        tripId="trip-id"
        driverName="Alem"
        socket={null}
        role={role}
      />
    );
    await Promise.resolve();
  });

  return {
    container,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
    }
  };
};

describe('InAppChat message alignment', () => {
  beforeEach(() => jest.clearAllMocks());

  test.each([
    ['passenger', 2, 1],
    ['driver', 1, 2]
  ])('aligns own messages right and incoming messages left for the %s', async (role, incomingCount, ownCount) => {
    const view = await renderChat(role);

    expect(view.container.querySelectorAll('.chat-bubble.own')).toHaveLength(ownCount);
    expect(view.container.querySelectorAll('.chat-bubble.incoming')).toHaveLength(incomingCount);
    expect(view.container.querySelectorAll('.chat-bubble')).toHaveLength(3);

    view.cleanup();
  });
});
