import type { DesignOptions, Fill } from "../../shared/contract";

/** Below this ratio a code may not scan reliably, so the designer warns. */
export const LOW_CONTRAST_THRESHOLD = 4;

/** Red, green and blue (0 to 255) of a #rgb, #rrggbb or #rrggbbaa colour. Alpha is ignored. */
export function parseHexColor(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(hex.trim());
  const digits = match?.[1];
  if (digits === undefined) return null;
  const full = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits;
  const value = Number.parseInt(full.slice(0, 6), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function channelLuminance(channel: number): number {
  const v = channel / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance, 0 (black) to 1 (white). Unparseable colours count as black. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex) ?? [0, 0, 0];
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function fillColors(fill: Fill): string[] {
  return fill.kind === "solid" ? [fill.color] : fill.stops.map((stop) => stop.color);
}

/**
 * The weakest contrast between anything drawn in the code and the background:
 * a gradient is only as scannable as its faintest stop.
 */
export function designContrast(design: DesignOptions): number {
  const foreground = [design.dots.fill, design.cornerSquares.fill, design.cornerDots.fill]
    .filter((fill) => fill !== null)
    .flatMap(fillColors);
  const background = fillColors(design.background);
  let lowest = 21;
  for (const fg of foreground) {
    for (const bg of background) lowest = Math.min(lowest, contrastRatio(fg, bg));
  }
  return lowest;
}

export function isLowContrast(ratio: number): boolean {
  return ratio < LOW_CONTRAST_THRESHOLD;
}

/** The ratio as shown in the UI, e.g. "17.9". */
export function formatContrast(ratio: number): string {
  return ratio.toFixed(1);
}
