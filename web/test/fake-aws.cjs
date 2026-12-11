#!/usr/bin/env node
/*
 * Stateful stand-in for the AWS CLI, used only by web/test/release-paths.test.ts.
 * It keeps one distribution, its response headers policy and two buckets in
 * the JSON file FAKE_AWS_STATE, appends every call to FAKE_AWS_LOG, and
 * refuses options the real CLI does not have for a command (exit 252 like
 * the CLI). The test replays the logged calls through the real CLI's parser.
 */
const fs = require("node:fs");
const crypto = require("node:crypto");

const COMMANDS = {
  "sts get-caller-identity": {},
  "cloudfront get-distribution-config": { required: ["--id"] },
  "cloudfront get-function": {
    required: ["--name"],
    optional: ["--stage"],
    positional: 1,
  },
  "cloudfront get-response-headers-policy": { required: ["--id"] },
  "cloudfront get-cache-policy": { required: ["--id"] },
  "cloudfront create-invalidation": {
    required: ["--distribution-id", "--paths"],
  },
  "cloudfront wait": {
    subcommand: "invalidation-completed",
    required: ["--distribution-id", "--id"],
  },
  "acm describe-certificate": { required: ["--certificate-arn"] },
  "s3 cp": {
    optional: ["--content-type", "--cache-control"],
    flags: ["--only-show-errors"],
    positional: 2,
  },
  "s3api get-bucket-versioning": { required: ["--bucket"] },
  "s3api get-public-access-block": { required: ["--bucket"] },
  "s3api list-objects-v2": {
    required: ["--bucket"],
    optional: ["--prefix", "--continuation-token"],
  },
  "s3api list-object-versions": {
    required: ["--bucket"],
    optional: ["--key-marker", "--version-id-marker"],
  },
  "s3api head-object": {
    required: ["--bucket", "--key"],
    optional: ["--if-match"],
  },
  "s3api get-object": {
    required: ["--bucket", "--key"],
    optional: ["--if-match"],
    positional: 1,
  },
  "s3api put-object": {
    required: ["--bucket", "--key"],
    optional: ["--body", "--if-none-match", "--checksum-sha256"],
  },
};
const GLOBAL_VALUES = ["--output", "--region"];
const GLOBAL_FLAGS = ["--no-paginate"];

class Exit extends Error {
  constructor(status, stderr) {
    super(stderr);
    this.status = status;
  }
}
const usage = (message) => {
  throw new Exit(
    252,
    `aws: [ERROR]: ${message}\nusage: aws [options] <command> <subcommand>\n`,
  );
};
const fail = (message) => {
  throw new Exit(254, `An error occurred: ${message}\n`);
};

/** One CLI invocation: { status, stdout, stderr }. */
function handle(args, { stateFile, logFile }) {
  let stdout = "";
  try {
    fs.appendFileSync(logFile, JSON.stringify(args) + "\n");
    stdout = execute(args, stateFile);
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    if (error instanceof Exit)
      return { status: error.status, stdout: "", stderr: error.message };
    throw error;
  }
}

function execute(args, STATE) {
  const name = args.slice(0, 2).join(" ");
  const spec = COMMANDS[name];
  if (!spec) usage("unexpected command " + name);
  let rest = args.slice(2);
  if (spec.subcommand) {
    if (rest[0] !== spec.subcommand) usage("unexpected subcommand " + rest[0]);
    rest = rest.slice(1);
  }
  const options = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    if ((spec.flags ?? []).includes(arg) || GLOBAL_FLAGS.includes(arg)) {
      options[arg] = true;
      continue;
    }
    if (
      ![
        ...(spec.required ?? []),
        ...(spec.optional ?? []),
        ...GLOBAL_VALUES,
      ].includes(arg)
    )
      usage("Unknown options: " + arg);
    if (rest[i + 1] === undefined) usage("expected one argument: " + arg);
    options[arg] = rest[++i];
  }
  for (const required of spec.required ?? [])
    if (!(required in options))
      usage("the following arguments are required: " + required);
  if (positional.length !== (spec.positional ?? 0))
    usage(
      `expected ${spec.positional ?? 0} positional arguments, got ${positional.length}`,
    );
  if (options["--output"] !== undefined && options["--output"] !== "json")
    usage("this stand-in only prints JSON");

  const state = JSON.parse(fs.readFileSync(STATE, "utf8"));
  const save = () => fs.writeFileSync(STATE, JSON.stringify(state));
  let printed = "";
  const out = (value) => (printed += JSON.stringify(value));
  const bucket = (n) => state.buckets[n] ?? fail("NoSuchBucket " + n);
  const head = (o) => ({
    ContentLength: Buffer.from(o.body, "base64").length,
    ContentType: o.contentType,
    CacheControl: o.cacheControl,
    ETag: o.etag,
    VersionId: o.versionId,
    Metadata: {},
  });
  const object = (b, key, ifMatch) => {
    const o = bucket(b).objects[key] ?? fail("NoSuchKey " + key);
    if (ifMatch !== undefined && ifMatch !== o.etag) fail("PreconditionFailed");
    return o;
  };
  const store = (b, key, bytes, contentType, cacheControl) => {
    const target = bucket(b);
    target.version = (target.version ?? 0) + 1;
    target.objects[key] = {
      body: bytes.toString("base64"),
      contentType,
      cacheControl,
      etag: `"${crypto.createHash("md5").update(bytes).digest("hex")}"`,
      versionId: "v" + target.version,
    };
  };

  switch (name) {
    case "sts get-caller-identity":
      out({
        Account: state.account,
        Arn: "arn:aws:sts::" + state.account + ":assumed-role/test",
      });
      break;
    case "cloudfront get-distribution-config":
      if (options["--id"] !== state.distribution.id) fail("NoSuchDistribution");
      out({
        ETag: state.distribution.etag,
        DistributionConfig: state.distribution.config,
      });
      break;
    case "cloudfront get-function":
      if (options["--stage"] !== "LIVE") fail("expected the LIVE stage");
      fs.writeFileSync(positional[0], state.functionCode);
      out({ ETag: "F1", ContentType: "application/octet-stream" });
      break;
    case "cloudfront get-response-headers-policy":
      if (options["--id"] !== state.headersPolicy.id)
        fail("NoSuchResponseHeadersPolicy");
      out({
        ETag: state.headersPolicy.etag,
        ResponseHeadersPolicy: {
          Id: state.headersPolicy.id,
          ResponseHeadersPolicyConfig: state.headersPolicy.config,
        },
      });
      break;
    case "cloudfront get-cache-policy":
      out({
        ETag: "C1",
        CachePolicy: {
          Id: options["--id"],
          CachePolicyConfig: state.cachePolicy,
        },
      });
      break;
    case "cloudfront create-invalidation":
      if (options["--distribution-id"] !== state.distribution.id)
        fail("NoSuchDistribution");
      state.invalidations = (state.invalidations ?? 0) + 1;
      save();
      out({
        Location: "x",
        Invalidation: { Id: "INV" + state.invalidations, Status: "InProgress" },
      });
      break;
    case "cloudfront wait":
      if (!/^INV\d+$/.test(options["--id"])) fail("NoSuchInvalidation");
      break;
    case "acm describe-certificate":
      if (options["--region"] !== "us-east-1")
        fail("certificate is in us-east-1");
      out({ Certificate: state.certificate });
      break;
    case "s3 cp": {
      const [source, destination] = positional;
      const match = destination.match(/^s3:\/\/([^/]+)\/(.+)$/);
      if (!match || source.startsWith("s3://"))
        usage("only local-to-S3 copies are used");
      store(
        match[1],
        match[2],
        fs.readFileSync(source),
        options["--content-type"],
        options["--cache-control"],
      );
      save();
      break;
    }
    case "s3api get-bucket-versioning":
      out({ Status: bucket(options["--bucket"]).versioning });
      break;
    case "s3api get-public-access-block":
      out({
        PublicAccessBlockConfiguration: Object.fromEntries(
          [
            "BlockPublicAcls",
            "IgnorePublicAcls",
            "BlockPublicPolicy",
            "RestrictPublicBuckets",
          ].map((k) => [k, bucket(options["--bucket"]).blockPublic === true]),
        ),
      });
      break;
    case "s3api list-objects-v2": {
      const prefix = options["--prefix"] ?? "";
      const contents = Object.entries(bucket(options["--bucket"]).objects)
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([Key, o]) => ({
          Key,
          ETag: o.etag,
          Size: Buffer.from(o.body, "base64").length,
        }));
      out(
        contents.length
          ? { Contents: contents, IsTruncated: false }
          : { IsTruncated: false },
      );
      break;
    }
    case "s3api list-object-versions":
      out({
        IsTruncated: false,
        Versions: Object.entries(bucket(options["--bucket"]).objects).map(
          ([Key, o]) => ({
            Key,
            VersionId: o.versionId,
            IsLatest: true,
            ETag: o.etag,
          }),
        ),
      });
      break;
    case "s3api head-object":
      out(
        head(
          object(options["--bucket"], options["--key"], options["--if-match"]),
        ),
      );
      break;
    case "s3api get-object": {
      const o = object(
        options["--bucket"],
        options["--key"],
        options["--if-match"],
      );
      fs.writeFileSync(positional[0], Buffer.from(o.body, "base64"));
      out(head(o));
      break;
    }
    case "s3api put-object": {
      const target = bucket(options["--bucket"]);
      if (
        options["--if-none-match"] === "*" &&
        target.objects[options["--key"]]
      )
        fail("PreconditionFailed");
      const bytes = fs.readFileSync(options["--body"]);
      const sum = crypto.createHash("sha256").update(bytes).digest("base64");
      if (
        options["--checksum-sha256"] !== undefined &&
        options["--checksum-sha256"] !== sum
      )
        fail("BadDigest");
      store(
        options["--bucket"],
        options["--key"],
        bytes,
        "binary/octet-stream",
        undefined,
      );
      save();
      out({ ETag: target.objects[options["--key"]].etag });
      break;
    }
  }
  return printed;
}

module.exports = { handle };
if (require.main === module) {
  const result = handle(process.argv.slice(2), {
    stateFile: process.env.FAKE_AWS_STATE,
    logFile: process.env.FAKE_AWS_LOG,
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status;
}
