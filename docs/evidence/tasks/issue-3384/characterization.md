# AirKorea unified JSON image layout (`608×772` / `820×820` / `820×830`), Vision LLM & S3 characterization (#3384)

Captured from public AirKorea NIER 09km `2days.ani.gif` files on 2026-12-08 UTC (read-only HTTP fetches) plus historical `820×830` GIFs from repository commit `a1bf0a18b`; all local replays ran against isolated in-memory stores with synthetic `server/test/offline` models.

## Transition window and captured GIF inventory

AirKorea transitioned its NIER 09km `2days.ani.gif` layout across three distinct generations: historical 2017 `820×830` (37 vertical discrete bands, pre-2018 PM2.5 ticks `[0, 15, 50, 100, 200]`), `#2756` `820×820` (36 vertical discrete bands at `x=680`, modern PM2.5 `[0, 16, 36, 76, 200]`, active through `2026-11-30 23시 발표`), and current `608×772` (horizontal continuous 4-segment gradient legend, NIER LCC projection, dark wind-arrow/coastline overlays, active from `2026-12-01/05` onwards). Inspection of extracted first/last frames across all four 6-hour issuance cycles (`05`, `11`, `17`, `23` KST) confirms the existing `cycle + 1` KST start-hour rule and variable per-cycle frame counts terminating at `23:00` KST on day +1 (`05`, `11`) or day +2 (`17`, `23`).

| Cycle (`YYYY/MM/DD/HH`) | Code | Provider code | Publication | Canvas | Frames | First → last label (KST) | Bytes | SHA-256 | Provenance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `2017/11/07/23` | `PM10` | `PM10` | `2017-11-08 05시 발표` | `820×830` | 48 | `2017-11-08 00:00` → `2017-11-09 23:00` | 6,463,477 | `5e898e89c580bdcfaa37017d23e230b0d55efd496c160e4d23a42738e0b3eb96` | Git `a1bf0a18b:server/image_pm10.gif` |
| `2017/11/19/23` | `PM25` | `PM2P5` | `2017-11-20 05시 발표` | `820×830` | 48 | `2017-11-20 00:00` → `2017-11-21 23:00` | 6,589,075 | `a78633f465a1430425ceafb1aacf6c3c827f2b1c0235ebc85d31b9aada3ab5ed` | Git `a1bf0a18b:server/image_pm25.gif` |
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
3. **Continuous 4-segment horizontal legend validation:** The horizontal legend bar spans `x=354..567`, `y=714..726` with white margins at `y=711, 729` and labels PM10 `[0, 31, 81, 151, 320]` and PM2.5 `[0, 16, 36, 76, 200]` aligned with `AqiConverter.value2grade('airkorea', ...)`. Because Floyd-Steinberg GIF dithering introduced single-row yellow deviations (`y=718` in two frames) and low-concentration GIFs coarsely quantize unused red bins (`2026/12/01/17`), [`validate`](../../../../server/lib/airkoreaImageLayout.js) delegates [`608x772-ANY.json`](../../../../server/data/airkorea-layouts/608x772-ANY.json) to [`validateAndExtractDynamicProfile`](../../../../server/lib/airkoreaLayoutRefiner.js), averaging the 5 interior rows `y=718..722`, checking margin/bar 0–255 integer channels and opacity, checking per-column gradient curve adherence alongside Blue → Green → Yellow → Red segment endpoints and per-segment flat-run limits (`<= 14/20/20/22` columns within `L∞ <= 8`, above the `9/14/14/18` observed maxima across all 468 real frames) across every frame (**468 / 468 frames passed, 0 failures** across all 10 `608×772` GIFs, with per-frame map legend coverage `>= 0.8143` across every frame `0..53` of all 14 real GIFs — well above the `>= 0.15` all-frame floor enforced across both canonical seeds and dynamic profiles — and `0` LUT hue mismatches).
4. **Overlay/halo-safe sampling:** Coastlines and wind arrows render in dark gray (`51, 52, 52`) with 1-px anti-aliased fringes (`(11, 135, 11)` on green backgrounds), whereas internal municipal boundaries use high-brightness gray (`max(RGB) > 200`). Rejecting pixels with non-opaque or dark-overlay neighbors (`max(RGB) < 155 && L∞ > 20`) within `center L∞ <= 10` and selecting the closest clean Chebyshev ring (`r=0..6`) lower-median produced **5,615 / 5,616 valid station samples** across the 10 `608×772` GIFs × 12 test stations (`47/48` on Sinan `2026/12/08/23` `PM2P5` where 1 frame was densely occluded; `100%` across Seoul, Daejeon, Busan, Jeju, Mokpo, Gwangju, Daegu, Incheon, Gangneung, Ulleungdo, and Baeknyeongdo).

## Live Vision LLM harness verification (`24/24 PASS`, `2026-12-09T07:35:22.427Z`)

Evaluated blindly with [`server/test/offline/airkorea-llm-harness.js`](../../../../server/test/offline/airkorea-llm-harness.js) across all three Vision LLM providers (`gemini-4-neon` with `thinkingBudget=512` on free tier, `gpt-6.2-astra`, and `claude-fable-5-2`) and all four target geometries (`820×830`, `820×820`, `608×772`, and an unseen `740×890` canvas reconstructed by cropping/repositioning real `608×772` map/legend pixels; recorded `codeRevision: 7e8fe1e8d5d34d6c27de4f4b4ba6844a67c79f3d`, `runtimeSourceBundleSha256: 0bf265a9adcc5e127324813f2f9b78f7b3e258f61acefdcdd381346df458bf82` matching all 13 runtime/seed files on `7e8fe1e8d`). Every run passed BOTH deterministic refiner + Korean coastline checks (`calibrationPassedRuns: 24/24`) and the explicit parity gates (`parityPassedRuns: 24/24`, `coverageRate >= 0.95`, `gradeAgreementRate >= 0.98` for `608×772`/`740×890` and `>= 0.84` for `820×820`/`820×830`), decoded through unified [`station`](../../../../server/lib/airkoreaImageLayout.js) / `stationFromProfile` (`builtinChecks: 6`, `negativeChecks: 2` rejecting `corrupted-last-frame-1201-17-pm25` with `legend-flat-segment` and `blank-white-608x772` with `snap-legend-bar-failed`, zero secrets emitted):

| Format / pair | Provider (Model) | Latency | Coastline / Jeju score | Dynamic vs seed grade parity | Mean / Max diff |
| --- | --- | --- | --- | --- | --- |
| `820×830` PM10 (`2017/11/07/23`) | Gemini / OpenAI / Anthropic | 12.61 / 6.75 / 2.93 s | `0.8864` / `1.0000` | `86.46%` (`192/192` frames, `coverage=1`) | `7.87` / `40` |
| `820×830` PM2.5 (`2017/11/19/23`) | Gemini / OpenAI / Anthropic | 11.25 / 6.49 / 2.86 s | `0.8537` / `0.9189` | `88.54%` (`192/192` frames, `coverage=1`) | `4.40` / `17` |
| `820×820` PM10 (`2026/11/30/23`) | Gemini / OpenAI / Anthropic | 12.71 / 6.12 / 2.90 s | `1.0000` / `1.0000` | `89.06%` (`192/192` frames, `coverage=1`) | `7.09` / `43` |
| `820×820` PM2.5 (`2026/11/30/23`) | Gemini / OpenAI / Anthropic | 24.66 / 5.65 / 2.73 s | `1.0000` / `1.0000` | `86.98%` (`192/192` frames, `coverage=1`) | `5.03` / `55` |
| `608×772` PM10 (`2026/12/08/17`) | Gemini / OpenAI / Anthropic | 10.44 / 7.71 / 2.58 s | `1.0000` / `1.0000` | `100.00%` (`216/216` frames, `coverage=1`) | `2.24` / `9` |
| `608×772` PM2.5 (`2026/12/08/17`) | Gemini / OpenAI / Anthropic | 10.73 / 9.46 / 2.36 s | `1.0000` / `1.0000` | `100.00%` (`216/216` frames, `coverage=1`) | `1.17` / `4` |
| Unseen `740×890` PM10 (repositioned) | Gemini / OpenAI / Anthropic | 10.50 / 8.26 / 2.68 s | `1.0000` / `1.0000` | `100.00%` (`216/216` frames, `coverage=1`) | `2.01` / `7` |
| Unseen `740×890` PM2.5 (repositioned) | Gemini / OpenAI / Anthropic | 10.61 / 8.44 / 2.76 s | `1.0000` / `1.0000` | `100.00%` (`216/216` frames, `coverage=1`) | `0.75` / `3` |

On `820×820` and `820×830`, thin-border `snapMapArea` skips the outer solid-black background margin (`x=0..65`, `y>=805`/`810`) and white gutter (`x=66..75`) to converge on the true inner plot border (`left = 77`, `right = 663`, `top = 73..78`, `bottom = 795..800`) and fits the NIER 09km LCC coastline projection (`coastlineScore` up to `1.0`) across all three providers, whereas the historical seed profiles use legacy rectangular interpolation (`86.46%–89.06%` grade agreement against legacy rectangular lookup, `100.00%` agreement on both `608×772` LCC and unseen `740×890`). Portable verified profiles follow [`airkorea-layout-profile.schema.json`](../../../reference/airkorea-layout-profile.schema.json).

## Live AWS S3 profile store & readback verification (`2026-12-09 UTC`)

Executed via [`server/scripts/airkorea-layout-sync.js`](../../../../server/scripts/airkorea-layout-sync.js) (`--upload-seeds --verify-s3`) against bucket `tw-server2-141248341265-apne2` (`ap-northeast-2`, prefix `airkorea-layouts/v1`); `aws s3api head-object` and S3 readback verified identical SHA-256 digests, `SSE: AES256`, and `ContentType: application/json`:

| S3 Key (`s3://tw-server2-141248341265-apne2/...`) | Bytes | SHA-256 | SSE / Type |
| --- | --- | --- | --- |
| `airkorea-layouts/v1/608x772-ANY.json` | 4,580 | `51102de7c8fbf3b5c8dd310e30ec2303efbf7dffa3d3abbb2f74e518df70e796` | `AES256` / `application/json` |
| `airkorea-layouts/v1/820x820-ANY.json` | 8,526 | `bda42dc1d3ac5b6a081debaa5abf670afc00b7a8c36457cf34dd4dbe6608bd18` | `AES256` / `application/json` |
| `airkorea-layouts/v1/820x830-ANY.json` | 8,692 | `a71325864ca5d794fa96a9eb53a7278d037135d8fbcc5d60620a6cf5353e55bd` | `AES256` / `application/json` |
| `airkorea-layouts/v1/index.json` | 996 | `b60d3b6955c7d4f190fef6d250700cd646a7e3e324ff91b4823fedb7dd715b13` | `AES256` / `application/json` |

End-to-end `--upload-seeds --verify-s3` readback SHA-256 parity (`ok: true`, zero secret output) and `aws s3api head-object` metadata (`SSE: AES256`, `ContentType: application/json`) passed on the uploaded canonical seeds (`minMapLegendCoverage: 0.15`), and `--verify-s3` passed read-only again (`ok: true`, matching all 4 SHA-256 digests) against committed Round-11 runtime `7e8fe1e8d`.

## Local smoke verification across all manifests (`820×830`, `820×820`, `608×772`)

Executed with [`server/test/offline/airkorea-image-smoke.js`](../../../../server/test/offline/airkorea-image-smoke.js) (11 in-bounds stations on `608×772`, 10 in-bounds stations on `820×820` / `820×830` where Ulleungdo longitude `130.9057` lies east of `130.6741`):

| Manifest | Config profile | Host TZ | Stations × frames | Stored rows | Observed grades (PM10 / PM2.5) | Outcome |
| --- | --- | --- | --- | --- | --- | --- |
| `gifs-830/manifest.json` (`2017-11-08`/`20`) | Default (auto `820×830`) | `UTC` | 10 × 48 × 2 | 960 | Grades `1–3` / Grades `1–3` | PASS |
| `manifest-05.json` (`2026-12-08 05:00`) | Default (auto `608×772`) | `UTC` / `Asia/Seoul` | 11 × 42 × 2 | 924 | Grades `1–2` / Grades `1–2` | PASS |
| `manifest-11.json` (`2026-12-08 11:00`) | Default (auto `608×772`) | `UTC` | 11 × 36 × 2 | 792 | Grades `1–2` / Grades `1–2` | PASS |
| `manifest-17.json` (`2026-12-08 17:00`) | Default (auto `608×772`) | `UTC` / `America/Los_Angeles` | 11 × 54 × 2 | 1,188 | Grades `1–2` / Grades `1–2` | PASS |
| `manifest-23.json` (`2026-12-08 23:00`) | Default (auto `608×772`) | `UTC` | 11 × 48 × 2 | 1,056 | Grade `1` / Grades `1–2` | PASS |
| `manifest-1201-17.json` (`2026-12-01 17:00`) | Default (auto `608×772`) | `UTC` | 11 × 54 × 2 | 1,188 | Grades `1–3` / Grades `1–4` | PASS |
| `manifest-1130-23.json` (`2026-11-30 23:00`) | Default (auto `820×820`) | `UTC` | 10 × 48 × 2 | 960 | Grades `1–3` / Grades `1–3` | PASS |
| `manifest-1130-23.json` (`--explicit-820`) | Explicit `820×820` | `UTC` | 10 × 48 × 2 | 960 | Grades `1–3` / Grades `1–3` | PASS |

The isolated unit/integration suites [`server/test/offline/airkorea-image.test.js`](../../../../server/test/offline/airkorea-image.test.js) (`63` assertions) and [`server/test/offline/airkorea-llm-calibrator.test.js`](../../../../server/test/offline/airkorea-llm-calibrator.test.js) (`15` suites) pass across Node 16 (`gateway-node16`, without `get-pixels` or `aws-sdk`), Node 22 (`run.js` baseline and `+400d` clock shift), and Node 24 under both `TZ=UTC` and `TZ=America/Los_Angeles`. In addition, `--verify-s3` against the uploaded S3 seeds confirmed `ok: true` readback SHA-256 parity on committed `7e8fe1e8d`. These local and live-S3 checks verify decoder, projection, legend validation, S3 seed readback parity, dynamic Vision LLM calibration/cache gating, alert logging, and memory store/readback behavior; live MongoDB writes and scheduled gather host execution remain outside offline scope until authorized rollout. See [operational calibration and rollout](../../../operations/airkorea-image-forecast.md) and prior [variable-frame #2756 evidence](../issue-2756/variable-frames.md).
