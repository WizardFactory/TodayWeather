import { weatherRequest } from "@todayweather/core/weather-request";
import { CityError, type SiteRequest } from "./policy.ts";

/** `fetch` or a test double. Callers pass it in, so importing or building the site never opens a connection. */
export type Transport = (url: string, init: RequestInit) => Promise<Response>;

export type Fetched = { answer: unknown } | { failure: CityError };

export interface FetchOptions {
  transport: Transport;
  signal?: AbortSignal;
}

const apiOrigin = "https://todayweather.wizardfactory.net";
const deadlineMs = 15_000;
const retryDelayMs = 1000;
const maxBytes = 2_000_000;
const maxRequests = 4;
const jsonType = /^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i;

export function requestUrl({ city: { lat, lon }, units: { airUnit }, airProvider }: SiteRequest): string {
  return apiOrigin + weatherRequest({ lat, lon, airUnit, airProvider });
}

function drop(response: Response | undefined): void {
  void response?.body?.cancel().catch(() => undefined);
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new CityError("unreadable", "Empty answer");
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      length += value.length;
      if (length > maxBytes) throw new CityError("too-large", `More than ${maxBytes} bytes`);
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
  } catch (error) {
    cancel();
    signal.throwIfAborted();
    throw error instanceof CityError ? error : new CityError("unreadable", "Unreadable answer");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

async function wait(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
  signal.throwIfAborted();
}

async function request(site: SiteRequest, transport: Transport, signal: AbortSignal): Promise<unknown> {
  const url = requestUrl(site);
  const init: RequestInit = {
    method: "GET",
    credentials: "omit",
    // Keeps a redirect visible as an answer. With "error" it would look like a network failure and be repeated.
    redirect: "manual",
    headers: {
      Accept: "application/json",
      "Accept-Language": site.city.language,
      Origin: "https://app.todayweather.ai",
      "User-Agent": "TodayWeatherSiteBuilder/1 (+https://todayweather.ai)",
    },
    signal,
  };
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const response = await transport(url, init).catch(() => undefined);
    if (signal.aborted) drop(response);
    signal.throwIfAborted();
    if (response?.ok) {
      if (jsonType.test(response.headers.get("Content-Type") ?? "")) return readJson(response, signal);
      drop(response);
      throw new CityError("content-type", "Answer is not JSON");
    }
    drop(response);
    if (attempt === 1 && (!response || response.status === 502)) {
      await wait(retryDelayMs, signal);
      continue;
    }
    if (!response) throw new CityError("network", "No answer");
    const { status, type } = response;
    const reason = type === "opaqueredirect" || (status >= 300 && status < 400) ? "redirect"
      : status === 429 ? "rate-limited" : status === 503 ? "unavailable" : "status";
    throw new CityError(reason, `HTTP ${status}`);
  }
}

/** Requests one city. One deadline covers both attempts, the wait between them and the body. */
export async function fetchAnswer(site: SiteRequest, { transport, signal }: FetchOptions): Promise<Fetched> {
  const control = new AbortController();
  const stopped = new Promise<never>((_, reject) => {
    control.signal.addEventListener("abort", () => reject(control.signal.reason), { once: true });
  });
  const cancel = () => control.abort(new CityError("aborted", "Run was stopped"));
  const timer = setTimeout(() => control.abort(new CityError("timeout", `No answer in ${deadlineMs} ms`)), deadlineMs);
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  try {
    // The race also ends a city whose transport ignores the signal.
    return { answer: await Promise.race([stopped, request(site, transport, control.signal)]) };
  } catch (error) {
    return { failure: error instanceof CityError ? error : new CityError("unexpected", "Request failed") };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

/** Requests every city, four at a time, and gives the results in the order of the requests. */
export async function fetchAnswers(requests: readonly SiteRequest[], options: FetchOptions): Promise<Fetched[]> {
  const results: Fetched[] = [];
  const queue = requests.entries();
  await Promise.all(Array.from({ length: maxRequests }, async () => {
    for (const [index, site] of queue) results[index] = await fetchAnswer(site, options);
  }));
  return results;
}
