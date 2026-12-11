#!/usr/bin/env node
// Capture the #3277 manual against the fixture artifact with the Reduced header.
import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const root = "web/dist-ads-fixture";
const release = JSON.parse(readFileSync(`${root}/release.json`, "utf8"));
if (!release.ads) throw new Error("Run npm run build:web:ads-fixture");
const weatherPath = "docs/rewrite/examples/client-kma-response.json";
const weather = JSON.parse(readFileSync(weatherPath, "utf8")).response;
const fileHash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const out = process.argv[2] ?? "docs/webapp/manual-images";
const portProbe = createServer().listen(0, "127.0.0.1");
await once(portProbe, "listening");
const { port } = portProbe.address();
await new Promise((resolve) => portProbe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const preview = spawn(process.execPath, ["scripts/web-static-preview.mjs", "--root", root, "--header", "reduced"], {
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
const images = [];
try {
  await Promise.race([
    once(preview.stdout, "data"),
    once(preview, "exit").then(() => { throw new Error("Fixture preview exited before listening"); }),
  ]);
  browser = await chromium.launch();
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 420, height: 850 },
    serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    localStorage.setItem("tw.web.v1.preferences", JSON.stringify({
      version: 1,
      selectedId: "seoul",
      places: [{ id: "seoul", name: "Seoul", address: "Jung-gu", country: "KR", lat: 37.567, lon: 126.978 }],
    }));
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.origin === "https://todayweather.wizardfactory.net" && url.pathname.startsWith("/weather/"))
      return route.fulfill({ json: weather });
    if (url.origin === "https://pagead2.googlesyndication.com" && url.pathname === "/pagead/js/adsbygoogle.js")
      return route.fulfill({ contentType: "application/javascript", body: `
        window.adsbygoogle = { push() {
          const ins = document.querySelector("ins.adsbygoogle");
          const creative = document.createElement("p");
          creative.textContent = "Sample advertisement";
          creative.style.cssText = "background:#e8effa;color:#172949;padding:24px;margin:0;text-align:center";
          ins.append(creative);
          ins.dataset.adStatus = "filled";
        } };
        window.__tcfapi = (command, version, callback) => {
          if (command === "addEventListener") callback({ gdprApplies: false }, true);
        };
        const fc = window.googlefc ??= {};
        const queued = fc.callbackQueue ?? [];
        fc.callbackQueue = { push(item) { item.CONSENT_API_READY?.(); } };
        queued.forEach(item => fc.callbackQueue.push(item));
      ` });
    return route.abort();
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-09-23T10:30:00+09:00"));
  const waitForCapture = async () => {
    await page.evaluate(() => document.fonts.ready);
    await page.locator("#toast-region .toast").waitFor({ state: "hidden" });
  };
  for (const [placement, path] of [
    ["weather", "/weather/seoul/hourly"],
    ["air", "/air/seoul"],
    ["places", "/locations"],
  ]) {
    await page.goto(origin + path);
    const slot = page.locator(`.ad-slot[data-ad-placement="${placement}"]`);
    await slot.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await slot.and(page.locator(".filled")).waitFor({ state: "visible" });
    await waitForCapture();
    await slot.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const box = await slot.boundingBox();
    const top = Math.max(0, Math.floor(box.y) - (placement === "places" ? 192 : 103));
    const image = `ads-${placement}.png`;
    await page.screenshot({ path: `${out}/${image}`, clip: {
      x: 0, y: top, width: 420, height: Math.ceil(box.y + box.height - top + 30),
    } });
    images.push({ file: image, sha256: createHash("sha256").update(readFileSync(`${out}/${image}`)).digest("hex") });
  }
  await page.goto(origin + "/settings");
  const control = page.getByRole("button", { name: "Ad privacy choices" });
  await control.click();
  await page.getByText(/No European ad consent choice to reopen/).waitFor();
  await waitForCapture();
  const image = "ads-privacy.png";
  await page.locator("section.panel").filter({ has: control }).screenshot({ path: `${out}/${image}` });
  images.push({ file: image, sha256: createHash("sha256").update(readFileSync(`${out}/${image}`)).digest("hex") });
  writeFileSync(`${out}/ads-provenance.json`, JSON.stringify({
    revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    artifactCommit: release.commit,
    browser: `Chromium ${browser.version()}`,
    fixtureFiles: Object.fromEntries(
      readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`)
        .sort()
        .map((path) => [path, fileHash(path)]),
    ),
    captureScriptSha256: fileHash(fileURLToPath(import.meta.url)),
    weatherFixtureSha256: fileHash(weatherPath),
    images,
  }, null, 2) + "\n");
} finally {
  await browser?.close();
  preview.kill();
}
