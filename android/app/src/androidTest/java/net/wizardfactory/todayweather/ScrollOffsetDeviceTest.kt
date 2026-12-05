package net.wizardfactory.todayweather

import android.app.Activity
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import android.app.UiAutomation
import android.content.res.Configuration
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onRoot
import androidx.core.graphics.Insets
import net.wizardfactory.todayweather.core.data.WeatherRepository
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The page's scroll offset on a device (#3297), with the App Open fixture of [AppOpenDeviceTest] (`-e appOpen fixture`)
 * in a process of its own: that class needs the process's cold launch. Release CI runs it in `device-tests`.
 */
@RunWith(AndroidJUnit4::class)
class ScrollOffsetDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val device = AppOpenDevice()
    private val instrumentation = device.instrumentation

    /**
     * #3297 with the device's own system bars and navigation mode: a page scrolled to its end stays at its end across the
     * activity's recreation, and across an App Open ad that hides the system bars as Google's translucent `AdActivity`
     * does (API 30+: the fixture's activity is made translucent, so the app's window stays visible under it and loses
     * the bars' insets; before API 30 the app's window is stopped under the opaque fixture).
     *
     * The reader scrolled by touch, so the device is put in touch mode first. Out of touch mode a recreated window gives
     * focus to the page's first focusable element and brings it into view (#3364); that is not this test's scenario.
     */
    @Test
    fun PR_3_E_4_aPageAtItsEndStaysThereAcrossARecreationAndAnAdThatHidesTheSystemBars() {
        assumeTrue("needs -e appOpen fixture", appOpenFixture())
        // A key event (the emulator runner's MENU after boot, a stray key) leaves the device out of touch mode until a
        // real touch; the test's own clicks and scrolls are not real touches.
        instrumentation.setInTouchMode(true)
        device.seed()
        HeldWeather.release()
        device.launcher()
        val main = device.await("the app opened") { device.resumed<MainActivity>() }
        settle()
        // A cold launch's ad, should one have loaded in its window, is closed first.
        fixtureAd()?.let { ad ->
            instrumentation.runOnMainSync { FixtureAppOpen.dismiss(ad) }
            device.await("back to the app") { device.resumed<MainActivity>() }
        }
        device.closeRetry(compose)
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        compose.waitForIdle()
        // CODEX-3348-11: the page really scrolls, with its chart, and the end it reached is kept as a number (the range
        // object reads the old page's state again).
        val before = diagnosis()
        val chart = compose.onAllNodes(hasTestTag(ForecastTags.block(1)), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull()?.size?.height ?: 0
        assertTrue("the Daily chart block is laid out; $before", chart > 0)
        val endValue = pageRange().value()
        val endMax = pageRange().maxValue()
        assertTrue("the Daily page scrolls; $before", endMax > 0f)
        assertEquals("at the end; $before", endMax, endValue, 0.5f)

        // The scenario's precondition: a touch reader, with nothing of the page focused (#3364).
        assertTrue("the device is out of touch mode: a recreated window would focus the page's first element and " +
            "scroll to it (#3364); $before", touchMode(main) == true)
        val focused = focusedTags(inPage = true)
        assertTrue("the page's $focused is focused although the window is in touch mode: a recreation would bring it " +
            "into view (#3364); $before", focused.isEmpty())

        // E-4 and #3297: the recreated activity's first frame keeps the bars, so the restored offset is not clamped.
        instrumentation.runOnMainSync { main.recreate() }
        val recreated = device.await("the activity was recreated") { device.resumed<MainActivity>()?.takeIf { it !== main } }
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertEquals("the end after the recreation; before: $before; after: ${diagnosis()}", endValue, pageRange().value(), 0.5f)
        assertEquals("still the end; ${diagnosis()}", pageRange().maxValue(), pageRange().value(), 0.5f)
        val viewportEnd = viewportBottom()
        val bars = systemBars(recreated)

        // PR-3 and #3297: the ad hides the system bars over the app; its close finds the page where it was.
        val presented = FixtureAppOpen.presentations
        device.home(recreated)
        device.launcher()
        val ad = device.await("the App Open ad covers the app") { fixtureAd() }
        assertEquals(presented + 1, FixtureAppOpen.presentations)
        instrumentation.runOnMainSync {
            if (Build.VERSION.SDK_INT >= 30) ad.setTranslucent(true)
            WindowCompat.getInsetsController(ad.window, ad.window.decorView).hide(WindowInsetsCompat.Type.systemBars())
        }
        if (Build.VERSION.SDK_INT >= 30) {
            device.until("the app's window under the ad lost the bars' insets") {
                var bottom = -1
                instrumentation.runOnMainSync {
                    bottom = ViewCompat.getRootWindowInsets(recreated.window.decorView)?.getInsets(WindowInsetsCompat.Type.navigationBars())?.bottom ?: -1
                }
                bottom == 0
            }
            settle()
            // The shell reads the bars ignoring their visibility: the same values as before (#3297, design A). The app's
            // window under the ad is not the resumed one, so its layout is read after the close.
            assertEquals("the bars ignoring visibility under the ad", bars, systemBars(recreated))
        }
        instrumentation.runOnMainSync { FixtureAppOpen.dismiss(ad) }
        assertSame(recreated, device.await("back to the app") { device.resumed<MainActivity>() })
        settle()
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertEquals("the end after the ad's close; ${diagnosis()}", endValue, pageRange().value(), 0.5f)
        assertEquals("the viewport's end after the ad's close", viewportEnd, viewportBottom(), 0.5f)

        // A real change applies at once: in landscape the navigation bar of a phone lies at the side (or the bottom
        // inset changes), and the shell lays out with the new bars.
        try {
            instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_90)
            val rotated = device.await("the activity was recreated in landscape") {
                device.resumed<MainActivity>()?.takeIf { it !== recreated && it.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE }
            }
            settle()
            compose.waitForIdle()
            // A phone's three-button bar moves to the side (API 24 here); a gesture handle stays at the bottom.
            val turned = systemBars(rotated)
            android.util.Log.i("ScrollOffsetDeviceTest", "bars: portrait $bars, landscape $turned")
            val page = compose.onNodeWithTag(ShellTags.page(Tab.DAILY)).fetchSemanticsNode().boundsInRoot
            val width = compose.onRoot().fetchSemanticsNode().size.width
            assertEquals("the page clears the side bars", turned.left.toFloat(), page.left, 1f)
            assertEquals("the page clears the side bars", (width - turned.right).toFloat(), page.right, 1f)
        } finally {
            instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_0)
        }
    }

    /** The window's system bars ignoring their visibility, with the cutout, as the shell reads them (pixels). */
    private fun systemBars(activity: Activity): Insets {
        var insets = Insets.NONE
        instrumentation.runOnMainSync {
            // As the shell's sides: the bars and a camera cutout at the side in landscape.
            ViewCompat.getRootWindowInsets(activity.window.decorView)?.let {
                insets = Insets.max(it.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars()), it.getInsets(WindowInsetsCompat.Type.displayCutout()))
            }
        }
        return insets
    }

    private fun viewportBottom(): Float = compose.onNodeWithTag(ShellTags.PAGE_VIEWPORT, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.bottom

    /**
     * What decides the page's scroll range, for a failure's message (the API 24 release CI run 47531990432 lost 842 px of
     * offset on a page 1487 px shorter than an emulator's): the range, each block's height, the viewport and the weather.
     */
    private fun diagnosis(): String {
        val blocks = (0..9).mapNotNull { i ->
            compose.onAllNodes(hasTestTag(ForecastTags.block(i)), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull()?.let { "$i=${it.size.height}" }
        }
        val key = WeatherRepository.key(device.place)
        return "range ${pageRange().value()}/${pageRange().maxValue()}, blocks $blocks, viewport ${viewportBottom()}, " +
            "weather ${key in device.app.weather.weather.value}, loading ${key in device.app.weather.loading.value}, " +
            "touch mode ${device.resumed<MainActivity>()?.let(::touchMode)}, focused ${focusedTags(inPage = false)}"
    }

    /** Whether [activity]'s window is in touch mode. */
    private fun touchMode(activity: Activity): Boolean? {
        var touch: Boolean? = null
        instrumentation.runOnMainSync { touch = activity.window.decorView.isInTouchMode }
        return touch
    }

    /** The test tags of the focused nodes, of the Daily page's only if [inPage]. */
    private fun focusedTags(inPage: Boolean): List<String> {
        val focused = SemanticsMatcher.expectValue(SemanticsProperties.Focused, true)
        val matcher = if (inPage) focused and hasAnyAncestor(hasTestTag(ForecastTags.PAGE)) else focused
        return compose.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.config.getOrNull(SemanticsProperties.TestTag) ?: "an untagged node" }
    }

    private fun pageRange(): ScrollAxisRange =
        compose.onNodeWithTag(ForecastTags.PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]

    /** The fixture's full-screen activity, resumed over the app. */
    private fun fixtureAd(): Activity? = device.resumedActivity()?.takeIf { it is ComponentActivity && it !is MainActivity }

    private fun settle() {
        instrumentation.waitForIdleSync()
        Thread.sleep(2_000)
        instrumentation.waitForIdleSync()
    }
}
