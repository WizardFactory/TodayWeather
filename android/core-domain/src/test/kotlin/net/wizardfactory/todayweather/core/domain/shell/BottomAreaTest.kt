package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The bottom stack's height model (specs/issue-3246.md, Bottom area; #3270; #3392, the full-width tab bar): the strip's
 * width (the window's inner width, the bar's), the stack (inset, menu block, the gap and the banner above it), the guard
 * area, the content padding every scrolling page ends with, the 360 dp omission rule with the measured bar and the
 * keyboard.
 */
class BottomAreaTest {
    /** A 360×592 dp phone with a 24 dp status bar and three-button navigation (48 dp). */
    private val phone = WindowSize(widthDp = 360f, heightDp = 592f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)

    /** The anchored adaptive banner's height for a width, as the Ads SDK computes it for a portrait phone. */
    private val adaptive: (Int) -> Int = { width -> (width * 50 / 320).coerceIn(50, 90) }

    /** The tab bar at the default text size (one label line) and at the largest (two lines, larger text). */
    private val menuDefault = 50f
    private val menuLargest = 92f

    @Test
    fun BA_1_theStackIsTheInsetTheMenuBlockTheGapAndTheBanner() {
        val banner = 51
        val stack = BottomArea.heightDp(menuDefault, banner, phone.bottomInsetDp)
        // The gap is the strip's: the banner adds it and its own height; without one the bar meets the page.
        assertEquals(menuDefault + 4f + banner + 48f, stack)
        assertEquals(4f + banner, BottomArea.stripDp(banner))
        assertEquals(menuDefault + 48f, BottomArea.heightDp(menuDefault, null, phone.bottomInsetDp))
        assertEquals(592f - 24f - stack, BottomArea.viewportDp(phone, menuDefault, banner))
    }

    /**
     * #3392 (AK, 2026-12-09): the tab bar spans the window's inner width and the banner is requested at that width, on a
     * phone, a fold and a tablet, the side insets (three-button navigation at the side) not the strip's; the gap above
     * the bar is the strip's, so without a banner the bar meets the page.
     */
    @Test
    fun issue3392_theStripIsTheWindowsInnerWidthAndTheGapIsTheStrips() {
        assertEquals(360, BottomArea.stripWidthDp(phone))
        assertEquals(360, BottomArea.stripWidthDp(phone.copy(widthDp = 360.4f)))
        assertEquals(640 - 48, BottomArea.stripWidthDp(WindowSize(640f, 360f, 24f, 0f, 48f)))
        assertEquals(673, BottomArea.stripWidthDp(WindowSize(673f, 841f, 24f, 24f, 0f)))
        assertEquals(841, BottomArea.stripWidthDp(WindowSize(841f, 673f, 24f, 24f, 0f)))
        assertEquals(1280, BottomArea.stripWidthDp(WindowSize(1280f, 800f, 24f, 48f, 0f)))
        assertEquals(1280 - 48, BottomArea.stripWidthDp(WindowSize(1280f, 800f, 24f, 0f, 48f)))
        assertEquals(BottomArea.GAP_DP + 51f, BottomArea.stripDp(51))
        assertEquals(menuDefault + BottomArea.GAP_DP + 51f + 48f, BottomArea.heightDp(menuDefault, 51, 48f))
    }

    /**
     * The Ads SDK's own conversion of a banner's dp to the pixels its ad view is laid out at (AdMob 25.3.0,
     * `AdSize.getWidthInPixels`: `(int) TypedValue.applyDimension(COMPLEX_UNIT_DIP, dp, metrics)`, the float product with
     * the density, truncated). ShellTabBarTest checks it against the SDK itself.
     */
    private fun sdkPx(dp: Int, density: Float): Int = (dp.toFloat() * density).toInt()

    /**
     * CODEX-3393-1: the request is the widest whole dp whose ad, at the SDK's conversion, fits the strip's pixels: never
     * wider than the strip, and one dp more would be. At 420 dpi a 1,076 px strip takes 410 dp (1,076 px), not 409
     * (1,073 px); a 1,080 px strip 411 dp (1,078 px). The layout's pixels are the window's whole pixels less the side
     * insets', which the dp of the [WindowSize] carry.
     */
    @Test
    fun BA_2_theRequestIsTheWidestWholeDpWhoseAdFitsTheStripsPixels() {
        assertEquals(410, BottomArea.stripWidthDp(WindowSize(1076 / 2.625f, 800f, 24f, 48f, 0f), 2.625f))
        assertEquals(411, BottomArea.stripWidthDp(WindowSize(1080 / 2.625f, 800f, 24f, 48f, 0f), 2.625f))
        assertEquals(410, BottomArea.stripWidthDp(WindowSize(1124 / 2.625f, 800f, 24f, 48f, 48 / 2.625f), 2.625f))
        val problems = mutableListOf<String>()
        for (density in listOf(1f, 1.5f, 2f, 2.4375f, 2.625f, 2.75f, 3f, 3.5f)) for (pixels in 200..3000) {
            val dp = BottomArea.stripWidthDp(WindowSize(pixels / density, 800f, 24f, 48f, 0f), density)
            if (sdkPx(dp, density) > pixels) problems += "$density, $pixels px: $dp dp is ${sdkPx(dp, density)} px, wider than the strip"
            if (sdkPx(dp + 1, density) <= pixels) problems += "$density, $pixels px: ${dp + 1} dp would fit too"
        }
        assertEquals(emptyList(), problems.take(10), "${problems.size} widths")
        assertEquals(0, BottomArea.stripWidthDp(WindowSize(0f, 800f, 24f, 48f, 0f)))
    }

    /**
     * CODEX-3393-3: BA-7 decides with the pixels the layout gives the stack: the strip is the gap and the banner in whole
     * pixels as the layout rounds them. At 390 dpi (2.4375) a 1,351 px window with a 59 px status bar, a 117 px navigation
     * bar, a 122 px tab bar and a 68 dp banner (plus 4 dp gap = 72 dp) leaves 360 dp in exact dp, but the strip is laid
     * out 176 px high (175.5 rounded), so the viewport is 877 px, 359.79 dp: the banner is omitted.
     */
    @Test
    fun BA_7_theViewportIsCountedInTheLayoutsPixels() {
        val d = 2.4375f
        val window = WindowSize(1080 / d, 1351 / d, 59 / d, 117 / d, 0f)
        assertEquals(StripPlan(null, null), BottomArea.plan(window, 122 / d, { 68 }, wanted = true, hidden = false, density = d))
        // Every window the plan keeps a banner for has 360 dp of viewport in the layout's pixels: the window's whole
        // pixels less the bars', the bar's and the strip's, the strip rounded as the layout rounds its dp.
        val problems = mutableListOf<String>()
        for (density in listOf(1.5f, 2.4375f, 2.625f, 2.75f, 3.5f)) for (height in 1000..1500) for (banner in listOf(50, 57, 64)) {
            val top = 59
            val bottom = 117
            val menu = 122
            val plan = BottomArea.plan(WindowSize(1080 / density, height / density, top / density, bottom / density, 0f),
                menu / density, { banner }, wanted = true, hidden = false, density = density)
            val strip = Math.round((BottomArea.GAP_DP + banner) * density)
            val viewport = height - top - bottom - menu - strip
            if (plan.slot != null && viewport < BottomArea.MIN_VIEWPORT_DP * density) problems += "$density, $height px, $banner dp: $viewport px"
            if (plan.slot == null && viewport >= BottomArea.MIN_VIEWPORT_DP * density) problems += "$density, $height px, $banner dp: omitted at $viewport px"
        }
        assertEquals(emptyList(), problems.take(10), "${problems.size} windows")
    }

    @Test
    fun BA_2_theGuardRunsFromTheBannersTopToTheBar() {
        assertEquals(51f + 4f, BottomArea.guardDp(51))
        // The guard's bottom is the bar's top: the stack's top minus the guard.
        val stack = BottomArea.heightDp(menuDefault, 51, 48f)
        assertEquals(stack, 48f + menuDefault + BottomArea.guardDp(51))
    }

    @Test
    fun BA_3_anEligibleBannerTargetsAStripAtTheAdaptiveHeightForItsWidth() {
        val plan = BottomArea.plan(phone, menuDefault, adaptive, wanted = true, hidden = false)
        assertEquals(Strip(360, 56), plan.target)
        assertEquals(plan.target, plan.slot)
        assertEquals(StripPlan(Strip(360, 56), null), BottomArea.plan(phone, menuDefault, adaptive, wanted = false, hidden = false),
            "the slot is known before the banner is wanted, so a request has its width")
    }

    @Test
    fun BA_3_aTabletRequestsTheBannerAtItsInnerWidth() {
        val tablet = WindowSize(widthDp = 1280f, heightDp = 800f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)
        assertEquals(Strip(1280, 90), BottomArea.plan(tablet, menuDefault, adaptive, wanted = true, hidden = false).target)
    }

    @Test
    fun BA_6_aHiddenBannerTargetsNoStripButKeepsItsSlot() {
        assertEquals(StripPlan(Strip(360, 56), null), BottomArea.plan(phone, menuDefault, adaptive, wanted = true, hidden = true))
    }

    @Test
    fun BA_7_largeFontOmitsTheBanner() {
        // The same window keeps the banner with the bar measured at the default text size and omits it at the largest.
        val short = phone.copy(heightDp = 560f)
        assertTrue(BottomArea.fits(short, menuDefault, 51))
        assertFalse(BottomArea.fits(short, menuLargest, 51))
        assertEquals(StripPlan(null, null), BottomArea.plan(short, menuLargest, adaptive, wanted = true, hidden = false))
    }

    @Test
    fun BA_7_compactLandscapeOmitsTheBanner() {
        val landscape = WindowSize(widthDp = 832f, heightDp = 384f, topInsetDp = 24f, bottomInsetDp = 0f, sideInsetsDp = 48f)
        assertEquals(StripPlan(null, null), BottomArea.plan(landscape, menuDefault, adaptive, wanted = true, hidden = false))
    }

    @Test
    fun BA_7_theInsetAndTheBannerHeightForTheWidthDecide() {
        // 360 dp exactly is enough: the viewport may not be shorter.
        val banner = 51
        val exact = BottomArea.heightDp(menuDefault, banner, 0f) + 360f
        assertTrue(BottomArea.fits(WindowSize(360f, exact, 0f, 0f, 0f), menuDefault, banner))
        assertFalse(BottomArea.fits(WindowSize(360f, exact - 1f, 0f, 0f, 0f), menuDefault, banner))
        // Three-button navigation takes 48 dp where gestures take 24: the same phone can fit with one and not the other.
        val gesture = WindowSize(360f, exact + 24f, 0f, 24f, 0f)
        assertTrue(BottomArea.fits(gesture, menuDefault, banner))
        assertFalse(BottomArea.fits(gesture.copy(bottomInsetDp = 48f), menuDefault, banner))
        // A wider window gets a taller banner, which a short window cannot fit.
        val tablet = WindowSize(widthDp = 1280f, heightDp = 560f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)
        assertEquals(90, adaptive(BottomArea.stripWidthDp(tablet)))
        assertFalse(BottomArea.fits(tablet, menuDefault, 90))
        assertTrue(BottomArea.fits(tablet, menuDefault, 50))
    }

    /** CODEX-3396-7: the layout pass's BA-7 (the area under the status bar and the bar's pixels) agrees with the plan's. */
    @Test
    fun BA_7_theLayoutsCheckAgreesWithThePlans() {
        for (density in listOf(1f, 1.5f, 2f, 2.625f, 3f)) for (heightDp in 400..520) for (menuPx in listOf(48, 53, 60).map { (it * density).toInt() }) {
            val window = WindowSize(360f, heightDp.toFloat(), 24f, 48f, 0f)
            val area = BottomArea.px(window.heightDp, density) - BottomArea.px(window.topInsetDp, density)
            assertEquals(BottomArea.fits(window, menuPx / density, 50, density), BottomArea.fitsAbove(area, menuPx, 50, window.bottomInsetDp, density),
                "$density, $heightDp dp, bar $menuPx px")
        }
    }

    @Test
    fun BA_7_noMeasuredMenuOrNoWidthMeansNoStrip() {
        assertEquals(StripPlan(null, null), BottomArea.plan(phone, 0f, adaptive, wanted = true, hidden = false))
        assertEquals(StripPlan(null, null), BottomArea.plan(phone.copy(widthDp = 0f), menuDefault, adaptive, wanted = true, hidden = false))
    }

    @Test
    fun BA_10_theContentPaddingIsTheStackWithTheReservedStrip() {
        // With a strip: menu block, gap, banner and inset; scrolled to the end the last row ends above the banner.
        assertEquals(menuDefault + 4f + 51f + 48f, BottomArea.contentPaddingDp(BottomArea.heightDp(menuDefault, 51, 48f), keyboardDp = 0f))
        // Without one: the menu block and the inset only, no banner-height gap.
        assertEquals(menuDefault + 48f, BottomArea.contentPaddingDp(BottomArea.heightDp(menuDefault, null, 48f), keyboardDp = 0f))
        // Gesture navigation's thinner inset, and the menu grown at the largest text.
        assertEquals(menuLargest + 24f, BottomArea.contentPaddingDp(BottomArea.heightDp(menuLargest, null, 24f), keyboardDp = 0f))
        assertEquals(592f - 24f - menuDefault - 48f, BottomArea.viewportDp(phone, menuDefault, null))
    }

    @Test
    fun BA_11_theKeyboardTakesTheStacksPaddingOver() {
        val stack = BottomArea.heightDp(menuDefault, null, 48f)
        // The keyboard (300 dp from the window's bottom, over the navigation bar) covers the whole stack: no padding left.
        assertEquals(0f, BottomArea.contentPaddingDp(stack, keyboardDp = 300f))
        // A keyboard lower than the stack leaves the part of the stack above it.
        assertEquals(20f, BottomArea.contentPaddingDp(stack, keyboardDp = stack - 20f))
        assertEquals(stack, BottomArea.contentPaddingDp(stack, keyboardDp = -1f))
    }

    @Test
    fun theConstantsAreTheSpecsStartingValues() {
        assertEquals(360f, BottomArea.MIN_VIEWPORT_DP)
        assertEquals(4f, BottomArea.GAP_DP)
        assertEquals(48f, BottomArea.TAB_TARGET_DP)
        assertNull(BottomArea.plan(phone, menuDefault, { 0 }, wanted = true, hidden = false).target, "a banner without height has no strip")
    }
}
