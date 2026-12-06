/**
 * Public paths: the root, `/:slug` redirects with scan logging, and the 404
 * page. Receives every request that is not under /admin or /api.
 */
export async function handlePublic(
  _request: Request,
  _env: Env,
  _ctx: ExecutionContext,
): Promise<Response> {
  return new Response("Redirects are not implemented yet.", {
    status: 501,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
