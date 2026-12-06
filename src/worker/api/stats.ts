import { notImplemented } from "../http";

/** GET on /api/links/:id/stats. */
export async function handleStats(
  _request: Request,
  _env: Env,
  _ctx: ExecutionContext,
  _linkId: number,
): Promise<Response> {
  return notImplemented("Link stats");
}
