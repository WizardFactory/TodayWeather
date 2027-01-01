# Static deployment at app.todayweather.ai

The default web build calls the existing public TodayWeather API directly. Production needs **private S3 + CloudFront**, with no additional Node process, Lambda, database or API proxy. Node is used only for building and local verification. The CloudFront viewer-request function rewrites known SPA links; it does not execute weather requests. Existing mobile API resources remain unchanged.

This runbook and template are prepared deployment inputs, not evidence of an AWS deployment. Web Push is unavailable in this static mode. See [implementation and data limitations](../../../docs/webapp/implementation.md).

## Build and verify

From the repository root with Node >=22.12:

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm start
```

Open http://127.0.0.1:4174. The preview serves only `web/dist` with the same navigation function and response headers as the template, in the Bridge [header state](#header-states-and-the-document-policy) with the bootstrap hash of the served `index.html`; it has no API routes. `--header original|bridge|reduced`, `--bootstrap-hash sha256-…[,sha256-…]` and `--root <dir>` choose another state, hash or artifact. Weather, geocode, nationwide data and warnings go directly to `https://todayweather.wizardfactory.net`. The browser's Network panel should show no `/api/web/v1` requests. Build output has hashed/compressed-on-delivery assets, an installable service worker and a `release.json` deployment descriptor. Never upload repository files, `.env` files or `node_modules`.

| Build variable            | Default and purpose                                               |
| ------------------------- | ----------------------------------------------------------------- |
| `VITE_WEB_TRANSPORT`      | `direct` only; omit or set to `direct`, other values are rejected |
| `VITE_WEB_MODE`           | `live`; `demo` explicitly enables labelled synthetic fixtures     |
| `VITE_WEATHER_API_ORIGIN` | `https://todayweather.wizardfactory.net`; HTTPS origin only       |
| `VITE_ADSENSE_CLIENT`     | Unset: an ad-free build. The AdSense publisher ID (`ca-pub-` and 16 digits) |
| `VITE_ADSENSE_UNITS`      | Unset: an ad-free build. The ad units as JSON (#3277 spec BC-1 to BC-4)     |

Vite reads these at **build time**. The two ad values are set together or not at all; one alone, a malformed value or ad values in a demo build fail the build. The Web app workflow passes them, from the repository variables of the same names, only to a `master` push build while `web/ads-release.json` is `{"ads": true}`; it is `{"ads": false}` today, so every candidate is ad-free ([advertising](../../../docs/architecture/web-client.md#advertising)). The uploader accepts only live/direct artifacts for the existing API and `app.todayweather.ai`. Custom API origins require corresponding CORS/CSP and deployment-policy changes. No secret belongs in a `VITE_*` variable. Demo example: `VITE_WEB_MODE=demo npm run dev`. A live failure shows an error or an explicitly labelled previous snapshot; it never selects demo data automatically.

## Deployment decision

For [#2646](https://github.com/WizardFactory/TodayWeather/issues/2646), prepare **Option A: reuse existing hosting** for `app.todayweather.ai`. This is a local preparation decision, not production execution authorization. There is no automatic production deployment. The opt-in [guarded manual release workflow](../../../docs/operations/github-releases.md) requires separately approved environment/IAM activation and production approval. Recheck the destination read-only before executing; preserve the existing public API and native routes. Option B is reference-only and requires a separately approved migration.

Set `AWS_PROFILE`, `WEB_BUCKET` and `WEB_DISTRIBUTION` from the operator's verified environment inventory. Do not publish credentials or environment-specific resource identifiers in the repository. Confirm the selected account with `aws sts get-caller-identity`, and verify the distribution alias and default S3 origin against these inputs. Use an operator-controlled backup directory outside Git (`WEB_BACKUP_DIR`) for the following configuration and content backups. All create/update/publish/upload/invalidation commands below require explicit production deployment authorization.

## Option A: reuse the existing distribution and bucket

Use the existing distribution whose alias is `app.todayweather.ai` and its default S3 origin. Do not run the template expecting adoption: it always creates new resources. Inventory policy associations before changes; **create app-specific policies rather than modifying policies shared with a landing page or another distribution**.

Before changing anything, preserve the current site, including a first-release coming-soon page that may have no `release.json`:

```sh
: "${WEB_BUCKET:?Set the verified app bucket}"
: "${WEB_DISTRIBUTION:?Set the verified app distribution}"
: "${WEB_BACKUP_DIR:?Set a new private backup directory outside Git}"
mkdir -p "$WEB_BACKUP_DIR/objects"
aws s3api get-bucket-versioning --bucket "$WEB_BUCKET" > "$WEB_BACKUP_DIR/versioning.json"
aws s3api list-object-versions --bucket "$WEB_BUCKET" > "$WEB_BACKUP_DIR/object-versions.json"
aws s3api list-objects-v2 --bucket "$WEB_BUCKET" > "$WEB_BACKUP_DIR/live-objects.json"
aws s3 cp "s3://$WEB_BUCKET/" "$WEB_BACKUP_DIR/objects/" --recursive
WEB_BUCKET="$WEB_BUCKET" WEB_BACKUP_DIR="$WEB_BACKUP_DIR" python3 - <<'PYBACKUP'
import json, os, pathlib, subprocess
backup = pathlib.Path(os.environ["WEB_BACKUP_DIR"])
objects = json.loads((backup / "live-objects.json").read_text()).get("Contents", [])
metadata = {}
for obj in objects:
    metadata[obj["Key"]] = json.loads(subprocess.check_output([
        "aws", "s3api", "head-object", "--bucket", os.environ["WEB_BUCKET"],
        "--key", obj["Key"], "--output", "json",
    ], text=True))
(backup / "object-metadata.json").write_text(json.dumps(metadata, indent=2))
PYBACKUP
```

Keep the complete previous release artifact if the site already hosts the app. The raw object copy is a content backup; `object-metadata.json` preserves the original headers, user metadata and available version ID for every live key. Require its keys to match `live-objects.json` and verify every listed object has a byte backup before proceeding. Stop if any backup command fails. Coordinate a write-free backup window or compare inventories/versions again to detect concurrent changes. Do not use an existing backup directory or overwrite the rollback artifact.

1. Read the current configuration and keep its `ETag` and a saved copy for rollback. The CLI output wraps the configuration as `{"ETag": ..., "DistributionConfig": {...}}`, but `update-distribution --distribution-config` accepts only the inner object, so extract it into a separate file:

   ```sh
   aws cloudfront get-distribution-config --id "$WEB_DISTRIBUTION" --output json > "$WEB_BACKUP_DIR/app-distribution-before.json"
   jq '.DistributionConfig' "$WEB_BACKUP_DIR/app-distribution-before.json" > "$WEB_BACKUP_DIR/app-distribution-before-config.json"
   jq -r '.ETag' "$WEB_BACKUP_DIR/app-distribution-before.json"   # the ETag for step 4
   ```

   Keep both files unchanged; `app-distribution-before-config.json` is the rollback input.

   Confirm the alias, the S3 origin for the bucket with OAC, `redirect-to-https` and an **empty `OriginPath`** on the default behavior's target origin. The uploader writes to the bucket root, so a non-empty `OriginPath` must be resolved before deployment. Also run these read-only checks, which the technical design requires before reuse:
   - **Cache policy.** Read the default behavior's `CachePolicyId` with `aws cloudfront get-cache-policy --id <CachePolicyId>`. It must honor the object `Cache-Control` headers the uploader sets: `MinTTL` 0, `DefaultTTL` 0, `MaxTTL` at least 31536000, and no cookies, headers or query strings in the cache key (the template's `Cache` resource). A behavior that uses legacy `ForwardedValues` instead of a cache policy needs the same TTLs. If it differs, create a template-equivalent cache policy and set it in step 4.
   - **Viewer certificate.** Read `ViewerCertificate.ACMCertificateArn`, then `aws acm describe-certificate --region us-east-1 --certificate-arn <arn>`. The certificate must be `ISSUED`, unexpired, and its domain name or subject alternative names must cover `app.todayweather.ai`. Expect `SslSupportMethod` `sni-only` and `MinimumProtocolVersion` `TLSv1.2_2021` or newer.
   - **DNS.** `dig +short CNAME app.todayweather.ai` (or the Route 53 alias record) must point to this distribution's domain from `aws cloudfront get-distribution --id "$WEB_DISTRIBUTION" --query Distribution.DomainName`. It must not point to an S3 website endpoint or another distribution.
   - **Custom error responses.** `CustomErrorResponses.Items` must not set a `ResponsePagePath` (or a 200 `ResponseCode`). A common SPA mapping of 403/404 to `/index.html` would serve HTML for missing assets and API paths, contradicting the "no distribution-wide error-to-200 fallback" rule. Remove such mappings in step 4; the known-route function replaces them. The uploader preflight rejects them.

2. Create and publish the viewer-request function from `infra/web/static/route-request.js` (runtime `cloudfront-js-2.0`), for example with `aws cloudfront create-function --name <name> --function-config Comment=...,Runtime=cloudfront-js-2.0 --function-code fileb://infra/web/static/route-request.js`, `aws cloudfront test-function`, then `aws cloudfront publish-function`. Later route changes use `update-function` followed by `publish-function`.
3. Create a new **app-specific** response headers policy equivalent to the template's `Headers` resource (security headers and its CSP, whose `connect-src` includes `https://todayweather.wizardfactory.net`) in the header state the artifact needs ([header states](#header-states-and-the-document-policy)).
4. Copy `$WEB_BACKUP_DIR/app-distribution-before-config.json` to a separate `app-distribution-new-config.json` and edit the copy:
   - `DefaultCacheBehavior.FunctionAssociations`: `Quantity` 1 with one item whose `EventType` is `viewer-request` and whose `FunctionARN` is the published function from step 2;
   - `DefaultCacheBehavior.ResponseHeadersPolicyId`: the policy from step 3;
   - when step 1 found a cache policy that does not honor object headers, `DefaultCacheBehavior.CachePolicyId`: the template-equivalent cache policy (create it first with `aws cloudfront create-cache-policy`, matching the template's `Cache` resource);
   - when step 1 found error-to-page mappings, `CustomErrorResponses`: remove every item that sets a `ResponsePagePath` (or a 200 `ResponseCode`) and set `Quantity` to the remaining item count.

   Apply it in the approved release window and wait until the distribution is deployed. A placeholder using inline styles can temporarily lose styling under the stricter app CSP; publish the app immediately afterwards or first prepare a placeholder with external CSS. Do not announce release until upload and smoke complete:

   ```sh
   aws cloudfront update-distribution --id "$WEB_DISTRIBUTION" --if-match <ETag from step 1> \
     --distribution-config file://app-distribution-new-config.json
   aws cloudfront wait distribution-deployed --id "$WEB_DISTRIBUTION"
   ```

   Rollback restores the saved inner configuration. The `ETag` changes with every update, so read the current one first:

   ```sh
   aws cloudfront get-distribution-config --id "$WEB_DISTRIBUTION" --query ETag --output text
   aws cloudfront update-distribution --id "$WEB_DISTRIBUTION" --if-match <current ETag> \
     --distribution-config "file://$WEB_BACKUP_DIR/app-distribution-before-config.json"
   aws cloudfront wait distribution-deployed --id "$WEB_DISTRIBUTION"
   ```

   Rollback detaches the function, headers policy and any new cache policy but does not delete them; delete them separately once they are no longer needed.

5. Upload with the dry-run and then `--execute` commands below using the verified `WEB_BUCKET` and `WEB_DISTRIBUTION`. Do not change the existing certificate, alias or DNS as part of reuse.

## Option B: new stack with planned cutover

These are operator-executed AWS changes; review the CloudFormation change set and cost before executing them. Use an appropriate named AWS profile. The template creates a new bucket, OAC, function, cache/headers policies and distribution; it does not modify the existing API distribution.

The `AppDomainName` parameter defaults to `app.todayweather.ai`, which is **already an alias of the existing distribution**. CloudFront rejects the same alias on a second distribution (`CNAMEAlreadyExists`), so the stack cannot simply be created with the default while the existing distribution is live. Treat Option B as a **planned cutover**:

1. Request a public ACM certificate **in us-east-1** covering the production hostname (and any staging hostname). Add ACM's DNS validation CNAME at the authoritative DNS provider for `todayweather.ai` and wait for `ISSUED`. Keep that CNAME for renewal. If using Route 53, ensure the registrar delegates to the actual hosted zone nameservers.
2. Create the stack with a non-conflicting staging hostname (for example `AppDomainName=app-next.todayweather.ai`) and leave `HostedZoneId` empty unless that staging record should be managed by the stack. Review/create it in the desired bucket region (example ap-northeast-2):

```sh
aws cloudformation deploy \
  --region ap-northeast-2 \
  --stack-name todayweather-web \
  --template-file infra/web/static/stack.json \
  --parameter-overrides AppDomainName="$WEB_STAGING_DOMAIN" CertificateArn="$WEB_CERTIFICATE_ARN" HostedZoneId="${WEB_HOSTED_ZONE_ID:-}" \
  --no-execute-changeset
```

Inspect the returned change set and execute it when approved. Wait for stack completion. Retrieve outputs:

```sh
aws cloudformation describe-stacks --region ap-northeast-2 \
  --stack-name todayweather-web --query 'Stacks[0].Outputs' --output table
```

3. Validate the new distribution on its staging hostname or `DistributionDomain`. The uploader only accepts builds for `app.todayweather.ai` and checks that alias, so a full uploader run against the new distribution happens during the cutover window; before it, verify the configuration read-only and stage the artifact.
4. Schedule a cutover window with an owner and a rollback plan. Record the current `app` DNS record and the existing distribution configuration first. In the window, move the `app.todayweather.ai` alias from the existing distribution to the new one: either CloudFront's alias move (`aws cloudfront associate-alias`, which requires a DNS TXT verification record) or removing the alias from `"$WEB_DISTRIBUTION"` and then updating the stack with `AppDomainName=app.todayweather.ai` (expect a short interruption between those steps). Keep `HostedZoneId` empty for this update so the stack does not try to create records that already exist. Upload the release with the uploader, then **update** the existing `app` record in place to the new `DistributionDomain` (CNAME at external DNS, or the Route 53 alias target). Never delete the production `app` record, and do not point DNS to the S3 website endpoint. The root `todayweather.ai` and any root-to-app redirect are separate choices and are not changed here.
5. Rollback: restore the alias on the existing distribution from the saved configuration and point the `app` record back to it. The existing bucket and distribution stay untouched until the new stack is accepted.

The template's private S3 bucket blocks public access. CloudFront OAC and the bucket policy allow reads only from its distribution. Leave bucket website hosting disabled. The template enables HTTPS redirects, modern TLS, compression, security headers and a cache policy that honors object cache headers.

## Header states and the document policy

Since #3277 (WA-2) the build writes the document's Content-Security-Policy into `index.html`: a `<meta http-equiv="Content-Security-Policy">` as the first element after the character set, and one inline bootstrap script allowed by its SHA-256 with `'strict-dynamic'` for the modules it loads ([spec](../../../specs/issue-3277.md#content-security-policy)). The bootstrap is `web/public/theme.js` (the saved appearance, applied before first paint) followed by a loader for the entry module named in its `data-entry` attribute; it names no file, so its hash changes only when the theme script or the loader changes. `/theme.js` stays a served and precached file, because an artifact from before this change loads it and remains a rollback target. Artifacts from before this change have no document policy and rely on the response header.

The template's `Headers` resource holds the response header in three states. `HeaderState` selects one; `BootstrapHashes` carries the bootstrap hash into the Bridge state:

| `HeaderState` | `Content-Security-Policy` response header | Serves |
| --- | --- | --- |
| `original` (default) | Today's policy, `script-src 'self'` | Artifacts without a document policy |
| `bridge` | Today's policy with `script-src 'self' 'sha256-<bootstrap>'`. `BootstrapHashes` is one hash, or two comma-separated hashes while a release changes the bootstrap | Artifacts without a document policy, and ad-free artifacts whose hash it lists. An ads artifact is refused. |
| `reduced` | `worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` | Artifacts with a document policy, ad-free or ads. An artifact without one is refused: it would run without a script policy. |

The template's rules reject `bridge` without `BootstrapHashes` and a hash with another state. The other response headers do not change between states. For Option B, pass the state as stack parameters, for example `--parameter-overrides … HeaderState=bridge BootstrapHashes=sha256-…`. For Option A (the existing distribution), the operator replaces only the policy text of the app's response headers policy, with the tool below.

`scripts/web-header-state.mjs` is read-only. `hash <dir>` prints an artifact's bootstrap hash. `plan` reads the live response of `https://app.todayweather.ai/`, checks that it carries the configured policy (the previous change is deployed) and that the change is allowed for the live `index.html` (spec CS-8), and prints the configuration with the new policy text:

| Change | Checked before the change |
| --- | --- |
| Original to Bridge | Nothing beyond the hash format |
| Bridge to Reduced | The live `index.html` carries a document policy |
| Reduced to Bridge | The live `index.html` is ad-free with a document policy, and its bootstrap hash is in the new header |
| Bridge to Original | The live `index.html` has no document policy |
| Bridge to Bridge (other hashes) | The live `index.html` can be served under the new hashes |

Original and Reduced never change into each other directly. Each header change is separately authorized; with that authorization:

```sh
POLICY_ID=$(aws cloudfront get-distribution-config --id "$WEB_DISTRIBUTION" --query DistributionConfig.DefaultCacheBehavior.ResponseHeadersPolicyId --output text)
aws cloudfront get-response-headers-policy-config --id "$POLICY_ID" --output json > "$WEB_BACKUP_DIR/headers-before.json"
node scripts/web-header-state.mjs hash candidate-dist        # the candidate's sha256-…
node scripts/web-header-state.mjs plan --to bridge --hashes sha256-… \
  --policy-config "$WEB_BACKUP_DIR/headers-before.json" > "$WEB_BACKUP_DIR/headers-new.json"
aws cloudfront update-response-headers-policy --id "$POLICY_ID" \
  --if-match "$(jq -r .ETag "$WEB_BACKUP_DIR/headers-before.json")" \
  --response-headers-policy-config "file://$WEB_BACKUP_DIR/headers-new.json"
aws cloudfront wait distribution-deployed --id "$WEB_DISTRIBUTION"
node scripts/web-header-state.mjs verify --policy-config "$WEB_BACKUP_DIR/headers-new.json"
node scripts/web-live-smoke.mjs --base https://app.todayweather.ai --json test-results/web-live-smoke.json
```

`--to reduced` and `--to original` take no `--hashes`. After every header change, `verify` must confirm that the live response header is byte-equal to the planned policy before the smoke and the next step; it fails while the change is still propagating or when another policy is attached. Wait for the distribution to report deployed and run the live smoke after every header change and every upload; each step below leaves an allowed pair, so the smoke passes after each.

Every check is an exact byte comparison, not a parse. A live header counts as a state only when it is byte-equal to the template's text for that state; any other header (another order or spacing, an extra `script-src-elem`, a `frame-ancestors` that admits an origin, a non-ASCII space) is refused by the uploader, `plan`, `verify` and the smoke, with the expected and actual texts. The live Original header was checked equal to the template's text before this change; print the expected text with `node -e 'import("./scripts/web-csp.mjs").then(m => console.log(m.templateCsp("original")))'`. A document has a policy only when it starts with the head `scripts/web-csp.mjs` `documentHead()` builds (the build uses the same function) and its policy is byte-equal to the ad-free or ads text for its bootstrap's hash; a document that mentions a Content-Security-Policy in any other form is refused under every header. The bootstrap loads only a same-origin entry directly under `/assets/`. Keep `headers-before.json` (with its `ContentSecurityPolicy`) as the restore input of that step.

**Rollout.**

1. Original to Bridge, with the bootstrap hash of the candidate. Today's artifact keeps working with its script restriction.
2. Upload the first artifact with a document policy (ad-free), with `--expect-commit` in the live smoke. A later release whose bootstrap hash differs first changes the header to Bridge with both hashes, then uploads, then may drop the old hash.
3. Bridge to Reduced, only when the first ads release is prepared. From then on a rollback target must carry a document policy.

**Rollback to an artifact from before this change**, from wherever the rollout stands:

1. If the live artifact has ads: upload an ad-free artifact with a document policy (header still Reduced).
2. If the header is Reduced: Reduced to Bridge, with the live bootstrap hash.
3. Upload the old artifact. It still finds `/theme.js`.
4. Bridge to Original.

The uploader refuses an upload that would break this order, and `plan` refuses a header change that would. Offline, an installed service worker answers navigations with the `index.html` it cached and the header stored with it, a pair that was allowed when it was cached; online navigations get the current HTML and header first.

## Ads release

Before switching on ads, complete the [owner operations](../../../plans/issue-3277.md#owner-operations-ak) for AdSense approval, unit setup, message configuration and publication, build inputs and approval of the policy wording. Pass the [fixture layout check](../../../docs/webapp/testing.md#3-layout-check) with required browsers. The existing [header transition](#header-states-and-the-document-policy) must reach Reduced before an ads artifact can be uploaded.

1. Publish the approved policy pages and check their app links.
2. Verify the current document-policy build in Reduced and record live smoke.
3. Merge the authorized switch to `{"ads": true}` and take the exact successful
   master-push artifact. Confirm `release.json` identifies the expected commit
   and contains `"ads": true`. Browser fixture artifacts never qualify.
4. Upload using the guarded release procedure. Wait for the returned
   invalidation, then run live smoke with `--expect-commit` and record its
   header and ads state. Complete the regional and placement checks from the
   monetization runbook.
5. To disable ads, deploy a verified ad-free document-policy artifact with
   `"ads": false`. Reduced can stay in place. A rollback to the original shell
   follows the four-step sequence in [header states](#header-states-and-the-document-policy).
   Cached documents can retain their prior settings until they update.

## Guarded GitHub release

Use the [target naming, release-note template and activation guide](../../../docs/operations/github-releases.md) for Actions deployment. It accepts only the exact successful master-push `web-static-dist` artifact, snapshots the previous site privately before writes, waits for its exact invalidation and runs commit-pinned live smoke. It never deploys from a PR artifact or from Release publication alone. For an artifact that links to the city index of `todayweather.ai` it also takes the [site activation record](#artifacts-that-link-to-todayweatherai) as the optional input `site_activation_json`. Manual operator procedures below remain available under their own production authorization. The uploader makes the same artifact, link and hosting checks on both paths; the workflow's protected approval, backup, waiting, live smoke and final page check are [the operator's own steps](#upload-a-release) on the manual path.

## Upload a release

For Option A, use the verified `WEB_BUCKET` and `WEB_DISTRIBUTION`. For Option B, use the stack outputs only after a separately authorized cutover. The following prints the proposed commands and does not call AWS:

```sh
npm run deploy:static -- --bucket "$WEB_BUCKET" --distribution "$WEB_DISTRIBUTION"
```

The dry run is offline: it needs no approval, record, network or AWS, also for an artifact with the link. It lists the links it found (`siteLinks`) and what still has to be checked (`waitingFor`); `permitsWrite` is always `false`.

**The tools check, on both paths:** the successful `master` push run and its artifact with GitHub, the archive digest and every file; the links, their activation record and the working page; the hosting, the live function and the headers; and that nothing changed before the first public write.

**The operator confirms, on the manual path,** because no tool can see it:

- AK's production approval for exactly this commit and artifact. `candidate.json` describes the selected artifact; it proves neither an approval nor a backup.
- A completed backup of the current site, or the retained complete artifact of the deployed release with its proof, and the matching digests in the private release log.
- For an artifact with the link, that its activation record is the newest in the private log and is not withdrawn.
- No other writer or release until the live checks are finished.
- After the upload, the wait for the invalidation and the [release checks](#release-checks): the live smoke with `--expect-commit`, then the public page and its link against the proof.

To publish, select the artifact of a successful `master` push of the Web app workflow. The first command confirms the run and the artifact with GitHub, downloads the archive, checks its digest and writes the candidate file. The approver compares that file with the intended release. `GH_TOKEN` needs read access to Actions; it is not passed on to the AWS CLI.

```sh
node scripts/web-release-guard.mjs select <run-id> <artifact-id> candidate.json
node scripts/web-release-guard.mjs download candidate.json candidate-dist
npm run deploy:static -- --dir candidate-dist --bucket "$WEB_BUCKET" --distribution "$WEB_DISTRIBUTION"
npm run deploy:static -- --dir candidate-dist --bucket "$WEB_BUCKET" --distribution "$WEB_DISTRIBUTION" \
  --execute --approved-artifact candidate.json --provenance-out provenance.json --receipt upload.json
```

`--execute` trusts neither the candidate file nor the directory. It asks GitHub again, downloads the archive again and compares every path and file hash. It then works from a private copy of the checked bytes. A local build, a `workflow_dispatch` or pull-request build, a build of another branch, an expired artifact, and a missing, extra, changed or linked file are refused, with or without the link to the site. Nothing public is written after a refusal.

`--provenance-out` receives the release proof: source commit, run, artifact, archive digest, digest of the activation record (or `null`) and the SHA-256 of every file. The command prints the SHA-256 of the proof. After the release is verified, record that digest in the private release log and keep the proof with the artifact; a [later rollback](#release-identity-and-rollback) needs both. The proof is written before the first public write, so its existence does not show that an upload finished. An existing file with other contents is never overwritten.

### Artifacts that link to todayweather.ai

`index.html` links readers without JavaScript to the Korean city index ([specification](../../../specs/issue-3452.md#link-promotion)). An artifact with this link is published only while that page works:

1. Take the newest site activation record from the private release log and save it as a file. Stop if that record is withdrawn, or superseded by a newer one. The tools cannot see the log, so this comparison is the approver's. A record has no expiry date: an old one that is still the newest is valid.
2. Give the record when selecting (`SITE_ACTIVATION_JSON="$(cat activation.json)" node scripts/web-release-guard.mjs select ...`), so that the candidate file binds it to the artifact, and add `--site-activation activation.json` to the `--execute` command.
3. The upload checks the record against the candidate and, immediately before the first public write, requests `https://todayweather.ai/ko/weather/`. The page has to answer directly with `200`, as UTF-8 HTML, with its own canonical address and heading, within 10 seconds and 1 MiB. A redirect counts as a failure.

A missing, malformed, future or replaced record and a page that is not ready stop the upload. An artifact without the link skips these two checks only, and it refuses a record. If the page is down and a release cannot wait, publish an approved artifact without the link; never edit a built artifact.

The dry run also prints the `release` block (`commit`, `builtAt`) from the artifact's `release.json`, so the reviewer can confirm which source revision is about to be uploaded; `--execute` repeats the commit in its final message.

The plan, and therefore both the dry run and `--execute`, refuses an artifact in which any file carries the fixture publisher ID `ca-pub-0000000000000000`: that is the browser tests' ads build (`web/dist-ads-fixture`), never a deployment candidate (#3277 BC-5).

After the approval checks and before any upload, `--execute` runs read-only preflight checks and stops with a specific error if one fails:

- the distribution has the `app.todayweather.ai` alias; its default behavior targets the bucket's S3 origin; that origin has Origin Access Control; the behavior's viewer protocol policy is `redirect-to-https`. Each condition has its own error message;
- that origin's `OriginPath` is empty;
- no `CustomErrorResponses` entry sets a `ResponsePagePath` (an error-to-page mapping would return HTML for missing assets);
- the default behavior has a `viewer-request` CloudFront Function association, and that function's **LIVE** code equals `infra/web/static/route-request.js` after whitespace normalization. The code is read with `aws cloudfront get-function --name <name> --stage LIVE --output json <outfile>`: the CLI streams the code to a temporary outfile (removed afterwards) and prints only metadata on stdout;
- the default behavior has a response headers policy;
- the artifact and the live header are an allowed pair ([header states](#header-states-and-the-document-policy)): `aws cloudfront get-response-headers-policy` returns the live CSP, and the artifact's `index.html` either has no document policy and the header is Original or Bridge, or has an ad-free document policy and the header is Reduced or a Bridge that lists its bootstrap hash, or has an ads document policy and the header is Reduced. Where the header governs connections (Original, Bridge) its `connect-src` must include `https://todayweather.wizardfactory.net`. Any other pair stops with the reason.

The hosting checks (every item but the last) are `preflightHosting` in `scripts/deploy-web-static.mjs`; the backup step of the guarded workflow (`scripts/web-release-snapshot.mjs`) runs only these, because it has no candidate and must back up a deployment in any header state. The dry run performs none of these calls.

The upload sends hashed assets first with `public,max-age=31536000,immutable`, then unversioned shell files with `no-cache`, `index.html` and finally `sw.js`. The emitted font license `assets/Pretendard-OFL.txt` is the one unhashed file under `assets/`: it goes up in the assets phase as `text/plain; charset=utf-8` with `no-cache`, and any other text file is rejected. It preserves old hashed files and requests a CloudFront invalidation. `AWS_PROFILE` and AWS CLI configuration are honored, while the GitHub token, the approval digests and the activation input are removed from the CLI's environment; `AWS_CLI` can specify the CLI executable. Required operator permissions include `cloudfront:GetDistributionConfig`, `cloudfront:GetFunction`, `cloudfront:GetResponseHeadersPolicy`, `cloudfront:CreateInvalidation` and object writes to this bucket. No credential is embedded in the build.

The preflight does not check the cache policy, the viewer certificate or DNS; those remain the Option A read-only checks above. The upload is ordered, not transactional. Keep the uploaded artifact as described in [Release identity and rollback](#release-identity-and-rollback); if upload is interrupted, retry the same complete artifact before announcing the release. Do not use `s3 sync --delete`: older service workers/tabs may still request previous hashed chunks.

Wait for invalidation completion before release checks. With `--receipt <file>`, the uploader writes `commit`, `builtAt` and the exact returned `invalidationId` for deterministic waiting; the guarded workflow uses this option. Give it a new file or an earlier receipt, outside the released directory: a link, or a file that is also the candidate, a proof or the activation record, is refused before any request. An earlier receipt is replaced only after a complete upload. Without the option, the uploader does not print the response, so find the invalidation ID afterwards (the newest entry, `InProgress` until it completes) and wait for it:

```sh
aws cloudfront list-invalidations --distribution-id "$WEB_DISTRIBUTION" \
  --query 'InvalidationList.Items[0].[Id,Status,CreateTime]' --output text
aws cloudfront wait invalidation-completed --distribution-id "$WEB_DISTRIBUTION" --id <invalidation-id>
```

## Release checks

Run the [live smoke](#live-smoke) against the real domain after the invalidation completes, pinned to the commit that was uploaded (the `release.commit` printed by the dry run and by `--execute`):

```sh
node scripts/web-live-smoke.mjs --base https://app.todayweather.ai --expect-commit <deployed sha> \
  --json test-results/web-live-smoke.json
```

It automates the route, header, `release.json`, API contract, CSP, service worker install/control and offline deep-link parts of these checks. `--expect-commit` fails the run when `https://app.todayweather.ai/release.json` reports another commit, so a stale edge cache or a wrong `--dir` does not pass silently. The **Web live smoke** workflow accepts the same values as the `base_url` and `expect_commit` inputs. Then read the public site once more, with the release proof of the version that is now public:

```sh
node scripts/web-release-guard.mjs published provenance.json
```

It compares the bytes of the public `release.json` and `index.html` with the proof and requests the page that this HTML links to. Without the link it makes no such request. It needs no credentials and changes nothing. The proof is the file this upload wrote with `--provenance-out`, or for a restored snapshot the file given as `--release-proof`. **The release is complete only when the invalidation, the live smoke and this command have all succeeded.** Only then record the SHA-256 of the proof in the private release log. A failure does not undo the upload: the files stay public and the release stays incomplete. What to do next depends on the message:

| Message | Meaning | Action |
| --- | --- | --- |
| `Linked page … is not ready` | The release is public, but the page it links to fails | Repair the linked page and run the command again, or publish an approved artifact without the link |
| `Public address … is not confirmed` (another status, a timeout, a redirect or a wrong type), `Public address … differs from …` (`release.json` or `index.html`), or `The release proof and the links of the public page do not belong together` | It is not shown that readers get this release | Hold the release and compare first, as below. Do not upload again |

For the second row, confirm in this order:

1. The proof is that of the intended version: the `--provenance-out` file of this upload or, for a restored snapshot, the file given as `--release-proof`.
2. The invalidation of this upload or restore is complete.
3. The public `release.json` names the intended commit.
4. No other release, restore or writer is running or has written since.

Then run the same read-only command again with that proof. If it still fails, leave the public files as they are, keep the release open and ask AK. Do not upload again or roll back without that decision.

Also verify HTTPS at `https://app.todayweather.ai`, deep-link refresh (for example `/weather/seoul/hourly`), location search and consent-based geolocation, all weather/air/unit/nation/warning screens, install, first worker claim, update acceptance and offline snapshots. Inspect browser CORS/CSP errors from the real domain. `/api/web/v1/weather` and unknown routes should be 404; missing S3 assets may be 403 or 404 and must never return HTML. Inspect `Content-Type` and `Cache-Control` for HTML, worker and hashed assets. Confirm the UI explains that static web notifications are unavailable.

## Release identity and rollback

Each build writes `release.json` with `commit` and `builtAt` next to the existing `schemaVersion`, `siteOrigin`, `transport`, `mode` and `apiOrigin` fields, and `ads` (`true` only for a build with ad values; a `release.json` from before #3277 has no `ads` and counts as `false`). On a `master` push the Web app workflow fails when `ads` differs from `web/ads-release.json`. `commit` is `GITHUB_SHA` in GitHub Actions, otherwise the local `git rev-parse HEAD`, otherwise `unknown`. A local build from a working tree with uncommitted changes reports `<HEAD>-dirty`: the uploader refuses to `--execute` such a build, and the live smoke warns about it (and fails when `--expect-commit` is given). Only artifacts of a `master` push are published; a clean local build is refused as well. `builtAt` is the build time in ISO 8601 and honors `SOURCE_DATE_EPOCH` for reproducible builds. The deployed release is identified by `https://app.todayweather.ai/release.json`; the live smoke records it.

The **Web app** workflow uploads `web/dist` as `web-static-dist` with **90-day retention**. The guarded Release workflow accepts only the successful `push` run on `master` for the exact source commit. PR merge artifacts, `workflow_dispatch` builds and local builds are not candidates for that workflow or for the manual uploader. Local builds are for verification only. Always pin live smoke to the uploaded artifact's full source SHA.

Path filters can leave a commit without a master-push artifact. Do not substitute a manual run: select an existing successful master-push source commit, or obtain a new master push that legitimately triggers the Web app build before publishing its Release. Manual builds remain useful for build verification. Keep the currently deployed complete artifact in operator-controlled storage before its Actions retention expires, for example with `gh run download <run-id> --name web-static-dist --dir <dir>`. Record its run URL and SHA as the rollback reference, and keep its [release proof](#upload-a-release) beside it.

For rollback, pass `--dir` pointing to that previous **complete live/direct artifact** to the same uploader, with an approval as for any release. While GitHub still has the artifact, use `--approved-artifact` as above. A retained copy of an expired artifact needs its release proof instead:

1. The approver finds the SHA-256 of the proof in the private release log and confirms that this release may be restored now.
2. The approver sets it as `WEB_APPROVED_PROOF_SHA256` in the operator's session. Never take the value from the file, the archive or the person who supplies them.
3. Run the uploader with `--execute --retained-proof <proof.json> --provenance-out <new-proof.json>`. It compares the digest before it reads the proof, computes every file hash again, and confirms the run and the artifact record with GitHub. Only the expiry may differ.

If the digest, the proof or GitHub's record is missing, stop for AK's decision. An artifact with the link needs the current activation record and the working page as well, whatever its old proof names. Its dry run shows the `release.commit` being restored; review it, execute and wait for invalidation. Then run the live smoke with `--base https://app.todayweather.ai --expect-commit <restored sha>`, which fails unless `release.json` reports the restored commit, and the `published` command of the [release checks](#release-checks) with the new proof. The rollback is complete only when both succeed. The previous service worker digest will be reinstalled through the normal update flow. Bucket versioning is an additional recovery aid, not a substitute for a complete artifact. Bucket deletion/replacement retains data; plan cleanup separately.

### Restore a private snapshot

Prefer the uploader with a complete artifact. Copying a [guarded backup](../../../docs/operations/github-releases.md#execution-evidence-and-rollback) back is also a release and needs the same origin and link checks. Only the files of a proven release are restored:

1. Get the rollback approval and stop other writers. From the private release log the approver takes the SHA-256 of `snapshot.json` (the backup step printed it, and it was recorded with the snapshot ID when that step completed) and the SHA-256 of the release proof of the version in the backup (recorded when that version was verified, not by the release being rolled back), and sets them as `WEB_APPROVED_SNAPSHOT_SHA256` and `WEB_APPROVED_PROOF_SHA256` in the operator's session. If either is missing, stop for AK.
2. Create two new directories of your own, both with mode `700`: `mkdir -m 700 restore restore/objects`. Download `webapp-rollbacks/<run-id>-<attempt>/snapshot.json` into `restore` and the numbered files under `objects/` into `restore/objects`. The guard refuses an `objects` directory that other users can read, whatever the mode of its parent.
3. Run the guard. It calls no AWS command and writes nothing:

   ```sh
   node scripts/web-restore-guard.mjs --snapshot restore/snapshot.json --objects restore/objects \
     --release-proof provenance.json [--site-activation activation.json]
   ```

   It checks both digests, the complete manifest, every file of the directory against it, the release files against the proof, their recorded headers, and the master run with GitHub (`GH_TOKEN`). With the link it also needs the current activation record and the working page. It prints the files to restore in upload order (`restore`), with their numbered source file, headers and checksums. Older hashed assets, and an older share image `icons/share-<language>-<first 8 characters of its SHA-256>.png` whose name matches its bytes, are checked for completeness and listed in `notRestored`: they are not part of this release and are not written.
4. Compare `documentPolicy` in the output with the live header ([header states](#header-states-and-the-document-policy)); a pair that is not allowed stops the restore.
5. Run the guard again immediately before the first copy, on the same directory. Then copy each entry of `restore` in its order, and nothing else. `--checksum-sha256` makes S3 refuse bytes that changed since the check. Add `--metadata` when the entry has any:

   ```sh
   aws s3api put-object --bucket "$WEB_BUCKET" --key <key> --body restore/objects/<object> \
     --content-type <contentType> --cache-control <cacheControl> --checksum-sha256 <checksumSha256>
   ```

6. Continue with the invalidation, configuration and [release checks](#release-checks) of the rollback, with the proof given as `--release-proof`. The restore is complete only when they succeed. Restore configuration only when it drifted, from `distributionBefore.DistributionConfig` with a fresh live ETag.

Any refusal ends the restore. Do not copy single files past the guard.

### First-release rollback to a placeholder

**Stop. A backup without a release proof is not restored, and AK's approval does not replace the proof.** This covers the backup of a coming-soon page, backups made before release proofs existed, and the raw copies of a manual backup (`live-objects.json`, `object-versions.json`, `object-metadata.json`). Do not copy any of their files, and do not copy an earlier S3 object version back onto its key.

To recover, publish an approved complete artifact with the [uploader](#upload-a-release); while the linked page is down, use one without the link. If there is none, leave the site unchanged and ask AK. This runbook has no command that publishes a placeholder.

### Retire the app service worker

This is not a restore and not part of a rollback. The operator-only [recovery worker](recovery-worker.js) removes the installed app shell from browsers. It is **not** included in normal `web/dist` uploads. It skips waiting, removes only `tw-shell-*` caches, claims existing app windows, unregisters itself and navigates those windows to the origin root. Other caches, preferences and IndexedDB are preserved. A closed tab does not prevent remaining tabs from recovering.

Use it only when both conditions hold; otherwise stop:

- A page without a service worker has replaced the app at the origin root, and it is already public and verified by its own reviewed procedure.
- AK has approved this step separately. The approval names the full `master` commit and the SHA-256 of `infra/web/static/recovery-worker.js`, and the exact unversioned shell keys to remove, if any. An approval of the replacement page, or of a rollback, does not include it.

1. Take the worker from a clean checkout of the approved commit. Compare its SHA-256 with the approved value immediately before the upload, and stop if it differs. Publish it at the `/sw.js` URL used by the app, then invalidate and wait. `--checksum-sha256` makes S3 refuse other bytes; its value is the approved digest in Base64:

   ```sh
   shasum -a 256 infra/web/static/recovery-worker.js
   aws s3api put-object --bucket "$WEB_BUCKET" --key sw.js --body infra/web/static/recovery-worker.js \
     --content-type 'text/javascript; charset=utf-8' --cache-control 'no-cache' --checksum-sha256 <approved digest in Base64>
   aws cloudfront create-invalidation --distribution-id "$WEB_DISTRIBUTION" --paths '/*'
   aws cloudfront wait invalidation-completed --distribution-id "$WEB_DISTRIBUTION" --id <returned-id>
   ```

2. Verify the final public worker bytes and cache header:

   ```sh
   curl -fsS -D "$WEB_BACKUP_DIR/recovery-headers.txt" https://app.todayweather.ai/sw.js \
     -o "$WEB_BACKUP_DIR/served-recovery-worker.js"
   cmp infra/web/static/recovery-worker.js "$WEB_BACKUP_DIR/served-recovery-worker.js"
   rg -i '^cache-control:.*no-cache' "$WEB_BACKUP_DIR/recovery-headers.txt"
   ```

   Keep `/sw.js` reachable through the S3 origin, with `no-cache`. Do not delete it or apply a distribution-wide error-to-HTML fallback.
3. Remove only the approved shell keys (`release.json`, `theme.js`, `manifest.webmanifest`, `icon.svg` and files under `icons/`) that the replacement page does not use. `/release.json` then has to return 403/404 rather than advertise the retired app. Preserve hashed `assets/` for returning old tabs and preserve unrelated keys; never use bucket-wide `sync --delete`.
4. Verify a browser with the released worker and a fresh browser: existing app windows return to `/`, the approved replacement page appears unchanged, no app registration or `tw-shell-*` cache remains, and preferences/other caches survive. On an already-open app, revisiting/focusing triggers its normal update check; incident checks may explicitly call `registration.update()` in DevTools. Retain the recovery worker for returning clients. Offline clients cannot be forced to update; they recover only after reconnecting and checking the worker.

`web/e2e/recovery-worker.spec.ts` verifies this lifecycle in real Chromium against the built app, including offline shell use, two enrolled tabs, preserved settings/unrelated cache and a fresh browser. API data is isolated with fixtures; this is not a live AWS rollback. Run it with `npx playwright test web/e2e/recovery-worker.spec.ts` after a complete build. A subsequent approved app release uploads its normal `sw.js` again. Prefer a complete known-good app artifact for ordinary release-to-release rollback.

## Live smoke

`scripts/web-live-smoke.mjs` is an unmocked, read-only Chromium smoke of the static app and the public API it calls. It sends GET requests only (to the site under test, plus the app's own weather, nationwide and warnings requests and one geocode request to the API), needs no credentials and changes nothing. Before its first navigation it aborts every request to Google's ad and consent hosts (`*.googlesyndication.com`, `*.doubleclick.net`, `*.googleadservices.com`, `*.googletagservices.com`, `*.adtrafficquality.google`, `fundingchoicesmessages.google.com`, `adservice.google.com`), so no run makes an ad request; the JSON result counts them in `adRequestsBlocked`.

```sh
# Pre-deploy: build, then serve web/dist on a free local port with the preview (stopped afterwards)
npm run build
node scripts/web-live-smoke.mjs --json test-results/web-live-smoke.json

# Post-deploy, after the CloudFront invalidation completes
node scripts/web-live-smoke.mjs --base https://app.todayweather.ai --expect-commit <deployed sha> \
  --json test-results/web-live-smoke.json
```

Install Chromium with `npx playwright install chromium`, or set `PLAYWRIGHT_EXECUTABLE_PATH` to an existing Chromium. It checks:

- deep links (`/`, `/locations`, `/weather/seoul/hourly`, `/weather/seoul/daily`, `/air/seoul`, `/nation/weather`, `/nation/air`, `/warnings`, `/settings`, `/help`) return 200 HTML with the app shell over HTTP and render it in the browser;
- `/definitely-missing` is a 404, either a hosting 404 from the route function or the app's 404 page (the result records which), and `/assets/missing.js` and `/api/web/v1/weather` never return HTML;
- `release.json` is a live/direct release and reports `commit` and `builtAt` (a warning for older releases without them, and for a `-dirty` local build). With `--expect-commit <sha>` (at least 7 hex characters, matched as a prefix) a different, missing or `-dirty` commit fails. The result records `ads` from `release.json` (`false` when the field is absent);
- the `Content-Security-Policy` response header and the document policy of `index.html` are an allowed pair of the [header states](#header-states-and-the-document-policy); the header has `frame-ancestors 'none'`; a document policy's hash matches its bootstrap, and an ad-free policy's `connect-src` includes the API origin; without a document policy, the header's `connect-src` includes it. The entry module the document names returns 200 with `immutable`, and `sw.js` has `no-cache`. The result records the header state, the document policy kind and the bootstrap hash (`policy`);
- every same-origin `src`/`href`/`data-entry` in `index.html` (entry module, stylesheet, icons, manifest; the theme script of artifacts from before the document policy) and every entry of the deployed `/sw.js` precache list returns 200 with a matching content type (`hosting`). The worker installs with an all-or-nothing `cache.addAll`, so one missing entry, such as a 404 `/theme.js` after a partial upload, a manual `s3 sync` or an old viewer-request function, leaves the app without offline support or update detection. The list is read from the deployed worker, so an older release whose list lacks `/theme.js` is checked against its own entries;
- the service worker becomes ready within 15 seconds of the first visit and controls the page after a reload (`app`, or `hosting` when the precache check also failed). At the end of the run, with the browser context offline and every network request aborted (Playwright's offline emulation alone does not survive a navigation in headless Chromium), a reload of `/weather/seoul/hourly` must be answered by the worker's cached shell and, when Seoul weather rendered online, show the saved-data notice (`저장된 자료를 표시합니다`). Failures are recorded, never warnings;
- Seoul weather is from KMA, shows a parsed observation stamp (no dotted KMA time), a numeric temperature, at least 8 hourly chart columns from the current one on (yesterday's columns do not count) and, on `/weather/seoul/daily`, at least 3 daily columns; it uses only the known precipitation labels and shows the air credit when air data exists (AirKorea, or the provider named by the API when AirKorea has no fresh observation). Nationwide weather and air render rows, or an empty state (an upstream warning) when the API returns none; warnings render bulletins or the empty state;
- a non-KR place, `/weather/tokyo/hourly` (overseas `VC` path, live since 2026-09-27): a non-200 or unreadable response is a `warn` (category `upstream`) with the status, content type and `access-control-allow-origin` as Chromium received them plus the same GET repeated outside the browser; a 200 must pass the overseas forecast-shape check, render a numeric temperature and show the "Weather Data Provided by Visual Crossing" credit;
- the API responses observed from the page: `weather/coord` for Seoul 200 JSON whose forecast shape can render (rows in `short` or `shortest`, at least 3 `midData.dailyData` rows and a numeric `current.t1h`), `nation/KR` 200 JSON under 1.5 MB (a warning above 1 MB; the client limit is 2 MB), `kma/special` 200 JSON array and `geocode/coord` 200 JSON, each with `access-control-allow-origin`. A rendering check whose captured Seoul body lacks the data is reported as `upstream`, otherwise as `app`;
- freshness warnings with the recorded ages in hours: any nationwide air observation time, or the newest warning announcement, older than 24 hours. On 2026-09-26 both warned (air observations from 2021, announcements about 5 years old);
- domestic weather freshness (`upstream` warnings), the main signal that the collector has stalled: the Seoul current observation (`current.stnDateTime`, else `current.date`/`time`) older than 3 hours or the page showing `관측 시각이 오래된 자료입니다`, and the forecast publication (`shortPubDate`) older than 24 hours or the page showing `발표 후 오래된 예보입니다`. API times are naive KST wall times;
- no CSP violations, page errors or same-origin `/api/` requests.

Each check is recorded as `pass`, `warn`, `skip` or `fail` with evidence and a category: `hosting`, `app` or `upstream`. Upstream unavailability or contract drift is reported as `upstream`, so it can be told apart from an app regression, but it still fails the run. The command exits 1 on any failure. Warnings do not fail it (exit 0); for example, the 2026-09-26 run warned that the API returned no Seoul air stations. Chronic warnings are listed by exact check name, with their reason and optionally an evidence condition in `KNOWN_WARNINGS` in the script (none since 2026-09-29: the Tokyo 501 and stale warning announcements were removed when #2585 and #2609 were fixed, and the missing Seoul air credit and stations and stale nationwide air when the air provider chain of #2622 and #2628 was deployed; on 2026-09-29 the nationwide air list was empty, a new upstream warning). The log marks them `(known)` by check name only (evidence conditions apply to the JSON and job summary), the JSON sets `known` on each warning and adds `warnings: {known, new}`, and any other warning counts as new. When `GITHUB_STEP_SUMMARY` is set (GitHub Actions sets it), the script appends a Markdown job summary with the counts, every FAIL line, then new warnings marked **NEW**, then known warnings with their reason. Remove a `KNOWN_WARNINGS` entry once its cause is fixed, so that a recurrence shows as new. With `--json <file>`, every failed check also saves a full-page screenshot of the current page as `<file>.fail-<check>.png` and records its path (`screenshot`) and page URL in the check; a failure in the HTTP-only hosting checks shows whichever page was open at the time (often blank).

The **Web live smoke** workflow (`.github/workflows/web-live-smoke.yml`) runs daily at 00:30 UTC and on manual dispatch. With an empty `base_url` input it builds `web/dist` and checks the local preview; set `base_url` to `https://app.todayweather.ai` after a deployment to check the real domain. The scheduled run therefore watches the public API contract and the current build, not the deployed hosting. It uploads the JSON result and any failure screenshots as the `web-live-smoke` artifact, even when the run fails, writes the job summary described above on the run page, and does not run on pull requests, so live upstream flakiness cannot block merges. A scheduled run that only warns still succeeds, so read its summary for **NEW** warnings.

**Ownership and triage.** AK (or the operator AK names) owns smoke failures; the workflow has no notification step. Results are in the repository's Actions tab under **Web live smoke**: the run log lists every check, and the `web-live-smoke` artifact holds the JSON and screenshots. GitHub emails scheduled-run failures only to the user who last changed the workflow's `cron` line (subject to that user's notification settings), so check the Actions tab after deployments and periodically. Classify a failure by its category:

- `hosting`: static responses, headers or `release.json` (for example a commit mismatch). Check the last upload, the CloudFront invalidation and the distribution configuration; redeploy or roll back per [Release identity and rollback](#release-identity-and-rollback).
- `app`: rendering, CSP or page errors while the API body was fine. Treat as a web regression: reproduce locally with the preview and fix or roll back.
- `upstream`: the public API's availability or contract. Confirm with the evidence (status, content type, CORS headers, body problems) and hand it to the API/backend owner; the static release itself needs no action.

GitHub runs scheduled workflows only from the workflow file on the **default branch** (`master`), so the schedule starts after this workflow is merged. In a public repository GitHub disables scheduled workflows after 60 days without repository activity; re-enable **Web live smoke** from the Actions tab when that happens.

The API's existing CORS support was observed in the [dated infrastructure review](../../../docs/webapp/existing-infrastructure-review.md). The app reads `Retry-After` only on a 429 response; a 503 always shows a generic temporary-unavailability message. A cross-origin page can read that 429 `Retry-After` value only when the API also sends `Access-Control-Expose-Headers: Retry-After`; until the backend adds it, the app shows its generic wait message (backend follow-up). This implementation does not repair stale nationwide air, missing provider observations, or create browser push scheduling. Actual AWS creation/upload, DNS, ACM issuance, production cache propagation and iOS/Android installed-app checks remain operator validation steps.

Reference: [AWS OAC](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html), [CloudFront certificate region](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-requirements.html), [CloudFormation Function](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cloudfront-function.html).
