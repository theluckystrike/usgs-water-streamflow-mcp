import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InputError,
  getGaugeRealtimeReadings,
  searchStateStreamflowGauges,
  getStreamflowHistory,
  findGaugesInBbox,
  compareRiverGauges,
} from '../src/core.js';
import worker from '../src/worker.js';

const mockFetch = async () =>
  JSON.stringify({
    value: {
      timeSeries: [
        {
          sourceInfo: {
            siteName: 'POTOMAC RIVER NEAR WASH, DC LITTLE FALLS PUMP STA',
            siteCode: [{ value: '01646500' }],
            geoLocation: { geogLocation: { latitude: 38.9498, longitude: -77.1276 } },
          },
          variable: { variableCode: [{ value: '00060' }] },
          values: [
            {
              value: [
                { value: '4100', dateTime: '2026-12-04T01:00:00.000-05:00' },
                { value: '4500', dateTime: '2026-12-04T02:00:00.000-05:00' },
              ],
            },
          ],
        },
        {
          sourceInfo: {
            siteName: 'POTOMAC RIVER NEAR WASH, DC LITTLE FALLS PUMP STA',
            siteCode: [{ value: '01646500' }],
            geoLocation: { geogLocation: { latitude: 38.9498, longitude: -77.1276 } },
          },
          variable: { variableCode: [{ value: '00065' }] },
          values: [{ value: [{ value: '3.25', dateTime: '2026-12-04T02:00:00.000-05:00' }] }],
        },
        {
          sourceInfo: {
            siteName: 'POTOMAC RIVER AT POINT OF ROCKS, MD',
            siteCode: [{ value: '01638500' }],
            geoLocation: { geogLocation: { latitude: 39.2737, longitude: -77.543 } },
          },
          variable: { variableCode: [{ value: '00060' }] },
          values: [{ value: [{ value: '3200', dateTime: '2026-12-04T02:00:00.000-05:00' }] }],
        },
      ],
    },
  });

test('getGaugeRealtimeReadings parses discharge and gauge height', async () => {
  const res = await getGaugeRealtimeReadings(mockFetch, { site_ids: '01646500' });
  assert.equal(res.gauges[0].site_id, '01646500');
  assert.equal(res.gauges[0].discharge_cfs, 4500);
  assert.equal(res.gauges[0].gauge_height_ft, 3.25);
});

test('getGaugeRealtimeReadings rejects invalid site_id', async () => {
  await assert.rejects(() => getGaugeRealtimeReadings(mockFetch, { site_ids: 'bad-id' }), InputError);
});

test('searchStateStreamflowGauges sorts by discharge descending', async () => {
  const res = await searchStateStreamflowGauges(mockFetch, { state_code: 'MD', limit: 5 });
  assert.equal(res.count, 2);
  assert.equal(res.gauges[0].discharge_cfs, 4500);
});

test('getStreamflowHistory computes min, max, and rising trend', async () => {
  const res = await getStreamflowHistory(mockFetch, { site_id: '01646500', period: 'P1D' });
  assert.equal(res.stats_cfs.min, 4100);
  assert.equal(res.stats_cfs.max, 4500);
  assert.equal(res.trend, 'RISING');
});

test('findGaugesInBbox validates bounds and returns gauges', async () => {
  const res = await findGaugesInBbox(mockFetch, { west: -78, south: 38.5, east: -77, north: 39.5 });
  assert.equal(res.count, 2);
});

test('compareRiverGauges ranks gauges by live flow', async () => {
  const res = await compareRiverGauges(mockFetch, { site_ids: '01646500,01638500' });
  assert.equal(res.ranked_by_discharge[0].site_id, '01646500');
});

test('worker responds on /health and /mcp tools/list', async () => {
  const health = await worker.fetch(new Request('https://example.workers.dev/health'));
  assert.equal(health.status, 200);
  const req = new Request('https://example.workers.dev/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  const res = await worker.fetch(req);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.tools.length, 5);
  for (const t of body.result.tools) {
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.destructiveHint, false);
  }
});
