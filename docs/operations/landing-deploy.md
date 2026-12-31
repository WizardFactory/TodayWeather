# `todayweather.ai` Landing Page Deployment Runbook

Inputs: [Landing specification](../../specs/landing.md) · [Landing README](../../landing/README.md) · [Edge routing function](../../infra/landing/route-request.js) · [Target-specific GitHub Releases](github-releases.md) · [WebApp ads.txt](monetization.md#webapp-ads-3277).

This runbook covers routine production deployments and rollbacks for the static brand landing site at `https://todayweather.ai/`. It replaces ad-hoc CLI notes until the automated uploader in [plans/landing.md](../../plans/landing.md) (`LP-01` / `LP-06`) ships.

---

## 1. Versioning and Release Scope

- **No GitHub Release or Git tag:** `landing` is not a release scope in [github-releases.md](github-releases.md). Do not create a Git tag or GitHub Release for landing deployments.
- **Immutable release identifier:** Use the 12-character commit SHA from clean `origin/master` (`RELEASE_SHA=$(git rev-parse --short=12 origin/master)`) as the immutable asset prefix `/landing-assets/${RELEASE_SHA}/`.
- **Content-hashed CSS and JS:** Hash the packaged CSS (`landing-<sha256[:12]>.css`) and analytics script (`landing-analytics-<sha256[:12]>.js`) inside `/landing-assets/${RELEASE_SHA}/` so browsers and CDNs can cache them immutably for one year.
- **Co-located protected paths (never modify or delete):**
  - `/app-ads.txt` (owned by store release procedure)
  - `/ads.txt` (owned by [monetization.md](monetization.md#webapp-ads-3277))
  - `/mobile/*` (owned by policy upload workflow)
  - `/naver<token>.html` at the bucket root (Naver Search Advisor ownership file, uploaded 2026-12-13 for #3453; the exact name is in the operator's record). Releases and cleanups never emit, rewrite or delete it.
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
export LANDING_BACKUP_DIR="/tmp/tw-landing-backup-$(date -u +%Y%m%dT%H%M%SZ)"
```

Before starting:

1. Verify the target commit is merged on `origin/master` with green `Landing page/verify` CI.
2. Export a clean tree from the exact `origin/master` commit (never deploy from a dirty working tree, and use a fresh per-run directory so deleted files from previous deploys cannot linger):
   ```bash
   git fetch origin master
   export FULL_SHA="$(git rev-parse origin/master)"
   export RELEASE_SHA="${FULL_SHA:0:12}"
   export LANDING_DEPLOY_DIR="$(mktemp -d "/tmp/tw-landing-deploy-${RELEASE_SHA}-XXXXXX")"
   mkdir -p "$LANDING_DEPLOY_DIR/src" "$LANDING_DEPLOY_DIR/dist" "$LANDING_BACKUP_DIR"
   git archive "$FULL_SHA" | tar -x -C "$LANDING_DEPLOY_DIR/src"
   ```
3. Run offline checks on the clean export:
   ```bash
   cd "$LANDING_DEPLOY_DIR/src"
   npm run test:landing
   ```

---

## 3. Read-Only Preflight and Rollback Backup

Run read-only AWS commands to verify ownership, versioning, cache behaviors, and current rollback targets before any write:

```bash
# 1. Confirm S3 bucket versioning is Enabled
aws s3api get-bucket-versioning \
  --profile "$AWS_PROFILE" --bucket "$LANDING_BUCKET"

# 2. Record current mutable S3 object VersionIds / ETags for rollback
#    (include any changed landing/root/ files such as robots.txt, favicon.ico, or apple-touch-icon.png)
for key in index.html ko/compare/index.html ko/widget/index.html; do
  if out="$(aws s3api head-object --profile "$AWS_PROFILE" --bucket "$LANDING_BUCKET" --key "$key" 2>&1)"; then
    printf '%s\n' "$out" > "$LANDING_BACKUP_DIR/head-${key//\//_}.json"
  elif printf '%s' "$out" | grep -qE '\(404\)|Not Found|NoSuchKey'; then
    echo "ABSENT: $key"
  else
    printf 'ERROR checking %s: %s\n' "$key" "$out" >&2
    exit 1
  fi
done

# 3. Record live protected-path hashes
curl -fsS https://todayweather.ai/app-ads.txt | shasum -a 256 | tee "$LANDING_BACKUP_DIR/app-ads.sha256"
curl -fsS https://todayweather.ai/ads.txt | shasum -a 256 | tee "$LANDING_BACKUP_DIR/ads.sha256"

# 4. Back up live CloudFront DistributionConfig and ETag
aws cloudfront get-distribution-config \
  --profile "$AWS_PROFILE" --id "$LANDING_DISTRIBUTION" \
  > "$LANDING_BACKUP_DIR/distribution-config.json"
```

Verify in `$LANDING_BACKUP_DIR/distribution-config.json`:

- Alias includes `todayweather.ai`, `DefaultRootObject` is `index.html`, no custom error response has response code `200` (unknown paths must stay errors; the two `404` responses of [§6.2](#62-error-responses-for-missing-pages) are allowed), and origin uses OAC with empty `OriginPath`.
- **Response Headers Policy separation:** `DefaultCacheBehavior` (`*`) uses the non-GA4 `todayweather-ai-security-headers` policy (protecting `/app-ads.txt`, `/ads.txt`, `/mobile/*`). The behaviors that serve the marketing pages (`/`, `/index.html`, `/ko/*`) must use the consented GA4 policy (`todayweather-landing-consented-ga4-v1`) so CSP permits `https://www.googletagmanager.com` and `https://*.google-analytics.com` after explicit opt-in.

---

## 4. Build and Package Bundle

Generate design tokens and build `$LANDING_DEPLOY_DIR/dist/`:

```bash
cd "$LANDING_DEPLOY_DIR/src"
node packages/design-tokens/generate.mjs

python3 - <<'EOF'
import hashlib, os, re, shutil, subprocess
from pathlib import Path

release = os.environ["RELEASE_SHA"]
ga_id = os.environ["LANDING_GA_ID"]
deploy_dir = Path(os.environ["LANDING_DEPLOY_DIR"])
src = deploy_dir / "src"
dist = deploy_dir / "dist"
assets_dist = dist / "landing-assets" / release
assets_dist.mkdir(parents=True, exist_ok=True)

# 1. Tokens stylesheet
shutil.copy2(src / "packages/design-tokens/generated/tokens.css", assets_dist / "tokens.css")

# 2. Landing stylesheet (sibling font URL + content hash)
css_raw = (src / "landing/landing.css").read_text("utf-8")
assert 'url("assets/landing-sans.woff2")' in css_raw
css_bytes = css_raw.replace('url("assets/landing-sans.woff2")', 'url("landing-sans.woff2")').encode("utf-8")
css_name = f"landing-{hashlib.sha256(css_bytes).hexdigest()[:12]}.css"
(assets_dist / css_name).write_bytes(css_bytes)

# 3. Analytics script (content hash)
js_bytes = (src / "landing/assets/landing-analytics.js").read_bytes()
js_name = f"landing-analytics-{hashlib.sha256(js_bytes).hexdigest()[:12]}.js"
(assets_dist / js_name).write_bytes(js_bytes)

# 4. Remaining static assets (fonts, OFL license, icons, QR, WebP captures)
for item in sorted((src / "landing/assets").iterdir()):
    if item.name != "landing-analytics.js":
        shutil.copy2(item, assets_dist / item.name)

# 5. Render HTML documents with LANDING_GA_ID
prefix = f"/landing-assets/{release}/"
pages = [
    ("landing/ko/index.html", "index.html"),
    ("landing/ko/compare/index.html", "ko/compare/index.html"),
    ("landing/ko/widget/index.html", "ko/widget/index.html"),
]
for src_rel, dst_rel in pages:
    html = (src / src_rel).read_text("utf-8")
    html = re.sub(r'(?:\.\./)+packages/design-tokens/generated/tokens\.css', prefix + "tokens.css", html)
    html = re.sub(r'(?:\.\./)+landing\.css', prefix + css_name, html)
    html = re.sub(r'(?:\.\./)+assets/', prefix, html)
    assert "../" not in html, f"Unrewritten relative path in {src_rel}"
    rendered = subprocess.check_output(
        ["node", "landing/src/analytics/render.mjs"],
        input=html, text=True, env={**os.environ, "LANDING_GA_ID": ga_id},
    )
    assert prefix + "landing-analytics.js" in rendered
    final_html = rendered.replace(prefix + "landing-analytics.js", prefix + js_name)
    assert "<!-- landing-" not in final_html
    for ref in sorted(set(re.findall(rf"{re.escape(prefix)}[^\"'\s)]+", final_html))):
        assert (dist / ref.lstrip("/")).is_file(), f"Missing asset {ref}"
    out = dist / dst_rel
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(final_html, "utf-8")
    print(f"PACKAGED {dst_rel}: {len(final_html)} chars")

print(f"CSS={css_name} JS={js_name}")
EOF
```

If `og/*.png`, `favicon.ico`, `apple-touch-icon.png`, or `robots.txt` changed in `landing/root/`, include them in the allowlisted upload list with their respective cache headers (`public, max-age=86400` for icons/OG, `public, max-age=3600` for `robots.txt`). `sitemap.xml` and the generated pages are not part of the bundle: the hourly job is their one writer ([§10](#10-hourly-publication-of-the-generated-pages)).

---

## 5. Upload Order (S3)

Upload immutable assets **before** HTML documents that reference them, and **never delete objects**:

1. **Immutable assets (`/landing-assets/${RELEASE_SHA}/*`)**:
   - `Cache-Control: public, max-age=31536000, immutable`
   - Exact `Content-Type` (`text/css; charset=utf-8`, `text/javascript; charset=utf-8`, `font/woff2`, `text/plain; charset=utf-8`, `image/png`, `image/webp`, `image/svg+xml`).
2. **Mutable HTML documents (`ko/compare/index.html`, `ko/widget/index.html`, `index.html`)**:
   - `Cache-Control: public, max-age=0, must-revalidate`
   - `Content-Type: text/html; charset=utf-8`
   - Record every returned `VersionId` and `ETag`.

The manual release never uploads `sitemap.xml`, `404.html`, `site-assets/*` or a page under `/{lang}/weather|guide|help|about|updates/`. A bundle packaged under an earlier version of this runbook has a `sitemap.xml`: don't upload that bundle again, package a new one.

Never run `aws s3 sync --delete` against `$LANDING_BUCKET`.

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

Invalidate only changed mutable URLs and rewritten S3 index keys (include any changed root files such as `/robots.txt` or `/favicon.ico`, and never invalidate `/landing-assets/*` or untouched protected paths):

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

Confirm every item against `https://todayweather.ai/`:

1. **HTTP status & headers**:
   - `200` on `/`, `/ko/compare/`, `/ko/widget/` — each references `/landing-assets/${RELEASE_SHA}/`, carries `data-measurement-id="$LANDING_GA_ID"`, and returns the GA4 CSP header (`googletagmanager.com`, `google-analytics.com`) plus HSTS and `X-Frame-Options: DENY`.
   - `200` on `/sitemap.xml`, with the three marketing addresses in it. Read it only. A wrong sitemap is a problem of the hourly job (§10), not something to fix with an upload.
   - `301` on `/ko/compare?...` and `/ko/widget?...` redirecting to trailing-slash URLs while preserving all query parameters.
   - An error (not `200`) on `/ko/no-such-page/` and `/ko/`: `403` before the error responses of §6.2 exist, `404` with the not-found page after.
2. **Protected-path integrity**:
   - `200` on `/app-ads.txt` and `/ads.txt` with SHA-256 identical to `$LANDING_BACKUP_DIR/app-ads.sha256` and `ads.sha256`.
   - `200` on `/mobile/privacy.html`, `/mobile/terms.html`, `/mobile/support.html`.
3. **Browser smoke (without polluting live GA4)**:
   - Open `/`, `/ko/compare/`, and `/ko/widget/` at mobile (`360×800`) and desktop (`1280×800`).
   - Confirm zero CSP/console errors, zero failed assets, zero requests to `todayweather.wizardfactory.net`, zero horizontal overflow, hero CTA visible above the fold, and zero requests to Google before consent.
   - Stub `https://www.googletagmanager.com/**` locally, click Accept on `/ko/compare/` and `/ko/widget/` with campaign UTM parameters + `gclid=testdrop`, and confirm `page_location` keeps allowlisted UTMs and drops `gclid`/unlisted parameters; then click Withdraw and verify measurement stops cleanly.
4. Record the deployed commit SHA, new S3 `VersionId`s, CloudFront invalidation ID, and verification results on the tracking issue (without exposing private account/bucket/distribution IDs).

---

## 9. Rollback Procedure

Keep prior `/landing-assets/<previous-sha>/` objects in S3 so rollback is fast and lossless:

1. **Restore mutable S3 objects** from the recorded pre-deploy `VersionId`s in `$LANDING_BACKUP_DIR`:
   ```bash
   aws s3api copy-object \
     --profile "$AWS_PROFILE" \
     --bucket "$LANDING_BUCKET" \
     --copy-source "${LANDING_BUCKET}/index.html?versionId=<PREVIOUS_INDEX_VERSION_ID>" \
     --key "index.html" \
     --metadata-directive COPY
   ```
   Leave `sitemap.xml` as the hourly job wrote it, also when the earlier release still had one. Repeat for any other previously existing mutable keys that were updated (including sub-page HTML or root files such as `robots.txt`). For newly added sub-page keys that did not exist before the rollout, delete only their new object keys (or remove their route from `route-request.js`) after restoring CloudFront config.
2. **Restore CloudFront configuration (if modified)**:
   - Fetch the current `ETag` and extract the inner `.DistributionConfig` object from the saved `get-distribution-config` wrapper before calling `update-distribution` (passing the full wrapper fails parameter validation because of the top-level `ETag` and `DistributionConfig` keys):
     ```bash
     CURRENT_ETAG="$(aws cloudfront get-distribution-config \
       --profile "$AWS_PROFILE" --id "$LANDING_DISTRIBUTION" \
       --query 'ETag' --output text)"
     python3 -c 'import json, sys; print(json.dumps(json.load(sys.stdin)["DistributionConfig"]))' \
       < "$LANDING_BACKUP_DIR/distribution-config.json" \
       > "$LANDING_BACKUP_DIR/distribution-config-only.json"
     aws cloudfront update-distribution \
       --profile "$AWS_PROFILE" \
       --id "$LANDING_DISTRIBUTION" \
       --if-match "$CURRENT_ETAG" \
       --distribution-config "file://$LANDING_BACKUP_DIR/distribution-config-only.json"
     ```
   - If `route-request.js` was updated in place, restore the prior repository version and re-publish `$LANDING_FN_NAME`.
   - Wait for `aws cloudfront wait distribution-deployed`.
3. **Invalidate** the same mutable paths (`/`, `/index.html`, and affected sub-page paths) and re-verify live HTTP responses and protected-path hashes.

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
   - the permission to show the weather of each source, KMA and Visual Crossing, on public pages. Without it, the pages that need the source are held. The activation needs all 62 cities, so it waits too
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

6. **Do the handover check** (10.2) and record the hashes of the protected files (§3, step 3).
7. **Start the first publishing build** with `aws codebuild start-build --project-name "$SITE_STACK"` and no override. Read the log and the newest `runs/` summary in the state bucket.
8. **Run the live check** from a clean checkout of the commit that the build used, because it compares the public pages with a local build. That is the approved commit here, and in rolling mode the commit in the newest summary. Have its full history and tags, then run `npm ci --ignore-scripts` and `npm run check:site-live`. It expects 156 sitemap addresses, all 62 cities, and `/404.html`:

   | Last line | Exit code | Meaning |
   | --- | --- | --- |
   | `PASSED` | 0 | Go on. `LATE` lines name pages over 90 minutes, the target. Over six hours is a failure |
   | `FAILED` | 1 | Don't go on. If a city is missing, start another build |
   | `TRIAL ONLY` | 2 | Only with `-- --trial-without <city>,<city>`. Not a pass (10.5) |

9. **Add the two error responses** ([§6.2](#62-error-responses-for-missing-pages)). The check above has just read `/404.html`.
10. **Enable the schedule**: repeat step 1 with `ScheduleState=ENABLED`. The template uses the [templated CodeBuild target](https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-targets-templated.html) of EventBridge Scheduler, `StartBuild`: its ARN is that of the project and it needs no input. The first build that the schedule starts is the proof that it works.
11. **Read the first build that the schedule started.** Its initiator is the schedule's role, not a person. Compare the hashes of step 6 again, and once more after 24 runs.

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
3. **Make the direct addresses safe.** Replace each page with a checked one without air, or withdraw the object. The job's role can't delete.
4. **Repair discovery.** Take withdrawn addresses out of the city index and the sitemap, invalidate them, and remove kept versions and recovery copies as far as the permission requires. Mark any that remain as not restorable.
5. **Verify on the public edge.** Open every affected address. It shows weather without air or answers like a missing page. The index and the sitemap name no withdrawn address, and no version that may be restored has the withdrawn content.
6. **Resume** only when the changed policy is on `master` and step 5 passed for every address. Otherwise the schedule stays off.
