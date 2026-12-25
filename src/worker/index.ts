import { ADMIN_PREFIX, API_PREFIX, adminPaths } from "../shared/contract";
import { handleApi } from "./api/router";
import { requireAccess } from "./auth";
import { apiError } from "./http";
import { handlePublic } from "./redirect";

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Thin router: decides which module owns a request and nothing else.
 * /admin and /api are gated by the Access check; everything else is public.
 */
export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    const isApi = isUnder(pathname, API_PREFIX);

    if (isApi || isUnder(pathname, ADMIN_PREFIX)) {
      const denied = await requireAccess(request, env);
      if (denied) return denied;
      if (!isApi) {
        // Stats are a view of the one admin page. This alias carries the same
        // query string, so a saved stats link lands on the same link.
        if (pathname === adminPaths.statsAlias()) {
          const { origin, search } = new URL(request.url);
          return Response.redirect(`${origin}${adminPaths.home()}${search}`, 302);
        }
        return env.ASSETS.fetch(request);
      }
      try {
        return await handleApi(request, env, ctx);
      } catch (error) {
        console.error("Unhandled API error", error);
        return apiError("internal_error", "Something went wrong.");
      }
    }

    return handlePublic(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
