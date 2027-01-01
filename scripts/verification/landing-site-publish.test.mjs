import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

// The template of the hourly job (SC-4, #3456). Nothing here reaches AWS or GitHub: the inline build runs on a local
// repository, and stand-ins take the place of npm and the AWS CLI.

const root = fileURLToPath(new URL("../../", import.meta.url));
const readJson = (path) => existsSync(join(root, path)) ? JSON.parse(readFileSync(join(root, path), "utf8")) : {};
const template = readJson("infra/landing/site-publish/stack.json");
const lifecycle = readJson("infra/landing/site-publish/landing-lifecycle.json");
const resources = template.Resources ?? {};
const ofType = (type) => Object.values(resources).filter((resource) => resource.Type === type).map(({ Properties }) => Properties);
const only = (type) => {
  const found = ofType(type);
  assert.equal(found.length, 1, `Expected one ${type}`);
  return found[0];
};

const values = {
  "AWS::Partition": "aws", "AWS::Region": "region-1", "AWS::AccountId": "123456789012", "AWS::StackName": "site-publish", LandingBucket: "landing", State: "state",
};
const attributes = {
  "State.Arn": "arn:aws:s3:::state", "Logs.Arn": "arn:aws:logs:region-1:123456789012:log-group:/aws/codebuild/site-publish:*",
  "Project.Arn": "arn:aws:codebuild:region-1:123456789012:project/site-publish",
};
/** Fills in the references of a policy with the values above. */
function resolve(value) {
  if (Array.isArray(value)) return value.map(resolve);
  if (typeof value !== "object" || value === null) return value;
  if ("Ref" in value) return values[value.Ref] ?? assert.fail(`Unknown reference ${value.Ref}`);
  if ("Fn::GetAtt" in value) return attributes[value["Fn::GetAtt"].join(".")] ?? assert.fail(`Unknown attribute ${value["Fn::GetAtt"]}`);
  if ("Fn::Sub" in value) return value["Fn::Sub"].replace(/\$\{([^}]+)\}/g, (_all, name) => values[name] ?? attributes[name] ?? assert.fail(`Unknown ${name}`));
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolve(entry)]));
}
const list = (value) => (Array.isArray(value) ? value : [value]);
const roleFor = (service) => ofType("AWS::IAM::Role").find((role) => role.AssumeRolePolicyDocument.Statement[0].Principal.Service === service) ?? assert.fail(`No role for ${service}`);
const statementsOf = (role) => resolve(role.Policies).flatMap(({ PolicyDocument }) => PolicyDocument.Statement);
const covers = (pattern, resource) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[\\s\\S]*").replaceAll("?", "[\\s\\S]")}$`).test(resource);
/** Whether the statements allow an action. A condition other than one on the listed prefix is not understood. */
const allows = (statements, action, resource, prefix) => statements.some((statement) => {
  assert.equal(statement.Effect, "Allow");
  if (!list(statement.Action).some((allowed) => covers(allowed, action)) || !list(statement.Resource).some((allowed) => covers(allowed, resource))) return false;
  if (!statement.Condition) return true;
  assert.deepEqual(Object.keys(statement.Condition), ["StringEquals"]);
  assert.deepEqual(Object.keys(statement.Condition.StringEquals), ["s3:prefix"]);
  return list(statement.Condition.StringEquals["s3:prefix"]).includes(prefix);
});

const languages = ["ko", "en", "ja", "de", "fr", "pt", "es"];
const sections = ["weather", "guide", "help", "about", "updates"];
const jobPatterns = [...languages.flatMap((language) => sections.map((section) => `${language}/${section}/`)), "site-assets/", "404.html", "sitemap.xml"];
const jobKeys = [
  ...readJson("landing/site/cities.json").map(({ language, slug }) => `${language}/weather/${slug}/index.html`),
  ...languages.flatMap((language) => sections.map((section) => `${language}/${section}/index.html`)),
  ...languages.flatMap((language) => ["yesterday", "feels-like", "fine-dust", "uv-index", "warnings", "precipitation", "data-sources", "widgets"].map((topic) => `${language}/guide/${topic}/index.html`)),
  "site-assets/0123456789ab/site.css", "404.html", "sitemap.xml",
];
const protectedKeys = [
  "index.html", "ko/index.html", "en/index.html", "ko/compare/index.html", "ko/widget/index.html", "landing-assets/0123456789ab/landing.css", "robots.txt", "app-ads.txt",
  "ads.txt", "mobile/privacy.html", "mobile/terms.en.html", "og/a.png", "favicon.ico", "apple-touch-icon.png", "naver0.html", "landing-release.json", "ko/weather", "xx/weather/index.html",
  "sitemap.xml.bak", "a/sitemap.xml", "site-assets", "answers/seoul.json", "",
];

test("the job's role writes and reads every key of the job and no protected key", () => {
  const statements = statementsOf(roleFor("codebuild.amazonaws.com"));
  assert.equal(new Set(jobKeys).size, 62 + 35 + 56 + 3);
  for (const action of ["s3:GetObject", "s3:PutObject"]) {
    for (const key of jobKeys) assert.ok(allows(statements, action, `arn:aws:s3:::landing/${key}`), `${action} ${key}`);
    for (const key of protectedKeys) assert.ok(!allows(statements, action, `arn:aws:s3:::landing/${key}`), `${action} ${key}`);
    for (const key of ["answers/seoul.json", "runs/a.json"]) assert.ok(allows(statements, action, `arn:aws:s3:::state/${key}`), `${action} ${key}`);
    assert.ok(!allows(statements, action, "arn:aws:s3:::state/other/a.json"));
    assert.ok(!allows(statements, action, "arn:aws:s3:::another/sitemap.xml"));
  }
});

test("the job's role lists only the prefixes of the job", () => {
  const statements = statementsOf(roleFor("codebuild.amazonaws.com"));
  for (const prefix of jobPatterns) assert.ok(allows(statements, "s3:ListBucket", "arn:aws:s3:::landing", prefix), prefix);
  for (const prefix of [undefined, "", "ko/", "ko/compare/", "mobile/", "landing-assets/", "s"]) assert.ok(!allows(statements, "s3:ListBucket", "arn:aws:s3:::landing", prefix), String(prefix));
  assert.ok(allows(statements, "s3:ListBucket", "arn:aws:s3:::state", "answers/"));
  assert.ok(!allows(statements, "s3:ListBucket", "arn:aws:s3:::state", ""));
});

test("the keys of the template are the keys of the publisher", async () => {
  const { isPublicKey, publicPrefixes } = await import("../../landing/site/publish-keys.ts");
  assert.deepEqual([...publicPrefixes].sort(), [...jobPatterns].sort());
  for (const key of jobKeys) assert.ok(isPublicKey(key), key);
  for (const key of protectedKeys) assert.ok(!isPublicKey(key), key);
});

test("the job's role has no other permission: no delete, no CloudFront, no wildcard action", () => {
  const actions = statementsOf(roleFor("codebuild.amazonaws.com")).flatMap(({ Action }) => list(Action));
  assert.deepEqual([...new Set(actions)].sort(), ["logs:CreateLogStream", "logs:PutLogEvents", "s3:GetObject", "s3:ListBucket", "s3:PutObject"]);
  for (const { Action, Resource } of statementsOf(roleFor("codebuild.amazonaws.com"))) {
    if (list(Action).some((action) => action.startsWith("logs:"))) assert.deepEqual(list(Resource), [attributes["Logs.Arn"]]);
  }
  for (const role of ofType("AWS::IAM::Role")) assert.equal(role.ManagedPolicyArns, undefined);
  assert.equal(ofType("AWS::IAM::Role").length, 2);
  assert.doesNotMatch(JSON.stringify(template), /Delete(?!ionPolicy)|cloudfront|AKIA|SecretsManager|GITHUB_TOKEN|SourceCredential|Webhook/i);
});

test("each role is trusted only for its own caller", () => {
  assert.deepEqual(resolve(roleFor("codebuild.amazonaws.com").AssumeRolePolicyDocument.Statement), [{
    Effect: "Allow", Principal: { Service: "codebuild.amazonaws.com" }, Action: "sts:AssumeRole",
    Condition: { StringEquals: { "aws:SourceAccount": "123456789012", "aws:SourceArn": attributes["Project.Arn"] } },
  }]);
  const schedule = roleFor("scheduler.amazonaws.com");
  assert.deepEqual(resolve(schedule.AssumeRolePolicyDocument.Statement), [{
    Effect: "Allow", Principal: { Service: "scheduler.amazonaws.com" }, Action: "sts:AssumeRole",
    Condition: { StringEquals: { "aws:SourceAccount": "123456789012", "aws:SourceArn": "arn:aws:scheduler:region-1:123456789012:schedule-group/site-publish" } },
  }]);
  assert.deepEqual(statementsOf(schedule), [{ Effect: "Allow", Action: "codebuild:StartBuild", Resource: attributes["Project.Arn"] }]);
});

test("the schedule is hourly, away from the hour, disabled at first and alone in its group", () => {
  const schedule = only("AWS::Scheduler::Schedule");
  assert.equal(resolve(only("AWS::Scheduler::ScheduleGroup").Name), "site-publish");
  assert.deepEqual(schedule.GroupName, { Ref: "ScheduleGroup" });
  const minute = Number(/^cron\((\d+) \* \* \* \? \*\)$/.exec(schedule.ScheduleExpression)?.[1]);
  assert.ok(minute >= 5 && minute <= 55, schedule.ScheduleExpression);
  assert.deepEqual(schedule.FlexibleTimeWindow, { Mode: "OFF" });
  assert.deepEqual(schedule.State, { Ref: "ScheduleState" });
  assert.deepEqual([template.Parameters.ScheduleState.Default, template.Parameters.ScheduleState.AllowedValues], ["DISABLED", ["DISABLED", "ENABLED"]]);
  assert.deepEqual([resolve(schedule.Target.Arn), schedule.Target.RoleArn, schedule.Target.Input], [attributes["Project.Arn"], { "Fn::GetAtt": ["ScheduleRole", "Arn"] }, undefined]);
});

test("the project has no source connection and runs one build at a time", () => {
  const project = only("AWS::CodeBuild::Project");
  assert.deepEqual([project.Source.Type, project.Artifacts, project.ConcurrentBuildLimit], ["NO_SOURCE", { Type: "NO_ARTIFACTS" }, 1]);
  assert.deepEqual(Object.keys(project.Source).sort(), ["BuildSpec", "Type"]);
  assert.ok(project.TimeoutInMinutes < 60);
  assert.equal(resolve(project.Name), "site-publish");
  assert.deepEqual(project.ServiceRole, { "Fn::GetAtt": ["ProjectRole", "Arn"] });
  assert.deepEqual(project.Environment.EnvironmentVariables, [
    { Name: "SITE_MODE", Value: { Ref: "Mode" } }, { Name: "SITE_COMMIT", Value: { Ref: "ApprovedCommit" } },
    { Name: "LANDING_BUCKET", Value: { Ref: "LandingBucket" } }, { Name: "STATE_BUCKET", Value: { Ref: "State" } },
  ]);
  assert.notEqual(project.Environment.PrivilegedMode, true);
  assert.deepEqual([template.Parameters.Mode.Default, template.Parameters.Mode.AllowedValues], ["activation", ["activation", "rolling"]]);
  assert.equal(template.Parameters.ApprovedCommit.Default, "");
  const pattern = new RegExp(template.Parameters.ApprovedCommit.AllowedPattern);
  for (const [value, ok] of [["", true], ["a".repeat(40), true], ["a".repeat(39), false], ["A".repeat(40), false], ["master", false]]) assert.equal(pattern.test(value), ok, value);
});

test("the private bucket is not versioned, not public, and only its run summaries expire", () => {
  const bucket = only("AWS::S3::Bucket");
  assert.equal(bucket.VersioningConfiguration, undefined);
  assert.deepEqual(bucket.PublicAccessBlockConfiguration, { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true });
  assert.deepEqual(bucket.LifecycleConfiguration.Rules.map(({ Prefix, Status, ExpirationInDays }) => [Prefix, Status, ExpirationInDays]), [["runs/", "Enabled", 35]]);
  const state = Object.values(resources).find(({ Type }) => Type === "AWS::S3::Bucket");
  assert.deepEqual([state.DeletionPolicy, state.UpdateReplacePolicy], ["Retain", "Retain"]);
});

test("the lifecycle rules of the landing bucket cover old versions under the job's keys only", () => {
  assert.deepEqual(lifecycle.Rules.map(({ Filter }) => Filter.Prefix).sort(), [...jobPatterns].sort());
  assert.equal(new Set(lifecycle.Rules.map(({ ID }) => ID)).size, jobPatterns.length);
  for (const { ID, Filter, ...rule } of lifecycle.Rules) assert.deepEqual(rule, { Status: "Enabled", NoncurrentVersionExpiration: { NoncurrentDays: 7 } }, ID);
  for (const key of protectedKeys.filter((key) => key !== "sitemap.xml.bak")) assert.ok(!lifecycle.Rules.some(({ Filter }) => key.startsWith(Filter.Prefix)), key);
});

test("two alarms reach the owner: a failed build, and three hours without a successful one", () => {
  const alarms = Object.fromEntries(ofType("AWS::CloudWatch::Alarm").map((alarm) => [alarm.MetricName, alarm]));
  assert.deepEqual(Object.keys(alarms).sort(), ["FailedBuilds", "SucceededBuilds"]);
  for (const alarm of Object.values(alarms)) {
    assert.deepEqual([alarm.Namespace, alarm.Statistic, alarm.AlarmActions, resolve(alarm.Dimensions)], ["AWS/CodeBuild", "Sum", [{ Ref: "Alarms" }], [{ Name: "ProjectName", Value: "site-publish" }]]);
  }
  const { FailedBuilds: failed, SucceededBuilds: succeeded } = alarms;
  assert.deepEqual([failed.ComparisonOperator, failed.Threshold, failed.EvaluationPeriods, failed.TreatMissingData], ["GreaterThanOrEqualToThreshold", 1, 1, "notBreaching"]);
  // A failure of the next hour has to be a new alarm.
  assert.ok(failed.Period < 3600);
  assert.deepEqual([succeeded.ComparisonOperator, succeeded.Threshold, succeeded.Period * succeeded.EvaluationPeriods, succeeded.TreatMissingData], ["LessThanThreshold", 1, 3 * 3600, "breaching"]);
  assert.deepEqual(only("AWS::SNS::Topic").Subscription, [{ Protocol: "email", Endpoint: { Ref: "OwnerEmail" } }]);
  assert.equal(template.Parameters.OwnerEmail.Default, undefined);
});

// The inline build.

function buildScript() {
  const text = only("AWS::CodeBuild::Project").Source.BuildSpec["Fn::Join"][1].join("\n");
  const block = /^version: 0\.2\nphases:\n  install:\n    runtime-versions:\n      nodejs: 22\n  build:\n    commands:\n      - \|\n((?: {8}.*(?:\n|$)|\n)+)$/.exec(text)?.[1];
  assert.ok(block, "The build specification has one install line and one script");
  return block.replace(/^ {8}/gm, "");
}

const url = "https://github.com/WizardFactory/TodayWeather.git";
let work;
let origin;
const commits = {};
const cleanEnv = { PATH: process.env.PATH, HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "file" };
const author = { GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid" };

before(() => {
  work = mkdtempSync(join(tmpdir(), "site-publish-test-"));
  origin = join(work, "origin.git");
  const source = join(work, "source");
  mkdirSync(source);
  const git = (...args) => execFileSync("git", args, { cwd: source, env: { ...cleanEnv, ...author }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (name) => {
    writeFileSync(join(source, `${name}.txt`), name);
    git("add", ".");
    git("commit", "-q", "-m", name);
    commits[name] = git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "master");
  commit("first");
  git("tag", "-a", "android/v1.0.0", "-m", "release");
  commit("approved");
  git("checkout", "-q", "-b", "topic");
  commit("topic");
  git("checkout", "-q", "master");
  git("merge", "-q", "--no-ff", "-m", "merged", "topic");
  commits.merged = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "open", commits.approved);
  commit("outside");
  git("tag", "master"); // A tag with the name of the branch must not take its place.
  git("checkout", "-q", "refs/heads/master");
  git("checkout", "-q", "-B", "master");
  commit("moved");
  execFileSync("git", ["clone", "-q", "--bare", source, origin], { env: cleanEnv });
});
after(() => rmSync(work, { recursive: true, force: true }));

/** Runs the inline build in an empty folder. `calls` has each npm and AWS call with the checked out commit. */
function build(settings, { shell = "/bin/sh", from = origin, failing = "" } = {}) {
  const folder = mkdtempSync(join(work, "build-"));
  const bin = join(folder, "bin");
  mkdirSync(bin);
  const log = join(folder, "calls");
  writeFileSync(log, "");
  writeFileSync(join(bin, "npm"), `#!/bin/sh
echo "npm $* @$(git rev-parse HEAD) commits=$(git rev-list --count HEAD) tags=$(git tag -l 'android/*') shallow=$(git rev-parse --is-shallow-repository)" >> "${log}"
[ "$*" != "${failing}" ] || exit 1
[ "$*" != "run publish:site" ] || aws put
`);
  writeFileSync(join(bin, "aws"), `#!/bin/sh\necho "aws $*" >> "${log}"\n`);
  for (const name of ["npm", "aws"]) chmodSync(join(bin, name), 0o755);
  const result = spawnSync(shell, ["-c", buildScript()], {
    cwd: folder, encoding: "utf8",
    env: { ...cleanEnv, PATH: `${bin}:${cleanEnv.PATH}`, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.file://${from}.insteadOf`, GIT_CONFIG_VALUE_0: url, ...settings },
  });
  return { status: result.status, output: result.stdout + result.stderr, calls: readFileSync(log, "utf8").split("\n").filter(Boolean) };
}
const history = { first: 1, approved: 2, merged: 4, moved: 5 };
const succeeded = (name) => {
  const facts = `@${commits[name]} commits=${history[name]} tags=android/v1.0.0 shallow=false`;
  return [`npm ci --ignore-scripts ${facts}`, `npm run publish:site ${facts}`, "aws put"];
};

test("the build clones the public repository without a credential and runs only the repository's commands", () => {
  const script = buildScript();
  assert.deepEqual(script.match(/https?:\/\/\S+/g), [url]);
  assert.deepEqual(script.match(/^\s*(?:npm|npx|node|aws|curl|tsx)\b.*/gm)?.map((line) => line.trim()), ["npm ci --ignore-scripts", "npm run publish:site"]);
  assert.match(script, /git clone .*--branch master /);
  assert.doesNotMatch(script, /--depth|--single-branch|--no-tags/);
  assert.equal(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["publish:site"], "tsx landing/site/publish.ts");
  assert.equal(existsSync(join(root, "buildspec.yml")), false);
});

for (const shell of ["/bin/sh", "/bin/dash"].filter(existsSync)) {
  test(`activation builds the approved commit with its history and tags although master moved (${shell})`, () => {
    for (const name of ["approved", "merged", "moved"]) {
      const result = build({ SITE_MODE: "activation", SITE_COMMIT: commits[name] }, { shell });
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(result.calls, succeeded(name));
    }
  });

  test(`rolling builds the current master, whatever commit was approved (${shell})`, () => {
    for (const commit of ["", commits.approved]) {
      const result = build({ SITE_MODE: "rolling", SITE_COMMIT: commit }, { shell });
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(result.calls, succeeded("moved"));
    }
  });

  test(`a refused approval runs no command of the repository and writes nothing (${shell})`, () => {
    const refused = {
      "a commit outside master": { SITE_MODE: "activation", SITE_COMMIT: commits.outside },
      "a commit of a merged topic branch": { SITE_MODE: "activation", SITE_COMMIT: commits.topic },
      "an unknown commit": { SITE_MODE: "activation", SITE_COMMIT: "0".repeat(40) },
      "no commit": { SITE_MODE: "activation" },
      "an empty commit": { SITE_MODE: "activation", SITE_COMMIT: "" },
      "a short commit": { SITE_MODE: "activation", SITE_COMMIT: commits.approved.slice(0, 12) },
      "a long commit": { SITE_MODE: "activation", SITE_COMMIT: `${commits.approved}0` },
      "capitals": { SITE_MODE: "activation", SITE_COMMIT: "ABCDEF0123".repeat(4) },
      "a branch": { SITE_MODE: "activation", SITE_COMMIT: "master" },
      "a pattern": { SITE_MODE: "activation", SITE_COMMIT: ".".repeat(40) },
      "an option": { SITE_MODE: "activation", SITE_COMMIT: `--${"a".repeat(38)}` },
      "two lines": { SITE_MODE: "activation", SITE_COMMIT: `${commits.approved.slice(0, 19)}\n${commits.approved.slice(0, 20)}` },
      "no mode": { SITE_COMMIT: commits.approved },
      "an empty mode": { SITE_MODE: "", SITE_COMMIT: commits.approved },
      "an unknown mode": { SITE_MODE: "Rolling", SITE_COMMIT: commits.approved },
    };
    for (const [name, settings] of Object.entries(refused)) {
      const result = build(settings, { shell });
      assert.notEqual(result.status, 0, name);
      assert.deepEqual(result.calls, [], name);
    }
  });
}

test("a failed clone or install stops the build", () => {
  const settings = { SITE_MODE: "activation", SITE_COMMIT: commits.approved };
  const cloned = build(settings, { from: join(work, "missing.git") });
  assert.notEqual(cloned.status, 0);
  assert.deepEqual(cloned.calls, []);
  for (const mode of ["activation", "rolling"]) {
    const installed = build({ ...settings, SITE_MODE: mode }, { failing: "ci --ignore-scripts" });
    assert.notEqual(installed.status, 0);
    assert.equal(installed.calls.length, 1);
  }
  const failed = build(settings, { failing: "run publish:site" });
  assert.notEqual(failed.status, 0);
  assert.equal(failed.calls.length, 2);
});

// The runbook of the job asks for the evidence of the plan before each step.

test("the runbook names the evidence before a build, a record and a withdrawal", () => {
  const runbook = readFileSync(join(root, "docs/operations/landing-deploy.md"), "utf8");
  const part = (number) => {
    const start = runbook.indexOf(`\n### ${number} `);
    assert.notEqual(start, -1, number);
    const end = runbook.indexOf("\n##", start + 1);
    return end < 0 ? runbook.slice(start) : runbook.slice(start, end);
  };
  const expected = {
    10.1: [/plans\/issue-3452\.md/, /INT-F/, /OP-API/, /public edge/, /Korea and overseas/, /all 62 cities/, /malformed or repeated selector/, /caches an explicit answer/,
      /without the parameter/, /28 days/, /both hosts/, /plans\/issue-3452\.md#owner-operations-ak\)/,
      // Only the permission to show weather is a condition. This release stores none, so it needs no permission to store.
      /decision on storing/, /no permission to store is needed/, /pages .* are held/, /permission to show the weather is missing/, /`airSelection`/, /`no-store`/,
      /shared cache/, /`air: \{\}` and `storage: \{\}`/, /OP-4/],
    10.3: [/managing-targets-templated\.html/, /newly approved/],
    10.4: [/started by the schedule/, /`SUCCEEDED`/, /mode `activation`/, /all 62 cities/, /after that build/, /`PASSED`/, /A trial never/],
    10.5: [/redirect/, /another city/, /`403` or `404`/],
    10.6: [/`Read <key>/],
    10.8: [/after the confirmation/],
    10.9: [/credit, link or notice/, /remove kept versions and recovery copies/, /not restorable/, /[Ww]eather that loses its permission/, /no-success alarm on/],
  };
  const missing = Object.entries(expected).flatMap(([number, patterns]) => patterns.filter((pattern) => !pattern.test(part(number))).map((pattern) => `${number} ${pattern}`));
  assert.deepEqual(missing, []);
});

// The manual release after the handover of the sitemap.

test("the manual release neither saves, packages, uploads, invalidates nor restores the sitemap", () => {
  const runbook = readFileSync(join(root, "docs/operations/landing-deploy.md"), "utf8");
  const section = (title) => {
    const start = runbook.search(new RegExp(`^## \\d+\\. ${title}`, "m"));
    assert.notEqual(start, -1, title);
    const end = runbook.slice(start + 3).search(/^## /m);
    return end < 0 ? runbook.slice(start) : runbook.slice(start, start + 3 + end);
  };
  const code = (title) => [...section(title).matchAll(/^ *```[a-z]*\n([\s\S]*?)^ *```/gm)].map((match) => match[1]).join("\n");
  for (const title of ["Read-Only Preflight", "Build and Package", "Targeted CloudFront Invalidation", "Rollback Procedure"]) assert.doesNotMatch(code(title), /sitemap/, title);
  assert.doesNotMatch(section("Upload Order"), /Root metadata \(`sitemap\.xml`\)|max-age=3600.*sitemap/);
  assert.match(section("Upload Order"), /never.*`sitemap\.xml`/i);
  assert.match(section("Rollback Procedure"), /leave `sitemap\.xml`/i);
  assert.match(section("Post-Deploy Live Verification"), /`\/sitemap\.xml`/);
  assert.match(runbook, /^### .*Handover check/m);
});

test("the runbook asks for a decision, the first proof and new paths before a retry, a restore or a fallback upload", () => {
  const runbook = readFileSync(join(root, "docs/operations/landing-deploy.md"), "utf8");
  const section = (number) => runbook.slice(runbook.indexOf(`\n## ${number}. `), runbook.indexOf(`\n## ${number + 1}. `));
  const between = (text, from, to) => {
    const start = text.indexOf(from);
    assert.notEqual(start, -1, from);
    const end = text.indexOf(to, start);
    assert.notEqual(end, -1, to);
    return text.slice(start, end);
  };
  const expected = [
    ["preflight", section(3), [/before every upload, retry, restore and fallback upload/, /^ *# 1\. .*protected-path hashes/m, /^export LANDING_PREFLIGHT_DIR=/m, /get-distribution-config/, /get-response-headers-policy/]],
    ["retry", between(section(5), "**If the upload stops midway**", "**Link-free package"), [
      /decision by AK/, /same commit, form, package and receipt digest/, /same snapshot and its digest/, /first backup/, /\[§3\]/,
      /new `--backup` and `--execution-log`/, /without `--approve-root`.*can publish/s, /names every root file that is still missing/, /exactly those/, /another new pair/, /Stop and ask AK/,
    ]],
    ["created image", section(5), [/`created`/]],
    ["verification", section(8), [/With a measurement ID/, /With an empty setting/, /no request to Google/, /doesn't apply/, /recorded with the earlier release/, /never in public/i]],
    ["restore", between(section(9), "\n1. ", "export LANDING_APPROVED_COMMIT"), [/AK approves this recovery/, /private release log/, /earlier approval of the package isn't enough/, /\[§3\]/, /snapshot digest/, /form/, /root files?/]],
    ["fallback", between(section(5), "**Link-free package", "The manual release never writes"), [/\[§3\]/, /AK approves its use now/]],
  ];
  assert.deepEqual(expected.flatMap(([name, text, patterns]) => patterns.filter((pattern) => !pattern.test(text)).map((pattern) => `${name} ${pattern}`)), []);
  assert.doesNotMatch(section(5), /[Rr]un the same command again/);
  // Every step of section 3 that another part names is there.
  const steps = [...section(3).matchAll(/^ *# (\d+)\. /gm)].map(([, step]) => step);
  const named = [...runbook.matchAll(/§3(?:\]\([^)]*\))?, step (\d+)/g)].map(([, step]) => step);
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((step) => !steps.includes(step)), []);
  // A later preflight must not replace the settings that a rollback brings back.
  assert.doesNotMatch(runbook, /\$LANDING_BACKUP_DIR\/(?:distribution-config|app-ads|ads)/);
});

test("the preflight of the runbook stops visibly at a failed, empty or other answer and never uses a folder twice", () => {
  const runbook = readFileSync(join(root, "docs/operations/landing-deploy.md"), "utf8");
  const [, script] = /\n## 3\. [\s\S]*?\n```bash\n([\s\S]*?)\n```/.exec(runbook);
  const folder = mkdtempSync(join(tmpdir(), "tw-landing-preflight-"));
  try {
    const bin = join(folder, "bin");
    mkdirSync(bin);
    const stub = (name, body) => {
      writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    // A failing curl or aws can have written something, as after a broken connection.
    stub("date", "echo 20270101T000000Z");
    stub("curl", `out=/dev/stdout; for ((i = 1; i <= $#; i++)); do [ "\${!i}" = -o ] && { j=$((i + 1)); out="\${!j}"; }; done
url="\${!#}"; echo "curl $url" >> "$STUB_CALLS"
case "$url" in *"$STUB_BAD_URL") code="$STUB_CURL_CODE"; status="$STUB_CURL_STATUS"; body="$STUB_CURL_BODY";; *) code=0; status=200; body="ads of $url";; esac
printf %s "$body" > "$out"; [ "$out" = /dev/stdout ] || printf %s "$status"; exit "$code"`);
    stub("aws", `echo "aws $*" >> "$STUB_CALLS"
case "$2" in get-distribution-config) printf %s "$STUB_CONFIG"; exit "$STUB_CONFIG_CODE";; get-response-headers-policy) printf %s "$STUB_POLICY"; exit "$STUB_POLICY_CODE";; esac; exit 99`);
    const config = (...ids) => JSON.stringify({ ETag: "E1", DistributionConfig: {
      DefaultCacheBehavior: { ResponseHeadersPolicyId: ids[0] },
      CacheBehaviors: { Quantity: ids.length - 1, Items: ids.slice(1).map((id) => ({ ResponseHeadersPolicyId: id })) },
    } });
    let count = 0;
    const run = (env = {}, backup = join(folder, `run-${++count}`)) => {
      mkdirSync(backup, { recursive: true });
      const calls = join(backup, "calls");
      const result = spawnSync("/bin/bash", ["-c", script], { encoding: "utf8", env: {
        PATH: `${bin}:/usr/bin:/bin`, STUB_CALLS: calls, LANDING_BACKUP_DIR: backup, AWS_PROFILE: "p", LANDING_DISTRIBUTION: "d",
        STUB_BAD_URL: "none", STUB_CONFIG: config("policy-a", "policy-b", "policy-a", undefined), STUB_CONFIG_CODE: "0", STUB_POLICY: '{"ETag":"E2"}', STUB_POLICY_CODE: "0", ...env,
      } });
      return { ...result, backup, out: join(backup, "preflight-20270101T000000Z"), calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" };
    };
    const good = run();
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /^Preflight saved in .*preflight-20270101T000000Z$/m);
    for (const name of ["app-ads", "ads"]) {
      const expected = createHash("sha256").update(`ads of https://todayweather.ai/${name}.txt`).digest("hex");
      assert.equal(readFileSync(join(good.out, `${name}.sha256`), "utf8").slice(0, 64), expected);
    }
    // Policies come from the parsed JSON, each once, also when it is written without spaces.
    assert.deepEqual([...good.calls.matchAll(/get-response-headers-policy.* --id (\S+)/g)].map(([, id]) => id), ["policy-a", "policy-b"]);
    for (const id of ["policy-a", "policy-b"]) assert.equal(readFileSync(join(good.out, `headers-policy-${id}.json`), "utf8"), '{"ETag":"E2"}');

    const wrong = (name, result) => {
      assert.notEqual(result.status, 0, name);
      assert.doesNotMatch(result.stdout, /Preflight saved/, name);
      assert.notEqual(result.stderr.trim(), "", name);
    };
    const answer = (code, status, body, url = "/app-ads.txt") => ({ STUB_BAD_URL: url, STUB_CURL_CODE: code, STUB_CURL_STATUS: status, STUB_CURL_BODY: body });
    for (const [name, env] of Object.entries({
      "a failed request": answer("22", "404", ""), "a broken answer": answer("18", "200", "half"), "an empty answer": answer("0", "200", ""),
      "a redirect": answer("0", "301", "moved"), "an error page": answer("0", "503", "error"), "a failed second file": answer("22", "404", "", "/ads.txt"),
    })) {
      const result = run(env);
      wrong(name, result);
      assert.ok(!existsSync(join(result.out, env.STUB_BAD_URL === "/ads.txt" ? "ads.sha256" : "app-ads.sha256")), `${name}: no hash`);
      assert.doesNotMatch(result.calls, /^aws/m, name);
    }
    for (const [name, env] of Object.entries({
      "a refused configuration": { STUB_CONFIG_CODE: "254" }, "an empty configuration": { STUB_CONFIG: "" }, "no policy": { STUB_CONFIG: config(undefined) },
      "a refused policy": { STUB_POLICY_CODE: "254" }, "an empty policy": { STUB_POLICY: "" }, "an unset variable": { LANDING_DISTRIBUTION: undefined },
    })) wrong(name, run(env));

    const earlier = readFileSync(join(good.out, "ads.sha256"), "utf8");
    rmSync(join(good.backup, "calls"));
    const again = run(answer("0", "200", "other", "/ads.txt"), good.backup);
    wrong("a folder that exists", again);
    assert.equal(again.calls, "");
    assert.equal(readFileSync(join(good.out, "ads.sha256"), "utf8"), earlier);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
