import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { languages } from "./manifest.ts";
import { isPublicKey, isStateKey, publicHeaders, publicPrefixes, statePrefixes } from "./publish-keys.ts";
import { awsRunner, limitStore, s3Store, type ObjectStore, type Runner } from "./stores.ts";

const protectedKeys = [
  "index.html", "ko/index.html", "en/index.html", "ko/compare/index.html", "ko/widget/index.html", "landing-assets/0123456789ab/landing.css",
  "robots.txt", "app-ads.txt", "ads.txt", "mobile/privacy.html", "og/share.png", "favicon.ico", "apple-touch-icon.png", "naver0.html", "landing-release.json",
];

describe("the keys of the job", () => {
  it("are the pages of the seven languages, the stylesheet, the not-found page and the sitemap", () => {
    const pages = languages.flatMap((language) => ["weather", "guide", "help", "about", "updates"].map((section) => `${language}/${section}/index.html`));
    for (const key of [...pages, "ko/weather/seoul/index.html", "en/guide/uv-index/index.html", "site-assets/0123456789ab/site.css", "404.html", "sitemap.xml"])
      expect(isPublicKey(key), key).toBe(true);
    expect(publicPrefixes).toEqual([...pages.map((key) => key.replace("index.html", "")), "site-assets/", "404.html", "sitemap.xml"]);
  });

  it.each([
    ...protectedKeys, "", "/ko/weather/index.html", "ko/weather", "ko/weather/seoul", "ko/weather/../index.html", "ko/weather/../../ads.txt", "ko/weather/./index.html",
    "ko/weather/a/b/index.html", "ko/weather/Seoul/index.html", "ko/weather/seoul/index.htm", "ko/weather/seoul/index.html\n", "zh/weather/index.html", "KO/weather/index.html",
    `ko/weather/${"a".repeat(65)}/index.html`, "ko/news/index.html", "site-assets/site.css", "site-assets/0123456789ab/other.css", "site-assets/0123456789AB/site.css",
    "xsitemap.xml", "sitemap.xml.bak", "404.html/", "manifest.json", "answers/seoul.json",
  ])("do not include %j", (key) => {
    expect(isPublicKey(key)).toBe(false);
  });

  it("are apart from the private ones", () => {
    for (const key of ["answers/seoul.json", "runs/2026-09-24T00-05-00.000Z-0123456789ab.json"]) {
      expect(isStateKey(key), key).toBe(true);
      expect(isPublicKey(key), key).toBe(false);
    }
    for (const key of ["answers/", "answers/../x.json", "answers/Seoul.json", "answers/seoul.json.bak", "runs/a/b.json", "runs/.json", "other/seoul.json", "sitemap.xml"])
      expect(isStateKey(key), key).toBe(false);
    expect(statePrefixes).toEqual(["answers/", "runs/"]);
  });

  it("have the type and cache time of their kind", () => {
    const page = { contentType: "text/html; charset=utf-8", cacheControl: "public, max-age=0, must-revalidate" };
    for (const key of ["ko/weather/seoul/index.html", "ko/weather/index.html", "en/help/index.html", "404.html"]) expect(publicHeaders(key), key).toEqual(page);
    expect(publicHeaders("sitemap.xml")).toEqual({ ...page, contentType: "application/xml; charset=utf-8" });
    expect(publicHeaders("site-assets/0123456789ab/site.css")).toEqual({ contentType: "text/css; charset=utf-8", cacheControl: "public, max-age=31536000, immutable" });
    expect(() => publicHeaders("index.html")).toThrow();
  });
});

describe("a limited store", () => {
  const calls: string[] = [];
  const open: ObjectStore = {
    list: async (prefix) => { calls.push(`list ${prefix}`); return [`${prefix}x`]; },
    head: async (key) => { calls.push(`head ${key}`); return {}; },
    read: async (key) => { calls.push(`read ${key}`); return { bytes: Buffer.from("") }; },
    write: async (key) => { calls.push(`write ${key}`); },
  };
  const store = limitStore(open, publicPrefixes, isPublicKey);
  const headers = { contentType: "text/html", sha256: "" };

  it("passes the keys of the job on", async () => {
    calls.length = 0;
    await store.list("ko/weather/");
    await store.head("sitemap.xml");
    // A leftover object of any form has to be readable, for the check of its air.
    await store.read("ko/weather/old/page.htm");
    await store.write("404.html", Buffer.from(""), headers);
    expect(calls).toEqual(["list ko/weather/", "head sitemap.xml", "read ko/weather/old/page.htm", "write 404.html"]);
  });

  it.each([...protectedKeys, "ko/weather/../../ads.txt", "sitemap.xml2", "answers/seoul.json"])("refuses %s before the store sees it", async (key) => {
    calls.length = 0;
    await expect(store.write(key, Buffer.from(""), headers)).rejects.toThrow("outside");
    await expect(store.read(key)).rejects.toThrow("outside");
    await expect(store.head(key)).rejects.toThrow("outside");
    await expect(store.list(key)).rejects.toThrow("outside");
    expect(calls).toEqual([]);
  });

  it("refuses a wider listing and a write of an unknown form", async () => {
    calls.length = 0;
    for (const prefix of ["", "ko/", "ko/weather", "ko/weather/seoul"]) await expect(store.list(prefix), prefix).rejects.toThrow("outside");
    await expect(store.write("ko/weather/old/page.htm", Buffer.from(""), headers)).rejects.toThrow("outside");
    expect(calls).toEqual([]);
  });
});

/** Answers the commands in their order and keeps their arguments. No AWS CLI runs. */
function scripted(...answers: (string | Error | ((args: readonly string[]) => string))[]) {
  const commands: string[][] = [];
  const run: Runner = async (args) => {
    commands.push([...args]);
    const answer = answers.shift();
    if (answer === undefined) throw new Error("Unexpected command");
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? answer : answer(args);
  };
  return { commands, run, left: () => answers.length };
}
const page = (keys: string[], more: object = {}) => JSON.stringify({ IsTruncated: false, KeyCount: keys.length, Contents: keys.map((Key) => ({ Key })), ...more });

describe("the S3 store", () => {
  it("lists every page of a prefix", async () => {
    const { commands, run } = scripted(page(["runs/a", "runs/b"], { IsTruncated: true, NextContinuationToken: "t1" }), page(["runs/c"]));
    expect(await s3Store("state-bucket", run).list("runs/")).toEqual(["runs/a", "runs/b", "runs/c"]);
    const first = ["s3api", "list-objects-v2", "--bucket", "state-bucket", "--prefix", "runs/", "--no-paginate"];
    expect(commands).toEqual([[...first, "--output", "json"], [...first, "--continuation-token", "t1", "--output", "json"]]);
  });

  it("gives an empty listing only when S3 says so", async () => {
    expect(await s3Store("b-1", scripted(JSON.stringify({ IsTruncated: false, KeyCount: 0 })).run).list("runs/")).toEqual([]);
  });

  it.each([
    ["no output", [""]],
    ["damaged output", ["{"]],
    ["another shape", ["[]"]],
    ["no count", [JSON.stringify({ IsTruncated: false })]],
    ["a count that differs", [page(["runs/a"], { KeyCount: 2 })]],
    ["no word on further pages", [JSON.stringify({ KeyCount: 0 })]],
    ["a missing token", [page(["runs/a"], { IsTruncated: true })]],
    ["a repeated token", [page(["runs/a"], { IsTruncated: true, NextContinuationToken: "t" }), page(["runs/b"], { IsTruncated: true, NextContinuationToken: "t" })]],
    ["a key of another prefix", [page(["ads.txt"])]],
    ["a key that is no text", [JSON.stringify({ IsTruncated: false, KeyCount: 1, Contents: [{}] })]],
    ["a second page that fails", [page(["runs/a"], { IsTruncated: true, NextContinuationToken: "t" }), new Error("AccessDenied")]],
    ["a failed command", [new Error("aws not found")]],
  ])("never takes a listing with %s as complete", async (_name, answers) => {
    const { run, left } = scripted(...answers);
    await expect(s3Store("b-1", run).list("runs/")).rejects.toThrow();
    expect(left()).toBe(0);
  });

  it("reads the digest and headers of an object", async () => {
    const { commands, run } = scripted(JSON.stringify({ ContentType: "text/html; charset=utf-8", CacheControl: "no-cache", Metadata: { "content-sha256": "ab" } }), JSON.stringify({ ContentType: "text/html" }));
    const store = s3Store("b-1", run);
    expect(await store.head("404.html")).toEqual({ sha256: "ab", contentType: "text/html; charset=utf-8", cacheControl: "no-cache" });
    expect(await store.head("404.html")).toEqual({ contentType: "text/html" });
    expect(commands[0]).toEqual(["s3api", "head-object", "--bucket", "b-1", "--key", "404.html", "--output", "json"]);
  });

  it.each([["head", "head-object"], ["read", "get-object"]] as const)("reports every failed %s, also of a missing object", async (method, command) => {
    for (const code of ["404", "NoSuchKey", "AccessDenied", "403"]) {
      const { commands, run } = scripted(new Error(`failed (${code})`));
      await expect(s3Store("b-1", run)[method]("404.html")).rejects.toThrow(code);
      expect(commands[0][1]).toBe(command);
    }
    await expect(s3Store("b-1", scripted("").run)[method]("404.html")).rejects.toThrow();
  });

  it("keeps every byte of an object it reads and writes, and removes its files", async () => {
    const bytes = Buffer.from([0, 255, 10, 13, 0xed, 0xa0, 0x80, 0xc3]);
    const files: string[] = [];
    const reader = scripted((args) => {
      files.push(args[6]);
      writeFileSync(args[6], bytes);
      return JSON.stringify({ ContentLength: bytes.length, Metadata: { "content-sha256": "ab" } });
    });
    expect(await s3Store("b-1", reader.run).read("404.html")).toEqual({ bytes, sha256: "ab" });
    expect(reader.commands[0]).toEqual(["s3api", "get-object", "--bucket", "b-1", "--key", "404.html", files[0], "--output", "json"]);

    const writer = scripted((args) => {
      files.push(args[args.indexOf("--body") + 1]);
      expect(readFileSync(files[1])).toEqual(bytes);
      return JSON.stringify({ ETag: '"x"' });
    });
    const sha256 = "7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069";
    await s3Store("b-1", writer.run).write("404.html", bytes, { contentType: "text/html; charset=utf-8", cacheControl: "public, max-age=0, must-revalidate", sha256 });
    expect(writer.commands[0]).toEqual(["s3api", "put-object", "--bucket", "b-1", "--key", "404.html", "--body", files[1],
      "--content-type", "text/html; charset=utf-8", "--cache-control", "public, max-age=0, must-revalidate",
      "--metadata", `content-sha256=${sha256}`, "--checksum-sha256", "f4OxZX/x/FO5LcGBSKHWXfwtSx+j1ncoSt3SABJtkGk=", "--output", "json"]);
    for (const file of files) expect(existsSync(dirname(file)), file).toBe(false);
  });

  it("notices an object that was cut short, and removes its file after a failure", async () => {
    let file = "";
    const cut = scripted((args) => { file = args[6]; writeFileSync(file, "ab"); return JSON.stringify({ ContentLength: 3 }); });
    await expect(s3Store("b-1", cut.run).read("404.html")).rejects.toThrow("incomplete");
    expect(existsSync(dirname(file))).toBe(false);
    const failed = scripted((args) => { file = args[args.indexOf("--body") + 1]; throw new Error("AccessDenied"); });
    await expect(s3Store("b-1", failed.run).write("404.html", Buffer.from("x"), { contentType: "text/html", sha256: "00" })).rejects.toThrow("AccessDenied");
    expect(existsSync(dirname(file))).toBe(false);
  });

  it.each([undefined, "", "Bucket", "a", "bucket/x", "--endpoint-url=http://x"])("runs nothing for the bucket name %j", async (name) => {
    const { commands, run } = scripted();
    await expect(s3Store(name, run).list("runs/")).rejects.toThrow("bucket name");
    expect(commands).toEqual([]);
  });

  it("has no way to delete, copy, invalidate or address another endpoint", () => {
    const source = readFileSync(new URL("./stores.ts", import.meta.url), "utf8");
    expect([...source.matchAll(/"([a-z]+(?:-[a-z]+)*-objects?(?:-v2)?)"/g)].map(([, command]) => command).sort())
      .toEqual(["get-object", "head-object", "list-objects-v2", "put-object"]);
    expect(source).not.toMatch(/delete-|copy-object|cloudfront|--endpoint-url|--profile|--no-sign-request/i);
  });
});

describe("the command of the S3 store", () => {
  // A local program stands in for the CLI: the runner takes its name from its first argument only.
  const node = (script: string) => awsRunner(process.execPath, ["-e", script]);

  it("gives the output and hides what the CLI writes about a failure", async () => {
    expect(await node("process.stdout.write('{\"a\":1}')")([])).toBe('{"a":1}');
    const failed = node("console.error('An error occurred (AccessDenied) when calling HeadObject: arn:aws:s3:::secret-bucket');process.exit(254)");
    await expect(failed(["s3api", "head-object"])).rejects.toThrow(/^AWS head-object failed \(AccessDenied\)$/);
    await expect(node("console.error('secret-bucket');process.exit(1)")(["s3api", "put-object"])).rejects.toThrow(/^AWS put-object failed$/);
  });

  it("fails when the program is missing", async () => {
    await expect(awsRunner("/does-not-exist/aws")(["s3api", "list-objects-v2"])).rejects.toThrow("AWS CLI is not available");
  });

  it("ignores an endpoint and a pager of the environment", async () => {
    const seen = JSON.parse(await node("process.stdout.write(JSON.stringify([process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS,process.env.AWS_PAGER]))")([]));
    expect(seen).toEqual(["true", ""]);
  });
});
