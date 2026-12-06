import {
  type BreakdownRow,
  type LinkStats,
  STATS_DEFAULT_DAYS,
  STATS_MAX_DAYS,
  STATS_QUERY_PARAMS,
  STATS_UNKNOWN_KEY,
  type StatsResponse,
  type TimelinePoint,
} from "../../shared/contract";
import { apiError, json } from "../http";
import { linkNotFound, methodNotAllowed } from "./links";

const DAY_MS = 24 * 60 * 60 * 1000;

interface TotalsRow {
  total_scans: number | null;
  bot_scans: number | null;
  all_time_scans: number | null;
  last_scan_at: number | null;
}

interface TimelineRow {
  day: string;
  scans: number;
}

/** The parsed query, or the error response to send. */
function parseQuery(url: URL): { days: number; excludeBots: boolean } | Response {
  let days = STATS_DEFAULT_DAYS;
  const rawDays = url.searchParams.get(STATS_QUERY_PARAMS.days);
  if (rawDays !== null) {
    days = /^\d{1,4}$/.test(rawDays) ? Number(rawDays) : Number.NaN;
    if (!(days >= 1 && days <= STATS_MAX_DAYS)) {
      return apiError(
        "bad_request",
        `days must be a whole number from 1 to ${STATS_MAX_DAYS}.`,
        STATS_QUERY_PARAMS.days,
      );
    }
  }

  let excludeBots = true;
  const rawExcludeBots = url.searchParams.get(STATS_QUERY_PARAMS.excludeBots);
  if (rawExcludeBots !== null) {
    if (rawExcludeBots !== "true" && rawExcludeBots !== "false") {
      return apiError(
        "bad_request",
        "excludeBots must be true or false.",
        STATS_QUERY_PARAMS.excludeBots,
      );
    }
    excludeBots = rawExcludeBots === "true";
  }
  return { days, excludeBots };
}

/** UTC calendar day of a timestamp, YYYY-MM-DD: the same key SQLite produces. */
function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/**
 * Aggregates one link's scans.
 *
 * The window is whole UTC calendar days so it lines up with the timeline's
 * buckets: it ends at the next UTC midnight (exclusive) and reaches back
 * `days` days, which makes today the last point and gives exactly `days`
 * points. All aggregation happens in SQL, in one batch (one round trip), and
 * every query is served by the (link_id, scanned_at) index.
 */
export async function computeStats(
  env: Env,
  linkId: number,
  days: number,
  excludeBots: boolean,
  now = Date.now(),
): Promise<LinkStats | null> {
  const to = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  const from = to - days * DAY_MS;

  // Fixed SQL fragments, never request data.
  const counted = excludeBots ? "is_bot = 0" : "1 = 1";
  const windowed = `link_id = ?1 AND scanned_at >= ?2 AND scanned_at < ?3 AND ${counted}`;
  const breakdown = (expression: string) =>
    env.DB.prepare(
      `SELECT ${expression} AS key, count(*) AS scans FROM scans WHERE ${windowed}
        GROUP BY key ORDER BY scans DESC, key ASC`,
    ).bind(linkId, from, to);
  const orUnknown = (column: string) => `coalesce(nullif(${column}, ''), '${STATS_UNKNOWN_KEY}')`;

  const [link, totals, timeline, countries, devices, os, referrers] = await env.DB.batch([
    env.DB.prepare("SELECT id FROM links WHERE id = ?1").bind(linkId),
    env.DB.prepare(
      `SELECT
         sum(scanned_at >= ?2 AND scanned_at < ?3 AND ${counted}) AS total_scans,
         sum(scanned_at >= ?2 AND scanned_at < ?3 AND is_bot = 1) AS bot_scans,
         sum(${counted}) AS all_time_scans,
         max(CASE WHEN ${counted} THEN scanned_at END) AS last_scan_at
       FROM scans WHERE link_id = ?1`,
    ).bind(linkId, from, to),
    env.DB.prepare(
      `SELECT strftime('%Y-%m-%d', scanned_at / 1000, 'unixepoch') AS day, count(*) AS scans
         FROM scans WHERE ${windowed} GROUP BY day`,
    ).bind(linkId, from, to),
    breakdown(orUnknown("country")),
    breakdown("device_type"),
    breakdown("os"),
    breakdown(orUnknown("referrer")),
  ]);
  if (!link || link.results.length === 0) return null;

  const totalsRow = (totals?.results[0] ?? {}) as Partial<TotalsRow>;
  const scansByDay = new Map(
    ((timeline?.results ?? []) as TimelineRow[]).map((row) => [row.day, row.scans]),
  );
  const points: TimelinePoint[] = [];
  for (let dayStart = from; dayStart < to; dayStart += DAY_MS) {
    const day = utcDay(dayStart);
    points.push({ day, scans: scansByDay.get(day) ?? 0 });
  }
  const rows = (result: D1Result | undefined): BreakdownRow[] =>
    ((result?.results ?? []) as BreakdownRow[]).map(({ key, scans }) => ({ key, scans }));

  return {
    linkId,
    from,
    to,
    days,
    excludeBots,
    totalScans: totalsRow.total_scans ?? 0,
    botScans: totalsRow.bot_scans ?? 0,
    allTimeScans: totalsRow.all_time_scans ?? 0,
    lastScanAt: totalsRow.last_scan_at ?? null,
    timeline: points,
    countries: rows(countries),
    devices: rows(devices),
    os: rows(os),
    referrers: rows(referrers),
  };
}

/** GET on /api/links/:id/stats. */
export async function handleStats(
  request: Request,
  env: Env,
  _ctx: ExecutionContext,
  linkId: number,
): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed(["GET"]);
  const query = parseQuery(new URL(request.url));
  if (query instanceof Response) return query;

  const stats = await computeStats(env, linkId, query.days, query.excludeBots);
  return stats ? json<StatsResponse>({ stats }) : linkNotFound();
}
