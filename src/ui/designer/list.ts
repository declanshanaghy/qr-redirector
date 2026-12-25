import type { LinkSummary } from "../../shared/contract";
import { api } from "../shared/api";
import { errorMessage, h, show } from "./dom";
import { savedDesignExport } from "./export";
import { icon } from "./icons";
import { downloadExport, drawableDesign } from "./render";
import { shortLink } from "./slug";

/** What the list asks of the app that hosts it. */
export interface ListHandlers {
  /** A row was picked: show that link's stats, or every link's if it already was. */
  onSelect: (link: LinkSummary) => void;
  onEdit: (link: LinkSummary) => void;
  onNew: () => void;
  onDeleted: (link: LinkSummary) => void;
  onRetry: () => void;
}

/** The link list as the app drives it. */
export interface LinkList {
  showLoading: () => void;
  showLinks: (links: readonly LinkSummary[]) => void;
  showError: (error: unknown) => void;
  /** Marks one row as the selected link, or none. */
  select: (linkId: number | null) => void;
}

function formatWhen(timestamp: number | null): string {
  if (timestamp === null) return "Never";
  return new Date(timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Asks before deleting; resolves once the dialog is closed, true if the link was deleted. */
function confirmDelete(link: LinkSummary): Promise<boolean> {
  return new Promise((resolve) => {
    let deleted = false;
    const problem = h("p", { class: "field-error", role: "alert", hidden: true });
    const confirm = h(
      "button",
      {
        type: "button",
        class: "button button-danger",
        title: `Delete ${shortLink(link.slug)} for good`,
      },
      "Delete link",
    );
    const cancel = h(
      "button",
      { type: "button", class: "button", title: "Keep the link" },
      "Cancel",
    );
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

function linkRow(link: LinkSummary, handlers: ListHandlers): HTMLElement {
  const select = h(
    "button",
    {
      type: "button",
      class: "row-select",
      "aria-pressed": "false",
      title: `Show the stats for ${shortLink(link.slug)}`,
    },
    h("span", { class: "muted" }, shortLink("")),
    h("strong", {}, link.slug),
  );
  select.addEventListener("click", () => handlers.onSelect(link));
  const name = shortLink(link.slug);
  const editLabel = `Edit ${name}`;
  const edit = h(
    "button",
    { type: "button", class: "icon-button", title: editLabel, "aria-label": editLabel },
    icon("edit"),
  );
  edit.addEventListener("click", () => handlers.onEdit(link));
  const downloadLabel = `Download the QR code for ${name} as a PNG`;
  const download = h(
    "button",
    { type: "button", class: "icon-button", title: downloadLabel, "aria-label": downloadLabel },
    icon("download"),
  );
  const downloadProblem = h("div", { class: "field-error row-error", role: "alert", hidden: true });
  download.addEventListener("click", async () => {
    download.disabled = true;
    download.setAttribute("aria-busy", "true");
    download.title = `Preparing the QR code for ${name}…`;
    show(downloadProblem, false);
    try {
      await downloadCode(link);
    } catch (error) {
      downloadProblem.textContent = `Could not download the code: ${errorMessage(error)}`;
      show(downloadProblem, true);
    } finally {
      download.title = downloadLabel;
      download.removeAttribute("aria-busy");
      download.disabled = false;
    }
  });
  const removeLabel = `Delete ${name}`;
  const remove = h(
    "button",
    {
      type: "button",
      class: "icon-button icon-danger",
      title: removeLabel,
      "aria-label": removeLabel,
    },
    icon("delete"),
  );
  remove.addEventListener("click", async () => {
    if (await confirmDelete(link)) handlers.onDeleted(link);
  });
  const row = h(
    "tr",
    { "data-link-id": link.id },
    h("td", { "data-label": "Short link" }, select),
    h(
      "td",
      { "data-label": "Destination", class: "destination" },
      h(
        "a",
        {
          href: link.destination,
          title: `Open ${link.destination} in a new tab`,
          target: "_blank",
          rel: "noreferrer",
        },
        link.destination,
      ),
    ),
    h("td", { "data-label": "Scans", class: "numeric" }, link.scanCount.toLocaleString()),
    h("td", { "data-label": "Last scan" }, formatWhen(link.lastScanAt)),
    h("td", { class: "row-actions" }, edit, download, remove, downloadProblem),
  );
  // The whole row is a target for the pointer; the button is the one for keys.
  row.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a, button")) return;
    handlers.onSelect(link);
  });
  return row;
}

/** The link list: every link with its scan numbers and its actions. */
export function createList(body: HTMLElement, handlers: ListHandlers): LinkList {
  let selected: number | null = null;

  const mark = () => {
    for (const row of body.querySelectorAll<HTMLElement>("tr[data-link-id]")) {
      const on = Number(row.dataset.linkId) === selected;
      row.classList.toggle("is-selected", on);
      row.querySelector(".row-select")?.setAttribute("aria-pressed", String(on));
    }
  };

  return {
    showLoading: () => body.replaceChildren(h("p", { class: "muted" }, "Loading links…")),
    showError: (error) => {
      const retry = h(
        "button",
        { type: "button", class: "button", title: "Load the links again" },
        "Try again",
      );
      retry.addEventListener("click", () => handlers.onRetry());
      body.replaceChildren(
        h(
          "section",
          { class: "card card-start" },
          h("p", { role: "alert" }, `Could not load the links: ${errorMessage(error)}`),
          retry,
        ),
      );
    },
    showLinks: (links) => {
      if (links.length === 0) {
        const create = h(
          "button",
          {
            type: "button",
            class: "button button-primary",
            title: "Create a link and its QR code",
          },
          "New link",
        );
        create.addEventListener("click", () => handlers.onNew());
        body.replaceChildren(
          h(
            "section",
            { class: "card card-start" },
            h("h2", {}, "No links yet"),
            h("p", {}, "Create a link to get a short URL and a QR code you can style and export."),
            create,
          ),
        );
        return;
      }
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
            h("tbody", {}, ...links.map((link) => linkRow(link, handlers))),
          ),
        ),
      );
      mark();
    },
    select: (linkId) => {
      selected = linkId;
      mark();
    },
  };
}
