import { describe, expect, it } from "vitest";
import {
  type Link,
  type LinkStats,
  STATS_MAX_DAYS,
  type TimelinePoint,
} from "../src/shared/contract";
import {
  axisScale,
  buildTimelineSeries,
  DAILY_BAR_LIMIT,
  renderTimelineChart,
  timelineSummary,
} from "../src/ui/stats/chart";
import {
  countryLabel,
  deviceLabel,
  escapeHtml,
  formatDayLong,
  formatRelative,
  formatShare,
  formatTimestamp,
  osLabel,
  referrerLabel,
} from "../src/ui/stats/format";
import {
  BREAKDOWN_ROW_LIMIT,
  DEFAULT_VIEW_STATE,
  errorMessage,
  isNotFound,
  MISSING_LINK_MESSAGE,
  notFoundMessage,
  parseViewState,
  renderBreakdown,
  renderControls,
  renderLinkHeader,
  renderMessage,
  renderShell,
  renderStats,
  toStatsQuery,
  viewSearch,
  withBotsIncluded,
  withDays,
} from "../src/ui/stats/view";

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const CONTEXT = { now: NOW, timeZone: "UTC" };

/** A zero-filled daily timeline ending on 2026-12-05, with scans on chosen days. */
function timeline(days: number, scans: Record<number, number> = {}): TimelinePoint[] {
  return Array.from({ length: days }, (_, index) => ({
    day: new Date(NOW - (days - 1 - index) * DAY_MS).toISOString().slice(0, 10),
    scans: scans[index] ?? 0,
  }));
}

function stats(overrides: Partial<LinkStats> = {}): LinkStats {
  return {
    linkId: 7,
    from: NOW - 30 * DAY_MS,
    to: NOW,
    days: 30,
    excludeBots: true,
    totalScans: 0,
    botScans: 0,
    allTimeScans: 0,
    lastScanAt: null,
    timeline: timeline(30),
    countries: [],
    devices: [],
    os: [],
    referrers: [],
    ...overrides,
  };
}

const SEEDED = stats({
  totalScans: 1234,
  botScans: 17,
  allTimeScans: 5678,
  lastScanAt: NOW - 3 * 3_600_000,
  timeline: timeline(30, { 0: 4, 12: 900, 29: 330 }),
  countries: [
    { key: "IE", scans: 1000 },
    { key: "US", scans: 200 },
    { key: "unknown", scans: 34 },
  ],
  devices: [
    { key: "mobile", scans: 1100 },
    { key: "desktop", scans: 134 },
  ],
  os: [
    { key: "ios", scans: 800 },
    { key: "android", scans: 300 },
    { key: "macos", scans: 134 },
  ],
  referrers: [
    { key: "unknown", scans: 1200 },
    { key: "t.co", scans: 34 },
  ],
});

const LINK: Link = {
  id: 7,
  slug: "menu",
  destination: "https://example.com/spring?a=1&b=2",
  createdAt: NOW,
  updatedAt: NOW,
};

describe("stats view state", () => {
  it("defaults to 30 days with bots excluded", () => {
    expect(parseViewState("?link=7")).toEqual({ days: 30, excludeBots: true });
    expect(parseViewState("")).toEqual(DEFAULT_VIEW_STATE);
  });

  it("reads days and the bot filter from the query string", () => {
    expect(parseViewState("?link=7&days=90&excludeBots=false")).toEqual({
      days: 90,
      excludeBots: false,
    });
    expect(parseViewState("?excludeBots=true").excludeBots).toBe(true);
  });

  it("keeps bots excluded and the window sane for junk input", () => {
    expect(parseViewState("?excludeBots=0").excludeBots).toBe(true);
    expect(parseViewState("?excludeBots=FALSE").excludeBots).toBe(true);
    expect(parseViewState("?days=abc").days).toBe(30);
    expect(parseViewState("?days=-5").days).toBe(30);
    expect(parseViewState("?days=0").days).toBe(1);
    expect(parseViewState("?days=99999").days).toBe(STATS_MAX_DAYS);
  });

  it("toggles the bot filter without touching the window", () => {
    const included = withBotsIncluded({ days: 90, excludeBots: true }, true);
    expect(included).toEqual({ days: 90, excludeBots: false });
    expect(withBotsIncluded(included, false)).toEqual({ days: 90, excludeBots: true });
  });

  it("changes the window without touching the bot filter, ignoring bad values", () => {
    const state = { days: 30, excludeBots: false };
    expect(withDays(state, 7)).toEqual({ days: 7, excludeBots: false });
    expect(withDays(state, 0)).toBe(state);
    expect(withDays(state, Number.NaN)).toBe(state);
    expect(withDays(state, STATS_MAX_DAYS + 1)).toBe(state);
  });

  it("round-trips through the page URL, leaving defaults out", () => {
    expect(viewSearch(7, DEFAULT_VIEW_STATE)).toBe("?link=7");
    const state = { days: 365, excludeBots: false };
    expect(viewSearch(7, state)).toBe("?link=7&days=365&excludeBots=false");
    expect(parseViewState(viewSearch(7, state))).toEqual(state);
  });

  it("always sends an explicit API query", () => {
    expect(toStatsQuery(DEFAULT_VIEW_STATE)).toEqual({ days: 30, excludeBots: true });
    expect(toStatsQuery({ days: 7, excludeBots: false })).toEqual({ days: 7, excludeBots: false });
  });

  it("renders the filters to match the state", () => {
    const excluded = renderControls({ days: 30, excludeBots: true });
    expect(excluded).toContain('data-days="30" aria-pressed="true"');
    expect(excluded).toContain('data-days="7" aria-pressed="false"');
    expect(excluded).toContain('<input type="checkbox" id="include-bots">');

    const included = renderControls({ days: 7, excludeBots: false });
    expect(included).toContain('data-days="7" aria-pressed="true"');
    expect(included).toContain('<input type="checkbox" id="include-bots" checked>');

    // A window that is not a preset still shows up as the pressed choice.
    expect(renderControls({ days: 14, excludeBots: true })).toContain(
      'data-days="14" aria-pressed="true"',
    );
  });
});

describe("stats formatting", () => {
  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&`)).toBe(
      "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;",
    );
  });

  it("formats shares, days and times", () => {
    expect(formatShare(1, 3)).toBe("33%");
    expect(formatShare(1, 1000)).toBe("<1%");
    expect(formatShare(0, 10)).toBe("0%");
    expect(formatShare(5, 0)).toBe("0%");
    expect(formatDayLong("2026-11-05")).toBe("5 Nov 2026");
    expect(formatDayLong("garbage")).toBe("garbage");
    expect(formatTimestamp(NOW, "UTC")).toContain("5 Dec 2026");
    expect(formatTimestamp(NOW, "UTC")).toContain("12:00");
  });

  it("describes how long ago a scan was", () => {
    expect(formatRelative(NOW - 5_000, NOW)).toBe("just now");
    expect(formatRelative(NOW - 5 * 60_000, NOW)).toBe("5 minutes ago");
    expect(formatRelative(NOW - 3 * 3_600_000, NOW)).toBe("3 hours ago");
    expect(formatRelative(NOW - 4 * DAY_MS, NOW)).toBe("4 days ago");
    expect(formatRelative(NOW + 60_000, NOW)).toBe("just now");
  });

  it("labels breakdown keys, with a readable null bucket", () => {
    expect(countryLabel("unknown")).toBe("Unknown");
    expect(countryLabel("IE")).toMatch(/^(Ireland \(IE\)|IE)$/);
    expect(countryLabel("not-a-code")).toBe("not-a-code");
    expect(deviceLabel("mobile")).toBe("Mobile");
    expect(deviceLabel("unknown")).toBe("Unknown");
    expect(osLabel("ios")).toBe("iOS");
    expect(osLabel("macos")).toBe("macOS");
    expect(osLabel("constructor")).toBe("constructor");
    expect(referrerLabel("unknown")).toBe("None (direct scan)");
    expect(referrerLabel("t.co")).toBe("t.co");
  });
});

describe("timeline chart", () => {
  it("picks a round axis", () => {
    expect(axisScale(0)).toEqual({ top: 1, ticks: [0, 1] });
    expect(axisScale(1)).toEqual({ top: 1, ticks: [0, 1] });
    expect(axisScale(3)).toEqual({ top: 3, ticks: [0, 1, 2, 3] });
    expect(axisScale(14)).toEqual({ top: 15, ticks: [0, 5, 10, 15] });
    expect(axisScale(900)).toEqual({ top: 1000, ticks: [0, 500, 1000] });
  });

  it("draws one bar slot per day and a path per day with scans", () => {
    const series = buildTimelineSeries(SEEDED.timeline);
    expect(series.unit).toBe("day");
    expect(series.buckets).toHaveLength(30);
    expect(series.total).toBe(1234);

    const svg = renderTimelineChart(series);
    expect(svg.match(/class="chart-slot"/g)).toHaveLength(30);
    expect(svg.match(/class="chart-bar"/g)).toHaveLength(3);
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
    // The busiest day is labelled on the chart itself and in the summary.
    expect(svg).toContain('text-anchor="middle">900</text>');
    expect(svg).toContain('role="img"');
    expect(svg).toContain("Busiest day: 18 Nov 2026 with 900 scans.");
    expect(svg).toContain('data-readout="5 Dec 2026: 330 scans"');
  });

  it("stays a valid, empty plot when every day is zero", () => {
    const series = buildTimelineSeries(timeline(30));
    const svg = renderTimelineChart(series);
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
    expect(svg).not.toContain('class="chart-bar"');
    expect(timelineSummary(series)).toBe("Scans per day, 6 Nov 2026 to 5 Dec 2026: no scans.");
    expect(renderTimelineChart(buildTimelineSeries([]))).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("groups long windows by week without losing scans", () => {
    const daily = timeline(DAILY_BAR_LIMIT, { 0: 1 });
    expect(buildTimelineSeries(daily).unit).toBe("day");

    const year = timeline(365, { 0: 2, 100: 5, 364: 3, 363: 4 });
    const series = buildTimelineSeries(year);
    expect(series.unit).toBe("week");
    expect(series.buckets).toHaveLength(Math.ceil(365 / 7));
    expect(series.buckets.reduce((sum, bucket) => sum + bucket.scans, 0)).toBe(14);
    // The newest bar is a full week ending on the last day.
    expect(series.buckets.at(-1)).toMatchObject({ label: "Week of 29 Nov 2026", scans: 7 });
    expect(series.buckets[0]?.scans).toBe(2);
    expect(timelineSummary(series)).toContain("Scans per week");
  });

  it("says 1 scan, not 1 scans", () => {
    const series = buildTimelineSeries(timeline(7, { 6: 1 }));
    expect(timelineSummary(series)).toContain("1 scan in total");
    expect(renderTimelineChart(series)).toContain('data-readout="5 Dec 2026: 1 scan"');
  });
});

describe("stats page", () => {
  it("renders empty states for a link with zero scans", () => {
    const html = renderStats(stats(), CONTEXT);
    expect(html).toContain("This link has not been scanned yet.");
    expect(html).toContain("Never");
    expect(html).toContain("nothing to chart");
    expect(html).not.toContain("<svg");
    expect(html.match(/No scans to break down\./g)).toHaveLength(4);
    expect(html).not.toContain("<table");
    expect(html).not.toMatch(/NaN|undefined/);
  });

  it("renders totals, timeline and every breakdown for seeded scans", () => {
    const html = renderStats(SEEDED, CONTEXT);
    expect(html).not.toContain('class="notice"');

    // Totals
    expect(html).toContain("Scans, last 30 days");
    expect(html).toContain('<div class="tile-value">1,234</div>');
    expect(html).toContain('<div class="tile-value">5,678</div>');
    expect(html).toContain('<div class="tile-value">17</div>');
    expect(html).toContain('<div class="tile-value">3 hours ago</div>');
    expect(html).toContain("5 Dec 2026, 09:00");

    // Timeline: chart plus its table alternative
    expect(html).toContain("Scans per day");
    expect(html).toContain("<svg");
    expect(html).toContain('<th scope="row">18 Nov 2026</th><td class="num">900</td>');

    // Breakdowns
    for (const title of ["Countries", "Devices", "Operating systems", "Referrers"]) {
      expect(html).toContain(`<h2>${title}</h2>`);
    }
    expect(html).toMatch(/<th scope="row">(Ireland \(IE\)|IE)<\/th><td class="num">1,000<\/td>/);
    expect(html).toContain('<th scope="row">Unknown</th><td class="num">34</td>');
    expect(html).toContain('<th scope="row">Mobile</th><td class="num">1,100</td>');
    expect(html).toContain('<th scope="row">iOS</th><td class="num">800</td>');
    expect(html).toContain('<th scope="row">None (direct scan)</th><td class="num">1,200</td>');
    expect(html).toContain('<span class="share-value">89%</span>');
    expect(html).not.toMatch(/NaN|undefined/);
  });

  it("says whether bots are in or out of the numbers", () => {
    const excluded = renderStats(SEEDED, CONTEXT);
    expect(excluded).toContain("Bots excluded");
    expect(excluded).toContain("Left out of the other numbers");

    const included = renderStats({ ...SEEDED, excludeBots: false, totalScans: 1251 }, CONTEXT);
    expect(included).toContain("Bots included");
    expect(included).toContain("Counted in the other numbers");
    expect(included).toContain('<div class="tile-value">1,251</div>');
  });

  it("points at the bot toggle when only bots scanned in the window", () => {
    const html = renderStats(stats({ botScans: 9 }), CONTEXT);
    expect(html).toContain("came from bots (9)");
    expect(html).toContain("Include bot scans");
  });

  it("suggests a longer window when older scans exist", () => {
    const html = renderStats(stats({ allTimeScans: 40, lastScanAt: NOW - 60 * DAY_MS }), CONTEXT);
    expect(html).toContain("No scans in the last 30 days. Try a longer window.");
    expect(html).toContain("2 months ago");
  });

  it("folds a long breakdown tail into one row and keeps shares honest", () => {
    const rows = Array.from({ length: BREAKDOWN_ROW_LIMIT + 3 }, (_, index) => ({
      key: `site${index}.example`,
      scans: 100 - index,
    }));
    const html = renderBreakdown(
      { title: "Referrers", column: "Referrer", label: referrerLabel },
      rows,
    );
    expect(html.match(/<tr><th scope="row">/g)).toHaveLength(BREAKDOWN_ROW_LIMIT + 1);
    expect(html).toContain('<th scope="row">3 others</th><td class="num">267</td>');
    expect(html).not.toContain("site10.example");
  });

  it("escapes API-supplied text", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    const html = renderStats(
      {
        ...SEEDED,
        referrers: [{ key: hostile, scans: 5 }],
        countries: [{ key: hostile, scans: 5 }],
      },
      CONTEXT,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("never shows an IP address field", () => {
    expect(renderStats(SEEDED, CONTEXT).toLowerCase()).not.toMatch(/\bip\b|ip address/);
  });
});

describe("stats page chrome and messages", () => {
  it("shows the slug, the destination and the way back", () => {
    const header = renderLinkHeader(LINK, "q.example.com");
    expect(header).toContain('<span class="host">q.example.com/</span>menu');
    expect(header).toContain(
      '<a href="https://example.com/spring?a=1&amp;b=2" rel="noopener noreferrer">',
    );
    expect(header).toContain('href="/admin/?link=7"');

    const shell = renderShell("q.example.com");
    expect(shell).toContain("QR Redirector");
    expect(shell).toContain('<a class="back" href="/admin/">Back to links</a>');
    expect(shell).toContain(">Links</a>");
    expect(shell).toContain(">New link</a>");
  });

  it("does not turn a non-http destination into a live link", () => {
    const header = renderLinkHeader(
      { ...LINK, destination: "javascript:alert(1)" },
      "q.example.com",
    );
    expect(header).not.toContain('href="javascript:');
    expect(header).toContain("javascript:alert(1)");
  });

  it("explains a missing link id", () => {
    const html = renderMessage(MISSING_LINK_MESSAGE);
    expect(html).toContain("No link selected");
    expect(html).toContain('href="/admin/"');
    expect(html).not.toContain('data-action="retry"');
  });

  it("explains an unknown link", () => {
    const error = { status: 404, code: "not_found", message: "No such link." };
    expect(isNotFound(error)).toBe(true);
    expect(isNotFound({ status: 500, code: "internal_error" })).toBe(false);
    expect(isNotFound(new TypeError("Failed to fetch"))).toBe(false);
    expect(renderMessage(notFoundMessage(42))).toContain("There is no link with id 42.");
  });

  it("explains API and network failures and offers a retry", () => {
    const server = errorMessage(
      { status: 500, code: "internal_error", message: "Database is unavailable." },
      "the stats",
    );
    expect(server).toEqual({
      title: "Could not load the stats",
      body: "Database is unavailable.",
      retry: true,
    });
    const html = renderMessage(server, "error");
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-action="retry"');

    expect(errorMessage(new TypeError("Failed to fetch"), "the stats").body).toContain(
      "could not be reached",
    );
    expect(errorMessage({ status: 401, code: "unauthorized" }, "this link").body).toContain(
      "sign in again",
    );
    expect(errorMessage({ status: 501, code: "not_implemented" }, "the stats").body).toBe(
      "The server does not provide this yet.",
    );
    expect(errorMessage({ status: 502 }, "the stats").body).toBe("The request failed (502).");
  });
});
