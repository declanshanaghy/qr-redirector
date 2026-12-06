/**
 * Cloudflare Access verification for the admin UI and the API.
 *
 * Access sits in front of /admin and /api at the edge. The Worker checks the
 * `Cf-Access-Jwt-Assertion` header again so a misconfigured Access policy does
 * not expose the admin.
 */

/**
 * Returns null when the request may proceed, or the response to send instead.
 *
 * Placeholder: lets every request through until JWT verification against
 * `env.ACCESS_TEAM_DOMAIN` and `env.ACCESS_AUD` is implemented. It must be
 * implemented before the first deploy.
 */
export async function requireAccess(_request: Request, _env: Env): Promise<Response | null> {
  return null;
}
