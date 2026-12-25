/**
 * The contract between the Worker and the admin UI: routes, request and
 * response shapes, and the constants both sides validate against.
 *
 * This module is imported by Worker code and by browser code, so it must stay
 * free of runtime-specific APIs (no DOM, no Workers bindings, no Node).
 *
 * Conventions:
 * - Every timestamp is Unix epoch milliseconds (UTC), in the API and in D1.
 * - Every API response body is JSON. Failures use {@link ApiErrorBody}.
 * - Link ids are the integer primary key; slugs are the public path segment.
 */

// ---------------------------------------------------------------------------
// Platform limits (Cloudflare docs, checked 2026-12-05)
// ---------------------------------------------------------------------------

/** Cloudflare limits that shape the schema and the queries. */
export const PLATFORM_LIMITS = {
  /** Largest row, string or BLOB D1 will store. */
  d1MaxRowBytes: 2_000_000,
  /** Longest SQL statement D1 accepts. Blobs must be bound, never inlined. */
  d1MaxSqlStatementBytes: 100_000,
  /** Most bound parameters in one D1 query. */
  d1MaxBoundParameters: 100,
  /** D1 free tier, per day. */
  d1FreeRowsWrittenPerDay: 100_000,
  d1FreeRowsReadPerDay: 5_000_000,
  /** D1 free tier, per database. */
  d1FreeDatabaseBytes: 500_000_000,
  /** Workers free tier. */
  workersFreeRequestsPerDay: 100_000,
  workersFreeCpuMsPerRequest: 10,
} as const;

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

/**
 * Alphabet for random slugs: lower-case letters and digits without the
 * look-alikes 0/o, 1/l/i. 31 symbols, so 5 characters give about 28.6 million
 * slugs.
 */
export const SLUG_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

/** Length of a randomly generated slug. */
export const RANDOM_SLUG_LENGTH = 5;

/** Longest custom slug accepted. */
export const SLUG_MAX_LENGTH = 32;

/**
 * A valid slug: lower-case letters, digits and inner hyphens. Random slugs
 * satisfy it too. Slugs are stored lower-case; incoming paths are normalised
 * with {@link normalizeSlug} before lookup.
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

/**
 * First path segments that can never be a slug, compared after
 * {@link normalizeSlug}. They are paths the Worker, the assets or the platform
 * own, or that crawlers and browsers request on every host.
 */
export const RESERVED_SLUGS: readonly string[] = [
  "admin",
  "api",
  "assets",
  "static",
  "cdn-cgi",
  ".well-known",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "index.html",
  "apple-touch-icon.png",
  "apple-touch-icon-precomposed.png",
  "health",
  "login",
  "logout",
];

/** Canonical form of a slug taken from a URL path or a form field. */
export function normalizeSlug(input: string): string {
  return input.trim().toLowerCase();
}

/** Whether a normalised slug is on the reserved list. */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.includes(slug);
}

export type SlugProblem = "invalid_slug" | "reserved_slug";

/**
 * Checks a normalised slug against the pattern and the reserved list. Returns
 * null when the slug is acceptable. Uniqueness is the database's job.
 */
export function checkSlug(slug: string): SlugProblem | null {
  if (isReservedSlug(slug)) return "reserved_slug";
  if (!SLUG_PATTERN.test(slug)) return "invalid_slug";
  return null;
}

// ---------------------------------------------------------------------------
// Destinations
// ---------------------------------------------------------------------------

export const DESTINATION_PROTOCOLS: readonly string[] = ["http:", "https:"];

/** Longest destination URL accepted. */
export const DESTINATION_MAX_LENGTH = 2048;

/** Whether a destination is an absolute http(s) URL within the length cap. */
export function isValidDestination(destination: string): boolean {
  if (destination.length === 0 || destination.length > DESTINATION_MAX_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(destination);
  } catch {
    return false;
  }
  return DESTINATION_PROTOCOLS.includes(url.protocol);
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export interface Link {
  id: number;
  slug: string;
  destination: string;
  createdAt: number;
  updatedAt: number;
}

/** A link as shown in the list, with headline scan numbers (bots excluded). */
export interface LinkSummary extends Link {
  scanCount: number;
  lastScanAt: number | null;
}

export interface ListLinksResponse {
  links: LinkSummary[];
}

export interface CreateLinkRequest {
  destination: string;
  /** Custom slug. Omitted or empty: the server generates a random one. */
  slug?: string;
}

/** Only the destination can change; the slug is printed into the code. */
export interface UpdateLinkRequest {
  destination: string;
}

export interface LinkResponse {
  link: Link;
}

// ---------------------------------------------------------------------------
// Designs
// ---------------------------------------------------------------------------

/**
 * Cap on the decoded logo, in bytes. A design row (options JSON plus logo
 * BLOB) then stays an order of magnitude under the 2 MB D1 row limit. The
 * schema enforces the same number with a CHECK constraint.
 */
export const LOGO_MAX_BYTES = 200 * 1024;

export const LOGO_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;
export type LogoMimeType = (typeof LOGO_MIME_TYPES)[number];

/** Longest frame caption accepted. */
export const CAPTION_MAX_LENGTH = 80;

/** Largest serialised DesignOptions accepted, in bytes. */
export const DESIGN_OPTIONS_MAX_BYTES = 16 * 1024;

export const DOT_TYPES = [
  "square",
  "dots",
  "rounded",
  "extra-rounded",
  "classy",
  "classy-rounded",
] as const;
export type DotType = (typeof DOT_TYPES)[number];

export const CORNER_SQUARE_TYPES = ["square", "dot", "extra-rounded"] as const;
export type CornerSquareType = (typeof CORNER_SQUARE_TYPES)[number];

export const CORNER_DOT_TYPES = ["square", "dot", "rounded"] as const;
export type CornerDotType = (typeof CORNER_DOT_TYPES)[number];

export const ERROR_CORRECTION_LEVELS = ["L", "M", "Q", "H"] as const;
export type ErrorCorrectionLevel = (typeof ERROR_CORRECTION_LEVELS)[number];

/** Level forced whenever a design has a logo, since the logo hides modules. */
export const LOGO_ERROR_CORRECTION_LEVEL: ErrorCorrectionLevel = "H";

export const FRAME_STYLES = ["none", "border", "caption-below", "caption-above"] as const;
export type FrameStyle = (typeof FRAME_STYLES)[number];

/** A CSS hex colour: #rgb, #rrggbb or #rrggbbaa. */
export type HexColor = string;
export const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export interface SolidFill {
  kind: "solid";
  color: HexColor;
}

export interface GradientStop {
  /** Position along the gradient, 0 to 1. */
  offset: number;
  color: HexColor;
}

export interface GradientFill {
  kind: "gradient";
  type: "linear" | "radial";
  /** Radians. Ignored by radial gradients. */
  rotation: number;
  stops: GradientStop[];
}

export type Fill = SolidFill | GradientFill;

export interface FrameOptions {
  style: FrameStyle;
  caption: string;
  color: HexColor;
  textColor: HexColor;
}

export interface LogoPlacement {
  /** Logo width as a fraction of the code's width, 0.1 to 0.5. */
  scale: number;
  /** Clear space around the logo, in pixels of the rendered code. */
  margin: number;
  /** Remove the dots underneath the logo. */
  hideBackgroundDots: boolean;
}

/**
 * Everything about a design except the logo bytes. Stored as JSON in
 * `designs.options`. Bump {@link DESIGN_OPTIONS_VERSION} on a breaking change.
 */
export interface DesignOptions {
  version: typeof DESIGN_OPTIONS_VERSION;
  dots: { type: DotType; fill: Fill };
  /** A null fill inherits the dots' fill. */
  cornerSquares: { type: CornerSquareType; fill: Fill | null };
  cornerDots: { type: CornerDotType; fill: Fill | null };
  background: Fill;
  errorCorrection: ErrorCorrectionLevel;
  /** Quiet zone around the code, in pixels of the rendered code. */
  margin: number;
  logo: LogoPlacement;
  frame: FrameOptions;
}

export const DESIGN_OPTIONS_VERSION = 1;

export const DEFAULT_DESIGN_OPTIONS: DesignOptions = {
  version: DESIGN_OPTIONS_VERSION,
  dots: { type: "square", fill: { kind: "solid", color: "#000000" } },
  cornerSquares: { type: "square", fill: null },
  cornerDots: { type: "square", fill: null },
  background: { kind: "solid", color: "#ffffff" },
  errorCorrection: "M",
  margin: 16,
  logo: { scale: 0.3, margin: 4, hideBackgroundDots: true },
  // The caption is Irish for "follow the path".
  frame: { style: "none", caption: "Lean an cosán", color: "#000000", textColor: "#ffffff" },
};

/** A logo in transit: JSON cannot carry bytes, so they travel as base64. */
export interface LogoPayload {
  mimeType: LogoMimeType;
  /** Standard base64 (not a data URL). Decoded size is capped at LOGO_MAX_BYTES. */
  data: string;
}

export interface Design {
  linkId: number;
  options: DesignOptions;
  logo: LogoPayload | null;
  updatedAt: number;
}

/** Replaces the whole design, logo included. A null logo removes it. */
export interface SaveDesignRequest {
  options: DesignOptions;
  logo: LogoPayload | null;
}

/** `design` is null for a link that has never been styled. */
export interface DesignResponse {
  design: Design | null;
}

// ---------------------------------------------------------------------------
// Scans
// ---------------------------------------------------------------------------

export const DEVICE_TYPES = ["mobile", "tablet", "desktop", "other"] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

export const OS_NAMES = [
  "ios",
  "android",
  "windows",
  "macos",
  "linux",
  "chromeos",
  "other",
] as const;
export type OsName = (typeof OS_NAMES)[number];

/** One recorded scan. No IP address is kept. */
export interface Scan {
  id: number;
  linkId: number;
  scannedAt: number;
  /** ISO 3166-1 alpha-2 from `request.cf.country`, or null when unknown. */
  country: string | null;
  deviceType: DeviceType;
  os: OsName;
  /** Hostname of the Referer header, or null when absent or unparseable. */
  referrer: string | null;
  /** Crawlers and link-preview fetchers. */
  isBot: boolean;
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export const STATS_DEFAULT_DAYS = 30;
export const STATS_MAX_DAYS = 365;

/** Bucket key used in breakdowns for a null country or referrer. */
export const STATS_UNKNOWN_KEY = "unknown";

/** Query string of the stats route. */
export interface StatsQuery {
  /** Length of the window ending now, 1 to STATS_MAX_DAYS. Default 30. */
  days?: number;
  /** Leave out scans flagged as bots. Default true. */
  excludeBots?: boolean;
}

/** Query parameter names of the stats route; booleans travel as "true"/"false". */
export const STATS_QUERY_PARAMS = { days: "days", excludeBots: "excludeBots" } as const;

export interface TimelinePoint {
  /** UTC calendar day, YYYY-MM-DD. */
  day: string;
  scans: number;
}

export interface BreakdownRow {
  key: string;
  scans: number;
}

/**
 * Scan numbers for a window, over one link or over all of them. `timeline` and
 * the breakdowns cover the window and honour `excludeBots`; the timeline has
 * one point per day in the window, zero-filled, oldest first. Breakdowns are
 * sorted by scans, descending.
 */
export interface ScanStats {
  /** The window: from (inclusive) to (exclusive). */
  from: number;
  to: number;
  days: number;
  excludeBots: boolean;
  /** Scans in the window, after the bot filter. */
  totalScans: number;
  /** Scans in the window flagged as bots, whether or not they were excluded. */
  botScans: number;
  /** Scans over the whole history, after the bot filter. */
  allTimeScans: number;
  /** Most recent scan over the whole history, after the bot filter. */
  lastScanAt: number | null;
  timeline: TimelinePoint[];
  countries: BreakdownRow[];
  devices: BreakdownRow[];
  os: BreakdownRow[];
  referrers: BreakdownRow[];
}

/** Stats for one link. */
export interface LinkStats extends ScanStats {
  linkId: number;
}

/** One link's scans in the window, after the bot filter. */
export interface TopLinkRow {
  linkId: number;
  slug: string;
  scans: number;
}

/** Most links listed in {@link OverviewStats.topLinks}. */
export const TOP_LINKS_LIMIT = 10;

/** Stats over every link at once. */
export interface OverviewStats extends ScanStats {
  /** Links that exist, scanned or not. */
  linkCount: number;
  /** Links with at least one scan in the window, after the bot filter. */
  scannedLinks: number;
  /** The most scanned links in the window, descending, at most TOP_LINKS_LIMIT. */
  topLinks: TopLinkRow[];
}

export interface StatsResponse {
  stats: LinkStats;
}

export interface OverviewResponse {
  stats: OverviewStats;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const API_ERROR_STATUS = {
  bad_request: 400,
  invalid_destination: 400,
  invalid_slug: 400,
  reserved_slug: 400,
  invalid_design: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  slug_taken: 409,
  logo_too_large: 413,
  unsupported_logo_type: 415,
  internal_error: 500,
  not_implemented: 501,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

/** The body of every non-2xx API response. */
export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    /** Human-readable, safe to show in the UI. */
    message: string;
    /** The request field at fault, when there is one. */
    field?: string;
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const API_PREFIX = "/api";
export const ADMIN_PREFIX = "/admin";

/**
 * API routes. Success statuses: 200 with the listed body, except create (201)
 * and delete (204, no body).
 *
 * | Method | Path                    | Request           | Response          |
 * |--------|-------------------------|-------------------|-------------------|
 * | GET    | /api/links              |                   | ListLinksResponse |
 * | POST   | /api/links              | CreateLinkRequest | LinkResponse      |
 * | GET    | /api/links/:id          |                   | LinkResponse      |
 * | PATCH  | /api/links/:id          | UpdateLinkRequest | LinkResponse      |
 * | DELETE | /api/links/:id          |                   | (none)            |
 * | GET    | /api/links/:id/design   |                   | DesignResponse    |
 * | PUT    | /api/links/:id/design   | SaveDesignRequest | DesignResponse    |
 * | GET    | /api/links/:id/stats    | StatsQuery        | StatsResponse     |
 * | GET    | /api/stats              | StatsQuery        | OverviewResponse  |
 */
function statsQueryString(query: StatsQuery): string {
  const params = new URLSearchParams();
  if (query.days !== undefined) params.set(STATS_QUERY_PARAMS.days, String(query.days));
  if (query.excludeBots !== undefined) {
    params.set(STATS_QUERY_PARAMS.excludeBots, String(query.excludeBots));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const apiPaths = {
  links: () => `${API_PREFIX}/links`,
  link: (id: number) => `${API_PREFIX}/links/${id}`,
  design: (id: number) => `${API_PREFIX}/links/${id}/design`,
  stats: (id: number, query: StatsQuery = {}) =>
    `${API_PREFIX}/links/${id}/stats${statsQueryString(query)}`,
  overview: (query: StatsQuery = {}) => `${API_PREFIX}/stats${statsQueryString(query)}`,
};

/** Query parameter naming the link the admin has selected. */
export const ADMIN_LINK_PARAM = "link";

/** Fragments that open the admin's side panel. */
export const ADMIN_PANEL_HASH = { new: "#new", edit: "#edit" } as const;

/**
 * The admin is one page. The selected link, the stats window and the open
 * panel all live in its URL, so any view can be bookmarked.
 */
export const adminPaths = {
  home: () => `${ADMIN_PREFIX}/`,
  /** An alias of the home page that keeps its query string, for saved stats links. */
  statsAlias: () => `${ADMIN_PREFIX}/stats/`,
};
