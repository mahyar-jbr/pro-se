/**
 * Typed client for every route in api/contract.ts.
 *
 *   const res = await api("POST /turn", { body: { roundId, clientTurnId, text } });
 *   const res = await api("GET /cases/:id", { params: { id } });
 *
 * Every failure becomes an ApiRequestError whose message is safe to show.
 * Signed-in calls send `Authorization: Bearer <token>`; guests send `X-Guest-Token`.
 */
import type { ApiError, ApiErrorCode, GuestRes, Routes, SpeechReq } from "../../../api/contract";
import { PRODUCT_NAME } from "../copy";

type RouteKey = keyof Routes;
type ReqOf<K extends RouteKey> = Routes[K]["req"];
type ResOf<K extends RouteKey> = Routes[K]["res"];

/** "/cases/:id" needs { id }; "/cases" needs nothing. */
type ParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;
type PathOf<K extends RouteKey> = K extends `${string} ${infer P}` ? P : never;
type Params<K extends RouteKey> = [ParamNames<PathOf<K>>] extends [never]
  ? { params?: undefined }
  : { params: Record<ParamNames<PathOf<K>>, string> };
type Body<K extends RouteKey> = [void] extends [ReqOf<K>] ? { body?: Exclude<ReqOf<K>, void> } : { body: ReqOf<K> };

type CallOptions<K extends RouteKey> = Params<K> & Body<K> & { signal?: AbortSignal };

/** Codes from the contract, plus two the browser adds. */
type ClientErrorCode = ApiErrorCode | "network" | "timeout";

export class ApiRequestError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export const MESSAGES = {
  network: `Can't reach ${PRODUCT_NAME}. Check your connection, then try again.`,
  timeout: `${PRODUCT_NAME} is taking too long to answer. Try again.`,
  server: "Something went wrong on our side. Try again in a minute.",
} as const;

/** Sends one file to a pre-signed POST: every field first, then the file. */
export type UploadFn = (
  upload: { url: string; fields: Record<string, string> },
  file: Blob,
  fileName: string,
  onProgress: (fraction: number) => void,
) => Promise<void>;

const xhrUpload: UploadFn = (upload, file, fileName, onProgress) =>
  new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(upload.fields)) form.append(key, value);
    form.append("file", file, fileName);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", upload.url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new ApiRequestError("server_error", "The upload didn't finish. Try again.", xhr.status));
    xhr.onerror = () => reject(new ApiRequestError("network", MESSAGES.network, null));
    xhr.send(form);
  });

type ApiConfig = {
  /** Sends a file straight to storage. The mock swaps this out. */
  upload: UploadFn;
  /** The API's address (its own origin, a Lambda Function URL), or "/api" for the mock. */
  baseUrl: string;
  timeoutMs: number;
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** The signed-in user's short-lived token, or null when signed out. Set by sign-in. */
  getAuthToken: () => Promise<string | null>;
};

const config: ApiConfig = {
  upload: xhrUpload,
  baseUrl: "",
  timeoutMs: 20_000,
  fetch: (input, init) => globalThis.fetch(input, init),
  getAuthToken: async () => null,
};

/** Set at startup (address, mock) and at sign-in (token). */
export function configureApi(options: Partial<ApiConfig>): void {
  Object.assign(config, options);
}

// ---------------------------------------------------------------------------
// Guest token: kept on this device only, sent as X-Guest-Token
// ---------------------------------------------------------------------------

const GUEST_KEY = "shadowbox.guest";

type StoredGuest = Pick<GuestRes, "guestToken" | "sampleCaseId" | "expiresAt">;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // private browsing or storage turned off
  }
}

function saveGuest(guest: GuestRes): void {
  const value: StoredGuest = {
    guestToken: guest.guestToken,
    sampleCaseId: guest.sampleCaseId,
    expiresAt: guest.expiresAt,
  };
  storage()?.setItem(GUEST_KEY, JSON.stringify(value));
}

/** The saved guest, or null if there is none or it has expired. */
export function loadGuest(now: Date = new Date()): StoredGuest | null {
  const raw = storage()?.getItem(GUEST_KEY);
  if (!raw) return null;
  try {
    const guest = JSON.parse(raw) as StoredGuest;
    if (!guest.guestToken || new Date(guest.expiresAt) <= now) {
      clearGuest();
      return null;
    }
    return guest;
  } catch {
    clearGuest();
    return null;
  }
}

/** Forgets the guest token on this device. */
export function clearGuest(): void {
  storage()?.removeItem(GUEST_KEY);
}

let pendingGuest: Promise<StoredGuest> | null = null;

/** Reuses a saved guest, or asks for a new one. Calls made at the same time share one request. */
export async function ensureGuest(): Promise<StoredGuest> {
  const saved = loadGuest();
  if (saved) return saved;
  pendingGuest ??= api("POST /guest", {})
    .then((guest) => {
      saveGuest(guest);
      return guest;
    })
    .finally(() => {
      pendingGuest = null;
    });
  return pendingGuest;
}

// ---------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------

/** When the API was last asked for anything. */
let lastAsked = 0;

/** Every call to the API goes out through here, so it's known how long it has been quiet. */
function send(url: string, init: RequestInit): Promise<Response> {
  lastAsked = Date.now();
  return config.fetch(url, init);
}

/** Fills ":id"-style parts of a route path, encoded. Throws if one is missing. */
export function buildPath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:(\w+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing path parameter "${name}" for ${path}`);
    return encodeURIComponent(value);
  });
}

function isApiError(value: unknown): value is ApiError {
  const error = (value as ApiError | null)?.error;
  return typeof error?.code === "string" && typeof error?.message === "string";
}

/** Who is calling: a signed-in user's token, or the guest's. */
async function whoHeaders(guest: StoredGuest | null): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const token = await config.getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (guest) headers["X-Guest-Token"] = guest.guestToken;
  return headers;
}

/** Calls one route from the contract. Resolves with its typed response, or throws an ApiRequestError with a message safe to show. */
export async function api<K extends RouteKey>(route: K, options: CallOptions<K>): Promise<ResOf<K>> {
  const space = route.indexOf(" ");
  const method = route.slice(0, space);
  const url = config.baseUrl + buildPath(route.slice(space + 1), options.params as Record<string, string> | undefined);

  const guest = loadGuest();
  // Making a guest is the one call that's nobody's yet, and the sample case waits for it. So it goes out
  // at once, not after the sign-in client's file.
  const who = route === "POST /guest" ? {} : await whoHeaders(guest);
  options.signal?.throwIfAborted(); // the screen has gone meanwhile: nothing is asked for it
  const headers: Record<string, string> = { Accept: "application/json", ...who };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, config.timeoutMs);
  const onCallerAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onCallerAbort, { once: true });

  let response: Response;
  try {
    response = await send(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      // The API is on another origin and uses tokens, never cookies.
      credentials: "omit",
      signal: controller.signal,
    });
  } catch (cause) {
    if (options.signal?.aborted) throw cause; // the screen cancelled it; nothing to show
    throw timedOut
      ? new ApiRequestError("timeout", MESSAGES.timeout, null)
      : new ApiRequestError("network", MESSAGES.network, null);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCallerAbort);
  }

  // The server deletes guest data after 24 hours; forget a token it no longer knows.
  if (response.status === 401 && guest) clearGuest();

  const data: unknown = await response.json().catch(() => null);
  if (response.ok && data !== null) return data as ResOf<K>;
  if (isApiError(data)) throw new ApiRequestError(data.error.code, data.error.message, response.status);
  throw new ApiRequestError("server_error", MESSAGES.server, response.status);
}

/** The backend sleeps after 5 minutes without a call. */
const QUIET_MS = 4.5 * 60_000;

/** Wakes a backend that may have gone to sleep, so the next real call doesn't wait for it. Does nothing while it's awake. */
export function wakeBackend(): void {
  if (Date.now() - lastAsked <= QUIET_MS) return;
  lastAsked = Date.now(); // now, not once the token is there: a moving pointer calls this many times a second
  api("GET /health", {}).catch(() => {});
}

/** Waking has taken 30 seconds. */
const KEEP_TRYING_MS = 40_000;
const BETWEEN_TRIES_MS = 2_000;

/**
 * Makes a call, and quietly makes it again while it fails in a way that can pass: no answer in time,
 * no connection, or an error on our side. A sleeping backend takes 10 seconds to fail a call, so the
 * last error stands after about 45 seconds in all. A refusal (a 4xx, such as a daily limit) stands at
 * once. Only for a call that's safe to repeat. It stops when the screen's signal does.
 */
export async function keepTrying<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
  const until = Date.now() + KEEP_TRYING_MS;
  for (;;) {
    try {
      return await call();
    } catch (e) {
      const refused = !(e instanceof ApiRequestError) || (e.status !== null && e.status >= 400 && e.status < 500);
      if (refused || signal.aborted || Date.now() >= until) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, BETWEEN_TRIES_MS));
    signal.throwIfAborted();
  }
}

/** Uploads a prepared file to the link from POST /evidence/upload-url. */
export function uploadFile(...args: Parameters<UploadFn>): Promise<void> {
  return config.upload(...args);
}

/** How long a spoken line may take to arrive before the browser's own voice reads it instead. */
const SPEECH_TIMEOUT_MS = 8000;

/**
 * POST /speech (SB-88): one AI line of the caller's own round, spoken, named by its number. The
 * MP3's bytes, or null when the voice isn't available (any error, or slower than 8 seconds), so
 * the browser's own voice reads the line. The line's text is never sent.
 */
export async function speechAudio(body: SpeechReq, signal?: AbortSignal): Promise<ArrayBuffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPEECH_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  try {
    const response = await send(`${config.baseUrl}/speech`, {
      method: "POST",
      headers: { Accept: "audio/mpeg", "Content-Type": "application/json", ...(await whoHeaders(loadGuest())) },
      body: JSON.stringify(body),
      credentials: "omit",
      signal: controller.signal,
    });
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }
}
