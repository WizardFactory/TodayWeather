/**
 * Loaded by tests with `node --import`: replaces fetch with the synthetic
 * transport of one release. The release tools do not know about it.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { publicApp, transport } from "./web-release.mjs";

/** The public WebApp is what the fake S3 bucket (web/test/fake-aws.cjs) holds now. */
function app(path) {
  if (!process.env.FAKE_AWS_STATE) return publicApp({})(path);
  const { objects } = JSON.parse(readFileSync(process.env.FAKE_AWS_STATE, "utf8")).buckets["live-bucket"];
  return publicApp(Object.fromEntries(Object.entries(objects).map(([key, { body }]) => [key, Buffer.from(body, "base64")])))(path);
}
const { archive, site, ...published } = JSON.parse(readFileSync(process.env.TEST_WEB_RELEASE_TRANSPORT, "utf8"));
globalThis.fetch = transport(
  { ...published, archive: Buffer.from(archive, "base64") },
  {
    // [status, body, more headers]; status 0 is a page that never answers.
    site: () => site[0] === 0 ? new Promise(() => {}) : new Response(site[1], { status: site[0], headers: { "content-type": "text/html; charset=utf-8", ...site[2] } }),
    app,
    log: { push: (line) => appendFileSync(process.env.TEST_WEB_RELEASE_LOG, line + "\n") },
  },
);
