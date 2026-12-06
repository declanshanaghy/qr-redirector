import { adminPaths, type LinkSummary } from "../../shared/contract";
import { api } from "../shared/api";
import { errorMessage, h, show } from "./dom";
import { savedDesignExport } from "./export";
import { downloadExport, drawableDesign } from "./render";
import { shortLink, shortUrl } from "./slug";

export const NEW_LINK_HREF = `${adminPaths.designer()}#new`;

function formatWhen(timestamp: number | null): string {
  if (timestamp === null) return "Never";
  return new Date(timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Asks before deleting; resolves once the dialog is closed, true if the link was deleted. */
function confirmDelete(link: LinkSummary): Promise<boolean> {
  return new Promise((resolve) => {
    let deleted = false;
    const problem = h("p", { class: "field-error", role: "alert", hidden: true });
    const confirm = h("button", { type: "button", class: "button button-danger" }, "Delete link");
    const cancel = h("button", { type: "button", class: "button" }, "Cancel");
    const dialog = h(
      "dialog",
      { class: "dialog", "aria-labelledby": "delete-title" },
      h("h2", { id: "delete-title" }, `Delete ${shortLink(link.slug)}?`),
      h(
        "p",
        {},
        "Its design and scan history are deleted too, and printed codes stop working. This cannot be undone.",
      ),
      problem,
      h("div", { class: "actions" }, confirm, cancel),
    );
    cancel.addEventListener("click", () => dialog.close());
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      cancel.disabled = true;
      problem.hidden = true;
      try {
        await api.deleteLink(link.id);
        deleted = true;
        dialog.close();
      } catch (error) {
        problem.textContent = `Could not delete the link: ${errorMessage(error)}`;
        problem.hidden = false;
        confirm.disabled = false;
        cancel.disabled = false;
      }
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(deleted);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

/**
 * Downloads the link's code as the designer would export it: its saved design,
 * or the starting design when it was never styled, as a print-sized PNG.
 */
async function downloadCode(link: LinkSummary): Promise<void> {
  const request = savedDesignExport(link.slug, (await api.getDesign(link.id)).design, "png");
  const { options, logo } = await drawableDesign({ options: request.design, logo: request.logo });
  await downloadExport({ ...request, design: options, logo });
}

function linkRow(link: LinkSummary, onDeleted: () => void): HTMLElement {
  const download = h(
    "button",
    {
      type: "button",
      class: "text-button",
      title: `Download the QR code for ${shortLink(link.slug)} as a PNG`,
    },
    "Download",
  );
  const downloadProblem = h("div", { class: "field-error row-error", role: "alert", hidden: true });
  download.addEventListener("click", async () => {
    download.disabled = true;
    download.setAttribute("aria-busy", "true");
    download.textContent = "Preparing…";
    show(downloadProblem, false);
    try {
      await downloadCode(link);
    } catch (error) {
      downloadProblem.textContent = `Could not download the code: ${errorMessage(error)}`;
      show(downloadProblem, true);
    } finally {
      download.textContent = "Download";
      download.removeAttribute("aria-busy");
      download.disabled = false;
    }
  });
  const remove = h("button", { type: "button", class: "text-button text-danger" }, "Delete");
  remove.addEventListener("click", async () => {
    if (await confirmDelete(link)) onDeleted();
  });
  return h(
    "tr",
    {},
    h(
      "td",
      { "data-label": "Short link" },
      h(
        "a",
        { href: shortUrl(link.slug), class: "short-link", target: "_blank", rel: "noreferrer" },
        h("span", { class: "muted" }, shortLink("")),
        h("strong", {}, link.slug),
      ),
    ),
    h(
      "td",
      { "data-label": "Destination", class: "destination" },
      h(
        "a",
        { href: link.destination, title: link.destination, target: "_blank", rel: "noreferrer" },
        link.destination,
      ),
    ),
    h("td", { "data-label": "Scans", class: "numeric" }, link.scanCount.toLocaleString()),
    h("td", { "data-label": "Last scan" }, formatWhen(link.lastScanAt)),
    h(
      "td",
      { class: "row-actions" },
      h("a", { href: adminPaths.designer(link.id), class: "text-button" }, "Edit"),
      h("a", { href: adminPaths.stats(link.id), class: "text-button" }, "Stats"),
      download,
      remove,
      downloadProblem,
    ),
  );
}

/** The link list: every link with its scan numbers and its actions. */
export function renderList(root: HTMLElement): void {
  const body = h("div", { class: "list-body" });
  root.replaceChildren(
    h(
      "div",
      { class: "page" },
      h(
        "div",
        { class: "page-head" },
        h("h1", {}, "Links"),
        h("a", { href: NEW_LINK_HREF, class: "button button-primary" }, "New link"),
      ),
      body,
    ),
  );

  const showLinks = (links: LinkSummary[]) => {
    if (links.length === 0) {
      body.replaceChildren(
        h(
          "section",
          { class: "card empty" },
          h("h2", {}, "No links yet"),
          h("p", {}, "Create a link to get a short URL and a QR code you can style and export."),
          h("a", { href: NEW_LINK_HREF, class: "button button-primary" }, "New link"),
        ),
      );
      return;
    }
    const rows = links.map((link) =>
      linkRow(link, () => showLinks(links.filter((other) => other.id !== link.id))),
    );
    body.replaceChildren(
      h(
        "section",
        { class: "card card-flush" },
        h(
          "table",
          { class: "links" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              h("th", { scope: "col" }, "Short link"),
              h("th", { scope: "col" }, "Destination"),
              h("th", { scope: "col", class: "numeric" }, "Scans"),
              h("th", { scope: "col" }, "Last scan"),
              h("th", { scope: "col" }, h("span", { class: "visually-hidden" }, "Actions")),
            ),
          ),
          h("tbody", {}, ...rows),
        ),
      ),
    );
  };

  const load = async () => {
    body.replaceChildren(h("p", { class: "muted" }, "Loading links…"));
    try {
      showLinks((await api.listLinks()).links);
    } catch (error) {
      const retry = h("button", { type: "button", class: "button" }, "Try again");
      retry.addEventListener("click", load);
      body.replaceChildren(
        h(
          "section",
          { class: "card empty" },
          h("p", { role: "alert" }, `Could not load the links: ${errorMessage(error)}`),
          retry,
        ),
      );
    }
  };
  void load();
}
