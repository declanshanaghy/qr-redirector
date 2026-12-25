import { ADMIN_LINK_PARAM, ADMIN_PANEL_HASH, adminPaths } from "../../shared/contract";
import { parseViewState, type ViewState, viewSearch } from "../stats/view";

/**
 * Everything the admin shows, as its URL says it: the selected link (none
 * means the stats for every link), the stats window, and the side panel.
 */
export interface Route {
  linkId: number | null;
  view: ViewState;
  panel: "new" | "edit" | null;
}

/** Reads a route from a query string and a fragment. Junk falls back to the plain page. */
export function parseRoute(search: string, hash: string): Route {
  const raw = new URLSearchParams(search).get(ADMIN_LINK_PARAM);
  const linkId = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  let panel: Route["panel"] = null;
  if (hash === ADMIN_PANEL_HASH.new) panel = "new";
  // Editing needs a link to edit.
  else if (hash === ADMIN_PANEL_HASH.edit && linkId !== null) panel = "edit";
  return { linkId, view: parseViewState(search), panel };
}

/** The address of a route. */
export function routeHref(route: Route): string {
  const hash = route.panel === null ? "" : ADMIN_PANEL_HASH[route.panel];
  return `${adminPaths.home()}${viewSearch(route.linkId, route.view)}${hash}`;
}

/** What the side panel holds for a route: nothing, a new link, or one link's editor. */
export function panelKey(route: Route): string | null {
  if (route.panel === "new") return "new";
  if (route.panel === "edit" && route.linkId !== null) return `edit:${route.linkId}`;
  return null;
}

/** What the stats area shows for a route; a change means new numbers are needed. */
export function statsKey(route: Route): string {
  return `${route.linkId ?? "all"}|${route.view.days}|${route.view.excludeBots}`;
}
