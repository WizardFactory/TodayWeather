package net.wizardfactory.todayweather

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import java.io.File
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.ads.AppOpenStore
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.widget.WidgetOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * App Open on a device (#3258, specs/issue-3246.md "App Open"), offline: the real process lifecycle, entry routing,
 * coordinator and allowance file, with the SDK boundary replaced by [FixtureAppOpen] (`-e appOpen fixture`), whose
 * presentation is a full-screen activity of this process as the SDK's `AdActivity` is, and fixed Remote Config values
 * (chance 100). The activity is started as the launcher starts it. Release CI runs it in `device-tests`; Google's test
 * unit is shown online by [AppOpenOnlineDeviceTest].
 */
@RunWith(AndroidJUnit4::class)
class AppOpenDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val device = AppOpenDevice()
    private val instrumentation = device.instrumentation
    private val app = device.app

    @Test
    fun aReturnShowsOneAppOpenAndClosesToTheSameTabWhileOtherEntriesShowNone() {
        assumeTrue("needs -e appOpen fixture", appOpenFixture())
        device.seed()
        device.launcher()
        val main = device.await("the app opened") { device.resumed<MainActivity>() }

        // E-1 / AO-6: the cached weather is ready before the Ads SDK starts after the first draw, so the cold launch
        // ends without an ad; the ad loaded then serves a later entry.
        device.until("an App Open ad loaded after the SDK start") { FixtureAppOpen.loads >= 1 }
        settle()
        assertEquals("no presentation on this cold launch", 0, FixtureAppOpen.presentations)

        device.closeRetry(compose)
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        compose.onNodeWithTag(ForecastTags.block(2)).performScrollTo()
        compose.waitForIdle()
        val position = compose.onNodeWithTag(ForecastTags.block(2)).getBoundsInRoot()

        // E-2 / PR-2: a return after the process went to the background presents at once from the activity.
        device.home(main)
        device.launcher()
        val ad = device.await("the App Open ad covers the app") { fixtureAd() }
        assertEquals(1, FixtureAppOpen.presentations)
        assertEquals("AL-1: charged before the present call", 1L, device.stored())

        // PR-3: the SDK's close returns to the same activity, tab, place and scroll position, once.
        instrumentation.runOnMainSync { FixtureAppOpen.dismiss(ad) }
        assertSame(main, device.await("back to the app") { device.resumed<MainActivity>() })
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertEquals(position, compose.onNodeWithTag(ForecastTags.block(2)).getBoundsInRoot())
        assertEquals(0, app.appState.current()!!.placeIndex)
        // E-6: the return from the ad is no entry; PR-5: the next ad is preloaded.
        settle()
        assertEquals(1, FixtureAppOpen.presentations)
        assertTrue("PR-5", FixtureAppOpen.loads >= 2)

        // E-4: activity recreation is no entry.
        instrumentation.runOnMainSync { main.recreate() }
        val recreated = device.await("the activity was recreated") { device.resumed<MainActivity>()?.takeIf { it !== main } }
        assertNotSame(main, recreated)
        settle()
        assertEquals("activity recreation", 1, FixtureAppOpen.presentations)

        // E-8: a widget's entry from the background opens its place without App Open.
        device.home(recreated)
        app.startActivity(Intent(app, MainActivity::class.java).setAction(WidgetOptions.OPEN)
            .putExtra(WidgetOptions.PLACE_KEY, WeatherRepository.key(device.place))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        val current = device.await("the widget opened the app") { device.resumed<MainActivity>() }
        settle()
        assertEquals("widget entry", 1, FixtureAppOpen.presentations)

        // E-9: the return from a hand-off the app started (system settings) is no entry.
        instrumentation.runOnMainSync { current.startActivity(Intent(Settings.ACTION_SETTINGS)) }
        device.until("the settings covered the app") { device.stage(current) == Stage.STOPPED }
        device.launcher()
        device.await("back from the settings") { device.resumed<MainActivity>() }
        settle()
        assertEquals("hand-off return", 1, FixtureAppOpen.presentations)

        // A later ordinary return is an opportunity again, with its own charge.
        device.home(current)
        device.launcher()
        val second = device.await("the second App Open ad") { fixtureAd() }
        assertEquals(2, FixtureAppOpen.presentations)
        assertEquals(2L, device.stored())
        instrumentation.runOnMainSync { FixtureAppOpen.dismiss(second) }
        device.await("back to the app again") { device.resumed<MainActivity>() }
    }

    /** The fixture's full-screen activity, resumed over the app. */
    private fun fixtureAd(): Activity? = device.resumedActivity()?.takeIf { it is ComponentActivity && it !is MainActivity }

    /** Time for a late presentation, so its absence is meaningful. */
    private fun settle() {
        instrumentation.waitForIdleSync()
        Thread.sleep(SETTLE_MS)
        instrumentation.waitForIdleSync()
    }

    private companion object {
        const val SETTLE_MS = 2_000L
    }
}

/** The process, entries and activities of the App Open device tests (#3258). */
internal class AppOpenDevice {
    val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    val app = instrumentation.targetContext.applicationContext as TestTodayWeatherApp
    val place = Place(false, false, "서울", "대한민국 서울특별시 중구", "KR", Location(37.56, 126.98))

    /** Past the start page with a place and its cached weather, no App Open record, before the app opens. */
    fun seed() = runBlocking {
        app.migration.await()
        val body = instrumentation.context.assets.open("corpus/inputs/kma-seoul.json").bufferedReader().use { it.readText() }
        WeatherRepository("https://fixture.invalid", File(app.filesDir, "weather"), HttpGet { _, _ -> body })
            .load(place, UnitSettings.defaults("KR"), listOf("ko-KR"), true)
        app.appState.dataStore.updateData { it.afterStart().copy(places = listOf(place), placeIndex = 0, units = UnitSettings.defaults("KR")) }
        app.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE).edit().clear().commit()
        FixtureAppOpen.loads = 0
        FixtureAppOpen.presentations = 0
    }

    /** The retry dialog the unreachable test server leaves over the tabs is closed, as `AdsDeviceTest` closes it. */
    fun closeRetry(compose: ComposeTestRule) {
        compose.waitForIdle()
        if (compose.onAllNodes(hasTestTag(RETRY_DIALOG)).fetchSemanticsNodes().isEmpty()) return
        compose.onNode(hasText(app.getString(R.string.LOC_CLOSE)) and hasAnyAncestor(hasTestTag(RETRY_DIALOG))).performClick()
        compose.waitForIdle()
    }

    /** The stored App Open count. */
    fun stored(): Long = app.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE).getLong("count", -1)

    /** The launcher's intent; the open activity takes it (singleTop). */
    fun launcher() = app.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        .setClassName(app, MainActivity::class.java.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))

    /** Home: the process goes to the background. */
    fun home(activity: Activity) {
        instrumentation.uiAutomation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
        until("the app went to the background") { stage(activity) == Stage.STOPPED }
    }

    inline fun <reified T : Activity> resumed(): T? = resumedActivity() as? T

    fun resumedActivity(): Activity? {
        var found: Activity? = null
        instrumentation.runOnMainSync { found = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).lastOrNull() }
        return found
    }

    fun stage(activity: Activity): Stage? {
        var stage: Stage? = null
        instrumentation.runOnMainSync { stage = ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(activity) }
        return stage
    }

    fun <T : Any> await(what: String, timeoutMs: Long = 30_000, value: () -> T?): T {
        val deadline = SystemClock.elapsedRealtime() + timeoutMs
        while (SystemClock.elapsedRealtime() < deadline) {
            value()?.let { return it }
            Thread.sleep(100)
        }
        throw AssertionError("timed out: $what")
    }

    fun until(what: String, timeoutMs: Long = 30_000, condition: () -> Boolean) {
        await(what, timeoutMs) { if (condition()) Unit else null }
    }
}
