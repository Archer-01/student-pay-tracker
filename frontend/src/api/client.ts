import i18n from "../i18n";
import { reportLive, reportOffline, reportStored } from "../lib/connectivity";
import { DATA_CHANGED_EVENT } from "../lib/offlineData";

// Relative by default → same-origin, served through the Vite dev proxy (see vite.config.ts), which avoids
// CORS. Override with VITE_API_BASE_URL (e.g. an absolute URL) when the backend is reachable directly.
const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export type ValidationDetail = { loc: (string | number)[]; msg: string; type: string };

/** How long a payment may go unanswered before it counts as no network (`recordPayment`). */
export const WRITE_TIMEOUT_MS = 15_000;

/**
 * Called whenever the API answers 401 — i.e. the session cookie is missing, expired, or was
 * revoked. `AuthProvider` registers a handler that drops to the login screen.
 *
 * A module-level hook rather than a React import because this file must stay framework-free: it
 * is imported by non-component code, and importing a context here would be a cycle.
 */
let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

/**
 * The session cookie is HttpOnly, so it is never visible to this code — `credentials: "include"`
 * is what makes the browser attach it. Required on *every* request, including the PDF downloads.
 */
const CREDENTIALS: RequestCredentials = "include";

function handleUnauthorized(status: number): void {
  if (status === 401) onUnauthorized?.();
}

export class ApiError extends Error {
  status: number;
  detail: string | ValidationDetail[];
  /** Stable machine string on domain errors (400/404/409), e.g. "student_not_found". Undefined for 422. */
  code?: string;
  /**
   * The answer came from Ardoise's server (a JSON body with `detail`), not from something in
   * between: a Wi-Fi login page or a proxy answering 403/404 with HTML. Only Ardoise's own
   * answer can refuse a kept payment (decision 0017).
   */
  fromServer: boolean;

  constructor(status: number, detail: string | ValidationDetail[], code?: string, fromServer = true) {
    super(ApiError.describe(detail));
    this.status = status;
    this.detail = detail;
    this.code = code;
    this.fromServer = fromServer;
  }

  /**
   * Human-readable text for either `detail` shape the backend uses: an already-localized string
   * for domain errors, or a 422 array flattened to "field: message".
   *
   * Computed here and handed to `super` rather than exposed as a getter. `Error`'s constructor
   * assigns `message` as an *own* property on the instance, and an own data property shadows a
   * prototype getter — so a `get message()` on the subclass is never called, and every validation
   * error read back as the literal "Validation error".
   */
  private static describe(detail: string | ValidationDetail[]): string {
    if (typeof detail === "string") return detail;
    return detail.map((d) => `${d.loc.at(-1)}: ${d.msg}`).join("; ");
  }
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /**
   * Give up after this long without an answer, as if the network had failed. Only for a write
   * that is safe to send again (a payment, by its key): any other write cut off after reaching
   * the server would be typed twice.
   */
  timeoutMs?: number;
};

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  // Second arg is the base for a relative BASE_URL (e.g. "/api/v1"); it's ignored when BASE_URL is absolute.
  const url = new URL(`${BASE_URL}${path}`, window.location.origin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

// Writes sent and not yet answered. The app doesn't reload itself to a new version meanwhile
// (lib/appUpdate.ts): an online tick or a payment's « Annuler » is noted on the phone only once
// its answer is in, and a reload would drop it unnoted.
let writesInFlight = 0;

/** Whether a write was sent and its answer (or failure) hasn't been handled yet. */
export function writesPending(): boolean {
  return writesInFlight > 0;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const write = (options.method ?? "GET") !== "GET";
  if (write) writesInFlight += 1;
  try {
    return await send<T>(path, options);
  } finally {
    if (write) writesInFlight -= 1;
  }
}

async function send<T>(path: string, { method = "GET", body, query, timeoutMs }: RequestOptions): Promise<T> {
  let res: Response;
  // A payment that never answers (a signal too weak to fail) is given up after a while, as if the
  // network had failed: kept, it goes again later by its key, rather than blocking every sending
  // behind it.
  const controller = new AbortController();
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(), timeoutMs);
  try {
    res = await fetch(buildUrl(path, query), {
      method,
      credentials: CREDENTIALS,
      headers: {
        "Accept-Language": i18n.language,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch {
    // No network at all. Reads are answered by the service worker when it can; this is what
    // reaches a write (never stored or replayed) or a read with no worker installed.
    reportOffline();
    throw new ApiError(0, i18n.t("errors.network"), "network");
  } finally {
    clearTimeout(timer);
  }

  // The service worker stamps a stored copy with when it was saved (sw/service-worker.js).
  const savedAt = res.headers.get("x-ardoise-saved-at");
  if (savedAt) reportStored(savedAt);

  if (!res.ok) {
    handleUnauthorized(res.status);
    const payload = await res.json().catch(() => null);
    if (payload?.code === "offline") {
      // Offline, and this screen was never opened online: nothing stored to show.
      reportOffline();
      throw new ApiError(res.status, i18n.t("errors.offline"), "offline");
    }
    if (!savedAt) reportLive();
    throw new ApiError(res.status, payload?.detail ?? res.statusText, payload?.code, payload?.detail !== undefined);
  }
  if (!savedAt) reportLive();
  // A change the server accepted: the copy kept for offline use is now behind (useOfflineWarmup).
  if (method !== "GET") window.dispatchEvent(new Event(DATA_CHANGED_EVENT));

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/**
 * Trigger a file download (e.g. a PDF export). Goes through fetch→blob rather than a plain
 * `<a href>` so errors surface as an ApiError instead of a downloaded error page — and, since
 * auth landed, so the request is a credentialed one the gated API will actually answer.
 * Content-type agnostic: whatever bytes the endpoint returns are saved under `filename`.
 */
export async function downloadFile(path: string, filename: string, query?: RequestOptions["query"]) {
  // `lang` drives the localized export (headers + status column) the backend renders.
  const res = await fetch(buildUrl(path, { lang: i18n.language, ...query }), {
    credentials: CREDENTIALS,
  });

  if (!res.ok) {
    handleUnauthorized(res.status);
    const payload = await res.json().catch(() => null);
    throw new ApiError(res.status, payload?.detail ?? res.statusText, payload?.code);
  }

  const blob = await res.blob();
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: filename,
  });
  a.click();
  URL.revokeObjectURL(a.href);
}
