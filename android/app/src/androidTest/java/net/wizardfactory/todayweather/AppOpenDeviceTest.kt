package net.wizardfactory.todayweather

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.Application
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.lifecycle.ViewModelProvider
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
import net.wizardfactory.todayweather.ads.AppEntries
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
import org.junit.Assert.assertFalse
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
    fun PR_1_PR_2_PR_3_appOpenShowsOnTheSpecsEntriesOnlyAndClosesToTheSameTabOnce() {
        assumeTrue("needs -e appOpen fixture", appOpenFixture())
        device.seed(cachedWeather = false)
        val resumes = device.mainResumes()
        try {
            run(resumes)
        } finally {
            resumes.stop()
        }
    }

    private fun run(resumes: AppOpenDevice.Resumes) {
        device.launcher()
        val main = device.await("the app opened") { device.resumed<MainActivity>() }

        // PR-1 / AO-4a: nothing cached and the weather request held (HeldWeather), so the loading surface is up when
        // the ad loads after the Ads SDK start: the cold launch's ad covers it.
        var atPresentation: String? = null
        FixtureAppOpen.onPresent = { atPresentation = device.surface(main) }
        val cold = device.await("the cold launch's App Open ad", 60_000) { fixtureAd() }
        FixtureAppOpen.onPresent = null
        assertSame(main, FixtureAppOpen.presentedFrom)
        assertEquals("PR-1: presented over the loading surface", "loading", atPresentation)
        assertEquals(1, FixtureAppOpen.presentations)
        assertEquals("AL-1: charged before the present call", 1L, device.stored())
        instrumentation.runOnMainSync { FixtureAppOpen.dismiss(cold) }
        device.await("back to the app") { device.resumed<MainActivity>() }

        // The place's weather arrives for the rest of the test.
        HeldWeather.release()
        device.until("the weather arrived") { app.weather.weather.value.containsKey(WeatherRepository.key(device.place)) }
        device.closeRetry(compose)
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        compose.onNodeWithTag(ForecastTags.block(2)).performScrollTo()
        compose.waitForIdle()
        val position = compose.onNodeWithTag(ForecastTags.block(2)).getBoundsInRoot()

        // E-2 / PR-2: a return after the process went to the background presents from the entering activity, within
        // its resume, before the user can interact.
        device.home(main)
        val resumedBefore = resumes.size()
        device.launcher()
        val ad = device.await("the App Open ad covers the app") { fixtureAd() }
        assertEquals(2, FixtureAppOpen.presentations)
        assertEquals(2L, device.stored())
        assertSame("PR-2: from the entering activity", main, FixtureAppOpen.presentedFrom)
        val delay = FixtureAppOpen.presentedAt - resumes.at(resumedBefore)
        assertTrue("PR-2: presented within the activity's resume, $delay ms after it", delay in 0..PR_2_MAX_MS)

        // PR-3: the SDK's close returns to the same activity, tab, place and scroll position, resumed once.
        val resumedBeforeClose = resumes.size()
        instrumentation.runOnMainSync { FixtureAppOpen.dismiss(ad) }
        assertSame(main, device.await("back to the app") { device.resumed<MainActivity>() })
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertEquals(position, compose.onNodeWithTag(ForecastTags.block(2)).getBoundsInRoot())
        assertEquals(0, app.appState.current()!!.placeIndex)
        // E-6: the return from the ad is no entry; PR-5: the next ad is preloaded.
        settle()
        assertEquals("PR-3: one resume for the close", 1, resumes.size() - resumedBeforeClose)
        assertEquals(2, FixtureAppOpen.presentations)
        assertTrue("PR-5", FixtureAppOpen.loads >= 3)

        // E-4: activity recreation is no entry.
        instrumentation.runOnMainSync { main.recreate() }
        val recreated = device.await("the activity was recreated") { device.resumed<MainActivity>()?.takeIf { it !== main } }
        assertNotSame(main, recreated)
        settle()
        assertEquals("activity recreation", 2, FixtureAppOpen.presentations)

        // E-8: a widget's entry from the background opens its place without App Open.
        device.home(recreated)
        app.startActivity(Intent(app, MainActivity::class.java).setAction(WidgetOptions.OPEN)
            .putExtra(WidgetOptions.PLACE_KEY, WeatherRepository.key(device.place))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        val current = device.await("the widget opened the app") { device.resumed<MainActivity>() }
        settle()
        assertEquals("widget entry", 2, FixtureAppOpen.presentations)

        // E-9: the return from a hand-off the app started (system settings) is no entry.
        instrumentation.runOnMainSync { current.startActivity(Intent(Settings.ACTION_SETTINGS)) }
        device.until("the settings covered the app") { device.stage(current) == Stage.STOPPED }
        device.launcher()
        device.await("back from the settings") { device.resumed<MainActivity>() }
        settle()
        assertEquals("hand-off return", 2, FixtureAppOpen.presentations)

        // A later ordinary return is an opportunity again, with its own charge.
        device.home(current)
        device.launcher()
        val second = device.await("the second App Open ad") { fixtureAd() }
        assertEquals(3, FixtureAppOpen.presentations)
        assertEquals(3L, device.stored())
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
        /** The present call runs in the entering activity's `onResume`, right after its resumed callback. */
        const val PR_2_MAX_MS = 500L
    }
}

/** The process, entries and activities of the App Open device tests (#3258). */
internal class AppOpenDevice {
    val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    val app = instrumentation.targetContext.applicationContext as TestTodayWeatherApp
    val place = Place(false, false, "서울", "대한민국 서울특별시 중구", "KR", Location(37.56, 126.98))

    /** Past the start page with a place, its cached weather if [cachedWeather], no App Open record, before the app opens. */
    fun seed(cachedWeather: Boolean = true) = runBlocking {
        app.migration.await()
        File(app.filesDir, "weather").deleteRecursively()
        if (cachedWeather) writeWeather()
        app.appState.dataStore.updateData { it.afterStart().copy(places = listOf(place), placeIndex = 0, units = UnitSettings.defaults("KR")) }
        app.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE).edit().clear().commit()
        app.getSharedPreferences(AppEntries.FILE, Context.MODE_PRIVATE).edit().clear().commit()
        FixtureAppOpen.loads = 0
        FixtureAppOpen.presentations = 0
        HeldWeather.hold()
    }

    /**
     * What [main] shows now, on the main thread: `loading` while the selected place's weather is requested and neither
     * its weather nor the retry dialog shows, else `weather`, `retry` or `idle`.
     */
    fun surface(main: MainActivity): String {
        val key = WeatherRepository.key(place)
        val retry = ViewModelProvider(main)[OpenedModel::class.java].session.retry.value
        return when {
            app.weather.weather.value.containsKey(key) -> "weather"
            retry -> "retry"
            key in app.weather.loading.value -> "loading"
            else -> "idle"
        }
    }

    /** The retry dialog the unreachable test server leaves over the tabs is closed, as `AdsDeviceTest` closes it. */
    fun closeRetry(compose: ComposeTestRule) {
        compose.waitForIdle()
        if (compose.onAllNodes(hasTestTag(RETRY_DIALOG)).fetchSemanticsNodes().isEmpty()) return
        compose.onNode(hasText(app.getString(R.string.LOC_CLOSE)) and hasAnyAncestor(hasTestTag(RETRY_DIALOG))).performClick()
        compose.waitForIdle()
    }

    private suspend fun writeWeather() {
        val body = instrumentation.context.assets.open("corpus/inputs/kma-seoul.json").bufferedReader().use { it.readText() }
        WeatherRepository("https://fixture.invalid", File(app.filesDir, "weather"), HttpGet { _, _ -> body })
            .load(place, UnitSettings.defaults("KR"), listOf("ko-KR"), true)
    }

    /** The main activity's resumes, as the activity's resumed callback reports them ([SystemClock.uptimeMillis]). */
    inner class Resumes : Application.ActivityLifecycleCallbacks {
        private val times = java.util.Collections.synchronizedList(mutableListOf<Long>())
        fun size() = times.size
        fun at(index: Int) = times[index]
        fun stop() = app.unregisterActivityLifecycleCallbacks(this)
        override fun onActivityResumed(activity: Activity) {
            if (activity is MainActivity) times += SystemClock.uptimeMillis()
        }
        override fun onActivityCreated(activity: Activity, savedInstanceState: android.os.Bundle?) {}
        override fun onActivityStarted(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivityStopped(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: android.os.Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    fun mainResumes() = Resumes().also { app.registerActivityLifecycleCallbacks(it) }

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
