import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-600.css";
import "./designer.css";
import { adminPaths } from "../../shared/contract";
import { appRoot, linkIdFromLocation } from "../shared/page";
import { h } from "./dom";
import { renderEditor } from "./editor";
import { NEW_LINK_HREF, renderList } from "./list";
import { SHORT_LINK_HOST } from "./slug";

// One static page, three views: the link list (/admin/), a new link
// (/admin/#new) and an existing link (/admin/?link=<id>).

const root = appRoot();
const view = h("main", { class: "view" });

root.replaceChildren(
  h(
    "header",
    { class: "site-header" },
    h(
      "div",
      { class: "site-header-inner" },
      h("div", { class: "brand" }, "QR Redirector"),
      h(
        "nav",
        { "aria-label": "Main" },
        h("a", { href: adminPaths.designer(), "data-nav": "links" }, "Links"),
        h("a", { href: NEW_LINK_HREF, "data-nav": "new" }, "New link"),
      ),
      h("div", { class: "host" }, SHORT_LINK_HOST),
    ),
  ),
  view,
);

function markNav(current: "links" | "new"): void {
  for (const item of root.querySelectorAll<HTMLElement>("[data-nav]")) {
    if (item.dataset.nav === current) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
}

function route(): void {
  const linkId = linkIdFromLocation();
  if (linkId !== null) {
    markNav("links");
    void renderEditor(view, linkId);
  } else if (window.location.hash === "#new") {
    markNav("new");
    void renderEditor(view, null);
  } else {
    markNav("links");
    document.title = "Links: QR Redirector";
    renderList(view);
  }
}

window.addEventListener("hashchange", route);
route();
