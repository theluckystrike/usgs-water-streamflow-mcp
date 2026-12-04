// Tool registry shared by stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  InputError,
  REPO,
  getGaugeRealtimeReadings,
  searchStateStreamflowGauges,
  getStreamflowHistory,
  findGaugesInBbox,
  compareRiverGauges,
} from './core.js';

export const VERSION = '1.0.1';

export const META = {
  alias: 'usgs-water-streamflow',
  metaDescription:
    'Real-time USGS Water Services river gauge streamflow discharge, gauge height, and water temperature across the United States over MCP.',
  intro:
    'Real-time USGS Water Services river gauge streamflow discharge, gauge height, and water temperature across the United States.',
};

export const TOOL_INFO = [
  {
    name: 'get_gauge_realtime_readings',
    blurb: 'Fetch live streamflow discharge (cfs), gauge height (ft), and water temperature (C) for USGS site IDs.',
  },
  {
    name: 'search_state_streamflow_gauges',
    blurb: 'List active USGS river gauges in a US state sorted by live streamflow discharge.',
  },
  {
    name: 'get_streamflow_history',
    blurb: 'Retrieve recent instantaneous streamflow history (PT6H, P1D, P3D, P7D) with min, max, mean, and trend.',
  },
  {
    name: 'find_gauges_in_bbox',
    blurb: 'Discover active USGS water gauges inside a geographic bounding box with live flow readings.',
  },
  {
    name: 'compare_river_gauges',
    blurb: 'Compare live discharge, gauge height, and water temperature side by side across multiple USGS gauges.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function ok(data) {
  return {
    content: [{ type: 'text', text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text', text: `${e instanceof InputError ? 'Error' : 'Upstream USGS Water API error'}: ${msg}` }],
  };
}

const wrap = (fn) => async (a) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText) {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'get_gauge_realtime_readings',
    {
      title: 'Get USGS gauge realtime readings',
      description:
        'Retrieve live USGS river gauge streamflow discharge (cfs), gauge height (ft), and water temperature (C) for one or more USGS site IDs.',
      inputSchema: {
        site_ids: z.string().optional().describe('Comma-separated numeric USGS site IDs (default "01646500" Potomac River at Little Falls).'),
      },
      annotations: { title: 'Get USGS gauge realtime readings', ...RO },
    },
    wrap((a) => getGaugeRealtimeReadings(fetchText, a))
  );

  server.registerTool(
    'search_state_streamflow_gauges',
    {
      title: 'Search state USGS streamflow gauges',
      description:
        'Find active USGS river gauges in a 2-letter US state ranked by live streamflow discharge volume.',
      inputSchema: {
        state_code: z.string().length(2).describe('2-letter US state postal code (e.g. "MD", "CA", "TX", "CO").'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum gauges to return (1 to 25, default 10).'),
      },
      annotations: { title: 'Search state USGS streamflow gauges', ...RO },
    },
    wrap((a) => searchStateStreamflowGauges(fetchText, a))
  );

  server.registerTool(
    'get_streamflow_history',
    {
      title: 'Get USGS streamflow history',
      description:
        'Fetch recent instantaneous streamflow discharge history for a USGS site ID with min, max, mean, and rising/falling/steady trend.',
      inputSchema: {
        site_id: z.string().optional().describe('Numeric USGS gauge ID (default "01646500").'),
        period: z.string().optional().describe('ISO-8601 duration such as "PT6H", "P1D", "P3D", or "P7D" (default "P1D").'),
      },
      annotations: { title: 'Get USGS streamflow history', ...RO },
    },
    wrap((a) => getStreamflowHistory(fetchText, a))
  );

  server.registerTool(
    'find_gauges_in_bbox',
    {
      title: 'Find USGS gauges in bounding box',
      description:
        'Discover active USGS streamflow and stage gauges inside a geographic bounding box (max 5 degree span).',
      inputSchema: {
        west: z.number().min(-180).max(180).describe('Western longitude bound.'),
        south: z.number().min(-90).max(90).describe('Southern latitude bound.'),
        east: z.number().min(-180).max(180).describe('Eastern longitude bound.'),
        north: z.number().min(-90).max(90).describe('Northern latitude bound.'),
        limit: z.number().int().min(1).max(30).optional().describe('Maximum gauges to return (default 15).'),
      },
      annotations: { title: 'Find USGS gauges in bounding box', ...RO },
    },
    wrap((a) => findGaugesInBbox(fetchText, a))
  );

  server.registerTool(
    'compare_river_gauges',
    {
      title: 'Compare USGS river gauges',
      description:
        'Compare live discharge, gauge height, and water temperature across 2 to 10 USGS river gauges ranked by flow.',
      inputSchema: {
        site_ids: z.string().optional().describe('Comma-separated numeric USGS site IDs (default "01646500,01638500").'),
      },
      annotations: { title: 'Compare USGS river gauges', ...RO },
    },
    wrap((a) => compareRiverGauges(fetchText, a))
  );

  return server;
}
