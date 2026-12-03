import { test, expect } from "./ads-stub";

test.use({ locale: "en-US", serviceWorkers: "block" });
const choices = "Ad privacy choices";

for (const address of ["/settings", "/settings/"]) {
  test(`CP-3 opens Google's message only after the Settings press at ${address}`, async ({ page, stub }) => {
    stub.options.privacy = "choice";
    await page.goto(address);
    const button = page.getByRole("button", { name: choices });
    await expect(button).toBeVisible();
    expect(stub.scriptRequests).toHaveLength(0);
    await button.click();
    await expect(page.getByRole("status").filter({ hasText: "Google's ad privacy message is open." })).toBeVisible();
    await expect.poll(() => stub.events.filter((event) => event.type === "privacy-open")).toHaveLength(1);
    expect(stub.scriptRequests.map((request) => request.address)).toEqual([address]);
    expect(stub.pushes()).toHaveLength(0);
    await expect(page.locator(".ad-slot")).toHaveCount(0);
  });
}

test("CP-3 reports no choice when Google says the EU framework does not apply", async ({ page, stub }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: choices }).click();
  await expect(page.getByText(/No European ad consent choice to reopen/)).toBeVisible();
  expect(stub.pushes()).toHaveLength(0);
});

test("CP-3 offers a retry when the script fails", async ({ page, stub }) => {
  stub.options.fail = true;
  await page.goto("/settings");
  await page.getByRole("button", { name: choices }).click();
  await expect(page.getByText(/choices could not be loaded/)).toBeVisible();
  stub.options.fail = false;
  stub.options.privacy = "choice";
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Google's ad privacy message is open.")).toBeVisible();
  expect(stub.scriptRequests).toHaveLength(2);
  expect(stub.pushes()).toHaveLength(0);
});

test("CP-3 offers a retry after ten seconds without an answer", async ({ page, stub }) => {
  stub.options.privacy = "silent";
  await page.clock.install();
  await page.goto("/settings");
  await page.getByRole("button", { name: choices }).click();
  await expect.poll(() => stub.loads().length).toBe(1);
  await page.clock.fastForward(10_000);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(stub.pushes()).toHaveLength(0);
});

for (const address of ["/settings?x=1", "/settings/p_0_0"]) {
  test(`CP-3 first moves ${address} to a clean Settings document`, async ({ page, stub }) => {
    await page.goto(address);
    const button = page.getByRole("button", { name: choices });
    const docId = () => page.evaluate(() => Reflect.get(window, "__docId"));
    const original = await docId();
    await button.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect.poll(docId).not.toBe(original);
    await expect(button).toBeVisible();
    expect(stub.scriptRequests).toHaveLength(0);
    await button.click();
    await expect(page.getByText(/No European ad consent choice to reopen/)).toBeVisible();
    expect(stub.scriptRequests.map((request) => request.address)).toEqual(["/settings"]);
    expect(stub.pushes()).toHaveLength(0);
  });
}

for (const loadedLate of [false, true]) {
  test(`CODEX-3301-04 CP-3 retry replaces the timed-out script document (late load: ${loadedLate})`, async ({ page, stub }) => {
    stub.hold();
    stub.options.privacy = "choice";
    await page.clock.install();
    await page.goto("/settings");
    await page.getByRole("button", { name: choices }).click();
    await expect.poll(() => stub.scriptRequests.length).toBe(1);
    await page.clock.fastForward(10_000);
    const retry = page.getByRole("button", { name: "Retry" });
    await expect(retry).toBeVisible();
    if (loadedLate) {
      stub.release();
      await expect.poll(() => stub.loads().length).toBe(1);
    }
    const docId = () => page.evaluate(() => Reflect.get(window, "__docId"));
    const original = await docId();
    await retry.click();
    await expect.poll(docId).not.toBe(original);
    const privacy = page.getByRole("button", { name: choices });
    await expect(privacy).toBeVisible();
    stub.release();
    expect(stub.scriptRequests).toHaveLength(1);
    expect(stub.events.filter((event) => event.type === "privacy-open")).toHaveLength(0);
    await privacy.click();
    await expect(page.getByText("Google's ad privacy message is open.")).toBeVisible();
    expect(stub.scriptRequests).toHaveLength(2);
  });
}

for (const leave of ["stay", "settings", "fragment"] as const) {
  test(`CODEX-3301-03 CP-1 pending consent never queues an old slot (${leave})`, async ({ page, stub }) => {
    stub.options.privacy = "pending";
    await page.goto("/weather/seoul/hourly");
    const slot = page.locator('.ad-slot[data-ad-placement="weather"]');
    await slot.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect.poll(() => stub.loads().length).toBe(1);
    await expect(slot).not.toHaveClass(/filled/);
    expect(stub.pushes()).toHaveLength(0);
    if (leave === "settings") {
      await page.getByRole("link", { name: "Settings" }).first().click();
      await expect(page).toHaveURL(/\/settings$/);
    }
    await page.evaluate((fragment) => {
      if (fragment) window.location.hash = "#lat=0";
      Reflect.get(window, "__answerAdConsent")();
    }, leave === "fragment");
    if (leave === "stay") {
      await expect(slot).toHaveClass(/filled/);
      expect(stub.pushes()).toHaveLength(1);
      expect(stub.events.filter((event) => event.type === "send")).toHaveLength(1);
    } else {
      await expect(slot).toHaveCount(0);
      expect(stub.pushes()).toHaveLength(0);
      expect(stub.events.filter((event) => event.type === "send")).toHaveLength(0);
    }
  });
}
