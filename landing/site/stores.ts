import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface ObjectInfo {
  /** The recorded `content-sha256` of the object. Nothing has compared it with the bytes. */
  sha256?: string;
  contentType?: string;
  cacheControl?: string;
}

export interface WriteOptions {
  contentType: string;
  cacheControl?: string;
  /** SHA-256 of the bytes in hexadecimal digits. */
  sha256: string;
}

/**
 * A bucket as the job uses it: it cannot delete. Every method rejects when the
 * store gives no clear answer. Only a listing says that an object is missing.
 */
export interface ObjectStore {
  /** All keys that start with a prefix. */
  list(prefix: string): Promise<string[]>;
  head(key: string): Promise<ObjectInfo>;
  read(key: string): Promise<ObjectInfo & { bytes: Buffer }>;
  write(key: string, bytes: Buffer, options: WriteOptions): Promise<void>;
}

/** Runs one AWS CLI command and gives its standard output. Rejects when the command fails. */
export type Runner = (args: readonly string[]) => Promise<string>;

/** Refuses every key outside the given prefixes, and every write that `writable` does not allow, before the store sees it. */
export function limitStore(store: ObjectStore, prefixes: readonly string[], writable: (key: string) => boolean): ObjectStore {
  const outside = (key: string) => new Error(`The key is outside the job's keys: ${key}`);
  const readable = (key: string) => !key.split("/").includes("..")
    && prefixes.some((prefix) => prefix.endsWith("/") ? key.startsWith(prefix) : key === prefix);
  return {
    async list(prefix) {
      if (!prefixes.includes(prefix)) throw outside(prefix);
      return store.list(prefix);
    },
    async head(key) {
      if (!readable(key)) throw outside(key);
      return store.head(key);
    },
    async read(key) {
      if (!readable(key)) throw outside(key);
      return store.read(key);
    },
    async write(key, bytes, options) {
      if (!writable(key)) throw outside(key);
      return store.write(key, bytes, options);
    },
  };
}

function parseAnswer(output: string, command: string): Record<string, unknown> {
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    answer = undefined;
  }
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) throw new Error(`AWS ${command} gave no readable answer`);
  return answer as Record<string, unknown>;
}

function infoOf({ ContentType, CacheControl, Metadata }: Record<string, unknown>): ObjectInfo {
  const text = (name: string, value: unknown) => typeof value === "string" ? { [name]: value } : {};
  const sha256 = (Metadata as Record<string, unknown> | undefined)?.["content-sha256"];
  return { ...text("sha256", sha256), ...text("contentType", ContentType), ...text("cacheControl", CacheControl) };
}

/** Gives a path in a new private folder and removes the folder afterwards. Keys never become local paths. */
async function withFile<T>(use: (file: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "site-publish-"));
  try {
    return await use(join(folder, "object"));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** A bucket through `aws s3api`. */
export function s3Store(bucket: string | undefined, run: Runner): ObjectStore {
  const call = async (command: string, args: readonly string[]) => {
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket ?? "")) throw new Error("A valid bucket name is missing");
    return parseAnswer(await run(["s3api", command, "--bucket", bucket!, ...args, "--output", "json"]), command);
  };
  return {
    async list(prefix) {
      const keys: string[] = [];
      const seen = new Set<string>();
      let next: string[] = [];
      for (;;) {
        // One page at a time: the CLI's own paging would hide the fields that prove a complete listing.
        const page = await call("list-objects-v2", ["--prefix", prefix, "--no-paginate", ...next]);
        const { IsTruncated: more, KeyCount: count, Contents: contents = [], NextContinuationToken: token } = page;
        if (typeof more !== "boolean" || !Array.isArray(contents) || count !== contents.length) throw new Error(`Incomplete listing of ${prefix}`);
        for (const entry of contents) {
          const key: unknown = entry?.Key;
          if (typeof key !== "string" || !key.startsWith(prefix)) throw new Error(`Unexpected key in the listing of ${prefix}`);
          keys.push(key);
        }
        if (!more) return keys;
        if (typeof token !== "string" || !token || seen.has(token)) throw new Error(`Incomplete listing of ${prefix}`);
        seen.add(token);
        next = ["--continuation-token", token];
      }
    },
    head: async (key) => infoOf(await call("head-object", ["--key", key])),
    read: (key) => withFile(async (file) => {
      const answer = await call("get-object", ["--key", key, file]);
      const bytes = await readFile(file);
      if (answer.ContentLength !== bytes.length) throw new Error(`The object is incomplete: ${key}`);
      return { ...infoOf(answer), bytes };
    }),
    write: (key, bytes, { contentType, cacheControl, sha256 }) => withFile(async (file) => {
      await writeFile(file, bytes, { mode: 0o600 });
      await call("put-object", ["--key", key, "--body", file, "--content-type", contentType,
        ...(cacheControl === undefined ? [] : ["--cache-control", cacheControl]),
        "--metadata", `content-sha256=${sha256}`, "--checksum-sha256", Buffer.from(sha256, "hex").toString("base64")]);
    }),
  };
}

/**
 * Runs the AWS CLI v2 with the role of the environment. What the CLI writes about
 * a failure can name the bucket or the role, so only its error code is passed on.
 * Only tests name another program.
 */
export function awsRunner(program = "aws", first: readonly string[] = []): Runner {
  const env = { ...process.env, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "true", AWS_PAGER: "" };
  return (args) => new Promise((resolve, reject) => {
    execFile(program, [...first, ...args], { env, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if (error.code === "ENOENT") return reject(new Error("AWS CLI is not available"));
      const code = /\((\w+)\)/.exec(stderr)?.[1];
      reject(new Error(`AWS ${args[1]} failed${code ? ` (${code})` : ""}`));
    });
  });
}
