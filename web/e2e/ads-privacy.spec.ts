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
  await expect(page.getByText(/No ad consent choice to reopen/)).toBeVisible();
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
    await expect(page.getByText(/No ad consent choice to reopen/)).toBeVisible();
    expect(stub.scriptRequests.map((request) => request.address)).toEqual(["/settings"]);
    expect(stub.pushes()).toHaveLength(0);
  });
}
