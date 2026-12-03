/**
 * Run inside scripts/web-e2e-offline.sh by the Web app workflow (#3277
 * CI-3296-1): each browser must still report itself online
 * (`navigator.onLine`) in the namespace that leads nowhere, otherwise the app
 * shows its offline state and the browser suites cannot test it. Exits 1
 * naming the browsers that report offline.
 */
import { chromium, firefox, webkit } from "@playwright/test";

const offline = [];
for (const [name, type] of Object.entries({ chromium, webkit, firefox })) {
  const browser = await type.launch();
  try {
    const page = await browser.newPage();
    await page.setContent("<p>online check</p>");
    const online = await page.evaluate(() => navigator.onLine);
    console.log(`${name}: navigator.onLine ${online}`);
    if (!online) offline.push(name);
  } finally {
    await browser.close();
  }
}
if (offline.length) {
  console.error(
    `Reported offline inside the browser-test network: ${offline.join(", ")}`,
  );
  process.exitCode = 1;
}
