import { describe, expect, it } from 'vitest';
import {
  buildMetricsCsv,
  calculateEngagement,
  formatPercent,
  isValidMetric,
  socialMetricsStorageKey,
  summarizeRecords,
  validateMetrics,
} from '../lib/engagement';

describe('calculateEngagement', () => {
  it('sums likes, comments, shares, and saves — never clicks', () => {
    const result = calculateEngagement({
      likes: '10', comments: '2', shares: '3', saves: '5', clicks: '100',
      reach: '200', followers: '1000', impressions: '400',
    });
    expect(result.interactions).toBe(20);
    expect(result.rates.reach).toBe(10);
    expect(result.rates.followers).toBe(2);
    expect(result.rates.impressions).toBe(5);
    expect(result.rates.reachRatio).toBe(20);
  });

  it('returns null rates for zero or missing denominators', () => {
    const result = calculateEngagement({ likes: '4', reach: '', followers: '0' });
    expect(result.interactions).toBe(4);
    expect(result.rates.reach).toBeNull();
    expect(result.rates.followers).toBeNull();
    expect(result.rates.impressions).toBeNull();
    expect(result.rates.reachRatio).toBeNull();
  });

  it('treats blank and invalid input as zero instead of NaN', () => {
    const result = calculateEngagement({ likes: '', comments: 'abc', reach: '-5' });
    expect(result.interactions).toBe(0);
    expect(result.rates.reach).toBeNull();
  });
});

describe('metric validation', () => {
  it('accepts blanks and non-negative whole numbers only', () => {
    expect(isValidMetric('')).toBe(true);
    expect(isValidMetric('0')).toBe(true);
    expect(isValidMetric('42')).toBe(true);
    expect(isValidMetric('-1')).toBe(false);
    expect(isValidMetric('1.5')).toBe(false);
    expect(isValidMetric('abc')).toBe(false);
    expect(validateMetrics({ likes: '1', reach: '' })).toBe(true);
    expect(validateMetrics({ likes: '-2' })).toBe(false);
  });
});

describe('formatPercent and storage key', () => {
  it('formats rates and shows an em dash when unavailable', () => {
    expect(formatPercent(2.5)).toBe('2.50%');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined)).toBe('—');
  });

  it('namespaces storage by signed-in user', () => {
    expect(socialMetricsStorageKey('user-1')).toBe('ir_social_metrics_v1_user-1');
    expect(socialMetricsStorageKey(null)).toBe('ir_social_metrics_v1_local');
  });
});

describe('buildMetricsCsv', () => {
  it('escapes quotes and leaves unavailable rates blank', () => {
    const csv = buildMetricsCsv([{
      date: '2026-12-19', platform: 'Facebook', postTitle: 'Say "rise"',
      interactions: 20, rates: { reach: 10, followers: null },
    }]);
    const [header, row] = csv.split('\n');
    expect(header).toContain('engagementByReach');
    expect(row).toContain('"Say ""rise"""');
    expect(row).toContain('"10"');
    expect(row).not.toContain('null');
  });
});

describe('summarizeRecords', () => {
  const records = [
    { platform: 'Facebook', date: '2026-12-19', interactions: 20, reach: 200, impressions: 400 },
    { platform: 'Instagram', date: '2026-12-20', interactions: 30, reach: 100, impressions: 0 },
    { platform: 'Facebook', date: '2026-11-01', interactions: 10, reach: 0, impressions: 100 },
  ];

  it('weights rates by summed denominators from eligible rows only', () => {
    const summary = summarizeRecords(records);
    expect(summary.interactions).toBe(60);
    // Reach: (20+30)/(200+100); the zero-reach row is excluded.
    expect(summary.weightedReachRate).toBeCloseTo(50 / 300 * 100);
    // Impressions: (20+10)/(400+100).
    expect(summary.weightedImpressionRate).toBeCloseTo(30 / 500 * 100);
  });

  it('finds the top post, monthly trend, and platform totals', () => {
    const summary = summarizeRecords(records);
    expect(summary.top.platform).toBe('Instagram');
    expect(summary.trend).toEqual([['2026-11', 10], ['2026-12', 50]]);
    expect(summary.byPlatform.Facebook).toEqual({ posts: 2, interactions: 30, reach: 200 });
  });

  it('handles no records without NaN', () => {
    const summary = summarizeRecords([]);
    expect(summary.interactions).toBe(0);
    expect(summary.weightedReachRate).toBeNull();
    expect(summary.top).toBeNull();
    expect(summary.trend).toEqual([]);
  });
});
