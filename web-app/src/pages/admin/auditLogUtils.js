export const getAuditPerformerLabel = (performer) => {
  if (typeof performer === 'string') return performer || 'System';
  return performer?.name || performer?.email || 'System';
};
