import {
  type BreakdownRow,
  type LinkStats,
  type OverviewResponse,
  type OverviewStats,
  type ScanStats,
  STATS_DEFAULT_DAYS,
  STATS_MAX_DAYS,
  STATS_QUERY_PARAMS,
  STATS_UNKNOWN_KEY,
  type StatsResponse,
  type TimelinePoint,
  TOP_LINKS_LIMIT,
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

interface ScanScope {
  /** The link the numbers are for, or null for every link. */
  linkId: number | null;
  from: number;
  to: number;
  /** SQL condition for the scans that count; fixed text, never request data. */
  counted: string;
  /** SQL condition for counted scans in scope and in the window. Binds ?1 to ?3. */
  windowed: string;
}

/**
 * Aggregates scans for one link, or for all of them when `linkId` is null.
 *
 * The window is whole UTC calendar days so it lines up with the timeline's
 * buckets: it ends at the next UTC midnight (exclusive) and reaches back
 * `days` days, which makes today the last point and gives exactly `days`
 * points. All aggregation happens in SQL, in one batch (one round trip): the
 * (link_id, scanned_at) index serves one link, the scanned_at index all of
 * them. `extra` adds the caller's own statements to the same batch.
 */
async function aggregateScans(
  env: Env,
  linkId: number | null,
  days: number,
  excludeBots: boolean,
  now: number,
  extra: (scope: ScanScope) => D1PreparedStatement[],
): Promise<{ stats: ScanStats; extra: D1Result[] }> {
  const to = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  const from = to - days * DAY_MS;

  // Fixed SQL fragments, never request data. ?1 is bound either way, so the
  // parameter numbers are the same for both scopes.
  const counted = excludeBots ? "is_bot = 0" : "1 = 1";
  const scoped = linkId === null ? "?1 IS NULL" : "link_id = ?1";
  const windowed = `${scoped} AND scanned_at >= ?2 AND scanned_at < ?3 AND ${counted}`;
  const breakdown = (expression: string) =>
    env.DB.prepare(
      `SELECT ${expression} AS key, count(*) AS scans FROM scans WHERE ${windowed}
        GROUP BY key ORDER BY scans DESC, key ASC`,
    ).bind(linkId, from, to);
  const orUnknown = (column: string) => `coalesce(nullif(${column}, ''), '${STATS_UNKNOWN_KEY}')`;

  const [totals, timeline, countries, devices, os, referrers, ...rest] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         sum(scanned_at >= ?2 AND scanned_at < ?3 AND ${counted}) AS total_scans,
         sum(scanned_at >= ?2 AND scanned_at < ?3 AND is_bot = 1) AS bot_scans,
         sum(${counted}) AS all_time_scans,
         max(CASE WHEN ${counted} THEN scanned_at END) AS last_scan_at
       FROM scans WHERE ${scoped}`,
    ).bind(linkId, from, to),
    env.DB.prepare(
      `SELECT strftime('%Y-%m-%d', scanned_at / 1000, 'unixepoch') AS day, count(*) AS scans
         FROM scans WHERE ${windowed} GROUP BY day`,
    ).bind(linkId, from, to),
    breakdown(orUnknown("country")),
    breakdown("device_type"),
    breakdown("os"),
    breakdown(orUnknown("referrer")),
    ...extra({ linkId, from, to, counted, windowed }),
  ]);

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
    stats: {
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
    },
    extra: rest,
  };
}

/** One link's stats, or null when the link does not exist. */
export async function computeStats(
  env: Env,
  linkId: number,
  days: number,
  excludeBots: boolean,
  now = Date.now(),
): Promise<LinkStats | null> {
  const { stats, extra } = await aggregateScans(env, linkId, days, excludeBots, now, () => [
    env.DB.prepare("SELECT id FROM links WHERE id = ?1").bind(linkId),
  ]);
  const [link] = extra;
  if (!link || link.results.length === 0) return null;
  return { linkId, ...stats };
}

interface TopLinkSqlRow {
  link_id: number;
  slug: string;
  scans: number;
}

/** Stats over every link, with the links that were scanned the most. */
export async function computeOverview(
  env: Env,
  days: number,
  excludeBots: boolean,
  now = Date.now(),
): Promise<OverviewStats> {
  const { stats, extra } = await aggregateScans(
    env,
    null,
    days,
    excludeBots,
    now,
    ({ from, to, windowed }) => [
      env.DB.prepare("SELECT count(*) AS n FROM links"),
      env.DB.prepare(`SELECT count(DISTINCT link_id) AS n FROM scans WHERE ${windowed}`).bind(
        null,
        from,
        to,
      ),
      env.DB.prepare(
        `SELECT l.id AS link_id, l.slug, count(*) AS scans
           FROM scans JOIN links l ON l.id = scans.link_id
          WHERE ${windowed}
          GROUP BY l.id ORDER BY scans DESC, l.slug ASC LIMIT ${TOP_LINKS_LIMIT}`,
      ).bind(null, from, to),
    ],
  );
  const [links, scanned, top] = extra;
  const count = (result: D1Result | undefined) =>
    ((result?.results[0] ?? {}) as { n?: number }).n ?? 0;
  return {
    ...stats,
    linkCount: count(links),
    scannedLinks: count(scanned),
    topLinks: ((top?.results ?? []) as TopLinkSqlRow[]).map((row) => ({
      linkId: row.link_id,
      slug: row.slug,
      scans: row.scans,
    })),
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

/** GET on /api/stats. */
export async function handleOverview(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed(["GET"]);
  const query = parseQuery(new URL(request.url));
  if (query instanceof Response) return query;
  return json<OverviewResponse>({
    stats: await computeOverview(env, query.days, query.excludeBots),
  });
}
