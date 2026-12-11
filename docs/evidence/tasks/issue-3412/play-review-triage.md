# Google Play 1–3★ Review Triage & Draft Korean Replies (#3412)

- **Observed date**: 2026-12-11 UTC
- **Sources inspected (read-only)**:
  - Google Play GCS monthly exports (`reviews_net.wizardfactory.todayweather_201908.csv` through `reviews_net.wizardfactory.todayweather_202611.csv`, 50 monthly files, 240 unique reviews after deduplicating by review update timestamp).
  - Google Play Developer API `androidpublisher.reviews.list` (last 7 days as of 2026-12-11): **0** live reviews.
- **Posting status**: **Draft only — NO live replies were posted to Google Play.** Explicit approval from AK is required before posting any reply.
- **Privacy**: Reviewer names, account identifiers, and raw Play review URLs are intentionally excluded from this document.

## Key Findings

1. **Zero native v2.x 1–3★ reviews**: Every unanswered 1–3★ review in the export window belongs to the legacy Cordova era (`versionCode < 200000`, primarily `v1.0.8 (100089)` or unrecorded legacy versions). No native Android v2.x (`versionCode >= 200000`) 1–3★ reviews exist yet.
2. **No reproducible native Android v2.x bugs identified from Play reviews**: The low-rating cluster (which drags the continuous Play Korea rating to 3.25) stems overwhelmingly from the late-2020 to 2021 KMA data parsing outage (`-50°C` / `-100°C` / `61°C`, `2400시`, broken images/graphs, stale updates) and the subsequent maintenance hiatus on the Cordova build.
3. **Most recent rating-only 3★ review (excluded from text table below)**: `2024-07-02`, `3★`, legacy Cordova `v1.0.8 (100089)`, empty text, unanswered.
4. **Native v2.x improvements relevant to replies** (all shipped in current Android v2.x):
   - Full native Android rewrite (replacing Cordova WebView) with active ongoing maintenance.
   - Restored KMA domestic weather/temperature/time/chart rendering without WebView broken images.
   - Preserved yesterday-vs-today temperature comparison.
   - Rebuilt native home-screen widgets (Current, Forecast, Clock, Air — customizable styles, pinned or current location, auto/manual refresh).

## Theme Breakdown (Latest 30 Unanswered 1–3★ Reviews with Text)

| Primary Theme | Count | Version Era | Native v2.x Status |
| --- | ---: | --- | --- |
| General errors / abandonment | 12 | Legacy Cordova (`< 200000`) | Active maintenance resumed in native v2.x |
| Data/display outage (extreme temps, broken charts/images, stale data) | 10 | Legacy Cordova (`< 200000`) | Resolved in native v2.x (row #1 also mentions widgets) |
| Non-actionable / accidental low star | 3 | Legacy Cordova (`< 200000`) | Polite acknowledgment + update notice |
| Home-screen widget failure | 1 | Legacy Cordova (`< 200000`) | Rebuilt natively (Jetpack Glance widgets) |
| Yesterday-vs-today UI missing | 1 | Legacy Cordova (`< 200000`) | Supported in native v2.x |
| Forecast accuracy (precipitation) | 1 | Legacy Cordova (`< 200000`) | External KMA forecast data; clarify source |
| Purchase / refund complaint | 1 | Legacy Cordova (`< 200000`) | Guide to Play/feedback support + v2.x renewal |
| Regional data issue (specific district) | 1 | Legacy Cordova (`< 200000`) | Resolved; invite feedback if still observed |
| **Total** | **30** | **100% Legacy Cordova** | **0 open native v2.x regressions** |

## Triage Table & Draft Korean Replies (Latest 30 Unanswered 1–3★ Reviews with Text)

| # | Date (UTC) | Rating | Version (Era) | Theme | Anonymized Summary | Native v2.x Status | Draft Korean Developer Reply (Awaiting Approval) |
| ---: | --- | :---: | --- | --- | --- | --- | --- |
| 1 | 2023-03-07 | 1★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Repeatedly saw broken temperature (61°C), time formatting (`2400시`), and broken widget across 2020–2021. | Fixed in native v2.x (temperature/time rendering & native widgets rebuilt) | 오랫동안 반복된 오류로 큰 불편을 드려 죄송합니다. 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되어 온도·시각 표시와 홈 화면 위젯을 새롭게 구현했습니다. 최신 버전으로 업데이트해 다시 확인해 주시면 감사하겠습니다. |
| 2 | 2022-08-18 | 1★ | `1.0.8 (100089)` (Legacy) | Forecast accuracy | Dissatisfied with reported precipitation amount vs observed rain. | External KMA data (not an app bug) | 강수량 정보로 불편을 드려 죄송합니다. 오늘날씨는 기상청에서 제공하는 공식 예보·관측 데이터를 바탕으로 표시하고 있어 실제 체감과 차이가 발생할 수 있습니다. 앱 자체도 네이티브 v2로 개편하여 안정성을 높였으니 최신 버전도 참고해 주시면 감사하겠습니다. |
| 3 | 2021-11-19 | 3★ | Unknown (Legacy) | Non-actionable | Brief/typo text with 3★ rating. | N/A | 소중한 의견 감사합니다. 오늘날씨는 네이티브 안드로이드 v2로 새롭게 개편되어 더 빠르고 안정적으로 이용하실 수 있습니다. 사용 중 불편한 점이 있으시면 앱 내 의견 보내기로 알려주세요. |
| 4 | 2021-11-14 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Criticized poor app maintenance. | Active maintenance resumed in v2.x | 당시 관리가 미흡해 실망을 드린 점 진심으로 사과드립니다. 현재 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되어 지속적으로 관리·개선하고 있습니다. 최신 버전으로 다시 이용해 보실 수 있다면 감사하겠습니다. |
| 5 | 2021-11-08 | 1★ | Unknown (Legacy) | Data/display outage | Weather failed to load on every launch; uninstalled. | Fixed in native v2.x | 실행할 때마다 날씨를 불러오지 못해 큰 불편을 드려 죄송합니다. 오늘날씨는 네이티브 안드로이드 v2로 새롭게 개발되어 날씨 로딩 안정성을 개선했습니다. 기회가 되시면 최신 버전으로 다시 확인해 주시면 감사하겠습니다. |
| 6 | 2021-11-03 | 1★ | Unknown (Legacy) | Yesterday-vs-today UI missing | Only current weather appeared; yesterday-vs-today comparison view missing. | Supported in native v2.x | 어제와 오늘 날씨 비교 화면이 정상 표시되지 않아 불편을 드려 죄송합니다. 최신 네이티브 v2 버전에서도 어제 대비 기온 비교와 시간별·일별 날씨를 안정적으로 확인하실 수 있습니다. 최신 버전으로 업데이트해 확인해 주세요. |
| 7 | 2021-09-21 | 2★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Reported frequent malfunctions. | Fixed in native v2.x | 잦은 오작동으로 불편을 드려 죄송합니다. 기존 버전의 안정성 문제를 해결하기 위해 네이티브 안드로이드 v2로 전면 개편했습니다. 최신 버전으로 업데이트해 이용해 보시면 개선된 안정성을 확인하실 수 있습니다. |
| 8 | 2021-09-06 | 1★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Weather updates stuck in August despite liking the UI. | Fixed in native v2.x | 오래 애용해 주셨는데 날씨 업데이트가 멈춰 큰 불편을 드려 죄송합니다. 데이터 수집과 앱 전반을 네이티브 v2로 개편하여 정상적으로 최신 날씨를 받아보실 수 있도록 개선했습니다. 최신 버전으로 업데이트해 확인해 주세요. |
| 9 | 2021-06-08 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Asked/stated service shut down. | Service active; native v2.x shipped | 당시 업데이트와 대응이 늦어 운영 종료로 오해를 드린 점 사과드립니다. 오늘날씨는 운영 중이며 네이티브 안드로이드 v2로 전면 개편되어 계속 업데이트하고 있습니다. 최신 버전으로 확인해 주시면 감사하겠습니다. |
| 10 | 2021-06-04 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Frequent errors; asked whether a paid version avoids them. | Free app; stability fixed in native v2.x | 잦은 오류로 불편을 드려 죄송합니다. 오늘날씨는 무료로 이용하실 수 있으며, 기존 버전의 오류를 해결하기 위해 네이티브 안드로이드 v2로 전면 개편했습니다. 최신 버전으로 업데이트해 이용해 주시면 감사하겠습니다. |
| 11 | 2021-03-28 | 1★ | `1.0.8 (100089)` (Legacy) | Non-actionable / accidental low star | Positive text ("정확도양호") paired with 1★ rating. | N/A | 좋은 평가 말씀 감사합니다! 현재 오늘날씨는 네이티브 안드로이드 v2로 개편되어 더욱 빠르고 안정적으로 날씨를 확인하실 수 있습니다. 사용 중 불편한 점이 있으시면 언제든 앱 내 의견 보내기로 알려주세요. |
| 12 | 2021-01-05 | 3★ | `1.0.8 (100089)` (Legacy) | Regional data issue | Other areas recovered, but Pyeongtaek Seojeong-dong still showed errors. | Legacy KMA issue resolved; native v2.x shipped | 특정 지역 날씨 오류로 불편을 드려 죄송합니다. 당시 데이터 문제를 해결하고 앱 전반을 네이티브 안드로이드 v2로 개편했습니다. 최신 버전으로 업데이트하신 뒤에도 해당 지역에 이상이 있다면 앱 내 의견 보내기로 알려주시면 바로 확인하겠습니다. |
| 13 | 2021-01-01 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Unfixed multi-day error; switching apps. | Fixed in native v2.x | 며칠간 오류가 해결되지 않아 불편을 드린 점 죄송합니다. 현재는 오류를 해결하고 네이티브 안드로이드 v2로 전면 개편하여 안정적으로 운영하고 있습니다. 기회가 되시면 최신 버전도 다시 확인해 주시면 감사하겠습니다. |
| 14 | 2020-12-30 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Former loyal user switching away due to long-unfixed critical errors and perceived abandonment. | Active maintenance resumed in native v2.x | 애정을 갖고 사용해 주셨는데 오랜 기간 오류 대응이 늦어 실망을 드린 점 진심으로 사과드립니다. 현재 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되어 지속적으로 관리·업데이트하고 있습니다. 다시 찾아주실 기회가 있다면 개선된 모습으로 보답하겠습니다. |
| 15 | 2020-12-25 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Errors remained unresolved. | Fixed in native v2.x | 오류 해결이 늦어 불편을 드려 죄송합니다. 현재는 데이터 오류를 해결하고 네이티브 안드로이드 v2로 전면 개편하여 안정적으로 이용하실 수 있습니다. 최신 버전으로 업데이트해 확인해 주세요. |
| 16 | 2020-12-10 | 1★ | `1.0.8 (100089)` (Legacy) | Home-screen widget failure | Widget suddenly stopped working. | Rebuilt natively in v2.x (Jetpack Glance) | 위젯이 갑자기 동작하지 않아 불편을 드려 죄송합니다. 네이티브 안드로이드 v2에서 홈 화면 위젯을 새롭게 구현해 안정성과 새로고침 동작을 개선했습니다. 최신 버전으로 업데이트하신 뒤 위젯을 다시 추가해 이용해 주세요. |
| 17 | 2020-12-05 | 1★ | Unknown (Legacy) | General errors / abandonment | Asked why there are no updates. | Active updates resumed (v2.x) | 오랫동안 업데이트가 없어 불편을 드린 점 사과드립니다. 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되어 지속적으로 업데이트하고 있습니다. 최신 버전으로 업데이트해 확인해 주시면 감사하겠습니다. |
| 18 | 2020-11-23 | 2★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Used to love the app; leaving due to unfixed errors. | Fixed in native v2.x | 잘 사용해 주셨는데 오류 대응이 늦어 실망을 드려 죄송합니다. 기존 문제를 해결하고 네이티브 안드로이드 v2로 전면 개편하여 다시 꾸준히 관리하고 있습니다. 기회가 되시면 최신 버전으로 다시 확인해 주세요. |
| 19 | 2020-11-23 | 3★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Likes graph UI, frustrated by slow bug fixes. | Fixed in native v2.x (native charts) | 그래프 화면을 아껴주셨는데 오류 대응이 늦어 죄송합니다. 강점이었던 시간별·일별 그래프를 네이티브 안드로이드 v2로 새롭게 구현해 더욱 빠르고 안정적으로 보실 수 있습니다. 최신 버전으로 업데이트해 이용해 주세요. |
| 20 | 2020-11-22 | 2★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Worked well until a month prior, then degraded. | Fixed in native v2.x | 갑자기 표시 오류가 이어져 불편을 드려 죄송합니다. 당시 데이터 오류를 해결하고 앱 전반을 네이티브 안드로이드 v2로 개편했습니다. 최신 버전으로 업데이트해 다시 이용해 주시면 감사하겠습니다. |
| 21 | 2020-11-18 | 1★ | Unknown (Legacy) | General errors / abandonment | Frustrated that outage wasn't fixed within hours. | Fixed in native v2.x | 장애 발생 시 신속히 대응하지 못해 큰 불편을 드려 죄송합니다. 현재는 오류를 해결하고 네이티브 안드로이드 v2로 전면 개편해 안정적으로 운영하고 있습니다. 최신 버전으로 업데이트해 확인해 주세요. |
| 22 | 2020-11-17 | 1★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Loved yesterday-vs-today comparison, but app broke with broken default images (엑박) for over a month. | Fixed in native v2.x (native icons + yesterday comparison) | 어제와 오늘 날씨 비교 기능을 아껴주셨는데 이미지 오류 등으로 오래 불편을 드려 죄송합니다. 네이티브 안드로이드 v2로 전면 개편하면서 아이콘·그래프 표시 오류를 해결했고 어제 대비 기온 비교 기능도 그대로 유지했습니다. 최신 버전으로 확인해 주세요. |
| 23 | 2020-11-15 | 1★ | `1.0.8 (100089)` (Legacy) | General errors / abandonment | Errors unfixed for ~2 months; perceived lack of maintenance. | Active maintenance resumed in native v2.x | 오랜 기간 오류가 방치되어 불편을 드린 점 진심으로 사과드립니다. 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되어 현재 지속적으로 관리·개선하고 있습니다. 최신 버전으로 다시 확인해 주시면 감사하겠습니다. |
| 24 | 2020-11-11 | 1★ | Unknown (Legacy) | Non-actionable | Uninstalled due to dissatisfaction. | Fixed in native v2.x | 이용에 큰 실망을 드려 죄송합니다. 기존 버전의 불편 사항을 해결하기 위해 네이티브 안드로이드 v2로 전면 개편했습니다. 추후 다시 이용해 보실 기회가 있다면 개선된 안정성을 확인하실 수 있습니다. |
| 25 | 2020-11-11 | 1★ | `1.0.8 (100089)` (Legacy) | Purchase / refund complaint | App & widget inaccurate/broken; expressed regret over purchase and asked for refund. | Free app; guide to Play support + native v2.x widgets | 앱과 위젯 오류로 큰 불편을 드려 죄송합니다. 결제·환불 관련 문의는 Google Play 결제 내역 또는 앱 내 의견 보내기로 상세 내용을 남겨주시면 확인 후 안내드리겠습니다. 현재 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되어 앱과 위젯 모두 새롭게 개선되었습니다. |
| 26 | 2020-11-10 | 2★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Left after `-50°C` display bug persisted. | Fixed in native v2.x | 비정상적인 기온(-50도) 표시가 오래 지속되어 불편을 드린 점 진심으로 사과드립니다. 해당 데이터 오류는 해결되었으며, 현재 네이티브 안드로이드 v2로 전면 개편하여 정상적으로 이용하실 수 있습니다. |
| 27 | 2020-11-10 | 2★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Favorite weather app, asked to fix frequent recent errors. | Fixed in native v2.x | 오늘날씨를 아껴주셨는데 잦은 오류로 불편을 드려 죄송합니다. 당시 오류를 해결하고 네이티브 안드로이드 v2로 전면 개편하여 안정성을 크게 개선했습니다. 최신 버전으로 업데이트해 다시 이용해 주시면 감사하겠습니다. |
| 28 | 2020-11-09 | 1★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Reported `-50°C` bug. | Fixed in native v2.x | 기온이 비정상적으로 표시되어 큰 불편을 드려 죄송합니다. 해당 기온 표기 오류는 해결되었으며, 오늘날씨는 네이티브 안드로이드 v2로 전면 개편되었습니다. 최신 버전으로 업데이트해 확인해 주세요. |
| 29 | 2020-11-09 | 2★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Weather graph broken / data not updating; asked if service ended. | Fixed in native v2.x | 날씨 그래프와 데이터 공급 오류로 불편을 드려 죄송합니다. 오늘날씨는 계속 운영 중이며, 그래프와 데이터 표시를 네이티브 안드로이드 v2로 전면 개편하여 정상적으로 이용하실 수 있습니다. 최신 버전으로 업데이트해 주세요. |
| 30 | 2020-11-08 | 2★ | `1.0.8 (100089)` (Legacy) | Data/display outage | Reported `-100°C` / `-50°C` temperature display bug. | Fixed in native v2.x | 현재 기온이 비정상적으로 표시되어 큰 불편을 드려 죄송합니다. 해당 데이터 오류는 해결되었으며, 현재 네이티브 안드로이드 v2로 전면 개편되어 안정적으로 날씨를 확인하실 수 있습니다. 최신 버전으로 업데이트해 주세요. |
