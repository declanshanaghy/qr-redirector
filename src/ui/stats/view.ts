import {
  ADMIN_LINK_PARAM,
  adminPaths,
  type BreakdownRow,
  isValidDestination,
  type Link,
  type LinkStats,
  STATS_DEFAULT_DAYS,
  STATS_MAX_DAYS,
  STATS_QUERY_PARAMS,
  type StatsQuery,
} from "../../shared/contract";
import { buildTimelineSeries, renderTimelineChart, renderTimelineTable } from "./chart";
import {
  countryLabel,
  deviceLabel,
  escapeHtml,
  formatCount,
  formatRelative,
  formatShare,
  formatTimestamp,
  osLabel,
  pluralize,
  referrerLabel,
} from "./format";

/**
 * The stats page as pure functions: page state in, HTML strings out. main.ts
 * owns the DOM, the fetches and the events; everything testable lives here.
 * Every value that comes from the API or the URL is escaped on its way in.
 */

// ---------------------------------------------------------------------------
// View state: the window and the bot filter, mirrored in the page's URL
// ---------------------------------------------------------------------------

export interface ViewState {
  days: number;
  excludeBots: boolean;
}

export const DEFAULT_VIEW_STATE: ViewState = { days: STATS_DEFAULT_DAYS, excludeBots: true };

/** Window lengths offered as buttons. */
export const DAY_PRESETS: readonly number[] = [7, 30, 90, 365];

/** Reads the view state from a query string, falling back to the defaults. */
export function parseViewState(search: string): ViewState {
  const params = new URLSearchParams(search);
  const rawDays = params.get(STATS_QUERY_PARAMS.days);
  let days = DEFAULT_VIEW_STATE.days;
  if (rawDays !== null && /^\d+$/.test(rawDays)) {
    days = Math.min(STATS_MAX_DAYS, Math.max(1, Number(rawDays)));
  }
  // Bots stay out unless the URL asks for them in so many words.
  const excludeBots = params.get(STATS_QUERY_PARAMS.excludeBots) !== "false";
  return { days, excludeBots };
}

/** The page's query string for a link and a view state; defaults are left out. */
export function viewSearch(linkId: number, state: ViewState): string {
  const params = new URLSearchParams();
  params.set(ADMIN_LINK_PARAM, String(linkId));
  if (state.days !== DEFAULT_VIEW_STATE.days) {
    params.set(STATS_QUERY_PARAMS.days, String(state.days));
  }
  if (!state.excludeBots) params.set(STATS_QUERY_PARAMS.excludeBots, "false");
  return `?${params.toString()}`;
}

/** The API query for a view state. Always explicit, so server defaults cannot drift. */
export function toStatsQuery(state: ViewState): StatsQuery {
  return { days: state.days, excludeBots: state.excludeBots };
}

/** The state after the "Include bot scans" box changes. */
export function withBotsIncluded(state: ViewState, includeBots: boolean): ViewState {
  return { ...state, excludeBots: !includeBots };
}

/** The state after a window button is pressed. */
export function withDays(state: ViewState, days: number): ViewState {
  if (!Number.isInteger(days) || days < 1 || days > STATS_MAX_DAYS) return state;
  return { ...state, days };
}

function windowLabel(days: number): string {
  return days === 1 ? "last day" : `last ${formatCount(days)} days`;
}

// ---------------------------------------------------------------------------
// Chrome: header bar, link heading, filters
// ---------------------------------------------------------------------------

/** The page frame shared with the rest of the admin: header bar and regions. */
export function renderShell(host: string): string {
  const links = adminPaths.designer();
  return (
    `<header class="app-bar"><div class="app-bar-inner">` +
    `<div class="app-name">QR Redirector</div>` +
    `<nav aria-label="Main"><a href="${links}" class="is-section">Links</a>` +
    `<a href="${links}#new">New link</a></nav>` +
    `<div class="app-host">${escapeHtml(host)}</div>` +
    `</div></header>` +
    `<main class="page">` +
    `<a class="back" href="${links}">Back to links</a>` +
    `<div id="link-header"></div><div id="controls"></div>` +
    `<div id="stats" aria-live="polite"></div>` +
    `</main>`
  );
}

/** The link's short URL and destination. */
export function renderLinkHeader(link: Link, host: string): string {
  const destination = escapeHtml(link.destination);
  // Only a destination the contract accepts becomes a live link.
  const target = isValidDestination(link.destination)
    ? `<a href="${destination}" rel="noopener noreferrer">${destination}</a>`
    : destination;
  return (
    `<div class="link-header">` +
    `<div class="link-title"><p class="eyebrow">Stats</p>` +
    `<h1><span class="host">${escapeHtml(host)}/</span>${escapeHtml(link.slug)}</h1>` +
    `<p class="destination"><span class="label">Goes to</span> ${target}</p></div>` +
    `<a class="button" href="${adminPaths.designer(link.id)}">Edit link</a>` +
    `</div>`
  );
}

/** Heading used while the link is unknown, so the page always has an h1. */
export function renderPlainHeader(): string {
  return `<div class="link-header"><h1>Stats</h1></div>`;
}

/** The filter row: window length and the bot toggle. It scopes everything below it. */
export function renderControls(state: ViewState): string {
  const presets = DAY_PRESETS.includes(state.days)
    ? DAY_PRESETS
    : [...DAY_PRESETS, state.days].sort((a, b) => a - b);
  const buttons = presets
    .map(
      (days) =>
        `<button type="button" class="seg" data-days="${days}" aria-pressed="${days === state.days}">` +
        `${escapeHtml(formatCount(days))} ${days === 1 ? "day" : "days"}</button>`,
    )
    .join("");
  return (
    `<div class="filters">` +
    `<div class="seg-group" role="group" aria-label="Window">${buttons}</div>` +
    `<label class="check"><input type="checkbox" id="include-bots"${state.excludeBots ? "" : " checked"}>` +
    `Include bot scans</label>` +
    `</div>`
  );
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export interface RenderContext {
  /** Epoch ms the page is rendered at, for "3 hours ago". */
  now: number;
  /** IANA zone for the last-scan time. Omitted: the viewer's own zone. */
  timeZone?: string;
}

function tile(label: string, value: string, note: string): string {
  return (
    `<div class="tile"><div class="tile-label">${escapeHtml(label)}</div>` +
    `<div class="tile-value">${escapeHtml(value)}</div>` +
    `<div class="tile-note">${escapeHtml(note)}</div></div>`
  );
}

/** The four headline numbers. */
export function renderTotals(stats: LinkStats, context: RenderContext): string {
  const window = windowLabel(stats.days);
  const filter = stats.excludeBots ? "Bots excluded" : "Bots included";
  const lastScan =
    stats.lastScanAt === null
      ? tile("Last scan", "Never", stats.excludeBots ? "No scans from people yet" : "No scans yet")
      : tile(
          "Last scan",
          formatRelative(stats.lastScanAt, context.now),
          formatTimestamp(stats.lastScanAt, context.timeZone),
        );
  return (
    `<section class="tiles" aria-label="Totals">` +
    tile(`Scans, ${window}`, formatCount(stats.totalScans), filter) +
    tile("All-time scans", formatCount(stats.allTimeScans), filter) +
    tile(
      `Bot scans, ${window}`,
      formatCount(stats.botScans),
      stats.excludeBots ? "Left out of the other numbers" : "Counted in the other numbers",
    ) +
    lastScan +
    `</section>`
  );
}

/** A one-line hint when the numbers below would otherwise look broken. */
export function renderNotice(stats: LinkStats): string {
  if (stats.totalScans > 0) return "";
  let text: string;
  if (stats.excludeBots && stats.botScans > 0) {
    text = `The only scans in the ${windowLabel(stats.days)} came from bots (${formatCount(stats.botScans)}). Tick "Include bot scans" to see them.`;
  } else if (stats.allTimeScans === 0) {
    text = "This link has not been scanned yet. Scans appear here as soon as they happen.";
  } else {
    text = `No scans in the ${windowLabel(stats.days)}. Try a longer window.`;
  }
  return `<p class="notice">${escapeHtml(text)}</p>`;
}

/** The timeline card: chart, readout line and the same data as a table. */
export function renderTimeline(stats: LinkStats): string {
  const series = buildTimelineSeries(stats.timeline);
  const title = series.unit === "day" ? "Scans per day" : "Scans per week";
  const head = `<div class="card-head"><h2>${title}</h2><p class="card-note">Days are counted in UTC</p></div>`;
  if (series.total === 0 || series.buckets.length === 0) {
    return (
      `<section class="card">${head}` +
      `<p class="empty">No scans in the ${escapeHtml(windowLabel(stats.days))}, so there is nothing to chart.</p>` +
      `</section>`
    );
  }
  return (
    `<section class="card">${head}` +
    `<div class="scroll-box chart-box">${renderTimelineChart(series)}</div>` +
    `<p class="chart-readout" aria-hidden="true" data-default="Point at a bar to read its value.">Point at a bar to read its value.</p>` +
    `<details class="chart-data"><summary>Show the numbers as a table</summary>` +
    `<div class="scroll-box table-box">${renderTimelineTable(series)}</div></details>` +
    `</section>`
  );
}

/** Most rows a breakdown lists before folding the tail into one "others" row. */
export const BREAKDOWN_ROW_LIMIT = 10;

export interface BreakdownSpec {
  title: string;
  /** Column heading for the bucket name. */
  column: string;
  label: (key: string) => string;
}

/** One breakdown as a table of name, scans and share, with a thin share meter. */
export function renderBreakdown(spec: BreakdownSpec, rows: readonly BreakdownRow[]): string {
  const head = `<div class="card-head"><h2>${escapeHtml(spec.title)}</h2></div>`;
  const total = rows.reduce((sum, row) => sum + row.scans, 0);
  if (rows.length === 0 || total === 0) {
    return `<section class="card">${head}<p class="empty">No scans to break down.</p></section>`;
  }
  const sorted = [...rows].sort((a, b) => b.scans - a.scans);
  const shown = sorted.slice(0, BREAKDOWN_ROW_LIMIT).map((row) => ({
    label: spec.label(row.key),
    scans: row.scans,
  }));
  const rest = sorted.slice(BREAKDOWN_ROW_LIMIT);
  if (rest.length > 0) {
    shown.push({
      label: `${pluralize(rest.length, "other")}`,
      scans: rest.reduce((sum, row) => sum + row.scans, 0),
    });
  }
  const body = shown
    .map((row) => {
      const width = Math.max(0, Math.min(100, (row.scans / total) * 100)).toFixed(1);
      return (
        `<tr><th scope="row">${escapeHtml(row.label)}</th>` +
        `<td class="num">${escapeHtml(formatCount(row.scans))}</td>` +
        `<td class="share"><span class="share-value">${formatShare(row.scans, total)}</span>` +
        `<span class="meter" aria-hidden="true"><span style="width:${width}%"></span></span></td></tr>`
      );
    })
    .join("");
  return (
    `<section class="card">${head}<div class="scroll-box table-box">` +
    `<table class="data-table"><thead><tr><th scope="col">${escapeHtml(spec.column)}</th>` +
    `<th scope="col" class="num">Scans</th><th scope="col">Share</th></tr></thead>` +
    `<tbody>${body}</tbody></table></div></section>`
  );
}

const BREAKDOWNS: readonly (BreakdownSpec & {
  rows: (stats: LinkStats) => readonly BreakdownRow[];
})[] = [
  { title: "Countries", column: "Country", label: countryLabel, rows: (stats) => stats.countries },
  { title: "Devices", column: "Device type", label: deviceLabel, rows: (stats) => stats.devices },
  { title: "Operating systems", column: "OS", label: osLabel, rows: (stats) => stats.os },
  {
    title: "Referrers",
    column: "Referrer",
    label: referrerLabel,
    rows: (stats) => stats.referrers,
  },
];

/** Everything below the filter row for one stats response. */
export function renderStats(stats: LinkStats, context: RenderContext): string {
  return (
    renderNotice(stats) +
    renderTotals(stats, context) +
    renderTimeline(stats) +
    `<div class="breakdowns">${BREAKDOWNS.map((spec) => renderBreakdown(spec, spec.rows(stats))).join("")}</div>`
  );
}

// ---------------------------------------------------------------------------
// Messages: loading, missing link, failures
// ---------------------------------------------------------------------------

export interface Message {
  title: string;
  body: string;
  /** Offer a retry button. */
  retry: boolean;
}

export function renderMessage(message: Message, tone: "info" | "error" = "info"): string {
  const retry = message.retry
    ? `<button type="button" class="button" data-action="retry">Try again</button>`
    : "";
  return (
    `<section class="card message${tone === "error" ? " is-error" : ""}"${tone === "error" ? ' role="alert"' : ""}>` +
    `<h2>${escapeHtml(message.title)}</h2><p>${escapeHtml(message.body)}</p>` +
    `<div class="message-actions">${retry}<a class="button" href="${adminPaths.designer()}">Back to links</a></div>` +
    `</section>`
  );
}

export function renderLoading(): string {
  return `<p class="loading">Loading stats…</p>`;
}

/** The page was opened without a usable `?link=` id. */
export const MISSING_LINK_MESSAGE: Message = {
  title: "No link selected",
  body: "This page shows the stats for one link, but the address does not name one. Pick a link from the list.",
  retry: false,
};

/** What a failed load looks like to the page: an ApiError, or anything fetch threw. */
export interface LoadFailure {
  status?: number;
  code?: string;
  message?: string;
}

function asFailure(error: unknown): LoadFailure {
  if (typeof error !== "object" || error === null) return {};
  const { status, code, message } = error as Record<string, unknown>;
  const failure: LoadFailure = {};
  if (typeof status === "number") failure.status = status;
  if (typeof code === "string") failure.code = code;
  if (typeof message === "string") failure.message = message;
  return failure;
}

/** Whether a failed link lookup means the link does not exist. */
export function isNotFound(error: unknown): boolean {
  const failure = asFailure(error);
  return failure.code === "not_found" || failure.status === 404;
}

export function notFoundMessage(linkId: number): Message {
  return {
    title: "Link not found",
    body: `There is no link with id ${linkId}. It may have been deleted.`,
    retry: false,
  };
}

/** A clear message for a failed load of `what` ("this link", "the stats"). */
export function errorMessage(error: unknown, what: string): Message {
  const failure = asFailure(error);
  const title = `Could not load ${what}`;
  if (failure.status === 401 || failure.status === 403) {
    return {
      title,
      body: "Your sign-in has expired or this account is not allowed. Reload the page to sign in again.",
      retry: true,
    };
  }
  if (failure.code === "not_implemented") {
    return { title, body: "The server does not provide this yet.", retry: true };
  }
  if (failure.status === undefined) {
    // fetch itself failed: offline, DNS, or the request was blocked.
    return {
      title,
      body: "The server could not be reached. Check your connection and try again.",
      retry: true,
    };
  }
  return {
    title,
    body: failure.message ? failure.message : `The request failed (${failure.status}).`,
    retry: true,
  };
}
