import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESERVED_SLUGS } from "../src/shared/contract";
import { handlePublic, slugFromPath } from "../src/worker/redirect";

const ORIGIN = "https://q.example.com";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

interface ScanRow {
  link_id: number;
  scanned_at: number;
  country: string | null;
  device_type: string;
  os: string;
  referrer: string | null;
  is_bot: number;
}

async function addLink(slug: string, destination: string): Promise<number> {
  const now = Date.now();
  const row = await env.DB.prepare(
    "INSERT INTO links (slug, destination, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING id",
  )
    .bind(slug, destination, now, now)
    .first<{ id: number }>();
  if (!row) throw new Error("insert returned no row");
  return row.id;
}

async function scans(): Promise<ScanRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT link_id, scanned_at, country, device_type, os, referrer, is_bot FROM scans ORDER BY id",
  ).all<ScanRow>();
  return results;
}

/** Runs the handler directly and waits for its `waitUntil` work to settle. */
async function visit(
  path: string,
  init: RequestInit<IncomingRequestCfProperties> = {},
  testEnv: Env = env,
): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await handlePublic(new Request(`${ORIGIN}${path}`, init), testEnv, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

/** The real bindings with a database that counts, and can fail, its statements. */
function envWithDb(prepare: (sql: string) => D1PreparedStatement): Env {
  return { ...env, DB: { ...env.DB, prepare } as D1Database };
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM scans"), env.DB.prepare("DELETE FROM links")]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hit", () => {
  it("redirects with 302, no-store and the link's destination", async () => {
    await addLink("abc23", "https://example.com/landing?x=1#top");
    const response = await SELF.fetch(`${ORIGIN}/abc23`, { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Location")).toBe("https://example.com/landing?x=1#top");
  });

  it("matches the slug case-insensitively and ignores a trailing slash and the query", async () => {
    await addLink("my-code", "http://example.org/");
    for (const path of ["/MY-Code", "/my-code/", "/my-code?utm=1"]) {
      const response = await visit(path, { headers: { "User-Agent": IPHONE } });
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Location"), path).toBe("http://example.org/");
    }
  });

  it("records the scan fields and no IP address", async () => {
    const linkId = await addLink("abc23", "https://example.com/");
    const before = Date.now();
    await visit("/abc23", {
      headers: {
        "User-Agent": IPHONE,
        Referer: "https://News.Example.com/story?id=1",
        "CF-Connecting-IP": "203.0.113.9",
        "X-Forwarded-For": "203.0.113.9",
      },
      cf: { country: "IE" } as unknown as IncomingRequestCfProperties,
    });

    const rows = await scans();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      link_id: linkId,
      country: "IE",
      device_type: "mobile",
      os: "ios",
      referrer: "news.example.com",
      is_bot: 0,
    });
    expect(row?.scanned_at).toBeGreaterThanOrEqual(before);
    expect(row?.scanned_at).toBeLessThanOrEqual(Date.now());
    expect(JSON.stringify(row)).not.toContain("203.0.113.9");

    const columns = await env.DB.prepare("SELECT name FROM pragma_table_info('scans')").all<{
      name: string;
    }>();
    expect(columns.results.map((column) => column.name).sort()).toEqual([
      "country",
      "device_type",
      "id",
      "is_bot",
      "link_id",
      "os",
      "referrer",
      "scanned_at",
    ]);
  });

  it("stores null for an unknown country and a missing or unparseable referrer", async () => {
    await addLink("abc23", "https://example.com/");
    await visit("/abc23", { headers: { "User-Agent": IPHONE } });
    await visit("/abc23", {
      headers: { "User-Agent": IPHONE, Referer: "not a url" },
      cf: { country: "XX" } as unknown as IncomingRequestCfProperties,
    });
    await visit("/abc23", {
      headers: { "User-Agent": IPHONE },
      cf: { country: "T1" } as unknown as IncomingRequestCfProperties,
    });
    const rows = await scans();
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({ country: null, referrer: null });
  });

  it("redirects a HEAD request without counting it as a scan", async () => {
    await addLink("abc23", "https://example.com/");
    const response = await visit("/abc23", { method: "HEAD", headers: { "User-Agent": IPHONE } });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://example.com/");
    expect(await scans()).toHaveLength(0);
  });

  it("serves only http and https destinations", async () => {
    // The schema rejects other schemes, so a bad row is simulated at the binding.
    const prepare = (sql: string) =>
      sql.startsWith("SELECT")
        ? env.DB.prepare("SELECT 7 AS id, 'javascript:alert(1)' AS destination WHERE ? IS NOT NULL")
        : env.DB.prepare(sql);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await visit(
      "/abc23",
      { headers: { "User-Agent": IPHONE } },
      envWithDb(prepare),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("Location")).toBeNull();
    expect(await scans()).toHaveLength(0);
  });
});

describe("miss", () => {
  it("returns a plain 404 page for an unknown slug", async () => {
    const response = await SELF.fetch(`${ORIGIN}/nope9`, { redirect: "manual" });
    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    expect(response.headers.get("Location")).toBeNull();
    expect(await response.text()).toContain("Not found");
    expect(await scans()).toHaveLength(0);
  });

  it("returns 404 without a lookup for paths that cannot be a slug", async () => {
    const prepare = vi.fn((sql: string) => env.DB.prepare(sql));
    for (const path of ["/abc23/extra", "/has%20space", "/-edge", "/%E0%A4%A", "/a.b", "//"]) {
      const response = await visit(path, {}, envWithDb(prepare));
      expect(response.status, path).toBe(404);
    }
    expect(prepare).not.toHaveBeenCalled();
  });

  it("rejects methods other than GET and HEAD", async () => {
    await addLink("abc23", "https://example.com/");
    const response = await visit("/abc23", { method: "POST" });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
    expect(await scans()).toHaveLength(0);
  });

  it("answers 503, not an exception, when the lookup fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const prepare = () => {
      throw new Error("D1 is down");
    };
    const response = await visit("/abc23", {}, envWithDb(prepare));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("root", () => {
  it("redirects to the admin", async () => {
    const response = await SELF.fetch(`${ORIGIN}/`, { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/admin");
  });
});

describe("reserved paths", () => {
  it("never resolve as slugs and are not looked up in D1", async () => {
    const prepare = vi.fn((sql: string) => env.DB.prepare(sql));
    const paths = [
      ...RESERVED_SLUGS.map((name) => `/${name}`),
      "/ADMIN",
      "/Api/",
      "/favicon.ico",
      "/.well-known/security.txt",
      "/cdn-cgi/trace",
    ];
    for (const path of paths) {
      expect(slugFromPath(path), path).toBeNull();
      const response = await visit(path, {}, envWithDb(prepare));
      expect(response.status, path).toBe(404);
      expect(response.headers.get("Location"), path).toBeNull();
    }
    expect(prepare).not.toHaveBeenCalled();
  });

  it("stay with the admin and the API when requested through the Worker", async () => {
    const admin = await SELF.fetch(`${ORIGIN}/admin/`, { redirect: "manual" });
    expect(admin.status).toBe(200);
    expect(admin.headers.get("Content-Type")).toContain("text/html");
    const api = await SELF.fetch(`${ORIGIN}/api/no-such-route`, { redirect: "manual" });
    expect(api.headers.get("Content-Type")).toContain("application/json");
    expect(api.headers.get("Location")).toBeNull();
  });
});

describe("logging failure", () => {
  it("still redirects when the scan insert rejects", async () => {
    await addLink("abc23", "https://example.com/");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const prepare = (sql: string) => {
      if (sql.startsWith("INSERT INTO scans")) {
        // A constraint failure: D1 rejects when the statement runs.
        return env.DB.prepare(sql.replace("INSERT INTO scans", "INSERT INTO no_such_table"));
      }
      return env.DB.prepare(sql);
    };

    const response = await visit(
      "/abc23",
      { headers: { "User-Agent": IPHONE } },
      envWithDb(prepare),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Location")).toBe("https://example.com/");
    expect(logged).toHaveBeenCalledWith("Scan logging failed", expect.anything());
    expect(await scans()).toHaveLength(0);
  });

  it("still redirects when preparing the insert throws", async () => {
    await addLink("abc23", "https://example.com/");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const prepare = (sql: string) => {
      if (sql.startsWith("INSERT")) throw new Error("D1 is down");
      return env.DB.prepare(sql);
    };

    const response = await visit(
      "/abc23",
      { headers: { "User-Agent": IPHONE } },
      envWithDb(prepare),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://example.com/");
    expect(logged).toHaveBeenCalledWith("Scan logging failed", expect.anything());
  });

  it("does not wait for the scan write before answering", async () => {
    await addLink("abc23", "https://example.com/");
    let releaseInsert: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseInsert = resolve;
    });
    const prepare = (sql: string) => {
      const statement = env.DB.prepare(sql);
      if (!sql.startsWith("INSERT")) return statement;
      return {
        bind: (...values: unknown[]) => {
          const bound = statement.bind(...values);
          return { run: async () => gate.then(() => bound.run()) };
        },
      } as unknown as D1PreparedStatement;
    };

    const ctx = createExecutionContext();
    const response = await handlePublic(
      new Request(`${ORIGIN}/abc23`, { headers: { "User-Agent": IPHONE } }),
      envWithDb(prepare),
      ctx,
    );
    expect(response.status).toBe(302);
    expect(await scans()).toHaveLength(0);

    releaseInsert();
    await waitOnExecutionContext(ctx);
    expect(await scans()).toHaveLength(1);
  });
});

describe("bot flagging", () => {
  it("flags crawlers and link-preview fetchers on the scan row, and still redirects", async () => {
    await addLink("abc23", "https://example.com/");
    const bots = [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "WhatsApp/2.23.20.0",
      "curl/8.7.1",
    ];
    for (const userAgent of bots) {
      const response = await visit("/abc23", { headers: { "User-Agent": userAgent } });
      expect(response.status, userAgent).toBe(302);
    }
    const noUserAgent = await visit("/abc23");
    expect(noUserAgent.status).toBe(302);

    const rows = await scans();
    expect(rows).toHaveLength(bots.length + 1);
    for (const row of rows) expect(row.is_bot).toBe(1);
  });

  it("flags browser prefetches and does not flag a person", async () => {
    await addLink("abc23", "https://example.com/");
    await visit("/abc23", {
      headers: { "User-Agent": IPHONE, "Sec-Purpose": "prefetch;prerender" },
    });
    await visit("/abc23", { headers: { "User-Agent": IPHONE } });
    expect((await scans()).map((row) => row.is_bot)).toEqual([1, 0]);
  });
});
