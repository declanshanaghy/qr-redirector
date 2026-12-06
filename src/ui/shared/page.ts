import { ADMIN_LINK_PARAM } from "../../shared/contract";

/** The link id in the page's query string, or null when absent or malformed. */
export function linkIdFromLocation(search: string = window.location.search): number | null {
  const raw = new URLSearchParams(search).get(ADMIN_LINK_PARAM);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

/** The element a page renders into. */
export function appRoot(): HTMLElement {
  const root = document.getElementById("app");
  if (!root) throw new Error("Missing #app element.");
  return root;
}
