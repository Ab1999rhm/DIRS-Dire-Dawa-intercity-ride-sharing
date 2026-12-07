import { getAuditPerformerLabel } from './auditLogUtils';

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
