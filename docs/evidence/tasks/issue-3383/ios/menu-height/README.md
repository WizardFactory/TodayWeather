# Issue #3383 captures: iOS, the tab menu's height at accessibility text sizes

Captured on 2026-12-09 from branch `feat/3383-ios-no-banner-over-tabs`. The menu's labels grow with Dynamic Type at accessibility sizes and wrap; the selected tab's label is semibold, and in some catalogs and sizes the semibold form wraps onto one more line than the regular form. The menu was then taller with that tab selected than with another, so a tab change moved the menu's top edge and changed the height BA-7 reads.

- **Before:** the `ios/` tree of `967c087ce`. Each label has the height of the form it shows, and the menu follows the selected tab.
- **After:** `083ccfae6`. The row keeps the height of its tallest tab in either weight through an invisible sizing copy (every tab with both forms of its label, hidden and out of the accessibility tree), so the menu is as tall whichever tab is selected. Each visible tab keeps its own height, centered in the row, with its glyph directly over its label.

Source: the shell as the app-hosted tests host it (`ShellFrame` through `BannerLayoutTests.Host`, the same views `RootView` draws, with the place 회현동 and no weather page), in a window of the simulator's screen with the simulator's own safe area, no banner. It is not a launch of the app. A scratch test (not committed) selected each tab in every catalog (ko-KR, en-US, ja-JP, zh-CN, zh-TW, de-DE) at the regular size and at accessibility1 to accessibility5 and measured the menu.

Simulators: iPhone 17 (402 × 874 pt, top inset 62 pt, bottom inset 34 pt) and iPhone SE (3rd generation) (375 × 667 pt, top inset 20 pt, no bottom inset; the smallest iPhone of the deployment target, iOS 17), both iOS 26.5. Every image is the bottom of a whole-screen capture (`xcrun simctl io screenshot`) taken while the test held the state: the bottom 333 pt of the iPhone 17's screen scaled to 900 px wide, the bottom 320 pt of the iPhone SE's at its own 2x scale (744 px wide).

## Images

| File | Device, catalog, size | Build | Selected tab | Menu block |
| --- | --- | --- | --- | --- |
| `iphone17-de-DE-accessibility1-before-search.png` | iPhone 17, de-DE, accessibility1 | before | Locations | 131.3 pt |
| `iphone17-de-DE-accessibility1-before-forecast.png` | same | before | Hourly | 106.3 pt: the menu is 25 pt shorter |
| `iphone17-de-DE-accessibility1-after-search.png` | same | after | Locations | 131.3 pt |
| `iphone17-de-DE-accessibility1-after-forecast.png` | same | after | Hourly | 131.3 pt; each glyph directly over its label, the shorter tabs centered in the row |
| `iphone17-de-DE-accessibility3-before-search.png` | iPhone 17, de-DE, accessibility3 | before | Locations | 197.7 pt |
| `iphone17-de-DE-accessibility3-before-forecast.png` | same | before | Hourly | 162.3 pt |
| `iphone17-de-DE-accessibility3-after-search.png` | same | after | Locations | 197.7 pt |
| `iphone17-de-DE-accessibility3-after-forecast.png` | same | after | Hourly | 197.7 pt |
| `iphonese3-en-US-accessibility4-before-search.png` | iPhone SE, en-US, accessibility4 | before | Locations | 180.0 pt |
| `iphonese3-en-US-accessibility4-before-forecast.png` | same | before | Hourly | 138.5 pt |
| `iphonese3-en-US-accessibility4-after-search.png` | same | after | Locations | 180.0 pt |
| `iphonese3-en-US-accessibility4-after-forecast.png` | same | after | Hourly | 180.0 pt |

With Locations selected the before and after images are the same: that tab is the row's tallest in both.

## Measurements

The menu block is the menu's surface with 8 pt above and below; it is the height BA-7 uses. Before, the surface is the tab buttons' frames with the surface's inset around them (the buttons fill the row). After, the buttons keep their own heights inside a taller row, so the surface is the frame of the view behind the tabs (the Liquid Glass view), as `PageOverTabsWindowTests.BA_5_theMenuIsAsTallWhicheverTabIsSelected` measures it. `data/` has every row (6 catalogs × 6 sizes × 4 selected tabs, per device and build), with each tab button's height.

Catalogs and sizes where the menu's height followed the selected tab before (menu block with Locations, Hourly, Daily, Air selected):

| Device | Catalog, size | Before | After | Label whose forms differ (tab height selected / not) |
| --- | --- | --- | --- | --- |
| iPhone 17 | de-DE, accessibility1 | 131.3, 106.3, 106.3, 106.3 | 131.3 | Locations 107.3 / 82.3 |
| iPhone 17 | de-DE, accessibility3 | 197.7, 162.3, 162.3, 162.3 | 197.7 | Locations 173.7 / 138.3 |
| iPhone SE | en-US, accessibility4 | 180.0, 138.5, 138.5, 138.5 | 180.0 | Locations 156.0 / 114.5, Daily 114.5 / 76.0 |

Labels whose forms differ without changing the menu's height, because another tab is taller in both: de-DE Hourly at accessibility4 on the iPhone SE (156.0 / 114.5; menu block 221.0 before and after). No label of ko-KR, ja-JP, zh-CN or zh-TW differs at either width, and none of en-US at 402 pt. Every other catalog and size has the same height before and after with every tab selected; ko-KR at the regular size is 72.0 pt before and after on both devices.

## BA-7

The banner stays while the page viewport keeps 360 pt with it (window height, less the top inset, the menu block, the banner and the bottom inset). The adaptive banner is 58 pt high for the iPhone 17's 370 pt strip and 54 pt for the iPhone SE's 343 pt strip (the SDK's answer on each simulator).

- iPhone 17: the banner fits in every catalog at every size, before and after. In the two changed rows the viewport with a banner on the Hourly, Daily and Air tabs goes from 613.7 to 588.7 pt (de-DE, accessibility1) and from 557.7 to 522.3 pt (de-DE, accessibility3).
- iPhone SE: in the changed row (en-US, accessibility4) the viewport on the Hourly, Daily and Air tabs goes from 454.5 to 413.0 pt; the banner fits before and after. The banner is omitted before and after, on every tab, at de-DE accessibility5 (menu block 298.0 pt, viewport 295.0 pt) and ja-JP accessibility5 (249.5 pt, 343.5 pt).
- No tab of any catalog and size loses the banner with the change on either device.

## Limits

- Two widths only (402 and 375 pt); a label wraps differently at other widths, so other catalogs and sizes can differ on other iPhones and on iPad.
- The after surface is read from the Liquid Glass view of iOS 26; before iOS 26 the menu draws the thin material instead, which was not measured.
- The app's own launch, the dark theme, Bold Text and a divided (fold) window were not captured.
