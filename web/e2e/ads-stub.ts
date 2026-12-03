/**
 * The stub ad script of #3277 (spec "Verification"). The test routes Google's ad script URL to this double; nothing
 * reaches the ad network. The page fixture of `./fixtures` registers a catch-all route for Google's ad hosts first, so
 * a request this stub does not answer is recorded there and aborted, and fails the test.
 *
 * The stub records, through a binding, the page address when it loads and at each `push`, with the `ins` attributes.
 * It sets `data-ad-status` to `filled` (with a fixed-height child) or `unfilled`, as the test chooses; the test can also
 * delay or fail the script's load. With `thirdParty` it adds what Google's code adds and the ads policy must admit
 * (CS-4): a second-origin script, a frame, an inline style, an image and a connection.
 */
import type { BrowserContext, Route } from "@playwright/test";
import { test as base, expect } from "./fixtures";

export const AD_SCRIPT = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js";
const SECOND_SCRIPT = "https://tpc.googlesyndication.com/stub/second.js";
const FRAME = "https://googleads.g.doubleclick.net/stub/frame.html";
const IMAGE = "https://tpc.googlesyndication.com/stub/image.png";
const CONNECT = "https://ep1.adtrafficquality.google/stub/connect";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

export type StubOptions = {
  /** What the stub reports for each request. */
  fill: "filled" | "unfilled";
  privacy?: "choice" | "none" | "silent" | "pending";
  /** Height of the filled creative. */
  height: number;
  /** Milliseconds before the script's response; the test can also hold it with `hold()`. */
  loadDelay: number;
  /** Abort the script's load (blocked, offline, error: RQ-7). */
  fail: boolean;
  /** Add the CS-4 resources from the stub. */
  thirdParty: boolean;
};
export type StubEvent = {
  type: "load" | "push" | "second-script" | "privacy-open" | "send";
  /** `location.pathname + search + hash` of the document when the event happened. */
  address: string;
  /** The document's own ID, set by an init script, so tests can tell documents apart. */
  doc: string;
  ins?: { client?: string; slot?: string; layoutKey?: string; format?: string } | null;
};
export type Stub = {
  options: StubOptions;
  /** Requests for the ad script that reached the stub route, with the address of the document that made them. */
  scriptRequests: { url: string; address: string }[];
  events: StubEvent[];
  pushes: () => StubEvent[];
  loads: () => StubEvent[];
  /** Holds the next script responses until `release()` (RQ-11). */
  hold: () => void;
  release: () => void;
  /** CS-4 resources that the stub's route answered. */
  thirdParty: string[];
};

/** The stub's own source, run in the page. `options` is JSON. */
const stubSource = (options: StubOptions) => `(function () {
  var options = ${JSON.stringify(options)};
  var record = function (type, extra) {
    var event = { type: type, address: location.pathname + location.search + location.hash, doc: String(window.__docId) };
    for (var key in extra || {}) event[key] = extra[key];
    window.__adStub(event);
  };
  record("load");
  var queued = Array.isArray(window.adsbygoogle) ? window.adsbygoogle.slice() : [];
  function fill(ins) {
    if (options.fill === "filled") {
      var creative = document.createElement("div");
      creative.className = "stub-creative";
      creative.style.height = options.height + "px";
      creative.textContent = "Sample ad";
      ins.appendChild(creative);
    }
    ins.setAttribute("data-ad-status", options.fill);
  }
  var pendingRequests = [];
  var paused = window.adsbygoogle?.pauseAdRequests;
  function send(ins) {
    record("send");
    if (ins) setTimeout(function () { fill(ins); }, 0);
  }
  function push() {
    var ins = document.querySelector("ins.adsbygoogle:not([data-adsbygoogle-status])");
    record("push", { ins: ins ? { client: ins.getAttribute("data-ad-client"), slot: ins.getAttribute("data-ad-slot"), layoutKey: ins.getAttribute("data-ad-layout-key"), format: ins.getAttribute("data-ad-format") } : null });
    ins?.setAttribute("data-adsbygoogle-status", "done");
    if (paused === 1) pendingRequests.push(ins);
    else send(ins);
  }
  window.adsbygoogle = {
    loaded: true, push: push,
    get pauseAdRequests() { return paused; },
    set pauseAdRequests(next) {
      paused = next;
      if (next === 0) pendingRequests.splice(0).forEach(send);
    }
  };
  queued.forEach(push);
  var fc = window.googlefc || {};
  var fcQueue = fc.callbackQueue || [];
  var listeners = new Map();
  var nextId = 0;
  var consent = options.privacy === "pending" ? "cmpuishown" : "tcloaded";
  var applies = options.privacy === "choice" || options.privacy === "pending";
  window.__answerAdConsent = function () {
    consent = "useractioncomplete";
    listeners.forEach(function (callback, id) {
      callback({ gdprApplies: applies, eventStatus: consent, listenerId: id }, true);
    });
  };
  window.__tcfapi = function (method, version, callback, id) {
    if (method === "addEventListener" && options.privacy !== "silent") {
      var listenerId = ++nextId;
      listeners.set(listenerId, callback);
      callback({ gdprApplies: applies, eventStatus: consent, listenerId: listenerId }, true);
    } else if (method === "removeEventListener") {
      listeners.delete(id);
    }
  };
  fc.showRevocationMessage = function () { record("privacy-open"); };
  fc.callbackQueue = { push: function (item) {
    if (typeof item === "function") item();
    else if (item.CONSENT_API_READY) item.CONSENT_API_READY();
  } };
  window.googlefc = fc;
  fcQueue.forEach(function (item) { fc.callbackQueue.push(item); });

  if (options.thirdParty) {
    var script = document.createElement("script");
    script.src = ${JSON.stringify(SECOND_SCRIPT)};
    document.head.appendChild(script);
    var frame = document.createElement("iframe");
    frame.src = ${JSON.stringify(FRAME)};
    frame.setAttribute("style", "width:1px;height:1px;border:0");
    frame.title = "stub";
    document.body.appendChild(frame);
    var style = document.createElement("style");
    style.textContent = ".stub-inline-style { color: inherit; }";
    document.head.appendChild(style);
    new Image().src = ${JSON.stringify(IMAGE)};
    fetch(${JSON.stringify(CONNECT)}, { mode: "no-cors" }).catch(function () {});
  }
})();`;

const fulfilled = (route: Route, contentType: string, body: string | Buffer) =>
  route.fulfill({
    status: 200,
    headers: { "content-type": contentType, "access-control-allow-origin": "*" },
    body,
  });

/** Routes the ad script to the stub in a context; returns the recorder. */
export async function installStub(context: BrowserContext, options: Partial<StubOptions> = {}): Promise<Stub> {
  const stub: Stub = {
    options: { fill: "filled", height: 250, loadDelay: 0, fail: false, thirdParty: false, ...options },
    scriptRequests: [],
    events: [],
    pushes: () => stub.events.filter((e) => e.type === "push"),
    loads: () => stub.events.filter((e) => e.type === "load"),
    hold: () => {
      held = new Promise((resolve) => (release = resolve));
    },
    release: () => release(),
    thirdParty: [],
  };
  let held: Promise<void> | undefined;
  let release = () => {};
  await context.addInitScript(() => {
    (window as any).__docId = Math.random().toString(36).slice(2);
  });
  await context.exposeBinding("__adStub", (_source, event: StubEvent) => {
    stub.events.push(event);
  });
  await context.route(AD_SCRIPT + "*", async (route) => {
    const frame = route.request().frame();
    const url = new URL(frame.url());
    stub.scriptRequests.push({ url: route.request().url(), address: url.pathname + url.search + url.hash });
    if (stub.options.loadDelay) await new Promise((r) => setTimeout(r, stub.options.loadDelay));
    if (held) await held;
    if (stub.options.fail) return route.abort("blockedbyclient");
    return fulfilled(route, "text/javascript", stubSource(stub.options));
  });
  await context.route(SECOND_SCRIPT, (route) => {
    stub.thirdParty.push(route.request().url());
    return fulfilled(
      route,
      "text/javascript",
      `window.__adStub({ type: "second-script", address: location.pathname + location.search + location.hash, doc: String(window.__docId) });`,
    );
  });
  await context.route(FRAME, (route) => {
    stub.thirdParty.push(route.request().url());
    return fulfilled(route, "text/html", "<!doctype html><title>stub</title><p>stub frame</p>");
  });
  await context.route(IMAGE, (route) => {
    stub.thirdParty.push(route.request().url());
    return fulfilled(route, "image/png", PNG);
  });
  await context.route(CONNECT, (route) => {
    stub.thirdParty.push(route.request().url());
    return fulfilled(route, "text/plain", "ok");
  });
  return stub;
}

/** The ads suite's test: the page fixture of `./fixtures` (API doubles, CSP and ad-host guards) and the stub. */
export const test = base.extend<{ stub: Stub }>({
  stub: async ({ page }, use) => {
    await use(await installStub(page.context()));
  },
});
export { expect };
