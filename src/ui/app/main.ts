import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-600.css";
import "./app.css";
import type { LinkSummary } from "../../shared/contract";
import { h } from "../designer/dom";
import { renderEditor } from "../designer/editor";
import { createList } from "../designer/list";
import { SHORT_LINK_HOST } from "../designer/slug";
import { api } from "../shared/api";
import {
  errorMessage,
  isNotFound,
  notFoundMessage,
  renderControls,
  renderLinkHeader,
  renderLoading,
  renderMessage,
  renderOverview,
  renderOverviewHeader,
  renderPlainHeader,
  renderStats,
  toStatsQuery,
  withBotsIncluded,
  withDays,
} from "../stats/view";
import { panelKey, parseRoute, type Route, routeHref, statsKey } from "./route";

// The admin is one page that never reloads: the link list on top, stats under
// it (for the selected link, or for every link when none is selected) and a
// side panel for creating and editing a link. The URL is the state: route.ts
// reads and writes it, and render() makes the page match it.

// The short-link host, not the host this page happens to be served from: the
// links are only ever scanned at their published address.
const host = SHORT_LINK_HOST;

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app element.");

const newLink = h(
  "button",
  { type: "button", class: "button button-primary", title: "Create a link and its QR code" },
  "New link",
);
const listBody = h("div", { class: "list-body" });
const headerRegion = h("div", { id: "link-header" });
const controlsRegion = h("div", { id: "controls" });
const statsRegion = h("div", { id: "stats", "aria-live": "polite" });

const panelTitle = h("h2", { id: "panel-title" });
const panelClose = h(
  "button",
  { type: "button", class: "button", title: "Close without saving" },
  "Close",
);
const panelBody = h("div", { class: "panel-body" });
const panel = h(
  "dialog",
  { class: "panel", "aria-labelledby": "panel-title" },
  h("div", { class: "panel-head" }, panelTitle, panelClose),
  panelBody,
);

root.replaceChildren(
  h(
    "header",
    { class: "site-header" },
    h(
      "div",
      { class: "site-header-inner" },
      h("div", { class: "brand" }, "QR Redirector"),
      h("div", { class: "host" }, host),
    ),
  ),
  h(
    "main",
    { class: "page" },
    h("div", { class: "page-head" }, h("h1", {}, "Links"), newLink),
    listBody,
    h(
      "section",
      { class: "stats", "aria-label": "Stats" },
      headerRegion,
      controlsRegion,
      statsRegion,
    ),
  ),
  panel,
);

let route: Route = parseRoute(window.location.search, window.location.hash);
/** The links as last loaded; null until the first load lands. */
let links: LinkSummary[] | null = null;
let shownStats: string | null = null;
let shownPanel: string | null = null;
/** Guard against a slow response overwriting a newer one. */
let latestLinks = 0;
let latestStats = 0;

function go(next: Route, replace = false): void {
  const href = routeHref(next);
  if (replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
  route = next;
  render();
}

const closePanel = () => go({ ...route, panel: null });
const clearSelection = () => go({ ...route, linkId: null, panel: null });

const list = createList(listBody, {
  onSelect: (link) =>
    go({ ...route, linkId: route.linkId === link.id ? null : link.id, panel: null }),
  onEdit: (link) => go({ ...route, linkId: link.id, panel: "edit" }),
  onNew: () => go({ ...route, panel: "new" }),
  onRetry: () => void loadLinks(),
  onDeleted: (link) => {
    void loadLinks();
    // Its scans are gone too, so whatever is on screen has changed.
    if (route.linkId === link.id) clearSelection();
    else void loadStats();
  },
});

function selectedLink(): LinkSummary | null {
  return links?.find((link) => link.id === route.linkId) ?? null;
}

function showHeader(): void {
  const link = selectedLink();
  if (route.linkId === null) headerRegion.innerHTML = renderOverviewHeader();
  else headerRegion.innerHTML = link ? renderLinkHeader(link, host) : renderPlainHeader();
  document.title = link ? `${link.slug}: QR Redirector` : "QR Redirector";
}

function showControls(): void {
  const focused = document.activeElement;
  const focusKey =
    focused instanceof HTMLElement && controlsRegion.contains(focused)
      ? (focused.dataset.days ?? focused.id)
      : null;
  controlsRegion.innerHTML = renderControls(route.view);
  if (focusKey === null) return;
  const next =
    controlsRegion.querySelector<HTMLElement>(`[data-days="${CSS.escape(focusKey)}"]`) ??
    document.getElementById(focusKey);
  next?.focus();
}

async function loadLinks(): Promise<void> {
  const request = ++latestLinks;
  if (links === null) list.showLoading();
  try {
    const loaded = (await api.listLinks()).links;
    if (request !== latestLinks) return;
    links = loaded;
    list.showLinks(loaded);
  } catch (error) {
    if (request !== latestLinks) return;
    links = null;
    list.showError(error);
  }
  showHeader();
}

async function loadStats(): Promise<void> {
  const request = ++latestStats;
  const { linkId, view } = route;
  // Keep the previous numbers on screen, dimmed, until the new ones arrive.
  statsRegion.classList.add("is-loading");
  if (statsRegion.childElementCount === 0) statsRegion.innerHTML = renderLoading();
  try {
    const query = toStatsQuery(view);
    const html =
      linkId === null
        ? renderOverview((await api.getOverview(query)).stats, { now: Date.now() }, host)
        : renderStats((await api.getStats(linkId, query)).stats, { now: Date.now() });
    if (request !== latestStats) return;
    statsRegion.innerHTML = html;
  } catch (error) {
    if (request !== latestStats) return;
    statsRegion.innerHTML =
      linkId !== null && isNotFound(error)
        ? renderMessage(notFoundMessage(linkId))
        : renderMessage(errorMessage(error, "the stats"), "error");
  } finally {
    if (request === latestStats) statsRegion.classList.remove("is-loading");
  }
}

/** Opens, swaps or closes the side panel. Returns true when it just closed. */
function syncPanel(): boolean {
  const key = panelKey(route);
  if (key === shownPanel) return false;
  shownPanel = key;
  if (key === null) {
    if (panel.open) panel.close();
    panelBody.replaceChildren();
    return true;
  }
  panelTitle.textContent = route.panel === "new" ? "New link" : "Edit link";
  void renderEditor(panelBody, route.panel === "edit" ? route.linkId : null, {
    // Back to the list, with the saved link selected.
    onSaved: (link) => go({ ...route, linkId: link.id, panel: null }),
    onCancel: closePanel,
  });
  if (!panel.open) panel.showModal();
  return false;
}

/** Makes the page match the route. */
function render(): void {
  // A link may have been created or changed while the panel was open.
  const refresh = syncPanel();
  if (refresh) void loadLinks();
  list.select(route.linkId);
  showHeader();
  showControls();
  const key = statsKey(route);
  if (refresh || key !== shownStats) {
    shownStats = key;
    void loadStats();
  }
}

newLink.addEventListener("click", () => go({ ...route, panel: "new" }));
panelClose.addEventListener("click", closePanel);
// Escape closes a dialog by itself; route it through the URL instead.
panel.addEventListener("cancel", (event) => {
  event.preventDefault();
  closePanel();
});

root.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const daysButton = target?.closest<HTMLElement>("[data-days]");
  if (daysButton) {
    go({ ...route, view: withDays(route.view, Number(daysButton.dataset.days)) }, true);
    return;
  }
  const pick = target?.closest<HTMLElement>("[data-link]");
  if (pick) {
    go({ ...route, linkId: Number(pick.dataset.link), panel: null });
    return;
  }
  switch (target?.closest<HTMLElement>("[data-action]")?.dataset.action) {
    case "retry":
      void loadStats();
      break;
    case "clear":
      clearSelection();
      break;
    case "edit":
      if (route.linkId !== null) go({ ...route, panel: "edit" });
      break;
  }
});

root.addEventListener("change", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.id === "include-bots") {
    go({ ...route, view: withBotsIncluded(route.view, event.target.checked) }, true);
  }
});

// The readout under the chart names the bar under the pointer (or the finger).
function setReadout(slot: Element | null): void {
  const readout = statsRegion.querySelector<HTMLElement>(".chart-readout");
  if (!readout) return;
  readout.textContent = slot?.getAttribute("data-readout") ?? readout.dataset.default ?? "";
  readout.classList.toggle("is-active", slot !== null);
}

statsRegion.addEventListener("pointerover", (event) => {
  const slot = event.target instanceof Element ? event.target.closest(".chart-slot") : null;
  if (slot) setReadout(slot);
});

statsRegion.addEventListener("pointerleave", () => setReadout(null));

// Back and forward, and a fragment typed into the address bar.
const onLocationChange = () => {
  route = parseRoute(window.location.search, window.location.hash);
  render();
};
window.addEventListener("popstate", onLocationChange);
window.addEventListener("hashchange", onLocationChange);

void loadLinks();
render();
