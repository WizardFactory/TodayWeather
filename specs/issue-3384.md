# AirKorea 608×772 forecast GIF decoder specification (#3384)

| Field | Recorded value |
| --- | --- |
| Task / stage / owner | `issue-3384` / `spec` / main coordinator (`antigravity`) |
| Date / revision | 2026-12-09 / rev 2 (`6419269b6be72983082c7167e2b26c81dc285304` + R5 3-size & LLM harness extension) |
| Source / authority | `intent/issue-3384.md` (rev 2), `reports/sdlc/issue-3384/investigation.md` |
| Consumed inputs | `intent/issue-3384.md`, `reports/sdlc/issue-3384/investigation.md`, `server/lib/airkoreaImageLayout.js`, `server/lib/airkorea.finedust.image.parser.js`, `server/lib/airkoreaLlmCalibrator.js`, `server/lib/airkoreaLayoutRefiner.js`, `server/lib/airkoreaCoastlineCalibrator.js`, `server/config/config.js`, `docs/reference/airkorea-layout-profile.schema.json` |
| Acceptance criteria | `AC1`, `AC2`, `AC3`, `AC4`, `AC5`, `AC6` |
| Candidate / base | `e5bd3486d27bcd5f29fc4757375eae8e03bb892f` |
| Status / decision | complete / `PROCEED` |
| Reason / evidence / next action | Covers native 3-size matching (`608×772`, `820×820`, `820×830`) and fail-closed Vision LLM runtime/offline calibration |
| Issue update assessment | Pending R5 push/review (`Refs #3384`) |

## 1. Layout Profiles and Default Calibration

`server/config/config.js` (`image.airkorea_korea_image`) defaults to `608×772` geometry and tracks explicit environment overrides (`explicitOverrides.{size, pixel_pos, coordi}`):

| Setting (`AIRKOREA_KOREA_IMAGE_*`) | `608×772` default | `820×820` (`#2756`) | `820×830` (2017 historical) |
| --- | --- | --- | --- |
| `SIZE_WIDTH` / `SIZE_HEIGHT` | `608` / `772` | `820` / `820` | `820` / `830` |
| `MAP_LEFT` / `MAP_RIGHT` | `11` / `597` (exclusive) | `77` / `663` (exclusive) | `77` / `663` (exclusive) |
| `MAP_TOP` / `MAP_BOTTOM` | `42` / `761` (exclusive) | `75` / `794` (exclusive) | `80` / `798` (exclusive) |
| `COORDI_TOP_LAT` / `COORDI_BOTTOM_LAT` | `39.4289` / `32.6479` | `39.3769` / `32.6942` | `39.3769` / `32.6942` |
| `COORDI_LEFT_LON` / `COORDI_RIGHT_LON` | `124.0217` / `131.1222` | `123.9523` / `130.6741` | `123.9523` / `130.6741` |
| Built-in legend | Horizontal 4-segment gradient (`x=354..567`, `y=718..722`) | Vertical 36 bands (`x=680`, `r <= 3`) | Vertical 37 bands (`x=678..695`, `dy=-3..3`, `r <= 3`; pre-2018 PM2.5 ticks `[0,15,50,100,200]`) |

`server/lib/airkoreaImageLayout.js` supports three built-in `PROFILES` keyed by `(width, height)` plus explicit `options.dynamicProfile`:
- **Precedence (`validate` and `station`):** If `options.dynamicProfile` is provided, `validateDynamicProfile()` runs first, `legends.dynamicProfile` is attached, and `station()` delegates to `stationDynamic()` even if `profileId` matches a built-in canvas size or if a built-in size is also registered.
- **Built-in 3-size auto-match:** Under default `608×772` config (`!explicitSizeLock`), incoming `608×772`, `820×820`, and `820×830` GIFs auto-match their corresponding built-in profile and default `pixel_pos`/`coordi` (unless overridden by `AIRKOREA_KOREA_IMAGE_MAP_*` / `COORDI_*` env vars or non-default hardcoded `config.js` values).
- **Explicit size lock (`explicitSizeLock`):** Setting `AIRKOREA_KOREA_IMAGE_SIZE_WIDTH`/`SIZE_HEIGHT` (or non-default `size` in `config.js`) locks `validate()` to `(cfgW, cfgH)` and throws `INVALID_IMAGE` (`size-config-mismatch`) on any different canvas without invoking Vision LLM calibration.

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

## 5. Dynamic Vision-LLM Calibration & Deterministic Verification Contract

When `layout.validate` throws `unsupported-canvas` AND `!explicitSizeLock`:
1. **Cache lookup first:** `AirkoreaImageParser.prototype.getPixelMap` queries `airkoreaLlmCalibrator.getCachedProfile(width, height, streamType || 'ANY', config)` (default `server/data/airkorea-layout-cache.json`, configurable via `AIRKOREA_LAYOUT_CACHE_PATH`, ignored by Git). A cached profile still runs full `layout.validate(pixels, config, { dynamicProfile: cached, streamType })` pixel/all-frame verification—checking incoming frame 0 legend colors against the cached `legend.lut`, `snapMapArea` alignment within `<= 4 px`, and `verifyCoastlineTransform` (`coastline-transform-mismatch` / `coastline-transform-drift` on NIER LCC transforms >4 px landmark drift or >0.015 scale drift)—and fails closed without calling any LLM if validation fails.
2. **Runtime LLM fallback chain (`AIRKOREA_LLM_AUTO_CALIBRATE`):** Enabled when `'true'`/`'1'` or `'auto'` (default) with at least one API key configured (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`), in configured provider order `AIRKOREA_LLM_PROVIDERS` (default `gemini,openai,anthropic`). Default models: `gemini-4-neon` (with `AIRKOREA_LLM_GEMINI_THINKING_BUDGET=512`), `gpt-6.2-astra` (without unsupported `temperature`), `claude-fable-5-2` (without unsupported `temperature`). Request timeout defaults to `60000` ms (`AIRKOREA_LLM_TIMEOUT_MS`); per-key failure cooldown defaults to `1800000` ms (`AIRKOREA_LLM_COOLDOWN_MS`); concurrent `calibrateAsync` calls deduplicate by `(width, height, streamType, expectedStartMs, providers)` and re-validate differing waiter inputs against the admitted profile.
3. **Pure-JS PNG encoding (`airkoreaPngEncoder.js`):** Encodes frame 0 and final frame as RGBA PNG buffers using Node built-ins (`zlib`, CRC32) with zero native/CI package additions (`gateway-node16` safe).
4. **Deterministic admission gate (`airkoreaLayoutRefiner.js` + `airkoreaCoastlineCalibrator.js`):**
   - Rejects canvas, pollutant, orientation, direction, or tick mismatch (enforces canonical red upper bounds `320` for PM10 with `maxTick <= 325`, and `200` for PM2.5 with `maxTick <= 205` across both modern `[0,16,36,76,200]` and historical pre-2018 discrete `0/15/50/100/200` scales).
   - Verifies both header ink presence (`hasChangingHeaderInk`, rejecting blank-header multi-frame spoofs with `header-timestamp-pixels-missing`) and KST timestamps (`(lastMs - firstMs) === (F - 1) * 3600000` plus URL cycle `expectedStartMs` when available).
   - Snaps LLM `map_bbox_px`, `legend_bar_bbox_px`, and internal `legend_box_bbox_px`, validates all frames (`maxFlatRun`, 4 hue bands Blue->Green->Yellow->Red, frame-to-frame drift), and enforces a unified `>= 0.15` map legend pixel coverage threshold (`MIN_MAP_LEGEND_COVERAGE`) across both initial calibration and cached revalidation.
   - Fits static dark coastline pixels against Korean peninsula (`363` points) + Jeju (`37` points) chamfer DT with anti-spoof density bounds (`0.002 <= darkDensity < 0.25`) to produce an NIER 09km LCC (`lcc_nier_09km`) transform and bounding envelope.
   - Direct `calibrateAsync()` calls pre-check config compatibility (`assertConfigCompatibleWithCanvas`) and re-validate via `layout.validate(pixels, config, { dynamicProfile: calRes.profile, streamType })` BEFORE persisting atomically (`temp + pid + seq + rename`) to `AIRKOREA_LAYOUT_CACHE_PATH`. Unlocked `MAP_*`/`COORDI_*` overrides against mismatched canvas sizes reject with `geometry-override-size-mismatch` (`0` LLM calls, `0` writes), and malformed geometry overrides always reject with `invalid-geometry`. Any verification failure rejects with `Error('INVALID_IMAGE')` and `0` station writes.
5. **Portable schema (`docs/reference/airkorea-layout-profile.schema.json`):** Validates `schemaVersion: 1` `AirKoreaLayoutProfile` objects shared with future `server2` (`#3385`).

## 6. Parser Failure Observability

`server/lib/airkorea.finedust.image.parser.js` tracks per-stream (`PM10`, `PM25`, `default`) `consecutiveInvalidByKey` and one-time `warnedRectFallback` at worker-process module scope across scheduled `new AirkoreaHourlyForecastCtrl().do()` runs (resetting each stream's counter on valid decode). All parser success callbacks (`cb(null, result)`) execute outside `try/catch` blocks so downstream consumer exceptions never trigger duplicate callbacks or false layout-failure counters. On `INVALID_IMAGE` or `frameStart` path validation failure, `AirkoreaDustImageController` / `AirkoreaImageParser` record stream, reason, observed vs configured dimensions, and consecutive count, redacting any secret patterns (`airkoreaLlmCalibrator.redactSecrets`), and emit `ImgParser> ALERT repeated AirKorea image layout failure` at `count >= 2`. Known or cached layout failures never invoke Vision LLMs.

## 7. Verification Approach

- Isolated Node 16 (`gateway-node16`, without `get-pixels`), Node 22, and Node 24 regression suites (`server/test/offline/airkorea-image.test.js`, `airkorea-llm-calibrator.test.js`) across `TZ=UTC` and `TZ=America/Los_Angeles` plus full `server/test/offline/run.js` (`baseline` and `TW_CLOCK_SHIFT_DAYS=400`).
- Multi-cycle real-GIF offline smoke (`server/test/offline/airkorea-image-smoke.js`) across `2026/12/08` cycles `05`, `11`, `17`, `23`, yellow/red-dust `2026/12/01/17`, `2026/11/30/23` (`820×820` auto and `--explicit-820`), and `2017/11` `820×830` (auto).
- Live 3-provider × 4-format Vision LLM harness (`server/test/offline/airkorea-llm-harness.js`, opt-in manual run) testing `gemini-4-neon`, `gpt-6.2-astra`, and `claude-fable-5-2` across `820×830`, `820×820`, `608×772`, and repositioned unseen `740×890`, verifying genuine `stationDynamic` decode parity (`dynLegends.dynamicProfile === res.profile`) against explicit frame-completeness (`coverageRate >= 0.95`) and grade-agreement (`>= 0.98` for LCC `608x772`/`740x890`, `>= 0.84` for legacy rectangular `820x820`/`820x830`) parity gates, builtin controls, and negative fail-closed corruptions with zero secrets in output.
