import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import { ridesAPI } from '../../services/api';

const cardStyle = {
  border: '1px solid var(--border-light, #e2e8f0)',
  borderRadius: 14,
  padding: 18,
  background: 'var(--card, #fff)',
  boxShadow: '0 2px 8px rgba(15, 23, 42, .06)',
  color: 'var(--text, #0f172a)'
};

const SharedIntercityTicketPage = () => {
  const { token } = useParams();
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    ridesAPI.getSharedIntercityTicket(token)
      .then(response => {
        if (active) setTicket(response.data?.ticket || null);
      })
      .catch(requestError => {
        if (active) setError(requestError.response?.data?.error || 'This passenger ticket is unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [token]);

  const downloadQr = () => {
    const canvas = document.querySelector('.shared-intercity-ticket canvas');
    if (!canvas) return;
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = `DIRS-ticket-${ticket.bookingId}-QR.png`;
    link.click();
  };

  const shareTicket = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'DIRS Intercity Ticket', text: 'Passenger ticket', url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setError('Ticket link copied. You can paste it into WhatsApp, Telegram, or another app.');
      } else {
        window.prompt('Copy this passenger ticket link:', url);
      }
    } catch (shareError) {
      if (shareError.name !== 'AbortError') setError('Unable to share the passenger ticket link.');
    }
  };

  const shareUrl = window.location.href;

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '24px 16px' }}>
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 24 }}>DIRS Intercity Passenger Ticket</h1>
        <p style={{ color: 'var(--text-muted, #64748b)', margin: '8px 0 0' }}>
          This link shows ticket details and its QR code. National ID information is not displayed on shared links.
        </p>
      </header>
      {loading ? (
        <div style={cardStyle} role="status">Loading ticket…</div>
      ) : error && !ticket ? (
        <div style={cardStyle} role="alert">{error}</div>
      ) : ticket ? (
        <section className="shared-intercity-ticket" style={{ ...cardStyle, display: 'grid', justifyItems: 'center', gap: 12, textAlign: 'center' }}>
          {error && <p role="status" style={{ margin: 0 }}>{error}</p>}
          <strong>{ticket.bookingId}</strong>
          <QRCodeCanvas value={shareUrl} size={300} includeMargin style={{ maxWidth: '100%', height: 'auto' }} />
          <h2 style={{ margin: 0, fontSize: 20 }}>{ticket.passengerName}</h2>
          <strong>{ticket.from} → {ticket.to}</strong>
          <span>Seat(s): {ticket.seatNumbers?.join(', ') || 'Not listed'}</span>
          <span>Status: {ticket.status || 'confirmed'}</span>
          {ticket.departureTerminal && <span>Departure terminal: {ticket.departureTerminal}</span>}
          {ticket.destinationTerminal && <span>Arrival terminal: {ticket.destinationTerminal}</span>}
          {ticket.departureTime && <span>Departure: {new Date(ticket.departureTime).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })}</span>}
          {ticket.estimatedArrivalTime && <span>Estimated arrival: {new Date(ticket.estimatedArrivalTime).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })}</span>}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            <button type="button" className="btn btn-primary" onClick={downloadQr}>Download QR</button>
            <button type="button" className="btn btn-ghost" onClick={shareTicket}>Share ticket link</button>
          </div>
        </section>
      ) : null}
    </main>
  );
};

export default SharedIntercityTicketPage;
