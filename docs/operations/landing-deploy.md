# `todayweather.ai` Landing Page Deployment Runbook

Inputs: [Landing specification](../../specs/landing.md) · [Landing README](../../landing/README.md) · [Edge routing function](../../infra/landing/route-request.js) · [Target-specific GitHub Releases](github-releases.md) · [WebApp ads.txt](monetization.md#webapp-ads-3277).

This runbook covers routine production deployments and rollbacks for the static brand landing site at `https://todayweather.ai/`. [`scripts/landing-release.mjs`](../../scripts/landing-release.mjs) builds, uploads and restores the marketing pages. An operator starts each command; no workflow does. CloudFront changes stay manual.

**Status on 2027-01-01.** The commands were tested only with a local Git origin, a bucket in memory and synthetic pages. No release was made with them yet, and no AWS command below was tried for this version.

---

## 1. Versioning and Release Scope

- **No GitHub Release or Git tag:** `landing` is not a release scope in [github-releases.md](github-releases.md). Do not create a Git tag or GitHub Release for landing deployments.
- **Release identifier:** the full commit SHA on `master` that AK approved. Its first 12 characters name the asset folder, `/landing-assets/<12 characters>/`. The stylesheet and the consent script also have a content hash in their names, so browsers and CDNs can keep the folder for one year.
- **Two forms of one commit:** `linked` adds the links to `/ko/weather/`, `/ko/guide/` and `/ko/help/` to the menu of the three pages, and structured data to the home page. `unlinked` is the checked-in text. Both use the same assets. The checked-in HTML never has the links.
- **When `linked` is allowed:** after an accepted [activation record](#104-activation-record-and-rolling-mode) and while all three pages answer correctly.
- **Link-free recovery comes first.** Before these commands are used for a public release, AK approves one complete `unlinked` package (all 26 files and its receipt), and its recovery is rehearsed without public writes. Record the receipt digest, the approval and the result of the rehearsal in the private release log, and keep the package. It can be uploaded with the [guarded upload](#5-upload-order-s3) while a linked page is down. An earlier public `unlinked` release with its receipt and backup serves as well, but publishing one only for this purpose isn't required.
- **Co-located protected paths (never modify or delete):**
  - `/app-ads.txt` (owned by store release procedure)
  - `/ads.txt` (owned by [monetization.md](monetization.md#webapp-ads-3277))
  - `/mobile/*` (owned by policy upload workflow)
  - `/naver<token>.html` at the bucket root (Naver Search Advisor ownership file, uploaded 2026-12-13 for #3453; the exact name is in the operator's record). Releases and cleanups never emit, rewrite or delete it.
  - `/sitemap.xml` and the generated pages (owned by the [hourly job](#10-hourly-publication-of-the-generated-pages))
  - Prior `/landing-assets/<previous-sha>/` directories (retained for rollback and cached HTML references)

---

## 2. Operator Inputs and Prerequisites

Keep account IDs, bucket names, distribution IDs, and GA measurement IDs in operator environment variables outside Git:

```bash
export AWS_PROFILE="<operator-profile>"
export LANDING_BUCKET="<verified-s3-bucket-name>"
export LANDING_DISTRIBUTION="<verified-cloudfront-distribution-id>"
export LANDING_GA_ID="<GA4-web-stream-measurement-id>" # e.g. G-XXXXXXXXXX
export LANDING_FN_NAME="todayweather-ai-landing-navigation-v1"
export LANDING_BACKUP_DIR="<private-release-log>/landing-$(date -u +%Y%m%dT%H%M%SZ)" # kept, outside Git
```

The release commands also read approvals from the environment. Copy each one from the approval or the private release log, never from the file that it approves:

| Variable | Value |
| --- | --- |
| `LANDING_APPROVED_COMMIT` | Full commit SHA that AK approved |
| `LANDING_APPROVED_RECEIPT_SHA256` | Digest of `receipt.json`, as recorded when the package was approved |
| `LANDING_APPROVED_SNAPSHOT_SHA256` | Digest of `snapshot.json`, for a restore only |
| `LANDING_GA_ID` | Approved measurement ID. An empty value gives pages without measurement; an unset one is refused |

What a person decides and what `upload` checks:

| Operator or approver | `upload` |
| --- | --- |
| The commit and the form are approved | The commit is on the first-parent line of `master`, fetched from the fixed public address, and has the same release tool as the one that runs |
| The receipt digest in the private log is that of the approved package | The receipt has that digest, and every file equals the receipt and a new build of the commit |
| **Before each promotion with links**, the approver compares the activation record with the newest one in the private log and refuses one that is superseded or withdrawn. The tool can't know this | The record is valid and is the one that the receipt names. The three linked pages answer correctly |
| Root files may change (`--approve-root`) | Exactly the named files change |
| The bucket is the right one, and no other release or restore is running | Versioning is on, listings are complete, and each object it *writes* is still the one it checked. Objects that it skips as equal aren't checked again |

`restore` makes the same checks of the commit's history, the receipt digest, the bucket and the linked pages. It differs in two points:

- **Activation:** a release with links needs the record that is current and approved today. It may be another one than the receipt names. The approver makes the same comparison with the private log.
- **Bytes:** they aren't built again. The pages and root files come from the recorded object versions or the retained backup copy and have to match the snapshot and the approved receipt. The assets and the share image have to be in the bucket already, with the bytes of the receipt.

Before starting:

1. Verify the target commit is merged on `origin/master` with green `Landing page/verify` CI.
2. Export a clean tree from the exact `origin/master` commit (never deploy from a dirty working tree, and use a fresh per-run directory so deleted files from previous deploys cannot linger):
   ```bash
   git fetch origin master
   export FULL_SHA="$(git rev-parse origin/master)"
   export RELEASE_SHA="${FULL_SHA:0:12}"
   export LANDING_DEPLOY_DIR="$(mktemp -d "/tmp/tw-landing-deploy-${RELEASE_SHA}-XXXXXX")"
   mkdir -p "$LANDING_DEPLOY_DIR/src" "$LANDING_BACKUP_DIR"
   chmod 700 "$LANDING_BACKUP_DIR"
   git archive "$FULL_SHA" | tar -x -C "$LANDING_DEPLOY_DIR/src"
   ```
   Run every release command from this export. `package` and `upload` refuse to run when the tool differs from the one of the approved commit; `restore` and `verify` don't compare it. The commands need Node.js 22, Git and `tar`, and no packages.
3. Run offline checks on the clean export:
   ```bash
   cd "$LANDING_DEPLOY_DIR/src"
   npm run test:landing
   node --test scripts/verification/landing-package.test.mjs scripts/verification/landing-release.test.mjs
   ```
4. Confirm that the installed AWS CLI knows the conditions of the upload. Without them, stop and update the CLI:
   ```bash
   aws s3api put-object help | col -b | grep -E -- '--(if-match|if-none-match|checksum-sha256) '
   ```
   All three options have to be listed. The identity needs `s3:GetBucketVersioning`, `s3:ListBucket`, `s3:GetObject`, `s3:GetObjectVersion` and `s3:PutObject`. The commands use no delete permission.

---

## 3. Read-Only Preflight and Rollback Backup

The upload checks the versioning and saves the current pages and root files itself ([§5](#5-upload-order-s3)). Record what the tool doesn't touch, before every upload, retry, restore and fallback upload. Each time use a new folder, so that no earlier record is replaced:

```bash
export LANDING_PREFLIGHT_DIR="$LANDING_BACKUP_DIR/preflight-$(date -u +%Y%m%dT%H%M%SZ)"
(
  set -euo pipefail
  stop() { echo "Preflight stopped: $1" >&2; exit 1; }
  mkdir -m 700 "$LANDING_PREFLIGHT_DIR" || stop "the folder is not new"

  # 1. Record live protected-path hashes, only of a direct and complete 200 answer
  for NAME in app-ads ads; do
    FILE="$LANDING_PREFLIGHT_DIR/$NAME"
    STATUS="$(curl -sS -o "$FILE.txt" -w '%{http_code}' "https://todayweather.ai/$NAME.txt")" || stop "$NAME.txt was not read"
    [ "$STATUS" = 200 ] || stop "$NAME.txt answered $STATUS"
    [ -s "$FILE.txt" ] || stop "$NAME.txt is empty"
    shasum -a 256 < "$FILE.txt" > "$FILE.sha256" || stop "$NAME.txt has no hash"
  done

  # 2. Back up live CloudFront DistributionConfig and ETag
  CONFIG="$LANDING_PREFLIGHT_DIR/distribution-config.json"
  aws cloudfront get-distribution-config --output json \
    --profile "$AWS_PROFILE" --id "$LANDING_DISTRIBUTION" \
    > "$CONFIG" || stop "the distribution configuration was not read"

  # 3. Save every response headers policy that a behavior uses
  POLICY_IDS="$(python3 -c '
import json, sys
config = json.load(sys.stdin)["DistributionConfig"]
behaviors = [config["DefaultCacheBehavior"], *(config["CacheBehaviors"].get("Items") or [])]
print(*sorted({b["ResponseHeadersPolicyId"] for b in behaviors if b.get("ResponseHeadersPolicyId")}))
' < "$CONFIG")" || stop "the distribution configuration is not readable"
  [ -n "$POLICY_IDS" ] || stop "no behavior has a response headers policy"
  for POLICY_ID in $(echo "$POLICY_IDS"); do
    POLICY="$LANDING_PREFLIGHT_DIR/headers-policy-$POLICY_ID.json"
    aws cloudfront get-response-headers-policy --output json \
      --profile "$AWS_PROFILE" --id "$POLICY_ID" \
      > "$POLICY" || stop "policy $POLICY_ID was not read"
    [ -s "$POLICY" ] || stop "policy $POLICY_ID is empty"
  done
  echo "Preflight saved in $LANDING_PREFLIGHT_DIR"
)
```

Go on only after `Preflight saved in …`. After any other end, don't use that folder. Find the cause and run the whole block again, which makes a new one. Before a retry or a restore, compare the folder with the one from before the first attempt or the replacing release (`diff -r <earlier folder> "$LANDING_PREFLIGHT_DIR"`). Stop at a difference that no record explains.

Verify in `$LANDING_PREFLIGHT_DIR/distribution-config.json` and the saved policies:

- Alias includes `todayweather.ai`, `DefaultRootObject` is `index.html`, no custom error response has response code `200` (unknown paths must stay errors; the two `404` responses of [§6.2](#62-error-responses-for-missing-pages) are allowed), and origin uses OAC with empty `OriginPath`.
- **Response Headers Policy separation:** `DefaultCacheBehavior` (`*`) uses the non-GA4 `todayweather-ai-security-headers` policy (protecting `/app-ads.txt`, `/ads.txt`, `/mobile/*`). The behaviors that serve the marketing pages (`/`, `/index.html`, `/ko/*`) must use the consented GA4 policy (`todayweather-landing-consented-ga4-v1`) so CSP permits `https://www.googletagmanager.com` and `https://*.google-analytics.com` after explicit opt-in.

---

## 4. Build and Package Bundle

1. **Preview.** This works offline and permits no upload:
   ```bash
   cd "$LANDING_DEPLOY_DIR/src"
   FORM=linked   # or unlinked
   node scripts/landing-release.mjs preview --commit "$FULL_SHA" --form "$FORM" --out "$LANDING_DEPLOY_DIR/preview-$FORM"
   node scripts/landing-release.mjs plan --dir "$LANDING_DEPLOY_DIR/preview-$FORM" --commit "$FULL_SHA"
   ```
   The folder has only `site/`, with the files under their public paths:
   ```text
   site/index.html
   site/ko/compare/index.html
   site/ko/widget/index.html
   site/robots.txt  site/favicon.ico  site/apple-touch-icon.png  site/og/ko-<hash>.png
   site/landing-assets/<12 characters of the commit>/…   (19 files)
   ```
   To look at it, run `python3 -m http.server 8080 --bind 127.0.0.1 --directory <preview>/site`.
2. **Approve.** AK approves the commit, the form, the bytes of the preview and any root file that changes. Then set `LANDING_APPROVED_COMMIT`.
3. **Package.** The command fetches `master`, builds the commit twice from its archive and compares both with the preview:
   ```bash
   node scripts/landing-release.mjs package --form "$FORM" --candidate "$LANDING_DEPLOY_DIR/preview-$FORM" \
     --out "$LANDING_BACKUP_DIR/package-$FORM" --site-activation "<private-release-log>/site-activation.json"
   ```
   Leave out `--site-activation` for `unlinked`. The result is `site/` and `receipt.json`, readable only by you. The receipt has no measurement ID, but the pages do.
4. **Record** the printed `receiptSha256` and the approval in the private release log. Keep the package folder: a restore needs its receipt.

`sitemap.xml` and the generated pages are never part of a package.

---

## 5. Upload Order (S3)

```bash
node scripts/landing-release.mjs upload --package "$LANDING_BACKUP_DIR/package-$FORM" --bucket "$LANDING_BUCKET" \
  --backup "$LANDING_BACKUP_DIR/before-upload" --execution-log "$LANDING_BACKUP_DIR/upload.json" \
  --site-activation "<private-release-log>/site-activation.json"
```

Leave out `--site-activation` for `unlinked`. If a root file changes, the command stops and names it. After its approval, add `--approve-root robots.txt`, once for each file.

Before the first write the command repeats the checks of §4, reads the bucket and saves the current three pages, `robots.txt` and the two icons in the backup folder. If the release brings a new share image, `created` in `snapshot.json` records that the bucket didn't have it. That is evidence only: a restore neither rewrites nor deletes the image. For `linked`, it requests the three target pages last. Any failure up to here writes nothing and leaves no execution log.

Then it writes only what differs, each object on the condition that it hasn't changed since the check:

| Order | Files | `Cache-Control` |
| --- | --- | --- |
| 1 | `/landing-assets/<commit>/*` | `public, max-age=31536000, immutable` |
| 2 | `og/*`, icons / `robots.txt` | `public, max-age=86400` / `public, max-age=3600` |
| 3 | `ko/compare/index.html`, `ko/widget/index.html`, then `index.html` | `public, max-age=0, must-revalidate` |

An asset or share image that already exists with other bytes or headers stops the release, because browsers keep it. Such a change needs a new commit or a new file name.

Record `snapshotSha256` from the output, or the digest of `before-upload/snapshot.json`, in the private release log. The execution log has the `VersionId` and `ETag` of each written object.

**If the upload stops midway**, the message and the log say `incomplete`. The log lists the confirmed objects, and `attempted` names the one that may also be public.

1. Keep the package, the first backup folder with its digest and the log as they are. A later backup may have a mix of both releases, which can't be restored.
2. Before any retry, get a decision by AK that is made now and names this release and the root files that may still be written. Record it in the private release log. The first approval doesn't cover a retry.
3. Do [§3](#3-read-only-preflight-and-rollback-backup) again and compare the results with those from before the first attempt.
4. Use the original proof: the same commit, form, package and receipt digest, and for a restore the same snapshot and its digest. Never make one of them again.
5. Call the command with a new `--backup` and `--execution-log`, and without `--approve-root`. It skips equal objects. **This call can publish:** if no root file is missing, it writes the remaining files at once. Otherwise it writes nothing and names every root file that is still missing.
6. Compare those names with the first log and the decision. Then call it again with `--approve-root` for exactly those files and with another new pair of paths. A file that is already public is refused here, so the first list of approvals no longer fits.
7. Stop and ask AK if anything is unexpected: a named root file that the log has as written or that the decision leaves out, `PreconditionFailed`, other bytes or headers, or a difference in §3.

If a target page is down now, don't continue with links. Restore the earlier release without links from the first backup ([§9](#9-rollback-procedure)). If that release has no receipt, had links or its backup isn't complete, use the approved link-free package instead (below).

**Link-free package as the fallback.** It is an ordinary upload of the package from [§1](#1-versioning-and-release-scope): AK approves its use now, [§3](#3-read-only-preflight-and-rollback-backup) is done again, `LANDING_APPROVED_COMMIT` and `LANDING_APPROVED_RECEIPT_SHA256` are those of its record, and the command runs from the export of its commit, without `--site-activation`. It asks for no linked page, and every other check stays. Never write or edit a receipt to make an old copy fit.

The manual release never writes `sitemap.xml`, `404.html`, `site-assets/*` or a page under `/{lang}/weather|guide|help|about|updates/`. Don't upload with `aws s3 cp` or `aws s3 sync`: that skips every check above. A bundle packaged under an earlier version of this runbook has no receipt; package again instead.

---

## 6. CloudFront Function and Behavior Updates (When Routing Changes)

Perform this step whenever [infra/landing/route-request.js](../../infra/landing/route-request.js) or the set of routed landing path prefixes changes:

1. Update (or create on first setup) `$LANDING_FN_NAME` (`Runtime=cloudfront-js-2.0`) from `infra/landing/route-request.js`.
2. Run `aws cloudfront test-function --stage DEVELOPMENT` against:
   - Each allowlisted sub-page with trailing slash (must rewrite `request.uri` to `<path>/index.html`).
   - An allowlisted sub-page without trailing slash + UTM query string (must return `301` preserving query parameters).
   - A generated index and a generated page, such as `/en/weather/` and `/ko/guide/uv-index/`, in both forms (same results: rewrite, or `301` with the query).
   - `/en/weather/no-such-city/` (must be rewritten to its `index.html`; the object doesn't exist, so the public answer is the origin's error).
   - An unknown path such as `/ko/no-such-page/` or `/en/news/`, and `/app-ads.txt`, `/ads.txt`, `/mobile/privacy.html` (must pass through unchanged).
3. Publish with `aws cloudfront publish-function`.
4. Confirm the function and the response headers policy of every behavior that serves landing pages. Each needs `FunctionAssociations`: `viewer-request` → LIVE ARN of `$LANDING_FN_NAME`.

   | Paths | Response headers policy |
   | --- | --- |
   | `/`, `/index.html`, `/ko/*` | `todayweather-landing-consented-ga4-v1`, for the marketing pages. The generated Korean pages share `/ko/*` but carry no analytics |
   | `/en/*`, `/ja/*`, `/de/*`, `/fr/*`, `/pt/*`, `/es/*` | `todayweather-ai-security-headers`, without GA4. These prefixes have generated pages only |

   The default behavior (`*`) can serve the six other prefixes if it has both the function and `todayweather-ai-security-headers`. Add a behavior only for a prefix where one of them is missing. Don't extend the GA4 policy to a new prefix.
5. Wait for CloudFront deployment completion:
   ```bash
   aws cloudfront wait distribution-deployed \
     --profile "$AWS_PROFILE" --id "$LANDING_DISTRIBUTION"
   ```

### 6.1 Cache policy check before generated pages are published

Do this once, before the first publishing build of [#3452](../../plans/issue-3452.md) (OP-4). The hourly job stores its pages and `sitemap.xml` with `Cache-Control: public, max-age=0, must-revalidate`, and creates no invalidation.

1. From `distribution-config.json`, list every behavior that serves `/{lang}/weather|guide|help|about|updates` paths, `/404.html` and `/sitemap.xml`.
2. Read the cache policy of each (`aws cloudfront get-cache-policy`). Its minimum TTL must be `0`: with a higher one, CloudFront keeps an old page although the object says `max-age=0`. A behavior with legacy TTL settings needs `MinTTL` `0`.
3. This is a check of the policy, not of today's objects. The published `sitemap.xml` keeps the `public, max-age=3600` of the last manual release until the first publishing build replaces it.

After the first publishing build (OP-5), read the published bytes and headers on the public edge. Also read a page again after a run has changed it: the new content must appear without an invalidation.

### 6.2 Error responses for missing pages

Until this step, a missing page answers the origin's `403`. Keep this order (OP-5):

1. Request `https://todayweather.ai/404.html` at its own address. It must answer `200` with the not-found page and `<meta name="robots" content="noindex">`. Stop if it doesn't: an error response that points at a missing object hides the page.
2. Back up the distribution config (§3), then add two custom error responses: origin `403` and origin `404`, each with response page `/404.html`, response code `404` and an error caching minimum TTL of at most `300` seconds. Never use response code `200`.
3. Wait for the deployment. A missing address such as `/en/weather/no-such-city/` must answer `404` with the heading of the not-found page, and `/404.html` must still answer `200`.

These responses apply to the whole distribution, so a missing file under `/mobile/*` also answers `404` with this page. To roll back, restore the saved config (§9).

---

## 7. Targeted CloudFront Invalidation

Invalidate exactly the paths in `invalidate` of the upload's or restore's output. They are the changed pages and root files, never `/landing-assets/*` or a protected path. After an interrupted upload, use the written and attempted keys of all its execution logs. If all three pages changed:

```bash
aws cloudfront create-invalidation \
  --profile "$AWS_PROFILE" \
  --distribution-id "$LANDING_DISTRIBUTION" \
  --paths "/" "/index.html" \
          "/ko/compare/" "/ko/compare/index.html" \
          "/ko/widget/" "/ko/widget/index.html"
```

---

## 8. Post-Deploy Live Verification

Read the pages and, for a linked release, their targets again. The command needs only `LANDING_APPROVED_RECEIPT_SHA256`, uses no AWS and writes nothing:

```bash
node scripts/landing-release.mjs verify --receipt "$LANDING_BACKUP_DIR/package-$FORM/receipt.json"
```

Its two kinds of failure need different actions:

| Message | Meaning | Action |
| --- | --- | --- |
| `Linked page … is not ready` | The release is public, but a page it links to fails | Repair that page, or go back to a form without links ([§9](#9-rollback-procedure)) |
| `Public address … differs from …`, or it `is not confirmed` | Readers don't get the released page | Confirm that the invalidation of §7 is complete and repeat the command. If it still fails, compare the current `VersionId` of that key with the execution log. The same version points to the cache or the routing, so don't upload again. Another version means another writer: stop and ask AK |

Then confirm every other item against `https://todayweather.ai/`. What the pages have depends on the approved measurement setting, `LANDING_GA_ID`. For a restore, use the setting that was recorded with the earlier release. Write the ID only in the private release log, never in public.

| Setting | Pages | Consent smoke (item 3) |
| --- | --- | --- |
| With a measurement ID | The consent script with that ID in `data-measurement-id`, and the consent notice | Accept and Withdraw |
| With an empty setting | No consent script, no `data-measurement-id` and no consent notice | It doesn't apply. Confirm that there is no request to Google at all |

The headers are the same with both settings.

1. **HTTP status & headers**:
   - `200` on `/`, `/ko/compare/`, `/ko/widget/` — each references `/landing-assets/${RELEASE_SHA}/`, matches the measurement setting (below), and returns the GA4 CSP header (`googletagmanager.com`, `google-analytics.com`) plus HSTS and `X-Frame-Options: DENY`.
   - `200` on `/sitemap.xml`, with the three marketing addresses in it. Read it only. A wrong sitemap is a problem of the hourly job (§10), not something to fix with an upload.
   - `301` on `/ko/compare?...` and `/ko/widget?...` redirecting to trailing-slash URLs while preserving all query parameters.
   - An error (not `200`) on `/ko/no-such-page/` and `/ko/`: `403` before the error responses of §6.2 exist, `404` with the not-found page after.
2. **Protected-path integrity**:
   - `200` on `/app-ads.txt` and `/ads.txt` with SHA-256 identical to `$LANDING_PREFLIGHT_DIR/app-ads.sha256` and `ads.sha256`.
   - `200` on `/mobile/privacy.html`, `/mobile/terms.html`, `/mobile/support.html`.
3. **Browser smoke (without polluting live GA4)**:
   - Open `/`, `/ko/compare/`, and `/ko/widget/` at mobile (`360×800`) and desktop (`1280×800`).
   - Confirm zero CSP/console errors, zero failed assets, zero requests to `todayweather.wizardfactory.net`, zero horizontal overflow, hero CTA visible above the fold, and zero requests to Google before consent.
   - With a measurement ID, stub `https://www.googletagmanager.com/**` locally, click Accept on `/ko/compare/` and `/ko/widget/` with campaign UTM parameters + `gclid=testdrop`, and confirm `page_location` keeps allowlisted UTMs and drops `gclid`/unlisted parameters; then click Withdraw and verify measurement stops cleanly.
4. Record in the **private** release log: the commit, the form, the measurement setting, the receipt and snapshot digests, the execution log with its `VersionId`s and `ETag`s, the CloudFront invalidation ID and the results of this section. On the public tracking issue, write only the commit and a short outcome, for example "released and verified". Leave out version, invalidation, account, bucket and distribution IDs, digests and paths of the private log.

---

## 9. Rollback Procedure

Keep prior `/landing-assets/<previous-sha>/` objects in S3, every package folder with its receipt, and every backup folder.

1. **Restore the pages.** Choose the receipt of the *earlier* release and the backup that the *replacing* upload made. Then, before any command:
   - AK approves this recovery: the commit and form, the receipt digest, the snapshot digest, whether the bytes come from the recorded versions or the retained copy, and the root files that change. Record it in the private release log. The earlier approval of the package isn't enough.
   - Do [§3](#3-read-only-preflight-and-rollback-backup) again.

   Take both digests from the private release log, and run the export of the earlier release's commit:
   ```bash
   export LANDING_APPROVED_COMMIT="<full SHA of the earlier release>"
   export LANDING_APPROVED_RECEIPT_SHA256="<its receipt digest>"
   export LANDING_APPROVED_SNAPSHOT_SHA256="<digest of the snapshot>"
   node scripts/landing-release.mjs restore --receipt "<earlier package>/receipt.json" \
     --snapshot "<backup>/snapshot.json" --bucket "$LANDING_BUCKET" \
     --backup "$LANDING_BACKUP_DIR/before-restore" --execution-log "$LANDING_BACKUP_DIR/restore.json"
   ```
   - The bytes come from the recorded object versions. If those are gone, add `--objects "<backup>/objects"`.
   - The snapshot has to have all six replaceable files of that release, and its assets have to be in the bucket. Otherwise nothing is written.
   - A release with links also needs `--site-activation` with the current record, and its target pages have to work. While one is down, restore an approved release without links, or use the link-free package. Neither needs a record or a request to those pages.
   - A restored root file needs `--approve-root`, as in §5. An interrupted restore is handled like an interrupted upload.

   **If there is no suitable proof**, for example for pages from before this procedure, which have no receipt, or for an incomplete backup, the command refuses and writes nothing. Then use the approved link-free package with `upload`, after AK's approval ([§5](#5-upload-order-s3)). Without such a package, stop and ask AK. Don't make a receipt afterwards and don't copy an old version back by hand: it may have links, and nothing would check them.

   Leave `sitemap.xml` as the hourly job wrote it, also when the earlier release still had one.
2. **Restore CloudFront configuration (if modified)**:
   - Set `EARLIER_PREFLIGHT_DIR` to the §3 folder from before the change of the configuration, not to the one that you just made.
   - Fetch the current `ETag` and extract the inner `.DistributionConfig` object from the saved `get-distribution-config` wrapper before calling `update-distribution` (passing the full wrapper fails parameter validation because of the top-level `ETag` and `DistributionConfig` keys):
     ```bash
     CURRENT_ETAG="$(aws cloudfront get-distribution-config \
       --profile "$AWS_PROFILE" --id "$LANDING_DISTRIBUTION" \
       --query 'ETag' --output text)"
     python3 -c 'import json, sys; print(json.dumps(json.load(sys.stdin)["DistributionConfig"]))' \
       < "$EARLIER_PREFLIGHT_DIR/distribution-config.json" \
       > "$LANDING_PREFLIGHT_DIR/distribution-config-only.json"
     aws cloudfront update-distribution \
       --profile "$AWS_PROFILE" \
       --id "$LANDING_DISTRIBUTION" \
       --if-match "$CURRENT_ETAG" \
       --distribution-config "file://$LANDING_PREFLIGHT_DIR/distribution-config-only.json"
     ```
   - If `route-request.js` was updated in place, restore the prior repository version and re-publish `$LANDING_FN_NAME`.
   - Wait for `aws cloudfront wait distribution-deployed`.
3. **Invalidate** the paths of the restore's output (§7) and repeat §8 with the receipt of the restored release.

---

## 10. Hourly publication of the generated pages

The job of [#3456](https://github.com/WizardFactory/TodayWeather/issues/3456) builds the city, guide, help, about and updates pages with current weather and writes them with `404.html`, `site-assets/` and `sitemap.xml`. [Landing site build and routing](../architecture/landing-site.md#hourly-publication) explains a run, and the [specification](../../specs/issue-3452.md#hourly-publication-sc-4) has the rules.

**Status on 2027-01-01: proposed and disabled.** The template and the commands are in the repository. No stack exists, no build has run and nothing below was tried on AWS. Every step that changes AWS or publishes needs AK's approval when it is taken.

| File or command | Use |
| --- | --- |
| [`infra/landing/site-publish/stack.json`](../../infra/landing/site-publish/stack.json) | CloudFormation template: build project, private state bucket, schedule, roles, two alarms |
| [`infra/landing/site-publish/landing-lifecycle.json`](../../infra/landing/site-publish/landing-lifecycle.json) | Rules for the landing bucket: noncurrent versions of the job's keys expire after 7 days |
| `npm run publish:site` | The run itself. Only the build project starts it |
| `npm run check:site-live` | Reads the public site. Writes nothing |
| `npm run check:site-copies` | Judges local evidence files. Uses no network |

### 10.1 Before the first build

Stop at the first item that isn't met. The [plan](../../plans/issue-3452.md#owner-operations-ak) has the order of the operations; the private release log has their records.

1. **INT-F.** AK merged it into `master`, and the release checks of that commit passed.
2. **OP-API.** All of these are recorded. The job doesn't read the records and would publish without them:
   - the permission to show the weather of each source, KMA and Visual Crossing, on public pages, with one decision for each row of [§11.1](#111-weather-rights-and-kept-copies). Without it, the pages that need the source are held. The activation needs all 62 cities, so it waits too
   - the decision on storing the weather of each source. "Not stored" is a complete decision: this release stores nothing, so no permission to store is needed. Weather may be stored only with a permission, a known expiry and a way to enforce it on every copy (10.8), and only after a later reviewed change of the policy
   - the policy `none` for air in every city
   - the deployed server version that knows the selector `airProvider`
   - the gateway that is really in use, and the selector proven through it on the public edge, for Korea and overseas, as [item 6 of the contract](../../specs/issue-3452.md#air-selection-and-publication-rights) says. Every explicit answer repeats the request in `airSelection`, has `no-store` and never comes from a shared cache, also when it is repeated. No cached answer without the parameter has `airSelection`
   - the recorded runs for three cities and for all 62 cities, and one WebApp link opened in a browser

   **OP-API stops the sequence** when the gateway does not acknowledge the selection, accepts a malformed or repeated selector or caches an explicit answer, or when a permission to show the weather is missing. If the server version fails, stop the site's requests, return to the earlier release and routing, confirm the answers without the parameter, and start OP-API again.
3. **Baseline (SC-1).** The [baseline](../../specs/issue-3452.md#measurement-and-the-re-review-sc-1-sc-8) of 28 days for both hosts is collected and stored. A source without data is recorded as such. If the date of the activation moves, the period moves with it.
4. **Policy.** `releasePolicy` in the approved commit has `air: {}` and `storage: {}`. This release needs both empty: no page shows air quality and no answer is kept. Don't start a build with anything else.
5. **Commit.** AK names the full SHA. It is on the first-parent history of `master` and its landing CI passed.
6. **Distribution (OP-4).** §6 and [§6.1](#61-cache-policy-check-before-generated-pages-are-published) are done.
7. **Build image.** Read the published contents of `aws/codebuild/standard:7.0`. It needs Git, Node.js 22 and AWS CLI version 2. The template names the image, but nobody has inspected it. If one is missing, change the template in a reviewed pull request. Don't install tools by hand in a build.

### 10.2 Handover check of `sitemap.xml`

From the merge of this runbook version into `master`, the manual release doesn't write `sitemap.xml`. Do this check right before the first publishing build and record the result:

1. This version of the runbook is on `origin/master`.
2. No manual landing release or rollback that began under an earlier version is still open.
3. Every bundle packaged before is marked as not to be uploaded again.

Until the first build, the published sitemap stays the one of the last manual release.

### 10.3 Activation (OP-5)

Set these names in addition to those of §2, outside Git:

```bash
export SITE_STACK="<stack-name>"
export SITE_COMMIT="<approved full SHA>"
export SITE_OWNER_EMAIL="<alarm receiver>"
```

1. **Deploy the template** with the schedule off:

   ```bash
   aws cloudformation deploy --profile "$AWS_PROFILE" \
     --stack-name "$SITE_STACK" --template-file infra/landing/site-publish/stack.json \
     --capabilities CAPABILITY_IAM \
     --parameter-overrides Mode=activation ScheduleState=DISABLED \
       ApprovedCommit="$SITE_COMMIT" LandingBucket="$LANDING_BUCKET" OwnerEmail="$SITE_OWNER_EMAIL"
   ```

   Confirm the e-mail subscription.
2. **Add the lifecycle rules.** `put-bucket-lifecycle-configuration` replaces the whole configuration of the bucket. Read and save the present one first. "No configuration" is an answer of its own (`NoSuchLifecycleConfiguration`); stop at any other error. Append the rules of `landing-lifecycle.json` to the saved ones, compare the two files, then write the merged file and read it back.
3. **Simulate the role** with `aws iam simulate-principal-policy`. Expected: `s3:PutObject` is allowed for `ko/weather/seoul/index.html`, `404.html` and `sitemap.xml`. It is denied for `index.html`, `ko/compare/index.html`, `robots.txt`, `ads.txt`, `app-ads.txt`, `mobile/privacy.html` and `landing-assets/x.css`. `s3:DeleteObject` and `cloudfront:CreateInvalidation` are denied everywhere.
4. **Receive the no-success alarm.** It arrives about three hours after step 1, because no build has succeeded.
5. **Receive the failed-build alarm.** Start a build that only fails. It clones nothing and writes nothing:

   ```bash
   aws codebuild start-build --profile "$AWS_PROFILE" --project-name "$SITE_STACK" \
     --buildspec-override '{"version":"0.2","phases":{"build":{"commands":["exit 1"]}}}'
   ```

6. **Do the handover check** (10.2) and record the hashes of the protected files (§3, step 1). Also make the first full list of [§11.2](#112-protected-files-over-24-runs), because that step reads two files only.
7. **Start the first publishing build** with `aws codebuild start-build --project-name "$SITE_STACK"` and no override. Read the log and the newest `runs/` summary in the state bucket.
8. **Run the live check** from a clean checkout of the commit that the build used, because it compares the public pages with a local build. That is the approved commit here, and in rolling mode the commit in the newest summary. Have its full history and tags, then run `npm ci --ignore-scripts` and `npm run check:site-live`. It expects 156 sitemap addresses, all 62 cities, and `/404.html`:

   | Last line | Exit code | Meaning |
   | --- | --- | --- |
   | `PASSED` | 0 | Go on. `LATE` lines name pages over 90 minutes, the target. Over six hours is a failure |
   | `FAILED` | 1 | Don't go on. If a city is missing, start another build |
   | `TRIAL ONLY` | 2 | Only with `-- --trial-without <city>,<city>`. Not a pass (10.5) |

9. **Add the two error responses** ([§6.2](#62-error-responses-for-missing-pages)). The check above has just read `/404.html`.
10. **Enable the schedule**: repeat step 1 with `ScheduleState=ENABLED`. The template uses the [templated CodeBuild target](https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-targets-templated.html) of EventBridge Scheduler, `StartBuild`: its ARN is that of the project and it needs no input. The first build that the schedule starts is the proof that it works.
11. **Read the first build that the schedule started.** Its initiator is the schedule's role, not a person. Compare the hashes of step 6 again, and the full list of [§11.2](#112-protected-files-over-24-runs) after 24 successful scheduled runs in a row. When a run has changed a page, read that page at the public edge as [§6.1](#61-cache-policy-check-before-generated-pages-are-published) says: the new content has to appear without an invalidation.

If the approved commit proves unsuitable, disable the schedule and start again at step 1 with a newly approved commit. Don't change the commit under an enabled schedule.

### 10.4 Activation record and rolling mode

1. Find one build that meets all of these. Until then there is no record, no rolling mode and no promoted link:
   - It was started by the schedule and its status is `SUCCEEDED`.
   - Its log shows mode `activation` and the approved SHA. Its summary has the same commit and names all 62 cities, none of them `failed` or `absent`.
   - A live check from that commit, made after that build, ends with `PASSED`, exit code 0 and no exception. A trial never counts.
2. Write its record to the private release log, with exactly these fields. `runId` and `sourceCommit` are those of that build:

   ```json
   {"version": 1, "host": "todayweather.ai", "runId": "<UUID of the build>", "sourceCommit": "<approved full SHA>", "completedAt": "<UTC time>", "result": "SUCCEEDED"}
   ```

3. When the record is accepted, review the commits merged since the approved one. They become public with the next run.
4. Repeat step 1 of 10.3 with `Mode=rolling ScheduleState=ENABLED`. Confirm in the next build's log that it used the current `master`.

From then on, merging a change of the site sources publishes it within about an hour.

### 10.5 Trial with a missing city

If a city stays missing, AK can approve named exceptions. Then the schedule may run in mode `activation` under the same commit. Runs with a missing city still fail and send the alarm. There is no activation record, no rolling mode and no promoted link until all 62 cities are public. If the city stays missing, disable the schedule and start again with a newly approved commit.

An exception covers a missing or old page of the named city and nothing else: the address is not in the sitemap, the page answers `403` or `404`, or its data time is over six hours old. The index of its language may leave it out. Everything else stays a failure, for that city too: a redirect or another status, another type, an incomplete page or the page of another city, a missing or future data time, air quality without permission, an ad script, also one in the body of a `403` or `404`.

### 10.6 When a run fails

Read the build log first, then the summary. The summary names the outcome of each city and the keys that were written. It has no cause; the causes are in the log.

| Log line | What to do |
| --- | --- |
| `Withdraw the air first.` | Nothing was written. Follow 10.9 for the named addresses |
| `<city> failed: published-page` | The published page can't be verified. Replace it with a verified version (10.7) or withdraw it. The other cities were published |
| `<city> is absent` | Its answer is older than its page. The page stays as it is, unlinked. The next newer answer repairs it |
| `The published stylesheet has other bytes` | Nothing was written. Find out who wrote that key. Never overwrite it: change `site.css`, which gives a new address |
| `is unchanged but has a wrong type or cache header` | Not a failure. The job doesn't upload equal bytes again. Copy the object onto itself with the right headers and its `content-sha256`, with the schedule disabled |
| `The run summary was not written` | The pages may be public. Look at the state bucket and its permissions |
| `Read <key>: <error code>` for a stylesheet | Nothing was written. The job couldn't read the published stylesheet to compare it. Look at the bucket and the role's permissions |
| `Write <key>` | The upload may have reached S3 all the same. Later keys and the sitemap weren't written |

Repeat a run by starting a new build. Don't use "retry build": it repeats the old one.

**Stopping.** Set `ScheduleState=DISABLED`, then stop or wait for a running build. The pages stay public and get older. Leave the no-success alarm on.

`ScheduleState` only stops new scheduled builds. The alarm doesn't depend on it, so about three hours after the last successful build it also reports a planned stop. The last sentence under [Rollback](../../plans/issue-3452.md#rollback-and-blast-radius) in the plan says that a stop silences the alarm on purpose. The template doesn't do that. Read the sentence only as a possible separate decision by AK: during ordinary maintenance, routine messages to the receiver may pause for a limited time.

- The template has no such pause. Notifications stay on unless a procedure for a pause was approved separately.
- For an approved pause, record in the private release log who approved it, its start and end, and the check that messages arrive again. The alarm keeps running, and its history stays as it is.
- No pause is allowed while the activation is being proved (10.3), while a withdrawal is open or has failed (10.9), or while a storage deadline is pending (10.8).

### 10.7 Undo, restore and removal

- **Bad change:** revert the merge. The next run renders the pages from the reverted sources.
- **Restore an earlier version** of a generated page only with the schedule disabled and no build running or waiting. Download the version and its metadata, and check it with the policy of the current `master`:

  ```bash
  npm run check:site-copies -- restore ko/weather/seoul/index.html <file> <content-sha256>
  ```

  Upload it only after `ALLOWED`, with its original type, cache header and `content-sha256`. The check refuses other bytes, keys the job doesn't own, and air quality without a permission today. It doesn't judge the age: the next run accepts an answer from the time of the restored page on. Note the date and the keys for the readiness record of SC-8.
- **Remove a page or city:** change the sources, wait for a successful run, then delete the object with AK's approval. The job deletes nothing.

### 10.8 Storage limit of private weather

This applies as soon as `releasePolicy.storage` has an entry. The bucket's own expiry rule covers `runs/` only, never `answers/`.

1. Know the deadline of every copy: `fetchedAt` plus `maxHours`, or the end of the permission if that is earlier. A failed run, a removed city or a stopped schedule doesn't move it.
2. List all four places: current objects, kept versions, backups and recovery copies. Record an empty list where there is nothing. Put `complete: false` if a page of a listing is missing.
3. Remove what is due, note the time, and list all four places again **before the deadline**.
4. Judge the record:

   ```bash
   npm run check:site-copies -- storage <evidence.json>
   ```

   ```json
   {
     "inventory": {"listedAt": "2026-09-24T01:00:00Z", "complete": true, "places": {
       "current": [{"key": "answers/seoul.json", "source": "KMA", "fetchedAt": "2026-09-24T00:00:00Z"}], "versions": [], "backups": [], "recovery": []}},
     "removals": [{"place": "current", "key": "answers/seoul.json", "source": "KMA", "fetchedAt": "2026-09-24T00:00:00Z", "removedAt": "2026-09-24T05:00:00Z"}],
     "confirmation": {"listedAt": "2026-09-24T05:30:00Z", "complete": true, "places": {"current": [], "versions": [], "backups": [], "recovery": []}}
   }
   ```

   `PENDING` names copies that are still permitted. A removal without a complete listing by the deadline counts as missed. Records that contradict each other fail too, such as two sources for one copy, a removal before the inventory that lists it or one after the confirmation. If a copy was removed after the confirmation, list all four places again. Correct them from the original listings, never to fit. Keep the file in the private log; it has no weather in it.
5. If the evidence can't be given in time, stop the job, store nothing more from that source and keep the case open until every copy is gone.

### 10.9 Withdrawing air

No page shows air quality today. Follow this before a source is changed, before the credit, link or notices of its permission change, before the permission ends, and at once after an unexpected withdrawal. A run that finds air it may not show, or air with an earlier credit, link or notice, stops before its first request.

Weather that loses its permission follows the same steps. Replace a page only with weather that is still permitted, and withdraw it when there is none. Private answers follow 10.8.

1. **Stop the writer.** Disable the schedule, let a running build end, and confirm that no build, manual release or restore is open. Leave the no-success alarm on.
2. **List what is affected**: every published city address in all seven languages, also of cities that left the list, with kept versions, caches and recovery copies. An object whose source can't be verified counts.
3. **Make the direct addresses safe.** If the city, guide or help index of the Korean site goes away, first release the marketing pages without links (§5 or §9), and mark the activation record as withdrawn in the private log. This order is for a planned withdrawal. If a permission ended unexpectedly, remove the affected content at once, without waiting for a release of either host. [§11.3](#113-withdrawal-of-a-linked-index) covers both hosts. Replace each page with a checked one without air, or withdraw the object. The job's role can't delete.
4. **Repair discovery.** Take withdrawn addresses out of the city index and the sitemap, invalidate them, and remove kept versions and recovery copies as far as the permission requires. Mark any that remain as not restorable.
5. **Verify on the public edge.** Open every affected address. It shows weather without air or answers like a missing page. The index and the sitemap name no withdrawn address, and no version that may be restored has the withdrawn content.
6. **Resume** only when the changed policy is on `master` and step 5 passed for every address. Otherwise the schedule stays off.

---

## 11. Launch checklist

This is the order from the merge to the re-review request of [#3460](https://github.com/WizardFactory/TodayWeather/issues/3460). The linked sections have the commands. Copy the tables to the private release log and fill them in there with revision, time, result and the state to return to. No row here is a result.

- Each step needs AK's approval when it is taken. The merge approves none of them.
- Up to the accepted activation record, stop at the first row that isn't met. A missing entry counts as not met.
- After that record, rolling mode, OP-6 and OP-7 don't wait for each other. An unmet one holds only itself and the readiness record, which needs all three.

| Step | Go on only when | Way back |
| --- | --- | --- |
| INT-F ([10.1](#101-before-the-first-build), item 1) | AK merged it into `master`, and the release checks of that commit passed | Revert it in a reviewed pull request |
| OP-API ([10.1](#101-before-the-first-build), item 2) | Every row of [11.1](#111-weather-rights-and-kept-copies) has a decision, the selector is proven on the public edge, and the runs for three and for all 62 cities are recorded | The earlier server release and routing, as item 2 says |
| Baseline (SC-1) | The [28 days before the activation](monetization.md#search-and-visit-measurement-3452) are stored for both hosts, with the KST and the PT dates. A later activation moves the period | Collect it again before the schedule is enabled |
| OP-4 ([§6](#6-cloudfront-function-and-behavior-updates-when-routing-changes)) | Function, headers policy and [cache policy](#61-cache-policy-check-before-generated-pages-are-published) are read back for every behavior concerned | Saved configuration and the earlier function ([§9](#9-rollback-procedure)) |
| OP-5 preparation ([10.1](#101-before-the-first-build), items 4 to 7, and [10.3](#103-activation-op-5), steps 1 to 6) | The schedule is off, the approved commit is on the first-parent line of `master`, the role is simulated, both alarms arrived, and the handover check and the first list of [11.2](#112-protected-files-over-24-runs) are done | Leave the schedule off and the alarms on |
| OP-5 first build ([10.3](#103-activation-op-5), steps 7 to 9) | The live check ends with `PASSED` for all 62 cities. `/404.html` answers `200` before the [error responses](#62-error-responses-for-missing-pages) are added, and a missing address answers `404` after | Saved distribution configuration ([§9](#9-rollback-procedure)) and earlier page versions ([10.7](#107-undo-restore-and-removal)) |
| OP-5 schedule ([10.3](#103-activation-op-5), steps 10 and 11, and [10.4](#104-activation-record-and-rolling-mode), items 1 and 2) | A build that the schedule started succeeded with all 62 cities, a later live check passed, and the activation record is accepted | Disable the schedule and start again with a newly approved commit |
| OP-5 rolling mode ([10.4](#104-activation-record-and-rolling-mode), items 3 and 4) | The commits merged since the approved one are reviewed, and the next build used the current `master` | For a bad merge, revert it ([10.7](#107-undo-restore-and-removal)). To stop publishing, disable the schedule ([10.6](#106-when-a-run-fails)). That corrects no page. To return to a fixed commit, disable the schedule, let a running build end and start again at step 1 of [10.3](#103-activation-op-5) with a newly approved commit |
| OP-6 ([§2](#2-operator-inputs-and-prerequisites) to [§8](#8-post-deploy-live-verification), `linked`) | The activation record is accepted and still the current one. The [link-free package](#1-versioning-and-release-scope) is approved and its recovery rehearsed. The digests are approved, and all three pages answer when packaging, before the upload and after it | [§9](#9-rollback-procedure) or the link-free package |
| OP-7 ([WebApp release checks](../../infra/web/static/README.md#release-checks)) | The activation record is accepted. The public WebApp shows its link without JavaScript, the link opens the Korean city index, and the live smoke passes. A read needs no artifact. Upload only if the public version needs it. A linked upload also needs an approved [artifact without the link](../../infra/web/static/README.md#artifacts-that-link-to-todayweatherai) with its proof and a rehearsed recovery | A read changes nothing. If the link fails, repair the page or release the artifact without the link |
| Readiness record ([entries](monetization.md#readiness-record-for-the-re-review-3460)) | Every entry of its first table is met, and the record is merged | It stays open |
| OP-8 | The conditions [before OP-8](../../plans/issue-3452.md#owner-operations-ak) are met, and AK approves the request | No step to undo it is planned. Record the answer |

**OP-6 and OP-7** can each start once all 62 cities are public, a scheduled build has succeeded and its activation record is accepted. Neither waits for the other or for the rolling mode, whose check stays the last step of OP-5. Without the link-free package or artifact, the promotion concerned doesn't start. Its absence holds no earlier step and not the other promotion.

**Trial with a missing city.** An approved exception ([10.5](#105-trial-with-a-missing-city)) lets the schedule run in mode `activation` under the same commit and nothing more. It covers only a missing or old page of the named city. Runs without that city still fail. There is no activation record, no rolling mode, no linked release of the marketing pages or the WebApp, no readiness record and no request.

**Activation record.** The tools can't see that a record is superseded or withdrawn. Before each promotion, the approver compares it with the newest one in the private log and refuses such a record.

**First publication.** Save its evidence with the first publishing build, also when that build is partial or fails: the log, the run summary and the time of the first public read. The summary lists confirmed writes only, can be missing and expires after 35 days. A write that timed out may still have landed. This is evidence for the [baseline](monetization.md#readiness-record-for-the-re-review-3460) and no condition of a step.

**Ads stay off** through the whole list. Only Google's approval opens O2 and O3 of the [owner operations for ads](../../plans/issue-3277.md#owner-operations-ak).

To take back the whole launch, follow the order in the [plan](../../plans/issue-3452.md#rollback-and-blast-radius).

### 11.1 Weather rights and kept copies

Decide each source on its own ([rules](../../specs/issue-3452.md#air-selection-and-publication-rights)). An app that already shows the data is no permission for these pages. The fields that a page can show are `PublicWeather` in [`weather.ts`](../../landing/site/cities/weather.ts). Keep private agreements out of Git.

| Source | Credit and notice on the page | Decision and date | Permitted fields | Link to the terms or approval |
| --- | --- | --- | --- | --- |
| KMA API observations and forecasts | `기상청 (KMA)`, linked to `https://www.weather.go.kr/` | | | |
| KMA corrections from [scraped pages](../../server/lib/kmaScraper.js) | The same credit | | | |
| Visual Crossing, overseas | `Weather Data Provided by Visual Crossing`, linked to `https://www.visualcrossing.com/`, and the notice that the page doesn't show official weather warnings | | | |

- If a source, a field, the credit or a notice isn't permitted as shown, the pages concerned are held.
- A scraped correction without permission is left out where it originates, on the server. If its origin can't be established, the pages that may have it are held.
- Holding any city also holds the activation, because it needs all 62.
- **Air.** The site asks for `airProvider=none` in every city and shows no air. No other air source takes its place. That needs a later reviewed change with its own approval.

Decide separately whether weather may be kept. "Not stored" is a complete decision and the one of this release (`storage: {}`). Otherwise fill in a limit, a deadline and evidence for the current objects, kept versions, backups and recovery copies ([10.8](#108-storage-limit-of-private-weather)). Without evidence for a deadline, stop.

| Weather kept from | Decision and date | Limit and deadline of each copy | Evidence for each of the four places |
| --- | --- | --- | --- |
| KMA | | | |
| Visual Crossing | | | |

### 11.2 Protected files over 24 runs

This list shows that the hourly job leaves the files of other owners alone. Make it before the first publishing build and again after 24 successful scheduled runs in a row.

1. List the landing bucket completely and take `app-ads.txt`, `ads.txt`, `index.html` and every object under `mobile/`.
2. Download the current object of each name and record the SHA-256 of its bytes. An `ETag` or other metadata is no substitute, and neither is a sample.
3. Compare the two lists. They pass only with the same names and the same hashes. An incomplete listing, an unreadable object, or a missing, new or changed file fails.

A failed scheduled run restarts the count. A manual release or restore, or an approved change of one of these files, ends the window. Then make a new first list and count from zero. OP-6 always does this, because it changes `index.html` on purpose.

### 11.3 Withdrawal of a linked index

This adds to [10.9](#109-withdrawing-air). The marketing pages link to the Korean city, guide and help index. Of these, the WebApp links only to the city index. If the Korean city index goes away, treat both hosts, each while its public version has the link.

- **Planned.** Release the marketing pages without links first, as 10.9 says, and the WebApp with its [artifact without the link](../../infra/web/static/README.md#artifacts-that-link-to-todayweatherai). If the permission ends before both are done, go on as for an unexpected withdrawal.
- **Unexpected.** Remove the affected content at once and wait for neither host. Mark the activation record as withdrawn. The releases without links follow.
- Every removal and every release keeps its own approval and checks. Neither release needs an activation record or a working index. The no-success alarm stays on.
- If no approved package or artifact without the links is ready, AK decides about that host. The removal of content whose permission ended doesn't wait for that decision.
- The withdrawn record holds OP-6, OP-7 and the readiness record until a new one is accepted.
