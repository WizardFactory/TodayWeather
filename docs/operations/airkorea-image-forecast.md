# AirKorea image hourly forecasts (#2756, #3384)

## Status and supported input

On 2026-10-15 (`#2756`), read-only gather inspection found an active worker
repeatedly rejecting `820×820` images against its private `820×830` setting.
On 2026-12-01/05 KST (`#3384`), AirKorea transitioned the NIER 09km PM10/PM2P5
`2days.ani.gif` canvas from `820×820` to `608×772` with a horizontal 4-segment
continuous gradient legend and NIER Lambert Conformal Conic map projection
(`2026-11-30 23시 발표` remained `820×820`; `2026-12-01 17시 발표` onwards are
`608×772`). See [initial #2756 evidence](../evidence/tasks/issue-2756/verification.md),
[variable-frame #2756 characterization](../evidence/tasks/issue-2756/variable-frames.md)
and [#3384 characterization](../evidence/tasks/issue-3384/characterization.md).
The `#3384` update has isolated unit/integration tests, 7 local-GIF manifests
replayed across all three canvas sizes (`608×772`, `820×820`, `820×830`),
unified JSON-driven validation/extraction across all three tracked seed JSON
profiles and dynamic S3/local profiles, a 24-run live 3-provider Vision LLM
calibration harness across all four test layouts, and verified live S3 seed
upload + readback decode parity on `tw-server2-141248341265-apne2`; live
production deployment and gather-host verification are not claimed yet.

The decoder defaults to the characterized `608×772` geometry in
`server/config/config.js`, loads canonical v1 JSON seed profiles under
`server/data/airkorea-layouts/` (`608x772-ANY.json`, `820x820-ANY.json`,
`820x830-ANY.json`) through one unified deterministic validator/extractor
([`airkoreaImageLayout.js`](../../server/lib/airkoreaImageLayout.js) +
[`airkoreaLayoutRefiner.js`](../../server/lib/airkoreaLayoutRefiner.js))
supporting both `continuous` LUTs and `discrete` bands, automatically matches
all three characterized layouts unless explicitly locked via
`AIRKOREA_KOREA_IMAGE_SIZE_*` (or non-default hardcoded `size`), checks durable
JSON storage via [`airkoreaLayoutStore.js`](../../server/lib/airkoreaLayoutStore.js)
(memory TTL + optional S3 + atomic local disk cache), and adds a fail-closed
Vision LLM + deterministic pixel/coastline auto-calibrator for unseen future
dimensions (`AirKoreaLayoutProfile` schema v1 in
[the profile schema](../reference/airkorea-layout-profile.schema.json)).
All paths take the frame count dynamically from each decoded pollutant GIF as a
positive integer, without fixing 48 or sharing counts between pollutants, and
validate every decoded frame before station writes.

Image paths must use the characterized six-hour cycle schedule (`05`, `11`, `17`,
`23`), with matching directory and AQF model dates and the expected pollutant
(`PM10` vs `PM2P5`). The first frame starts one hour after the path's cycle in
KST; each later frame advances one hour. UTC calendar arithmetic carries KST
wall-clock fields across day, month and year boundaries, independently of the
host timezone. Original publication time does not replace this image-derived
start.

Actual `608×772` inputs characterized on 2026-12-08 UTC have the following
observed ranges (descriptive observations, not a fixed cycle-to-count table):

| Image date / cycle | Canvas | Frames per pollutant | First → last label (KST) |
| --- | --- | --- | --- |
| `2026-12-01 / 17` | `608×772` | 54 | `12-01 18:00` → `12-03 23:00` |
| `2026-12-08 / 05` | `608×772` | 42 | `12-08 06:00` → `12-09 23:00` |
| `2026-12-08 / 11` | `608×772` | 36 | `12-08 12:00` → `12-09 23:00` |
| `2026-12-08 / 17` | `608×772` | 54 | `12-08 18:00` → `12-10 23:00` |
| `2026-12-08 / 23` | `608×772` | 48 | `12-09 00:00` → `12-10 23:00` |

### Decoding rules by layout profile

- **Unified JSON decoder (`608×772`, `820×820`, `820×830` canonical seeds):**
  All three characterized sizes are defined declaratively in canonical `schemaVersion: 1` seed JSON files (`server/data/airkorea-layouts/608x772-ANY.json`, `820x820-ANY.json`, `820x830-ANY.json`) and executed by ONE shared validator/extractor (`validate()` -> `refiner.validateAndExtractDynamicProfile()`, `station()` -> `stationFromProfile()`):
  - **`608×772-ANY.json` (`continuous` LUT + `bandSampling: horizontal_5row`):** Every frame's horizontal legend (`x=354..567`, 5-row vertical average `y=718..722` absorbing Floyd-Steinberg dithering) and white margins (`y=711, 729`) are checked for valid 0–255 channels, opacity, per-segment flat-run limits, and the Blue → Green → Yellow → Red gradient curve (`L∞ <= 10`, consecutive same-grade LUT segment projection via `matchLutColor`). Default geometry projects via NIER 09km Lambert Conformal Conic (`slat1=30°N`, `slat2=60°N`, `olon=126°E`, RMSE `1.16 px` across 15 landmarks); `MAP_*`-only overrides rescale LCC linearly, while explicit `COORDI_*` overrides fall back to rectangular interpolation (one-time parser warning). Excludes legend box (`338..589 × 679..752`), isolates dark overlays/1-px halos (`max(RGB) < 155 && L∞ > 20`), and samples closest clean Chebyshev ring (`r=0..6`) lower-median (`INVALID_STATION_COORDINATE` outside map bounds).
  - **`820×820-ANY.json` (`discrete` 36 bands, `#2756`):** Validates 36 vertical discrete bands (`x=680`, spacing-derived non-overlapping neighborhoods, `values` per pollutant), samples `r <= 3`, and stores quantized lower thresholds.
  - **`820×830-ANY.json` (`discrete` 37 bands, 2017 historical):** Validates 37 vertical discrete bands (`x=678..695`, `dy=-3..3`, pre-2018 PM2.5 `[0, 15, 50, 100, 200]` thresholds restricted to images before `2018-03-27 00:00 KST`), samples `r <= 3`, and decodes within `map: 77..663 x 80..798`.
- **Dynamic S3 / local / Vision LLM JSON profile (`unsupported-canvas` & same-size redesign, unlocked only):**
  - On unlocked collection, [`airkoreaLayoutStore.js`](../../server/lib/airkoreaLayoutStore.js) resolves profiles in order: process memory TTL cache (`AIRKOREA_LAYOUT_S3_CACHE_TTL_MS`, default `300000` ms; entries record their originating S3 key and request epoch so `-ANY` fallbacks or delayed `404`s cannot overwrite or evict a newer stream-specific entry or newer GET hit) -> optional AWS S3 (`<W>x<H>-<STREAM>.json`, then `<W>x<H>-ANY.json`, serializing same-key `putObject` uploads in FIFO submission order and guarding `getObject` responses against concurrent `404`/newer-hit/newer-`PUT` epochs) -> atomic local disk cache (`AIRKOREA_LAYOUT_CACHE_PATH`, keeping explicit `local` overrides under `profiles` separate from S3-sourced copies under `mirrors` keyed by fetched S3 key). When an unlocked known canvas (`608×772`, `820×820`, `820×830`) has a valid non-builtin JSON profile (`source !== 'builtin'`) in S3 or local cache, that profile takes precedence ahead of the built-in seed with `0` LLM calls and `0` code edits—so even same-size legend/map redesigns roll out via JSON alone. Transient S3 GET failures fall back per key in order (`mirrors[STREAM]` -> `profiles[STREAM]` -> `mirrors[ANY]` -> `profiles[ANY]`, i.e., a stream-specific `profiles` override takes precedence over an `ANY` mirror), while S3 `404 NoSuchKey` evicts the corresponding valid object `mirrors` entry immediately (even if a subsequent fallback key errors) and falls back only to surviving `profiles` local overrides without poisoning negative TTL entries (corrupt non-object `mirrors` entries remain untouched to keep failing closed).
  - When an unlocked unknown canvas size (`unsupported-canvas`) has no stored JSON profile and `AIRKOREA_LLM_AUTO_CALIBRATE` is enabled, [`airkoreaLlmCalibrator.js`](../../server/lib/airkoreaLlmCalibrator.js) queries the configured Vision LLM chain (`gemini -> openai -> anthropic` by default) with pure-JS PNG first/last frames (`airkoreaPngEncoder.js`).
  - [`airkoreaLayoutRefiner.js`](../../server/lib/airkoreaLayoutRefiner.js) and [`airkoreaCoastlineCalibrator.js`](../../server/lib/airkoreaCoastlineCalibrator.js) deterministically enforce semantic schema invariants (`validateProfileStructure`: ordered non-overlapping segments, required canonical `legend.bounds`, hue-consistent LUT / monotonic discrete bands, bounded `overlayFilter`), snap bounding boxes, verify changing header ink (`hasChangingHeaderInk`) plus KST header timestamps (`first_frame_timestamp_kst` is required even on single-frame GIFs unless `--allow-missing-timestamps` / `requireTimestamps: false` is explicitly opted into), verify all-frame 4-hue order, `maxFlatRun`/drift, and `>= 0.15` map legend coverage across EVERY frame, and fit peninsula+Jeju chamfer coastlines (`0.002 <= darkDensity < 0.25`). Non-seed profiles ignore `validation.enforceStrictEndpoints` (always checking `legend.lut`) and cannot use `profile.validation` to weaken `verifyMapBorder`, `verifyCoastline`, `checkInterFrameDrift`, or `minMapLegendCoverage < 0.15`.
  - Stored profile revalidation also verifies incoming frame 0 legend colors against the cached `legend.lut` / `legend.bands`, `snapMapArea` edge stability (`<= 4 px`), and `verifyCoastlineTransform` (`<= 4 px` landmark drift / `<= 0.015` scale drift) before decoding via unified `station()` -> `stationFromProfile()`. Initial `calibrateAsync()` checks config compatibility (`assertConfigCompatibleWithCanvas`) and runs `layout.validate(..., { dynamicProfile })` BEFORE atomic local/S3 persistence. Known or cached canvases with corrupted legends, shifted maps, or LUT drift fail closed immediately (`0` LLM calls, `0` writes).

Both PM10 and PM2.5 paths are required for each collection attempt. `getDustImage` checks both paths before returning the first path error so a dual failure records diagnostics for every failing stream. A missing or invalid path, mismatched image size, or malformed/flat frame legend rejects the pair with `INVALID_IMAGE` before station writes. [`AirkoreaImageParser`](../../server/lib/airkorea.finedust.image.parser.js) tracks consecutive rejections and the one-time rectangular-fallback warning at worker-process module scope (surviving per-cycle `new AirkoreaHourlyForecastCtrl().do()` runs), invokes success callbacks outside `try/catch` blocks so consumer exceptions do not trigger double callbacks or false alerts, logs the failure stream (`PM10`, `PM25`, or `default`) and reason plus `observed` vs `configured` dimensions, and emits `ImgParser> ALERT repeated AirKorea image layout failure` once two or more consecutive `INVALID_IMAGE` rejections occur for that stream, resetting that stream's counter on its next valid decode. Existing stored rows are retained; separate Mongo upserts remain non-transactional after partial storage failure.

## Calibration

`AIRKOREA_KOREA_IMAGE_*` environment overrides are honored and strictly
validated: under default unlocked `608×772` config (`!explicitOverrides.size`),
all three built-in profiles (`608×772`, `820×820`, `820×830`) auto-match cleanly
and unknown sizes fall through to cache/Vision LLM calibration (when enabled);
explicit `AIRKOREA_KOREA_IMAGE_SIZE_WIDTH`/`SIZE_HEIGHT` (or non-default
hardcoded `size`) locks the expected canvas size and rejects mismatches with
`size-config-mismatch` without calling any LLM. Custom `MAP_*` or `COORDI_*`
overrides must pair with an explicit `SIZE_*` lock (or match the configured
`608×772` dimensions); unlocked geometry overrides on any mismatched canvas size
fail closed with `geometry-override-size-mismatch` (`0` LLM calls, `0` writes),
and malformed geometry overrides always fail closed with `invalid-geometry`.

| Suffix | `608×772` Default (`#3384`) | `820×820` (`#2756`) | `820×830` (2017) |
| --- | --- | --- | --- |
| `SIZE_WIDTH` / `SIZE_HEIGHT` | `608` / `772` | `820` / `820` | `820` / `830` |
| `MAP_LEFT` / `MAP_RIGHT` | `11` / `597` (right exclusive) | `77` / `663` (right exclusive) | `77` / `663` (right exclusive) |
| `MAP_TOP` / `MAP_BOTTOM` | `42` / `761` (bottom exclusive) | `75` / `794` (bottom exclusive) | `80` / `798` (bottom exclusive) |
| `COORDI_TOP_LAT` / `COORDI_BOTTOM_LAT` | `39.4289` / `32.6479` | `39.3769` / `32.6942` | `39.3769` / `32.6942` |
| `COORDI_LEFT_LON` / `COORDI_RIGHT_LON` | `124.0217` / `131.1222` | `123.9523` / `130.6741` | `123.9523` / `130.6741` |

### Vision LLM runtime calibration variables (optional)

Secrets (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) stay outside Git in private environment configuration (see [private inputs](private-inputs.md#the-llm-keys-snapshot)); never log or commit key values:

| Variable | Default | Purpose |
| --- | --- | --- |
| `AIRKOREA_LLM_AUTO_CALIBRATE` | `auto` | `auto` enables calibration iff any provider key is present; `true`/`1` forces enabled, `false`/`0` disables |
| `AIRKOREA_LLM_PROVIDERS` | `gemini,openai,anthropic` | Ordered fallback provider chain |
| `AIRKOREA_LLM_GEMINI_MODEL` | `gemini-4-neon` | Gemini vision model |
| `AIRKOREA_LLM_GEMINI_THINKING_BUDGET` | `512` | Gemini `thinkingConfig.thinkingBudget` (`< 0` omits field) |
| `AIRKOREA_LLM_OPENAI_MODEL` | `gpt-6.2-astra` | OpenAI vision model (`temperature` omitted) |
| `AIRKOREA_LLM_ANTHROPIC_MODEL` | `claude-fable-5-2` | Anthropic vision model (`temperature` omitted) |
| `AIRKOREA_LLM_TIMEOUT_MS` | `60000` | Per-provider HTTPS request timeout (ms) |
| `AIRKOREA_LLM_COOLDOWN_MS` | `1800000` | Per-key cooldown after all providers fail (ms) |
| `AIRKOREA_LAYOUT_CACHE_PATH` | `server/data/airkorea-layout-cache.json` | Ignored atomic JSON cache for verified dynamic `schemaVersion: 1` profiles |

### S3 profile store (`AIRKOREA_LAYOUT_S3_*`) & CLI sync workflow

[`airkoreaLayoutStore.js`](../../server/lib/airkoreaLayoutStore.js) persists validated `schemaVersion: 1` JSON profiles alongside the local disk cache so new canvas sizes or same-size redesigns calibrated once (or uploaded manually) roll out across gather instances without code edits:

| Variable | Default | Purpose |
| --- | --- | --- |
| `AIRKOREA_LAYOUT_S3_BUCKET` | `''` (disabled) | Target S3 bucket; when empty, S3 reads/writes are skipped cleanly (`aws-sdk` is never loaded) |
| `AIRKOREA_LAYOUT_S3_PREFIX` | `airkorea-layouts/v1` | Key prefix containing `<W>x<H>-<STREAM>.json`, `<W>x<H>-ANY.json`, and `index.json` |
| `AIRKOREA_LAYOUT_S3_REGION` | `ap-northeast-2` | AWS region (`AWS_REGION` fallback if `AIRKOREA_LAYOUT_S3_REGION` is unset) |
| `AIRKOREA_LAYOUT_S3_CACHE_TTL_MS` | `300000` | Process memory TTL (ms) for S3/local lookups (`0` disables caching) |
| `AIRKOREA_LAYOUT_S3_TIMEOUT_MS` | `5000` | AWS S3 SDK socket/connect timeout (ms) |

- **S3 object & IAM security:** Every S3 `putObject` enforces `ServerSideEncryption: 'AES256'` and `ContentType: 'application/json'` with no ACL parameter (compatible with BucketOwnerEnforced / BPA). Least-privilege gather runtime credentials should grant `s3:GetObject`, `s3:PutObject` (or read-only `s3:GetObject` if calibrating offline via CI/operator CLI) on `arn:aws:s3:::<bucket>/<prefix>/*`, PLUS prefix-scoped `s3:ListBucket` (`"Condition": {"StringLike": {"s3:prefix": ["<prefix>/*"]}}`) on `arn:aws:s3:::<bucket>` so missing or deleted keys return clean `404 NoSuchKey` rather than `403 AccessDenied` (`s3:ListBucket` is required for automatic `NoSuchKey` rollback eviction of stale `mirrors`; without `s3:ListBucket`, AWS returns `403`, which falls back conservatively to local/mirrored cache instead of evicting, while intermediate `403` on `<W>x<H>-<STREAM>.json` still probes `<W>x<H>-ANY.json`).
- **CLI sync & calibration tool ([`server/scripts/airkorea-layout-sync.js`](../../server/scripts/airkorea-layout-sync.js)):**
  - Upload all three canonical seed JSONs + `index.json` and verify SHA-256 readback parity (works with `aws-sdk` or AWS CLI subprocess fallback):
    ```sh
    AIRKOREA_LAYOUT_S3_BUCKET=<bucket> AIRKOREA_LAYOUT_S3_PREFIX=airkorea-layouts/v1 \
      node server/scripts/airkorea-layout-sync.js --upload-seeds --verify-s3
    ```
  - Calibrate an unseen or redesigned GIF via Vision LLM + deterministic refiner/coastline gates and upload to S3 (enforcing header timestamps and PM2.5 era bounds by default via optional `--source-url <url>` or `--expected-start "<YYYY-MM-DD HH:MM KST>"`, with opt-in `--allow-missing-timestamps`; or run `airkorea-llm-harness.js --upload-s3 --s3-bucket=<bucket>`):
    ```sh
    AIRKOREA_LAYOUT_S3_BUCKET=<bucket> node server/scripts/airkorea-layout-sync.js \
      --calibrate-gif <path.gif> --stream PM10 [--source-url <url> | --expected-start "2026-12-08 18:00 KST"] --upload-s3
    ```
- **Zero-code-edit rollout for new or redesigned formats:** For a new format (or a same-size format redesign carrying `"source": "llm-calibrated"`, the only dynamic override value allowed alongside `"builtin"`), push the verified `AirKoreaLayoutProfile` JSON to `<prefix>/<W>x<H>-ANY.json` (or `<STREAM>.json`). On unlocked workers (`!explicitSizeLock`), [`AirkoreaImageParser`](../../server/lib/airkorea.finedust.image.parser.js) validates minimum `< 150px` canvas dimensions (`invalid-shape`) and upfront geometry bounds (`right <= width`, `bottom <= height`), then queries S3 / local cache (`airkoreaLayoutStore.js`) before falling back to canonical seeds, adopting valid non-builtin overrides after at most `cacheTtlMs` with `0` code edits and `0` LLM calls while still verifying every frame fail-closed (`validateAndExtractDynamicProfile` enforces `minMapLegendCoverage >= 0.15` across all frames `0..F-1` for BOTH canonical seeds and dynamic profiles, semantic LUT/bounds/direction invariants, continuous/post-`2018-03-27 00:00 KST` PM2.5 era bounds, integer `overlayFilter.haloNeighborDarkMax`, and ignores non-seed `enforceStrictEndpoints` / flag relaxation). Corrupt local cache files or malformed/`null` matching entries fail closed immediately rather than silently falling back to canonical seeds.

### Stale-cache, memory TTL & S3 override recovery

Because stored dynamic profiles fail closed without automatically re-invoking Vision LLMs when `validateAndExtractDynamicProfile` rejects a shifted coastline (`coastline-transform-drift` / `coastline-transform-mismatch`), shifted map box (`dynamic-map-area-mismatch`), or changed legend palette (`legend-lut-mismatch`):
- **Single-file local cache & `profiles` / `mirrors` rollback semantics:** `$AIRKOREA_LAYOUT_CACHE_PATH` (default `server/data/airkorea-layout-cache.json`) separates operator/offline `local` overrides under `profiles` from S3-sourced mirrors under `mirrors` (keyed by fetched S3 `<W>x<H>-<STREAM|ANY>` key). S3 GET writes only to `mirrors` (never overwriting `profiles` local overrides, and guarded by per-key epochs plus source-keyed `memCache` tracking so delayed `200`/`404` or `-ANY` responses cannot revive evicted `404` mirrors, overwrite/delete newer stream-specific cache entries or newer GET hits, or overwrite newer `PUT`s), same-key S3 `putObject` uploads execute sequentially in submission order, and S3 PUT completions promote a local entry to `mirrors` only when no newer local save has superseded it. On each S3 `404 NoSuchKey` (unless superseded by a newer GET `200` hit or completed S3 `PUT` on that same key), workers immediately ignore and evict the corresponding valid object `mirrors` entry (even if a subsequent `-ANY` fallback hits a transient timeout) and roll back cleanly to any surviving `profiles` local override or canonical seeds — transient/403 S3 errors keep existing mirrors (prioritizing per key: `mirrors[STREAM]` -> `profiles[STREAM]` -> `mirrors[ANY]` -> `profiles[ANY]`), while corrupt non-object `mirrors` entries remain in place to keep failing closed, failed S3 PUTs retain explicit `profiles` local entries (which require manual cache removal rather than S3 `404` deletion to roll back), and negative memory TTL hits re-check newly written `profiles` entries immediately. Local writes use single-worker atomic temp-file renames without cross-process file locking (run only one cache writer per file path). Remove any pre-upgrade local cache file before deploying so legacy untagged `profiles` entries do not stick across S3 rollbacks. Full wait-free local reset removes all locally cached profiles and mirrors:
  ```sh
  rm -f "${AIRKOREA_LAYOUT_CACHE_PATH:-server/data/airkorea-layout-cache.json}"
  ```
- **S3 store (`AIRKOREA_LAYOUT_S3_BUCKET`):** With prefix-scoped `s3:ListBucket` granted so deleted objects return `404 NoSuchKey`, deleting an S3 key (`aws s3 rm s3://<bucket>/<prefix>/<W>x<H>-<STREAM>.json`) rolls back known canvas dimensions to canonical built-in seeds (or an explicit untouched `profiles` local override) on worker restart or after `AIRKOREA_LAYOUT_S3_CACHE_TTL_MS` (default `300000` ms) expires in-memory entries. Replacing with a new calibrated profile (`airkorea-layout-sync.js --calibrate-gif ... --upload-s3`) also rolls forward without waiting for manual cache removal once TTL expires or workers restart.
- **Known canvas sizes (`608×772`, `820×820`, `820×830`):** Even after clearing stale cache/S3 entries, known canvas dimensions use their canonical built-in seeds rather than auto-invoking Vision LLMs; use `airkorea-layout-sync.js --calibrate-gif ... --upload-s3` to generate and publish a non-builtin override when a known canvas changes format, whereas unlocked unseen canvas dimensions auto-calibrate on the next collection cycle once cache/S3 entries are cleared or replaced.

AirKorea `dataTime`/`pubDate` keep their existing KST display strings. New BSON
`date` values represent those KST hours as UTC instants; the KAQ writer is
unchanged. No migration or deletion of existing production rows is part of this
fix. A label-only scale or domain change by the provider cannot be detected by
pixel RGB validation alone and requires recharacterization.

## Local verification

Use the isolated regression and local-GIF smoke documented in the
[test guide](../../server/test/offline/README.md#airkorea-image-hourly-forecasts-2756-3384).
Capture SHA-256 and public URL for each local GIF and inspect first/last frame
labels. Replay all characterized formats (`608×772` cycles `05/11/17/23` and
`2026/12/01/17`, `820×820` auto + `--explicit-820`, and `820×830` auto) and
verify explicit `SIZE_*` lock rejection on mismatched canvas dimensions. Run
`airkorea-llm-harness.js` when verifying Vision LLM calibration changes offline.
A PASS proves local decoding, storage, and readback against isolated memory
models, not live Mongo writes, scheduled collection, public API delivery, or
device UI.

`airkorea-image-smoke.js` strictly requires `sha256`, positive integer
`expectedFrames`, `expectedStart`, and `expectedEnd` (`YYYY-MM-DD HH:00`) by
default. Legacy manifests that omit `expectedFrames` or `expectedEnd` require
an explicit `--legacy-manifest` flag; even with `--legacy-manifest`, any
present `expectedFrames` must be a valid positive integer and `sha256` remains
mandatory. Treat `--legacy-manifest` runs as coherence/start evidence only, not
independent count/final-hour proof for new cycles.

## Authorized rollout and readback

After a separately authorized deployment, reconcile any private host
`config/config.js` overrides alongside checked-in code: replace older `820×820`
or `820×830` hardcoded dimensions and map/geographic settings with the `608×772`
defaults above (hardcoded non-default `size` locks out auto-matching of other
sizes). `AIRKOREA_KOREA_IMAGE_*` and `AIRKOREA_LLM_*` environment variables take
effect only when the host's `config/config.js` explicitly reads them (like the
repository file does); private `config/config.js` files with hardcoded literals
ignore environment overrides and must be edited directly. Deploying only
parser/layout code without reconciling private `config/config.js` will trigger
repeated `INVALID_IMAGE` rejections (`size-config-mismatch`). Deploy
[`server/lib/airkoreaImageLayout.js`](../../server/lib/airkoreaImageLayout.js),
[`server/lib/airkorea.finedust.image.parser.js`](../../server/lib/airkorea.finedust.image.parser.js),
canonical seed JSONs (`server/data/airkorea-layouts/{608x772-ANY,820x820-ANY,820x830-ANY}.json`),
the supporting `airkoreaPngEncoder.js` / `airkoreaCoastlineData.js` /
`airkoreaCoastlineCalibrator.js` / `airkoreaLayoutRefiner.js` /
`airkoreaLayoutStore.js` / `airkoreaLlmCalibrator.js` modules,
`server/scripts/airkorea-layout-sync.js`,
the image controllers, and `config/config.js` together while preserving
credentials and unrelated private settings.

Observe the next scheduled `kecoForecast` job; never trigger `/gather/*` as a
health probe. Check gather logs for `ImgParser> Unsupported AirKorea image layout`,
`ALERT repeated AirKorea image layout failure`, and any unexpected
`ImgParser> 608x772 using rectangular interpolation` warning (indicating a custom
`COORDI_*` override mismatched the default NIER LCC box), and inspect new
`arpltnhourlyforecasts` rows: both pollutant codes, expected publication, each
image's complete time range, finite nonnegative values matching expected AQI
grades, correct KST text and corresponding UTC dates, and representative
coastal/island/mainland station coverage. Read a coordinate request with
`airForecastSource=airkorea` and inspect the actual hourly response. The shared
app sends `airForecastSource=kaq`; KAQ collection is outside `#3384`.

Rollback by restoring the exact prior code and private calibration through the
existing release procedure (or pin `AIRKOREA_KOREA_IMAGE_*` to `820×820` on an
env-aware `config/config.js` only if the provider reverts to `820×820`). Preserve Mongo rows and credentials; never
automatically delete or rewrite production forecasts. Record unsupported cycles
and missing occluded frames as gaps.
