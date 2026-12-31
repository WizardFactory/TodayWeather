/** The live check of linked pages, with an injected transport only (SC-7b, #3459). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTargets } from "../site-target-check.mjs";

const CITY = "https://todayweather.ai/ko/weather/";
const html = ({ canonical = `<link rel="canonical" href="${CITY}">`, body = "<h1>도시별 날씨</h1>" } = {}) =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>도시별 날씨</title>${canonical}</head><body><main>${body}</main></body></html>`;
const reply = (body = html(), init = {}) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, ...init });
const check = (respond, options = {}) =>
  checkTargets(["/ko/weather/"], { fetcher: async (...call) => respond(...call), ...options });

test("passes on a direct 200 with the expected page, by one fixed request each", async () => {
  const calls = [];
  const pages = { "/ko/weather/": "도시별 날씨", "/ko/guide/": "날씨 가이드", "/ko/help/": "오늘날씨 이용 안내" };
  await checkTargets(Object.keys(pages), {
    fetcher: async (url, init) => {
      calls.push([url, init.method, init.redirect]);
      const path = new URL(url).pathname;
      return reply(html({ canonical: `<link rel="canonical" href="https://todayweather.ai${path}">`, body: `<h1>${pages[path]}</h1>` }));
    },
  });
  assert.deepEqual(calls, Object.keys(pages).map((path) => ["https://todayweather.ai" + path, "GET", "manual"]));
  for (const type of ["text/html", "TEXT/HTML;charset=UTF-8", 'text/html; charset="utf-8"'])
    await check(() => reply(html(), { headers: { "content-type": type } }));
});

test("never requests an address that is not in the list", async () => {
  for (const path of ["/", "/ko/about/", "https://example.com/", "constructor", undefined])
    await assert.rejects(
      checkTargets([path], { fetcher: () => assert.fail("must not request") }),
      /not a known target/,
    );
});

test("refuses another status, a redirect and another type", async () => {
  const cases = {
    403: () => reply(html(), { status: 403 }),
    404: () => reply(html(), { status: 404 }),
    206: () => reply(html(), { status: 206 }),
    301: () => new Response(null, { status: 301, headers: { location: CITY } }),
    "a followed redirect": () => Object.defineProperty(reply(), "redirected", { value: true }),
    "another final address": () => Object.defineProperty(reply(), "url", { value: "https://todayweather.ai/" }),
    "no type": () => new Response(new TextEncoder().encode(html())),
    xml: () => reply(html(), { headers: { "content-type": "application/xml" } }),
    "another charset": () => reply(html(), { headers: { "content-type": "text/html; charset=euc-kr" } }),
    "two charsets": () => reply(html(), { headers: { "content-type": "text/html; charset=utf-8; charset=euc-kr" } }),
    "a refresh header": () => reply(html(), { headers: { "content-type": "text/html", refresh: "0; url=https://todayweather.ai/" } }),
    "a refresh header without an address": () => reply(html(), { headers: { "content-type": "text/html", refresh: "30" } }),
    "two types": () => reply(html(), { headers: [["content-type", "text/html"], ["content-type", "text/plain"]] }),
  };
  for (const [name, respond] of Object.entries(cases))
    await assert.rejects(check(respond), /\/ko\/weather\//, name);
});

test("refuses a 200 that is not the page", async () => {
  const cases = {
    "the not-found page": html({ canonical: "", body: "<h1>페이지를 찾을 수 없습니다</h1>" }),
    "no heading": html({ body: "<p>도시별 날씨</p>" }),
    "an empty heading": html({ body: "<h1></h1>" }),
    "two headings": html({ body: "<h1>도시별 날씨</h1><h1>도시별 날씨</h1>" }),
    "a heading in a comment": html({ body: "<!-- <h1>도시별 날씨</h1> -->" }),
    "a heading in a script": html({ body: "<script>'<h1>도시별 날씨</h1>'</script>" }),
    "a hidden heading": html({ body: "<div hidden><h1>도시별 날씨</h1></div>" }),
    "a longer heading": html({ body: "<h1>도시별 날씨 점검 중</h1>" }),
    "no canonical": html({ canonical: "" }),
    "two canonicals": html({ canonical: `<link rel="canonical" href="${CITY}">`.repeat(2) }),
    "another canonical": html({ canonical: '<link rel="canonical" href="https://todayweather.ai/">' }),
    "a relative canonical": html({ canonical: '<link rel="canonical" href="/ko/weather/">' }),
    "a refresh": html({ canonical: `<link rel="canonical" href="${CITY}"><meta http-equiv="refresh" content="0;url=/">` }),
    "plain text": "ok",
    "nothing": "",
  };
  for (const [name, body] of Object.entries(cases))
    await assert.rejects(check(() => reply(body)), /\/ko\/weather\//, name);
});

test("counts a canonical address only in the head a browser would read", async () => {
  const link = `<link rel="canonical" href="${CITY}">`;
  const heading = "<h1>도시별 날씨</h1>";
  const document = (head, body, after = "") => `<!doctype html><html><head><title>x</title>${head}</head><body>${body}</body>${after}</html>`;
  await check(() => reply(document(link, heading)));
  for (const [name, body] of Object.entries({
    "in a template of the body": document("", `<template><head>${link}</head></template>${heading}`),
    "in a head inside the body": document("", `<head>${link}</head>${heading}`),
    "in an image": document("", `<svg><head>${link}</head></svg>${heading}`),
    "in a second head": document("", heading, `<head>${link}</head>`),
    "after an element that ends the head": document(`<p>x</p>${link}`, heading),
    "after text that ends the head": document(`x${link}`, heading),
    "in a template of the head": document(`<template>${link}</template>`, heading),
    "without a document element": `<head>${link}</head><body>${heading}</body>`,
    "in a document with a second body": document(link, "x", `<body>${heading}</body>`),
  }))
    await assert.rejects(check(() => reply(body)), /\/ko\/weather\//, name);
});

test("refuses invalid, oversized and partial bodies and releases the stream", async () => {
  const bytes = new TextEncoder().encode(html());
  await assert.rejects(check(() => reply(new Uint8Array([...bytes, 0xff]))), /UTF-8/);
  let cancelled = false;
  let sent = 0;
  const endless = new ReadableStream({
    pull(controller) {
      sent += 65536;
      controller.enqueue(new Uint8Array(65536).fill(32));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(check(() => reply(endless)), /1 MiB/);
  assert.ok(cancelled);
  assert.ok(sent < 2 * 1024 * 1024);
  await assert.rejects(
    check(() => reply(html(), { headers: { "content-type": "text/html", "content-length": String(2 ** 21) } })),
    /1 MiB/,
  );
  await assert.rejects(
    check(() => reply(html(), { headers: { "content-type": "text/html", "content-length": String(bytes.length + 10) } })),
    /incomplete/,
  );
  const broken = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.error(new Error("socket closed"));
    },
  });
  await assert.rejects(check(() => reply(broken)), /\/ko\/weather\//);
  await assert.rejects(check(() => Promise.reject(new Error("no route"))), /\/ko\/weather\//);
});

test("one deadline covers the headers and the body, also when the transport ignores the signal", async () => {
  const started = Date.now();
  let signal;
  await assert.rejects(
    check((_url, init) => ((signal = init.signal), new Promise(() => {})), { timeoutMs: 30 }),
    /time limit/,
  );
  assert.ok(signal.aborted);
  const slow = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(html().slice(0, 40)));
    },
  });
  await assert.rejects(check(() => reply(slow), { timeoutMs: 30 }), /time limit/);
  assert.ok(Date.now() - started < 5000);
});

test("one failing target fails the check", async () => {
  await assert.rejects(
    checkTargets(["/ko/weather/", "/ko/guide/"], {
      fetcher: async (url) => (url === CITY ? reply() : reply(html(), { status: 403 })),
    }),
    /\/ko\/guide\/.*403/,
  );
});
