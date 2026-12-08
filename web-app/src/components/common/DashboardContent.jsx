import React, { useEffect, useState } from 'react';
import { userContentAPI } from '../../services/api';

const DashboardContent = ({ role }) => {
  const [content, setContent] = useState({ announcements: [], inApp: [], promotions: [] });
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      userContentAPI.announcements(),
      userContentAPI.inApp('home'),
      userContentAPI.promotions()
    ]).then((results) => {
      if (!active) return;
      const [announcements, inApp, promotions] = results;
      const failedRequests = results.filter(result => result.status === 'rejected');
      setContent({
        announcements: announcements.status === 'fulfilled' ? announcements.value.data?.announcements || [] : [],
        inApp: inApp.status === 'fulfilled' ? inApp.value.data?.content || [] : [],
        promotions: promotions.status === 'fulfilled' ? promotions.value.data?.promoCodes || [] : []
      });
      failedRequests.forEach(result => console.error('Failed to load dashboard content:', result.reason));
      setError(failedRequests.length ? 'Some announcements or offers could not be loaded.' : '');
    });

    return () => { active = false; };
  }, [role]);

  const items = [
    ...content.announcements.map(item => ({ ...item, contentKind: 'announcement' })),
    ...content.inApp.map(item => ({ ...item, contentKind: 'in-app' })),
    ...content.promotions.map(item => ({ ...item, contentKind: 'promotion' }))
  ];

  if (items.length === 0 && !error) return null;

  return (
    <section aria-label="Announcements and offers" style={{ display: 'grid', gap: 10, margin: '12px 0' }}>
      {error && <div role="alert" style={{ color: '#b45309', fontSize: 13 }}>{error}</div>}
      {items.map(item => (
        <article key={`${item.contentKind}-${item._id}`} style={{ background: 'var(--card, #fff)', border: '1px solid var(--border-light, #e5e7eb)', borderRadius: 10, padding: 14 }}>
          <strong>{item.title || item.code}</strong>
          {(item.message || item.description) && <p style={{ margin: '6px 0 0' }}>{item.message || item.description}</p>}
          {item.contentKind === 'promotion' && (
            <p style={{ margin: '6px 0 0' }}>Promo code: <strong>{item.code}</strong></p>
          )}
          {item.actionUrl && <a href={item.actionUrl} style={{ display: 'inline-block', marginTop: 8 }}>{item.actionButtonText || 'Learn more'}</a>}
        </article>
      ))}
    </section>
  );
};

export default DashboardContent;
