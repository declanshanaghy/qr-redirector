import type { Design, DesignOptions, LogoPayload } from "../../shared/contract";
import { type ComposedSvg, type ComposeInput, composeSvg } from "./compose";
import { deserializeDesign } from "./design";

// What an export is, worked out without a browser: which design and logo go
// into the code, how large the drawing is and what the file is called. The
// designer and the link list both export through here, so a code downloaded
// from the list is the one the designer would export. render.ts does the
// browser half: drawing, rasterising and downloading.

export type ExportKind = "svg" | "png";

/** Width the PNG export aims for: 8 inches at 300 dpi. */
export const PNG_TARGET_WIDTH = 2400;

/** A code to draw: a design, its logo and the slug its short link ends in. */
export interface ExportSource {
  design: DesignOptions;
  slug: string;
  logo: LogoPayload | null;
}

export interface ExportRequest extends ExportSource {
  kind: ExportKind;
  fileName: string;
  /** Output width to aim for, in pixels; left out, the drawing keeps its natural size. */
  targetWidth?: number;
}

export function exportFileName(slug: string, kind: ExportKind): string {
  return `qr-${slug}.${kind}`;
}

/** The export of a code as it stands: the SVG at its natural size, the PNG sized for print. */
export function exportRequest(source: ExportSource, kind: ExportKind): ExportRequest {
  const request: ExportRequest = {
    design: source.design,
    slug: source.slug,
    logo: source.logo,
    kind,
    fileName: exportFileName(source.slug, kind),
  };
  if (kind === "png") request.targetWidth = PNG_TARGET_WIDTH;
  return request;
}

/**
 * The export of a link's saved design, as the API returned it. A link that was
 * never styled exports with the design the designer starts from.
 */
export function savedDesignExport(
  slug: string,
  saved: Design | null,
  kind: ExportKind,
): ExportRequest {
  const { options, logo } = deserializeDesign(saved);
  return exportRequest({ design: options, slug, logo }, kind);
}

/**
 * Composes the drawing at its natural size, or as close to `targetWidth`
 * pixels as a whole number of pixels per unit allows.
 */
export function composeExport(
  input: Omit<ComposeInput, "pixelScale">,
  targetWidth?: number,
): ComposedSvg {
  const natural = composeSvg(input);
  if (targetWidth === undefined) return natural;
  return composeSvg({ ...input, pixelScale: Math.round(targetWidth / natural.width) });
}
