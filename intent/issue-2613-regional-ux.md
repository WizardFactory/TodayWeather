# Intent: Country-based menus, 4th page, and regional forecast surfacing (#2613)

- **Issue:** [#2613](https://github.com/WizardFactory/TodayWeather/issues/2613)
- **Baseline commit:** `74b7ae4191d92a10f5d6c1c3b374a37818342d3f` (`origin/master`, 2026-12-04)
- **Target surfaces:** WebApp (`web/`, PWA and desktop), native iOS (`ios/`), native Android (`android/`)
- **Companion data contracts already on `master`:** `#3077` (Visual Crossing `hourlyDetails`), `#3082` (coordinate air quality & Google Pollen `dateUtc`), `#3083` (France Météo-France Vigilance), `#3103`/`#3107` (Spain AEMET CAP warnings), `#3305` (CAMS Europe `dateLocal` pollen)
- **Benchmark evidence:** 21-country Top 10 weather app UX/UI study (`KR, JP, US, DE, GB, CA, AU, FR, BR, ES, MX, CH, AT, BE, IE, NZ, PT, AR, CL, CO, UY`) and 10 global weather app architectures (2026-11-20)

## Problem and Goal

TodayWeather currently gates domestic navigation in native iOS and Android behind a Korea-only check (`region == "KR"`, with missing/unmanaged device locales erroneously falling back to `"KR"`), while the WebApp exposes Korean nationwide views, KMA warnings, and the `Air` tab identically across all countries. Outside South Korea, maintaining a dedicated 4th `Air` tab or empty regional menu slots adds dead or low-utility chrome, whereas key seasonal and environmental concerns (UV, wind gusts, heat stress / WBGT, air quality, pollen, official warnings, coastal/diurnal risks) remain buried or absent from Hourly and Daily forecasts.

Goal: adapt the shell navigation, 4th page, side menus, official warning surfaces, and Hourly/Daily forecast emphasis across the 21 managed countries plus the international default (`null`) so that:
1. South Korea (`KR`) preserves its existing `Air` (`대기정보`) 4th page and Korean nationwide menus.
2. Markets that omit the 4th page or unintegrated regional menus stay clean (zero empty or "coming soon" screens) while still surfacing their priority meteorological and environmental information directly inside Hourly/Daily forecasts, contextual top banners, and verified official links.

## Settled Product Decisions (AK, 2026-12-04)

1. **Surface scope (Q1):** Apply this regionalization across **WebApp (PWA and desktop)**, **native iOS**, and **native Android**. Legacy Cordova (`client/`) is excluded permanently (`AGENTS.md`, `b8f65f0cc`). WebApp aligns its sidebar and weather tabs to the same device-region and viewed-location rules as native apps.
2. **4th page policy (Q2 + 21-market Top 10 benchmark):**
   - Phase 1 retains the `Air` 4th page **only when `deviceRegion == "KR"`**. All 20 non-KR managed countries and the international default omit the 4th page (3-tab floating menu on native: `Locations`, `Hourly`, `Daily`; WebApp hides the `air` navigation entry and tab, retaining `hourly`, `daily`, and `overview`).
   - Any persisted `startupPage` pointing to `air` on a non-KR device falls back cleanly at read time to `hourly` without erasing the stored setting.
   - The earlier five conditional non-KR 4th-page candidates (`JP, DE, CA, MX, CL`) are **not** given country-specific 4th tabs; their core indicators surface dynamically inside Hourly/Daily forecasts and contextual top chips. Any future non-KR 4th tab is reserved for a universal interactive `Radar / Map` experience once map feeds are integrated.
3. **Strict separation of device country vs. viewed city (Q3 + global benchmark):**
   - **Device country (`deviceRegion`)** governs language/unit/date defaults and the **KR legacy shell exception** (`Air` 4th tab and the 3 Korea-only domestic menu items: Special Weather, National Weather, National Air). Remove legacy implicit `"KR"` fallbacks in iOS and Android when region lookup yields missing/unmanaged tags—resolve to `null` (international default).
   - **Viewed city (`viewedLocation` coordinates and country)** governs all weather content: active official warning banners, fallback official warning agency link, external wind map center, air quality observation/forecast units and detail sheet, pollen visibility, and Hourly/Daily metric priority. A `KR` device viewing an overseas city retains its `Air` tab and displays that city's air data (or an explicit unavailable notice).
4. **Side menu, official warning banner, and silent omission (Q4 + global benchmark):**
   - **Silent omission:** Do not ship placeholder, disabled, or "coming soon" menu items for unintegrated regional feeds (radar, DWD subregions, AQHI, fire danger, estuary water levels, etc.).
   - **Official warnings:** Where server1 warning coverage is active (`KR` KMA; `FR` Vigilance `#3083`; `ES` AEMET CAP `#3107`; and future issuers), render active warnings as a **top contextual banner** on Hourly and Daily screens (keyed to viewed location, never offline cache) with an in-app detail sheet and official source link (`↗`). For viewed countries without an active in-app warning feed, expose a verified **official meteorological agency warnings link (`↗`)** in the side menu / forecast footer rather than an empty screen.
   - **Wind map (`earth.nullschool.net`):** Promote from KR-only to a **universal menu item** across all regions, centered dynamically on the currently viewed city's coordinates and clearly marked external (`↗`).
5. **Dynamic Hourly and Daily metric surfacing (Q5 + global benchmark):**
   - Replace static 1–12 calendar-month branching with **country priority profiles + objective forecast/alert thresholds** so intra-country microclimates (e.g., Phoenix vs. Seattle, Recife vs. São Paulo, Santiago vs. coastal Chile) and unseasonable extremes behave accurately.
   - Use a three-tier layout: Tier 1 top contextual strip (max 2 items; empty on calm days), Tier 2 inline hourly metric switcher pills (shown only when underlying data exists), and Tier 3 daily range bars, precipitation amounts, and conditional hazard badges.
6. **Pollen and provenance integrity (Q6 + PR `#3305`):**
   - Include pollen UI slots and provenance contracts now, rendered conditionally **only when the server returns valid, unexpired pollen data** (keeping decoupling from server rollout flags and `#3304`).
   - Distinguish `cams_europe` (`dateLocal`, `grains/m³`, `daily-max`, `CC BY 4.0` for the 9 European markets — never converted into fabricated 0–5 grades) from `google` (`dateUtc`, `0..5` index, explicitly marked UTC basis) and Korean KMA grades (`0..3`). Never display `0` or `"Low"` for unsupported/disabled locations.

## Explicit Exclusions

- **7-language string catalog & Chinese removal** (`en/es/ja/de/pt/fr/ko`, `Accept-Language` forwarding, unit defaults) — tracked separately in `flimsy-elk` / `#2613` language slice and `#2612`. New UI strings introduced by this change are authored in English and Korean first and queued for the 7-language catalog sweep.
- **Legacy Cordova (`client/`)** — no edits, builds, or releases.
- **Non-European civil-day commercial pollen acquisition** — tracked in `#3304`.
- **New backend data-provider integrations** beyond already-merged `#3077`, `#3082`, `#3083`, `#3107`, and `#3305`, and production rollout flag flips on `tw-svc`.
- **App Store / Google Play territory expansion and localized store screenshots** — executed only after this UX change and the 7-language catalog both land on `master`.
