/**
 * Cloudflare Access verification for the admin UI and the API.
 *
 * Access sits in front of /admin and /api at the edge. The Worker checks the
 * `Cf-Access-Jwt-Assertion` header again so a misconfigured Access policy does
 * not expose the admin.
 *
 * The check fails closed: a missing setting, an unreachable key set or any
 * doubt about the token rejects the request. Verification follows Cloudflare's
 * "Validate JWTs" guide: RS256 signature against the team's published keys
 * (selected by the token's `kid`), issuer equal to the team domain, audience
 * containing the application's AUD tag, and `exp`/`nbf` within bounds. It uses
 * WebCrypto directly, with the imported keys cached in memory, so a request
 * costs one signature check.
 */

import { apiError } from "./http";

declare global {
  interface Env {
    /**
     * Local development and tests only; see {@link ACCESS_DEV_BYPASS_VALUE}.
     * Deliberately absent from wrangler.jsonc so it never deploys.
     */
    ACCESS_DEV_BYPASS?: string | undefined;
  }
}

/** Header Access adds to every request it lets through. */
export const ACCESS_JWT_HEADER = "Cf-Access-Jwt-Assertion";

/**
 * The value `ACCESS_DEV_BYPASS` must hold to skip verification. The bypass
 * also requires `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` to both be empty, so a
 * Worker that is configured for Access can never be opened by this variable.
 */
export const ACCESS_DEV_BYPASS_VALUE = "insecure-local-dev";

/** How long a fetched key set is trusted before it is fetched again. */
const JWKS_TTL_MS = 60 * 60 * 1000;
/** Shortest gap between fetches triggered by an unknown `kid` or a failure. */
const JWKS_MIN_REFETCH_MS = 60 * 1000;
/** Tolerated clock difference between Access and the Worker. */
const CLOCK_SKEW_SECONDS = 60;
/** Access tokens are 1 to 2 KB; anything far larger is not worth parsing. */
const MAX_TOKEN_LENGTH = 16 * 1024;

const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

interface KeySet {
  keys: Map<string, CryptoKey>;
  fetchedAt: number;
}

interface KeySetState {
  current: KeySet | null;
  /** Time of the last fetch attempt, successful or not. */
  attemptedAt: number;
  inFlight: Promise<KeySet> | null;
}

/** Key sets by certs URL. Lives as long as the isolate. */
const keySets = new Map<string, KeySetState>();

/** Forgets every cached key set. For tests. */
export function resetAccessKeyCache(): void {
  keySets.clear();
}

class KeySetUnavailable extends Error {}

/** Accepts `team.cloudflareaccess.com` with or without scheme or trailing slash. */
function teamOrigin(teamDomain: string): string | null {
  const host = teamDomain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  if (!/^[a-z0-9.-]+$/i.test(host)) return null;
  return `https://${host.toLowerCase()}`;
}

async function fetchKeySet(certsUrl: string, now: number): Promise<KeySet> {
  let body: unknown;
  try {
    const response = await fetch(certsUrl, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`status ${response.status}`);
    body = await response.json();
  } catch (error) {
    throw new KeySetUnavailable(`Could not fetch ${certsUrl}: ${String(error)}`);
  }

  const jwks = (body as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(jwks)) throw new KeySetUnavailable(`${certsUrl} returned no keys`);

  const keys = new Map<string, CryptoKey>();
  for (const jwk of jwks as (JsonWebKey & { kid?: unknown })[]) {
    if (jwk?.kty !== "RSA" || typeof jwk.kid !== "string") continue;
    const { kty, n, e } = jwk;
    if (typeof n !== "string" || typeof e !== "string") continue;
    try {
      keys.set(
        jwk.kid,
        await crypto.subtle.importKey("jwk", { kty, n, e, alg: "RS256" }, RS256, false, ["verify"]),
      );
    } catch {
      // An unusable key is skipped; a token signed with it will not verify.
    }
  }
  if (keys.size === 0) throw new KeySetUnavailable(`${certsUrl} returned no usable keys`);
  return { keys, fetchedAt: now };
}

/**
 * Finds the verification key for a `kid`, fetching the key set when there is
 * none, when it has expired, or when the `kid` is unknown (Access rotates keys
 * every few weeks). Refetches are rate-limited so bogus tokens cannot make the
 * Worker hammer the certs endpoint.
 */
async function findKey(certsUrl: string, kid: string, now: number): Promise<CryptoKey | null> {
  let state = keySets.get(certsUrl);
  if (!state) {
    state = { current: null, attemptedAt: Number.NEGATIVE_INFINITY, inFlight: null };
    keySets.set(certsUrl, state);
  }

  const fresh = state.current !== null && now - state.current.fetchedAt < JWKS_TTL_MS;
  const known = fresh && state.current?.keys.has(kid);
  if (!known) {
    const mayFetch = now - state.attemptedAt >= JWKS_MIN_REFETCH_MS;
    if (mayFetch || state.inFlight) {
      if (!state.inFlight) {
        state.attemptedAt = now;
        const pending = fetchKeySet(certsUrl, now);
        state.inFlight = pending;
        const settled = state;
        pending
          .then(
            (keySet) => {
              settled.current = keySet;
            },
            () => {
              // Keep what we have: it still verifies known keys until it expires.
            },
          )
          .finally(() => {
            settled.inFlight = null;
          });
      }
      await state.inFlight;
    } else if (!fresh) {
      throw new KeySetUnavailable(`Key set for ${certsUrl} is unavailable; retrying shortly`);
    }
  }
  return state.current?.keys.get(kid) ?? null;
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  try {
    const binary = atob(input.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function decodeJsonObject(segment: string): Record<string, unknown> | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes),
    );
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export type AccessResult =
  | { ok: true; claims: Record<string, unknown> }
  | { ok: false; reason: string };

/**
 * Verifies an Access JWT. Throws {@link KeySetUnavailable} only when the keys
 * cannot be obtained; every problem with the token itself is a failed result.
 */
async function verifyToken(
  token: string,
  origin: string,
  audience: string,
  now: number,
): Promise<AccessResult> {
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: "token too long" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "not a JWT" };
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = decodeJsonObject(headerPart);
  const claims = decodeJsonObject(payloadPart);
  const signature = base64UrlToBytes(signaturePart);
  if (!header || !claims || !signature) return { ok: false, reason: "malformed token" };
  if (header.alg !== "RS256") return { ok: false, reason: "unexpected algorithm" };
  if (typeof header.kid !== "string" || header.kid === "") {
    return { ok: false, reason: "no key id" };
  }

  const key = await findKey(`${origin}/cdn-cgi/access/certs`, header.kid, now);
  if (!key) return { ok: false, reason: "unknown signing key" };

  const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  if (!(await crypto.subtle.verify(RS256, key, signature, signed))) {
    return { ok: false, reason: "bad signature" };
  }

  const nowSeconds = now / 1000;
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
    return { ok: false, reason: "expired" };
  }
  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== "number" || claims.nbf - CLOCK_SKEW_SECONDS > nowSeconds) {
      return { ok: false, reason: "not yet valid" };
    }
  }
  if (claims.iss !== origin) return { ok: false, reason: "wrong issuer" };
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(audience)) return { ok: false, reason: "wrong audience" };

  return { ok: true, claims };
}

/**
 * Returns null when the request may proceed, or the response to send instead:
 * 401 when no token was presented, 403 when the token is not acceptable or the
 * Worker cannot verify it (missing settings, unreachable key set).
 */
export async function requireAccess(request: Request, env: Env): Promise<Response | null> {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN ?? "").trim();
  const audience = (env.ACCESS_AUD ?? "").trim();

  if (teamDomain === "" && audience === "" && env.ACCESS_DEV_BYPASS === ACCESS_DEV_BYPASS_VALUE) {
    return null;
  }
  const origin = teamDomain === "" ? null : teamOrigin(teamDomain);
  if (origin === null || audience === "") {
    console.error("Access verification is not configured; rejecting request.");
    return apiError("forbidden", "Access verification is not configured.");
  }

  const token = request.headers.get(ACCESS_JWT_HEADER);
  if (!token) return apiError("unauthorized", "Sign in through Cloudflare Access.");

  let result: AccessResult;
  try {
    result = await verifyToken(token, origin, audience, Date.now());
  } catch (error) {
    console.error("Access verification failed", error);
    return apiError("forbidden", "The Access token could not be verified.");
  }
  if (!result.ok) {
    console.warn(`Access token rejected: ${result.reason}`);
    return apiError("forbidden", "The Access token is not valid.");
  }
  return null;
}
