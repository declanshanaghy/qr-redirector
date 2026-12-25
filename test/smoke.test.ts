import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  type ApiErrorBody,
  checkSlug,
  isValidDestination,
  LOGO_MAX_BYTES,
  RANDOM_SLUG_LENGTH,
  SLUG_ALPHABET,
} from "../src/shared/contract";

describe("worker", () => {
  it("answers API requests", async () => {
    const response = await SELF.fetch("https://example.com/api/links");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ links: [] });
  });

  it("returns the envelope for unknown API routes", async () => {
    const response = await SELF.fetch("https://example.com/api/nope");
    expect(response.status).toBe(404);
    const body = await response.json<ApiErrorBody>();
    expect(body.error.code).toBe("not_found");
  });

  it("serves the admin page through the Worker", async () => {
    const response = await SELF.fetch("https://example.com/admin/");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
  });

  it("sends the stats alias to the same link on the admin page", async () => {
    const response = await SELF.fetch("https://example.com/admin/stats/?link=7&days=90", {
      redirect: "manual",
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://example.com/admin/?link=7&days=90");
  });

  it("routes public paths to the redirect handler", async () => {
    const response = await SELF.fetch("https://example.com/abc23", { redirect: "manual" });
    expect(response.status).toBe(404);
  });
});

describe("schema", () => {
  it("cascades a link's design and scans when the link is deleted", async () => {
    const now = Date.now();
    const link = await env.DB.prepare(
      "INSERT INTO links (slug, destination, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING id",
    )
      .bind("abc23", "https://example.com/", now, now)
      .first<{ id: number }>();
    if (!link) throw new Error("insert returned no row");

    const logo = new Uint8Array(LOGO_MAX_BYTES).fill(7);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO designs (link_id, options, logo, logo_mime, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(link.id, "{}", logo.buffer, "image/png", now),
      env.DB.prepare(
        "INSERT INTO scans (link_id, scanned_at, country, device_type, os, referrer, is_bot) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(link.id, now, "IE", "mobile", "ios", null, 0),
    ]);

    await env.DB.prepare("DELETE FROM links WHERE id = ?").bind(link.id).run();

    const left = await env.DB.prepare(
      "SELECT (SELECT count(*) FROM designs) AS designs, (SELECT count(*) FROM scans) AS scans",
    ).first<{ designs: number; scans: number }>();
    expect(left).toEqual({ designs: 0, scans: 0 });
  });

  it("rejects a logo over the cap and a duplicate slug", async () => {
    const now = Date.now();
    const insertLink =
      "INSERT INTO links (slug, destination, created_at, updated_at) VALUES (?, ?, ?, ?)";
    await env.DB.prepare(insertLink).bind("dup23", "https://example.com/", now, now).run();
    await expect(
      env.DB.prepare(insertLink).bind("dup23", "https://example.org/", now, now).run(),
    ).rejects.toThrow(/UNIQUE/);

    const link = await env.DB.prepare("SELECT id FROM links WHERE slug = ?")
      .bind("dup23")
      .first<{ id: number }>();
    const tooBig = new Uint8Array(LOGO_MAX_BYTES + 1);
    await expect(
      env.DB.prepare(
        "INSERT INTO designs (link_id, options, logo, logo_mime, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(link?.id, "{}", tooBig.buffer, "image/png", now)
        .run(),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("contract", () => {
  it("has a slug alphabet without look-alike characters", () => {
    expect(SLUG_ALPHABET).not.toMatch(/[01ilo]/);
    expect(new Set(SLUG_ALPHABET).size).toBe(SLUG_ALPHABET.length);
    expect(checkSlug(SLUG_ALPHABET.slice(0, RANDOM_SLUG_LENGTH))).toBeNull();
  });

  it("validates slugs and destinations", () => {
    expect(checkSlug("my-code")).toBeNull();
    expect(checkSlug("admin")).toBe("reserved_slug");
    expect(checkSlug("favicon.ico")).toBe("reserved_slug");
    expect(checkSlug("Has Space")).toBe("invalid_slug");
    expect(checkSlug("-edge")).toBe("invalid_slug");
    expect(isValidDestination("https://example.com/path?q=1")).toBe(true);
    expect(isValidDestination("javascript:alert(1)")).toBe(false);
    expect(isValidDestination("example.com")).toBe(false);
  });
});
