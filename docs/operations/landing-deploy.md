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
for key in index.html ko/compare/index.html ko/widget/index.html sitemap.xml; do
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

# 6. Sitemap
shutil.copy2(src / "landing/root/sitemap.xml", dist / "sitemap.xml")
print(f"CSS={css_name} JS={js_name}")
EOF
```

If `og/*.png`, `favicon.ico`, `apple-touch-icon.png`, or `robots.txt` changed in `landing/root/`, include them in the allowlisted upload list with their respective cache headers (`public, max-age=86400` for icons/OG, `public, max-age=3600` for `robots.txt`/`sitemap.xml`).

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
3. **Root metadata (`sitemap.xml`)**:
   - `Cache-Control: public, max-age=3600`
   - `Content-Type: application/xml; charset=utf-8`
   - Record returned `VersionId` and `ETag`.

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
3. This is a check of the policy, not of today's objects. Until the job takes over `sitemap.xml`, the manual release still uploads it with `public, max-age=3600` (§5).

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
  --paths "/" "/index.html" "/sitemap.xml" \
          "/ko/compare/" "/ko/compare/index.html" \
          "/ko/widget/" "/ko/widget/index.html"
```

---

## 8. Post-Deploy Live Verification

Confirm every item against `https://todayweather.ai/`:

1. **HTTP status & headers**:
   - `200` on `/`, `/ko/compare/`, `/ko/widget/` — each references `/landing-assets/${RELEASE_SHA}/`, carries `data-measurement-id="$LANDING_GA_ID"`, and returns the GA4 CSP header (`googletagmanager.com`, `google-analytics.com`) plus HSTS and `X-Frame-Options: DENY`.
   - `200` on `/sitemap.xml` listing all published canonical URLs.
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
   Repeat for `sitemap.xml` and any other previously existing mutable keys that were updated (including sub-page HTML or root files such as `robots.txt`). For newly added sub-page keys that did not exist before the rollout, delete only their new object keys (or remove their route from `route-request.js`) after restoring CloudFront config.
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
3. **Invalidate** the same mutable paths (`/`, `/index.html`, `/sitemap.xml`, and affected sub-page paths) and re-verify live HTTP responses and protected-path hashes.
