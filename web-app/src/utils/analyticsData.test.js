import { getAnalyticsPayload } from './analyticsData';

describe('analytics response handling', () => {
  test('keeps endpoint payloads without requiring a field named after the chart', () => {
    const response = { data: { trendData: [{ date: '2026-12-01', revenue: 10 }] } };
    expect(getAnalyticsPayload(response)).toBe(response.data);
  });

  test('treats missing or empty responses as unavailable', () => {
    expect(getAnalyticsPayload(null)).toBeNull();
    expect(getAnalyticsPayload({ data: [] })).toBeNull();
    expect(getAnalyticsPayload({ data: {} })).toBeNull();
  });
});
