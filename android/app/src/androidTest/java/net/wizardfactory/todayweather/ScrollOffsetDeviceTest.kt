package net.wizardfactory.todayweather

import android.app.Activity
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsSelected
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
     */
    @Test
    fun PR_3_E_4_aPageAtItsEndStaysThereAcrossARecreationAndAnAdThatHidesTheSystemBars() {
        assumeTrue("needs -e appOpen fixture", appOpenFixture())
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
        val end = pageRange()
        assertEquals("at the end", end.maxValue(), end.value(), 0.5f)

        // E-4 and #3297: the recreated activity's first frame keeps the bars, so the restored offset is not clamped.
        instrumentation.runOnMainSync { main.recreate() }
        val recreated = device.await("the activity was recreated") { device.resumed<MainActivity>()?.takeIf { it !== main } }
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertEquals("the end after the recreation", end.value(), pageRange().value(), 0.5f)
        assertEquals("still the end", pageRange().maxValue(), pageRange().value(), 0.5f)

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
        }
        instrumentation.runOnMainSync { FixtureAppOpen.dismiss(ad) }
        assertSame(recreated, device.await("back to the app") { device.resumed<MainActivity>() })
        settle()
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertEquals("the end after the ad's close", end.value(), pageRange().value(), 0.5f)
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
