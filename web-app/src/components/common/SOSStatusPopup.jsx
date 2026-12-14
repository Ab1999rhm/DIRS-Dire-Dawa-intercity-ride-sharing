import React from 'react';
import { FaShieldAlt, FaCheckCircle, FaExclamationTriangle } from 'react-icons/fa';
import { useAuth } from '../../context/AuthContext';
import Modal from './Modal';
import './SOSStatusPopup.css';

const actionLabels = {
  acknowledged: 'Acknowledged',
  called_user: 'User contacted',
  dispatched_police: 'Police dispatch recorded',
  dispatched_ambulance: 'Ambulance dispatch recorded',
  contacted_emergency_contact: 'Emergency contact contacted',
  located_user: 'Location reviewed',
  other: 'Admin update'
};

const SOSStatusPopup = () => {
  const { user, sosUpdate, dismissSosUpdate } = useAuth();

  if (!sosUpdate || !['passenger', 'driver'].includes(user?.role)) return null;

  const isResolved = sosUpdate.type === 'sos_resolved';
  const actionLabel = actionLabels[sosUpdate.action] || 'Admin update';
  const title = isResolved
    ? sosUpdate.status === 'false_alarm' ? 'SOS marked false alarm' : 'SOS alert resolved'
    : 'SOS response received';

  return (
    <Modal isOpen onClose={dismissSosUpdate} title={title} size="sm">
      <div className={`sos-status-popup sos-status-popup-${isResolved ? 'resolved' : 'responded'}`}>
        <div className="sos-status-popup-icon">
          {isResolved ? <FaCheckCircle /> : <FaShieldAlt />}
        </div>
        <div>
          <div className="sos-status-popup-label">{isResolved ? 'Final update' : actionLabel}</div>
          <p>{sosUpdate.message}</p>
          {sosUpdate.notes && sosUpdate.notes !== sosUpdate.message && (
            <div className="sos-status-popup-note">
              <FaExclamationTriangle />
              <span>{sosUpdate.notes}</span>
            </div>
          )}
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn btn-primary" onClick={dismissSosUpdate}>Close</button>
      </div>
    </Modal>
  );
};

export default SOSStatusPopup;
