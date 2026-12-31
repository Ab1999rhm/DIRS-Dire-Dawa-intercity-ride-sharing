import React, { useEffect, useState } from 'react';
import { FaTimes } from 'react-icons/fa';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { notificationsAPI, userContentAPI } from '../../services/api';

const storageKeyForUser = (userId) => `dirs-dismissed-dashboard-content-${userId || 'unknown'}`;

const readDismissedContent = (userId) => {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKeyForUser(userId)) || '[]');
    return new Set(Array.isArray(stored) ? stored : []);
  } catch (error) {
    console.error('Failed to read dismissed dashboard content:', error);
    return new Set();
  }
};

const contentKey = (item) => `${item.contentKind}-${item._id}`;

const safeColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;

const safeActionUrl = (value) => {
  if (!value) return null;
  if (value.startsWith('/')) return value;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch (_) {
    return null;
  }
};

const DashboardContent = ({ role, userId }) => {
  const { notifications = [] } = useAuth();
  const { localizeField } = useLanguage();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingDismissal, setSavingDismissal] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.allSettled([
      userContentAPI.announcements(),
      userContentAPI.inApp('home'),
      userContentAPI.promotions()
    ]).then((results) => {
      if (!active) return;
      const [announcements, inApp, promotions] = results;
      const failures = results.filter(result => result.status === 'rejected');
      const currentItems = [
        ...(announcements.status === 'fulfilled'
          ? (announcements.value.data?.announcements || []).map(item => ({ ...item, contentKind: 'announcement' }))
          : []),
        ...(inApp.status === 'fulfilled'
          ? (inApp.value.data?.content || []).map(item => ({ ...item, contentKind: 'in-app' }))
          : []),
        ...(promotions.status === 'fulfilled'
          ? (promotions.value.data?.promoCodes || []).map(item => ({ ...item, contentKind: 'promotion' }))
          : [])
      ];
      const dismissed = readDismissedContent(userId);
      setItems(previous => [
        ...previous.filter(item => item.contentKind === 'notification' && !dismissed.has(contentKey(item))),
        ...currentItems.filter(item => !dismissed.has(contentKey(item)))
      ]);
      failures.forEach(result => console.error('Failed to load dashboard content:', result.reason));
      setError(failures.length ? 'Some dashboard messages could not be loaded.' : '');
      setLoading(false);
    });

    return () => { active = false; };
  }, [role, userId]);

  useEffect(() => {
    const dismissed = readDismissedContent(userId);
    const pushItems = notifications
      .filter(item => item.data?.campaignId && !item.isRead && item._id)
      .map(item => ({ ...item, contentKind: 'notification' }))
      .filter(item => !dismissed.has(contentKey(item)));
    if (!pushItems.length) return;
    setItems(current => {
      const existingKeys = new Set(current.map(contentKey));
      return [...current, ...pushItems.filter(item => !existingKeys.has(contentKey(item)))];
    });
  }, [notifications, userId]);

  const dismissCurrentItem = async () => {
    const item = items[0];
    if (!item || savingDismissal) return;
    const key = contentKey(item);
    setSavingDismissal(true);
    try {
      const dismissed = readDismissedContent(userId);
      dismissed.add(key);
      localStorage.setItem(storageKeyForUser(userId), JSON.stringify([...dismissed]));
    } catch (storageError) {
      console.error('Failed to save local dashboard dismissal:', storageError);
    }

    setItems(current => current.filter(entry => contentKey(entry) !== key));
    try {
      if (item.contentKind === 'announcement') await userContentAPI.dismissAnnouncement(item._id);
      else if (item.contentKind === 'in-app') await userContentAPI.dismissInApp(item._id);
      else if (item.contentKind === 'promotion') await userContentAPI.dismissPromotion(item._id);
      else await notificationsAPI.markRead(item._id);
      setError('');
    } catch (requestError) {
      console.error('Failed to sync dashboard content dismissal:', requestError);
      setError('This message was closed on this device, but its read status could not be synced.');
    } finally {
      setSavingDismissal(false);
    }
  };

  if (loading) return null;
  if (!items.length) return error ? <div role="status" style={{ color: '#b45309', fontSize: 13, margin: '8px 0' }}>{error}</div> : null;

  const item = items[0];
  const style = item.style || item.data?.style || {};
  const backgroundColor = safeColor(style.backgroundColor, '#ffffff');
  const textColor = safeColor(style.textColor, '#111827');
  const accentColor = safeColor(style.accentColor, '#2563eb');
  const title = localizeField(item.title, item.code || 'DIRS update');
  const message = localizeField(item.message || item.description || item.data?.message || item.data?.description, '');
  const imageUrl = item.imageUrl || item.data?.imageUrl;
  const actionUrl = safeActionUrl(item.actionUrl || item.data?.actionUrl);
  const actionButtonText = localizeField(item.actionButtonText || item.data?.actionButtonText, '');

  return (
    <>
      {error && <div role="status" style={{ color: '#b45309', fontSize: 13, margin: '8px 0' }}>{error}</div>}
      <div
        role="presentation"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 10000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 18,
          background: 'rgba(15, 23, 42, 0.62)',
          backdropFilter: 'blur(3px)'
        }}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="dashboard-content-title"
          style={{
            width: 'min(100%, 520px)',
            maxHeight: 'min(85vh, 720px)',
            overflowY: 'auto',
            position: 'relative',
            backgroundColor,
            color: textColor,
            textAlign: ['left', 'center', 'right'].includes(style.textAlign) ? style.textAlign : 'left',
            borderTop: `6px solid ${accentColor}`,
            borderRadius: 16,
            boxShadow: '0 24px 70px rgba(0,0,0,0.28)',
            padding: '28px clamp(20px, 5vw, 36px) 24px'
          }}
        >
          <button
            type="button"
            aria-label="Close message"
            onClick={dismissCurrentItem}
            disabled={savingDismissal}
            style={{
              position: 'absolute',
              top: 12,
              right: 12,
              width: 36,
              height: 36,
              border: 0,
              borderRadius: '50%',
              background: 'transparent',
              color: textColor,
              cursor: 'pointer',
              fontSize: 16
            }}
          >
            <FaTimes />
          </button>
          {imageUrl && <img src={imageUrl} alt="" style={{ display: 'block', maxWidth: '100%', maxHeight: 220, margin: '0 auto 16px', borderRadius: 10, objectFit: 'cover' }} />}
          <h2 id="dashboard-content-title" style={{ margin: '8px 32px 12px 0', color: accentColor, fontSize: 22 }}>{title}</h2>
          {message && <p style={{ margin: '0 0 16px', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{message}</p>}
          {item.contentKind === 'promotion' && (
            <p style={{ display: 'inline-block', margin: '0 0 16px', padding: '8px 12px', borderRadius: 8, background: `${accentColor}18`, color: accentColor, fontWeight: 700 }}>
              Use code {item.code}
            </p>
          )}
          {actionUrl && (
            <a href={actionUrl} style={{ display: 'inline-block', margin: '0 8px 10px 0', padding: '10px 16px', borderRadius: 8, background: accentColor, color: '#fff', fontWeight: 700, textDecoration: 'none' }}>
              {actionButtonText || 'Learn more'}
            </a>
          )}
          <button
            type="button"
            onClick={dismissCurrentItem}
            disabled={savingDismissal}
            style={{ display: 'inline-block', padding: '10px 16px', border: `1px solid ${accentColor}`, borderRadius: 8, background: 'transparent', color: accentColor, fontWeight: 700, cursor: 'pointer' }}
          >
            {savingDismissal ? 'Closing…' : 'Close'}
          </button>
          {items.length > 1 && <small style={{ display: 'block', marginTop: 16, opacity: 0.72 }}>Message 1 of {items.length}</small>}
        </section>
      </div>
    </>
  );
};

export default DashboardContent;
