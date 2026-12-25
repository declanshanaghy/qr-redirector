import {
  type DesignOptions,
  type Link,
  LOGO_MIME_TYPES,
  type LogoPayload,
  normalizeSlug,
} from "../../shared/contract";
import { ApiError, api } from "../shared/api";
import { designContrast, formatContrast, isLowContrast } from "./contrast";
import {
  applyLogoRule,
  backgroundColor,
  bytesToBase64,
  CAPTION_INPUT_MAX,
  CORNER_CHOICES,
  cornerPreset,
  DEFAULT_GRADIENT_END,
  DOT_CHOICES,
  deserializeDesign,
  type EditableDesign,
  errorCorrectionLabel,
  foregroundColor,
  gradientEnd,
  hasFrame,
  isLogoMimeType,
  LOGO_HINT,
  logoDataUrl,
  logoFileProblem,
  logoNote,
  serializeDesign,
  setBackground,
  setCaption,
  setCornerPreset,
  setDotType,
  setForeground,
  setFrame,
  setGradientEnd,
} from "./design";
import { errorMessage, h, show } from "./dom";
import { type ExportKind, exportRequest } from "./export";
import { effectiveErrorCorrection } from "./qr-options";
import {
  canDecodeImage,
  downloadExport,
  drawableDesign,
  renderComposedSvg,
  svgBlob,
} from "./render";
import {
  destinationMessage,
  randomSlug,
  SHORT_LINK_HOST,
  SLUG_MESSAGES,
  shortLink,
  slugMessage,
} from "./slug";

const WARNING_ICON =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2 21h20L12 3z"></path><path d="M12 10v5"></path><path d="M12 18h.01"></path></svg>';

/** A colour as an `<input type="color">` accepts it: six lower-case hex digits. */
function colorInputValue(color: string): string {
  const digits = color.replace("#", "").toLowerCase();
  const full = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits.slice(0, 6);
  return /^[0-9a-f]{6}$/.test(full) ? `#${full}` : "#000000";
}

interface Segmented<T> {
  element: HTMLElement;
  sync: (current: T | null) => void;
}

/** A row of toggle buttons where one choice is pressed. */
function segmented<T extends string>(
  label: string,
  choices: readonly { value: T; label: string }[],
  onPick: (value: T) => void,
): Segmented<T> {
  const buttons = choices.map((choice) => {
    const button = h(
      "button",
      { type: "button", class: "segment", title: `${label}: ${choice.label}` },
      choice.label,
    );
    button.addEventListener("click", () => onPick(choice.value));
    return { value: choice.value, button };
  });
  return {
    element: h(
      "div",
      { class: "field" },
      h("div", { class: "label" }, label),
      h(
        "div",
        { class: "segments", role: "group", "aria-label": label },
        ...buttons.map((b) => b.button),
      ),
    ),
    sync: (current) => {
      for (const { value, button } of buttons) {
        button.setAttribute("aria-pressed", String(value === current));
      }
    },
  };
}

interface ColorField {
  element: HTMLElement;
  sync: (color: string) => void;
}

function colorField(id: string, label: string, onPick: (color: string) => void): ColorField {
  const input = h("input", { id, type: "color", class: "swatch" });
  const value = h("span", { class: "swatch-value" });
  input.addEventListener("input", () => onPick(input.value));
  return {
    element: h(
      "div",
      { class: "field" },
      h("label", { for: id, class: "label" }, label),
      h("div", { class: "swatch-row" }, input, value),
    ),
    sync: (color) => {
      const shown = colorInputValue(color);
      if (input.value !== shown) input.value = shown;
      value.textContent = shown;
    },
  };
}

/** What the editor tells the panel that hosts it. */
export interface EditorCallbacks {
  /** The link and its design are stored. */
  onSaved: (link: Link) => void;
  /** The owner gave up on the form. */
  onCancel: () => void;
}

/** The create/edit form with its live preview. `link` is null for a new link. */
function buildEditor(
  root: HTMLElement,
  existing: Link | null,
  initial: EditableDesign,
  callbacks: EditorCallbacks,
): void {
  let link = existing;
  let destination = existing?.destination ?? "";
  let destinationTouched = existing !== null;
  let destinationError: string | null = null;
  let slugMode: "random" | "custom" = "random";
  let generatedSlug = randomSlug();
  let customSlug = "";
  let slugTouched = false;
  let slugError: string | null = null;
  let design: DesignOptions = initial.options;
  let logo: LogoPayload | null = initial.logo;
  let logoName: string | null = null;
  let logoError: string | null = null;
  let gradientMemory = gradientEnd(design) ?? DEFAULT_GRADIENT_END;
  let saving = false;

  const currentSlug = () =>
    link ? link.slug : slugMode === "random" ? generatedSlug : normalizeSlug(customSlug);
  const customSlugProblem = () =>
    link === null && slugMode === "custom" ? slugMessage(customSlug) : null;

  const change = (next: DesignOptions) => {
    design = next;
    update();
  };

  // --- Link ---------------------------------------------------------------

  const destinationInput = h("input", {
    id: "dest",
    type: "url",
    class: "input",
    placeholder: "https://",
    autocomplete: "off",
    spellcheck: "false",
  });
  destinationInput.value = destination;
  const destinationProblem = h("div", { class: "field-error", id: "dest-error", hidden: true });
  destinationInput.addEventListener("input", () => {
    destination = destinationInput.value;
    destinationError = null;
    update();
  });
  destinationInput.addEventListener("blur", () => {
    destinationTouched = true;
    update();
  });

  const slugModes = segmented(
    "Slug",
    [
      { value: "random", label: "Random" },
      { value: "custom", label: "Custom" },
    ] as const,
    (mode) => {
      slugMode = mode;
      slugError = null;
      update();
      if (mode === "custom") slugInput.focus();
    },
  );
  const slugReadout = h("strong");
  const regenerate = h(
    "button",
    { type: "button", class: "button", title: "Draw another random slug" },
    "Regenerate",
  );
  regenerate.addEventListener("click", () => {
    generatedSlug = randomSlug();
    slugError = null;
    update();
  });
  const fixedSlug = h(
    "div",
    { class: "inline-row" },
    h(
      "div",
      { class: "readout" },
      h("span", { class: "muted" }, `${SHORT_LINK_HOST}/`),
      slugReadout,
    ),
    regenerate,
  );
  const slugInput = h("input", {
    id: "slug",
    type: "text",
    class: "prefixed-input",
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
  });
  slugInput.addEventListener("input", () => {
    customSlug = slugInput.value.toLowerCase();
    if (slugInput.value !== customSlug) slugInput.value = customSlug;
    slugTouched = true;
    slugError = null;
    update();
  });
  const customSlugRow = h(
    "div",
    { class: "prefixed" },
    h("label", { for: "slug", class: "prefix" }, `${SHORT_LINK_HOST}/`),
    slugInput,
  );
  const slugProblem = h("div", { class: "field-error", hidden: true });
  const slugHint = h(
    "div",
    { class: "hint", hidden: true },
    "The slug is printed into the code, so it cannot be changed.",
  );

  const linkCard = h(
    "section",
    { class: "card" },
    h("h2", {}, "Link"),
    h(
      "div",
      { class: "field" },
      h("label", { for: "dest", class: "label" }, "Destination URL"),
      destinationInput,
      destinationProblem,
    ),
    h(
      "div",
      { class: "field" },
      slugModes.element,
      fixedSlug,
      customSlugRow,
      slugProblem,
      slugHint,
    ),
  );

  // --- Pattern ------------------------------------------------------------

  const dots = segmented(
    "Dots",
    DOT_CHOICES.map((choice) => ({ value: choice.type, label: choice.label })),
    (type) => change(setDotType(design, type)),
  );
  const corners = segmented(
    "Corners",
    CORNER_CHOICES.map((choice) => ({ value: choice.preset, label: choice.label })),
    (preset) => change(setCornerPreset(design, preset)),
  );
  const patternCard = h(
    "section",
    { class: "card" },
    h("h2", {}, "Pattern"),
    dots.element,
    corners.element,
  );

  // --- Colour -------------------------------------------------------------

  const foreground = colorField("fg", "Foreground", (color) =>
    change(setForeground(design, color)),
  );
  const background = colorField("bgc", "Background", (color) =>
    change(setBackground(design, color)),
  );
  const gradientColor = colorField("fg2", "Gradient end", (color) => {
    gradientMemory = color;
    change(setGradientEnd(design, color));
  });
  const gradientToggle = h("input", { type: "checkbox" });
  gradientToggle.addEventListener("change", () =>
    change(setGradientEnd(design, gradientToggle.checked ? gradientMemory : null)),
  );
  const contrastText = h("div");
  const contrastWarning = h("div", { class: "warning", role: "alert", hidden: true });
  contrastWarning.innerHTML = WARNING_ICON;
  contrastWarning.append(contrastText);
  const colourCard = h(
    "section",
    { class: "card" },
    h("h2", {}, "Colour"),
    h("div", { class: "swatches" }, foreground.element, background.element, gradientColor.element),
    h("label", { class: "check" }, gradientToggle, "Gradient foreground"),
    contrastWarning,
  );

  // --- Logo and frame -----------------------------------------------------

  const logoFile = h("input", { type: "file", accept: LOGO_MIME_TYPES.join(","), hidden: true });
  const logoButton = h("button", { type: "button", class: "button" });
  const logoText = h("div", { class: "hint" });
  const logoProblem = h("div", { class: "field-error", role: "alert", hidden: true });
  logoButton.addEventListener("click", () => {
    if (logo === null) {
      logoFile.click();
      return;
    }
    logo = null;
    logoName = null;
    logoError = null;
    change(applyLogoRule(design, false));
  });
  logoFile.addEventListener("change", async () => {
    const file = logoFile.files?.[0];
    logoFile.value = "";
    if (!file) return;
    logoError = logoFileProblem(file);
    if (logoError === null && isLogoMimeType(file.type)) {
      const candidate: LogoPayload = {
        mimeType: file.type,
        data: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
      };
      if (await canDecodeImage(logoDataUrl(candidate))) {
        logo = candidate;
        logoName = file.name;
        design = applyLogoRule(design, true);
      } else {
        logoError = `${file.name} could not be read as an image.`;
      }
    }
    update();
  });

  const frameToggle = h("input", { type: "checkbox" });
  frameToggle.addEventListener("change", () => change(setFrame(design, frameToggle.checked)));
  const captionInput = h("input", {
    id: "cap",
    type: "text",
    class: "input",
    maxlength: CAPTION_INPUT_MAX,
    autocomplete: "off",
  });
  captionInput.addEventListener("input", () => change(setCaption(design, captionInput.value)));
  const captionField = h(
    "div",
    { class: "field" },
    h("label", { for: "cap", class: "label" }, "Caption"),
    captionInput,
  );
  const logoCard = h(
    "section",
    { class: "card card-tight" },
    h("h2", {}, "Logo and frame"),
    h("div", { class: "inline-row" }, logoButton, logoText, logoFile),
    logoProblem,
    h("label", { class: "check" }, frameToggle, "Frame with caption"),
    captionField,
  );

  // --- Save ---------------------------------------------------------------

  const saveButton = h("button", { type: "submit", class: "button button-primary button-large" });
  const cancel = h(
    "button",
    { type: "button", class: "button button-large", title: "Close without saving" },
    "Cancel",
  );
  cancel.addEventListener("click", () => callbacks.onCancel());
  const saveStatus = h("div", { class: "status", role: "status" });

  const setStatus = (text: string, failed = false) => {
    saveStatus.textContent = text;
    saveStatus.classList.toggle("status-error", failed);
  };

  const save = async () => {
    destinationTouched = true;
    slugTouched = true;
    const cleanDestination = destination.trim();
    if (destinationMessage(cleanDestination) !== null || customSlugProblem() !== null) {
      update();
      setStatus("Fix the highlighted fields, then save again.", true);
      return;
    }
    saving = true;
    setStatus("Saving…");
    update();
    try {
      if (link === null) {
        link = (await api.createLink({ destination: cleanDestination, slug: currentSlug() })).link;
        // The link exists from here on, so a failed design save is retried
        // against it instead of creating again.
      } else if (link.destination !== cleanDestination) {
        link = (await api.updateLink(link.id, { destination: cleanDestination })).link;
      }
      destination = link.destination;
      destinationInput.value = destination;
      const saved = (await api.saveDesign(link.id, serializeDesign({ options: design, logo })))
        .design;
      if (saved) {
        // Carry on from what the server stored, so the form shows what a
        // reload would.
        const reloaded = deserializeDesign(saved);
        design = reloaded.options;
        logo = reloaded.logo;
      }
      setStatus("Saved.");
      callbacks.onSaved(link);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : null;
      if (code === "slug_taken" || code === "invalid_slug" || code === "reserved_slug") {
        slugError = SLUG_MESSAGES[code];
        setStatus("The link was not saved.", true);
      } else if (code === "invalid_destination") {
        destinationError = errorMessage(error);
        setStatus("The link was not saved.", true);
      } else {
        setStatus(`Could not save: ${errorMessage(error)}`, true);
      }
    } finally {
      saving = false;
      update();
    }
  };

  const form = h(
    "form",
    { class: "form", novalidate: true },
    linkCard,
    patternCard,
    colourCard,
    logoCard,
    h("div", { class: "actions" }, saveButton, cancel),
    saveStatus,
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!saving) void save();
  });

  // --- Preview ------------------------------------------------------------

  const image = h("img", { class: "code", alt: "QR code preview" });
  const previewNote = h("div", { class: "hint", hidden: true });
  const eccValue = h("span", { class: "meta-value" });
  const contrastValue = h("span", { class: "meta-value" });
  const exportSvg = h(
    "button",
    {
      type: "button",
      class: "button",
      title: "Download this code as an SVG, for print at any size",
    },
    "Export SVG",
  );
  const exportPng = h(
    "button",
    { type: "button", class: "button", title: "Download this code as a print-sized PNG" },
    "Export PNG",
  );
  const exportStatus = h("div", { class: "field-error", role: "alert", hidden: true });
  const footnote = h("div", { class: "footnote" });

  const aside = h(
    "aside",
    { class: "card preview" },
    h("h2", {}, "Preview"),
    h("div", { class: "code-holder" }, image),
    previewNote,
    h(
      "div",
      { class: "meta" },
      h("div", {}, h("span", { class: "muted" }, "Error correction"), eccValue),
      h("div", {}, h("span", { class: "muted" }, "Contrast"), contrastValue),
    ),
    h("div", { class: "exports" }, exportSvg, exportPng),
    exportStatus,
    footnote,
  );

  let rendering = false;
  let stale = false;
  let previewUrl: string | null = null;

  const previewable = () => link !== null || customSlugProblem() === null;

  const drawPreview = async () => {
    if (!previewable()) return;
    try {
      const composed = await renderComposedSvg({ design, slug: currentSlug(), logo });
      const url = URL.createObjectURL(svgBlob(composed));
      image.width = composed.width;
      image.height = composed.height;
      image.src = url;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = url;
      show(exportStatus, false);
    } catch (error) {
      exportStatus.textContent = `Could not draw the code: ${errorMessage(error)}`;
      show(exportStatus, true);
    }
  };

  /** Redraws the preview; changes arriving mid-draw trigger one more draw. */
  const refreshPreview = async () => {
    stale = true;
    if (rendering) return;
    rendering = true;
    while (stale) {
      stale = false;
      await drawPreview();
    }
    rendering = false;
  };

  const exportAs = async (kind: ExportKind) => {
    show(exportStatus, false);
    try {
      await downloadExport(exportRequest({ design, slug: currentSlug(), logo }, kind));
    } catch (error) {
      exportStatus.textContent = `Could not export: ${errorMessage(error)}`;
      show(exportStatus, true);
    }
  };
  exportSvg.addEventListener("click", () => void exportAs("svg"));
  exportPng.addEventListener("click", () => void exportAs("png"));

  // --- Sync ---------------------------------------------------------------

  function update(): void {
    const editing = link !== null;
    const destinationShown =
      destinationError ?? (destinationTouched ? destinationMessage(destination) : null);
    destinationProblem.textContent = destinationShown ?? "";
    show(destinationProblem, destinationShown !== null);
    destinationInput.setAttribute("aria-invalid", String(destinationShown !== null));

    show(slugModes.element, !editing);
    slugModes.sync(slugMode);
    show(fixedSlug, editing || slugMode === "random");
    show(regenerate, !editing);
    show(customSlugRow, !editing && slugMode === "custom");
    show(slugHint, editing);
    slugReadout.textContent = editing || slugMode === "random" ? currentSlug() : "";
    const slugShown = slugError ?? (slugTouched ? customSlugProblem() : null);
    slugProblem.textContent = slugShown ?? "";
    show(slugProblem, slugShown !== null);

    dots.sync(design.dots.type);
    corners.sync(cornerPreset(design));

    const end = gradientEnd(design);
    foreground.sync(foregroundColor(design));
    background.sync(backgroundColor(design));
    gradientColor.sync(end ?? gradientMemory);
    show(gradientColor.element, end !== null);
    gradientToggle.checked = end !== null;

    const contrast = designContrast(design);
    contrastValue.textContent = `${formatContrast(contrast)}:1`;
    contrastText.textContent = `Contrast is ${formatContrast(contrast)}:1. Codes below 4:1 may not scan reliably. Darken the foreground or lighten the background.`;
    show(contrastWarning, isLowContrast(contrast));

    logoButton.textContent = logo ? "Remove logo" : "Upload logo";
    logoButton.title = logo
      ? "Take the logo out of the code"
      : "Choose an image for the centre of the code";
    logoText.textContent = logo ? logoNote(logo, logoName) : LOGO_HINT;
    logoProblem.textContent = logoError ?? "";
    show(logoProblem, logoError !== null);
    eccValue.textContent = errorCorrectionLabel(
      effectiveErrorCorrection(design, logo !== null),
      logo !== null,
    );

    frameToggle.checked = hasFrame(design);
    show(captionField, hasFrame(design));
    if (captionInput.value !== design.frame.caption) captionInput.value = design.frame.caption;

    saveButton.textContent = editing ? "Save changes" : "Save link";
    saveButton.title = editing
      ? "Save the link and its design, then go back to the list"
      : "Create the link, then go back to the list";
    saveButton.disabled = saving;

    const canPreview = previewable();
    image.classList.toggle("code-stale", !canPreview);
    previewNote.textContent = canPreview ? "" : "Enter a valid slug to see the code.";
    show(previewNote, !canPreview);
    exportSvg.disabled = !canPreview;
    exportPng.disabled = !canPreview;
    const printed = hasFrame(design) ? ", printed under it" : "";
    footnote.textContent = editing
      ? `The code scans to ${shortLink(currentSlug())}${printed}. Exports match this preview.`
      : `The code scans to its short URL${printed}, which starts working once the link is saved. Exports match this preview.`;

    void refreshPreview();
  }

  root.replaceChildren(h("div", { class: "editor" }, form, aside));
  update();
}

/** Opens the editor: for a new link, or for an existing one loaded from the API. */
export async function renderEditor(
  root: HTMLElement,
  linkId: number | null,
  callbacks: EditorCallbacks,
): Promise<void> {
  if (linkId === null) {
    buildEditor(root, null, deserializeDesign(null), callbacks);
    return;
  }
  const loading = h("p", { class: "muted editor-note" }, "Loading link…");
  root.replaceChildren(loading);
  try {
    const [{ link }, { design }] = await Promise.all([api.getLink(linkId), api.getDesign(linkId)]);
    // An undecodable logo would stall the QR renderer; open without it.
    const initial = await drawableDesign(deserializeDesign(design));
    // The panel may have moved on to another link while this one loaded.
    if (!loading.isConnected) return;
    buildEditor(root, link, initial, callbacks);
  } catch (error) {
    if (!loading.isConnected) return;
    const close = h(
      "button",
      { type: "button", class: "button", title: "Close the panel" },
      "Close",
    );
    close.addEventListener("click", () => callbacks.onCancel());
    root.replaceChildren(
      h(
        "div",
        { class: "editor" },
        h(
          "section",
          { class: "card card-start" },
          h("p", { role: "alert" }, `Could not load the link: ${errorMessage(error)}`),
          close,
        ),
      ),
    );
  }
}
