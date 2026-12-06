import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  checkSlug,
  DEFAULT_DESIGN_OPTIONS,
  DESTINATION_MAX_LENGTH,
  type LinkResponse,
  type ListLinksResponse,
  RANDOM_SLUG_LENGTH,
  RESERVED_SLUGS,
  SLUG_ALPHABET,
  SLUG_MAX_LENGTH,
} from "../src/shared/contract";
import { randomSlug } from "../src/worker/api/links";
import { api, countRows, createLink, expectError, seedScans } from "./api-helpers";

describe("creating links", () => {
  it("generates a random slug from the look-alike-free alphabet", async () => {
    const before = Date.now();
    const response = await api("POST", "/api/links", { destination: "https://example.com/a?b=1" });
    expect(response.status).toBe(201);
    const { link } = await response.json<LinkResponse>();

    expect(link.slug).toHaveLength(RANDOM_SLUG_LENGTH);
    for (const char of link.slug) expect(SLUG_ALPHABET).toContain(char);
    expect(link.destination).toBe("https://example.com/a?b=1");
    expect(link.id).toBeGreaterThan(0);
    expect(link.createdAt).toBeGreaterThanOrEqual(before);
    expect(link.updatedAt).toBe(link.createdAt);
  });

  it("treats an empty slug as a request for a random one", async () => {
    for (const slug of ["", "   ", null]) {
      const response = await api("POST", "/api/links", {
        destination: "https://example.com/",
        slug,
      });
      expect(response.status).toBe(201);
      expect((await response.json<LinkResponse>()).link.slug).toHaveLength(RANDOM_SLUG_LENGTH);
    }
  });

  it("draws random slugs that are valid, varied and use the whole alphabet", () => {
    const slugs = Array.from({ length: 2000 }, randomSlug);
    for (const slug of slugs) {
      expect(slug).toHaveLength(RANDOM_SLUG_LENGTH);
      expect(checkSlug(slug)).toBeNull();
    }
    expect(new Set(slugs).size).toBeGreaterThan(1990);
    expect(new Set(slugs.join(""))).toEqual(new Set(SLUG_ALPHABET));
  });

  it("accepts a custom slug and stores it lower-case", async () => {
    const link = await createLink("https://example.com/", "  My-Code-1 ");
    expect(link.slug).toBe("my-code-1");
    const longest = "a".repeat(SLUG_MAX_LENGTH);
    expect((await createLink("https://example.com/", longest)).slug).toBe(longest);
  });

  it("rejects malformed custom slugs", async () => {
    const slugs = [
      "has space",
      "-edge",
      "edge-",
      "under_score",
      "sl/ash",
      "dot.ted",
      "émoji",
      "a".repeat(SLUG_MAX_LENGTH + 1),
    ];
    for (const slug of slugs) {
      const response = await api("POST", "/api/links", {
        destination: "https://example.com/",
        slug,
      });
      await expectError(response, "invalid_slug", "slug");
    }
    const response = await api("POST", "/api/links", {
      destination: "https://example.com/",
      slug: 7,
    });
    await expectError(response, "invalid_slug", "slug");
  });

  it("rejects every reserved path as a slug, whatever its case", async () => {
    for (const slug of [...RESERVED_SLUGS, "Admin", "API"]) {
      const response = await api("POST", "/api/links", {
        destination: "https://example.com/",
        slug,
      });
      await expectError(response, "reserved_slug", "slug");
    }
  });

  it("answers a duplicate slug with a conflict and keeps the original", async () => {
    const first = await createLink("https://example.com/first", "taken-slug");
    for (const slug of ["taken-slug", "TAKEN-slug"]) {
      const response = await api("POST", "/api/links", {
        destination: "https://example.org/",
        slug,
      });
      await expectError(response, "slug_taken", "slug");
    }
    const { link } = await (await api("GET", `/api/links/${first.id}`)).json<LinkResponse>();
    expect(link.destination).toBe("https://example.com/first");
    const row = await env.DB.prepare("SELECT count(*) AS n FROM links WHERE slug = ?")
      .bind("taken-slug")
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("accepts only http and https destinations", async () => {
    const bad = [
      "javascript:alert(1)",
      "ftp://example.com/file",
      "data:text/html,hi",
      "example.com",
      "//example.com",
      "https:example.com",
      "https://",
      "https://exa mple.com/",
      "https://example.com/\nX-Injected: 1",
      `https://example.com/${"a".repeat(DESTINATION_MAX_LENGTH)}`,
      "",
      42,
      null,
      undefined,
    ];
    for (const destination of bad) {
      const response = await api("POST", "/api/links", { destination });
      await expectError(response, "invalid_destination", "destination");
    }
    for (const destination of ["http://example.com", "HTTPS://Example.com/Path?q=1#frag"]) {
      expect((await createLink(destination)).destination).toBe(destination);
    }
  });

  it("rejects bodies that are not JSON objects", async () => {
    for (const body of ["not json", "[]", '"text"', "null"]) {
      await expectError(await api("POST", "/api/links", body), "bad_request");
    }
    await expectError(await api("POST", "/api/links"), "bad_request");
  });
});

describe("reading links", () => {
  it("lists links newest first with scan numbers that leave bots out", async () => {
    const scanned = await createLink("https://example.com/scanned");
    const unscanned = await createLink("https://example.com/unscanned");
    await seedScans(scanned, [
      { at: 1_000 },
      { at: 5_000 },
      { at: 3_000 },
      { at: 9_000, bot: true },
    ]);

    const response = await api("GET", "/api/links");
    expect(response.status).toBe(200);
    const { links } = await response.json<ListLinksResponse>();
    const ids = links.map((link) => link.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));

    expect(links.find((link) => link.id === scanned.id)).toEqual({
      ...scanned,
      scanCount: 3,
      lastScanAt: 5_000,
    });
    expect(links.find((link) => link.id === unscanned.id)).toEqual({
      ...unscanned,
      scanCount: 0,
      lastScanAt: null,
    });
  });

  it("returns one link, and 404 for one that does not exist", async () => {
    const link = await createLink("https://example.com/one");
    const response = await api("GET", `/api/links/${link.id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ link });
    await expectError(await api("GET", "/api/links/999999"), "not_found");
  });
});

describe("updating links", () => {
  it("changes the destination and nothing else", async () => {
    const link = await createLink("https://example.com/old", "update-me");
    const response = await api("PATCH", `/api/links/${link.id}`, {
      destination: "https://example.org/new",
    });
    expect(response.status).toBe(200);
    const { link: updated } = await response.json<LinkResponse>();
    expect(updated).toEqual({
      ...link,
      destination: "https://example.org/new",
      updatedAt: updated.updatedAt,
    });
    expect(updated.updatedAt).toBeGreaterThanOrEqual(link.updatedAt);
    expect(await (await api("GET", `/api/links/${link.id}`)).json()).toEqual({ link: updated });
  });

  it("validates the new destination", async () => {
    const link = await createLink("https://example.com/keep");
    for (const destination of ["javascript:alert(1)", "example.com", "", undefined]) {
      const response = await api("PATCH", `/api/links/${link.id}`, { destination });
      await expectError(response, "invalid_destination", "destination");
    }
    const { link: after } = await (await api("GET", `/api/links/${link.id}`)).json<LinkResponse>();
    expect(after).toEqual(link);
  });

  it("refuses to change the slug", async () => {
    const link = await createLink("https://example.com/", "fixed-slug");
    const response = await api("PATCH", `/api/links/${link.id}`, {
      destination: "https://example.org/",
      slug: "new-slug",
    });
    await expectError(response, "bad_request", "slug");
    const { link: after } = await (await api("GET", `/api/links/${link.id}`)).json<LinkResponse>();
    expect(after).toEqual(link);

    const echoed = await api("PATCH", `/api/links/${link.id}`, {
      destination: "https://example.org/",
      slug: "fixed-slug",
    });
    expect(echoed.status).toBe(200);
  });

  it("answers 404 for a link that does not exist", async () => {
    const response = await api("PATCH", "/api/links/999999", {
      destination: "https://example.com/",
    });
    await expectError(response, "not_found");
  });
});

describe("deleting links", () => {
  it("removes the link together with its design and scans, and only those", async () => {
    const doomed = await createLink("https://example.com/doomed", "doomed");
    const kept = await createLink("https://example.com/kept", "kept");
    for (const link of [doomed, kept]) {
      const saved = await api("PUT", `/api/links/${link.id}/design`, {
        options: DEFAULT_DESIGN_OPTIONS,
        logo: { mimeType: "image/png", data: btoa("logo-bytes") },
      });
      expect(saved.status).toBe(200);
      await seedScans(link, [{ at: 1_000 }, { at: 2_000, bot: true }]);
    }

    const response = await api("DELETE", `/api/links/${doomed.id}`);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");

    expect(await countRows("links", doomed.id)).toBe(0);
    expect(await countRows("designs", doomed.id)).toBe(0);
    expect(await countRows("scans", doomed.id)).toBe(0);
    expect(await countRows("links", kept.id)).toBe(1);
    expect(await countRows("designs", kept.id)).toBe(1);
    expect(await countRows("scans", kept.id)).toBe(2);

    await expectError(await api("GET", `/api/links/${doomed.id}`), "not_found");
    await expectError(await api("GET", `/api/links/${doomed.id}/design`), "not_found");
    await expectError(await api("GET", `/api/links/${doomed.id}/stats`), "not_found");
    await expectError(await api("DELETE", `/api/links/${doomed.id}`), "not_found");

    // The slug is free again.
    expect((await createLink("https://example.com/again", "doomed")).slug).toBe("doomed");
  });
});

describe("routing", () => {
  it("answers unsupported methods with 405 and the allowed methods", async () => {
    const link = await createLink();
    const cases: [string, string, string][] = [
      ["DELETE", "/api/links", "GET, POST"],
      ["POST", `/api/links/${link.id}`, "GET, PATCH, DELETE"],
      ["PUT", `/api/links/${link.id}`, "GET, PATCH, DELETE"],
      ["POST", `/api/links/${link.id}/design`, "GET, PUT"],
      ["POST", `/api/links/${link.id}/stats`, "GET"],
    ];
    for (const [method, path, allow] of cases) {
      const response = await api(method, path);
      expect(response.headers.get("Allow"), `${method} ${path}`).toBe(allow);
      await expectError(response, "method_not_allowed");
    }
  });

  it("answers 404 for ids that are not numbers", async () => {
    await expectError(await api("GET", "/api/links/abc"), "not_found");
    await expectError(await api("GET", "/api/links/1/unknown"), "not_found");
  });
});
