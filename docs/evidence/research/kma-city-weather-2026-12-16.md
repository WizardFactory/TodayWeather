# KMA national city-weather expressions, December 2025–December 2026

The national table yielded 141,406 station observations in 1,459 validated
pages. The current-weather cell was blank in 111,853 observations (79.1%).
The 29,553 nonblank cells used 45 distinct expressions. No dash-only cell
occurred in the validated sample. Counts are station rows, so several stations
can report the same phenomenon at a single observation time.

The sample covers all 365 KST dates from 2025-12-16 through 2026-12-15 and
all 24 clock hours. For each date, indexed from zero, the four requested
hours were `(dayIndex * 5 + pass * 7) % 24` for pass 0 through 3.
The national table request used `type=t99&mode=0&reg=100&auto_man=m&stn=0`.
Validation checked the requested KST timestamp, table headers and more than
80 station rows. Valid pages contained 89–97 station rows. The 2026-11-25
13:00 request returned four rows referring to noon even after retry and was
excluded. [KMA national city observations](https://www.weather.go.kr/w/weather/land/city-obs.do?tm=2025.12.16.0:00&type=t99&mode=0&reg=100&auto_man=m&stn=0)

Counts use the decoded and trimmed current-weather cell, the second table
cell after the city. Internal spaces and punctuation are retained in the
table below. Runtime lookup ignores whitespace in Korean expressions. Blank
cells carry no weather inference. The sample measures this table at four
hours per date. Frequencies reflect station availability and the sampling
schedule. They do not estimate event probabilities, prevalence by town, or
the accuracy of hourly forecasts.

| KMA expression | Station rows | Existing weather type |
| --- | ---: | ---: |
| 맑음 | 12,991 | 0 |
| 구름많음 | 5,572 | 2 |
| 흐림 | 5,075 | 3 |
| 약한 비 연속적 | 1,383 | 19 |
| 박무 | 1,109 | 4 |
| 비 끝 | 861 | 28 |
| 약한 비 단속적 | 778 | 18 |
| 연무 | 415 | 5 |
| 보통 비 연속적 | 278 | 21 |
| 황사 | 119 | 12 |
| 약한 눈 연속적 | 108 | 33 |
| 안개 짙어짐 | 91 | 8 |
| 약한 눈 단속적 | 88 | 32 |
| 눈 끝 | 76 | 41 |
| 약한 소낙눈 | 73 | 38 |
| 안개 끝 | 68 | 9 |
| 안개 변화없음 | 62 | 6 |
| 약한 이슬비 연속적 | 56 | 14 |
| 이슬비 끝 | 39 | 17 |
| 약한 이슬비 단속적 | 37 | 14 |
| 소나기 끝 | 36 | 27 |
| 안개 엷어짐 | 33 | 7 |
| 약한 소나기 | 32 | 24 |
| 소낙눈 끝 | 31 | 40 |
| 천둥번개 끝, 강한 비 | 21 | 23 |
| 약한 진눈깨비 | 18 | 29 |
| 강한 비 연속적 | 16 | 23 |
| 보통 눈 연속적 | 13 | 35 |
| 천둥번개 끝, 약한 비 | 13 | 53 |
| 보통 비 단속적 | 12 | 20 |
| 약한 천둥번개, 비 | 11 | 50 |
| 진눈깨비 끝 | 7 | 31 |
| 천둥번개 끝 | 7 | 57 |
| 약한 싸락눈 | 6 | 42 |
| 강한 이슬비 단속적 | 4 | 16 |
| 보통 이슬비 연속적 | 3 | 15 |
| 강한 진눈깨비 | 2 | 30 |
| 강한 이슬비 연속적 | 2 | 16 |
| 강한 소낙눈 | 1 | 39 |
| 보통 이슬비 단속적 | 1 | 15 |
| 보통 소나기 | 1 | 25 |
| 천둥번개, 강수없음 | 1 | 56 |
| 강한 비 단속적 | 1 | 22 |
| 강한 소나기 | 1 | 26 |
| 얼음싸라기 | 1 | 58 |

Elapsed thunder followed by heavy rain maps to the existing heavy-rain
hazard. Elapsed thunder followed by light rain uses the existing
thunder-ended-with-rain type and contributes routine rain only when active.
Dry thunder retains the existing dry-lightning type with PTY zero. Increasing
fog maps to the existing dense-fog hazard, and strong snow showers map to the
existing heavy snow-shower hazard.

The [weather text module](../../../server/lib/kmaWeatherText.js) provides
each sampled expression and precipitation patterns in Korean, English,
Spanish, Japanese, German, Portuguese and French. The
[domestic response documentation](../../architecture/mobile-api.md#korean-ranked-forecast-rows-and-annual-solar-terms)
describes where server1 uses those strings.
