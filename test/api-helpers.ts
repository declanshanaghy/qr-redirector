import { env, SELF } from "cloudflare:test";
import type { ApiErrorBody, ApiErrorCode, Link, LinkResponse } from "../src/shared/contract";
import { API_ERROR_STATUS } from "../src/shared/contract";

/**
 * Helpers for API tests. Requests go through the whole Worker; the Vitest
 * config enables the local-development Access bypass, so no token is needed.
 */

export const ORIGIN = "https://q.example.com";

export function api(method: string, path: string, body?: unknown): Promise<Response> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  return SELF.fetch(`${ORIGIN}${path}`, init);
}

export async function createLink(destination = "https://example.com/", slug?: string) {
  const response = await api("POST", "/api/links", { destination, slug });
  if (response.status !== 201) throw new Error(`create failed: ${await response.text()}`);
  return (await response.json<LinkResponse>()).link;
}

/** Asserts the contract's error envelope and the status its code maps to. */
export async function expectError(response: Response, code: ApiErrorCode, field?: string) {
  const body = await response.json<ApiErrorBody>();
  if (body.error?.code !== code || response.status !== API_ERROR_STATUS[code]) {
    throw new Error(
      `expected ${code} (${API_ERROR_STATUS[code]}), got ${response.status} ${JSON.stringify(body)}`,
    );
  }
  if (field !== undefined && body.error.field !== field) {
    throw new Error(`expected field ${field}, got ${body.error.field}`);
  }
  if (typeof body.error.message !== "string" || body.error.message === "") {
    throw new Error("error has no message");
  }
}

export interface SeedScan {
  at: number;
  country?: string | null;
  device?: string;
  os?: string;
  referrer?: string | null;
  bot?: boolean;
}

/** Writes scan rows the way the redirect handler does. */
export async function seedScans(link: Pick<Link, "id">, scans: SeedScan[]): Promise<void> {
  const insert = env.DB.prepare(
    "INSERT INTO scans (link_id, scanned_at, country, device_type, os, referrer, is_bot) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  await env.DB.batch(
    scans.map((scan) =>
      insert.bind(
        link.id,
        scan.at,
        scan.country === undefined ? "IE" : scan.country,
        scan.device ?? "mobile",
        scan.os ?? "ios",
        scan.referrer ?? null,
        scan.bot ? 1 : 0,
      ),
    ),
  );
}

export async function countRows(table: "links" | "designs" | "scans", linkId: number) {
  const column = table === "links" ? "id" : "link_id";
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`)
    .bind(linkId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}
