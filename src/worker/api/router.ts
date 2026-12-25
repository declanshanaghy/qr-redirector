import { apiError } from "../http";
import { handleDesign } from "./designs";
import { handleLink, handleLinks } from "./links";
import { handleOverview, handleStats } from "./stats";

const LINK_ROUTE = /^\/api\/links\/(\d+)(?:\/(design|stats))?$/;

/**
 * Dispatches /api/* to the handler that owns the resource. Handlers decide
 * which methods they accept. The caller has already verified access.
 */
export async function handleApi(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (pathname === "/api/links") return handleLinks(request, env, ctx);
  if (pathname === "/api/stats") return handleOverview(request, env);

  const match = LINK_ROUTE.exec(pathname);
  if (match) {
    const linkId = Number(match[1]);
    switch (match[2]) {
      case "design":
        return handleDesign(request, env, ctx, linkId);
      case "stats":
        return handleStats(request, env, ctx, linkId);
      default:
        return handleLink(request, env, ctx, linkId);
    }
  }

  return apiError("not_found", "No such API route.");
}
