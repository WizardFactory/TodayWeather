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
and [#3384 `608×772` characterization](../evidence/tasks/issue-3384/characterization.md).
The `#3384` `608×772` update has isolated unit and 6-manifest local GIF replay
verification only; live production deployment and gather-host verification are
not claimed yet.

The decoder defaults to the characterized `608×772` layout and retains full
explicit support for legacy `820×820` images when configured via `820×820`
size/map/coordi settings or `AIRKOREA_KOREA_IMAGE_*` overrides. Both profiles
take the frame count dynamically from each decoded pollutant GIF as a positive
integer, without fixing 48 or sharing counts between pollutants, and validate
every decoded frame before station writes.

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

- **`608×772` default profile:**
  - Every frame's horizontal legend (`x=354..567`, 5-row vertical average across
    interior rows `y=718..722` to absorb GIF Floyd-Steinberg dithering) and white
    margins (`y=711, 729`) are checked for valid 0–255 channels, opacity and the
    Blue → Green → Yellow → Red gradient endpoints while tolerating coarse GIF
    quantization of unused high-concentration segments.
  - Pixel colors map via perpendicular distance (`center L∞ <= 10`) onto the
    6-piece continuous curve matching `AqiConverter.value2grade('airkorea', ...)`
    grade bands (`PM10`: `[0..30], [31..80], [81..150], [151..320]`; `PM2.5`:
    `[0..15], [16..35], [36..75], [76..200]`).
  - With default `608×772` geographic bounds, station lookup projects `(lat, lon)`
    using the fitted NIER 09km Lambert Conformal Conic (`slat1=30°N`,
    `slat2=60°N`, `olon=126°E`, RMSE `1.16 px` across 15 landmarks). `MAP_*`-only
    overrides keep NIER LCC projection scaled linearly to the configured box,
    whereas explicit `AIRKOREA_KOREA_IMAGE_COORDI_*` overrides fall back to
    rectangular interpolation (emitting a one-time parser warning).
  - Sampling excludes the bottom-right white legend box (`338..589 × 679..752`),
    rejects non-opaque pixels and dark wind-arrow/coastline overlays or 1-px AA
    halos (`max(RGB) < 155 && L∞ > 20`, preserving light-gray municipal borders
    `max(RGB) >= 155`), and selects the closest clean Chebyshev ring (`r=0..6`)
    lower-median value. Fully obscured or out-of-bounds station pixels omit
    `row.val` cleanly (`INVALID_STATION_COORDINATE` outside map bounds).
- **`820×820` explicit profile (`#2756`):**
  - Retained when configured explicitly; validates the vertical 36-band legend
    at `x=680` per frame using spacing-derived non-overlapping neighborhoods,
    samples `r <= 3`, and stores quantized lower thresholds.

Both PM10 and PM2.5 paths are required for each collection attempt. `getDustImage` checks both paths before returning the first path error so a dual failure records diagnostics for every failing stream. A missing or invalid path, mismatched image size, or malformed/flat frame legend rejects the pair with `INVALID_IMAGE` before station writes. [`AirkoreaImageParser`](../../server/lib/airkorea.finedust.image.parser.js) tracks consecutive rejections and the one-time rectangular-fallback warning at worker-process module scope (surviving per-cycle `new AirkoreaHourlyForecastCtrl().do()` runs), logs the failure stream (`PM10`, `PM25`, or `default`) and reason plus `observed` vs `configured` dimensions, and emits `ImgParser> ALERT repeated AirKorea image layout failure` once two or more consecutive `INVALID_IMAGE` rejections occur for that stream, resetting that stream's counter on its next valid decode. Existing stored rows are retained; separate Mongo upserts remain non-transactional after partial storage failure.

## Calibration

`AIRKOREA_KOREA_IMAGE_*` environment overrides are honored and strictly
validated: `SIZE_WIDTH`/`SIZE_HEIGHT` must match one of the characterized
profiles (`608×772` or `820×820`) AND match the decoded image dimensions; any
other size or out-of-bounds/degenerate `MAP_*`/`COORDI_*` setting fails closed
with `INVALID_IMAGE` (`0` writes).

| Suffix | `608×772` Default (`#3384`) | Explicit `820×820` (`#2756`) |
| --- | --- | --- |
| `SIZE_WIDTH` / `SIZE_HEIGHT` | `608` / `772` | `820` / `820` |
| `MAP_LEFT` / `MAP_RIGHT` | `11` / `597` (right exclusive) | `77` / `663` (right exclusive) |
| `MAP_TOP` / `MAP_BOTTOM` | `42` / `761` (bottom exclusive) | `75` / `794` (bottom exclusive) |
| `COORDI_TOP_LAT` / `COORDI_BOTTOM_LAT` | `39.4289` / `32.6479` | `39.3769` / `32.6942` |
| `COORDI_LEFT_LON` / `COORDI_RIGHT_LON` | `124.0217` / `131.1222` | `123.9523` / `130.6741` |

AirKorea `dataTime`/`pubDate` keep their existing KST display strings. New BSON
`date` values represent those KST hours as UTC instants; the KAQ writer is
unchanged. No migration or deletion of existing production rows is part of this
fix. A label-only scale or domain change by the provider cannot be detected by
pixel RGB validation alone and requires recharacterization.

## Local verification

Use the isolated regression and local-GIF smoke documented in the
[test guide](../../server/test/offline/README.md#airkorea-image-hourly-forecasts-2756-3384).
Capture SHA-256 and public URL for each local GIF and inspect first/last frame
labels. Replay all four characterized cycles with both pollutants (`608×772`
default) plus `--explicit-820` compatibility and verify default rejection of
unconfigured legacy `820×820` images. A PASS proves local decoding, storage, and
readback against isolated memory models, not live Mongo writes, scheduled
collection, public API delivery, or device UI.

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
defaults above. `AIRKOREA_KOREA_IMAGE_*` environment variables take effect only
when the host's `config/config.js` explicitly reads them (like the repository
file does); private `config/config.js` files with hardcoded literals ignore
environment overrides and must be edited directly. Deploying only parser/layout
code without reconciling private `config/config.js` will trigger repeated
`INVALID_IMAGE` rejections (`size-config-mismatch`). Deploy [`server/lib/airkoreaImageLayout.js`](../../server/lib/airkoreaImageLayout.js),
[`server/lib/airkorea.finedust.image.parser.js`](../../server/lib/airkorea.finedust.image.parser.js),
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
