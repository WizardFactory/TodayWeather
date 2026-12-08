# AirKorea 608×772 forecast GIF decoder specification (#3384)

| Field | Recorded value |
| --- | --- |
| Task / stage / owner | `issue-3384` / `spec` / main coordinator (`antigravity`) |
| Date / revision | 2026-12-09 / rev 1 (`e5bd3486d27bcd5f29fc4757375eae8e03bb892f`) |
| Source / authority | `intent/issue-3384.md` (rev 1), `reports/sdlc/issue-3384/investigation.md` |
| Consumed inputs | `intent/issue-3384.md`, `reports/sdlc/issue-3384/investigation.md`, `server/lib/airkoreaImageLayout.js`, `server/lib/airkorea.finedust.image.parser.js`, `server/config/config.js` |
| Acceptance criteria | `AC1`, `AC2`, `AC3`, `AC4`, `AC5`, `AC6` |
| Candidate / base | `e5bd3486d27bcd5f29fc4757375eae8e03bb892f` |
| Status / decision | complete / `PROCEED` |
| Reason / evidence / next action | Requirements and invariants are complete and verifiable; advance to `plan` (skipping `design` as topology/routes are unchanged) |
| Issue update assessment | Pending PR creation (`Refs #3384`) |

## 1. Layout Profiles and Default Calibration

`server/config/config.js` (`image.airkorea_korea_image`) defaults to the characterized `608×772` profile:

| Setting (`AIRKOREA_KOREA_IMAGE_*`) | New `608×772` default | Legacy `820×820` explicit profile |
| --- | --- | --- |
| `SIZE_WIDTH` / `SIZE_HEIGHT` | `608` / `772` | `820` / `820` |
| `MAP_LEFT` / `MAP_RIGHT` | `11` / `597` (exclusive) | `77` / `663` (exclusive) |
| `MAP_TOP` / `MAP_BOTTOM` | `42` / `761` (exclusive) | `75` / `794` (exclusive) |
| `COORDI_TOP_LAT` / `COORDI_BOTTOM_LAT` | `39.4289` / `32.6479` | `39.3769` / `32.6942` |
| `COORDI_LEFT_LON` / `COORDI_RIGHT_LON` | `124.0217` / `131.1222` | `123.9523` / `130.6741` |

`server/lib/airkoreaImageLayout.js` supports two explicit layout profiles keyed by `(width, height)`:
- **`608x772` (default):** Requires `pixels.shape` to be `[frames > 0, 608, 772, 4]` matching `config.size` (`608×772`).
- **`820x820` (retained explicit profile):** Supported when BOTH `pixels.shape` (`[frames > 0, 820, 820, 4]`) and `config.size` (`820×820`) select the legacy format. Under default `608×772` config, an `820×820` image fails with `INVALID_IMAGE` before any write.

Any other canvas size, frame count (`<= 0` or non-integer), channel count (`!== 4`), size/config mismatch, or out-of-bounds/non-finite `pixel_pos`/`coordi` throws `Error('INVALID_IMAGE')` with structured `.reason` metadata.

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

## 5. Parser Failure Observability

`server/lib/airkorea.finedust.image.parser.js` tracks `consecutiveInvalidCount` (resetting to `0` on valid decode): on `INVALID_IMAGE` validation failure, it logs the rejection reason, observed dimensions, configured dimensions, and consecutive failure count; when `consecutiveInvalidCount >= 2`, it emits an explicit alert-level error log.

## 6. Verification Approach

- Isolated Node 16 & Node 22 unit/integration tests (`server/test/offline/airkorea-image.test.js`) with synthetic `608×772` and `820×820` frames, overlay/halo patches, malformed legends, overrides, and consecutive-rejection log assertions.
- Multi-cycle real-GIF offline smoke (`server/test/offline/airkorea-image-smoke.js`) across `2026/12/08` cycles `05`, `11`, `17`, `23`, yellow/red-dust `2026/12/01/17`, and rejected/explicit `2026/11/30/23`.
- Full offline suite (`npm --prefix server run test:offline` + 400-day clock shift + `source-fingerprints.js` + `air-forecast-fallback-smoke.js`).
