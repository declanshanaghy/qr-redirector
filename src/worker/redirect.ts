import {
  ADMIN_PREFIX,
  checkSlug,
  type DeviceType,
  isValidDestination,
  normalizeSlug,
  type OsName,
} from "../shared/contract";
import { parseUserAgent } from "./user-agent";

/**
 * Public paths: the root, `/:slug` redirects with scan logging, and the 404
 * page. Receives every request that is not under /admin or /api.
 */

/** The scan columns derived from a request. No IP address is among them. */
export interface ScanFields {
  scannedAt: number;
  country: string | null;
  deviceType: DeviceType;
  os: OsName;
  referrer: string | null;
  isBot: boolean;
}

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  // A slug created a moment later must resolve at once, and an outage must not
  // stick in a cache.
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

function page(status: number, title: string, message: string): Response {
  const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;text-align:center;color:#222;background:#fff}
h1{font-size:1.5rem;margin:0 0 .5rem}
p{margin:0;color:#666}
@media (prefers-color-scheme:dark){body{color:#eee;background:#111}p{color:#aaa}}
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>${message}</p>
</main>
</body>
</html>
`;
  return new Response(body, { status, headers: HTML_HEADERS });
}

function notFound(): Response {
  return page(404, "Not found", "This code does not lead anywhere.");
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    // no-store: destination edits apply immediately and every scan reaches
    // the Worker to be counted.
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

/**
 * The slug a path asks for, or null when the path cannot be one: more than
 * one segment, undecodable, malformed or reserved. A null never reaches D1.
 */
export function slugFromPath(pathname: string): string | null {
  let segment = pathname.slice(1);
  if (segment.endsWith("/")) segment = segment.slice(0, -1);
  if (segment === "" || segment.includes("/")) return null;
  try {
    segment = decodeURIComponent(segment);
  } catch {
    return null;
  }
  const slug = normalizeSlug(segment);
  return checkSlug(slug) === null ? slug : null;
}

/** Hostname of the Referer header, or null when absent or unparseable. */
function referrerHost(header: string | null): string | null {
  if (!header) return null;
  try {
    return new URL(header).hostname || null;
  } catch {
    return null;
  }
}

/** Browsers mark speculative loads; nobody has looked at the page yet. */
function isSpeculative(headers: Headers): boolean {
  const purpose = `${headers.get("Sec-Purpose") ?? ""} ${headers.get("Purpose") ?? ""} ${
    headers.get("X-Purpose") ?? ""
  }`;
  return /prefetch|prerender|preview/i.test(purpose);
}

/** Derives the scan columns from a request. */
export function scanFieldsFrom(request: Request, now = Date.now()): ScanFields {
  const { deviceType, os, isBot } = parseUserAgent(request.headers.get("User-Agent"));
  // Cloudflare reports "XX" for an unknown country and "T1" for Tor; only a
  // real two-letter code is kept.
  const country = request.cf?.country;
  return {
    scannedAt: now,
    country:
      typeof country === "string" && /^[A-Z]{2}$/.test(country) && country !== "XX"
        ? country
        : null,
    deviceType,
    os,
    referrer: referrerHost(request.headers.get("Referer")),
    isBot: isBot || isSpeculative(request.headers),
  };
}

/**
 * Writes one scan row. Never rejects: it runs after the redirect has been
 * sent, so a D1 failure is logged and dropped.
 */
export async function logScan(db: D1Database, linkId: number, scan: ScanFields): Promise<void> {
  try {
    await db
      .prepare(
        "INSERT INTO scans (link_id, scanned_at, country, device_type, os, referrer, is_bot) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        linkId,
        scan.scannedAt,
        scan.country,
        scan.deviceType,
        scan.os,
        scan.referrer,
        scan.isBot ? 1 : 0,
      )
      .run();
  } catch (error) {
    console.error("Scan logging failed", { linkId, error });
  }
}

export async function handlePublic(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.\n", {
      status: 405,
      headers: {
        Allow: "GET, HEAD",
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const { pathname } = new URL(request.url);
  if (pathname === "/") return redirect(ADMIN_PREFIX);

  const slug = slugFromPath(pathname);
  if (slug === null) return notFound();

  let link: { id: number; destination: string } | null;
  try {
    link = await env.DB.prepare("SELECT id, destination FROM links WHERE slug = ?")
      .bind(slug)
      .first<{ id: number; destination: string }>();
  } catch (error) {
    console.error("Slug lookup failed", { slug, error });
    return page(503, "Temporarily unavailable", "Please try scanning again in a moment.");
  }
  if (!link) return notFound();

  if (!isValidDestination(link.destination)) {
    console.error("Refusing to redirect to a non-http(s) destination", { linkId: link.id });
    return notFound();
  }

  // A HEAD request is a probe, not a visit, so only GET counts as a scan.
  if (request.method === "GET") {
    try {
      ctx.waitUntil(logScan(env.DB, link.id, scanFieldsFrom(request)));
    } catch (error) {
      console.error("Scan logging could not be scheduled", { linkId: link.id, error });
    }
  }

  return redirect(link.destination);
}
