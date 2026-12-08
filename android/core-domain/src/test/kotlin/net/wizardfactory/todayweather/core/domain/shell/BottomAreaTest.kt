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
        assertEquals(menuDefault + 8f + banner + 48f, stack)
        assertEquals(8f + banner, BottomArea.stripDp(banner))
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
        assertEquals(360, BottomArea.stripWidthDp(phone.copy(widthDp = 360.9f)))
        assertEquals(640 - 48, BottomArea.stripWidthDp(WindowSize(640f, 360f, 24f, 0f, 48f)))
        assertEquals(673, BottomArea.stripWidthDp(WindowSize(673f, 841f, 24f, 24f, 0f)))
        assertEquals(841, BottomArea.stripWidthDp(WindowSize(841f, 673f, 24f, 24f, 0f)))
        assertEquals(1280, BottomArea.stripWidthDp(WindowSize(1280f, 800f, 24f, 48f, 0f)))
        assertEquals(1280 - 48, BottomArea.stripWidthDp(WindowSize(1280f, 800f, 24f, 0f, 48f)))
        assertEquals(BottomArea.GAP_DP + 51f, BottomArea.stripDp(51))
        assertEquals(menuDefault + BottomArea.GAP_DP + 51f + 48f, BottomArea.heightDp(menuDefault, 51, 48f))
    }

    /**
     * The width is the layout's whole pixels of the inner width turned back into whole dp, rounded down, so the banner
     * never overflows the bar's edges, at every density.
     */
    @Test
    fun BA_2_theStripsWidthIsTheInnerWidthInWholeDpAtEveryDensity() {
        val problems = mutableListOf<String>()
        for (density in listOf(1f, 1.5f, 2f, 2.625f, 2.75f, 3f, 3.5f)) for (tenths in 1500..24000 step 7) {
            val width = tenths / 10f
            val dp = BottomArea.stripWidthDp(WindowSize(width, 800f, 24f, 48f, 0f), density)
            val available = kotlin.math.floor(width * density + 0.001f).toInt()
            if (dp * density > available + 0.01f) problems += "$density $width: $dp dp overflows $available px"
            if ((dp + 1) * density <= available - 0.01f) problems += "$density $width: $dp dp leaves a whole dp"
        }
        assertEquals(emptyList(), problems.take(10))
        assertEquals(0, BottomArea.stripWidthDp(WindowSize(0f, 800f, 24f, 48f, 0f)))
    }

    @Test
    fun BA_2_theGuardRunsFromTheBannersTopToTheBar() {
        assertEquals(51f + 8f, BottomArea.guardDp(51))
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
        assertFalse(BottomArea.fits(WindowSize(360f, exact - 0.5f, 0f, 0f, 0f), menuDefault, banner))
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

    @Test
    fun BA_7_noMeasuredMenuOrNoWidthMeansNoStrip() {
        assertEquals(StripPlan(null, null), BottomArea.plan(phone, 0f, adaptive, wanted = true, hidden = false))
        assertEquals(StripPlan(null, null), BottomArea.plan(phone.copy(widthDp = 0f), menuDefault, adaptive, wanted = true, hidden = false))
    }

    @Test
    fun BA_10_theContentPaddingIsTheStackWithTheReservedStrip() {
        // With a strip: menu block, gap, banner and inset; scrolled to the end the last row ends above the banner.
        assertEquals(menuDefault + 8f + 51f + 48f, BottomArea.contentPaddingDp(BottomArea.heightDp(menuDefault, 51, 48f), keyboardDp = 0f))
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
        assertEquals(8f, BottomArea.GAP_DP)
        assertEquals(48f, BottomArea.TAB_TARGET_DP)
        assertNull(BottomArea.plan(phone, menuDefault, { 0 }, wanted = true, hidden = false).target, "a banner without height has no strip")
    }
}
