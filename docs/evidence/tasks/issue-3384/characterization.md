# AirKorea 608×772 image layout characterization (#3384)

Captured from public AirKorea NIER 09km `2days.ani.gif` files on 2026-12-08 UTC (read-only HTTP fetches; all local replays ran against isolated in-memory stores with synthetic `server/test/offline` models).

## Transition window and captured live GIF inventory

AirKorea switched its published NIER 09km `2days.ani.gif` layout from `820×820` to `608×772` between `2026-11-30 23시 발표` (`820×820`) and `2026-12-01 17시 발표` (`608×772`; `2026-12-01/05` on the provider timeline). Inspection of extracted first/last frames across all four 6-hour issuance cycles (`05`, `11`, `17`, `23` KST) confirms the existing `cycle + 1` KST start-hour rule and variable per-cycle frame counts terminating at `23:00` KST on day +1 (`05`, `11`) or day +2 (`17`, `23`).

| Cycle (`YYYY/MM/DD/HH`) | Code | Provider code | Publication | Canvas | Frames | First → last label (KST) | Bytes | SHA-256 | Captured (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `2026/12/08/05` | `PM10` | `PM10` | `2026-12-08 05시 발표` | `608×772` | 42 | `2026-12-08 06:00` → `2026-12-09 23:00` | 6,176,993 | `279464748926e3fa67eb7d3cc930150dd92c38ecedc289cca01949f0e3990e03` | `2026-12-08T20:35:09Z` |
| `2026/12/08/05` | `PM25` | `PM2P5` | `2026-12-08 05시 발표` | `608×772` | 42 | `2026-12-08 06:00` → `2026-12-09 23:00` | 5,756,502 | `97da47d586b5d2e3f554d3bcb3318d6439ff0a4de980adc52077fad23a767410` | `2026-12-08T20:35:11Z` |
| `2026/12/08/11` | `PM10` | `PM10` | `2026-12-08 11시 발표` | `608×772` | 36 | `2026-12-08 12:00` → `2026-12-09 23:00` | 5,259,600 | `faf68a1e646e2e49676e0ef60b3d20b3d1622bc6656cb8d454b3d6b3342b41d0` | `2026-12-08T20:35:12Z` |
| `2026/12/08/11` | `PM25` | `PM2P5` | `2026-12-08 11시 발표` | `608×772` | 36 | `2026-12-08 12:00` → `2026-12-09 23:00` | 4,928,993 | `fb175388108acff11a89721746893fc638786ea452cae5ab0258d153a3a77344` | `2026-12-08T20:35:14Z` |
| `2026/12/08/17` | `PM10` | `PM10` | `2026-12-08 17시 발표` | `608×772` | 54 | `2026-12-08 18:00` → `2026-12-10 23:00` | 7,644,904 | `d53c6a6b0c9c5a7800290ea3b4f413ac78e5b3a637ed55dfc8a6ccf70151a138` | `2026-12-08T20:35:16Z` |
| `2026/12/08/17` | `PM25` | `PM2P5` | `2026-12-08 17시 발표` | `608×772` | 54 | `2026-12-08 18:00` → `2026-12-10 23:00` | 7,360,367 | `7eb5009e5ab0410c28237a40bef0d881539c37c6340f1ae2856f51b0a1fe8427` | `2026-12-08T20:35:17Z` |
| `2026/12/08/23` | `PM10` | `PM10` | `2026-12-08 23시 발표` | `608×772` | 48 | `2026-12-09 00:00` → `2026-12-10 23:00` | 6,750,742 | `5e391c9bd5274bb159b0c7f9d39bec10eb5da6dd70295a3055f89d5e3d21a273` | `2026-12-08T20:35:19Z` |
| `2026/12/08/23` | `PM25` | `PM2P5` | `2026-12-08 23시 발표` | `608×772` | 48 | `2026-12-09 00:00` → `2026-12-10 23:00` | 6,540,839 | `0aca4c0c0aa64dbad37c9023b4251947d7d35ebe3cfe61829618b2e26ec80faf` | `2026-12-08T20:35:21Z` |
| `2026/12/01/17` | `PM10` | `PM10` | `2026-12-01 17시 발표` | `608×772` | 54 | `2026-12-01 18:00` → `2026-12-03 23:00` | 8,179,285 | `ca492302bf43948683a5f90d06998369ad4eed3e51f6e10af5c3db0e5c668d62` | `2026-12-08T20:35:23Z` |
| `2026/12/01/17` | `PM25` | `PM2P5` | `2026-12-01 17시 발표` | `608×772` | 54 | `2026-12-01 18:00` → `2026-12-03 23:00` | 8,313,737 | `2fc9e694b1018c874ee1e2a9fc73b57a12037e14bd4d101e404ec2cb083b6975` | `2026-12-08T20:35:25Z` |
| `2026/11/30/23` | `PM10` | `PM10` | `2026-11-30 23시 발표` | `820×820` | 48 | `2026-12-01 00:00` → `2026-12-02 23:00` | 6,043,022 | `3d0f30cd5b869356737fec927902340736e189749269347bb9407252f9ca9919` | `2026-12-08T20:35:26Z` |
| `2026/11/30/23` | `PM25` | `PM2P5` | `2026-11-30 23시 발표` | `820×820` | 48 | `2026-12-01 00:00` → `2026-12-02 23:00` | 5,973,780 | `57f715018c90d69e00a1213a1712a021b2216782c776cdba5eb608f4a3424740` | `2026-12-08T20:35:28Z` |

Source image URLs follow `https://www.airkorea.or.kr/dustImage/<YYYY/MM/DD/HH>/09km/AQF.<YYYYMMDD>.NIER_09_01.<PM10|PM2P5>.2days.ani.gif`.

## Geometry, projection, and legend characterization

1. **Plot raster and legend box:** The `608×772` GIF preserves the legacy `586×719` map raster translated to `left=11, right=597` (exclusive) and `top=42, bottom=761` (exclusive). An opaque bottom-right white legend overlay occupies `338 <= x <= 589, 679 <= y <= 752` over the Korea Strait south of Busan and southeast of Jeju; pixels inside this box are excluded from concentration sampling.
2. **Projection fit across 15 landmarks:** Fitting NIER 09km Lambert Conformal Conic (`slat1=30°`, `slat2=60°`, `olon=126°`) yields `s=6297.7707, ox=174.1305, oy=-6559.3006` with **RMSE = 1.16 px, max = 2.29 px** across 15 identifiable coastline, island, and city landmarks (`2026/12/08/17 PM10`, SHA-256 `d53c6a6b0c9c5a7800290ea3b4f413ac78e5b3a637ed55dfc8a6ccf70151a138`, static coastline mask), compared against **RMSE = 16.17 px, max = 27.59 px** for rectangular linear interpolation on the same `586×719` plot box. The fitted bounding envelope is `top_lat=39.4289, bottom_lat=32.6479, left_lon=124.0217, right_lon=131.1222`. [`server/lib/airkoreaImageLayout.js`](../../../../server/lib/airkoreaImageLayout.js) uses this NIER LCC projection for default geometry and linearly rescales it when only `AIRKOREA_KOREA_IMAGE_MAP_*` overrides are set; explicit `AIRKOREA_KOREA_IMAGE_COORDI_*` overrides switch `608×772` to rectangular interpolation and emit a one-time worker-process warning.

   | Landmark | Lat (°N) | Lon (°E) | Observed pixel `(x, y)` | LCC predicted `(x, y)` | Radial error (px) |
   | --- | --- | --- | --- | --- | --- |
   | Baeknyeongdo center | `37.947` | `124.678` | `(62.5, 200.5)` | `(62.5, 200.8)` | `0.28` |
   | Ulleungdo center | `37.501` | `130.866` | `(587.0, 237.0)` | `(587.7, 236.9)` | `0.66` |
   | Deokjeokdo center | `37.227` | `126.134` | `(185.5, 277.5)` | `(185.6, 278.9)` | `1.35` |
   | Jangsangot W-tip | `38.128` | `124.660` | `(62.0, 182.0)` | `(61.3, 181.4)` | `0.92` |
   | Seoul city center | `37.5665` | `126.978` | `(258.0, 242.0)` | `(257.2, 242.0)` | `0.79` |
   | Taean Mohang W-tip | `36.790` | `126.120` | `(184.0, 328.0)` | `(184.4, 325.8)` | `2.29` |
   | Daejeon city center | `36.3504` | `127.3845` | `(294.0, 372.0)` | `(294.0, 371.9)` | `0.05` |
   | Guryongpo E coast | `36.020` | `129.575` | `(486.0, 400.0)` | `(485.1, 401.6)` | `1.80` |
   | Daegu city center | `35.8714` | `128.6014` | `(402.0, 420.0)` | `(401.0, 420.8)` | `1.31` |
   | Byeonsan W-tip | `35.630` | `126.465` | `(215.0, 450.0)` | `(214.8, 450.4)` | `0.42` |
   | Gwangju metro center | `35.160` | `126.851` | `(248.0, 501.0)` | `(249.2, 500.8)` | `1.19` |
   | Heuksando center | `34.675` | `125.425` | `(122.5, 554.5)` | `(123.1, 553.3)` | `1.30` |
   | Tsushima center | `34.417` | `129.333` | `(471.0, 576.5)` | `(471.3, 575.2)` | `1.33` |
   | Iki Island center | `33.785` | `129.720` | `(509.0, 641.5)` | `(508.9, 642.0)` | `0.50` |
   | Jeju center | `33.377` | `126.544` | `(223.0, 693.0)` | `(223.4, 693.8)` | `0.93` |
3. **Continuous 4-segment horizontal legend validation:** The horizontal legend bar spans `x=354..567`, `y=714..726` with white margins at `y=711, 729` and labels PM10 `[0, 31, 81, 151, 320]` and PM2.5 `[0, 16, 36, 76, 200]` aligned with `AqiConverter.value2grade('airkorea', ...)`. Because Floyd-Steinberg GIF dithering introduced single-row yellow deviations (`y=718` in two frames) and low-concentration GIFs coarsely quantize unused red bins (`2026/12/01/17`), [`validate608`](../../../../server/lib/airkoreaImageLayout.js) averages the 5 interior rows `y=718..722`, checks margin/bar 0–255 integer channels and opacity, checks per-column gradient curve adherence alongside Blue → Green → Yellow → Red segment endpoints and per-segment flat-run limits (`<= 14/20/20/22` columns within `L∞ <= 8`, above the `8/14/14/18` observed maxima across all 468 real frames) across every frame (**468 / 468 frames passed, 0 failures** across all 10 `608×772` GIFs).
4. **Overlay/halo-safe sampling:** Coastlines and wind arrows render in dark gray (`51, 52, 52`) with 1-px anti-aliased fringes (`(11, 135, 11)` on green backgrounds), whereas internal municipal boundaries use high-brightness gray (`max(RGB) > 200`). Rejecting pixels with non-opaque or dark-overlay neighbors (`max(RGB) < 155 && L∞ > 20`) within `center L∞ <= 10` and selecting the closest clean Chebyshev ring (`r=0..6`) lower-median produced **5,615 / 5,616 valid station samples** across the 10 `608×772` GIFs × 12 test stations (`47/48` on Sinan `2026/12/08/23` `PM2P5` where 1 frame was densely occluded; `100%` across Seoul, Daejeon, Busan, Jeju, Mokpo, Gwangju, Daegu, Incheon, Gangneung, Ulleungdo, and Baeknyeongdo).

## Vision API calibration cross-check

Evaluated on extracted first frames of `2026/12/08/17` (`PM10` and `PM2P5`):

- `gpt-6.2-astra` and `claude-fable-5-2`: both returned 100% accurate tick labels, KST header timestamps, and 0–2 px plot/legend bounding boxes.
- `gemini-4-neon`: recorded as `skipped_unavailable` (`HTTP 429` free-tier limit 0 on project `TodayWeather`; billing was intentionally not enabled per operator instruction).

## Local smoke verification across all 6 manifests

Executed with [`server/test/offline/airkorea-image-smoke.js`](../../../../server/test/offline/airkorea-image-smoke.js) (11 in-bounds stations on `608×772`, 10 in-bounds stations on explicit `820×820` where Ulleungdo longitude `130.9057` lies east of `130.6741`):

| Manifest | Config profile | Host TZ | Stations × frames | Stored rows | Observed grades (PM10 / PM2.5) | Outcome |
| --- | --- | --- | --- | --- | --- | --- |
| `manifest-05.json` (`2026-12-08 05:00`) | Default `608×772` | `Asia/Seoul` | 11 × 42 × 2 | 924 | Grades `1–2` / Grades `1–2` | PASS |
| `manifest-11.json` (`2026-12-08 11:00`) | Default `608×772` | `UTC` | 11 × 36 × 2 | 792 | Grades `1–2` / Grades `1–2` | PASS |
| `manifest-17.json` (`2026-12-08 17:00`) | Default `608×772` | `America/Los_Angeles` | 11 × 54 × 2 | 1,188 | Grades `1–2` / Grades `1–2` | PASS |
| `manifest-23.json` (`2026-12-08 23:00`) | Default `608×772` | `UTC` | 11 × 48 × 2 | 1,056 | Grade `1` / Grades `1–2` | PASS |
| `manifest-1201-17.json` (`2026-12-01 17:00`) | Default `608×772` | `UTC` | 11 × 54 × 2 | 1,188 | Grades `1–3` / Grades `1–4` | PASS |
| `manifest-1130-23.json` (`2026-11-30 23:00`) | Default `608×772` | `UTC` | — | 0 | — | Expected reject (`INVALID_IMAGE`) |
| `manifest-1130-23.json` (`--explicit-820`) | Explicit `820×820` | `UTC` | 10 × 48 × 2 | 960 | Grades `1–3` / Grades `1–3` | PASS |

The isolated unit test suite in [`server/test/offline/airkorea-image.test.js`](../../../../server/test/offline/airkorea-image.test.js) passes under both `TZ=UTC` and `TZ=America/Los_Angeles`. These local checks verify decoder, projection, legend validation, alert logging, and memory store/readback behavior; live MongoDB writes and scheduled gather host execution remain outside offline scope until authorized rollout. See [operational calibration and rollout](../../../operations/airkorea-image-forecast.md) and prior [variable-frame #2756 evidence](../issue-2756/variable-frames.md).
