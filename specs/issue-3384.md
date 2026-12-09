# AirKorea unified JSON forecast GIF decoder & S3 profile store specification (#3384)

| Field | Recorded value |
| --- | --- |
| Task / stage / owner | `issue-3384` / `spec` / main coordinator (`antigravity`) |
| Date / revision | 2026-12-09 / rev 3 (`6419269b6be72983082c7167e2b26c81dc285304` + R7 unified JSON decoder & S3 store) |
| Source / authority | `intent/issue-3384.md` (rev 3), `reports/sdlc/issue-3384/investigation.md` |
| Consumed inputs | `intent/issue-3384.md`, `reports/sdlc/issue-3384/investigation.md`, `server/lib/airkoreaImageLayout.js`, `server/lib/airkorea.finedust.image.parser.js`, `server/lib/airkoreaLlmCalibrator.js`, `server/lib/airkoreaLayoutRefiner.js`, `server/lib/airkoreaLayoutStore.js`, `server/lib/airkoreaCoastlineCalibrator.js`, `server/data/airkorea-layouts/*.json`, `server/scripts/airkorea-layout-sync.js`, `server/config/config.js`, `docs/reference/airkorea-layout-profile.schema.json` |
| Acceptance criteria | `AC1`, `AC2`, `AC3`, `AC4`, `AC5`, `AC6` |
| Candidate / base | `e5bd3486d27bcd5f29fc4757375eae8e03bb892f` |
| Status / decision | complete / `PROCEED` |
| Reason / evidence / next action | Unifies `608×772`, `820×820`, `820×830`, and unseen/redesigned formats via portable v1 JSON profiles, S3/local store, and fail-closed Vision LLM calibration |
| Issue update assessment | Pending R7 push/review (`Refs #3384`) |

## 1. Layout Profiles and Unified JSON Calibration

`server/config/config.js` (`image.airkorea_korea_image`) defaults to `608×772` geometry, tracks explicit environment overrides (`explicitOverrides.{size, pixel_pos, coordi}`), and configures optional S3 profile storage (`s3.{bucket, prefix, region, cacheTtlMs, timeoutMs}`):

| Setting (`AIRKOREA_KOREA_IMAGE_*`) | `608×772` default | `820×820` (`#2756`) | `820×830` (2017 historical) |
| --- | --- | --- | --- |
| `SIZE_WIDTH` / `SIZE_HEIGHT` | `608` / `772` | `820` / `820` | `820` / `830` |
| `MAP_LEFT` / `MAP_RIGHT` | `11` / `597` (exclusive) | `77` / `663` (exclusive) | `77` / `663` (exclusive) |
| `MAP_TOP` / `MAP_BOTTOM` | `42` / `761` (exclusive) | `75` / `794` (exclusive) | `80` / `798` (exclusive) |
| `COORDI_TOP_LAT` / `COORDI_BOTTOM_LAT` | `39.4289` / `32.6479` | `39.3769` / `32.6942` | `39.3769` / `32.6942` |
| `COORDI_LEFT_LON` / `COORDI_RIGHT_LON` | `124.0217` / `131.1222` | `123.9523` / `130.6741` | `123.9523` / `130.6741` |
| Canonical seed JSON (`server/data/airkorea-layouts/`) | `608x772-ANY.json` (horizontal 4-segment `continuous` gradient `x=354..567`, `y=718..722`) | `820x820-ANY.json` (vertical 36 `discrete` bands `x=680`, `r <= 3`) | `820x830-ANY.json` (vertical 37 `discrete` bands `x=678..695`, `dy=-3..3`, `r <= 3`; pre-2018 PM2.5 ticks `[0,15,50,100,200]`) |

`server/lib/airkoreaImageLayout.js` loads the three tracked canonical seed JSON files (`SEED_PROFILES` / `getSeedProfile`, mapped into `PROFILES` by `(width, height)`) and routes ALL layouts through ONE deterministic JSON-driven engine:
- **Precedence (`validate` and `station`):** If `options.dynamicProfile` is provided, `validate()` delegates directly to `refiner.validateAndExtractDynamicProfile(pixels, activeProfile, opts)` (`isSeed` set only for unchanged canonical `source === 'builtin'` seeds) and attaches `legends.profileObj` / `legends.dynamicProfile` plus per-frame extracted tables (`frameTables`). `station()` calls `stationFromProfile(map, effectiveCoord, lat, lon, type, start, count, profile)` identically for built-in seeds and dynamic S3/local/LLM profiles.
- **Built-in 3-size auto-match & same-size overrides:** Under default `608×772` config (`!explicitSizeLock`), incoming `608×772`, `820×820`, and `820×830` GIFs auto-match their corresponding canonical seed JSON (or explicit `AIRKOREA_KOREA_IMAGE_MAP_*` / `COORDI_*` overrides when matching the configured default canvas). When an unlocked runtime finds a stored `source !== 'builtin'` profile in S3/local cache (even at `608×772`, `820×820`, or `820×830`), the parser prioritizes that stored non-builtin profile so format redesigns at existing dimensions require zero code edits.
- **Explicit size lock (`explicitSizeLock`):** Setting `AIRKOREA_KOREA_IMAGE_SIZE_WIDTH`/`SIZE_HEIGHT` (or non-default `size` in `config.js`) locks `validate()` to `(cfgW, cfgH)` and throws `INVALID_IMAGE` (`size-config-mismatch`) on any different canvas without invoking S3 lookup or Vision LLM calibration.

Any other canvas size throws `unsupported-canvas`; invalid frame count (`<= 0` or non-integer), channel count (`!== 4`), size/config mismatch, or out-of-bounds/non-finite `pixel_pos`/`coordi` throws `Error('INVALID_IMAGE')` with structured `.reason` metadata.

## 2. Frame Timing and Paired Path Validation

Unchanged from `#2756`:
- `frameStart(path, type)` validates the `dustImage/YYYY/MM/DD/{05|11|17|23}/09km/AQF.YYYYMMDD.NIER_09_01.{PM10|PM2P5}.2days.ani.gif` contract, calendar validity, directory/model date equality, and pollutant match.
- First frame KST timestamp is `cycle + 1` hour (`06:00`, `12:00`, `18:00`, next-day `00:00`), advancing 1 hour per decoded frame via UTC wall-clock calendar arithmetic.
- Both `pm10` and `pm25` paths must succeed validation across all decoded frames before station writes occur.

## 3. Legend Validation and Continuous Value Mapping (`608x772`)

For every frame `0 .. frames - 1`:
1. **Box margins:** Rows `y = 711` and `y = 729` across `x = 354..567` must be opaque (`alpha === 255`) and ≥ 95% near-white (`min(R,G,B) >= 230`).
2. **Color bar interior:** Rows `y = 718..722` across `x = 354..567` must all be opaque (`alpha === 255`), and the 5-row vertical mean per column must be non-white (`min(R,G,B) < 220`).
3. **Four hue segments in strict order** on the 5-row vertical mean:
   - Blue (`354..383`): `B > G && G > R && B >= 200`; `max(R[354..357]) >= 120`; `min(R[380..383]) <= 75`.
   - Green (`384..444`): `G - max(R,B) >= 40`; `max(R[384..386]) >= 110`; `min(R[396..404]) <= 30 && max(G[396..404]) >= 225`; `max(G[441..444]) <= 155`.
   - Yellow (`445..505`): `abs(R - G) <= 25 && B <= 35`; `max(R[445..448]) >= 210`; `min(R[502..505]) <= 135`.
   - Red (`506..567`): `R - max(G,B) >= 40`; `max(R[506..509]) >= 225 && max(G[506..509]) >= 115 && max(B[506..509]) >= 115`; `max(R[530..539]) >= 210 && min(G[530..539]) <= 35`; `min(R[564..567]) <= 135 && min(max(G,B)[564..567]) <= 45`.
4. **Value decoding:** Project each pixel RGB by minimum squared L2 distance onto the 6-piece continuous curve:
   - Blue `(152,201,228) → (53,150,249)` (`u ∈ [0,1]`)
   - Green `(150,255,150) → (0,254,0)` (`u ∈ [0, 14/60]`) and `(0,254,0) → (0,118,0)` (`u ∈ [14/60, 1]`)
   - Yellow `(240,240,0) → (100,100,0)` (`u ∈ [0,1]`)
   - Red `(255,150,150) → (255,0,0)` (`u ∈ [0, 28/61]`) and `(255,0,0) → (80,0,0)` (`u ∈ [28/61, 1]`)
   Accept only when `L∞ <= 10`. Map `u` to `Math.round(lo + u * (hi - lo))` using grade-preserving inclusive bounds:
   - `PM10`: `[0, 30]`, `[31, 80]`, `[81, 150]`, `[151, 320]`
   - `PM25`: `[0, 15]`, `[16, 35]`, `[36, 75]`, `[76, 200]`

## 4. Coordinate Mapping and Overlay/Halo Isolation (`608x772`)

- **Projection:** When `coordinate` matches the default `608×772` LCC envelope (`top_lat=39.4289, bottom_lat=32.6479, left_lon=124.0217, right_lon=131.1222` within `1e-6`), project `(lat, lon)` using NIER LCC (`slat1=30°, slat2=60°, olon=126°, s=6297.7707, ox=174.1305, oy=-6559.3006`), scaled/translated linearly if `map_area` differs from `11, 597, 42, 761`. Reject points falling outside `[map_area.left, map_area.right) × [map_area.top, map_area.bottom)` with `INVALID_STATION_COORDINATE`. When `coordinate` is explicitly overridden away from the default envelope, honor rectangular projection against `coordinate` and `map_area`.
- **Clean concentration pixel:** Inside `map_area`, outside the legend box (`!(338 <= px <= 589 && 679 <= py <= 752)`), `alpha === 255`, center matches curve (`L∞ <= 10`), and no in-bounds, outside-legend-box 8-neighbor is transparent (`alpha !== 255`) or a dark overlay pixel (`max(R,G,B) < 155 && L∞ > 20`).
- **Sampling:** If the target pixel `(x, y)` is clean, use its value; otherwise inspect expanding Chebyshev rings `r = 1 .. 6` and select the sorted lower-median (`sorted[Math.floor((sorted.length - 1) / 2)]`) of clean pixels in the first non-empty ring. Omit `row.val` if none exist.

- **Unified continuous & discrete JSON execution:** [`airkoreaLayoutRefiner.js`](../server/lib/airkoreaLayoutRefiner.js) validates schema and semantic invariants (`validateProfileStructure`: 4 non-overlapping ordered segments matching `direction` and `HUE_TO_GRADE`, required canonical `legend.bounds` matching `pollutant`, hue-consistent LUT entries with `>= 2` samples per grade spanning `[<=0.1, >=0.9]`, hue/grade-monotonic discrete `bands` within `bounds`, and bounded `overlayFilter`), validates every frame's legend & all-frame map coverage (`validateAndExtractDynamicProfile`), supports both `continuous` LUT profiles (using `matchLutColor` projection onto consecutive same-`gradeIndex` LUT segments + `interpolateLutAt`) and `discrete` band profiles (using `legend.bandSampling`, `legend.bands`, per-pollutant `values`, and `colourIndexFromTable` / `bandLimits`), and enforces non-seed security invariants: any profile without `opts.isSeed && profile.source === 'builtin'` ignores `validation.enforceStrictEndpoints` (always verifying LUT curves) and cannot disable `verifyMapBorder`, `verifyCoastline`, `checkInterFrameDrift`, or lower `minMapLegendCoverage` below `0.15` across every frame (non-seed rectangular `coordi` verification without `lcc` uses `0.35°` tolerance). `stationFromProfile()` extracts pixel concentrations using exact `lut` or nearest-grade `table` matching, halo isolation, and expanding ring lower-median (`r <= min(8, profile.overlayFilter.maxSearchRadius)` with defense-in-depth `overlayFilter` clamping).

## 5. Durable Profile Store (S3 + Local Cache) & Dynamic Vision-LLM Calibration

When `AirkoreaImageParser.prototype.getPixelMap` handles a decoded image:
1. **Upfront geometry compatibility & durable store lookup (`airkoreaLayoutStore.js`):** First validates pixel shape and calls `layout.assertConfigCompatibleWithCanvas(w, h, config)` (rejecting `size-config-mismatch`, `geometry-override-size-mismatch`, `invalid-geometry`, and `missing-geometry` with `0` S3 and `0` LLM calls). When unlocked (`!explicitSizeLock`) and either S3 or a matching local cache entry exists, queries process memory cache (`AIRKOREA_LAYOUT_S3_CACHE_TTL_MS`, default `300000` ms), optional AWS S3 (`AIRKOREA_LAYOUT_S3_BUCKET`, default `''`; `AIRKOREA_LAYOUT_S3_PREFIX`, default `airkorea-layouts/v1`; `AIRKOREA_LAYOUT_S3_REGION`, default `ap-northeast-2`; `AIRKOREA_LAYOUT_S3_TIMEOUT_MS`, default `5000`; lazily requiring `aws-sdk` only when configured without an injected client) in `<W>x<H>-<STREAM>.json` -> `<W>x<H>-ANY.json` order (using explicit configured `s3cfg.prefix`), and atomic local cache (`AIRKOREA_LAYOUT_CACHE_PATH`, default `server/data/airkorea-layout-cache.json`). S3 operations dispatch once (`callS3Op` never calls `.promise()` after callback invocation), uploads set `ServerSideEncryption: 'AES256'` and `ContentType: 'application/json'` without any `ACL`, both transient S3 GET failures and `NoSuchKey` misses fall back cleanly to valid local cache without poisoning negative TTL cache, secret patterns are redacted (`redactSecrets`), and all callbacks fire strictly outside `try/catch`. Unlocked runtimes apply stored `source !== 'builtin'` S3/cache profiles BEFORE built-in seeds (`0` LLM calls), deferring to canonical seeds when S3 holds `source === 'builtin'` or misses on a known canvas (`608×772`, `820×820`, `820×830`), whereas any stored/seed profile whose `layout.validate(...)` rejects a corrupted GIF fails closed immediately with `0` LLM calls and `0` writes.
2. **Runtime LLM fallback chain (`AIRKOREA_LLM_AUTO_CALIBRATE`):** On an unlocked `unsupported-canvas` with no stored profile, enabled when `'true'`/`'1'` or `'auto'` (default) with at least one API key configured (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`), in configured provider order `AIRKOREA_LLM_PROVIDERS` (default `gemini,openai,anthropic`). Default models: `gemini-4-neon` (with `AIRKOREA_LLM_GEMINI_THINKING_BUDGET=512`), `gpt-6.2-astra` (without unsupported `temperature`), `claude-fable-5-2` (without unsupported `temperature`). Request timeout defaults to `60000` ms (`AIRKOREA_LLM_TIMEOUT_MS`); per-key failure cooldown defaults to `1800000` ms (`AIRKOREA_LLM_COOLDOWN_MS`); concurrent `calibrateAsync` calls deduplicate by `(width, height, streamType, expectedStartMs, requireTimestamps, skipCoastline, providers)`, re-validate differing waiter inputs against the admitted profile, and deliver all waiters cleanly even if an earlier consumer callback throws.
3. **Pure-JS PNG encoding (`airkoreaPngEncoder.js`):** Encodes frame 0 and final frame as RGBA PNG buffers using Node built-ins (`zlib`, CRC32) with zero native/CI package additions (`gateway-node16` safe).
4. **Deterministic admission gate (`airkoreaLayoutRefiner.js` + `airkoreaCoastlineCalibrator.js`):**
   - Rejects canvas, pollutant, orientation, direction, or tick mismatch (enforces canonical red upper bounds `320` for PM10 with `maxTick <= 325`, and `200` for PM2.5 with `maxTick <= 205` across both modern `[0,16,36,76,200]` and historical pre-2018 discrete `0/15/50/100/200` scales).
   - Verifies both header ink presence (`hasChangingHeaderInk`, rejecting blank-header multi-frame spoofs with `header-timestamp-pixels-missing`) and KST timestamps (`(lastMs - firstMs) === (F - 1) * 3600000` plus URL cycle `expectedStartMs` when available).
   - Snaps LLM `map_bbox_px`, `legend_bar_bbox_px`, and internal `legend_box_bbox_px`, validates all frames (`maxFlatRun`, 4 hue bands Blue->Green->Yellow->Red, frame-to-frame drift), and enforces a unified `>= 0.15` map legend pixel coverage threshold (`MIN_MAP_LEGEND_COVERAGE`) across both initial calibration and cached revalidation.
   - Fits static dark coastline pixels against Korean peninsula (`363` points) + Jeju (`37` points) chamfer DT with anti-spoof density bounds (`0.002 <= darkDensity < 0.25`) to produce an NIER 09km LCC (`lcc_nier_09km`) transform and bounding envelope.
   - Direct `calibrateAsync()` calls pre-check config compatibility (`assertConfigCompatibleWithCanvas`) and re-validate via `layout.validate(pixels, config, { dynamicProfile: calRes.profile, streamType })` BEFORE persisting atomically (`saveProfileAsync`: atomic local write + S3 upload when configured). Unlocked `MAP_*`/`COORDI_*` overrides against mismatched canvas sizes reject with `geometry-override-size-mismatch` (`0` LLM calls, `0` writes), and malformed geometry overrides always reject with `invalid-geometry`. Any verification failure rejects with `Error('INVALID_IMAGE')` and `0` station writes.
5. **Portable schema (`docs/reference/airkorea-layout-profile.schema.json`) & CLI sync (`server/scripts/airkorea-layout-sync.js`):** Draft 2020-12 schema validates `schemaVersion: 1` `AirKoreaLayoutProfile` objects (`continuous` and `discrete`) shared with future `server2` (`#3385`). `airkorea-layout-sync.js` supports `--upload-seeds`, `--verify-s3`, and `--calibrate-gif` (with optional `--upload-s3`) using `aws-sdk` or AWS CLI subprocess fallback with SHA-256 readback parity.

## 6. Parser Failure Observability

`server/lib/airkorea.finedust.image.parser.js` tracks per-stream (`PM10`, `PM25`, `default`) `consecutiveInvalidByKey` and one-time `warnedRectFallback` at worker-process module scope across scheduled `new AirkoreaHourlyForecastCtrl().do()` runs (resetting each stream's counter on valid decode). All parser success callbacks (`cb(null, result)`) execute outside `try/catch` blocks so downstream consumer exceptions never trigger duplicate callbacks or false layout-failure counters. On `INVALID_IMAGE` or `frameStart` path validation failure, `AirkoreaDustImageController` / `AirkoreaImageParser` record stream, reason, observed vs configured dimensions, and consecutive count, redacting any secret patterns (`airkoreaLlmCalibrator.redactSecrets`), and emit `ImgParser> ALERT repeated AirKorea image layout failure` at `count >= 2`. Known or cached layout failures never invoke Vision LLMs.

## 7. Verification Approach

- Isolated Node 16 (`gateway-node16`, without `get-pixels` or `aws-sdk`), Node 22, and Node 24 regression suites (`server/test/offline/airkorea-image.test.js` — `61` tests including unseen discrete-band JSON decoding, tampered `validation` rejection, and all-frame blank-map rejection; `airkorea-llm-calibrator.test.js` — `12` suites including semantic invariants, mock-S3 custom prefix/`NoSuchKey` fallback/single-dispatch `callS3Op`, CLI callback safety, and same-size non-builtin override precedence) across `TZ=UTC` and `TZ=America/Los_Angeles` plus full `server/test/offline/run.js` (`baseline` and `TW_CLOCK_SHIFT_DAYS=400`).
- Multi-cycle real-GIF offline smoke (`server/test/offline/airkorea-image-smoke.js`) across `2026/12/08` cycles `05`, `11`, `17`, `23`, yellow/red-dust `2026/12/01/17`, `2026/11/30/23` (`820×820` auto and `--explicit-820`), and `2017/11` `820×830` (auto).
- Live 3-provider × 4-format Vision LLM harness (`server/test/offline/airkorea-llm-harness.js`, opt-in manual run) testing `gemini-4-neon`, `gpt-6.2-astra`, and `claude-fable-5-2` across `820×830`, `820×820`, `608×772`, and repositioned unseen `740×890`, verifying genuine unified `station` / `stationFromProfile` decode parity (`dynLegends.dynamicProfile === res.profile`) against explicit frame-completeness (`coverageRate >= 0.95`) and grade-agreement (`>= 0.98` for LCC `608x772`/`740x890`, `>= 0.84` for legacy rectangular `820x820`/`820x830`) parity gates, builtin controls, and negative fail-closed corruptions with zero secrets in output.
- Live AWS S3 seed upload & readback parity (`server/scripts/airkorea-layout-sync.js --upload-seeds --verify-s3` against `s3://tw-server2-141248341265-apne2/airkorea-layouts/v1/`) verifying `SSE: AES256`, `ContentType: application/json`, SHA-256 readback match across all 4 objects, and 100% `assert.deepEqual` decode parity against seed profiles across all 6 real-GIF cases (`608×772`, `820×820`, `820×830`).
