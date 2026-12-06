import { API_ERROR_STATUS, type ApiErrorBody, type ApiErrorCode } from "../shared/contract";

/** A JSON response. API responses are never cached. */
export function json<T>(body: T, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** An error response in the contract's envelope, with the status its code maps to. */
export function apiError(code: ApiErrorCode, message: string, field?: string): Response {
  const body: ApiErrorBody = {
    error: field === undefined ? { code, message } : { code, message, field },
  };
  return json(body, API_ERROR_STATUS[code]);
}

/** Placeholder for a route whose workstream has not landed yet. */
export function notImplemented(what: string): Response {
  return apiError("not_implemented", `${what} is not implemented yet.`);
}
