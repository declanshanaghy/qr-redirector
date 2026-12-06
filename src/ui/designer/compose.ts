import type { DesignOptions } from "../../shared/contract";
import { backgroundColor, foregroundColor, hasFrame, visibleCaption } from "./design";
import { shortLink } from "./slug";

// The QR library draws only the code. Everything around it (the background
// tile with its quiet zone, the frame, the caption and the short link line) is
// composed here as one SVG string. The preview shows that string and both
// exports are made from it, so what is seen is what is exported.
//
// All lengths are in the SVG's own units; one unit is one CSS pixel in the
// preview, and exports scale the whole drawing.

/** Modules of clear space the QR standard asks for around a code. */
export const QUIET_ZONE_MODULES = 4;

/** The tile holding the code and its quiet zone is drawn as close to this as whole modules allow. */
export const TARGET_TILE_SIZE = 290;

/**
 * Units per module. A whole number, so every module edge lands on a whole
 * unit: drawn at any whole-number scale, neighbouring modules then meet on a
 * pixel boundary and no hairline shows between them.
 */
export function moduleUnits(moduleCount: number): number {
  return Math.max(1, Math.round(TARGET_TILE_SIZE / (moduleCount + QUIET_ZONE_MODULES * 2)));
}

/** Side of the square tile holding a code of `moduleCount` modules and its quiet zone. */
export function tileSize(moduleCount: number): number {
  return (moduleCount + QUIET_ZONE_MODULES * 2) * moduleUnits(moduleCount);
}

export const CAPTION_FONT_FAMILY = "Space Grotesk";
export const CAPTION_FONT_WEIGHT = 600;
export const LINK_FONT_FAMILY = "Inter";
export const LINK_FONT_WEIGHT = 500;

const FALLBACK_FONTS = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

const FRAME_PADDING = 14;
const FRAME_PADDING_BOTTOM = 14;
const FRAME_RADIUS = 18;
const TILE_RADIUS = 8;
const GAP = 10;
const BARE_PADDING_BOTTOM = 12;
const TEXT_SIDE_PADDING = 10;

const CAPTION = { size: 22, lineHeight: 28, baseline: 21, glyphWidth: 0.62 };
const LINK = { size: 13, lineHeight: 17, baseline: 13, glyphWidth: 0.58 };

/** A font to embed, so text renders the same wherever the SVG is opened or rasterised. */
export interface EmbeddedFont {
  family: string;
  weight: number;
  /** A `data:font/woff2;base64,...` URL. */
  dataUrl: string;
}

export function fontFaceCss(fonts: readonly EmbeddedFont[]): string {
  return fonts
    .map(
      (font) =>
        `@font-face{font-family:'${font.family}';font-style:normal;font-weight:${font.weight};src:url(${font.dataUrl}) format('woff2');}`,
    )
    .join("");
}

export interface ComposeInput {
  /** The QR library's SVG for the code alone: transparent, quiet zone included. */
  qrSvg: string;
  /** Modules per side of the code, without the quiet zone. */
  moduleCount: number;
  design: DesignOptions;
  slug: string;
  /** `@font-face` rules to embed. Without them the text uses installed fonts. */
  fontCss?: string;
  /** Pixels per unit in the output: a whole number, 1 by default. */
  pixelScale?: number;
}

export interface ComposedSvg {
  svg: string;
  /** Size in the drawing's own units. */
  width: number;
  height: number;
  /** Size the SVG declares, in pixels. */
  pixelWidth: number;
  pixelHeight: number;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Re-roots a standalone SVG document as a nested `<svg>` placed at (x, y) and
 * scaled to `size`, keeping its viewBox so its contents scale with it.
 */
export function nestSvg(svg: string, x: number, y: number, size: number): string {
  const body = svg.replace(/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!DOCTYPE[^>]*>\s*)?/i, "");
  const root = /^<svg\b([^>]*)>/.exec(body);
  if (!root) throw new Error("The QR renderer did not return an SVG document.");
  const attributes = root[1] ?? "";
  const read = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)?.[1];
  let kept = attributes.replace(/\s(?:width|height|x|y)="[^"]*"/g, "");
  if (read("viewBox") === undefined) {
    const width = Number.parseFloat(read("width") ?? "");
    const height = Number.parseFloat(read("height") ?? "");
    if (!(width > 0 && height > 0)) throw new Error("The QR renderer's SVG has no size.");
    kept += ` viewBox="0 0 ${width} ${height}"`;
  }
  return `<svg${kept} x="${x}" y="${y}" width="${size}" height="${size}">${body.slice(root[0].length)}`;
}

interface TextLine {
  text: string;
  family: string;
  weight: number;
  metrics: { size: number; glyphWidth: number };
  fill: string;
  centre: number;
  baseline: number;
  maxWidth: number;
}

/**
 * One centred line of text, drawn exactly as given. There is no DOM here to
 * measure with, so the width is estimated from the character count; a line
 * that would overflow is drawn smaller and pinned to the available width.
 */
function textLine(line: TextLine): string {
  const { metrics } = line;
  const estimated = Array.from(line.text).length * metrics.size * metrics.glyphWidth;
  const shrink = estimated > line.maxWidth ? line.maxWidth / estimated : 1;
  const size = Math.round(metrics.size * shrink * 100) / 100;
  const fit = shrink < 1 ? ` textLength="${line.maxWidth}" lengthAdjust="spacingAndGlyphs"` : "";
  return (
    `<text x="${line.centre}" y="${line.baseline}" text-anchor="middle"` +
    ` font-family="'${line.family}', ${FALLBACK_FONTS}" font-weight="${line.weight}"` +
    ` font-size="${size}" fill="${escapeXml(line.fill)}"${fit}>${escapeXml(line.text)}</text>`
  );
}

/**
 * Composes the finished code. The short link line is always part of it:
 * directly under the caption when the frame is on, and directly under the code
 * on the background colour when the frame is off.
 */
export function composeSvg(input: ComposeInput): ComposedSvg {
  const { design, slug } = input;
  const framed = hasFrame(design);
  const caption = framed ? visibleCaption(design) : "";
  const background = backgroundColor(design);
  const link = shortLink(slug);

  const tile = tileSize(input.moduleCount);
  const inset = framed ? FRAME_PADDING : 0;
  const width = tile + inset * 2;
  const centre = width / 2;
  const textWidth = width - TEXT_SIDE_PADDING * 2;
  const parts: string[] = [];
  let y = inset + tile + GAP;

  parts.push(nestSvg(input.qrSvg, inset, inset, tile));

  if (caption !== "") {
    parts.push(
      textLine({
        text: caption,
        family: CAPTION_FONT_FAMILY,
        weight: CAPTION_FONT_WEIGHT,
        metrics: CAPTION,
        fill: design.frame.textColor,
        centre,
        baseline: y + CAPTION.baseline,
        maxWidth: textWidth,
      }),
    );
    y += CAPTION.lineHeight + GAP;
  }

  parts.push(
    textLine({
      text: link,
      family: LINK_FONT_FAMILY,
      weight: LINK_FONT_WEIGHT,
      metrics: LINK,
      fill: framed ? design.frame.textColor : foregroundColor(design),
      centre,
      baseline: y + LINK.baseline,
      maxWidth: textWidth,
    }),
  );
  const height = y + LINK.lineHeight + (framed ? FRAME_PADDING_BOTTOM : BARE_PADDING_BOTTOM);

  const backdrop = framed
    ? `<rect width="${width}" height="${height}" rx="${FRAME_RADIUS}" fill="${escapeXml(design.frame.color)}"/>` +
      `<rect x="${inset}" y="${inset}" width="${tile}" height="${tile}" rx="${TILE_RADIUS}" fill="${escapeXml(background)}"/>`
    : `<rect width="${width}" height="${height}" rx="${FRAME_RADIUS}" fill="${escapeXml(background)}"/>`;

  const pixelScale = Math.max(1, Math.round(input.pixelScale ?? 1));
  const pixelWidth = width * pixelScale;
  const pixelHeight = height * pixelScale;
  const style = input.fontCss ? `<style>${input.fontCss}</style>` : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"` +
    ` width="${pixelWidth}" height="${pixelHeight}" viewBox="0 0 ${width} ${height}"` +
    ` role="img" aria-label="${escapeXml(`QR code for ${link}`)}">` +
    `<title>${escapeXml(`QR code for ${link}`)}</title>${style}` +
    `${backdrop}${parts.join("")}</svg>`;
  return { svg, width, height, pixelWidth, pixelHeight };
}
