import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { FaTimes, FaPaperPlane, FaLock, FaUser, FaEdit, FaTrashAlt, FaCheck, FaTimes as FaCancel } from 'react-icons/fa';
import { chatAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import './InAppChat.css';

const PASSENGER_CHIPS = [
  "I'm at the entrance",
  "Wearing a blue jacket",
  "Where are you?",
  "Wait 2 minutes please"
];

const DRIVER_CHIPS = [
  "I'm at the pickup location",
  "How will I recognize you?",
  "I've arrived",
  "On my way now"
];

const toViewItem = (m, viewerRole) => ({
  id: String(m.id || m._id),
  sender: m.senderRole === viewerRole ? 'own' : 'incoming',
  isOwn: m.senderRole === viewerRole,
  text: m.text,
  edited: Boolean(m.edited),
  deleted: Boolean(m.deleted),
  time: m.timestamp ? new Date(m.timestamp).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) : 'Now'
});

const mergeMessages = (prev, incoming) => {
  const result = [...prev];
  for (const item of incoming) {
    const idx = result.findIndex((p) => p.id === item.id);
    if (idx >= 0) {
      result[idx] = item;
    } else {
      result.push(item);
    }
  }
  return result.filter(item => item.id !== 'undefined');
};

const STATUS_LABELS = {
  in_progress: 'Trip in progress',
  driver_arriving: 'Driver arriving',
  driver_arrived: 'Driver arrived',
  completed: 'Trip completed',
  cancelled: 'Trip cancelled'
};

const InAppChat = ({ isOpen, onClose, tripId, driverName, socket, role = 'passenger', tripStatus, route, isVehicleTrip = false }) => {
  const { markTripRead } = useAuth();
  const chatBodyRef = useRef(null);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [sendError, setSendError] = useState('');
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const QUICK_CHIPS = role === 'driver' ? DRIVER_CHIPS : PASSENGER_CHIPS;
  const isLive = !!socket?.connected;
  const statusLabel = tripStatus ? (STATUS_LABELS[tripStatus] || tripStatus) : '';

  // Load persisted chat history each time the modal opens for a trip
  useEffect(() => {
    if (isOpen && tripId) {
      setMessages([]);
      setEditingId(null);
      chatAPI.getMessages(tripId, { limit: 200 })
        .then((res) => {
          setMessages((res.data?.messages || []).map(message => toViewItem(message, role)));
          setSendError('');
        })
        .catch(() => setSendError('Could not load messages. Check your connection and try again.'));
      markTripRead(tripId);
    }
  }, [isOpen, tripId, markTripRead, role]);

  // Fallback polling so messages still appear when the WebSocket is unavailable
  useEffect(() => {
    if (!isOpen || !tripId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await chatAPI.getMessages(tripId, { limit: 200 });
        if (!cancelled) {
          setMessages((prev) => mergeMessages(prev, (res.data?.messages || []).map(message => toViewItem(message, role))));
        }
      } catch (error) { /* polling retries on the next interval */ }
    };
    const timer = setInterval(poll, 4000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [isOpen, tripId, role]);

  useEffect(() => {
    if (socket && tripId) {
      const eventName = role === 'driver' ? 'trip_message' : 'chat_message';
      const handleChatMessage = (msg) => {
        if (msg.tripId && msg.tripId !== tripId) return;
        setMessages((prev) => mergeMessages(prev, [toViewItem(msg, role)]));
      };
      const handleChatEdited = (msg) => {
        if (msg.tripId && msg.tripId !== tripId) return;
        setMessages((prev) => mergeMessages(prev, [toViewItem(msg, role)]));
      };
      socket.on(eventName, handleChatMessage);
      socket.on('chat_edited', handleChatEdited);
      socket.on('chat_deleted', handleChatEdited);
      return () => {
        socket.off(eventName, handleChatMessage);
        socket.off('chat_edited', handleChatEdited);
        socket.off('chat_deleted', handleChatEdited);
      };
    }
  }, [socket, tripId, role]);

  useLayoutEffect(() => {
    const body = chatBodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [messages, isOpen]);

  if (!isOpen) return null;

  const handleSendMessage = async (textToSend) => {
    const text = textToSend || inputText;
    if (!text.trim() || sending || !tripId) return;

    setSending(true);
    setSendError('');
    try {
      if (socket?.connected && !isVehicleTrip) {
        const message = await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Message confirmation timed out')), 10000);
          socket.emit('send_chat', { tripId, message: text.trim() }, result => {
            clearTimeout(timeout);
            if (result?.message) resolve(result.message);
            else reject(new Error(result?.error || 'Unable to send message'));
          });
        });
        setMessages(previous => mergeMessages(previous, [toViewItem(message, role)]));
      } else {
        const response = await chatAPI.sendMessage(tripId, text.trim());
        if (response.data?.message) {
          setMessages(previous => mergeMessages(previous, [toViewItem(response.data.message, role)]));
        }
      }
      if (!textToSend) setInputText('');
    } catch (error) {
      setSendError('Message could not be sent. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const handleEdit = (m) => {
    if (!m.isOwn || m.deleted) return;
    setEditingId(m.id);
    setEditText(m.text);
  };

  const saveEdit = async () => {
    const text = editText.trim();
    if (!text) return;
    try {
      const res = await chatAPI.editMessage(editingId, text);
      if (res.data?.message) setMessages((prev) => mergeMessages(prev, [toViewItem(res.data.message, role)]));
      setEditingId(null);
    } catch (error) {
      window.alert('Could not edit the message. Please try again.');
    }
  };

  const handleDelete = async (m) => {
    if (!m.isOwn || m.deleted) return;
    if (!window.confirm('Delete this message?')) return;
    try {
      const res = await chatAPI.deleteMessage(m.id);
      if (res.data?.message) setMessages((prev) => mergeMessages(prev, [toViewItem(res.data.message, role)]));
    } catch (error) {
      window.alert('Could not delete the message. Please try again.');
    }
  };

  return (
    <div className="chat-drawer-overlay">
      <div className="chat-drawer" role="dialog" aria-modal="true" aria-label="Trip chat">
        <div className="chat-header">
          <div className="driver-chat-meta">
            <FaUser className="user-icon" />
            <div>
              <strong>{driverName || (role === 'driver' ? 'Passenger' : 'Driver')}</strong>
              <div className="chat-trip-line">
                {statusLabel && <span className={`trip-status trip-status-${tripStatus}`}>{statusLabel}</span>}
                {route && <span className="trip-route">{route}</span>}
              </div>
              <span className="privacy-badge"><FaLock /> Phone Number Masked</span>
              <span className={`chat-conn ${isLive ? 'chat-conn-on' : 'chat-conn-off'}`}>
                {isLive ? 'Live' : 'Reconnecting…'}
              </span>
            </div>
          </div>
          <button className="close-btn" onClick={onClose}><FaTimes /></button>
        </div>

        <div className="chat-body" ref={chatBodyRef}>
          {messages.map((m) => (
            <div key={m.id} className={`chat-bubble ${m.sender} ${m.deleted ? 'chat-deleted' : ''}`}>
              {editingId === m.id ? (
                <div className="chat-edit-row">
                  <input
                    autoFocus
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveEdit();
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                  />
                  <button className="chat-edit-save" onClick={saveEdit} title="Save"><FaCheck /></button>
                  <button className="chat-edit-cancel" onClick={() => setEditingId(null)} title="Cancel"><FaCancel /></button>
                </div>
              ) : m.deleted ? (
                <p className="chat-deleted-msg">This message was deleted</p>
              ) : (
                <>
                  <p>{m.text}</p>
                  <span className="chat-time">
                    {m.time}{m.isOwn && <span className="chat-delivery"> · ✓✓</span>}{m.edited ? ' · edited' : ''}
                  </span>
                </>
              )}
              {!m.deleted && m.isOwn && editingId !== m.id && (
                <div className="chat-msg-actions">
                  <button onClick={() => handleEdit(m)} title="Edit"><FaEdit /></button>
                  <button onClick={() => handleDelete(m)} title="Delete"><FaTrashAlt /></button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="quick-chips">
          {QUICK_CHIPS.map((chip, i) => (
            <button key={i} className="chip-btn" onClick={() => handleSendMessage(chip)}>
              {chip}
            </button>
          ))}
        </div>

        <div className="chat-input-row">
          <input
            type="text"
            placeholder="Type message..."
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSendMessage();
              }
            }}
          />
          <button className="send-btn" onClick={() => handleSendMessage()} disabled={sending || !inputText.trim()} aria-label="Send message">
            <FaPaperPlane />
          </button>
        </div>
        {sendError && <p className="chat-send-error" role="alert">{sendError}</p>}
      </div>
    </div>
  );
};

export default InAppChat;
