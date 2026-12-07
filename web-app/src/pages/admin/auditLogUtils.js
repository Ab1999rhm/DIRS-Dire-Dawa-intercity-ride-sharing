const AUDIT_METADATA_FIELDS = new Set([
  '_id',
  '__v',
  'createdAt',
  'createdBy',
  'updatedAt',
  'updatedBy',
]);

export const getAuditPerformerLabel = (performer) => {
  if (typeof performer === 'string') return performer || 'System';
  return performer?.name || performer?.email || 'System';
};

const isAuditMetadataField = (field) => AUDIT_METADATA_FIELDS.has(field);

const getSnapshotValue = (snapshot, field) => (
  snapshot && typeof snapshot === 'object' && Object.prototype.hasOwnProperty.call(snapshot, field)
    ? snapshot[field]
    : undefined
);

const projectSnapshot = (snapshot, fields) => {
  if (snapshot == null) return null;
  if (typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;

  return fields.reduce((projected, field) => {
    if (Object.prototype.hasOwnProperty.call(snapshot, field)) {
      projected[field] = snapshot[field];
    }
    return projected;
  }, {});
};

export const getAuditChangeDetails = (log = {}) => {
  const action = String(log.action || '').toLowerCase();
  const previousValues = log.previousValues;
  const newValues = log.newValues;
  const recordedFields = Array.isArray(log.changedFields) ? log.changedFields : [];
  let changedFields;

  if (action === 'update') {
    const candidateFields = new Set([
      ...recordedFields,
      ...Object.keys(previousValues || {}),
      ...Object.keys(newValues || {}),
    ]);
    changedFields = Array.from(candidateFields).filter((field) => (
      !isAuditMetadataField(field) &&
      (
        recordedFields.includes(field) ||
        JSON.stringify(getSnapshotValue(previousValues, field)) !== JSON.stringify(getSnapshotValue(newValues, field))
      )
    ));
  } else {
    const snapshot = action === 'delete' ? previousValues : newValues;
    changedFields = Object.keys(snapshot || {}).filter((field) => !isAuditMetadataField(field));
  }

  const noConfigurationChanges = action === 'update' && changedFields.length === 0;

  return {
    changedFields,
    noConfigurationChanges,
    metadataOnly: noConfigurationChanges && recordedFields.some(isAuditMetadataField),
    previousValues: noConfigurationChanges ? null : projectSnapshot(previousValues, changedFields),
    newValues: noConfigurationChanges ? null : projectSnapshot(newValues, changedFields),
  };
};
