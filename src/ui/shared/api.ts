import {
  type ApiErrorBody,
  type ApiErrorCode,
  apiPaths,
  type CreateLinkRequest,
  type DesignResponse,
  type LinkResponse,
  type ListLinksResponse,
  type OverviewResponse,
  type SaveDesignRequest,
  type StatsQuery,
  type StatsResponse,
  type UpdateLinkRequest,
} from "../../shared/contract";

/** A failed API call, carrying the contract's error code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { Accept: "application/json" } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { ...init.headers, "Content-Type": "application/json" };
  }
  const response = await fetch(path, init);
  if (response.ok) {
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
  let envelope: ApiErrorBody | undefined;
  try {
    envelope = (await response.json()) as ApiErrorBody;
  } catch {
    // Not JSON: an Access login page or a platform error. Fall through.
  }
  throw new ApiError(
    response.status,
    envelope?.error.code ?? "internal_error",
    envelope?.error.message ?? `Request failed (${response.status}).`,
    envelope?.error.field,
  );
}

/** Typed client for every API route. The whole admin goes through it. */
export const api = {
  listLinks: () => call<ListLinksResponse>("GET", apiPaths.links()),
  createLink: (request: CreateLinkRequest) => call<LinkResponse>("POST", apiPaths.links(), request),
  getLink: (id: number) => call<LinkResponse>("GET", apiPaths.link(id)),
  updateLink: (id: number, request: UpdateLinkRequest) =>
    call<LinkResponse>("PATCH", apiPaths.link(id), request),
  deleteLink: (id: number) => call<void>("DELETE", apiPaths.link(id)),
  getDesign: (id: number) => call<DesignResponse>("GET", apiPaths.design(id)),
  saveDesign: (id: number, request: SaveDesignRequest) =>
    call<DesignResponse>("PUT", apiPaths.design(id), request),
  getStats: (id: number, query?: StatsQuery) =>
    call<StatsResponse>("GET", apiPaths.stats(id, query)),
  getOverview: (query?: StatsQuery) => call<OverviewResponse>("GET", apiPaths.overview(query)),
};
