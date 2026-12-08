export const getAnalyticsPayload = (response) => {
  const data = response?.data;
  if (!data || (Array.isArray(data) && data.length === 0)) return null;
  if (!Array.isArray(data) && typeof data === 'object' && Object.keys(data).length === 0) return null;
  return data;
};
