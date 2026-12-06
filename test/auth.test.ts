import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiErrorBody } from "../src/shared/contract";
import {
  ACCESS_DEV_BYPASS_VALUE,
  ACCESS_JWT_HEADER,
  resetAccessKeyCache,
} from "../src/worker/auth";
import worker from "../src/worker/index";

const TEAM_DOMAIN = "example-team.cloudflareaccess.com";
const ISSUER = `https://${TEAM_DOMAIN}`;
const CERTS_URL = `${ISSUER}/cdn-cgi/access/certs`;
const AUD = "4714c1358e65fe4b408ad6d432a5f878f08194bdb4752441fd56faefa9b2b6f2";
const KID = "test-key-1";

const RS256 = {
  name: "RSASSA-PKCS1-v1_5",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
};

/** The Worker's environment as production has it: Access configured, no bypass. */
const accessEnv: Env = {
  ...env,
  ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  ACCESS_AUD: AUD,
  ACCESS_DEV_BYPASS: undefined,
};

let signingKey: CryptoKeyPair;
let otherKey: CryptoKeyPair;
let jwks: { keys: JsonWebKey[] };
let certsFetches = 0;
let certsResponse: () => Response;

function base64Url(input: string | ArrayBuffer): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

interface TokenOptions {
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  key?: CryptoKey;
}

async function makeToken({ claims = {}, header = {}, key }: TokenOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = base64Url(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT", ...header }));
  const body = base64Url(
    JSON.stringify({
      iss: ISSUER,
      aud: [AUD],
      email: "owner@example.com",
      iat: now - 10,
      nbf: now - 10,
      exp: now + 3600,
      ...claims,
    }),
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key ?? signingKey.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${base64Url(signature)}`;
}

async function call(path: string, token?: string | null, testEnv: Env = accessEnv) {
  const headers = new Headers();
  if (token) headers.set(ACCESS_JWT_HEADER, token);
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://q.example.com${path}`, { headers, redirect: "manual" }),
    testEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function expectRejected(response: Response, status: 401 | 403) {
  expect(response.status).toBe(status);
  const body = await response.json<ApiErrorBody>();
  expect(body.error.code).toBe(status === 401 ? "unauthorized" : "forbidden");
}

beforeAll(async () => {
  signingKey = (await crypto.subtle.generateKey(RS256, true, ["sign", "verify"])) as CryptoKeyPair;
  otherKey = (await crypto.subtle.generateKey(RS256, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", signingKey.publicKey)) as JsonWebKey;
  jwks = { keys: [{ ...jwk, kid: KID, alg: "RS256", use: "sig" } as JsonWebKey] };
});

beforeEach(() => {
  resetAccessKeyCache();
  certsFetches = 0;
  certsResponse = () => Response.json(jwks);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== CERTS_URL) throw new Error(`Unexpected fetch of ${url}`);
    certsFetches++;
    return certsResponse();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Access verification", () => {
  it("lets a valid token through to the API and the admin pages", async () => {
    const token = await makeToken();
    expect((await call("/api/links", token)).status).toBe(200);
    expect((await call("/admin/", token)).status).toBe(200);
  });

  it("accepts the audience as a plain string and the team domain as a URL", async () => {
    const token = await makeToken({ claims: { aud: AUD } });
    const urlEnv = { ...accessEnv, ACCESS_TEAM_DOMAIN: `${ISSUER}/` };
    expect((await call("/api/links", token, urlEnv)).status).toBe(200);
  });

  it("answers 401 when no token is presented", async () => {
    for (const path of ["/api/links", "/api", "/admin", "/admin/", "/admin/stats/"]) {
      await expectRejected(await call(path), 401);
    }
    expect(certsFetches).toBe(0);
  });

  it("rejects a token signed by another key", async () => {
    const token = await makeToken({ key: otherKey.privateKey });
    await expectRejected(await call("/api/links", token), 403);
  });

  it("rejects a token whose claims were altered after signing", async () => {
    const [head, , signature] = (await makeToken({ claims: { aud: ["someone-else"] } })).split(".");
    const [, forgedBody] = (await makeToken({ key: otherKey.privateKey })).split(".");
    await expectRejected(await call("/api/links", `${head}.${forgedBody}.${signature}`), 403);
  });

  it("rejects a token for another audience", async () => {
    const token = await makeToken({ claims: { aud: ["another-application"] } });
    await expectRejected(await call("/api/links", token), 403);
  });

  it("rejects an expired token", async () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    const token = await makeToken({ claims: { exp: past, nbf: past - 60, iat: past - 60 } });
    await expectRejected(await call("/api/links", token), 403);
  });

  it("rejects a token without an expiry, one not yet valid and one from another issuer", async () => {
    const future = Math.floor(Date.now() / 1000) + 3600;
    for (const claims of [
      { exp: undefined },
      { nbf: future },
      { iss: "https://other-team.cloudflareaccess.com" },
    ]) {
      await expectRejected(await call("/api/links", await makeToken({ claims })), 403);
    }
  });

  it("rejects unsigned, unknown-key and malformed tokens", async () => {
    const unsigned = (await makeToken({ header: { alg: "none" } })).replace(/\.[^.]*$/, ".");
    const tokens = [
      unsigned,
      await makeToken({ header: { alg: "HS256" } }),
      await makeToken({ header: { kid: "rotated-away" } }),
      "not-a-jwt",
      "a.b.c",
    ];
    for (const token of tokens) {
      await expectRejected(await call("/api/links", token), 403);
    }
  });

  it("fetches the key set once and reuses it", async () => {
    const token = await makeToken();
    for (let i = 0; i < 3; i++) expect((await call("/api/links", token)).status).toBe(200);
    expect(certsFetches).toBe(1);
  });

  it("does not refetch the key set for every unknown key id", async () => {
    const unknown = await makeToken({ header: { kid: "rotated-away" } });
    for (let i = 0; i < 3; i++) await expectRejected(await call("/api/links", unknown), 403);
    expect(certsFetches).toBe(1);
  });
});

describe("failing closed", () => {
  it("rejects everything when the Access settings are missing", async () => {
    const token = await makeToken();
    for (const settings of [
      { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" },
      { ACCESS_TEAM_DOMAIN: TEAM_DOMAIN, ACCESS_AUD: "" },
      { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: AUD },
      { ACCESS_TEAM_DOMAIN: "not a domain", ACCESS_AUD: AUD },
    ]) {
      const testEnv = { ...accessEnv, ...settings };
      await expectRejected(await call("/api/links", token, testEnv), 403);
      await expectRejected(await call("/admin/", null, testEnv), 403);
    }
    expect(certsFetches).toBe(0);
  });

  it("rejects when the key set cannot be fetched", async () => {
    const token = await makeToken();
    certsResponse = () => new Response("unavailable", { status: 503 });
    await expectRejected(await call("/api/links", token), 403);

    certsResponse = () => {
      throw new Error("network down");
    };
    resetAccessKeyCache();
    await expectRejected(await call("/api/links", token), 403);

    certsResponse = () => Response.json({ keys: [] });
    resetAccessKeyCache();
    await expectRejected(await call("/api/links", token), 403);
  });

  it("keeps public paths open whatever the Access settings are", async () => {
    const response = await call("/abc23", null, { ...accessEnv, ACCESS_TEAM_DOMAIN: "" });
    expect([401, 403]).not.toContain(response.status);
  });
});

describe("local development bypass", () => {
  const bypassEnv: Env = {
    ...env,
    ACCESS_TEAM_DOMAIN: "",
    ACCESS_AUD: "",
    ACCESS_DEV_BYPASS: ACCESS_DEV_BYPASS_VALUE,
  };

  it("skips verification when Access is unconfigured and the bypass is set", async () => {
    expect((await call("/api/links", null, bypassEnv)).status).toBe(200);
    expect((await call("/admin/", null, bypassEnv)).status).toBe(200);
  });

  it("needs the exact bypass value", async () => {
    for (const value of ["true", "1", ""]) {
      const testEnv = { ...bypassEnv, ACCESS_DEV_BYPASS: value };
      await expectRejected(await call("/api/links", null, testEnv), 403);
    }
  });

  it("is ignored once any Access setting is present", async () => {
    const configured = { ...bypassEnv, ACCESS_TEAM_DOMAIN: TEAM_DOMAIN, ACCESS_AUD: AUD };
    await expectRejected(await call("/api/links", null, configured), 401);
    await expectRejected(await call("/api/links", null, { ...bypassEnv, ACCESS_AUD: AUD }), 403);
  });
});
