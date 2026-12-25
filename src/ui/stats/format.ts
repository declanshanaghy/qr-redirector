import { type DeviceType, type OsName, STATS_UNKNOWN_KEY } from "../../shared/contract";

/**
 * Formatting helpers for the stats views. Pure: no DOM, no clock, no ambient
 * time zone, so they behave the same in the browser and under test.
 */

const LOCALE = "en-GB";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes text for use in HTML content or a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

const integer = new Intl.NumberFormat(LOCALE);
const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });

export function formatCount(value: number): string {
  return integer.format(value);
}

const average = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });

/** A mean count: one decimal place at most, so 0.4 a day does not read as 0. */
export function formatAverage(value: number): string {
  return average.format(Number.isFinite(value) ? value : 0);
}

export function formatCompact(value: number): string {
  return compact.format(value);
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${formatCount(count)} ${count === 1 ? singular : plural}`;
}

/** A share of a total as a whole percentage, with "<1%" for a non-zero sliver. */
export function formatShare(part: number, total: number): string {
  if (total <= 0 || part <= 0) return "0%";
  const percent = (part / total) * 100;
  if (percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

const dayShort = new Intl.DateTimeFormat(LOCALE, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayLong = new Intl.DateTimeFormat(LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function parseDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A contract day (`YYYY-MM-DD`, UTC) as "5 Nov". Unparseable input is returned as is. */
export function formatDayShort(day: string): string {
  const date = parseDay(day);
  return date ? dayShort.format(date) : day;
}

/** A contract day (`YYYY-MM-DD`, UTC) as "5 Nov 2026". */
export function formatDayLong(day: string): string {
  const date = parseDay(day);
  return date ? dayLong.format(date) : day;
}

/** An epoch-ms timestamp as "5 Dec 2026, 14:32 GMT" in the given time zone. */
export function formatTimestamp(epochMs: number, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  };
  if (timeZone !== undefined) options.timeZone = timeZone;
  return new Intl.DateTimeFormat(LOCALE, options).format(new Date(epochMs));
}

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });

const RELATIVE_STEPS: readonly [
  limitMs: number,
  unitMs: number,
  unit: Intl.RelativeTimeFormatUnit,
][] = [
  [3_600_000, 60_000, "minute"],
  [86_400_000, 3_600_000, "hour"],
  [30 * 86_400_000, 86_400_000, "day"],
  [365 * 86_400_000, 30 * 86_400_000, "month"],
  [Number.POSITIVE_INFINITY, 365 * 86_400_000, "year"],
];

/** How long ago `then` was, seen from `now`: "3 hours ago", "yesterday". */
export function formatRelative(then: number, now: number): string {
  const elapsed = Math.max(0, now - then);
  if (elapsed < 60_000) return "just now";
  for (const [limit, unitMs, unit] of RELATIVE_STEPS) {
    if (elapsed < limit) return relative.format(-Math.floor(elapsed / unitMs), unit);
  }
  return "";
}

let regionNames: Intl.DisplayNames | null | undefined;

/** "Ireland (IE)" for a country code; the bare code when the runtime has no name for it. */
export function countryLabel(key: string): string {
  if (key === STATS_UNKNOWN_KEY) return "Unknown";
  const code = key.toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return key;
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames([LOCALE], { type: "region", fallback: "none" });
    } catch {
      regionNames = null;
    }
  }
  let name: string | undefined;
  try {
    name = regionNames?.of(code);
  } catch {
    name = undefined;
  }
  return name ? `${name} (${code})` : code;
}

const DEVICE_LABELS: Record<DeviceType, string> = {
  mobile: "Mobile",
  tablet: "Tablet",
  desktop: "Desktop",
  other: "Other",
};

const OS_LABELS: Record<OsName, string> = {
  ios: "iOS",
  android: "Android",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  chromeos: "ChromeOS",
  other: "Other",
};

function labelFrom(labels: Record<string, string>, key: string): string {
  if (key === STATS_UNKNOWN_KEY) return "Unknown";
  return Object.hasOwn(labels, key) ? (labels[key] ?? key) : key;
}

export function deviceLabel(key: string): string {
  return labelFrom(DEVICE_LABELS, key);
}

export function osLabel(key: string): string {
  return labelFrom(OS_LABELS, key);
}

/** A referrer hostname; the null bucket is a scan that arrived with no referrer. */
export function referrerLabel(key: string): string {
  return key === STATS_UNKNOWN_KEY ? "None (direct scan)" : key;
}
