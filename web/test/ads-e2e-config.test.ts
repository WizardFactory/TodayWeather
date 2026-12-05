import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// CODEX-3296-7: a run that expects an ads (or ad-free) artifact fails before any test is selected when the artifact's
// release.json says otherwise, so an accidentally ad-free fixture cannot silently run the ad-free suite.
describe("browser test configuration", () => {
  const list = (dist: string, expect?: string) =>
    spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "--list"], {
      encoding: "utf8",
      env: {
        ...process.env,
        WEB_E2E_DIST: dist,
        ...(expect ? { WEB_E2E_EXPECT: expect } : {}),
      },
    });

  it("CODEX-3296-7 fails when the artifact's release.json ads differs from the expected kind", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-e2e-kind-"));
    try {
      writeFileSync(join(dir, "release.json"), JSON.stringify({ ads: false }));
      const wrong = list(dir, "ads");
      expect(wrong.status).not.toBe(0);
      expect(wrong.stderr + wrong.stdout).toMatch(/WEB_E2E_EXPECT=ads.*"ads": false/s);
      const right = list(dir, "ad-free");
      expect(right.status, right.stderr).toBe(0);
      expect(right.stdout).not.toMatch(/ads-weather\.spec\.ts/);
      writeFileSync(join(dir, "release.json"), JSON.stringify({ ads: true }));
      const ads = list(dir, "ads");
      expect(ads.status, ads.stderr).toBe(0);
      expect(ads.stdout).toMatch(/ads-weather\.spec\.ts/);
      expect(list(dir, "ad-free").status).not.toBe(0);
      expect(list(dir, "maybe").status).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
