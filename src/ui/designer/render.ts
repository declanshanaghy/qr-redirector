import interUrl from "@fontsource/inter/files/inter-latin-500-normal.woff2?url";
import groteskUrl from "@fontsource/space-grotesk/files/space-grotesk-latin-600-normal.woff2?url";
import QRCodeStyling from "qr-code-styling";
import {
  CAPTION_FONT_FAMILY,
  CAPTION_FONT_WEIGHT,
  type ComposedSvg,
  fontFaceCss,
  LINK_FONT_FAMILY,
  LINK_FONT_WEIGHT,
} from "./compose";
import { applyLogoRule, bytesToBase64, type EditableDesign, logoDataUrl } from "./design";
import { composeExport, type ExportRequest, type ExportSource } from "./export";
import { effectiveErrorCorrection, qrRenderOptions } from "./qr-options";
import { shortUrl } from "./slug";

// The browser half of rendering: running the QR library, embedding the fonts,
// rasterising and downloading. The composition itself is in compose.ts.

async function fontDataUrl(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load a font (${response.status}).`);
  return `data:font/woff2;base64,${bytesToBase64(new Uint8Array(await response.arrayBuffer()))}`;
}

let fontCss: Promise<string> | undefined;

/**
 * The caption and link fonts as embeddable `@font-face` rules. An SVG shown as
 * an image or drawn to a canvas cannot reach the page's fonts, so the text
 * only renders in them when they travel inside the SVG. Both are the Latin
 * subset, which covers accented letters such as the á in the default caption.
 */
export function embeddedFontCss(): Promise<string> {
  fontCss ??= Promise.all([fontDataUrl(groteskUrl), fontDataUrl(interUrl)]).then(
    ([grotesk, inter]) =>
      fontFaceCss([
        { family: CAPTION_FONT_FAMILY, weight: CAPTION_FONT_WEIGHT, dataUrl: grotesk },
        { family: LINK_FONT_FAMILY, weight: LINK_FONT_WEIGHT, dataUrl: inter },
      ]),
  );
  fontCss.catch(() => {
    fontCss = undefined;
  });
  return fontCss;
}

/** Whether the browser can decode an image; the QR library waits forever on one it cannot. */
export function canDecodeImage(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0);
    image.onerror = () => resolve(false);
    image.src = src;
  });
}

/**
 * A design the QR library can draw. It waits forever on a logo the browser
 * cannot decode, so such a logo is left out, along with the error correction
 * it called for.
 */
export async function drawableDesign(design: EditableDesign): Promise<EditableDesign> {
  if (design.logo === null || (await canDecodeImage(logoDataUrl(design.logo)))) return design;
  return { options: applyLogoRule(design.options, false), logo: null };
}

export interface RenderInput extends ExportSource {
  /** Aim for this output width, in pixels, at a whole number of pixels per unit. */
  targetWidth?: number;
}

/** Draws the code with the QR library and composes the finished SVG around it. */
export async function renderComposedSvg(input: RenderInput): Promise<ComposedSvg> {
  const data = shortUrl(input.slug);
  const logo = input.logo ? logoDataUrl(input.logo) : null;
  // The size of the drawing depends on how many modules the code has, which
  // only the library's encoder knows, so the data is encoded once to ask.
  const probe = new QRCodeStyling({
    type: "svg",
    data,
    qrOptions: { errorCorrectionLevel: effectiveErrorCorrection(input.design, logo !== null) },
  });
  const moduleCount = probe._qr?.getModuleCount();
  if (moduleCount === undefined) throw new Error("The link could not be encoded as a QR code.");

  const qr = new QRCodeStyling(
    qrRenderOptions({ design: input.design, data, logoDataUrl: logo, moduleCount }),
  );
  const raw = await qr.getRawData("svg");
  if (!(raw instanceof Blob)) throw new Error("The QR code could not be drawn.");

  return composeExport(
    {
      qrSvg: await raw.text(),
      moduleCount,
      design: input.design,
      slug: input.slug,
      fontCss: await embeddedFontCss(),
    },
    input.targetWidth,
  );
}

export function svgBlob(composed: ComposedSvg): Blob {
  return new Blob([composed.svg], { type: "image/svg+xml;charset=utf-8" });
}

/** Rasterises a composed SVG at its declared pixel size. */
export async function pngBlob(composed: ComposedSvg): Promise<Blob> {
  const url = URL.createObjectURL(svgBlob(composed));
  try {
    const image = new Image();
    image.decoding = "sync";
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = composed.pixelWidth;
    canvas.height = composed.pixelHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot draw the PNG.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("The PNG could not be encoded."))),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Draws an export and hands it to the browser as a download. */
export async function downloadExport(request: ExportRequest): Promise<void> {
  const composed = await renderComposedSvg(request);
  const blob = request.kind === "svg" ? svgBlob(composed) : await pngBlob(composed);
  downloadBlob(blob, request.fileName);
}
