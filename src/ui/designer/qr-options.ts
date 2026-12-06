import type { Options } from "qr-code-styling";
import {
  type DesignOptions,
  type ErrorCorrectionLevel,
  type Fill,
  LOGO_ERROR_CORRECTION_LEVEL,
} from "../../shared/contract";
import { moduleUnits, QUIET_ZONE_MODULES } from "./compose";

/** Pixels per module in the library's drawing; whole, so no module is rounded. */
export const MODULE_PIXELS = 10;

/** Share of modules error correction level H can recover. */
const HIGH_RECOVERY = 0.3;

type Gradient = NonNullable<NonNullable<Options["dotsOptions"]>["gradient"]>;
type LibraryFill = { color: string } | { gradient: Gradient };

function libraryFill(fill: Fill): LibraryFill {
  if (fill.kind === "solid") return { color: fill.color };
  return {
    gradient: {
      type: fill.type,
      rotation: fill.rotation,
      colorStops: fill.stops.map((stop) => ({ offset: stop.offset, color: stop.color })),
    },
  };
}

/** The level a code is drawn with: the highest whenever a logo covers part of it. */
export function effectiveErrorCorrection(
  design: DesignOptions,
  hasLogo: boolean,
): ErrorCorrectionLevel {
  return hasLogo ? LOGO_ERROR_CORRECTION_LEVEL : design.errorCorrection;
}

/** Side of the library's drawing for a code of `moduleCount` modules, quiet zone included. */
export function qrPixelSize(moduleCount: number): number {
  return (moduleCount + QUIET_ZONE_MODULES * 2) * MODULE_PIXELS;
}

export interface QrRenderInput {
  design: DesignOptions;
  /** The text the code encodes. */
  data: string;
  /** The logo as a data URL, or null. */
  logoDataUrl: string | null;
  /** Modules per side of the code for this data and error correction level. */
  moduleCount: number;
}

/**
 * Options for the QR library. The drawing is sized so every module is a whole
 * number of pixels and the margin is exactly the quiet zone. The background is
 * left out: the composition draws it, so it can round the tile's corners.
 */
export function qrRenderOptions(input: QrRenderInput): Options {
  const { design, logoDataUrl } = input;
  const size = qrPixelSize(input.moduleCount);
  // Logo measurements in the contract are in units of the composed code.
  const scale = MODULE_PIXELS / moduleUnits(input.moduleCount);
  const options: Options = {
    type: "svg",
    width: size,
    height: size,
    margin: QUIET_ZONE_MODULES * MODULE_PIXELS,
    data: input.data,
    qrOptions: { errorCorrectionLevel: effectiveErrorCorrection(design, logoDataUrl !== null) },
    dotsOptions: { type: design.dots.type, ...libraryFill(design.dots.fill) },
    // Corners without a fill of their own are drawn with the dots' fill.
    cornersSquareOptions: {
      type: design.cornerSquares.type,
      ...(design.cornerSquares.fill ? libraryFill(design.cornerSquares.fill) : {}),
    },
    cornersDotOptions: {
      type: design.cornerDots.type,
      ...(design.cornerDots.fill ? libraryFill(design.cornerDots.fill) : {}),
    },
    backgroundOptions: { color: "" },
  };
  if (logoDataUrl !== null) {
    options.image = logoDataUrl;
    options.imageOptions = {
      saveAsBlob: true,
      hideBackgroundDots: design.logo.hideBackgroundDots,
      // The library takes the share of recoverable modules the logo may hide;
      // the contract stores the logo's width as a share of the code's width.
      imageSize: Math.min(1, design.logo.scale ** 2 / HIGH_RECOVERY),
      margin: Math.round(design.logo.margin * scale),
    };
  }
  return options;
}
