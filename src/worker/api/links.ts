import {
  checkSlug,
  DESTINATION_MAX_LENGTH,
  isValidDestination,
  type Link,
  type LinkResponse,
  type LinkSummary,
  type ListLinksResponse,
  normalizeSlug,
  RANDOM_SLUG_LENGTH,
  SLUG_ALPHABET,
  SLUG_MAX_LENGTH,
} from "../../shared/contract";
import { apiError, json } from "../http";

interface LinkRow {
  id: number;
  slug: string;
  destination: string;
  created_at: number;
  updated_at: number;
}

interface LinkSummaryRow extends LinkRow {
  scan_count: number;
  last_scan_at: number | null;
}

const LINK_COLUMNS = "id, slug, destination, created_at, updated_at";

/** Attempts at finding a free random slug before giving up. */
const RANDOM_SLUG_ATTEMPTS = 8;

function toLink(row: LinkRow): Link {
  return {
    id: row.id,
    slug: row.slug,
    destination: row.destination,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A 405 in the contract's envelope, naming the methods the route accepts. */
export function methodNotAllowed(allowed: string[]): Response {
  const response = apiError("method_not_allowed", `Use ${allowed.join(", ")} on this route.`);
  response.headers.set("Allow", allowed.join(", "));
  return response;
}

/** The request body as a JSON object, or the error response to send. */
export async function readJsonObject(
  request: Request,
  maxBytes = 64 * 1024,
  tooLarge = () => apiError("bad_request", "The request body is too large."),
): Promise<Record<string, unknown> | Response> {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > maxBytes) return tooLarge();
  let text: string;
  try {
    text = await request.text();
  } catch {
    return apiError("bad_request", "The request body could not be read.");
  }
  // UTF-16 length never exceeds the UTF-8 byte length, so this cannot reject a
  // body that fits; it only bounds what gets parsed.
  if (text.length > maxBytes) return tooLarge();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return apiError("bad_request", "The request body must be JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return apiError("bad_request", "The request body must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

/** Whether a link exists. Shared by the design and stats handlers. */
export async function linkExists(env: Env, linkId: number): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 AS found FROM links WHERE id = ?")
    .bind(linkId)
    .first();
  return row !== null;
}

export function linkNotFound(): Response {
  return apiError("not_found", "No such link.");
}

/** A uniformly random slug from the look-alike-free alphabet. */
export function randomSlug(): string {
  const size = SLUG_ALPHABET.length;
  // Bytes at or above the largest multiple of the alphabet size are discarded
  // so every symbol is equally likely.
  const limit = 256 - (256 % size);
  let slug = "";
  while (slug.length < RANDOM_SLUG_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(RANDOM_SLUG_LENGTH * 2))) {
      if (byte < limit && slug.length < RANDOM_SLUG_LENGTH) slug += SLUG_ALPHABET[byte % size];
    }
  }
  return slug;
}

/**
 * The destination to store, or the error response. Beyond the contract's
 * http(s) check it requires the literal `http://` or `https://` prefix the
 * schema checks for and refuses whitespace and control characters, which the
 * URL parser would silently drop but a Location header would not survive.
 */
function parseDestination(value: unknown): string | Response {
  const invalid = (message: string) => apiError("invalid_destination", message, "destination");
  if (typeof value !== "string") return invalid("A destination URL is required.");
  const destination = value.trim();
  if (destination === "") return invalid("A destination URL is required.");
  if (destination.length > DESTINATION_MAX_LENGTH) {
    return invalid(`The destination must be at most ${DESTINATION_MAX_LENGTH} characters.`);
  }
  for (let i = 0; i < destination.length; i++) {
    const code = destination.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return invalid("The destination must not contain spaces or control characters.");
    }
  }
  if (!/^https?:\/\//i.test(destination) || !isValidDestination(destination)) {
    return invalid("The destination must be a full http:// or https:// URL.");
  }
  return destination;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

async function insertLink(env: Env, slug: string, destination: string): Promise<Link | null> {
  const now = Date.now();
  try {
    const row = await env.DB.prepare(
      `INSERT INTO links (slug, destination, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING ${LINK_COLUMNS}`,
    )
      .bind(slug, destination, now, now)
      .first<LinkRow>();
    if (!row) throw new Error("INSERT returned no row");
    return toLink(row);
  } catch (error) {
    // The UNIQUE constraint is the arbiter of slug uniqueness, so two
    // simultaneous creates cannot both win.
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

async function listLinks(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.slug, l.destination, l.created_at, l.updated_at,
            count(s.id) AS scan_count, max(s.scanned_at) AS last_scan_at
       FROM links l
       LEFT JOIN scans s ON s.link_id = l.id AND s.is_bot = 0
      GROUP BY l.id
      ORDER BY l.created_at DESC, l.id DESC`,
  ).all<LinkSummaryRow>();
  const links: LinkSummary[] = results.map((row) => ({
    ...toLink(row),
    scanCount: row.scan_count,
    lastScanAt: row.last_scan_at,
  }));
  return json<ListLinksResponse>({ links });
}

async function createLink(request: Request, env: Env): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const destination = parseDestination(body.destination);
  if (destination instanceof Response) return destination;

  if (body.slug !== undefined && body.slug !== null && typeof body.slug !== "string") {
    return apiError("invalid_slug", "The slug must be text.", "slug");
  }
  const customSlug = typeof body.slug === "string" ? normalizeSlug(body.slug) : "";

  if (customSlug !== "") {
    const problem = checkSlug(customSlug);
    if (problem === "reserved_slug") {
      return apiError("reserved_slug", `"${customSlug}" is reserved and cannot be a slug.`, "slug");
    }
    if (problem === "invalid_slug") {
      return apiError(
        "invalid_slug",
        `A slug is 1 to ${SLUG_MAX_LENGTH} lower-case letters, digits or hyphens, and cannot start or end with a hyphen.`,
        "slug",
      );
    }
    const link = await insertLink(env, customSlug, destination);
    if (!link) return apiError("slug_taken", `The slug "${customSlug}" is already in use.`, "slug");
    return json<LinkResponse>({ link }, 201);
  }

  for (let attempt = 0; attempt < RANDOM_SLUG_ATTEMPTS; attempt++) {
    const slug = randomSlug();
    if (checkSlug(slug) !== null) continue;
    const link = await insertLink(env, slug, destination);
    if (link) return json<LinkResponse>({ link }, 201);
  }
  throw new Error("Could not find a free random slug");
}

async function getLink(env: Env, linkId: number): Promise<Response> {
  const row = await env.DB.prepare(`SELECT ${LINK_COLUMNS} FROM links WHERE id = ?`)
    .bind(linkId)
    .first<LinkRow>();
  return row ? json<LinkResponse>({ link: toLink(row) }) : linkNotFound();
}

async function updateLink(request: Request, env: Env, linkId: number): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const current = await env.DB.prepare(`SELECT ${LINK_COLUMNS} FROM links WHERE id = ?`)
    .bind(linkId)
    .first<LinkRow>();
  if (!current) return linkNotFound();

  // The slug is printed into the code, so it never changes. Echoing the
  // current slug back is harmless; anything else is refused, not ignored.
  if (body.slug !== undefined && body.slug !== current.slug) {
    return apiError("bad_request", "A link's slug cannot be changed.", "slug");
  }

  const destination = parseDestination(body.destination);
  if (destination instanceof Response) return destination;

  const row = await env.DB.prepare(
    `UPDATE links SET destination = ?, updated_at = ? WHERE id = ? RETURNING ${LINK_COLUMNS}`,
  )
    .bind(destination, Date.now(), linkId)
    .first<LinkRow>();
  return row ? json<LinkResponse>({ link: toLink(row) }) : linkNotFound();
}

async function deleteLink(env: Env, linkId: number): Promise<Response> {
  // The design and scan rows go with it through ON DELETE CASCADE.
  const row = await env.DB.prepare("DELETE FROM links WHERE id = ? RETURNING id")
    .bind(linkId)
    .first();
  if (!row) return linkNotFound();
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/** GET (list) and POST (create) on /api/links. */
export async function handleLinks(
  request: Request,
  env: Env,
  _ctx: ExecutionContext,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listLinks(env);
    case "POST":
      return createLink(request, env);
    default:
      return methodNotAllowed(["GET", "POST"]);
  }
}

/** GET, PATCH and DELETE on /api/links/:id. */
export async function handleLink(
  request: Request,
  env: Env,
  _ctx: ExecutionContext,
  linkId: number,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return getLink(env, linkId);
    case "PATCH":
      return updateLink(request, env, linkId);
    case "DELETE":
      return deleteLink(env, linkId);
    default:
      return methodNotAllowed(["GET", "PATCH", "DELETE"]);
  }
}
