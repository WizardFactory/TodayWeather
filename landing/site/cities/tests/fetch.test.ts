import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import golden from "../../../../packages/weather-core/test/weather-request.golden.json" with { type: "json" };
import { fetchAnswer, fetchAnswers, requestUrl, type Fetched, type Transport } from "../fetch.ts";
import { cities, releasePolicy, siteRequest } from "../policy.ts";
import { cityOf } from "./fixtures.ts";

const request = siteRequest(cityOf("seoul"), releasePolicy);
const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json; charset=utf-8" }, ...init });
const outcome = (result: Fetched) => "failure" in result ? result.failure.reason : result.answer;
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Settled state of a promise at this moment of the controlled clock. */
function watch(promise: Promise<Fetched>) {
  const seen: { value?: unknown } = {};
  void promise.then((result) => { seen.value = outcome(result); });
  return seen;
}
/** A body that sends some bytes and then nothing. */
function stalled(cancelled: () => void, headers = { "Content-Type": "application/json" }) {
  return new Response(new ReadableStream({ start: (stream) => stream.enqueue(new TextEncoder().encode("{")), cancel: cancelled }), { headers });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

describe("fetchAnswer", () => {
  it("sends the WebApp's request with airProvider as its only difference", async () => {
    const transport = vi.fn<Transport>(async () => json({ ok: true }));
    expect(outcome(await fetchAnswer(request, { transport }))).toEqual({ ok: true });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`https://todayweather.wizardfactory.net${golden.weather[0].path}&airProvider=none`);
    expect(url).toBe(requestUrl(request));
    expect(init.headers).toEqual({
      Accept: "application/json",
      "Accept-Language": "ko",
      Origin: "https://app.todayweather.ai",
      "User-Agent": "TodayWeatherSiteBuilder/1 (+https://todayweather.ai)",
    });
    expect(init).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
  });

  it.each([
    ["502", () => new Response("Bad gateway", { status: 502 })],
    ["transport failure", () => { throw new TypeError("fetch failed"); }],
  ])("repeats once after one second for a %s", async (_name, first) => {
    const transport = vi.fn<Transport>().mockImplementationOnce(async () => first()).mockImplementation(async () => json("second"));
    const seen = watch(fetchAnswer(request, { transport }));
    await flush(999);
    expect(transport).toHaveBeenCalledTimes(1);
    await flush(1);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(seen.value).toBe("second");
  });

  it("gives up after the second 502 or transport failure", async () => {
    for (const [answer, reason] of [
      [async () => new Response(null, { status: 502 }), "status"],
      [async () => { throw new TypeError("fetch failed"); }, "network"],
    ] as const) {
      const transport = vi.fn<Transport>(answer);
      const seen = watch(fetchAnswer(request, { transport }));
      await flush(5000);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(seen.value).toBe(reason);
    }
  });

  it.each([
    ["429", "rate-limited", () => json({}, { status: 429 })],
    ["503", "unavailable", () => json({}, { status: 503 })],
    ["500", "status", () => json({}, { status: 500 })],
    ["302", "redirect", () => new Response(null, { status: 302, headers: { Location: "https://example.invalid/" } })],
    ["HTML answer", "content-type", () => new Response("<p>", { headers: { "Content-Type": "text/html" } })],
    ["untyped answer", "content-type", () => new Response(new Uint8Array([123, 125]))],
    ["broken JSON", "unreadable", () => new Response("{", { headers: { "Content-Type": "application/json" } })],
    ["body over 2 MB", "too-large", () => json("x".repeat(2_000_000))],
  ])("fails without a second request on a %s", async (_name, reason, answer) => {
    const transport = vi.fn<Transport>(async () => answer());
    const seen = watch(fetchAnswer(request, { transport }));
    await flush(5000);
    expect(seen.value).toBe(reason);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("accepts a body of exactly 2,000,000 bytes", async () => {
    const text = "x".repeat(1_999_998);
    expect(outcome(await fetchAnswer(request, { transport: async () => json(text) }))).toBe(text);
  });

  it("ends 15 seconds after the first attempt, without a late second one", async () => {
    const transport = vi.fn<Transport>(() => new Promise((resolve) => setTimeout(() => resolve(new Response(null, { status: 502 })), 14_500)));
    const seen = watch(fetchAnswer(request, { transport }));
    await flush(14_999);
    expect(seen.value).toBeUndefined();
    await flush(1);
    expect(seen.value).toBe("timeout");
    await flush(5000);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("cancels a body that stalls on the second attempt at the same deadline", async () => {
    const cancelled = vi.fn();
    const transport = vi.fn<Transport>()
      .mockImplementationOnce(async () => new Response(null, { status: 502 }))
      .mockImplementation(async () => stalled(cancelled));
    const seen = watch(fetchAnswer(request, { transport }));
    await flush(14_999);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(cancelled).not.toHaveBeenCalled();
    await flush(1);
    expect(seen.value).toBe("timeout");
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it("aborts the transport at the deadline and drops an answer that arrives later", async () => {
    let aborted = false;
    const cancelled = vi.fn();
    const transport: Transport = (_url, init) => new Promise((resolve) => {
      init.signal!.addEventListener("abort", () => { aborted = true; });
      setTimeout(() => resolve(stalled(cancelled)), 16_000);
    });
    const seen = watch(fetchAnswer(request, { transport }));
    await flush(15_000);
    expect(aborted).toBe(true);
    expect(seen.value).toBe("timeout");
    await flush(1000);
    expect(seen.value).toBe("timeout");
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it("stops on an outside abort, during the wait and before the first request", async () => {
    const control = new AbortController();
    const transport = vi.fn<Transport>(async () => new Response(null, { status: 502 }));
    const seen = watch(fetchAnswer(request, { transport, signal: control.signal }));
    await flush(500);
    control.abort();
    await flush(5000);
    expect(seen.value).toBe("aborted");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(outcome(await fetchAnswer(request, { transport, signal: control.signal }))).toBe("aborted");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("puts nothing of the answer in the failure message", async () => {
    const result = await fetchAnswer(request, { transport: async () => json({ error: { message: "SECRET" } }, { status: 500 }) });
    expect("failure" in result && result.failure.message).toBe("HTTP 500");
  });
});

describe("fetchAnswers", () => {
  const requests = Array.from({ length: 6 }, (_, index) =>
    siteRequest({ ...cities[0], slug: `city-${index}`, lat: 30 + index }, releasePolicy));
  const latitude = (url: string) => Number(/coord\/([\d.]+),/.exec(url)![1]);

  it("holds a slot until its city settles, runs four at most and keeps the order", async () => {
    let live = 0;
    let most = 0;
    const started: number[] = [];
    const transport: Transport = async (url, init) => {
      const lat = latitude(url);
      started.push(lat);
      most = Math.max(most, ++live);
      if (lat === 30) {
        // Never answers: only the deadline frees this slot.
        await new Promise((_, reject) => init.signal!.addEventListener("abort", () => { live--; reject(init.signal!.reason); }));
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      live--;
      return lat === 31 && started.filter((value) => value === 31).length === 1 ? new Response(null, { status: 502 }) : json(lat);
    };
    let results: Fetched[] | undefined;
    void fetchAnswers(requests, { transport }).then((value) => { results = value; });
    await flush(99);
    expect(started).toEqual([30, 31, 32, 33]);
    await flush(200);
    // 31 waits for its second attempt and keeps its slot: only 32 and 33 made room.
    expect(started).toEqual([30, 31, 32, 33, 34, 35]);
    await flush(15_000);
    expect(results!.map(outcome)).toEqual(["timeout", 31, 32, 33, 34, 35]);
    expect(most).toBe(4);
  });

  it("asks once for each of the 62 cities, at its point, in its language and without air", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const transport: Transport = async (url, init) => {
      calls.push({ url, init });
      return json(url);
    };
    const results = await fetchAnswers(cities.map((city) => siteRequest(city, releasePolicy)), { transport });
    expect(calls).toHaveLength(62);
    expect(calls.map(({ url }) => url)).toEqual(results.map(outcome));
    const written = new Map(golden.weather.map(({ lat, lon, path }) => [`${lat},${lon}`, path]));
    cities.forEach(({ slug, country, language, lat, lon }, index) => {
      const { url, init } = calls[index];
      const airUnit = country === "KR" ? "airkorea" : "airnow";
      expect(url, slug).toBe(`https://todayweather.wizardfactory.net/weather/v000903/coord/${lat},${lon}?temperatureUnit=C&windSpeedUnit=m%2Fs`
        + `&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=${airUnit}&airForecastSource=kaq&airProvider=none`);
      expect((init.headers as Record<string, string>)["Accept-Language"], slug).toBe(language);
      // The WebApp's own recorded request for the same point, where the record has one.
      const recorded = written.get(`${lat},${lon}`);
      if (slug === "tokyo" || slug === "new-york") expect(url).toBe(`https://todayweather.wizardfactory.net${recorded}&airProvider=none`);
    });
  });

  it("starts no waiting city after an outside abort", async () => {
    const control = new AbortController();
    const transport = vi.fn<Transport>(() => new Promise(() => undefined));
    const all = fetchAnswers(requests, { transport, signal: control.signal });
    await flush(10);
    control.abort();
    expect((await all).map(outcome)).toEqual(Array(6).fill("aborted"));
    expect(transport).toHaveBeenCalledTimes(4);
  });
});
