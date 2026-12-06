import {
  CAPTION_MAX_LENGTH,
  CORNER_DOT_TYPES,
  CORNER_SQUARE_TYPES,
  DESIGN_OPTIONS_MAX_BYTES,
  DESIGN_OPTIONS_VERSION,
  type Design,
  type DesignOptions,
  type DesignResponse,
  DOT_TYPES,
  ERROR_CORRECTION_LEVELS,
  FRAME_STYLES,
  HEX_COLOR_PATTERN,
  LOGO_MAX_BYTES,
  LOGO_MIME_TYPES,
  type LogoMimeType,
  type LogoPayload,
} from "../../shared/contract";
import { apiError, json } from "../http";
import { linkExists, linkNotFound, methodNotAllowed, readJsonObject } from "./links";

interface DesignRow {
  link_id: number;
  options: string;
  /** D1 returns a BLOB as an array of byte values. */
  logo: number[] | ArrayBuffer | null;
  logo_mime: string | null;
  updated_at: number;
}

/** Longest base64 text a logo within the cap can have. */
const LOGO_MAX_BASE64_LENGTH = Math.ceil(LOGO_MAX_BYTES / 3) * 4;

/** Largest request body worth parsing: a full logo, full options and envelope. */
const SAVE_BODY_MAX_BYTES = LOGO_MAX_BASE64_LENGTH + DESIGN_OPTIONS_MAX_BYTES + 1024;

/** Most colour stops a gradient may have. */
const GRADIENT_MAX_STOPS = 16;

const logoTooLarge = () =>
  apiError("logo_too_large", `The logo must be at most ${LOGO_MAX_BYTES / 1024} KB.`, "logo.data");

// ---------------------------------------------------------------------------
// Options validation
// ---------------------------------------------------------------------------

/** The first problem found: the path of the field at fault and why. */
class Problem extends Error {
  constructor(
    readonly field: string,
    reason: string,
  ) {
    super(`${field} ${reason}`);
  }
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Problem(field, "must be an object.");
  }
  return value as Record<string, unknown>;
}

function oneOf(value: unknown, allowed: readonly string[], field: string): void {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new Problem(field, `must be one of: ${allowed.join(", ")}.`);
  }
}

function numberIn(value: unknown, min: number, max: number, field: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    let range = `from ${min} to ${max}`;
    if (max === Number.MAX_VALUE) range = min === -max ? "that is finite" : `of at least ${min}`;
    throw new Problem(field, `must be a number ${range}.`);
  }
}

function hexColor(value: unknown, field: string): void {
  if (typeof value !== "string" || !HEX_COLOR_PATTERN.test(value)) {
    throw new Problem(field, "must be a hex colour such as #1a2b3c.");
  }
}

function fill(value: unknown, field: string): void {
  const candidate = object(value, field);
  if (candidate.kind === "solid") {
    hexColor(candidate.color, `${field}.color`);
    return;
  }
  if (candidate.kind !== "gradient")
    throw new Problem(`${field}.kind`, "must be solid or gradient.");
  oneOf(candidate.type, ["linear", "radial"], `${field}.type`);
  numberIn(candidate.rotation, -Number.MAX_VALUE, Number.MAX_VALUE, `${field}.rotation`);
  const stops = candidate.stops;
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > GRADIENT_MAX_STOPS) {
    throw new Problem(`${field}.stops`, `must list 2 to ${GRADIENT_MAX_STOPS} colour stops.`);
  }
  stops.forEach((stop, index) => {
    const at = `${field}.stops[${index}]`;
    const candidateStop = object(stop, at);
    numberIn(candidateStop.offset, 0, 1, `${at}.offset`);
    hexColor(candidateStop.color, `${at}.color`);
  });
}

function styledPart(
  value: unknown,
  types: readonly string[],
  fillRequired: boolean,
  field: string,
): void {
  const part = object(value, field);
  oneOf(part.type, types, `${field}.type`);
  if (part.fill === null && !fillRequired) return;
  fill(part.fill, `${field}.fill`);
}

/**
 * Checks every field the contract defines. Fields it does not know are left
 * alone, so an additive contract change does not need a Worker change to
 * round-trip; the size cap bounds whatever they hold.
 */
function validateOptions(value: unknown): DesignOptions {
  const options = object(value, "options");
  if (options.version !== DESIGN_OPTIONS_VERSION) {
    throw new Problem("options.version", `must be ${DESIGN_OPTIONS_VERSION}.`);
  }
  styledPart(options.dots, DOT_TYPES, true, "options.dots");
  styledPart(options.cornerSquares, CORNER_SQUARE_TYPES, false, "options.cornerSquares");
  styledPart(options.cornerDots, CORNER_DOT_TYPES, false, "options.cornerDots");
  fill(options.background, "options.background");
  oneOf(options.errorCorrection, ERROR_CORRECTION_LEVELS, "options.errorCorrection");
  numberIn(options.margin, 0, Number.MAX_VALUE, "options.margin");

  const logo = object(options.logo, "options.logo");
  numberIn(logo.scale, 0.1, 0.5, "options.logo.scale");
  numberIn(logo.margin, 0, Number.MAX_VALUE, "options.logo.margin");
  if (typeof logo.hideBackgroundDots !== "boolean") {
    throw new Problem("options.logo.hideBackgroundDots", "must be true or false.");
  }

  const frame = object(options.frame, "options.frame");
  oneOf(frame.style, FRAME_STYLES, "options.frame.style");
  if (typeof frame.caption !== "string" || frame.caption.length > CAPTION_MAX_LENGTH) {
    throw new Problem(
      "options.frame.caption",
      `must be text of at most ${CAPTION_MAX_LENGTH} characters.`,
    );
  }
  hexColor(frame.color, "options.frame.color");
  hexColor(frame.textColor, "options.frame.textColor");

  return options as unknown as DesignOptions;
}

// ---------------------------------------------------------------------------
// Logo encoding
// ---------------------------------------------------------------------------

function isLogoMimeType(value: unknown): value is LogoMimeType {
  return typeof value === "string" && (LOGO_MIME_TYPES as readonly string[]).includes(value);
}

function bytesToBase64(bytes: Uint8Array): string {
  // Chunked so the argument list stays small; one btoa over the whole string.
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** The decoded logo, or the error response to send. */
function decodeLogo(value: unknown): { mimeType: LogoMimeType; bytes: Uint8Array } | Response {
  const logo =
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  if (!logo) return apiError("invalid_design", "logo must be an object or null.", "logo");
  if (!isLogoMimeType(logo.mimeType)) {
    return apiError(
      "unsupported_logo_type",
      `The logo must be one of: ${LOGO_MIME_TYPES.join(", ")}.`,
      "logo.mimeType",
    );
  }
  if (typeof logo.data !== "string" || logo.data === "") {
    return apiError("invalid_design", "logo.data must be base64 text.", "logo.data");
  }
  if (logo.data.length > LOGO_MAX_BASE64_LENGTH) return logoTooLarge();

  let binary: string;
  try {
    binary = atob(logo.data);
  } catch {
    return apiError("invalid_design", "logo.data is not valid base64.", "logo.data");
  }
  if (binary.length > LOGO_MAX_BYTES) return logoTooLarge();
  if (binary.length === 0) {
    return apiError("invalid_design", "logo.data must not be empty.", "logo.data");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { mimeType: logo.mimeType, bytes };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function getDesign(env: Env, linkId: number): Promise<Response> {
  const [link, design] = await env.DB.batch<DesignRow>([
    env.DB.prepare("SELECT id AS link_id FROM links WHERE id = ?").bind(linkId),
    env.DB.prepare(
      "SELECT link_id, options, logo, logo_mime, updated_at FROM designs WHERE link_id = ?",
    ).bind(linkId),
  ]);
  if (!link || link.results.length === 0) return linkNotFound();

  const row = design?.results[0];
  if (!row) return json<DesignResponse>({ design: null });

  let logo: LogoPayload | null = null;
  if (row.logo !== null && isLogoMimeType(row.logo_mime)) {
    logo = { mimeType: row.logo_mime, data: bytesToBase64(new Uint8Array(row.logo)) };
  }
  return json<DesignResponse>({
    design: {
      linkId: row.link_id,
      options: JSON.parse(row.options) as DesignOptions,
      logo,
      updatedAt: row.updated_at,
    },
  });
}

async function saveDesign(request: Request, env: Env, linkId: number): Promise<Response> {
  if (!(await linkExists(env, linkId))) return linkNotFound();

  const body = await readJsonObject(request, SAVE_BODY_MAX_BYTES, logoTooLarge);
  if (body instanceof Response) return body;

  let options: DesignOptions;
  try {
    options = validateOptions(body.options);
  } catch (error) {
    if (error instanceof Problem) return apiError("invalid_design", error.message, error.field);
    throw error;
  }
  const optionsJson = JSON.stringify(options);
  if (new TextEncoder().encode(optionsJson).length > DESIGN_OPTIONS_MAX_BYTES) {
    return apiError(
      "invalid_design",
      `options must serialise to at most ${DESIGN_OPTIONS_MAX_BYTES / 1024} KB.`,
      "options",
    );
  }

  if (body.logo === undefined) {
    return apiError("invalid_design", "logo is required; send null for no logo.", "logo");
  }
  let logoBytes: Uint8Array | null = null;
  let logo: LogoPayload | null = null;
  if (body.logo !== null) {
    const decoded = decodeLogo(body.logo);
    if (decoded instanceof Response) return decoded;
    logoBytes = decoded.bytes;
    logo = { mimeType: decoded.mimeType, data: bytesToBase64(decoded.bytes) };
  }

  const updatedAt = Date.now();
  try {
    // The logo travels as a bound parameter: the cap is above the 100 KB limit
    // on SQL text, so it can never be inlined into the statement.
    await env.DB.prepare(
      `INSERT INTO designs (link_id, options, logo, logo_mime, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (link_id) DO UPDATE SET
         options = excluded.options,
         logo = excluded.logo,
         logo_mime = excluded.logo_mime,
         updated_at = excluded.updated_at`,
    )
      .bind(linkId, optionsJson, logoBytes?.buffer ?? null, logo?.mimeType ?? null, updatedAt)
      .run();
  } catch (error) {
    // The link was deleted between the existence check and the write.
    if (error instanceof Error && /FOREIGN KEY constraint failed/i.test(error.message)) {
      return linkNotFound();
    }
    throw error;
  }

  const design: Design = { linkId, options, logo, updatedAt };
  return json<DesignResponse>({ design });
}

/**
 * GET and PUT on /api/links/:id/design.
 *
 * The logo must reach D1 as a bound parameter (an ArrayBuffer), never inlined
 * into the SQL text: a statement is limited to 100 KB and the logo cap is
 * larger than that.
 */
export async function handleDesign(
  request: Request,
  env: Env,
  _ctx: ExecutionContext,
  linkId: number,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return getDesign(env, linkId);
    case "PUT":
      return saveDesign(request, env, linkId);
    default:
      return methodNotAllowed(["GET", "PUT"]);
  }
}
