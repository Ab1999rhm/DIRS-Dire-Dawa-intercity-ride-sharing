import { getAuditChangeDetails, getAuditPerformerLabel } from './auditLogUtils';

describe('getAuditPerformerLabel', () => {
  it('uses the email when an audit actor is a populated user object', () => {
    expect(getAuditPerformerLabel({ _id: 'admin-id', email: 'admin@example.com' }))
      .toBe('admin@example.com');
  });

  it('prefers a display name and supports legacy string values', () => {
    expect(getAuditPerformerLabel({ name: 'Admin User', email: 'admin@example.com' }))
      .toBe('Admin User');
    expect(getAuditPerformerLabel('System')).toBe('System');
  });

  it('falls back to System when the actor is missing', () => {
    expect(getAuditPerformerLabel(null)).toBe('System');
  });
});

describe('getAuditChangeDetails', () => {
  it('omits full snapshots when only audit metadata changed', () => {
    expect(getAuditChangeDetails({
      action: 'update',
      changedFields: ['updatedAt', 'updatedBy'],
      previousValues: { name: 'Dire Dawa central', updatedAt: 'old-time', updatedBy: 'old-admin' },
      newValues: { name: 'Dire Dawa central', updatedAt: 'new-time', updatedBy: 'new-admin' },
    })).toEqual({
      changedFields: [],
      noConfigurationChanges: true,
      metadataOnly: true,
      previousValues: null,
      newValues: null,
    });
  });

  it('shows only business fields that changed in update snapshots', () => {
    expect(getAuditChangeDetails({
      action: 'update',
      changedFields: ['baseFare', 'updatedAt', 'updatedBy'],
      previousValues: { baseFare: 50, boundaries: { coordinates: ['unchanged'] }, updatedAt: 'old-time' },
      newValues: { baseFare: 60, boundaries: { coordinates: ['unchanged'] }, updatedAt: 'new-time' },
    })).toEqual({
      changedFields: ['baseFare'],
      noConfigurationChanges: false,
      metadataOnly: false,
      previousValues: { baseFare: 50 },
      newValues: { baseFare: 60 },
    });
  });
});
