# PWA user manual

[Read the user manual PDF](user-manual.pdf). The [editable JSON](user-manual.json) contains the same instructions; [scenario screenshots and provenance](manual-images/provenance.json) come from the actual static PWA using synthetic weather data.

The manual covers display preferences, hourly comparison, daily ranges, air information, enlarged text, saved browser data and clean-checkout reproduction. Its S1–S7 scenarios match the [adoption plan](../../plans/pwa-design-adoption.md). Hourly/overview routes keep the current-conditions hero visible at the top; choose Daily to scroll to and focus the daily chart. Both charts follow the mobile apps' column counts: hourly shows the three-hour rows from yesterday 00:00 and daily shows every supplied day, seven columns per phone screen. Daily AM/PM conditions stack two icons, and their names and precipitation are available in the cursor and table; partial extrema retain the shared scale. Missing values remain dashes; timestamps and stale-data warnings remain visible. Browser text size is independent of system text size. The accepted iOS system comparison is 23pt / 17pt (about135%), while the PWA control offers exactly130%.

## Read the Korean forecast summary

With the interface set to Korean, open a place in Korea. The current-weather card can show up to two messages below the temperature. A priority message can appear in either position. With no priority events, look for the change since yesterday and the sky condition, followed by the daily high and low.

- Select an air message to open air details for the same place. Select a weather warning to open the national warnings list. Other messages are plain text.
- Messages expire within ten minutes and by midnight in Korea. If you are offline, you can still read the saved forecast after the messages disappear. Check the observation time and reconnect to get a new forecast.
- The card hides messages formatted for different units or a different language. The separate air panel remains available when the forecast supplies air data.

## Reproduce

Use Node >=22.12 and locked dependencies. Build before capturing:

```bash
npm ci
npm run typecheck
npm test
npm run build:web
node scripts/verification/pwa-manual-capture.mjs
```

Capture uses installed Playwright Chromium, a loopback static server and fixture responses. It blocks external traffic. The capture context bypasses CSP for Playwright's screenshot injection; the separate browser matrix enforces the shipped CSP. No personal locations or live observations are captured.

Install ReportLab in an isolated Python environment, then render:

```bash
python scripts/verification/pwa-manual-pdf.py
```

The source and selected screenshots are maintained deliverables. After updates, rasterize and inspect every PDF page for clipping, readable text and correct screenshots. Preserve the image digests in the provenance file. See [testing](testing.md) and the [physical comparison](../design-system/physical-pwa-comparison.md) for the limits of automated and device evidence.

When no saved weather is available, Hourly/Daily loading or error states focus the main content. Retry success restores focus to the main content with the hero visible on Hourly/Overview, and focuses and scrolls the daily chart on Daily. Existing scenario screenshots show unchanged successful layouts.

## Rain and snow coverage (#2598)

Hourly and daily forecast cards use the service's covered hours. RSS amounts can cover six hours; a full daily total covers 24 hours. Approximate forecast totals show “about”; exact shortest rain no longer carries that marker. A zero-hour placeholder shows rain probability without an amount or period. Older responses keep the previous three-hour short and unqualified daily forecast labels. Observed rain keeps its observed period. These labels also survive an offline reload after weather has been saved.

The two precipitation pages document [issue 2598 scenarios](../../plans/issue-2598.md), using Korean synthetic fixture screenshots. Reproduce only these captures after building with `node scripts/verification/precipitation-manual-capture.mjs`; set `PLAYWRIGHT_EXECUTABLE_PATH` when using an existing Chromium binary. Then regenerate the PDF with the existing manual renderer.

## Ads and privacy choices

These examples illustrate an ads-enabled WebApp release.

- **Weather.** Scroll past the air summary panel. A filled ad can appear before the weather details.
- **Air.** Scroll past the hourly pollutant panel.
- **Saved places.** Scroll past the final saved place with the search box empty.
- **Privacy.** In Settings, open Ad privacy choices to revisit your European consent choice where it applies. Use Google's own opt-out link where US state regulations apply. Settings and Help also link to the privacy policy.

The [ad screenshots and provenance](manual-images/ads-provenance.json) use repository weather and ad fixtures. To regenerate them, run `npm run build:web:ads-fixture`, then `node scripts/verification/web-ads-manual-capture.mjs`. Regenerate the PDF using the renderer above.
