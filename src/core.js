// Core USGS NWIS Instantaneous Values (waterservices.usgs.gov/nwis/iv/) domain functions.
export const REPO = 'usgs-water-streamflow-mcp';
export const BASE_URL = 'https://waterservices.usgs.gov/nwis/iv/';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';

export class InputError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'InputError';
  }
}

function parseTimeSeries(rawJson) {
  const tsList = rawJson?.value?.timeSeries || [];
  const bySite = new Map();
  for (const ts of tsList) {
    const info = ts.sourceInfo || {};
    const siteCode = info.siteCode?.[0]?.value;
    if (!siteCode) continue;
    if (!bySite.has(siteCode)) {
      const geo = info.geoLocation?.geogLocation || {};
      bySite.set(siteCode, {
        site_id: siteCode,
        site_name: info.siteName || 'Unknown USGS Gauge',
        latitude: geo.latitude ?? null,
        longitude: geo.longitude ?? null,
        discharge_cfs: null,
        gauge_height_ft: null,
        water_temp_c: null,
        observed_at: null,
      });
    }
    const rec = bySite.get(siteCode);
    const paramCd = ts.variable?.variableCode?.[0]?.value;
    const vals = ts.values?.[0]?.value || [];
    const latest = vals.at(-1);
    const num = latest && latest.value !== '-999999' ? Number(latest.value) : null;
    if (latest?.dateTime && (!rec.observed_at || latest.dateTime > rec.observed_at)) {
      rec.observed_at = latest.dateTime;
    }
    if (paramCd === '00060' && Number.isFinite(num)) rec.discharge_cfs = num;
    if (paramCd === '00065' && Number.isFinite(num)) rec.gauge_height_ft = num;
    if (paramCd === '00010' && Number.isFinite(num)) rec.water_temp_c = num;
  }
  return [...bySite.values()];
}

export async function getGaugeRealtimeReadings(fetchText, args = {}) {
  const sitesRaw = (args.site_ids || '01646500').trim();
  const sites = sitesRaw.split(',').map((s) => s.trim()).filter(Boolean);
  if (!sites.length || sites.length > 10 || sites.some((s) => !/^\d{8,15}$/.test(s))) {
    throw new InputError('site_ids must be 1 to 10 comma-separated numeric USGS site IDs (e.g. "01646500")');
  }
  const qs = new URLSearchParams({
    format: 'json',
    sites: sites.join(','),
    parameterCd: '00060,00065,00010',
    siteStatus: 'active',
  });
  const url = `${BASE_URL}?${qs.toString()}`;
  const data = JSON.parse(await fetchText(url, { cacheTtl: 180 }));
  const gauges = parseTimeSeries(data);
  const lead = gauges[0];
  return {
    summary: gauges.length
      ? `Retrieved live USGS readings for ${gauges.length} gauge(s). ${lead.site_name} (${lead.site_id}): discharge ${lead.discharge_cfs ?? 'n/a'} cfs, gauge height ${lead.gauge_height_ft ?? 'n/a'} ft.`
      : `No active USGS readings found for site_ids=${sites.join(',')}.`,
    source: url,
    count: gauges.length,
    gauges,
  };
}

export async function searchStateStreamflowGauges(fetchText, args = {}) {
  const state = (args.state_code || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state)) {
    throw new InputError('state_code must be a 2-letter US state postal code (e.g. "MD", "CA", "TX")');
  }
  const limit = Math.min(Math.max(Number(args.limit ?? 10), 1), 25);
  const qs = new URLSearchParams({
    format: 'json',
    stateCd: state,
    parameterCd: '00060,00065',
    siteStatus: 'active',
  });
  const url = `${BASE_URL}?${qs.toString()}`;
  const data = JSON.parse(await fetchText(url, { cacheTtl: 300 }));
  const all = parseTimeSeries(data)
    .filter((g) => g.discharge_cfs != null)
    .sort((a, b) => (b.discharge_cfs ?? 0) - (a.discharge_cfs ?? 0));
  const top = all.slice(0, limit);
  return {
    summary: `Found ${all.length} active USGS streamflow gauges in ${state} (showing top ${top.length} by discharge). Highest: ${top[0]?.site_name || 'n/a'} at ${top[0]?.discharge_cfs ?? 'n/a'} cfs.`,
    source: url,
    state_code: state,
    total_active_gauges: all.length,
    count: top.length,
    gauges: top,
  };
}

export async function getStreamflowHistory(fetchText, args = {}) {
  const siteId = (args.site_id || '01646500').trim();
  if (!/^\d{8,15}$/.test(siteId)) {
    throw new InputError('site_id must be an 8 to 15 digit numeric USGS gauge ID');
  }
  const period = (args.period || 'P1D').trim().toUpperCase();
  if (!/^P(\d{1,2}D|T\d{1,2}H)$/.test(period)) {
    throw new InputError('period must be an ISO-8601 duration such as "PT6H", "P1D", "P3D", or "P7D"');
  }
  const qs = new URLSearchParams({
    format: 'json',
    sites: siteId,
    parameterCd: '00060,00065',
    period,
    siteStatus: 'active',
  });
  const url = `${BASE_URL}?${qs.toString()}`;
  const data = JSON.parse(await fetchText(url, { cacheTtl: 300 }));
  const tsList = data?.value?.timeSeries || [];
  const flowTs = tsList.find((t) => t.variable?.variableCode?.[0]?.value === '00060');
  const siteName = flowTs?.sourceInfo?.siteName || tsList[0]?.sourceInfo?.siteName || siteId;
  const pts = (flowTs?.values?.[0]?.value || [])
    .map((v) => ({ time: v.dateTime, discharge_cfs: Number(v.value) }))
    .filter((p) => Number.isFinite(p.discharge_cfs) && p.discharge_cfs > -99999);
  const nums = pts.map((p) => p.discharge_cfs);
  const min = nums.length ? Math.min(...nums) : null;
  const max = nums.length ? Math.max(...nums) : null;
  const avg = nums.length ? Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2)) : null;
  const first = nums[0] ?? null;
  const last = nums.at(-1) ?? null;
  const trend = first != null && last != null ? (last > first * 1.05 ? 'RISING' : last < first * 0.95 ? 'FALLING' : 'STEADY') : 'UNKNOWN';
  return {
    summary: `Streamflow history (${period}) for ${siteName} (${siteId}): ${pts.length} samples, latest ${last ?? 'n/a'} cfs, min ${min ?? 'n/a'}, max ${max ?? 'n/a'}, trend ${trend}.`,
    source: url,
    site_id: siteId,
    site_name: siteName,
    period,
    sample_count: pts.length,
    trend,
    stats_cfs: { min, max, mean: avg, first, latest: last },
    recent_samples: pts.slice(-12),
  };
}

export async function findGaugesInBbox(fetchText, args = {}) {
  const { west, south, east, north } = args;
  if (![west, south, east, north].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new InputError('west, south, east, and north must be finite numbers');
  }
  if (west >= east || south >= north || east - west > 5 || north - south > 5) {
    throw new InputError('bounding box must satisfy west < east, south < north, and span at most 5 degrees');
  }
  const limit = Math.min(Math.max(Number(args.limit ?? 15), 1), 30);
  const bBox = `${west.toFixed(4)},${south.toFixed(4)},${east.toFixed(4)},${north.toFixed(4)}`;
  const qs = new URLSearchParams({
    format: 'json',
    bBox,
    parameterCd: '00060,00065',
    siteStatus: 'active',
  });
  const url = `${BASE_URL}?${qs.toString()}`;
  const data = JSON.parse(await fetchText(url, { cacheTtl: 300 }));
  const gauges = parseTimeSeries(data).slice(0, limit);
  return {
    summary: `Found ${gauges.length} active USGS water gauge(s) in bounding box [${bBox}].`,
    source: url,
    bbox: bBox,
    count: gauges.length,
    gauges,
  };
}

export async function compareRiverGauges(fetchText, args = {}) {
  const sitesRaw = (args.site_ids || '01646500,01638500').trim();
  const sites = sitesRaw.split(',').map((s) => s.trim()).filter(Boolean);
  if (sites.length < 2 || sites.length > 10 || sites.some((s) => !/^\d{8,15}$/.test(s))) {
    throw new InputError('site_ids must be 2 to 10 comma-separated numeric USGS site IDs');
  }
  const qs = new URLSearchParams({
    format: 'json',
    sites: sites.join(','),
    parameterCd: '00060,00065,00010',
    siteStatus: 'active',
  });
  const url = `${BASE_URL}?${qs.toString()}`;
  const data = JSON.parse(await fetchText(url, { cacheTtl: 180 }));
  const gauges = parseTimeSeries(data).sort((a, b) => (b.discharge_cfs ?? -1) - (a.discharge_cfs ?? -1));
  const highest = gauges[0];
  return {
    summary: `Compared ${gauges.length} USGS river gauges. Highest live discharge: ${highest?.site_name || 'n/a'} (${highest?.site_id || 'n/a'}) at ${highest?.discharge_cfs ?? 'n/a'} cfs.`,
    source: url,
    count: gauges.length,
    ranked_by_discharge: gauges,
  };
}
