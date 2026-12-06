import { notImplemented } from "../http";

/** GET (list) and POST (create) on /api/links. */
export async function handleLinks(
  _request: Request,
  _env: Env,
  _ctx: ExecutionContext,
): Promise<Response> {
  return notImplemented("The links collection");
}

/** GET, PATCH and DELETE on /api/links/:id. */
export async function handleLink(
  _request: Request,
  _env: Env,
  _ctx: ExecutionContext,
  _linkId: number,
): Promise<Response> {
  return notImplemented("The link resource");
}
