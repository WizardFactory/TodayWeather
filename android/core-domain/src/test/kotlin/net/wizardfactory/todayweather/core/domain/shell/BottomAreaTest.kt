package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The floating stack's height model (specs/issue-3246.md, Bottom area; #3270, the iOS layout of #3261): the strip's
 * width (the menu's, at most 600 dp), the stack (inset, menu block, banner directly above it), the guard area, the
 * content padding every scrolling page ends with, the 360 dp omission rule with the measured menu and the keyboard.
 */
class BottomAreaTest {
    /** A 360×592 dp phone with a 24 dp status bar and three-button navigation (48 dp). */
    private val phone = WindowSize(widthDp = 360f, heightDp = 592f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)

    /** The anchored adaptive banner's height for a width, as the Ads SDK computes it for a portrait phone. */
    private val adaptive: (Int) -> Int = { width -> (width * 50 / 320).coerceIn(50, 90) }

    /** The menu with its padding at the default text size (one label line) and at the largest (two lines, larger text). */
    private val menuDefault = 72f
    private val menuLargest = 112f

    @Test
    fun BA_1_theStackIsTheInsetTheMenuBlockAndTheBannerDirectlyAboveIt() {
        val banner = 51
        val stack = BottomArea.heightDp(menuDefault, banner, phone.bottomInsetDp)
        // The menu block's top padding is the gap: the banner adds only its own height.
        assertEquals(menuDefault + banner + 48f, stack)
        assertEquals(BottomArea.MENU_PADDING_DP, BottomArea.GAP_DP)
        assertEquals(banner.toFloat(), BottomArea.stripDp(banner))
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

    @Test
    fun BA_2_theStripIsTheMenusWidthCappedAt600() {
        assertEquals(360 - 2 * 16, BottomArea.stripWidthDp(phone))
        // Landscape with the navigation bar at the side: the side insets are not the strip's.
        assertEquals(640 - 48 - 32, BottomArea.stripWidthDp(WindowSize(640f, 360f, 24f, 0f, 48f)))
        // The width is whole dp, rounded down, so the banner never overflows the menu's edges.
        assertEquals(328, BottomArea.stripWidthDp(phone.copy(widthDp = 360.9f)))
        // A tablet: the menu stops at 600 dp and so does the banner (CODEX-3269-16 on iOS).
        assertEquals(600, BottomArea.stripWidthDp(WindowSize(1280f, 800f, 24f, 48f, 0f)))
        assertEquals(600, BottomArea.stripWidthDp(WindowSize(632f, 800f, 24f, 48f, 0f)))
        assertEquals(599, BottomArea.stripWidthDp(WindowSize(631f, 800f, 24f, 48f, 0f)))
    }

    /**
     * CODEX-3271-5: a window too narrow for four 48 dp targets with 16 dp margins narrows the margins, for the menu and
     * the banner alike: 220 dp leaves 7 dp margins and a 206 dp menu, and the banner is requested at 206 dp.
     */
    @Test
    fun BA_2_aNarrowWindowNarrowsTheMarginsForTheMenuAndTheBannerAlike() {
        val narrow = WindowSize(220f, 800f, 24f, 48f, 0f)
        assertEquals(7f, BottomArea.menuMarginDp(narrow))
        assertEquals(206f, BottomArea.menuWidthDp(narrow))
        assertEquals(206, BottomArea.stripWidthDp(narrow))
        // Narrower than the least menu: no margins, the menu and the banner take the whole width.
        assertEquals(0f, BottomArea.menuMarginDp(narrow.copy(widthDp = 200f)))
        assertEquals(200, BottomArea.stripWidthDp(narrow.copy(widthDp = 200f)))
        // Wide enough: 16 dp, and the 600 dp cap.
        assertEquals(16f, BottomArea.menuMarginDp(phone))
        assertEquals(600f, BottomArea.menuWidthDp(narrow.copy(widthDp = 1024f)))
        assertEquals(600, BottomArea.stripWidthDp(narrow.copy(widthDp = 633f)))
    }

    /**
     * CODEX-3271-5 (round 2): one pixel box for the menu and the banner. 221 dp at mdpi: a 206 px menu, the odd pixel in
     * the right margin (7 and 8 px). Across widths and densities the box keeps the least menu (four 48 dp tabs) where it
     * fits, stays inside the window and is centered to the pixel.
     */
    @Test
    fun BA_2_theMenusPixelBoxIsSharedAndKeepsFour48DpTabs() {
        assertEquals(BottomArea.MenuPixels(7, 206), BottomArea.menuPixels(221, 1f))
        assertEquals(BottomArea.MenuPixels(15, 412), BottomArea.menuPixels(442, 2f))
        assertEquals(BottomArea.MenuPixels(424, 1200), BottomArea.menuPixels(2048, 2f), "the 600 dp cap at xhdpi, centered")
        assertEquals(206, BottomArea.stripWidthDp(WindowSize(221f, 800f, 24f, 48f, 0f), 1f))
        val problems = mutableListOf<String>()
        for (density in listOf(1f, 1.5f, 2f, 2.625f, 2.75f, 3f, 3.5f)) for (available in 150..2400) {
            val box = BottomArea.menuPixels(available, density)
            val least = kotlin.math.ceil(BottomArea.MENU_LEAST_DP * density - 0.001f).toInt()
            val right = available - box.leftPx - box.widthPx
            if (box.widthPx < minOf(available, least)) problems += "$density $available: ${box.widthPx} px under the least $least"
            if (box.leftPx < 0 || right < 0 || right - box.leftPx !in 0..1) problems += "$density $available: margins ${box.leftPx} and $right"
            if (box.widthPx > (BottomArea.MENU_MAX_WIDTH_DP * density).toInt() + 1) problems += "$density $available: over the cap"
        }
        assertEquals(emptyList(), problems.take(10))
    }

    @Test
    fun BA_2_theGuardRunsFromTheBannersTopToTheMenusSurface() {
        assertEquals(51f + 8f, BottomArea.guardDp(51))
        // The guard's bottom is the menu's surface: the stack's top minus the guard is the menu block's top padding lower.
        val stack = BottomArea.heightDp(menuDefault, 51, 48f)
        val menuSurfaceTop = 48f + menuDefault - BottomArea.MENU_PADDING_DP
        assertEquals(stack, menuSurfaceTop + BottomArea.guardDp(51))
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
    fun BA_3_aTabletRequestsTheBannerAtTheMenusCappedWidth() {
        val tablet = WindowSize(widthDp = 1280f, heightDp = 800f, topInsetDp = 24f, bottomInsetDp = 48f, sideInsetsDp = 0f)
        assertEquals(Strip(600, 90), BottomArea.plan(tablet, menuDefault, adaptive, wanted = true, hidden = false).target)
    }

    @Test
    fun BA_6_aHiddenBannerTargetsNoStripButKeepsItsSlot() {
        assertEquals(StripPlan(Strip(328, 51), null), BottomArea.plan(phone, menuDefault, adaptive, wanted = true, hidden = true))
    }

    @Test
    fun BA_7_largeFontOmitsTheBanner() {
        // The same window keeps the banner with the menu measured at the default text size and omits it at the largest.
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
        // A wider window gets a taller banner (at the capped width), which a short window cannot fit.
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
        // With a strip: menu block, banner and inset; scrolled to the end the last row ends above the banner.
        assertEquals(menuDefault + 51f + 48f, BottomArea.contentPaddingDp(BottomArea.heightDp(menuDefault, 51, 48f), keyboardDp = 0f))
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
        assertEquals(16f, BottomArea.MARGIN_DP)
        assertEquals(8f, BottomArea.GAP_DP)
        assertEquals(600f, BottomArea.MENU_MAX_WIDTH_DP)
        assertNull(BottomArea.plan(phone, menuDefault, { 0 }, wanted = true, hidden = false).target, "a banner without height has no strip")
    }
}
