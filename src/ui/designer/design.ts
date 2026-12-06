import {
  CAPTION_MAX_LENGTH,
  CORNER_DOT_TYPES,
  CORNER_SQUARE_TYPES,
  type CornerDotType,
  type CornerSquareType,
  DEFAULT_DESIGN_OPTIONS,
  DESIGN_OPTIONS_VERSION,
  type Design,
  type DesignOptions,
  DOT_TYPES,
  type DotType,
  ERROR_CORRECTION_LEVELS,
  type ErrorCorrectionLevel,
  type Fill,
  FRAME_STYLES,
  type GradientStop,
  HEX_COLOR_PATTERN,
  LOGO_ERROR_CORRECTION_LEVEL,
  LOGO_MAX_BYTES,
  LOGO_MIME_TYPES,
  type LogoMimeType,
  type LogoPayload,
  type SaveDesignRequest,
} from "../../shared/contract";

// The designer edits the contract's DesignOptions directly, through the pure
// helpers below. There is no second "form model" to translate to and from, so
// a design loaded from the API and saved again is the same object.

/** Longest caption the form lets you type; it has to fit under the code. */
export const CAPTION_INPUT_MAX = Math.min(24, CAPTION_MAX_LENGTH);

/** Direction of the foreground gradient: top left to bottom right. */
export const GRADIENT_ROTATION = Math.PI / 4;

/** The gradient end colour offered when a gradient is first switched on. */
export const DEFAULT_GRADIENT_END = "#1f4fd8";

/** The dot patterns offered in the form. */
export const DOT_CHOICES: readonly { type: DotType; label: string }[] = [
  { type: "square", label: "Square" },
  { type: "rounded", label: "Rounded" },
  { type: "dots", label: "Dots" },
  { type: "classy", label: "Classy" },
];

export type CornerPreset = "square" | "rounded" | "dot";

const CORNER_PRESETS: Record<CornerPreset, { square: CornerSquareType; dot: CornerDotType }> = {
  square: { square: "square", dot: "square" },
  rounded: { square: "extra-rounded", dot: "rounded" },
  dot: { square: "dot", dot: "dot" },
};

/** The corner patterns offered in the form. */
export const CORNER_CHOICES: readonly { preset: CornerPreset; label: string }[] = [
  { preset: "square", label: "Square" },
  { preset: "rounded", label: "Rounded" },
  { preset: "dot", label: "Dot" },
];

/** The design a new link starts from. */
export const STARTING_DESIGN: DesignOptions = {
  ...DEFAULT_DESIGN_OPTIONS,
  dots: { type: "rounded", fill: { kind: "solid", color: "#14171f" } },
  cornerSquares: { type: CORNER_PRESETS.rounded.square, fill: null },
  cornerDots: { type: CORNER_PRESETS.rounded.dot, fill: null },
  background: { kind: "solid", color: "#ffffff" },
  frame: {
    style: "caption-below",
    caption: DEFAULT_DESIGN_OPTIONS.frame.caption,
    color: "#14171f",
    textColor: "#ffffff",
  },
};

// ---------------------------------------------------------------------------
// Reading a design
// ---------------------------------------------------------------------------

/** The colour that stands for a fill where only one colour can be used. */
export function fillColor(fill: Fill): string {
  return fill.kind === "solid" ? fill.color : (fill.stops[0]?.color ?? "#000000");
}

export function foregroundColor(design: DesignOptions): string {
  return fillColor(design.dots.fill);
}

export function backgroundColor(design: DesignOptions): string {
  return fillColor(design.background);
}

/** The gradient's end colour, or null when the foreground is a solid colour. */
export function gradientEnd(design: DesignOptions): string | null {
  const fill = design.dots.fill;
  return fill.kind === "gradient" ? (fill.stops.at(-1)?.color ?? null) : null;
}

export function hasFrame(design: DesignOptions): boolean {
  return design.frame.style !== "none";
}

/** The caption to draw, exactly as typed, or "" when the design shows none. */
export function visibleCaption(design: DesignOptions): string {
  const { style, caption } = design.frame;
  return style === "caption-below" || style === "caption-above" ? caption.trim() : "";
}

/** The form's corner choice, or null for a combination the form does not offer. */
export function cornerPreset(design: DesignOptions): CornerPreset | null {
  for (const { preset } of CORNER_CHOICES) {
    const types = CORNER_PRESETS[preset];
    if (design.cornerSquares.type === types.square && design.cornerDots.type === types.dot) {
      return preset;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Changing a design (each returns a new object)
// ---------------------------------------------------------------------------

export function setDotType(design: DesignOptions, type: DotType): DesignOptions {
  return { ...design, dots: { ...design.dots, type } };
}

export function setCornerPreset(design: DesignOptions, preset: CornerPreset): DesignOptions {
  const types = CORNER_PRESETS[preset];
  return {
    ...design,
    cornerSquares: { ...design.cornerSquares, type: types.square },
    cornerDots: { ...design.cornerDots, type: types.dot },
  };
}

function gradientFill(start: string, end: string): Fill {
  return {
    kind: "gradient",
    type: "linear",
    rotation: GRADIENT_ROTATION,
    stops: [
      { offset: 0, color: start },
      { offset: 1, color: end },
    ],
  };
}

/** Sets the foreground colour. The frame is drawn in it, so it follows. */
export function setForeground(design: DesignOptions, color: string): DesignOptions {
  const end = gradientEnd(design);
  const fill: Fill = end === null ? { kind: "solid", color } : gradientFill(color, end);
  return {
    ...design,
    dots: { ...design.dots, fill },
    frame: { ...design.frame, color },
  };
}

/** Turns the foreground gradient on (with its end colour) or off (null). */
export function setGradientEnd(design: DesignOptions, end: string | null): DesignOptions {
  const start = foregroundColor(design);
  const fill: Fill = end === null ? { kind: "solid", color: start } : gradientFill(start, end);
  return { ...design, dots: { ...design.dots, fill } };
}

/** Sets the background colour. Text on the frame is drawn in it, so it follows. */
export function setBackground(design: DesignOptions, color: string): DesignOptions {
  return {
    ...design,
    background: { kind: "solid", color },
    frame: { ...design.frame, textColor: color },
  };
}

export function setFrame(design: DesignOptions, on: boolean): DesignOptions {
  return { ...design, frame: { ...design.frame, style: on ? "caption-below" : "none" } };
}

/** Stores the caption exactly as typed: no trimming and no change of case. */
export function setCaption(design: DesignOptions, caption: string): DesignOptions {
  return { ...design, frame: { ...design.frame, caption } };
}

/**
 * Error correction follows the logo: the highest level while there is one,
 * since it hides modules, and the default level again once it is removed.
 */
export function applyLogoRule(design: DesignOptions, hasLogo: boolean): DesignOptions {
  const errorCorrection = hasLogo
    ? LOGO_ERROR_CORRECTION_LEVEL
    : DEFAULT_DESIGN_OPTIONS.errorCorrection;
  return design.errorCorrection === errorCorrection ? design : { ...design, errorCorrection };
}

const ERROR_CORRECTION_PERCENT: Record<ErrorCorrectionLevel, number> = {
  L: 7,
  M: 15,
  Q: 25,
  H: 30,
};

/** The error correction line of the preview panel. */
export function errorCorrectionLabel(level: ErrorCorrectionLevel, hasLogo: boolean): string {
  const label = `${level} (${ERROR_CORRECTION_PERCENT[level]}%)`;
  return hasLogo ? `${label}, raised for the logo` : label;
}

// ---------------------------------------------------------------------------
// Saving and loading
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function color(value: unknown, fallback: string): string {
  return typeof value === "string" && HEX_COLOR_PATTERN.test(value) ? value : fallback;
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback;
}

function readFill(value: unknown, fallback: Fill): Fill {
  if (!isRecord(value)) return fallback;
  if (value.kind === "solid" && typeof value.color === "string") {
    return HEX_COLOR_PATTERN.test(value.color) ? { kind: "solid", color: value.color } : fallback;
  }
  if (value.kind === "gradient" && Array.isArray(value.stops)) {
    const stops: GradientStop[] = [];
    for (const stop of value.stops) {
      if (!isRecord(stop) || typeof stop.color !== "string") return fallback;
      if (!HEX_COLOR_PATTERN.test(stop.color)) return fallback;
      stops.push({ offset: finite(stop.offset, 0, 0, 1), color: stop.color });
    }
    if (stops.length < 2) return fallback;
    return {
      kind: "gradient",
      type: oneOf(["linear", "radial"] as const, value.type, "linear"),
      rotation: finite(value.rotation, 0, -100, 100),
      stops,
    };
  }
  return fallback;
}

function readOptionalFill(value: unknown): Fill | null {
  if (value === null || value === undefined) return null;
  const marker: Fill = { kind: "solid", color: "" };
  const fill = readFill(value, marker);
  return fill === marker ? null : fill;
}

/**
 * Reads design options from the API. A well-formed design comes back equal to
 * what went in; anything missing or unrecognised falls back to the default for
 * that one field, so an older or hand-edited row still opens.
 */
export function parseDesignOptions(input: unknown): DesignOptions {
  const d = DEFAULT_DESIGN_OPTIONS;
  const source = isRecord(input) ? input : {};
  const dots = isRecord(source.dots) ? source.dots : {};
  const cornerSquares = isRecord(source.cornerSquares) ? source.cornerSquares : {};
  const cornerDots = isRecord(source.cornerDots) ? source.cornerDots : {};
  const logo = isRecord(source.logo) ? source.logo : {};
  const frame = isRecord(source.frame) ? source.frame : {};
  return {
    version: DESIGN_OPTIONS_VERSION,
    dots: {
      type: oneOf(DOT_TYPES, dots.type, d.dots.type),
      fill: readFill(dots.fill, d.dots.fill),
    },
    cornerSquares: {
      type: oneOf(CORNER_SQUARE_TYPES, cornerSquares.type, d.cornerSquares.type),
      fill: readOptionalFill(cornerSquares.fill),
    },
    cornerDots: {
      type: oneOf(CORNER_DOT_TYPES, cornerDots.type, d.cornerDots.type),
      fill: readOptionalFill(cornerDots.fill),
    },
    background: readFill(source.background, d.background),
    errorCorrection: oneOf(ERROR_CORRECTION_LEVELS, source.errorCorrection, d.errorCorrection),
    margin: finite(source.margin, d.margin, 0, 1000),
    logo: {
      scale: finite(logo.scale, d.logo.scale, 0.1, 0.5),
      margin: finite(logo.margin, d.logo.margin, 0, 100),
      hideBackgroundDots:
        typeof logo.hideBackgroundDots === "boolean"
          ? logo.hideBackgroundDots
          : d.logo.hideBackgroundDots,
    },
    frame: {
      style: oneOf(FRAME_STYLES, frame.style, d.frame.style),
      caption:
        typeof frame.caption === "string"
          ? frame.caption.slice(0, CAPTION_MAX_LENGTH)
          : d.frame.caption,
      color: color(frame.color, d.frame.color),
      textColor: color(frame.textColor, d.frame.textColor),
    },
  };
}

/** What the editor holds for a design: the options and the logo, if any. */
export interface EditableDesign {
  options: DesignOptions;
  logo: LogoPayload | null;
}

/** The request that saves a design. A logo always travels with the highest error correction. */
export function serializeDesign(design: EditableDesign): SaveDesignRequest {
  return {
    options: design.logo ? applyLogoRule(design.options, true) : design.options,
    logo: design.logo,
  };
}

/** The editable form of a design from the API; a link never styled gets the starting design. */
export function deserializeDesign(design: Design | null): EditableDesign {
  if (design === null) return { options: STARTING_DESIGN, logo: null };
  const logo = isLogoPayload(design.logo) ? design.logo : null;
  const options = parseDesignOptions(design.options);
  return { options: logo ? applyLogoRule(options, true) : options, logo };
}

// ---------------------------------------------------------------------------
// Logos
// ---------------------------------------------------------------------------

export function isLogoMimeType(type: string): type is LogoMimeType {
  return (LOGO_MIME_TYPES as readonly string[]).includes(type);
}

function isLogoPayload(value: unknown): value is LogoPayload {
  return (
    isRecord(value) &&
    typeof value.mimeType === "string" &&
    isLogoMimeType(value.mimeType) &&
    typeof value.data === "string" &&
    value.data.length > 0
  );
}

/** Kilobytes as shown in the UI, e.g. "48 KB". */
export function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const LOGO_HINT = `PNG, JPEG, WebP or SVG, up to ${formatKb(LOGO_MAX_BYTES)}`;

/** Why a chosen file cannot be the logo, or null when it can. */
export function logoFileProblem(file: { name: string; type: string; size: number }): string | null {
  if (!isLogoMimeType(file.type)) {
    return `${file.name} is not a supported image. Use a PNG, JPEG, WebP or SVG file.`;
  }
  if (file.size > LOGO_MAX_BYTES) {
    return `${file.name} is ${formatKb(file.size)}. Logos can be at most ${formatKb(LOGO_MAX_BYTES)}.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

/** The note beside the logo button while a logo is set. */
export function logoNote(logo: LogoPayload, name: string | null): string {
  const size = formatKb(base64ByteLength(logo.data));
  return `${name ?? "Logo"}, ${size} of ${formatKb(LOGO_MAX_BYTES)} allowed`;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Decoded size of standard base64, without decoding it. */
export function base64ByteLength(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

export function logoDataUrl(logo: LogoPayload): string {
  return `data:${logo.mimeType};base64,${logo.data}`;
}
