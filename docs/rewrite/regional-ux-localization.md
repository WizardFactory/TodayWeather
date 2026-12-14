# Regional UX localization handoff

The [RX-5 plan](../../plans/issue-2613-regional-ux.md#rx-5--architecture-docs-user-manuals--final-gate)
asks for keys introduced by the regional UX implementation. The tables
were rechecked against integration `110f1691eebf59b8fdf58f1d86b440febc8d943c`:
the key sets and the English and Korean values match the Web, Android and
iOS catalogs. Japanese, French, Spanish, German and Portuguese catalogs on
each platform carry every key in these tables. Integration `f1da91e2`
changes only the Android widget renderer and its test after `110f1691e`,
so the catalogs and tables are unchanged there. Through the final
integration `91bd5708`, the native catalogs changed only four existing
German entries (#3361: `LOC_SAVED_LOCATIONS`, `LOC_DETAIL_WEATHER` and the
hourly and daily air-forecast titles), none of them in these tables. The consumer named in each
section applies to all keys in its table. Review these entries during the
[#2612](https://github.com/WizardFactory/TodayWeather/issues/2612) sweep.
Existing catalog entries reused by the new screens are outside these additions.

Preserve each placeholder, its argument type and its relationship to the text.
Web substitutions use named braces. Android uses indexed printf substitutions.
iOS expects its existing Foundation format substitutions or composes strings in
the view. Preserve UTC/local-day qualifiers, concentration units, the provider's
index range and source credits. See the [slot verification](#slot-verification)
before marking any new translation ready.

## WebApp, PWA and desktop (35 keys)

Consumed by the Web shell, warning/air overlays and regional Hourly/Daily components. Japanese, French, Spanish, German and Portuguese supply the same keys; a missing key falls back to the English overlay. [English catalog](../../web/src/i18n/en.ts) · [Korean catalog](../../web/src/i18n/ko.ts) · [Fallback](../../web/src/i18n/index.ts).

| Key | English | Korean |
| --- | --- | --- |
| `regional.airDetails` | Air details | 대기질 상세 |
| `regional.airPollen` | Air & Pollen | 대기질·꽃가루 |
| `regional.birch` | Birch | 자작나무 |
| `regional.close` | Close | 닫기 |
| `regional.dailyMax` | Daily maximum | 일 최고 농도 |
| `regional.direction` | Wind direction | 풍향 |
| `regional.feels` | Feels · UV · Humidity | 체감온도·자외선·습도 |
| `regional.gust` | Wind gusts | 돌풍 |
| `regional.inSeason` | In season | 꽃가루 발생 시기 |
| `regional.japaneseCedar` | Japanese cedar | 삼나무 |
| `regional.metric` | Hourly metrics | 시간별 예보 항목 |
| `regional.nightHeat` | Tropical night | 열대야 |
| `regional.officialWarnings` | Official warnings | 현지 공식 기상특보 |
| `regional.outOfSeason` | Out of season | 꽃가루 발생 시기 아님 |
| `regional.owm` | OpenWeather AQI | OpenWeather 대기질 지수 |
| `regional.pollen` | Pollen | 꽃가루 |
| `regional.pollutantTime` | Forecast time | 예보 시각 |
| `regional.referenceTime` | Model reference time (UTC) | 모델 기준 시각 (UTC) |
| `regional.sustained` | Strong wind | 강한 바람 |
| `regional.uaqi` | Google Universal AQI | Google 통합 대기질 지수 |
| `regional.utcDate` | {day} (UTC) | {day} (UTC) |
| `regional.uvPeak` | peak {value} | 최고 {value} |
| `regional.uvWindow` | UV ≥ 3 · {start}–{end} | 자외선 ≥ 3 · {start}–{end} |
| `regional.warning` | Weather warning | 기상특보 |
| `regional.warningDot` | Active weather warning | 발효 중인 기상특보 |
| `regional.warningSource` | Official source | 공식 출처 |
| `regional.wbgt` | WBGT heat stress | 습구흑구온도(WBGT) |
| `regional.wbgtDanger` | Danger | 위험 |
| `regional.wbgtPeak` | WBGT · 24h peak {value} · {risk} | 습구흑구온도(WBGT) · 24시간 최고 {value} · {risk} |
| `regional.wbgtSevereWarning` | Severe warning | 엄중 경계 |
| `regional.wbgtWarning` | Warning | 경계 |
| `regional.weather` | Weather | 날씨 |
| `regional.wind` | Wind & Gusts | 바람·돌풍 |
| `regional.windMap` | Wind map | 바람 지도 |
| `regional.windSpeed` | Wind speed | 풍속 |

## Native Android (49 keys)

Consumed by the Compose shell and regional forecast screens. [Default resources](../../android/app/src/main/res/values/regional.xml) · [Korean resources](../../android/app/src/main/res/values-ko/regional.xml).

| Key | English | Korean |
| --- | --- | --- |
| `regional_air_current` | Current air quality | 현재 대기질 |
| `regional_air_details` | Air quality details | 대기질 상세 정보 |
| `regional_air_forecast` | Air quality forecast · %1$s | 대기질 예보 · %1$s |
| `regional_air_model_forecast` | Air quality forecast | 대기질 예보 |
| `regional_air_observed` | Observed air quality | 대기질 관측 |
| `regional_air_pollen` | Air & pollen | 대기질과 꽃가루 |
| `regional_air_unavailable` | Air quality data is unavailable for this location. | 이 지역의 대기질 자료를 제공할 수 없습니다. |
| `regional_aqi_elevated` | Elevated air pollution | 대기오염 높음 |
| `regional_direction` | Wind direction %1$s %2$d° | 풍향 %1$s %2$d° |
| `regional_feels` | Feels like · UV · Humidity | 체감온도 · 자외선 · 습도 |
| `regional_feels_value` | Feels like %1$s | 체감온도 %1$s |
| `regional_gust_value` | Wind gusts %1$s | 돌풍 %1$s |
| `regional_humidity_value` | Humidity %1$s | 습도 %1$s |
| `regional_night_heat` | Warm night | 더운 밤 |
| `regional_official_warnings` | Official weather warnings ↗ | 현지 공식 기상특보 ↗ |
| `regional_pollen_alder` | Alder | 오리나무 |
| `regional_pollen_birch` | Birch | 자작나무 |
| `regional_pollen_grass` | Grass | 벼과 |
| `regional_pollen_japanese_cedar` | Japanese cedar | 삼나무 |
| `regional_pollen_mugwort` | Mugwort | 쑥 |
| `regional_pollen_olive` | Olive | 올리브나무 |
| `regional_pollen_ragweed` | Ragweed | 돼지풀 |
| `regional_pollen_tree` | Trees | 나무 |
| `regional_pollen_concentration` | %1$s grains/m³ · daily maximum | %1$s grains/m³ · 일 최고 농도 |
| `regional_pollen_in_season` | in season | 비산 시기 |
| `regional_pollen_index` | index %1$s / 5 | 지수 %1$s / 5 |
| `regional_pollen_local_date` | Pollen · %1$s (local date) | 꽃가루 · %1$s (현지 날짜) |
| `regional_pollen_out_of_season` | out of season | 비산 시기 아님 |
| `regional_pollen_reference` | Reference time %1$s | 기준 시각 %1$s |
| `regional_pollen_utc_date` | Pollen · %1$s (UTC date) | 꽃가루 · %1$s (UTC 날짜) |
| `regional_precip_approx` | About %1$s | 약 %1$s |
| `regional_precip_forecast` | %1$s forecast | %1$s 예보 |
| `regional_precip_observed` | %1$s observed | %1$s 관측 |
| `regional_precip_partial` | %1$s partial | %1$s 일부 집계 |
| `regional_precipitation` | Precipitation %1$s | 강수 %1$s |
| `regional_strong_wind` | Strong wind %1$s | 강한 바람 %1$s |
| `regional_temperature_range` | Low %1$s · High %2$s | 최저 %1$s · 최고 %2$s |
| `regional_uv_peak` | Peak UV %1$s | 최고 자외선 지수 %1$s |
| `regional_uv_value` | UV %1$s | 자외선 지수 %1$s |
| `regional_uv_window` | UV ≥ 3 · %1$s | 자외선 지수 3 이상 · %1$s |
| `regional_warning` | Official weather warning | 공식 기상특보 |
| `regional_wbgt_danger` | Danger | 위험 |
| `regional_wbgt_peak` | WBGT · 24h peak %1$s · %2$s | 습구흑구온도(WBGT) · 24시간 최고 %1$s · %2$s |
| `regional_wbgt_severe_warning` | Severe warning | 엄중 경계 |
| `regional_wbgt_value` | WBGT %1$s | 습구흑구온도(WBGT) %1$s |
| `regional_wbgt_warning` | Warning | 경계 |
| `regional_wind_gust` | Wind & gusts | 바람과 돌풍 |
| `regional_wind_map` | Wind map ↗ | 바람 지도 ↗ |
| `regional_wind_value` | Wind %1$s | 바람 %1$s |

## Native iOS (36 keys)

Consumed by the SwiftUI shell and regional forecast screens in [PR #3315](https://github.com/WizardFactory/TodayWeather/pull/3315). The app and WidgetKit require their own fit evidence when existing shared keys appear in both surfaces.

| Key | English | Korean |
| --- | --- | --- |
| `LOC_REGIONAL_AIR_DETAIL` | Air Quality Details | 대기질 상세 |
| `LOC_REGIONAL_AIR_PILL` | Air & Pollen | 대기질과 꽃가루 |
| `LOC_REGIONAL_AIR_UNAVAILABLE` | Air quality data is unavailable for this location. | 이 지역의 대기질 자료를 가져올 수 없습니다. |
| `LOC_REGIONAL_APPROXIMATE` | Approximate | 대략 |
| `LOC_REGIONAL_CURRENT_AIR` | Current air quality | 현재 대기질 |
| `LOC_REGIONAL_DAILY_MAX` | Daily maximum | 일 최대 농도 |
| `LOC_REGIONAL_ELEVATED_AIR` | Elevated air pollution | 대기오염 높음 |
| `LOC_REGIONAL_FEELS` | Feels like | 체감온도 |
| `LOC_REGIONAL_FEELS_PILL` | Feels · UV · Humidity | 체감온도 · 자외선 · 습도 |
| `LOC_REGIONAL_FORECAST` | Forecast | 예보 |
| `LOC_REGIONAL_GUSTS` | Wind gusts | 돌풍 |
| `LOC_REGIONAL_IN_SEASON` | In season | 비산 시기 |
| `LOC_REGIONAL_MODELED` | Modeled estimate | 모델 추정 |
| `LOC_REGIONAL_OBSERVED` | Observed | 관측 |
| `LOC_REGIONAL_OFFICIAL_WARNINGS` | Official Weather Warnings | 현지 공식 기상특보 |
| `LOC_REGIONAL_OUT_OF_SEASON` | Out of season | 비산 시기 아님 |
| `LOC_REGIONAL_PARTIAL` | Partial | 일부 관측 |
| `LOC_REGIONAL_PEAK` | Peak | 최고 |
| `LOC_REGIONAL_POLLEN_ALDER` | Alder | 오리나무 |
| `LOC_REGIONAL_POLLEN_BIRCH` | Birch | 자작나무 |
| `LOC_REGIONAL_POLLEN_GRASS` | Grass | 벼과 식물 |
| `LOC_REGIONAL_POLLEN_JAPANESE_CEDAR` | Japanese cedar | 삼나무 |
| `LOC_REGIONAL_POLLEN_MUGWORT` | Mugwort | 쑥 |
| `LOC_REGIONAL_POLLEN_OLIVE` | Olive | 올리브나무 |
| `LOC_REGIONAL_POLLEN_RAGWEED` | Ragweed | 돼지풀 |
| `LOC_REGIONAL_PUBLISHED` | Published | 발표 시각 |
| `LOC_REGIONAL_REFERENCE_TIME` | Reference time | 기준 시각 |
| `LOC_REGIONAL_STRONG_WIND` | Strong wind | 강한 바람 |
| `LOC_REGIONAL_WARM_NIGHT` | Warm night | 더운 밤 |
| `LOC_REGIONAL_WBGT` | WBGT heat stress | 습구흑구온도(WBGT) |
| `LOC_REGIONAL_WBGT_DANGER` | Danger | 위험 |
| `LOC_REGIONAL_WBGT_ELEVATED` | Warning | 경계 |
| `LOC_REGIONAL_WBGT_PEAK` | WBGT · 24h peak %@ · %@ | 습구흑구온도(WBGT) · 24시간 최고 %@ · %@ |
| `LOC_REGIONAL_WBGT_SEVERE` | Severe warning | 엄중 경계 |
| `LOC_REGIONAL_WIND_MAP` | Wind Map | 바람 지도 |
| `LOC_REGIONAL_WIND_PILL` | Wind & Gusts | 바람과 돌풍 |

## Slot verification

The shared [mobile catalog lengths](localization-inventory.md#2613-mobile-catalog-length-checks)
are code-point ceilings for imported strings. They include a sample formatted
negative number. Native overlays and Web regional keys need their own layout
checks. For these keys, the budget is the rendered control's width and
permitted line count after fitting the icon, padding and real placeholder
values. Copy should use familiar words. Allow another line, a wider control or
a scrollable row when real wording exceeds the available space.

| Slot | Layout budget and checks | Evidence and remaining work |
| --- | --- | --- |
| App navigation | Android and iOS tab targets must be at least 48 x 48 dp and pt, respectively. Web forecast tabs use single-line labels and can flow onto a second row. | Web tested at 1280 and 390 CSS px with normal type. Android phone, split, Fold and Tablet checks covered Korean at 1.0 and 1.3. The API 24 Android and iOS evidence below adds interim native bounds. Final multi-window and locale receipts are pending. |
| Startup chooser and side menu | Show the complete selected label and each option. Keep the external arrow and agency label readable together. Place options on separate rows. | Web verified the stored Air fallback and omitted option. Android has Korean startup and menu images. The iOS pilot measured startup controls and menu rows. The `4ee3fc5a` pilot shows the corrected Japanese startup prompt. Integrated native option lists remain pending. |
| Warning title, validity and detail | Support a wrapping title and body, scroll where necessary, and preserve the issuer and official-source action. Use at least 44 CSS px on Web and 48 dp on Android for the warning and other regional actions. | Web verified the AEMET dialog and expiry. The iOS runtime pilot shows French and Spanish warning dates and provider actions at xxxLarge with sample English issuer wording. Measure integrated long issuer text and action fit. |
| Hourly metric and context controls | Web uses at least 44 x 44 CSS px and wraps the row. Android hourly labels use 48 x 48 dp minimum, a 230 dp maximum and a scrolling row. iOS regional controls require at least 44 x 44 pt. | Chromium asserted Wind & Gusts height and keyboard selection. The iOS pilot measured the French and Spanish Wind pills at xxxLarge and the Android API 24 fixture verified French and German precipitation. Integrated window sweeps remain pending. |
| AQI, pollen and attribution | Preserve the complete source and unit, including forecast or observation context, UTC/local date, maximum and license. Use a growing/scrolling detail section. | Web has an OpenWeather forecast-only example and a CAMS example. Native localization fit must exercise station and forecast rows with long issuer names and actual values. |
| Native widget | Exercise each supported widget family with the longest natural labels and actual temperature, weekday and update-time samples. Android's 130 dp daily widget allocates roughly 55 dp per two-column cell after 10 dp side insets. Target at most two lines for its daily labels. Android server condition and air-grade phrases are drawn whole (two lines, then smaller text down to 10 sp, then less card padding) or left out with the condition kept as the icon description, never ellipsized (#3370, #3371 for the opt-in yesterday row). | Android API 24 measured a French Canadian label at 1.3 font scale. The final `91bd5708` capture shows the Forecast, Clock, Current Weather and Air widgets in all seven languages at font scale 1.0 with complete hour labels and whole conditions; the es-ES Current Weather condition takes two lines in smaller text. iOS hosted Small and Medium WidgetKit views show Canadian French decimals. The Medium widget's daily ranges are tightly adjacent. The final capture accepted iOS Home Screen receipts with two widgets on iPhone and iPad in all seven languages at Dynamic Type Large; integrated widget fit at larger text sizes was not measured there. |

Web tab widths below are observed button border-box widths in CSS pixels, in
display order. At normal page zoom heights were 46.69 px on desktop and
48.25 px on the mobile viewport. Every measured tab had matching scroll and
client widths. This measures single-line label fit. It does not certify a
44 px minimum width for the separate page tabs.

| Locale | Desktop 1280 x 900 | Mobile 390 x 844 |
| --- | --- | --- |
| ko-KR | 38 / 26 / 50 / 38 | 41 / 28 / 54 / 41 |
| en-US | 48 / 37 / 68 | 49 / 38 / 70 |
| ja-JP | 44 / 30 / 30 | 47 / 32 / 32 |
| fr-FR | 71 / 57 / 52 | 72 / 58 / 54 |
| es-ES | 62 / 51 / 67 | 63 / 53 / 70 |
| de-DE | 63 / 49 / 64 | 68 / 53 / 69 |
| pt-BR | 57 / 47 / 54 | 60 / 50 / 58 |

The de-DE and pt-BR measurements use the desktop browser and the installed
Chromium PWA. Before #3342, at 390 CSS px, their English fallback metric controls wrap to
two rows while the localized tab labels each occupy one line.

### Native candidate measurements

The [iOS pilot at `4ee3fc5a`](https://github.com/WizardFactory/TodayWeather/actions/runs/47479520318/artifacts/15917045068)
recorded accessibility frames in points in its `localized-slots` and
`localized-start-slots` TSV attachments. Its iOS app and widget sources
match `110f1691e`, and its values equal those of the earlier
[`b6a26d76d` pilot](https://github.com/WizardFactory/TodayWeather/actions/runs/47436302861/artifacts/15897931939).
The Hourly, Wind, warning and menu slots use native Madrid views at 375 x
667 pt. The French and Spanish rows use xxxLarge and the other rows use
Large. The reported startup location and search frames use xxxLarge at the
same window size.
Korean measures the nationwide special-weather row. The others measure the
official-warning link.

| Injected locale / region | Hourly tab | Wind pill | Warning source | Menu row | Startup location | Search input |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ko-KR / KR | 82.3 x 48 | 93 x 48 | 151.3 x 44 | 375 x 55 | 169 x 62.7 | 259 x 23 |
| en-US / US | 110.3 x 48 | 117.7 x 48 | 222.7 x 44 | 375 x 55 | 262.7 x 62.7 | 259 x 23 |
| ja-JP / JP | 110.3 x 48 | 83 x 48 | 208.7 x 44 | 375 x 55 | 179 x 62.7 | 259 x 23 |
| fr-FR / FR | 110.3 x 48 | 154.3 x 48 | 208 x 44 | 375 x 62 | 306 x 62.7 | 259 x 23 |
| es-ES / ES | 110.3 x 48 | 164.7 x 48 | 263 x 44 | 375 x 62 | 252.3 x 62.7 | 259 x 23 |
| de-DE / DE | 110.3 x 48 | 128.7 x 48 | 232 x 44 | 375 x 55 | 331 x 62.7 | 259 x 23 |
| pt-BR / BR | 110.3 x 48 | 130 x 48 | 258 x 44 | 375 x 55 | 269.3 x 62.7 ¹ | 259 x 23 ¹ |

French and Spanish warning source actions and official-warning menu labels
each occupy one visible line. The German and Brazilian Portuguese hourly
tab and official-warning menu label also occupy one line. The validity
wraps to two lines in both. The measurements record accessibility frames.
The startup search measurement covers the field content, so it does not
establish a touch target size. The `b6a26d76d` startup guide showed
English copy on ja-JP; the `4ee3fc5a` ja-JP startup original shows the
Japanese search prompt. ¹ The pt-BR startup frames come from the
[`3c18568e` larger-text run](https://github.com/WizardFactory/TodayWeather/actions/runs/47490649286/artifacts/15920394695)
at the same window and xxxLarge, whose iOS app sources also match
`110f1691e`. The location control starts below the fold and is fully
visible after 111 pt of scrolling. The fr-CA WidgetKit Medium family is 338 x
158 pt. Its one-line daily ranges have little visual separation in the
hosted render. Small is 158 x 158 pt.

The [Android API 24 phone suite at `56bf1b169`](https://github.com/WizardFactory/TodayWeather/actions/runs/47439942949)
logged an Hourly hit box of 240 x 126 px for ko-KR and 321 x 126 px for
en-US, ja-JP, fr-CA, es-MX and pt-BR. Its widget at 130 x 100 dp and font scale
1.3 reported a 144 px, two-line label for `Aujourd’hui`. The forecast
recorded dates `8.11.` in de-DE and `08/11` in fr-FR, with `0,5 mm`
in both. The device report contains measurements and no screenshots.

For final native verification, the Android and iOS owners supply the exact
build SHA, raw locale tag, resolved region, window geometry, type scale, and
slot width/line count or overflow result. The capture owner supplies reusable
originals from the shared integration run. Check phone portrait and the
smallest supported window with larger type in all seven manual locales.
The five detailed regional journeys use ko-KR, en-US, ja-JP, fr-FR and es-ES.
Also record de-DE and pt-BR app and widget captures, including the visible
labels and wrapping, on the same integrated revision. Include fold/split or
landscape where available. Test the longest label with its actual expanded
hour, date, unit or source, and retain the widget size and host settings
separately. Record keyboard or assistive semantics independently of a photo.
