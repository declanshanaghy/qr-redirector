import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  type LinkStats,
  STATS_DEFAULT_DAYS,
  STATS_MAX_DAYS,
  type StatsResponse,
} from "../src/shared/contract";
import { computeStats } from "../src/worker/api/stats";
import { api, createLink, expectError, seedScans } from "./api-helpers";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** A fixed "now" for the aggregation tests: 2026-03-10 15:30 UTC. */
const NOW = Date.UTC(2026, 2, 10, 15, 30);
const TODAY = Date.UTC(2026, 2, 10);

async function getStats(linkId: number, query = ""): Promise<LinkStats> {
  const response = await api("GET", `/api/links/${linkId}/stats${query}`);
  if (response.status !== 200) throw new Error(`stats failed: ${await response.text()}`);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return (await response.json<StatsResponse>()).stats;
}

describe("stats for a link without scans", () => {
  it("returns zeroes, a zero-filled timeline and empty breakdowns", async () => {
    const link = await createLink();
    const before = Date.now();
    const stats = await getStats(link.id);

    expect(stats).toMatchObject({
      linkId: link.id,
      days: STATS_DEFAULT_DAYS,
      excludeBots: true,
      totalScans: 0,
      botScans: 0,
      allTimeScans: 0,
      lastScanAt: null,
      countries: [],
      devices: [],
      os: [],
      referrers: [],
    });
    expect(stats.to - stats.from).toBe(STATS_DEFAULT_DAYS * DAY);
    expect(stats.to % DAY).toBe(0);
    expect(stats.to).toBeGreaterThan(before);
    expect(stats.to - before).toBeLessThanOrEqual(DAY);
    expect(stats.timeline).toHaveLength(STATS_DEFAULT_DAYS);
    expect(stats.timeline.every((point) => point.scans === 0)).toBe(true);
    expect(stats.timeline.at(-1)?.day).toBe(new Date(before).toISOString().slice(0, 10));
  });
});

describe("aggregation over seeded scans", () => {
  it("computes totals, timeline and breakdowns for a fixed window", async () => {
    const link = await createLink("https://example.com/", "seeded");
    const other = await createLink("https://example.com/", "other-link");

    await seedScans(link, [
      // Today (2026-03-10): three people, one bot.
      { at: TODAY + 1 * HOUR, country: "IE", device: "mobile", os: "ios", referrer: null },
      { at: TODAY + 9 * HOUR, country: "IE", device: "mobile", os: "android", referrer: "t.co" },
      { at: NOW, country: "US", device: "desktop", os: "macos", referrer: "t.co" },
      { at: TODAY + 2 * HOUR, country: "US", device: "other", os: "other", bot: true },
      // Yesterday: the last millisecond of the day and the first.
      { at: TODAY - 1, country: "IE", device: "tablet", os: "ios", referrer: "example.org" },
      { at: TODAY - DAY, country: null, device: "mobile", os: "ios", referrer: "" },
      // Six days back: the first day of a 7-day window. One person, two bots.
      { at: TODAY - 6 * DAY, country: "DE", device: "desktop", os: "windows", referrer: null },
      { at: TODAY - 6 * DAY + HOUR, country: "DE", device: "other", os: "linux", bot: true },
      { at: TODAY - 6 * DAY + HOUR, country: null, device: "other", os: "other", bot: true },
      // Just outside the 7-day window, and long ago.
      { at: TODAY - 6 * DAY - 1, country: "FR", device: "mobile", os: "android" },
      { at: TODAY - 200 * DAY, country: "FR", device: "mobile", os: "android" },
      { at: TODAY - 300 * DAY, country: "JP", device: "other", os: "other", bot: true },
    ]);
    // Another link's scans must never leak in.
    await seedScans(other, [
      { at: NOW, country: "BR" },
      { at: NOW + HOUR, country: "BR" },
    ]);

    const stats = await computeStats(env, link.id, 7, true, NOW);
    expect(stats).toEqual({
      linkId: link.id,
      from: TODAY - 6 * DAY,
      to: TODAY + DAY,
      days: 7,
      excludeBots: true,
      totalScans: 6,
      botScans: 3,
      allTimeScans: 8,
      lastScanAt: NOW,
      timeline: [
        { day: "2026-03-04", scans: 1 },
        { day: "2026-03-05", scans: 0 },
        { day: "2026-03-06", scans: 0 },
        { day: "2026-03-07", scans: 0 },
        { day: "2026-03-08", scans: 0 },
        { day: "2026-03-09", scans: 2 },
        { day: "2026-03-10", scans: 3 },
      ],
      countries: [
        { key: "IE", scans: 3 },
        { key: "DE", scans: 1 },
        { key: "US", scans: 1 },
        { key: "unknown", scans: 1 },
      ],
      devices: [
        { key: "mobile", scans: 3 },
        { key: "desktop", scans: 2 },
        { key: "tablet", scans: 1 },
      ],
      os: [
        { key: "ios", scans: 3 },
        { key: "android", scans: 1 },
        { key: "macos", scans: 1 },
        { key: "windows", scans: 1 },
      ],
      referrers: [
        { key: "unknown", scans: 3 },
        { key: "t.co", scans: 2 },
        { key: "example.org", scans: 1 },
      ],
    } satisfies LinkStats);
  });

  it("counts flagged bots when asked to include them", async () => {
    const link = await createLink("https://example.com/", "with-bots");
    await seedScans(link, [
      { at: NOW - HOUR, country: "IE", device: "mobile", os: "ios" },
      { at: NOW, country: "US", device: "other", os: "other", referrer: "bot.example", bot: true },
      { at: TODAY - 3 * DAY, country: null, device: "other", os: "linux", bot: true },
      { at: TODAY - 50 * DAY, country: "US", device: "other", os: "other", bot: true },
    ]);

    const withBots = await computeStats(env, link.id, 7, false, NOW - HOUR);
    expect(withBots).toMatchObject({
      excludeBots: false,
      totalScans: 3,
      botScans: 2,
      allTimeScans: 4,
      lastScanAt: NOW,
      countries: [
        { key: "IE", scans: 1 },
        { key: "US", scans: 1 },
        { key: "unknown", scans: 1 },
      ],
      devices: [
        { key: "other", scans: 2 },
        { key: "mobile", scans: 1 },
      ],
      referrers: [
        { key: "unknown", scans: 2 },
        { key: "bot.example", scans: 1 },
      ],
    });
    expect(withBots?.timeline.filter((point) => point.scans > 0)).toEqual([
      { day: "2026-03-07", scans: 1 },
      { day: "2026-03-10", scans: 2 },
    ]);

    const withoutBots = await computeStats(env, link.id, 7, true, NOW - HOUR);
    expect(withoutBots).toMatchObject({
      excludeBots: true,
      totalScans: 1,
      botScans: 2,
      allTimeScans: 1,
      lastScanAt: NOW - HOUR,
      countries: [{ key: "IE", scans: 1 }],
      devices: [{ key: "mobile", scans: 1 }],
      os: [{ key: "ios", scans: 1 }],
      referrers: [{ key: "unknown", scans: 1 }],
    });
  });

  it("covers the longest window with one point per day", async () => {
    const link = await createLink("https://example.com/", "long-window");
    await seedScans(link, [
      { at: TODAY - (STATS_MAX_DAYS - 1) * DAY },
      { at: TODAY - STATS_MAX_DAYS * DAY },
    ]);
    const stats = await computeStats(env, link.id, STATS_MAX_DAYS, true, NOW);
    expect(stats?.timeline).toHaveLength(STATS_MAX_DAYS);
    expect(stats?.timeline[0]).toEqual({ day: "2025-03-11", scans: 1 });
    expect(stats?.timeline.at(-1)?.day).toBe("2026-03-10");
    expect(new Set(stats?.timeline.map((point) => point.day)).size).toBe(STATS_MAX_DAYS);
    expect(stats?.totalScans).toBe(1);
    expect(stats?.allTimeScans).toBe(2);
  });
});

describe("the stats route", () => {
  it("reads days and excludeBots from the query string", async () => {
    const link = await createLink("https://example.com/", "route-stats");
    const now = Date.now();
    await seedScans(link, [
      { at: now, country: "IE" },
      { at: now - 1000, country: "IE", bot: true },
      { at: now - 20 * DAY, country: "US" },
    ]);

    const narrow = await getStats(link.id, "?days=1");
    expect(narrow).toMatchObject({ days: 1, excludeBots: true, totalScans: 1, allTimeScans: 2 });
    expect(narrow.timeline).toEqual([{ day: new Date(now).toISOString().slice(0, 10), scans: 1 }]);
    expect(narrow.lastScanAt).toBe(now);

    const all = await getStats(link.id, "?days=30&excludeBots=false");
    expect(all).toMatchObject({ days: 30, excludeBots: false, totalScans: 3, botScans: 1 });
    expect(all.timeline).toHaveLength(30);
    expect(all.countries).toEqual([
      { key: "IE", scans: 2 },
      { key: "US", scans: 1 },
    ]);

    const explicit = await getStats(link.id, "?excludeBots=true");
    expect(explicit).toMatchObject({ days: STATS_DEFAULT_DAYS, totalScans: 2, botScans: 1 });
  });

  it("rejects out-of-range and malformed query values", async () => {
    const link = await createLink();
    for (const days of ["0", "-1", String(STATS_MAX_DAYS + 1), "1.5", "week", "", "1e2"]) {
      const response = await api("GET", `/api/links/${link.id}/stats?days=${days}`);
      await expectError(response, "bad_request", "days");
    }
    for (const excludeBots of ["yes", "1", "", "TRUE"]) {
      const response = await api("GET", `/api/links/${link.id}/stats?excludeBots=${excludeBots}`);
      await expectError(response, "bad_request", "excludeBots");
    }
    expect((await getStats(link.id, `?days=${STATS_MAX_DAYS}`)).timeline).toHaveLength(
      STATS_MAX_DAYS,
    );
  });

  it("answers 404 for a link that does not exist", async () => {
    await expectError(await api("GET", "/api/links/999999/stats"), "not_found");
  });
});
