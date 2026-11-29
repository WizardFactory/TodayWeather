package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The bottom area's height model (specs/issue-3246.md, Bottom area; #3259): the strip's inner width, the page viewport
 * left above the menu, the gap, the banner strip and the bottom inset, the 360 dp omission rule and the keyboard.
 */
class BottomAreaTest {
    /** A 360×592 dp phone with a 24 dp status bar and three-button navigation (48 dp). */
    private val phone = WindowSize(widthDp = 360f, heightDp = 592f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)

    /** The anchored adaptive banner's height for a width, as the Ads SDK computes it for a portrait phone. */
    private val adaptive: (Int) -> Int = { width -> (width * 50 / 320).coerceIn(50, 90) }

    /** The menu with its padding at the default text size (one label line) and at the largest (two lines, larger text). */
    private val menuDefault = 74f
    private val menuLargest = 112f

    @Test
    fun BA_1_theViewportEndsAtTheBottomAreaAndTheInsetCountsOnce() {
        val banner = 51
        val area = BottomArea.heightDp(menuDefault, banner, phone.bottomInsetDp)
        assertEquals(menuDefault + BottomArea.GAP_DP - BottomArea.MENU_PADDING_DP + banner + BottomArea.STRIP_BOTTOM_DP + 48f, area)
        assertEquals(592f - 24f - area, BottomArea.viewportDp(phone, menuDefault, banner))
    }

    @Test
    fun BA_2_theStripIsTheWindowWithoutTheSideInsetsAndBothMargins() {
        assertEquals(360 - 2 * 16, BottomArea.stripWidthDp(phone))
        // Landscape with the navigation bar at the side: the side insets are not the strip's.
        assertEquals(832 - 48 - 32, BottomArea.stripWidthDp(WindowSize(832f, 384f, 24f, 0f, 48f)))
        // The width is whole dp, rounded down, so the banner never overflows the strip.
        assertEquals(328, BottomArea.stripWidthDp(phone.copy(widthDp = 360.9f)))
        // Between the menu surface and the banner lies the 16 dp gap; the strip's margins are its own.
        assertEquals(BottomArea.GAP_DP, BottomArea.MENU_PADDING_DP + (BottomArea.stripDp(0) - BottomArea.STRIP_BOTTOM_DP))
    }

    @Test
    fun BA_3_anEligibleBannerTargetsAStripAtTheAdaptiveHeightForItsWidth() {
        val plan = BottomArea.plan(phone, menuDefault, adaptive, wanted = true, hidden = false)
        assertEquals(Strip(328, 51), plan.target)
        assertEquals(plan.target, plan.slot)
        assertEquals(StripPlan(Strip(328, 51), null), BottomArea.plan(phone, menuDefault, adaptive, wanted = false, hidden = false),
            "the slot is known before the banner is wanted, so a request has its width")
    }

    @Test
    fun BA_6_aHiddenBannerTargetsNoStripButKeepsItsSlot() {
        assertEquals(StripPlan(Strip(328, 51), null), BottomArea.plan(phone, menuDefault, adaptive, wanted = true, hidden = true))
    }

    @Test
    fun BA_7_largeFontOmitsTheBanner() {
        // The same window keeps the banner at the default text size and omits it at the largest.
        assertTrue(BottomArea.fits(phone, menuDefault, 51))
        assertFalse(BottomArea.fits(phone, menuLargest, 51))
        assertEquals(StripPlan(null, null), BottomArea.plan(phone, menuLargest, adaptive, wanted = true, hidden = false))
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
        val tablet = WindowSize(widthDp = 1280f, heightDp = 600f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)
        assertEquals(90, adaptive(BottomArea.stripWidthDp(tablet)))
        assertFalse(BottomArea.fits(tablet, menuDefault, 90))
        assertTrue(BottomArea.fits(tablet, menuDefault, 50))
    }

    @Test
    fun BA_7_noMeasuredMenuOrNoWidthMeansNoStrip() {
        assertEquals(StripPlan(null, null), BottomArea.plan(phone, 0f, adaptive, wanted = true, hidden = false))
        assertEquals(StripPlan(null, null), BottomArea.plan(phone.copy(widthDp = 32f), menuDefault, adaptive, wanted = true, hidden = false))
    }

    @Test
    fun BA_10_withoutABannerTheViewportExtendsToTheMenu() {
        assertEquals(menuDefault + 48f, BottomArea.heightDp(menuDefault, null, 48f))
        assertEquals(592f - 24f - menuDefault - 48f, BottomArea.viewportDp(phone, menuDefault, null))
    }

    @Test
    fun BA_11_theKeyboardEndsTheViewportAtItsTop() {
        // The keyboard (300 dp from the window's bottom, over the navigation bar) is taller than what lies under the page.
        val below = BottomArea.heightDp(menuDefault, null, 48f)
        assertEquals(300f - below, BottomArea.keyboardPaddingDp(imeDp = 300f, belowPageDp = below))
        // A closed keyboard, or one lower than the bottom area, leaves the viewport as it is.
        assertEquals(0f, BottomArea.keyboardPaddingDp(imeDp = 0f, belowPageDp = below))
        assertEquals(0f, BottomArea.keyboardPaddingDp(imeDp = below - 1f, belowPageDp = below))
    }

    @Test
    fun theConstantsAreTheSpecsStartingValues() {
        assertEquals(360f, BottomArea.MIN_VIEWPORT_DP)
        assertEquals(16f, BottomArea.MARGIN_DP)
        assertEquals(16f, BottomArea.GAP_DP)
        assertNull(BottomArea.plan(phone, menuDefault, { 0 }, wanted = true, hidden = false).target, "a banner without height has no strip")
    }
}
