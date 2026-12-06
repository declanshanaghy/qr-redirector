import { notImplemented } from "../http";

/**
 * GET and PUT on /api/links/:id/design.
 *
 * The logo must reach D1 as a bound parameter (an ArrayBuffer), never inlined
 * into the SQL text: a statement is limited to 100 KB and the logo cap is
 * larger than that.
 */
export async function handleDesign(
  _request: Request,
  _env: Env,
  _ctx: ExecutionContext,
  _linkId: number,
): Promise<Response> {
  return notImplemented("The design resource");
}
