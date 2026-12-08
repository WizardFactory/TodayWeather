package net.wizardfactory.todayweather.ui.shell

import android.graphics.Bitmap
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import net.wizardfactory.todayweather.core.domain.shell.BottomArea
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The tab bar of #3392 (AK, 2026-12-09, as YouTube Android): a full-width opaque bar attached to the bottom, square, with
 * no outline and a hairline at its top edge; its background runs under the navigation bar's inset with gesture navigation
 * and ends at the navigation bar with three buttons. The selected tab has a filled glyph and no pill, the others outlined
 * glyphs; with high-contrast text a 2 dp line at the bar's top edge marks the selected tab. The banner is requested at the
 * window's inner width on a phone, a fold and a tablet, and the strip has the bar's edges, with a gap that takes its
 * touches between them.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShellTabBarTest {
    private companion object {
        const val ROWS = 120
        fun row(i: Int) = "bar-row-$i"

        /** Ionicons 2.0.1 (ionic.css): the outlined glyphs the tabs had and the filled ones the selected tab shows. */
        val OUTLINED = mapOf(Tab.LOCATIONS to "", Tab.HOURLY to "", Tab.DAILY to "", Tab.AIR to "")
        val FILLED = mapOf(Tab.LOCATIONS to "", Tab.HOURLY to "", Tab.DAILY to "", Tab.AIR to "")
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val rowTaps = mutableListOf<Int>()

    private fun show(banner: TestBanner?, theme: Theme = Theme.LIGHT) {
        rule.setContent {
            TodayWeatherShell(ShellState(theme, "KR", Tab.HOURLY, "2.1.0"), onRefresh = {}, onMenuRow = {}, onExit = {}, banner = banner?.host()) {
                TabContent(refreshing = false, page = {
                    val scroll = rememberScrollState()
                    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll)) {
                        repeat(ROWS) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag(row(i))) }
                    }
                })
            }
        }
        rule.waitForIdle()
        quiet()
    }

    /**
     * A 24 dp status bar and a navigation bar [navigation] dp high at the bottom ([tappable]: three buttons, whose bar
     * takes touches; otherwise gesture navigation, whose handle does not), or [side] dp at the right.
     */
    private fun insets(navigation: Int = 48, tappable: Boolean = true, side: Int = 0) {
        rule.runOnUiThread {
            fun px(dp: Int) = Math.round(dp * rule.density.density)
            val status = Insets.of(0, px(24), 0, 0)
            val nav = Insets.of(0, 0, px(side), px(navigation))
            val tap = if (tappable) Insets.of(0, px(24), px(side), px(navigation)) else status
            val builder = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), status).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars(), status)
                .setInsets(WindowInsetsCompat.Type.navigationBars(), nav).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), nav)
                .setInsets(WindowInsetsCompat.Type.tappableElement(), tap).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.tappableElement(), tap)
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0), builder.build())
        }
        rule.waitForIdle()
        quiet()
    }

    private fun quiet() {
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun bounds(tag: String): DpRect = rule.onNodeWithTag(tag).getBoundsInRoot()
    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun root(): DpRect = rule.onRoot().getBoundsInRoot()
    private fun px(v: Dp): Int = Math.round(v.value * rule.density.density)
    private fun image(): Bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
    private fun hex(color: Int) = Integer.toHexString(color)

    private fun tapAt(x: Dp, y: Dp) {
        rule.onRoot().performTouchInput { click(Offset(x.toPx(), y.toPx())) }
        rule.waitForIdle()
    }

    @Test
    fun theBarSpansTheWindowWithSquareEdgesInLight() = squareBar(Theme.LIGHT)

    @Test
    fun theBarSpansTheWindowWithSquareEdgesInDark() = squareBar(Theme.DARK)

    private fun squareBar(theme: Theme) {
        show(TestBanner(), theme)
        insets()
        val colors = ShellColors.of(theme, Tab.HOURLY)
        val bar = bounds(ShellTags.TAB_MENU)
        val block = bounds(ShellTags.BOTTOM_MENU)
        assertEquals("the bar starts at the window's left edge", 0, px(bar.left))
        assertEquals("and ends at its right edge", px(root().right), px(bar.right))
        assertEquals("the menu block is the bar's width", px(bar.left) to px(bar.right), px(block.left) to px(block.right))
        assertEquals("attached at the bottom: nothing between the bar and the navigation bar", px(block.bottom), px(bar.bottom))
        assertEquals("the navigation bar's inset under it", px(root().bottom - 48.dp), px(block.bottom))
        // Square corners and no outline: the bar's own opaque color reaches its outermost pixels.
        val image = image()
        val surface = colors.menuSurface.toArgb()
        for (x in listOf(0, image.width - 1)) for (y in listOf(px(bar.top) + px(3.dp), px((bar.top + bar.bottom) / 2), px(bar.bottom) - 1)) {
            assertEquals("$theme: the bar's color at ($x, $y)", hex(surface), hex(image.getPixel(x, y)))
        }
    }

    /**
     * The bar's top edge has one hairline in the theme's divider color: its own first row under the banner's gap, and
     * without a banner the page's last row, the bar meeting the page (one line, not two).
     */
    @Test
    fun aHairlineLiesAtTheBarsTopEdgeInLight() = hairline(Theme.LIGHT)

    @Test
    fun aHairlineLiesAtTheBarsTopEdgeInDark() = hairline(Theme.DARK)

    private fun hairline(theme: Theme) {
        val banner = TestBanner()
        show(banner, theme)
        insets()
        val colors = ShellColors.of(theme, Tab.HOURLY)
        val line = hex(colors.tabLine.toArgb())
        assertTrue(exists(ShellTags.BANNER_STRIP))
        var image = image()
        var top = px(bounds(ShellTags.TAB_MENU).top)
        for (x in listOf(1, image.width / 2, image.width - 2)) {
            assertEquals("$theme, banner: the hairline on the bar's first row at $x", line, hex(image.getPixel(x, top)))
            assertEquals("$theme, banner: the gap above it shows the page", hex(colors.page.toArgb()), hex(image.getPixel(x, top - px(4.dp))))
        }
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        image = image()
        top = px(bounds(ShellTags.TAB_MENU).top)
        assertEquals("without a banner the page ends at the bar", top, px(bounds(ShellTags.PAGE_VIEWPORT).bottom))
        for (x in listOf(1, image.width / 2, image.width - 2)) {
            assertEquals("$theme, no banner: the hairline right above the bar at $x", line, hex(image.getPixel(x, top - 1)))
            assertEquals("$theme, no banner: one line, the bar's first row is its own color", hex(colors.menuSurface.toArgb()), hex(image.getPixel(x, top)))
        }
    }

    /** Per tab: the selected tab shows its filled glyph and no pill, the other three their outlined glyphs. */
    @Test
    fun theSelectedTabHasAFilledGlyphAndNoPill() {
        show(null)
        insets()
        val surface = ShellColors.of(Theme.LIGHT, Tab.HOURLY).menuSurface.toArgb()
        for (tab in Tab.entries) {
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.waitForIdle()
            rule.onNodeWithTag(ShellTags.tab(tab)).assertIsSelected()
            for (item in Tab.entries) {
                val glyph = (if (item == tab) FILLED else OUTLINED).getValue(item)
                val other = (if (item == tab) OUTLINED else FILLED).getValue(item)
                val inTab = hasAnyAncestor(hasTestTag(ShellTags.tab(item)))
                assertEquals("$item's glyph when $tab is selected", 1, rule.onAllNodes(hasText(glyph) and inTab, useUnmergedTree = true).fetchSemanticsNodes().size)
                assertEquals("and not the other one", 0, rule.onAllNodes(hasText(other) and inTab, useUnmergedTree = true).fetchSemanticsNodes().size)
                val pixels = rule.onNodeWithTag(ShellTags.tab(item)).captureToImage().asAndroidBitmap()
                assertEquals("no pill under $item when $tab is selected", hex(surface), hex(pixels.getPixel(px(3.dp), pixels.height / 2)))
            }
        }
    }

    /**
     * High-contrast text: the pill's outline is gone with the pill; a 2 dp line in the tabs' text color at the bar's top
     * edge, across the selected tab, marks it without color, and none marks the others or the selected tab without the
     * setting.
     */
    @Test
    fun withHighContrastTextALineAtTheBarsTopEdgeMarksTheSelectedTab() {
        show(null)
        insets()
        val colors = ShellColors.of(Theme.LIGHT, Tab.HOURLY)
        val ink = hex(colors.tabText.toArgb())
        fun marks(): Map<Tab, Boolean> {
            val image = image()
            val top = px(bounds(ShellTags.TAB_MENU).top)
            return Tab.entries.associateWith { tab ->
                val box = bounds(ShellTags.tab(tab))
                listOf(px(box.left) + px(4.dp), px((box.left + box.right) / 2), px(box.right) - px(4.dp)).all { x ->
                    (1..3).all { dy -> hex(image.getPixel(x, top + dy)) == ink }
                }
            }
        }
        assertEquals("no line by default", Tab.entries.associateWith { false }, marks())
        android.provider.Settings.Secure.putInt(rule.activity.contentResolver, "high_text_contrast_enabled", 1)
        rule.waitForIdle()
        assertEquals("the selected tab's line", Tab.entries.associateWith { it == Tab.HOURLY }, marks())
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).performClick()
        rule.waitForIdle()
        assertEquals("it follows the selection", Tab.entries.associateWith { it == Tab.AIR }, marks())
        android.provider.Settings.Secure.putInt(rule.activity.contentResolver, "high_text_contrast_enabled", 0)
    }

    /** The banner request's width (the strip the shell reports, which TwAds requests at) is the window's inner width. */
    private fun requestWidth(width: Int, side: Int = 0) {
        val banner = TestBanner()
        show(banner)
        insets(side = side)
        assertEquals("the banner's width at a $width dp window with $side dp at the side", width - side, banner.reserved)
        val ad = bounds(ShellTags.BANNER)
        val bar = bounds(ShellTags.TAB_MENU)
        assertEquals("the ad's left edge is the bar's", px(bar.left), px(ad.left))
        assertEquals("and its right edge", px(bar.right), px(ad.right))
        assertEquals("the bar is the inner width", px((width - side).dp), px(bar.right - bar.left))
    }

    @Test
    fun aPhoneRequestsTheBannerAtTheWindowsInnerWidth() = requestWidth(384)

    @Test
    @Config(qualifiers = "w673dp-h841dp-port")
    fun anUnfoldedFoldRequestsTheBannerAtTheWindowsInnerWidth() = requestWidth(673)

    @Test
    @Config(qualifiers = "w841dp-h673dp-land")
    fun anUnfoldedFoldInLandscapeRequestsTheBannerAtTheWindowsInnerWidth() = requestWidth(841)

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land")
    fun aTabletRequestsTheBannerAtTheWindowsInnerWidth() = requestWidth(1280)

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land")
    fun aTabletWithTheNavigationBarAtTheSideRequestsTheBannerBesideIt() = requestWidth(1280, side = 48)

    /** The strip and the bar have the same edges to the pixel, and the gap between the banner and the bar takes its touches. */
    @Test
    fun theStripAndTheBarShareTheirEdgesWithAQuietGapBetween() {
        val banner = TestBanner()
        show(banner)
        insets()
        val strip = bounds(ShellTags.BANNER_STRIP)
        val ad = bounds(ShellTags.BANNER)
        val bar = bounds(ShellTags.TAB_MENU)
        for ((name, r) in listOf("strip" to strip, "banner" to ad)) {
            assertEquals("the $name's left edge is the bar's", px(bar.left), px(r.left))
            assertEquals("the $name's right edge is the bar's", px(bar.right), px(r.right))
        }
        assertEquals("the gap under the banner", px(bar.top - BottomArea.GAP_DP.dp), px(ad.bottom))
        assertEquals("the strip ends at the bar", px(bar.top), px(strip.bottom))
        for (x in listOf(4.dp, root().right / 2, root().right - 4.dp)) tapAt(x, (ad.bottom + bar.top) / 2)
        assertEquals("no row under the gap heard a tap", emptyList<Int>(), rowTaps)
        assertEquals("nor the banner", 0, banner.clicks)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
    }

    /** Gesture navigation: the bar's color runs under the navigation bar's inset, the tabs stay above it. */
    @Test
    fun withGestureNavigationTheBarsColorRunsUnderTheInset() {
        show(TestBanner())
        insets(navigation = 24, tappable = false)
        val surface = hex(ShellColors.of(Theme.LIGHT, Tab.HOURLY).menuSurface.toArgb())
        val image = image()
        for (x in listOf(0, image.width / 2, image.width - 1)) for (y in listOf(image.height - 2, image.height - px(12.dp), image.height - px(23.dp))) {
            assertEquals("the bar's color under the gesture handle at ($x, $y)", surface, hex(image.getPixel(x, y)))
        }
        for (tab in Tab.entries) assertTrue("$tab above the inset", bounds(ShellTags.tab(tab)).bottom <= root().bottom - 24.dp + 0.5.dp)
    }

    /** Three-button navigation: the bar ends at the navigation bar, which keeps the page's color under its buttons. */
    @Test
    fun withThreeButtonNavigationTheBarEndsAtTheNavigationBar() {
        show(TestBanner())
        insets(navigation = 48, tappable = true)
        val colors = ShellColors.of(Theme.LIGHT, Tab.HOURLY)
        val image = image()
        assertNotEquals(colors.page, colors.menuSurface)
        for (x in listOf(0, image.width / 2, image.width - 1)) {
            assertEquals("the page's color under the buttons at $x", hex(colors.page.toArgb()), hex(image.getPixel(x, image.height - px(24.dp))))
        }
        assertEquals(px(root().bottom - 48.dp), px(bounds(ShellTags.TAB_MENU).bottom))
    }
}
