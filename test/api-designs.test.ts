import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  CAPTION_MAX_LENGTH,
  DEFAULT_DESIGN_OPTIONS,
  DESIGN_OPTIONS_MAX_BYTES,
  type DesignOptions,
  type DesignResponse,
  LOGO_MAX_BYTES,
  LOGO_MIME_TYPES,
} from "../src/shared/contract";
import { api, createLink, expectError } from "./api-helpers";

function base64OfSize(bytes: number, fillByte = 0xa7): string {
  const data = new Uint8Array(bytes).fill(fillByte);
  let binary = "";
  for (let offset = 0; offset < data.length; offset += 0x8000) {
    binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

const STYLED_OPTIONS: DesignOptions = {
  version: 1,
  dots: {
    type: "classy-rounded",
    fill: {
      kind: "gradient",
      type: "linear",
      rotation: Math.PI / 4,
      stops: [
        { offset: 0, color: "#ff0000" },
        { offset: 0.5, color: "#00ff0080" },
        { offset: 1, color: "#00f" },
      ],
    },
  },
  cornerSquares: { type: "extra-rounded", fill: { kind: "solid", color: "#123456" } },
  cornerDots: { type: "dot", fill: null },
  background: {
    kind: "gradient",
    type: "radial",
    rotation: 0,
    stops: [
      { offset: 0, color: "#ffffff" },
      { offset: 1, color: "#eeeeee" },
    ],
  },
  errorCorrection: "H",
  margin: 24,
  logo: { scale: 0.25, margin: 6, hideBackgroundDots: false },
  frame: { style: "caption-below", caption: "Scan me ☕", color: "#222222", textColor: "#fafafa" },
};

/** DEFAULT_DESIGN_OPTIONS with one nested value replaced, addressed by path. */
function optionsWith(path: string, value: unknown): unknown {
  const options = structuredClone(DEFAULT_DESIGN_OPTIONS) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  let target = options;
  for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
  target[keys.at(-1) as string] = value;
  return options;
}

describe("loading a design", () => {
  it("returns null for a link that has never been styled", async () => {
    const link = await createLink();
    const response = await api("GET", `/api/links/${link.id}/design`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ design: null });
  });

  it("answers 404 for a link that does not exist", async () => {
    await expectError(await api("GET", "/api/links/999999/design"), "not_found");
    const response = await api("PUT", "/api/links/999999/design", {
      options: DEFAULT_DESIGN_OPTIONS,
      logo: null,
    });
    await expectError(response, "not_found");
  });
});

describe("saving a design", () => {
  it("round-trips options and logo unchanged", async () => {
    const link = await createLink();
    const logo = { mimeType: "image/png" as const, data: base64OfSize(1234, 0xff) };
    const before = Date.now();

    const saved = await api("PUT", `/api/links/${link.id}/design`, {
      options: STYLED_OPTIONS,
      logo,
    });
    expect(saved.status).toBe(200);
    const { design } = await saved.json<DesignResponse>();
    expect(design).toEqual({
      linkId: link.id,
      options: STYLED_OPTIONS,
      logo,
      updatedAt: design?.updatedAt,
    });
    expect(design?.updatedAt).toBeGreaterThanOrEqual(before);

    const loaded = await api("GET", `/api/links/${link.id}/design`);
    expect(await loaded.json()).toEqual({ design });
  });

  it("stores the logo as the decoded bytes", async () => {
    const link = await createLink();
    const bytes = [0, 1, 2, 253, 254, 255];
    const response = await api("PUT", `/api/links/${link.id}/design`, {
      options: DEFAULT_DESIGN_OPTIONS,
      logo: { mimeType: "image/webp", data: btoa(String.fromCharCode(...bytes)) },
    });
    expect(response.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT hex(logo) AS hex, length(logo) AS size, logo_mime FROM designs WHERE link_id = ?",
    )
      .bind(link.id)
      .first();
    expect(row).toEqual({ hex: "000102FDFEFF", size: 6, logo_mime: "image/webp" });
  });

  it("accepts a logo of exactly the cap in every supported type", async () => {
    const link = await createLink();
    const data = base64OfSize(LOGO_MAX_BYTES);
    for (const mimeType of LOGO_MIME_TYPES) {
      const response = await api("PUT", `/api/links/${link.id}/design`, {
        options: DEFAULT_DESIGN_OPTIONS,
        logo: { mimeType, data },
      });
      expect(response.status, mimeType).toBe(200);
    }
    const { design } = await (
      await api("GET", `/api/links/${link.id}/design`)
    ).json<DesignResponse>();
    expect(design?.logo?.data).toBe(data);
    expect(design?.logo?.mimeType).toBe(LOGO_MIME_TYPES.at(-1));
  });

  it("rejects a logo over the cap and leaves the saved design alone", async () => {
    const link = await createLink();
    const original = { options: STYLED_OPTIONS, logo: null };
    await api("PUT", `/api/links/${link.id}/design`, original);
    const { design } = await (
      await api("GET", `/api/links/${link.id}/design`)
    ).json<DesignResponse>();

    for (const size of [LOGO_MAX_BYTES + 1, LOGO_MAX_BYTES + 3, LOGO_MAX_BYTES * 3]) {
      const response = await api("PUT", `/api/links/${link.id}/design`, {
        options: DEFAULT_DESIGN_OPTIONS,
        logo: { mimeType: "image/png", data: base64OfSize(size) },
      });
      await expectError(response, "logo_too_large", "logo.data");
    }
    expect(await (await api("GET", `/api/links/${link.id}/design`)).json()).toEqual({ design });
  });

  it("rejects unsupported logo types and broken logo payloads", async () => {
    const link = await createLink();
    const put = (logo: unknown) =>
      api("PUT", `/api/links/${link.id}/design`, { options: DEFAULT_DESIGN_OPTIONS, logo });

    for (const mimeType of ["image/gif", "text/html", "", undefined]) {
      await expectError(await put({ mimeType, data: "AAAA" }), "unsupported_logo_type");
    }
    await expectError(await put({ mimeType: "image/png", data: "not base64!" }), "invalid_design");
    await expectError(await put({ mimeType: "image/png", data: "" }), "invalid_design");
    await expectError(await put({ mimeType: "image/png" }), "invalid_design");
    await expectError(await put("data:image/png;base64,AAAA"), "invalid_design");
    await expectError(await put(undefined), "invalid_design", "logo");
  });

  it("replaces the whole design, and a null logo removes the logo", async () => {
    const link = await createLink();
    await api("PUT", `/api/links/${link.id}/design`, {
      options: STYLED_OPTIONS,
      logo: { mimeType: "image/svg+xml", data: btoa("<svg/>") },
    });
    const response = await api("PUT", `/api/links/${link.id}/design`, {
      options: DEFAULT_DESIGN_OPTIONS,
      logo: null,
    });
    expect(response.status).toBe(200);

    const { design } = await (
      await api("GET", `/api/links/${link.id}/design`)
    ).json<DesignResponse>();
    expect(design?.options).toEqual(DEFAULT_DESIGN_OPTIONS);
    expect(design?.logo).toBeNull();
    const row = await env.DB.prepare("SELECT count(*) AS n FROM designs WHERE link_id = ?")
      .bind(link.id)
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("rejects options that do not match the contract, naming the field", async () => {
    const link = await createLink();
    const cases: [string, unknown][] = [
      ["version", 2],
      ["dots.type", "triangle"],
      ["dots.fill", null],
      ["dots.fill.color", "red"],
      ["dots.fill.kind", "pattern"],
      ["cornerSquares.type", "dots"],
      ["cornerDots", { type: "dot" }],
      ["background", { kind: "gradient", type: "conic", rotation: 0, stops: [] }],
      ["background", { kind: "gradient", type: "linear", rotation: 0, stops: [] }],
      [
        "background",
        {
          kind: "gradient",
          type: "linear",
          rotation: 0,
          stops: [
            { offset: 0, color: "#000000" },
            { offset: 1.5, color: "#ffffff" },
          ],
        },
      ],
      ["errorCorrection", "X"],
      ["margin", -1],
      ["margin", "16"],
      ["logo.scale", 0.9],
      ["logo.margin", null],
      ["logo.hideBackgroundDots", "yes"],
      ["frame.style", "polaroid"],
      ["frame.caption", "x".repeat(CAPTION_MAX_LENGTH + 1)],
      ["frame.color", "#12"],
      ["frame", null],
    ];
    for (const [path, value] of cases) {
      const response = await api("PUT", `/api/links/${link.id}/design`, {
        options: optionsWith(path, value),
        logo: null,
      });
      const label = `${path} = ${JSON.stringify(value)}`;
      expect(response.status, label).toBe(400);
      const body = await response.json<{ error: { code: string; field: string } }>();
      expect(body.error.code, label).toBe("invalid_design");
      expect(body.error.field, label).toContain(`options.${path}`);
    }

    for (const options of [undefined, null, "{}", [], {}]) {
      const response = await api("PUT", `/api/links/${link.id}/design`, { options, logo: null });
      await expectError(response, "invalid_design");
    }
    expect(await (await api("GET", `/api/links/${link.id}/design`)).json()).toEqual({
      design: null,
    });
  });

  it("rejects options larger than the size cap", async () => {
    const link = await createLink();
    const response = await api("PUT", `/api/links/${link.id}/design`, {
      options: { ...DEFAULT_DESIGN_OPTIONS, padding: "x".repeat(DESIGN_OPTIONS_MAX_BYTES) },
      logo: null,
    });
    await expectError(response, "invalid_design", "options");
  });

  it("rejects bodies that are not JSON objects", async () => {
    const link = await createLink();
    for (const body of ["not json", "[]"]) {
      await expectError(await api("PUT", `/api/links/${link.id}/design`, body), "bad_request");
    }
  });
});
