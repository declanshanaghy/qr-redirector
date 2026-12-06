import { describe, expect, it } from "vitest";
import {
  checkSlug,
  DEFAULT_DESIGN_OPTIONS,
  type Design,
  type DesignOptions,
  LOGO_ERROR_CORRECTION_LEVEL,
  LOGO_MAX_BYTES,
  type LogoPayload,
  RANDOM_SLUG_LENGTH,
  SLUG_ALPHABET,
} from "../src/shared/contract";
import {
  type ComposeInput,
  composeSvg as compose,
  fontFaceCss,
  moduleUnits,
  nestSvg,
  tileSize,
} from "../src/ui/designer/compose";
import {
  contrastRatio,
  designContrast,
  formatContrast,
  isLowContrast,
  parseHexColor,
} from "../src/ui/designer/contrast";
import {
  applyLogoRule,
  base64ByteLength,
  bytesToBase64,
  cornerPreset,
  deserializeDesign,
  foregroundColor,
  gradientEnd,
  logoFileProblem,
  parseDesignOptions,
  STARTING_DESIGN,
  serializeDesign,
  setBackground,
  setCaption,
  setCornerPreset,
  setDotType,
  setForeground,
  setFrame,
  setGradientEnd,
} from "../src/ui/designer/design";
import {
  composeExport,
  exportFileName,
  exportRequest,
  PNG_TARGET_WIDTH,
  savedDesignExport,
} from "../src/ui/designer/export";
import { MODULE_PIXELS, qrPixelSize, qrRenderOptions } from "../src/ui/designer/qr-options";
import {
  DESTINATION_MESSAGE,
  destinationMessage,
  randomSlug,
  SLUG_MESSAGES,
  shortLink,
  shortUrl,
  slugMessage,
} from "../src/ui/designer/slug";

const QR_SVG =
  '<?xml version="1.0" standalone="no"?>\r\n<svg xmlns="http://www.w3.org/2000/svg" width="370" height="370" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 370 370"><defs></defs><rect id="module" x="40" y="40" width="10" height="10"></rect></svg>';

/** Modules per side of the code QR_SVG stands for; with the quiet zone it is 37 wide. */
const MODULE_COUNT = 29;
const TILE_SIZE = tileSize(MODULE_COUNT);

function composeSvg(input: Omit<ComposeInput, "moduleCount">) {
  return compose({ ...input, moduleCount: MODULE_COUNT });
}

const LOGO: LogoPayload = { mimeType: "image/png", data: bytesToBase64(new Uint8Array([1, 2, 3])) };

/** A design that exercises everything the form can set. */
function styledDesign(): DesignOptions {
  let design = STARTING_DESIGN;
  design = setDotType(design, "classy");
  design = setCornerPreset(design, "dot");
  design = setForeground(design, "#0b3d2e");
  design = setGradientEnd(design, "#1f4fd8");
  design = setBackground(design, "#fdf6e3");
  design = setCaption(design, "Fáilte isteach");
  return design;
}

/** What the API would hand back for a saved design: the request after a JSON round trip. */
function viaApi(options: DesignOptions, logo: LogoPayload | null): Design {
  const request = JSON.parse(JSON.stringify(serializeDesign({ options, logo })));
  return { linkId: 1, options: request.options, logo: request.logo, updatedAt: 0 };
}

describe("destination validation", () => {
  it("accepts http and https URLs", () => {
    expect(destinationMessage("https://example.com/spring-menu")).toBeNull();
    expect(destinationMessage("http://example.com")).toBeNull();
    expect(destinationMessage("  https://example.com/?q=1#top  ")).toBeNull();
  });

  it("rejects everything else with the form's message", () => {
    for (const bad of [
      "",
      "example.com",
      "https://",
      "ftp://example.com/file",
      "javascript:alert(1)",
      "mailto:someone@example.com",
      "data:text/html,hello",
      `https://example.com/${"a".repeat(2100)}`,
    ]) {
      expect(destinationMessage(bad), bad).toBe(DESTINATION_MESSAGE);
    }
  });
});

describe("slugs", () => {
  it("generates five look-alike-free characters the API accepts", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const slug = randomSlug();
      expect(slug).toHaveLength(RANDOM_SLUG_LENGTH);
      expect(slug).not.toMatch(/[01ilo]/);
      expect([...slug].every((char) => SLUG_ALPHABET.includes(char))).toBe(true);
      expect(checkSlug(slug)).toBeNull();
      seen.add(slug);
    }
    expect(seen.size).toBeGreaterThan(490);
  });

  it("maps random bytes onto the alphabet without bias", () => {
    // 248 and above are past the last whole multiple of 31 and are skipped.
    const bytes = [255, 0, 250, 30, 31, 248, 61, 247, 9, 9];
    const slug = randomSlug((target) => target.set(bytes));
    const at = (index: number) => SLUG_ALPHABET.charAt(index);
    expect(slug).toBe(at(0) + at(30) + at(0) + at(30) + at(30));
  });

  it("applies the API's rules to custom slugs", () => {
    expect(slugMessage("menu")).toBeNull();
    expect(slugMessage("spring-menu-24")).toBeNull();
    expect(slugMessage(" Menu ")).toBeNull();
    expect(slugMessage("a".repeat(32))).toBeNull();
    expect(slugMessage("admin")).toBe(SLUG_MESSAGES.reserved_slug);
    expect(slugMessage("api")).toBe(SLUG_MESSAGES.reserved_slug);
    expect(slugMessage("favicon.ico")).toBe(SLUG_MESSAGES.reserved_slug);
    expect(slugMessage("")).toBe(SLUG_MESSAGES.invalid_slug);
    expect(slugMessage("has space")).toBe(SLUG_MESSAGES.invalid_slug);
    expect(slugMessage("-edge")).toBe(SLUG_MESSAGES.invalid_slug);
    expect(slugMessage("a".repeat(33))).toBe(SLUG_MESSAGES.invalid_slug);
  });

  it("builds the short link and the URL the code encodes", () => {
    expect(shortLink("k7m2p")).toBe("q.dekshanaghy.com/k7m2p");
    expect(shortUrl("k7m2p")).toBe("https://q.dekshanaghy.com/k7m2p");
  });
});

describe("contrast", () => {
  it("parses hex colours in every accepted form", () => {
    expect(parseHexColor("#fff")).toEqual([255, 255, 255]);
    expect(parseHexColor("#1F4FD8")).toEqual([31, 79, 216]);
    expect(parseHexColor("#1f4fd880")).toEqual([31, 79, 216]);
    expect(parseHexColor("blue")).toBeNull();
  });

  it("computes the WCAG ratio", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#336699", "#336699")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(formatContrast(contrastRatio("#14171f", "#ffffff"))).toBe("17.9");
  });

  it("warns below 4:1 and not at or above it", () => {
    expect(isLowContrast(3.99)).toBe(true);
    expect(isLowContrast(4)).toBe(false);
    expect(isLowContrast(designContrast(STARTING_DESIGN))).toBe(false);
    const pale = setForeground(STARTING_DESIGN, "#9aa0ad");
    expect(isLowContrast(designContrast(pale))).toBe(true);
  });

  it("judges a gradient by its faintest stop", () => {
    const design = setGradientEnd(setForeground(STARTING_DESIGN, "#000000"), "#eeeeee");
    expect(designContrast(design)).toBeCloseTo(contrastRatio("#eeeeee", "#ffffff"), 5);
    expect(isLowContrast(designContrast(design))).toBe(true);
  });
});

describe("design editing", () => {
  it("starts new links with the default caption, in sentence case", () => {
    expect(DEFAULT_DESIGN_OPTIONS.frame.caption).toBe("Lean an cosán");
    expect(STARTING_DESIGN.frame.caption).toBe("Lean an cosán");
    expect(STARTING_DESIGN.frame.style).toBe("caption-below");
  });

  it("keeps a caption exactly as typed", () => {
    for (const caption of ["Lean an cosán", "scan me", "MiXeD Case Á é", " padded "]) {
      expect(setCaption(STARTING_DESIGN, caption).frame.caption).toBe(caption);
    }
  });

  it("keeps the frame colours in step with the code's colours", () => {
    const design = setBackground(setForeground(STARTING_DESIGN, "#0b3d2e"), "#fdf6e3");
    expect(design.frame).toMatchObject({ color: "#0b3d2e", textColor: "#fdf6e3" });
  });

  it("switches the gradient on and off around the same start colour", () => {
    const on = setGradientEnd(setForeground(STARTING_DESIGN, "#0b3d2e"), "#1f4fd8");
    expect(foregroundColor(on)).toBe("#0b3d2e");
    expect(gradientEnd(on)).toBe("#1f4fd8");
    expect(foregroundColor(setForeground(on, "#222222"))).toBe("#222222");
    expect(gradientEnd(setForeground(on, "#222222"))).toBe("#1f4fd8");
    const off = setGradientEnd(on, null);
    expect(off.dots.fill).toEqual({ kind: "solid", color: "#0b3d2e" });
  });

  it("maps corner choices to both corner parts", () => {
    expect(cornerPreset(STARTING_DESIGN)).toBe("rounded");
    const dot = setCornerPreset(STARTING_DESIGN, "dot");
    expect([dot.cornerSquares.type, dot.cornerDots.type]).toEqual(["dot", "dot"]);
    expect(cornerPreset(DEFAULT_DESIGN_OPTIONS)).toBe("square");
  });

  it("raises error correction to the highest level while there is a logo", () => {
    expect(STARTING_DESIGN.errorCorrection).toBe("M");
    const withLogo = applyLogoRule(STARTING_DESIGN, true);
    expect(withLogo.errorCorrection).toBe(LOGO_ERROR_CORRECTION_LEVEL);
    expect(applyLogoRule(withLogo, false).errorCorrection).toBe("M");
    expect(serializeDesign({ options: STARTING_DESIGN, logo: LOGO }).options.errorCorrection).toBe(
      "H",
    );
  });
});

describe("logo checks", () => {
  it("accepts a supported image within the cap", () => {
    expect(logoFileProblem({ name: "logo.png", type: "image/png", size: 48 * 1024 })).toBeNull();
    expect(
      logoFileProblem({ name: "logo.svg", type: "image/svg+xml", size: LOGO_MAX_BYTES }),
    ).toBeNull();
  });

  it("rejects a file over the cap with a clear message", () => {
    const problem = logoFileProblem({
      name: "big.png",
      type: "image/png",
      size: LOGO_MAX_BYTES + 1,
    });
    expect(problem).toBe("big.png is 200 KB. Logos can be at most 200 KB.");
    expect(logoFileProblem({ name: "huge.png", type: "image/png", size: 312 * 1024 })).toBe(
      "huge.png is 312 KB. Logos can be at most 200 KB.",
    );
  });

  it("rejects unsupported types", () => {
    expect(logoFileProblem({ name: "logo.gif", type: "image/gif", size: 10 })).toContain(
      "not a supported image",
    );
  });

  it("encodes bytes as base64 and knows the decoded size", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
    const encoded = bytesToBase64(bytes);
    expect(base64ByteLength(encoded)).toBe(bytes.length);
    expect(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))).toEqual(bytes);
    expect(base64ByteLength(bytesToBase64(new Uint8Array(1)))).toBe(1);
    expect(base64ByteLength(bytesToBase64(new Uint8Array(2)))).toBe(2);
  });
});

describe("design save and reload", () => {
  it("round-trips a design through serialise and deserialise unchanged", () => {
    const cases: [DesignOptions, LogoPayload | null][] = [
      [STARTING_DESIGN, null],
      [DEFAULT_DESIGN_OPTIONS, null],
      [styledDesign(), null],
      [setFrame(styledDesign(), false), null],
      [applyLogoRule(styledDesign(), true), LOGO],
    ];
    for (const [options, logo] of cases) {
      const reloaded = deserializeDesign(viaApi(options, logo));
      expect(reloaded.options).toEqual(options);
      expect(reloaded.logo).toEqual(logo);
      // Saving what was loaded sends the same request again.
      expect(serializeDesign(reloaded)).toEqual(serializeDesign({ options, logo }));
    }
  });

  it("keeps design values the form does not offer", () => {
    const foreign: DesignOptions = {
      ...DEFAULT_DESIGN_OPTIONS,
      dots: {
        type: "classy-rounded",
        fill: {
          kind: "gradient",
          type: "radial",
          rotation: 0,
          stops: [
            { offset: 0, color: "#111111" },
            { offset: 0.5, color: "#222222" },
            { offset: 1, color: "#333333" },
          ],
        },
      },
      cornerSquares: { type: "dot", fill: { kind: "solid", color: "#123456" } },
      cornerDots: { type: "square", fill: null },
      errorCorrection: "Q",
      margin: 24,
      logo: { scale: 0.2, margin: 8, hideBackgroundDots: false },
      frame: { style: "caption-above", caption: "Hello", color: "#abcdef", textColor: "#000" },
    };
    expect(deserializeDesign(viaApi(foreign, null)).options).toEqual(foreign);
  });

  it("gives a link that was never styled the starting design", () => {
    expect(deserializeDesign(null)).toEqual({ options: STARTING_DESIGN, logo: null });
  });

  it("falls back field by field on malformed options", () => {
    expect(parseDesignOptions(null)).toEqual(DEFAULT_DESIGN_OPTIONS);
    const parsed = parseDesignOptions({
      dots: { type: "hearts", fill: { kind: "solid", color: "red" } },
      background: { kind: "solid", color: "#fdf6e3" },
      frame: { style: "caption-below", caption: "Keep me" },
    });
    expect(parsed.dots).toEqual(DEFAULT_DESIGN_OPTIONS.dots);
    expect(parsed.background).toEqual({ kind: "solid", color: "#fdf6e3" });
    expect(parsed.frame.caption).toBe("Keep me");
  });
});

describe("QR library options", () => {
  it("sizes the drawing in whole modules with a four-module quiet zone", () => {
    const options = qrRenderOptions({
      design: STARTING_DESIGN,
      data: shortUrl("k7m2p"),
      logoDataUrl: null,
      moduleCount: 29,
    });
    expect(qrPixelSize(29)).toBe(37 * MODULE_PIXELS);
    expect(options.width).toBe(370);
    expect(options.height).toBe(370);
    expect(options.margin).toBe(4 * MODULE_PIXELS);
    expect(options.data).toBe("https://q.dekshanaghy.com/k7m2p");
    expect(options.qrOptions?.errorCorrectionLevel).toBe("M");
    expect(options.dotsOptions).toEqual({ type: "rounded", color: "#14171f" });
    expect(options.cornersSquareOptions).toEqual({ type: "extra-rounded" });
    expect(options.cornersDotOptions).toEqual({ type: "rounded" });
    expect(options.image).toBeUndefined();
  });

  it("passes gradients through and forces level H with a logo", () => {
    const options = qrRenderOptions({
      design: styledDesign(),
      data: shortUrl("menu"),
      logoDataUrl: "data:image/png;base64,AQID",
      moduleCount: 33,
    });
    expect(options.qrOptions?.errorCorrectionLevel).toBe("H");
    expect(options.image).toBe("data:image/png;base64,AQID");
    expect(options.imageOptions?.hideBackgroundDots).toBe(true);
    expect(options.dotsOptions?.gradient?.colorStops).toEqual([
      { offset: 0, color: "#0b3d2e" },
      { offset: 1, color: "#1f4fd8" },
    ]);
  });
});

describe("composed SVG", () => {
  const texts = (svg: string) =>
    [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);

  it("sizes the tile in whole units per module", () => {
    for (const count of [21, 25, 29, 33, 37, 41, 45, 49, 53, 57]) {
      const units = moduleUnits(count);
      expect(Number.isInteger(units)).toBe(true);
      expect(tileSize(count)).toBe((count + 8) * units);
      expect(Math.abs(tileSize(count) - 290)).toBeLessThan(count + 8);
    }
    expect(TILE_SIZE).toBe(296);
  });

  it("nests the library's drawing, scaled to the tile", () => {
    const nested = nestSvg(QR_SVG, 14, 14, TILE_SIZE);
    expect(nested).not.toContain("<?xml");
    expect(nested.startsWith("<svg ")).toBe(true);
    expect(nested).toContain('viewBox="0 0 370 370"');
    expect(nested).toContain('x="14" y="14" width="296" height="296"');
    expect(nested).not.toContain('width="370"');
    expect(nested).toContain('<rect id="module" x="40" y="40" width="10" height="10">');
  });

  it("puts the short link directly under the caption when the frame is on", () => {
    const design = setFrame(styledDesign(), true);
    const { svg, width, height } = composeSvg({ qrSvg: QR_SVG, design, slug: "k7m2p" });
    expect(texts(svg)).toEqual(["Fáilte isteach", "q.dekshanaghy.com/k7m2p"]);
    expect(width).toBe(TILE_SIZE + 28);
    expect(svg).toContain(`viewBox="0 0 ${width} ${height}"`);
    // The frame is drawn in the foreground colour, with both lines in the
    // background colour on top of it.
    expect(svg).toContain(`<rect width="${width}" height="${height}" rx="18" fill="#0b3d2e"/>`);
    expect(svg.match(/<text\b[^>]*fill="#fdf6e3"/g)).toHaveLength(2);
    const order = [
      svg.indexOf('id="module"'),
      svg.indexOf("Fáilte isteach"),
      svg.indexOf("q.dekshanaghy.com/k7m2p</text>"),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const baselines = [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(baselines).toHaveLength(2);
    expect(baselines[0]).toBeGreaterThan(14 + TILE_SIZE);
    expect(baselines[1]).toBeGreaterThan(baselines[0] ?? 0);
    expect(baselines[1]).toBeLessThan(height);
  });

  it("puts the short link directly under the code, on the background, when the frame is off", () => {
    const design = setFrame(styledDesign(), false);
    const { svg, width, height } = composeSvg({ qrSvg: QR_SVG, design, slug: "k7m2p" });
    expect(texts(svg)).toEqual(["q.dekshanaghy.com/k7m2p"]);
    expect(svg).not.toContain("Fáilte isteach");
    expect(width).toBe(TILE_SIZE);
    expect(svg).toContain(`<rect width="${width}" height="${height}" rx="18" fill="#fdf6e3"/>`);
    expect(svg).toMatch(/<text\b[^>]*fill="#0b3d2e"[^>]*>q\.dekshanaghy\.com\/k7m2p</);
    const baseline = Number(/<text x="[\d.]+" y="([\d.]+)"/.exec(svg)?.[1]);
    expect(baseline).toBeGreaterThan(TILE_SIZE);
    expect(baseline).toBeLessThan(height);
  });

  it("keeps the short link when the frame has no caption", () => {
    const design = setCaption(setFrame(STARTING_DESIGN, true), "");
    expect(texts(composeSvg({ qrSvg: QR_SVG, design, slug: "menu" }).svg)).toEqual([
      "q.dekshanaghy.com/menu",
    ]);
  });

  it("draws the caption exactly as typed, with no case or spacing styling", () => {
    const { svg } = composeSvg({ qrSvg: QR_SVG, design: STARTING_DESIGN, slug: "k7m2p" });
    expect(texts(svg)[0]).toBe("Lean an cosán");
    expect(svg).not.toContain("LEAN AN");
    expect(svg).not.toMatch(/text-transform|letter-spacing/);
    expect(svg).toMatch(/<text\b[^>]*font-family="'Space Grotesk'[^>]*font-weight="600"/);
  });

  it("escapes the caption and shrinks a long line to fit", () => {
    const caption = 'Tom & "Jerry" <3 are here now';
    const { svg, width } = composeSvg({
      qrSvg: QR_SVG,
      design: setCaption(STARTING_DESIGN, caption),
      slug: "a".repeat(32),
    });
    expect(svg).toContain("Tom &amp; &quot;Jerry&quot; &lt;3 are here now</text>");
    const fitted = [...svg.matchAll(/font-size="([\d.]+)"[^>]*textLength="(\d+)"/g)];
    expect(fitted).toHaveLength(2);
    for (const match of fitted) {
      expect(Number(match[2])).toBeLessThan(width);
    }
    expect(Number(fitted[0]?.[1])).toBeLessThan(22);
    expect(Number(fitted[1]?.[1])).toBeLessThan(13);
  });

  it("embeds fonts and scales to an export size without changing the drawing", () => {
    const fontCss = fontFaceCss([
      { family: "Space Grotesk", weight: 600, dataUrl: "data:font/woff2;base64,AAAA" },
    ]);
    const base = composeSvg({ qrSvg: QR_SVG, design: STARTING_DESIGN, slug: "k7m2p" });
    const large = composeSvg({
      qrSvg: QR_SVG,
      design: STARTING_DESIGN,
      slug: "k7m2p",
      fontCss,
      pixelScale: 7,
    });
    expect(large.svg).toContain(
      "<style>@font-face{font-family:'Space Grotesk';font-style:normal;font-weight:600;src:url(data:font/woff2;base64,AAAA) format('woff2');}</style>",
    );
    expect(base.pixelWidth).toBe(base.width);
    expect(large.pixelWidth).toBe(base.width * 7);
    expect(large.pixelHeight).toBe(base.height * 7);
    expect(large.svg).toContain(
      `width="${large.pixelWidth}" height="${large.pixelHeight}" viewBox="0 0 ${base.width} ${base.height}"`,
    );
    const drawing = (svg: string) => svg.slice(svg.indexOf("<rect"));
    expect(drawing(large.svg)).toBe(drawing(base.svg));
  });
});

describe("exports", () => {
  const saved = (options: DesignOptions, logo: LogoPayload | null): Design => ({
    linkId: 7,
    options,
    logo,
    updatedAt: 1_700_000_000_000,
  });

  it("names the file after the slug and the format", () => {
    expect(exportFileName("k7m2p", "png")).toBe("qr-k7m2p.png");
    expect(exportFileName("spring-menu", "svg")).toBe("qr-spring-menu.svg");
  });

  it("sizes the PNG for print and leaves the SVG at its natural size", () => {
    const source = { design: styledDesign(), slug: "k7m2p", logo: null };
    expect(exportRequest(source, "png")).toEqual({
      ...source,
      kind: "png",
      fileName: "qr-k7m2p.png",
      targetWidth: PNG_TARGET_WIDTH,
    });
    expect(exportRequest(source, "svg")).toEqual({
      ...source,
      kind: "svg",
      fileName: "qr-k7m2p.svg",
    });
  });

  it("exports a link that was never styled with the starting design", () => {
    expect(savedDesignExport("k7m2p", null, "png")).toEqual({
      design: STARTING_DESIGN,
      slug: "k7m2p",
      logo: null,
      kind: "png",
      fileName: "qr-k7m2p.png",
      targetWidth: PNG_TARGET_WIDTH,
    });
  });

  it("exports a saved design with its logo, as the designer would after loading it", () => {
    const withLogo = saved(styledDesign(), LOGO);
    const request = savedDesignExport("spring-menu", withLogo, "png");
    expect(request.design).toEqual(applyLogoRule(styledDesign(), true));
    expect(request.design.errorCorrection).toBe(LOGO_ERROR_CORRECTION_LEVEL);
    expect(request.logo).toEqual(LOGO);
    expect(request.fileName).toBe("qr-spring-menu.png");
    // The same request the designer builds from the design it loaded.
    const loaded = deserializeDesign(withLogo);
    expect(request).toEqual(
      exportRequest({ design: loaded.options, slug: "spring-menu", logo: loaded.logo }, "png"),
    );

    const plain = savedDesignExport("spring-menu", saved(styledDesign(), null), "png");
    expect(plain.design).toEqual(styledDesign());
    expect(plain.logo).toBeNull();
  });

  it("composes the export at a whole number of pixels per unit near the target width", () => {
    const { design, slug, targetWidth } = savedDesignExport("k7m2p", null, "png");
    const input = { qrSvg: QR_SVG, moduleCount: MODULE_COUNT, design, slug };
    const natural = composeExport(input);
    expect(natural).toEqual(compose(input));

    const png = composeExport(input, targetWidth);
    const scale = Math.round(PNG_TARGET_WIDTH / natural.width);
    expect(png).toEqual(compose({ ...input, pixelScale: scale }));
    expect(png.pixelWidth).toBe(natural.width * scale);
    expect(Math.abs(png.pixelWidth - PNG_TARGET_WIDTH)).toBeLessThanOrEqual(natural.width / 2);
    // The short link is part of the drawing, and the drawing is the natural one.
    expect(png.svg).toContain(`>${shortLink("k7m2p")}</text>`);
    const drawing = (svg: string) => svg.slice(svg.indexOf("<rect"));
    expect(drawing(png.svg)).toBe(drawing(natural.svg));
  });
});
