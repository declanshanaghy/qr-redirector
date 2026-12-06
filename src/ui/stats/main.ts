import { SHORT_LINK_HOST } from "../designer/slug";
import "./stats.css";
import type { Link, LinkStats } from "../../shared/contract";
import { api } from "../shared/api";
import { appRoot, linkIdFromLocation } from "../shared/page";
import {
  errorMessage,
  isNotFound,
  MISSING_LINK_MESSAGE,
  notFoundMessage,
  parseViewState,
  renderControls,
  renderLinkHeader,
  renderLoading,
  renderMessage,
  renderPlainHeader,
  renderShell,
  renderStats,
  toStatsQuery,
  type ViewState,
  viewSearch,
  withBotsIncluded,
  withDays,
} from "./view";

// The DOM half of the stats page: fetches, events and swapping in the markup
// that view.ts renders. All decisions about what to show live in view.ts.

// The short-link host, not the host this page happens to be served from: the
// links are only ever scanned at their published address.
const host = SHORT_LINK_HOST;
const root = appRoot();
root.innerHTML = renderShell(host);

function region(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id} element.`);
  return element;
}

const headerRegion = region("link-header");
const controlsRegion = region("controls");
const statsRegion = region("stats");

const linkId = linkIdFromLocation();
let view: ViewState = parseViewState(window.location.search);
let link: Link | null = null;
/** Guards against a slow response overwriting a newer one. */
let latestRequest = 0;

function showStats(stats: LinkStats): void {
  statsRegion.innerHTML = renderStats(stats, { now: Date.now() });
}

function showControls(): void {
  const focused = document.activeElement;
  const focusKey =
    focused instanceof HTMLElement && controlsRegion.contains(focused)
      ? (focused.dataset.days ?? focused.id)
      : null;
  controlsRegion.innerHTML = renderControls(view);
  if (focusKey === null) return;
  const next =
    controlsRegion.querySelector<HTMLElement>(`[data-days="${CSS.escape(focusKey)}"]`) ??
    document.getElementById(focusKey);
  next?.focus();
}

async function loadStats(id: number): Promise<void> {
  const request = ++latestRequest;
  // Keep the previous numbers on screen, dimmed, until the new ones arrive.
  statsRegion.classList.add("is-loading");
  if (statsRegion.childElementCount === 0) statsRegion.innerHTML = renderLoading();
  try {
    const { stats } = await api.getStats(id, toStatsQuery(view));
    if (request !== latestRequest) return;
    showStats(stats);
  } catch (error) {
    if (request !== latestRequest) return;
    statsRegion.innerHTML = renderMessage(errorMessage(error, "the stats"), "error");
  } finally {
    if (request === latestRequest) statsRegion.classList.remove("is-loading");
  }
}

async function loadPage(id: number): Promise<void> {
  headerRegion.innerHTML = renderPlainHeader();
  controlsRegion.innerHTML = "";
  statsRegion.innerHTML = renderLoading();
  try {
    link = (await api.getLink(id)).link;
  } catch (error) {
    link = null;
    statsRegion.innerHTML = isNotFound(error)
      ? renderMessage(notFoundMessage(id))
      : renderMessage(errorMessage(error, "this link"), "error");
    return;
  }
  document.title = `Stats for ${link.slug}: QR Redirector`;
  headerRegion.innerHTML = renderLinkHeader(link, host);
  showControls();
  statsRegion.innerHTML = "";
  await loadStats(id);
}

function applyView(next: ViewState): void {
  if (linkId === null || link === null) return;
  if (next.days === view.days && next.excludeBots === view.excludeBots) return;
  view = next;
  window.history.replaceState(null, "", viewSearch(linkId, view));
  showControls();
  void loadStats(linkId);
}

root.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const daysButton = target?.closest<HTMLElement>("[data-days]");
  if (daysButton) {
    applyView(withDays(view, Number(daysButton.dataset.days)));
    return;
  }
  if (target?.closest('[data-action="retry"]') && linkId !== null) {
    void (link === null ? loadPage(linkId) : loadStats(linkId));
  }
});

root.addEventListener("change", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.id === "include-bots") {
    applyView(withBotsIncluded(view, event.target.checked));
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

if (linkId === null) {
  headerRegion.innerHTML = renderPlainHeader();
  statsRegion.innerHTML = renderMessage(MISSING_LINK_MESSAGE);
} else {
  void loadPage(linkId);
}
