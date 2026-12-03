import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  candidateAds,
  releaseProblem,
  readSwitch,
  // @ts-expect-error JavaScript module run by the Web app workflow
} from "../../scripts/web-ads-release.mjs";

// #3277 BC-6: the tracked release switch, read by the workflow only.
const MASTER_PUSH = { event: "push", ref: "refs/heads/master" };
const SCRIPT = "scripts/web-ads-release.mjs";

describe("release switch (BC-6)", () => {
  it("BC-6 CODEX-3296-5 the tracked switch is valid and decides a master push, whichever value a reviewed change gives it", () => {
    const tracked = readSwitch(readFileSync("web/ads-release.json", "utf8"));
    expect(typeof tracked).toBe("boolean");
    expect(candidateAds({ switchAds: tracked, ...MASTER_PUSH })).toBe(tracked);
  });

  it("BC-6 the switch is exactly {\"ads\": false} or {\"ads\": true}", () => {
    expect(readSwitch('{"ads": true}\n')).toBe(true);
    expect(readSwitch('{"ads":false}')).toBe(false);
    for (const text of ["", "{", "[]", '{"ads": "true"}', '{"ads": 1}', '{"ads": true, "x": 1}', "{}", "true"])
      expect(() => readSwitch(text), text).toThrow(/web\/ads-release\.json/);
  });

  it("BC-6 only a master push with the switch on passes the repository variables to the candidate", () => {
    expect(candidateAds({ switchAds: true, ...MASTER_PUSH })).toBe(true);
    for (const context of [
      { event: "pull_request", ref: "refs/pull/1/merge" },
      { event: "workflow_dispatch", ref: "refs/heads/master" },
      { event: "push", ref: "refs/heads/main" },
      { event: "push", ref: "refs/heads/feat/x" },
    ])
      expect(candidateAds({ switchAds: true, ...context }), JSON.stringify(context)).toBe(false);
    expect(candidateAds({ switchAds: false, ...MASTER_PUSH })).toBe(false);
  });

  it("BC-6 the candidate's release.json ads must equal the choice; an absent field counts as false", () => {
    expect(releaseProblem({ ads: true }, true)).toBeNull();
    expect(releaseProblem({ ads: false }, false)).toBeNull();
    expect(releaseProblem({}, false)).toBeNull();
    // Switch on, variables missing: the build is ad-free and the run fails.
    expect(releaseProblem({ ads: false }, true)).toMatch(/release\.json.*ads.*false.*true/);
    expect(releaseProblem({}, true)).toMatch(/false/);
    expect(releaseProblem({ ads: true }, false)).toMatch(/true.*false/);
  });

  it("BC-6 C4 the Web app workflow passes ad values only by the switch's choice, checks release.json and uploads only web/dist", () => {
    const workflow = readFileSync(".github/workflows/web.yml", "utf8");
    // Every use of the repository variables is gated by the switch's choice for this run.
    const uses = workflow.match(/.*vars\.VITE_ADSENSE_\w+.*/g) ?? [];
    expect(uses).toHaveLength(2);
    for (const line of uses) expect(line).toMatch(/\$\{\{ steps\.ads\.outputs\.ads == 'true' && vars\.VITE_ADSENSE_(CLIENT|UNITS) \|\| '' \}\}/);
    expect(workflow).toContain('run: node scripts/web-ads-release.mjs inputs >> "$GITHUB_OUTPUT"');
    expect(workflow).toContain("run: node scripts/web-ads-release.mjs check web/dist");
    expect(workflow).toContain("run: npm run build:web:ads-fixture");
    expect(workflow).toContain("run: scripts/web-e2e-offline.sh npm run test:e2e:ads");
  });

  it("CI-3296-1 CODEX-3296-11 every browser-test step of the workflow runs in the network that leads nowhere, after a step that proves it", () => {
    const workflow = readFileSync(".github/workflows/web.yml", "utf8");
    const runs = workflow.match(/^\s+run: .*$/gm) ?? [];
    const browser = runs.filter((line) => /playwright test|test:e2e/.test(line));
    expect(browser).toHaveLength(3);
    for (const line of browser) expect(line.trim()).toMatch(/^run: scripts\/web-e2e-offline\.sh /);
    // CODEX-3296-11: both steps exist, in order, and every browser-test step comes after the proof.
    const sysctl = workflow.indexOf("kernel.apparmor_restrict_unprivileged_userns=0");
    const proof = workflow.indexOf("name: Prove the browser-test network leads nowhere");
    expect(sysctl).toBeGreaterThanOrEqual(0);
    expect(proof).toBeGreaterThanOrEqual(0);
    expect(proof).toBeGreaterThan(sysctl);
    for (const line of browser) expect(workflow.indexOf(line), line).toBeGreaterThan(proof);
    // CODEX-3296-10: the curl checks run inside the wrapper, in the proof script.
    const proofStep = workflow.slice(proof, workflow.indexOf("- name:", proof + 1));
    expect(proofStep).toContain("scripts/web-e2e-offline.sh scripts/web-e2e-offline-proof.sh");
    expect(proofStep).not.toMatch(/if scripts\/web-e2e-offline\.sh/);
    const wrapper = readFileSync("scripts/web-e2e-offline.sh", "utf8");
    expect(wrapper).toContain("unshare --user --map-root-user --net");
    expect(wrapper).toContain("ip link set lo up");
    // The candidate artifact is web/dist; no test build is uploaded under its name.
    const upload = workflow.slice(workflow.indexOf("name: web-static-dist"));
    expect(upload.match(/path: (\S+)/)?.[1]).toBe("web/dist");
    expect(workflow.match(/name: web-static-dist/g)).toHaveLength(1);
  });

  it("CODEX-3296-10 the proof counts only curl's connection failures as unreachable; a success or any other error fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-offline-proof-"));
    try {
      // A stand-in curl that exits with the code the test chooses and records its arguments.
      writeFileSync(
        join(dir, "curl"),
        '#!/bin/sh\necho "$@" >> "$CURL_LOG"\nprintf "%s" "$CURL_REMOTE_IP"\nexit "$CURL_EXIT"\n',
        { mode: 0o755 },
      );
      const log = join(dir, "calls.txt");
      const proof = (code: number, remoteIp = "") => {
        writeFileSync(log, "");
        return spawnSync("/bin/sh", ["scripts/web-e2e-offline-proof.sh"], {
          encoding: "utf8",
          env: { PATH: dir, CURL_EXIT: String(code), CURL_LOG: log, CURL_REMOTE_IP: remoteIp },
        });
      };
      for (const code of [6, 7, 28]) {
        const run = proof(code);
        expect(run.status, `curl exit ${code}: ${run.stderr}`).toBe(0);
        expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(3);
      }
      for (const code of [0, 1, 2, 35, 127]) expect(proof(code).status, `curl exit ${code}`).not.toBe(0);
      expect(proof(28, "192.0.2.1").status).not.toBe(0);
      proof(7);
      const calls = readFileSync(log, "utf8");
      expect(calls).toContain("https://pagead2.googlesyndication.com/");
      expect(calls).toMatch(/https:\/\/\d+\.\d+\.\d+\.\d+\//);
      expect(calls).toMatch(/https:\/\/\[[0-9a-f:]+\]\//);
      expect(calls).toMatch(/--max-time 5/);
      rmSync(join(dir, "curl"));
      expect(proof(7).status).not.toBe(0);
      expect(readFileSync(log, "utf8")).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("BC-6 the workflow commands: inputs prints the choice, check fails a mismatch", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-ads-release-"));
    try {
      const run = (args: string[], env: Record<string, string>) =>
        spawnSync(process.execPath, [SCRIPT, ...args], {
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", ...env },
        });
      const switchFile = join(dir, "switch.json");
      writeFileSync(switchFile, '{"ads": true}\n');
      const master = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/master" };
      const pr = { ...master, GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/7/merge" };
      expect(run(["inputs", "--switch", switchFile], master).stdout).toBe("ads=true\n");
      expect(run(["inputs", "--switch", switchFile], pr).stdout).toBe("ads=false\n");
      writeFileSync(join(dir, "release.json"), JSON.stringify({ ads: false }));
      const failed = run(["check", dir, "--switch", switchFile], master);
      expect(failed.status).toBe(1);
      expect(failed.stderr).toMatch(/release\.json/);
      expect(run(["check", dir, "--switch", switchFile], pr).status).toBe(0);
      writeFileSync(join(dir, "release.json"), JSON.stringify({ ads: true }));
      expect(run(["check", dir, "--switch", switchFile], master).status).toBe(0);
      expect(run(["check", dir, "--switch", switchFile], pr).status).toBe(1);
      // CODEX-3296-5: by default the tracked switch is read, whatever its value.
      const tracked = readSwitch(readFileSync("web/ads-release.json", "utf8"));
      expect(run(["inputs"], master).stdout).toBe(`ads=${tracked}\n`);
      // Both values through temporary switch files.
      for (const value of [true, false]) {
        writeFileSync(switchFile, JSON.stringify({ ads: value }));
        expect(run(["inputs", "--switch", switchFile], master).stdout).toBe(`ads=${value}\n`);
        writeFileSync(join(dir, "release.json"), JSON.stringify({ ads: value }));
        expect(run(["check", dir, "--switch", switchFile], master).status).toBe(0);
        writeFileSync(join(dir, "release.json"), JSON.stringify({ ads: !value }));
        expect(run(["check", dir, "--switch", switchFile], master).status).toBe(1);
      }
      expect(run(["inputs", "--switch"], master).status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
