/**
 * One request to the API, sent again when that is safe. The command line tool keeps a copy of this file
 * (cli/src/sdk/http.ts; a test there keeps them the same), so it imports nothing.
 */

export interface ApiErrorDetails {
  /** Seconds the API asks to wait before trying again. */
  retryAfter?: number;
  /** The whole answer, for errors that carry more than a message (`dependencies`, `confirm_token`, `data`). */
  body?: Record<string, unknown>;
}

export class ApiError extends Error {
  readonly retryAfter?: number;
  readonly body?: Record<string, unknown>;

  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    details: ApiErrorDetails = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.retryAfter = details.retryAfter;
    this.body = details.body;
  }
}

export interface RetryOptions {
  /** Milliseconds one attempt may take. 30 seconds if left out. */
  timeout?: number;
  /** How often to try again after the first attempt. 3 if left out; 0 switches it off. */
  maxRetries?: number;
  /** Milliseconds before the first retry when the API does not name a time; doubles each time. 1000 if left out. */
  retryDelay?: number;
  /** The longest wait in milliseconds. When the API asks for more, its error comes back at once. 60 seconds if left out. */
  maxRetryWait?: number;
  onRetry?: (attempt: number, error: unknown) => void;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
/** POST routes that only read. They need no Idempotency-Key and can always be repeated. */
const READ_BY_POST = /\/(search|aggregate|batch\/read|signed-url|simulate|preview)$|\/v1\/reports\/[a-z]+$/;
/** The API remembers an Idempotency-Key for a day on the project API, but not on its sign-in routes. */
const REMEMBERS_KEYS = /\/v1\/(?!auth\/)/;

/** Not crypto.randomUUID: browsers only have that on https pages and localhost. */
function newKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Seconds, from a Retry-After header that holds seconds or a date. */
export function retryAfterSeconds(response: Response): number | undefined {
  const value = response.headers.get('Retry-After')?.trim();
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, seconds) : undefined;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Sends a request, and again when that cannot do the same thing twice:
 * - a read, or a PUT, after a lost connection, a 429 or a 5xx;
 * - any other write to the project API after a 429 or a 5xx, with one Idempotency-Key for all attempts;
 * - anything else (sign-in, account routes) only after a 429, which the API answers before doing any work.
 */
export async function sendWithRetry(request: Request, options: RetryOptions = {}): Promise<Response> {
  const { timeout = 30_000, maxRetries = 3, retryDelay = 1000, maxRetryWait = 60_000 } = options;
  const { method } = request;
  const path = new URL(request.url).pathname;
  const reads = method === 'GET' || method === 'HEAD' || (method === 'POST' && READ_BY_POST.test(path));
  const remembered = !reads && REMEMBERS_KEYS.test(path);
  if (remembered && !request.headers.has('Idempotency-Key')) request.headers.set('Idempotency-Key', newKey());

  for (let attempt = 1; ; attempt++) {
    const last = attempt > maxRetries;
    let response: Response | undefined;
    let failure: unknown;
    try {
      // A body can be read once: send a copy while another attempt may follow.
      response = await fetch(last ? request : request.clone(), {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]),
      });
    } catch (err) {
      failure = err;
    }
    const repeat = response
      ? response.status === 429 || (RETRYABLE_STATUS.has(response.status) && (reads || remembered || method === 'PUT'))
      : failure instanceof TypeError && (reads || method === 'PUT'); // fetch reports a lost connection as a TypeError
    const asked = response && retryAfterSeconds(response);
    const backOff = retryDelay * 2 ** (attempt - 1);
    // Half of our own wait is random, so clients cut off together do not all come back together.
    const wait = asked !== undefined ? asked * 1000 : Math.min(backOff / 2 + (Math.random() * backOff) / 2, 30_000);
    if (last || !repeat || wait > maxRetryWait) {
      if (response) return response;
      throw failure;
    }
    options.onRetry?.(attempt, response ? new Error(`HTTP ${response.status}`) : failure);
    void response?.body?.cancel().catch(() => {});
    await sleep(wait, request.signal);
  }
}

/** The error of an answer that is not ok. */
export async function errorFrom(response: Response): Promise<ApiError> {
  const body = (await response
    .clone()
    .json()
    .catch(() => undefined)) as (Record<string, unknown> & { error?: unknown }) | undefined;
  const error = (typeof body?.error === 'object' ? body.error : undefined) as
    | { code?: string; message?: string }
    | undefined;
  return new ApiError(
    response.status,
    error?.code ?? `HTTP_${response.status}`,
    error?.message ??
      (typeof body?.message === 'string' ? body.message : response.statusText || `HTTP ${response.status}`),
    (body?.request_id as string | undefined) ?? response.headers.get('X-Request-Id') ?? undefined,
    { retryAfter: retryAfterSeconds(response), body },
  );
}

export interface SendInit {
  /** Sent as JSON, except FormData and Blob, which are sent as they are. */
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number;
}

/** What the API answers: the data, and paging details on some lists. */
export interface Answer<T> {
  data: T;
  pagination?: { has_more?: boolean };
}

export type Send = <T>(method: string, path: string, init?: SendInit) => Promise<Answer<T>>;

export interface SenderOptions extends RetryOptions {
  baseUrl: string;
  /** Asked for before every request. */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** Headers for every request. */
  headers?: Record<string, string>;
}

/** Calls the API by method and path, and returns its answer or throws an ApiError. */
export function createSender(options: SenderOptions): Send {
  const base = options.baseUrl.replace(/\/+$/, '');
  return async <T>(method: string, path: string, init: SendInit = {}) => {
    const url = new URL(base + path);
    for (const [name, value] of Object.entries(init.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers = new Headers({ ...options.headers, ...init.headers });
    const token = await options.getToken?.();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    let body: Blob | FormData | string | undefined;
    if (init.body instanceof FormData || init.body instanceof Blob) body = init.body;
    else if (init.body !== undefined) {
      body = JSON.stringify(init.body);
      headers.set('Content-Type', 'application/json');
    }
    const response = await sendWithRetry(new Request(url, { method, headers, body, signal: init.signal }), {
      ...options,
      timeout: init.timeout ?? options.timeout,
    });
    if (!response.ok) throw await errorFrom(response);
    const answer = response.status === 204 ? null : ((await response.json().catch(() => null)) as Answer<T> | null);
    return answer ?? { data: null as T };
  };
}
