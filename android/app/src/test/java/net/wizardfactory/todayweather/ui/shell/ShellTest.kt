package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.unit.dp
import android.graphics.Color
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.core.graphics.ColorUtils
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.espresso.Espresso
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

/** Shell behavior (#2886 AC1): tabs, startup page, menu rows, back on a dialog and the exit confirmation. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShellTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val refreshed = mutableListOf<Tab>()
    private var exits = 0

    private fun show(startup: Tab = Tab.HOURLY, region: String = "KR", values: Map<MenuRow, String> = emptyMap()) {
        rule.setContent {
            TodayWeatherShell(ShellState(Theme.LIGHT, region, startup, "2.0.0", values), onRefresh = { refreshed += it }, onMenuRow = {}, onExit = { exits++ })
        }
        rule.waitForIdle()
    }

    private fun back() {
        Espresso.pressBackUnconditionally()
        rule.waitForIdle()
    }

    @Test
    fun tabsKeepTheirNavigationIconsWhenSelected() {
        show()
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).assertExists()
        val icons = mapOf(
            Tab.LOCATIONS to Glyphs.STAR_OUTLINE,
            Tab.HOURLY to Glyphs.CLOCK_OUTLINE,
            Tab.DAILY to Glyphs.CALENDAR_OUTLINE,
            Tab.AIR to Glyphs.CLOUD_OUTLINE,
        )
        for (tab in Tab.entries) {
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            for ((item, glyph) in icons) {
                val button = rule.onNodeWithTag(ShellTags.tab(item))
                if (item == tab) button.assertIsSelected() else button.assertIsNotSelected()
                val pixels = button.captureToImage().asAndroidBitmap()
                // #3270: the selected tab is a soft pill (the text color at 10 % over the opaque surface; its left edge
                // at mid-height lies inside it, clear of the glyph); every tab's icon and label keep the tab text color.
                val edge = pixels.getPixel(4, pixels.height / 2)
                assertEquals("pill under $item when $tab is selected (${Integer.toHexString(edge)})", item == tab, Color.red(edge) < 0xF0)
                assertTrue("at least 48 × 48 dp", pixels.width >= 96 && pixels.height >= 96)
                fun rowsWithDarkInk(rows: IntRange) = rows.any { y -> (8 until pixels.width - 8).any { x -> Color.red(pixels.getPixel(x, y)) < 0x40 } }
                // At xhdpi the 24 dp glyph line spans rows 8–56 under the 4 dp padding, the label the rows below.
                assertTrue("icon in the text color", rowsWithDarkInk(8 until 56))
                assertTrue("label in the text color", rowsWithDarkInk(56 until pixels.height - 8))
                rule.onNode(hasText(glyph) and hasAnyAncestor(hasTestTag(ShellTags.tab(item))), useUnmergedTree = true).assertExists()
            }
            // The previous tab handler read wall time and ignored repeats within 700 ms.
            Thread.sleep(750)
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            assertTrue("reselecting $tab did not dispatch a manual refresh", refreshed.isEmpty())
            rule.onNodeWithTag(ShellTags.page(tab)).assertExists()
        }
        assertTrue(refreshed.isEmpty())
    }

    @Test
    fun theSelectedTabLabelIsLegibleOnEveryTabBackground() {
        for (theme in Theme.entries) {
            for (tab in Tab.entries) {
                val colors = ShellColors.of(theme, tab)
                assertTrue("$theme $tab label contrast", ColorUtils.calculateContrast(
                    colors.tabSelected.toArgb(), colors.tabBar.toArgb()) >= 4.5)
                // #3270 BA-8: every label is text on the menu's surface, at least 4.5:1, also on the selected tab's soft pill;
                // with high-contrast text the pill's outline is a non-text indicator, at least 3:1 (WCAG 1.4.11).
                val surface = colors.menuSurface.toArgb()
                val pill = ColorUtils.compositeColors(colors.tabIndicator.toArgb(), surface)
                assertTrue("$theme $tab label contrast on the surface", ColorUtils.calculateContrast(colors.tabText.toArgb(), surface) >= 4.5)
                assertTrue("$theme $tab label contrast on the pill", ColorUtils.calculateContrast(colors.tabText.toArgb(), pill) >= 4.5)
                assertTrue("$theme $tab pill outline against the menu", ColorUtils.calculateContrast(
                    ColorUtils.compositeColors(colors.tabIndicatorOutline.toArgb(), surface), surface) >= 3.0)
            }
        }
    }

    /** #3270: with high-contrast text on, the selected pill gets a clear outline; the other tabs get none. */
    @Test
    fun theSelectedPillGetsAnOutlineWithHighContrastText() {
        fun edges(): Pair<Int, Int> {
            val on = rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).captureToImage().asAndroidBitmap()
            val off = rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).captureToImage().asAndroidBitmap()
            return Color.red(on.getPixel(1, on.height / 2)) to Color.red(off.getPixel(1, off.height / 2))
        }
        show()
        val (plain, _) = edges()
        assertTrue("no outline by default (${Integer.toHexString(plain)})", plain > 0xC0)
        android.provider.Settings.Secure.putInt(rule.activity.contentResolver, "high_text_contrast_enabled", 1)
        rule.waitForIdle()
        val (outlined, other) = edges()
        assertTrue("an outline on the selected pill (${Integer.toHexString(outlined)})", outlined < 0x90)
        assertTrue("none on the others (${Integer.toHexString(other)})", other > 0xC0)
        android.provider.Settings.Secure.putInt(rule.activity.contentResolver, "high_text_contrast_enabled", 0)
    }

    @Test
    fun theStartupPageSelectsTheFirstTab() {
        show(startup = Tab.DAILY)
        rule.onNodeWithTag(ShellTags.page(Tab.DAILY)).assertExists()
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).assertDoesNotExist()
    }

    @Test
    fun theMenuOpensAndClosesWithItsArrowAndBack() {
        show()
        rule.onNodeWithTag(ShellTags.MENU).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.MENU).assertIsDisplayed()
        rule.onNodeWithTag(ShellTags.row(MenuRow.SPECIAL_WEATHER)).assertExists()
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.MENU).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        back()
        rule.onNodeWithTag(ShellTags.MENU).assertDoesNotExist()
        assertEquals(0, exits)
    }

    @Test
    fun tb2AndTb3_foreignShellFallsBackWithoutAnAirTab() {
        show(startup = Tab.AIR, region = "US")
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).assertExists()
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertDoesNotExist()
    }

    @Test
    fun koreaOnlyRowsNeedRegionKr() {
        show(region = "US")
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.row(MenuRow.SPECIAL_WEATHER)).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.row(MenuRow.UNITS)).assertExists()
        rule.onNodeWithTag(ShellTags.row(MenuRow.NULLSCHOOL_WIND)).assertExists()
    }

    @Test
    fun menuRowsShowTheirValuesAndKoreaOnlyRowsTheirChevrons() {
        show(values = mapOf(MenuRow.THEME to "밝은 테마", MenuRow.ANALYTICS to "꺼짐"))
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        val chevrons = rule.onAllNodes(hasText(Glyphs.CHEVRON_RIGHT), useUnmergedTree = true)
        chevrons.assertCountEquals(3)
        for (row in listOf(MenuRow.SPECIAL_WEATHER, MenuRow.NATIONAL_WEATHER, MenuRow.NATIONAL_AIR)) {
            rule.onNode(hasText(Glyphs.CHEVRON_RIGHT) and hasAnyAncestor(hasTestTag(ShellTags.row(row))), useUnmergedTree = true).assertExists()
        }
        rule.onNode(hasText("밝은 테마") and hasAnyAncestor(hasTestTag(ShellTags.row(MenuRow.THEME))), useUnmergedTree = true).assertExists()
        rule.onNode(hasText("이용 통계 · 꺼짐") and hasAnyAncestor(hasTestTag(ShellTags.row(MenuRow.ANALYTICS))), useUnmergedTree = true).assertExists()
        rule.onNode(hasText("2.0.0") and hasAnyAncestor(hasTestTag(ShellTags.row(MenuRow.VERSION))), useUnmergedTree = true).assertExists()
    }

    @Test
    fun backOnAMainTabAsksAndBackOnTheDialogOnlyClosesIt() {
        show()
        back()
        rule.onNodeWithText("종료하시겠습니까?").assertIsDisplayed()
        rule.onNodeWithTag(PopupTags.POPUP).assertWidthIsEqualTo(250.dp)
        back() // closes the dialog without an answer
        rule.onNodeWithText("종료하시겠습니까?").assertDoesNotExist()
        assertEquals(0, exits)
        back()
        rule.onNodeWithText("취소").performClick()
        rule.waitForIdle()
        assertEquals(0, exits)
        back()
        rule.onNodeWithText("확인").performClick()
        rule.waitForIdle()
        assertEquals(1, exits)
        assertTrue(refreshed.isEmpty())
    }

    /** #3270: the page runs under the navigation bar; in the dark theme its buttons are light (a dark scrim with three buttons). */
    @Test
    fun theNavigationBarFollowsTheDarkTheme() {
        val window = rule.activity.window
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        rule.runOnUiThread { rule.activity.enableShellSystemBars { true } }
        assertFalse("light buttons over the dark page", controller.isAppearanceLightNavigationBars)
        rule.runOnUiThread { rule.activity.enableShellSystemBars { false } }
        assertTrue("the light system appearance again", controller.isAppearanceLightNavigationBars)
    }

    /**
     * CODEX-3271-6: the activity starts with the system's style (onCreate) and the dark theme switches to the dark one; a
     * configuration change that does not recreate the activity (a window resize) keeps the dark style. AndroidX applies the
     * first call's styles again on every configuration change.
     */
    @Test
    fun theDarkNavigationStyleSurvivesAConfigurationChange() {
        var dark = false
        val window = rule.activity.window
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        rule.runOnUiThread {
            // As MainActivity: the style reads the theme; onCreate applies it before the theme is known, the theme applies it again.
            rule.activity.enableShellSystemBars { dark }
            dark = true
            rule.activity.enableShellSystemBars { dark }
        }
        assertFalse(controller.isAppearanceLightNavigationBars)
        rule.runOnUiThread {
            window.decorView.dispatchConfigurationChanged(android.content.res.Configuration(rule.activity.resources.configuration))
        }
        assertFalse("still the dark style after the configuration change", controller.isAppearanceLightNavigationBars)
    }

    /** The Cordova status bar (config.xml `StatusBarBackgroundColor` #111111): drawn edge to edge, light icons, the shell's #111111 behind them. */
    @Test
    fun theStatusBarIsDarkWithLightIcons() {
        rule.runOnUiThread { rule.activity.enableShellSystemBars() }
        show()
        val window = rule.activity.window
        assertEquals(android.graphics.Color.TRANSPARENT, window.statusBarColor)
        assertFalse("light icons", WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars)
        rule.runOnUiThread {
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0),
                WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).build())
        }
        rule.waitForIdle()
        val image = rule.onRoot().captureToImage().asAndroidBitmap()
        for (y in listOf(0, 47)) assertEquals("row $y", 0xFF111111.toInt(), image.getPixel(image.width / 2, y))
        assertNotEquals("the header starts under it", 0xFF111111.toInt(), image.getPixel(image.width / 2, 48))
    }
}
