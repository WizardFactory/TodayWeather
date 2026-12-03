/**
 * #3277 CS-4 and the ads half of CS-5: an ads artifact under its document policy and the reduced header, with the
 * stub ad script, in Chromium, WebKit and Firefox (playwright.config.ts runs this file in all three for an ads
 * artifact). Violations are read from the `securitypolicyviolation` event, which all three browsers fire.
 *
 * CI-3296-1: WebKit does not show Playwright's routes the requests of a page that a service worker controls, so a
 * page under the worker would fetch the ad script past the stub (the browsers' loopback-only proxy now makes such a
 * request fail). The cases are therefore split: the stub's CS-4 resources run with service workers blocked, so every
 * ad request goes through the stub's routes in every browser; the worker part of CS-5 runs on a page without a slot,
 * where nothing asks for the ad script.
 */
import type { Page } from "@playwright/test";
import { test, expect } from "./ads-stub";

test.use({ viewport: { width: 1280, height: 3000 }, locale: "en-US" });

/** Collects the document's policy violations. */
async function violationsOf(page: Page) {
  const violations: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      console.log(`CSP-VIOLATION ${e.effectiveDirective} ${e.blockedURI}`),
    );
  });
  page.on("console", (m) => {
    if (m.text().startsWith("CSP-VIOLATION ")) violations.push(m.text().slice(14));
  });
  return violations;
}

test.describe("with service workers blocked", () => {
  test.use({ serviceWorkers: "block" });

  test("CS-4 CS-5 CI-3296-1: the stub loads and adds a second-origin script, a frame, an inline style, an image and a connection with no violation, and a lazy language chunk loads @candidate", async ({
    page,
    stub,
  }) => {
    stub.options.thirdParty = true;
    const violations = await violationsOf(page);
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
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(chunks).toHaveLength(1);
    // The one script the stub answered; nothing went past it.
    expect(stub.scriptRequests).toHaveLength(1);
    expect(violations).toEqual([]);
  });
});

test("CS-5 CI-3296-1: under the ads policy the service worker registers and controls a reload, on a page without a slot @candidate", async ({
  page,
  stub,
}) => {
  const violations = await violationsOf(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  // What this proves: the worker of an ads build installs and controls the document under the ads policy without a
  // violation. No ad is involved: Settings has no slot, and nothing asked for the ad script.
  expect(await page.locator(".ad-slot").count()).toBe(0);
  expect(stub.scriptRequests).toEqual([]);
  expect(violations).toEqual([]);
});
