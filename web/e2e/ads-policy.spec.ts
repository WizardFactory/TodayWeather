/**
 * #3277 CS-4 and the ads half of CS-5: an ads artifact under its document policy and the reduced header, with the
 * stub ad script, in Chromium, WebKit and Firefox (playwright.config.ts runs this file in all three for an ads
 * artifact). Violations are read from the `securitypolicyviolation` event, which all three browsers fire.
 */
import { test, expect } from "./ads-stub";

test.use({ viewport: { width: 1280, height: 3000 }, locale: "en-US" });

test("CS-4 CS-5: the stub loads and adds a second-origin script, a frame, an inline style, an image and a connection with no violation; a lazy language chunk and the service worker run @candidate", async ({
  page,
  stub,
}) => {
  stub.options.thirdParty = true;
  const violations: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      console.log(`CSP-VIOLATION ${e.effectiveDirective} ${e.blockedURI}`),
    );
  });
  page.on("console", (m) => {
    if (m.text().startsWith("CSP-VIOLATION ")) violations.push(m.text().slice(14));
  });
  const chunks: string[] = [];
  page.on("request", (r) => {
    if (/\/assets\/en-[^/]+\.js$/.test(r.url())) chunks.push(r.url());
  });
  const response = await page.goto("/weather/seoul/hourly");
  // The reduced header leaves scripts to the document policy, which is the ads text.
  expect(response!.headers()["content-security-policy"]).not.toContain("script-src");
  expect(
    await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content"),
  ).toContain("'unsafe-inline' 'unsafe-eval' https:");
  await expect(page.locator(".temperature")).toBeVisible();
  await expect.poll(() => stub.pushes().length).toBe(1);
  await expect(page.locator(".ad-slot")).toHaveClass(/filled/);
  await expect.poll(() => stub.events.filter((e) => e.type === "second-script").length).toBe(1);
  await expect.poll(() => stub.thirdParty.length).toBe(4);
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("style")].some((s) => s.textContent!.includes("stub-inline-style")),
    ),
  ).toBe(true);
  expect(await page.frameLocator('iframe[title="stub"]').locator("p").textContent()).toBe("stub frame");
  // A lazily loaded language chunk and the service worker under the same policy.
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(chunks).toHaveLength(1);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await expect(page.locator(".temperature")).toBeVisible();
  expect(violations).toEqual([]);
});
