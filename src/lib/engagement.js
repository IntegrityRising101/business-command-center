// Pure social-media engagement math for the Business Command Center.
// No storage, network, or platform access lives here — components own those.

export const METRIC_FIELDS = [
  'likes', 'comments', 'shares', 'saves',
  'clicks', 'reach', 'followers', 'impressions',
];

// Clicks are tracked separately and never counted as interactions.
export const INTERACTION_FIELDS = ['likes', 'comments', 'shares', 'saves'];

export function socialMetricsStorageKey(userId) {
  return 'ir_social_metrics_v1_' + (userId || 'local');
}

// Blank means "not provided" and counts as 0; anything else must be a
// non-negative whole number.
export function isValidMetric(value) {
  if (value === '' || value === null || value === undefined) return true;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0;
}

export function parseMetric(value) {
  if (value === '' || value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function validateMetrics(form) {
  return METRIC_FIELDS.every((key) => isValidMetric(form?.[key]));
}

function percent(numerator, denominator) {
  return denominator > 0 ? (numerator / denominator) * 100 : null;
}

// Returns interactions plus engagement rates. A rate is null when its
// denominator is zero or was not provided — never NaN or Infinity.
export function calculateEngagement(form) {
  const values = Object.fromEntries(
    METRIC_FIELDS.map((key) => [key, parseMetric(form?.[key])]),
  );
  const interactions = INTERACTION_FIELDS.reduce(
    (sum, key) => sum + values[key], 0,
  );
  return {
    values,
    interactions,
    rates: {
      reach: percent(interactions, values.reach),
      followers: percent(interactions, values.followers),
      impressions: percent(interactions, values.impressions),
      reachRatio: percent(values.reach, values.followers),
    },
  };
}

export function formatPercent(value) {
  return value === null || value === undefined || !Number.isFinite(Number(value))
    ? '—'
    : Number(value).toFixed(2) + '%';
}

export function csvCell(value) {
  return '"' + String(value ?? '').replace(/"/g, '""') + '"';
}

const CSV_HEADERS = [
  'date', 'platform', 'postTitle', 'campaign', 'contentType', 'postUrl',
  'likes', 'comments', 'shares', 'saves', 'clicks', 'interactions',
  'reach', 'followers', 'impressions',
  'engagementByReach', 'engagementByFollowers',
  'engagementByImpressions', 'reachToFollowerRatio',
];

export function buildMetricsCsv(rows) {
  const rateOf = (row, key) => {
    const v = row?.rates?.[key];
    return v === null || v === undefined ? '' : v;
  };
  const body = (rows || []).map((row) => CSV_HEADERS.map((key) => csvCell(
    {
      engagementByReach: rateOf(row, 'reach'),
      engagementByFollowers: rateOf(row, 'followers'),
      engagementByImpressions: rateOf(row, 'impressions'),
      reachToFollowerRatio: rateOf(row, 'reachRatio'),
    }[key] ?? row?.[key] ?? '',
  )).join(','));
  return [CSV_HEADERS.join(','), ...body].join('\n');
}

// Weighted summary over saved records: rates use summed interactions over
// summed denominators (only from rows that recorded that denominator), so a
// big post counts proportionally instead of averaging percentages.
export function summarizeRecords(records) {
  const rows = Array.isArray(records) ? records : [];
  const interactions = rows.reduce((sum, row) => sum + parseMetric(row?.interactions), 0);

  const weighted = (denominatorKey) => {
    const eligible = rows.filter((row) => parseMetric(row?.[denominatorKey]) > 0);
    const denominator = eligible.reduce(
      (sum, row) => sum + parseMetric(row[denominatorKey]), 0,
    );
    if (denominator <= 0) return null;
    const numerator = eligible.reduce(
      (sum, row) => sum + parseMetric(row.interactions), 0,
    );
    return (numerator / denominator) * 100;
  };

  const top = [...rows].sort(
    (a, b) => parseMetric(b?.interactions) - parseMetric(a?.interactions),
  )[0] || null;

  const byMonth = {};
  rows.forEach((row) => {
    const key = String(row?.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(key)) return;
    byMonth[key] = (byMonth[key] || 0) + parseMetric(row.interactions);
  });
  const trend = Object.entries(byMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6);

  const byPlatform = {};
  rows.forEach((row) => {
    const key = row?.platform || 'Unknown';
    if (!byPlatform[key]) byPlatform[key] = { posts: 0, interactions: 0, reach: 0 };
    byPlatform[key].posts += 1;
    byPlatform[key].interactions += parseMetric(row.interactions);
    byPlatform[key].reach += parseMetric(row.reach);
  });

  return {
    interactions,
    weightedReachRate: weighted('reach'),
    weightedImpressionRate: weighted('impressions'),
    top,
    trend,
    byPlatform,
  };
}
