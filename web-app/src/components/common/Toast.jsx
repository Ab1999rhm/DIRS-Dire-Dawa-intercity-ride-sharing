import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { FaCheckCircle, FaExclamationCircle, FaInfoCircle, FaTimes } from 'react-icons/fa';
import './Toast.css';

const ToastContext = createContext();

export const useToast = () => useContext(ToastContext);

export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([]);
  const activeToastKeysRef = useRef(new Set());
  const nextToastIdRef = useRef(0);

  const addToast = useCallback((message, type = 'info', duration = 4000) => {
    const messageKey = typeof message === 'string'
      ? message
      : JSON.stringify(message);
    const toastKey = `${type}:${messageKey}`;
    if (activeToastKeysRef.current.has(toastKey)) return;

    activeToastKeysRef.current.add(toastKey);
    const id = `${Date.now()}-${++nextToastIdRef.current}`;
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
      activeToastKeysRef.current.delete(toastKey);
    }, duration);
  }, []);

  useEffect(() => {
    const handler = (e) => {
      const { message, type } = e.detail;
      addToast(message, type || 'info');
    };
    window.addEventListener('app-toast', handler);
    return () => window.removeEventListener('app-toast', handler);
  }, [addToast]);

  const toast = useMemo(() => ({
    success: (msg) => addToast(msg, 'success'),
    error: (msg) => addToast(msg, 'error'),
    info: (msg) => addToast(msg, 'info'),
    warning: (msg) => addToast(msg, 'warning'),
  }), [addToast]);

  const icons = {
    success: <FaCheckCircle />,
    error: <FaExclamationCircle />,
    info: <FaInfoCircle />,
    warning: <FaExclamationCircle />,
  };

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            <span className="toast-icon">{icons[t.type]}</span>
            <span className="toast-message">{typeof t.message === 'object' ? t.message?.message || t.message?.error || JSON.stringify(t.message) : t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
