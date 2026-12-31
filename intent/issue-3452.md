# Site content on `todayweather.ai` for the AdSense re-review

Google AdSense answered the site review of `todayweather.ai` on 2026-12-12 with "Needs attention: low value content"; the review had been requested on 2026-12-02 for the WebApp ads of [#3277](https://github.com/WizardFactory/TodayWeather/issues/3277). Google asks for unique value, continuous maintenance and real user interest, and does not say which failed. On 2026-12-13 the root domain served three Korean marketing pages (1,664 to 2,142 characters of text each) and no weather information, and `app.todayweather.ai` returned 21 characters of text before JavaScript runs. Put weather pages that are refreshed every hour, and guide, help and about content, on `todayweather.ai` itself, readable without JavaScript, and then request the re-review. The WebApp ad configuration (#3277 O2, O3) stays blocked until Google approves the site. Tracker: [#3452](https://github.com/WizardFactory/TodayWeather/issues/3452) with SC-1 to SC-8 (#3453 to #3460).

Source: AK chose this direction on 2026-12-13 over leaving web ads shelved, and decided the same day:

- City pages are static HTML generated every hour. No server-side rendering; the WebApp stays a client-rendered PWA.
- Pages are generated for 62 cities: the 48 focus cities of [mobile focus cities](../docs/operations/mobile-focus-cities.md) and 14 further Korean cities of the WebApp catalog. The 14 only get a page; the focus-city list stays at 48.
- The generator reads the public API through CloudFront with the request the WebApp sends, so both share cache entries. It does not call the service host. (Amended 2026-12-31: the site adds one parameter to that request and no longer shares cache entries; see the end of this document.)
- Each city is requested and written in the language of the city. Spanish, Portuguese and French server text is delivered by [#2612](https://github.com/WizardFactory/TodayWeather/issues/2612); this work assumes that and does not translate server text.
- Guide, help and about content is written in the seven languages of [#2613](https://github.com/WizardFactory/TodayWeather/issues/2613): `en`, `es`, `ja`, `de`, `pt`, `fr`, `ko`.
- The new pages carry no ads. Ads stay in the WebApp as #3277 specifies.
- The hourly job runs entirely on AWS: schedule, build and publication. AK first chose a GitHub Actions scheduled workflow; the scheduled runs of this repository started 1 to 21 hours late in the two weeks to 2026-12-12, and AK moved the job to AWS on 2026-12-13.

Outcomes:

- **O1** Every URL in `https://todayweather.ai/sitemap.xml` returns `200` and its HTML contains its content without JavaScript.
- **O2** Each of the 62 city pages shows a data time at most 90 minutes old in normal operation; a page older than six hours, or a job that stops running, raises an alarm to the owner.
- **O3** Guide, help and about pages exist in all seven languages.
- **O4** No page on `todayweather.ai` loads an ad script.
- **O5** The re-review was requested with AK's approval and Google's answer is recorded in the [monetization runbook](../docs/operations/monetization.md#webapp-ads-3277).

This contract (spec and plan) is accepted when: **AC1** the spec fixes the page set and addresses, page content, request, failure, publication and routing rules that SC-1 to SC-8 need; **AC2** the plan gives the task graph, pull-request boundaries and user scenarios mapped to O1 to O5; **AC3** an independent design and plan review passes; **AC4** the repository's document and artifact checks pass.

Out of scope: ads on root-domain pages, WebApp server-side rendering or pre-rendered weather, the seven-language marketing home pages of the [landing plan](../plans/landing.md), edits to `/mobile/*`, and the privacy wording publication of #3277 (O4 there).

Authority (AK, 2026-12-13): create the issues, then "do everything that can be done". Read here as: take this contract and each SC pull request to pre-merge (commit, push, PR, CI, review and correction; no merge). Merges and every production action need AK's approval when they are taken: DNS records, Search Console and Naver registration, the AWS resources of the hourly job, landing publication, a WebApp release, and the AdSense re-review request.

Risks and open questions: approval is not assured, because user interest cannot be produced by content alone and Google reviews tool sites strictly; pages that are a template filled with numbers can fall under Google's scaled-content spam policy, so each city page states the comparison with yesterday in words and the guides are original; Spanish, Portuguese and French server text depends on #2612 and is checked before the re-review (SC-8); the production Visual Crossing plan and daily limit are unverified; AK decided on 2026-12-13 that they do not gate this work.

## Integration amendment (2026-12-31)

This track is delivered through the integration branch of [#3277](issue-3277.md#integration-objective-ak-2026-12-31). #3452 stays the parent of SC-1 to SC-8 and gains one child, SC-Air ([#3534](https://github.com/WizardFactory/TodayWeather/issues/3534)).

- **Why a new parameter.** The service may answer with another air provider when the first has no data ([#2628](https://github.com/WizardFactory/TodayWeather/issues/2628)). A public static page needs to know whose air data it prints and whether it may print it. The site therefore sends `airProvider` ([contract](../specs/issue-3452.md#air-selection-and-publication-rights)). When the named source has no usable value, the page keeps its weather and has no air section. In this release the site asks for `none` in every city (AK, 2026-12-31). Showing air later needs a recorded permission and an approval of its own.
- **What it costs.** The site's answers are no longer interchangeable with the WebApp's, so the cache sharing of the 2026-12-13 decision ends. A request without the parameter behaves as before.
- **When outcomes are shown.** The final pull request proves the repository part. O1 to O5 are shown on the public site after AK approves the merge and each operation.

The decisions and approvals of 2026-12-13 stand for what they covered; none is widened by this amendment.
