# Landing site shell and city index · 2026-12-13

Playwright 1.63.0 captured these pages with headless Chromium 153.0.8010.12 on
macOS. The retained PNGs came from the SC-5a build and correction C-1. A
rerun on reviewed commit `ad54214f0` with correction C-2 applied produced
byte-identical PNGs for all 12 captures.

With Playwright Chromium installed, run these commands from the repository root.

```sh
npm run generate:tokens
node_modules/.bin/tsx scripts/verification/landing-site-capture.mts
```

The [capture script](../../../scripts/verification/landing-site-capture.mts)
prints a fresh output directory under `reports/verification/landing-site/`.
You can also pass an empty output directory as the first argument. Inside
the checkout, it must be under `reports/`.

The script passes fixture providers to [`buildSite`](../../../landing/site/build.ts),
writes the result to a temporary directory and serves its files on an
ephemeral loopback port. The fixture uses the generated tokens and the
site stylesheet. It registers all seven indexes, city pages for Seoul,
Busan, Incheon, London, New York and Tokyo, and Korean and English guide
index, help, about and updates pages. It uses the site's English 404 template.

The browser opened the Korean index, the English index and `/404.html`.
Playwright emulated both color schemes at 390 × 720 and 1280 × 760 CSS pixels.
All 12 captures were opened and inspected for clipped text, overlap and
readability. The measured minimum text contrast was 5.55:1 in light mode and
7.02:1 in dark mode. At each viewport and scheme the browser also followed
the English alternate from the Korean index and the London link from the
English index.

Correction C-1 recaptured the eight English-index and 404 images with the
same fixture after the footer adopted the legal operator name
`주식회사 플라잉`. All eight were reopened and checked for legibility,
clipping and overlap.

| Page | 390 light | 390 dark | 1280 light | 1280 dark |
| --- | --- | --- | --- | --- |
| Korean city index | [PNG](ko-index-390-light.png) | [PNG](ko-index-390-dark.png) | [PNG](ko-index-1280-light.png) | [PNG](ko-index-1280-dark.png) |
| English city index | [PNG](en-index-390-light.png) | [PNG](en-index-390-dark.png) | [PNG](en-index-1280-light.png) | [PNG](en-index-1280-dark.png) |
| Not found | [PNG](not-found-390-light.png) | [PNG](not-found-390-dark.png) | [PNG](not-found-1280-light.png) | [PNG](not-found-1280-dark.png) |
