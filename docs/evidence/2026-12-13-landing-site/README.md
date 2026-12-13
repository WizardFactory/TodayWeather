# Landing site shell and city index · 2026-12-13

Playwright 1.63.0 captured these pages with headless Chromium 153.0.8010.12 on
macOS. The capture used the SC-5a working tree based on commit `401ca0efd`.

The capture command, run from the repository root after token generation, was
`node_modules/.bin/tsx reports/sdlc/issue-3457-sc5a/verification/build-1/capture.mts`.
The script passed fixture providers to [`buildSite`](../../../landing/site/build.ts),
wrote the result to a temporary directory and served its files on an ephemeral
loopback port. It used the generated tokens and the site stylesheet. The
fixture registered all seven indexes, city pages for Seoul, Busan, Incheon,
London, New York and Tokyo, and Korean and English guide index, help, about
and updates pages. The source provider supplied the English 404.

The browser opened the Korean index, the English index and `/404.html`.
Playwright emulated both color schemes at 390 × 720 and 1280 × 760 CSS pixels.
All 12 captures were opened and inspected for clipped text, overlap and
readability. The measured minimum text contrast was 5.55:1 in light mode and
7.02:1 in dark mode. At each viewport and scheme the browser also followed
the English alternate from the Korean index and the London link from the
English index.

Correction C-1 recaptured the eight English-index and 404 images with the
same command after the footer adopted the legal operator name
`주식회사 플라잉`. All eight were reopened and checked for legibility,
clipping and overlap.

| Page | 390 light | 390 dark | 1280 light | 1280 dark |
| --- | --- | --- | --- | --- |
| Korean city index | [PNG](ko-index-390-light.png) | [PNG](ko-index-390-dark.png) | [PNG](ko-index-1280-light.png) | [PNG](ko-index-1280-dark.png) |
| English city index | [PNG](en-index-390-light.png) | [PNG](en-index-390-dark.png) | [PNG](en-index-1280-light.png) | [PNG](en-index-1280-dark.png) |
| Not found | [PNG](not-found-390-light.png) | [PNG](not-found-390-dark.png) | [PNG](not-found-1280-light.png) | [PNG](not-found-1280-dark.png) |
