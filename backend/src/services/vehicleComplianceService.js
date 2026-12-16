const getDateOnly = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

const getAddisDateOnly = (date) => {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const getVehicleExpiryIssue = (vehicle, referenceDate = new Date()) => {
  const today = getAddisDateOnly(referenceDate);
  const requiredDates = [
    ['registrationExpiry', 'Vehicle registration'],
    ['insuranceExpiry', 'Vehicle insurance']
  ];

  for (const [field, label] of requiredDates) {
    const expiryDate = getDateOnly(vehicle?.[field]);
    if (!expiryDate) return `${label} expiry date is required before approval`;
    if (expiryDate < today) return `${label} has expired; update its expiry date before approval`;
  }

  return null;
};

module.exports = { getVehicleExpiryIssue };
