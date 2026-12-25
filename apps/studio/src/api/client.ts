/** An error answer of the API: `{ error: { code, message, details } }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

/** A 401 means the session ended: a full-page move to the sign-in page, back here afterwards. */
function onUnauthorized(): void {
  const here = window.location.pathname + window.location.search;
  window.location.assign(`/sign-in?returnTo=${encodeURIComponent(here)}`);
}

/** How long a JSON request may take before it fails with `timeout`. */
const REQUEST_TIMEOUT_MS = 30_000;
/** How long an upload may take before it fails with `timeout`. */
const UPLOAD_TIMEOUT_MS = 300_000;

export type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Leave a 401 to the caller instead of moving to the sign-in page. */
  allowUnauthorized?: boolean;
  signal?: AbortSignal;
  /** Overrides how long the request may take. */
  timeoutMs?: number;
};

function headers(json: boolean): Headers {
  const result = new Headers({ "X-Forge-Studio": "1", Accept: "application/json" });
  if (json) result.set("Content-Type", "application/json");
  return result;
}

async function toError(response: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const error = (body as { error?: { code?: string; message?: string; details?: unknown } })?.error;
  return new ApiError(
    response.status,
    error?.code ?? `http_${response.status}`,
    error?.message ?? response.statusText,
    error?.details,
  );
}

async function send(
  path: string,
  init: RequestInit,
  options: RequestOptions,
  timeoutMs: number,
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(path, { ...init, signal, credentials: "same-origin" });
  } catch (error) {
    if (timeout.aborted) throw new ApiError(0, "timeout", "The request took too long.");
    throw error;
  }
  if (response.ok) return response;
  const error = await toError(response);
  if (response.status === 401 && !options.allowUnauthorized) onUnauthorized();
  throw error;
}

/** The path with the values of `query` that are set. */
export function withQuery(path: string, query: RequestOptions["query"]): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) params.set(key, String(value));
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

/** A JSON request to the API; resolves to the parsed body, or `undefined` for `204`. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const hasBody = options.body !== undefined;
  const response = await send(
    withQuery(path, options.query),
    {
      method: options.method ?? "GET",
      headers: headers(hasBody),
      body: hasBody ? JSON.stringify(options.body) : undefined,
    },
    options,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** A multipart upload; resolves to the parsed body. */
export async function upload<T>(path: string, form: FormData): Promise<T> {
  const response = await send(
    path,
    { method: "POST", headers: headers(false), body: form },
    {},
    UPLOAD_TIMEOUT_MS,
  );
  return (await response.json()) as T;
}
