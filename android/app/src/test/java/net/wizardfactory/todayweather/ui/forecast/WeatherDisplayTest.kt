package net.wizardfactory.todayweather.ui.forecast

import android.app.Application
import android.content.Context
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.lifecycle.Lifecycle
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppContent
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.analytics.Analytics
import net.wizardfactory.todayweather.analytics.AnalyticsSdk
import net.wizardfactory.todayweather.analytics.ConsentStore
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.ShellBanner
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.shell.WidgetPrompt
import net.wizardfactory.todayweather.ui.shell.WidgetPromptTags
import net.wizardfactory.todayweather.widget.WidgetOptions
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class WeatherDisplayTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val seoul = Place(false, false, "Fixture Seoul", "Seoul", "KR", Location(37.56, 126.98))
    private val state = MutableStateFlow(AppState(places = listOf(Place.currentPositionPlaceholder(), seoul),
        placeIndex = 1, units = UnitSettings.defaults("KR")))
    private val memory = object : StateAccess {
        override fun current() = state.value
        override fun change(update: (AppState) -> AppState) { state.value = update(state.value) }
    }
    private val data = File(System.getProperty("tw.projectDir"), "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()
    private var fail = false
    private var requests = 0
    private var response: CompletableDeferred<String>? = null
    private val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ ->
        requests++
        if (fail) throw HttpStatusException(500)
        response?.await() ?: data
    },
        io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
    private val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
    private val focusOverride = mutableStateOf<Boolean?>(null)
    private val replacement = MutableStateFlow<Map<String, WeatherEntry>?>(null)
    private val allowed = MutableStateFlow(true)
    private val widgetPrompt = MutableStateFlow<WidgetPrompt?>(null)
    @Volatile private var displays = 0

    @After fun stop() = scope.cancel()

    private fun mount(banner: ShellBanner? = null, track: () -> Boolean = { displays++; true }) {
        val context = rule.activity
        val host = WeatherTabHost(forecastTexts(context), PhotoLoader(context), { repository.cached(it) },
            session::previous, session::next, {})
        rule.setContent {
            val window = LocalWindowInfo.current
            // Robolectric can restore focus during idle. Hold the external cover's focus state
            // through recomposition while retaining the real window for ordinary host checks.
            val info = remember(window) {
                object : WindowInfo by window {
                    override val isWindowFocused get() = focusOverride.value ?: window.isWindowFocused
                }
            }
            val current by state.collectAsState()
            val entries by repository.weather.collectAsState()
            val injected by replacement.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val collecting by allowed.collectAsState()
            val prompt by widgetPrompt.collectAsState()
            CompositionLocalProvider(LocalWindowInfo provides info) {
                AppContent(current, injected ?: entries, loading, retry, session, host, "test", onExit = {}, banner = banner,
                    widgetPrompt = prompt, onWidgetChoice = { widgetPrompt.value = null },
                    weatherDisplayAllowed = collecting, onWeatherDisplay = track)
            }
        }
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
    }

    private fun expectDisplays(count: Int, focused: Boolean = true) {
        // Robolectric does not dispatch the activity's focus or draw traversal as a device does.
        val decor = rule.activity.window.decorView
        rule.runOnUiThread { decor.dispatchWindowFocusChanged(focused) }
        rule.waitForIdle()
        rule.runOnUiThread { decor.viewTreeObserver.dispatchOnDraw() }
        rule.waitForIdle()
        if (count > 0) rule.waitUntil(4_000) { displays >= count }
        rule.runOnIdle { assertEquals(count, displays) }
    }

    @Test fun delayedDrawStillQualifiesAndEachTabNeedsItsOwnFrame() {
        mount()
        val decor = rule.activity.window.decorView
        rule.runOnUiThread { decor.dispatchWindowFocusChanged(true) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_500)
        rule.runOnIdle { assertEquals(0, displays) }
        expectDisplays(1)
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.onNodeWithTag(ShellTags.page(Tab.DAILY)).assertIsDisplayed()
        expectDisplays(2)
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).performClick()
        expectDisplays(2)
    }

    @Test fun registrationRequestsOneDrawAndCancelsObsoleteCallbacks() {
        val parent = rule.activity.findViewById<ViewGroup>(android.R.id.content)
        rule.runOnUiThread {
            val view = object : View(rule.activity) {
                var requests = 0
                override fun invalidate() {
                    requests++
                    super.invalidate()
                }
            }
            parent.addView(view)
            val before = view.requests
            val waiting = WeatherDisplayDraw(view) { displays++ }
            assertEquals(before + 1, view.requests)
            assertEquals(0, displays)
            waiting.cancel()

            val posted = WeatherDisplayDraw(view) { displays++ }
            view.viewTreeObserver.dispatchOnDraw()
            assertEquals(0, displays)
            posted.cancel()
            WeatherDisplayDraw(view) { displays++ }
            view.viewTreeObserver.dispatchOnDraw()
            parent.removeView(view)
        }
        rule.runOnIdle { assertEquals(0, displays) }
    }

    @Test fun pendingHourlyDrawCannotReportAfterSwitchingToDaily() {
        mount()
        rule.runOnUiThread { rule.activity.window.decorView.dispatchWindowFocusChanged(true) }
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.onNodeWithTag(ShellTags.page(Tab.DAILY)).assertIsDisplayed()
        rule.runOnIdle { assertEquals(0, displays) }
        expectDisplays(1)
        expectDisplays(1)
    }

    @Test fun changingTabAfterDrawCancelsThePostedHourlyHandoff() {
        mount()
        val decor = rule.activity.window.decorView
        rule.runOnUiThread { decor.dispatchWindowFocusChanged(true) }
        rule.waitForIdle()
        val daily = rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).fetchSemanticsNode()
        val select = checkNotNull(daily.config[SemanticsActions.OnClick].action)
        rule.runOnUiThread {
            decor.viewTreeObserver.dispatchOnDraw()
            // Switch on the same UI turn, before the main queue can deliver the Hourly callback.
            check(select())
        }
        rule.onNodeWithTag(ShellTags.page(Tab.DAILY)).assertIsDisplayed()
        rule.runOnIdle { assertEquals(0, displays) }
        expectDisplays(1)
    }

    @Test fun incompleteReplacementCannotUseThePreviousChart() {
        allowed.value = false
        mount()
        val entry = repository.weather.value.getValue(WeatherRepository.key(seoul))
        val next = seoul.copy(name = "Other", location = Location(36.0, 127.0))
        val key = WeatherRepository.key(next)
        rule.runOnIdle {
            state.value = state.value.copy(places = listOf(Place.currentPositionPlaceholder(), next))
            replacement.value = mapOf(key to entry.copy(weather = JsonObject(entry.weather - "dayChart")))
        }
        rule.waitForIdle()
        allowed.value = true
        expectDisplays(0)
        rule.runOnIdle { replacement.value = mapOf(key to entry) }
        expectDisplays(1)
    }

    @Test fun currentCacheRequiresThePersistedRequestKeyWhenLiveProofIsGone() {
        val current = seoul.copy(currentPosition = true)
        state.value = state.value.copy(places = listOf(current), placeIndex = 0)
        allowed.value = false
        mount()
        val entry = repository.weather.value.getValue("current")
        rule.runOnIdle {
            replacement.value = mapOf("current" to entry.copy(currentLocationKey = null))
            allowed.value = true
        }
        expectDisplays(0)
        rule.runOnIdle { replacement.value = mapOf("current" to entry.copy(currentLocationKey = "other")) }
        expectDisplays(0)
        rule.runOnIdle {
            state.value = state.value.copy(places = listOf(current))
            replacement.value = mapOf("current" to entry.copy())
        }
        expectDisplays(1)
    }

    @Test fun appOpenFocusAndMenuEachRequireAnUncoveredPage() {
        val cover = object : FullScreenPresentation {
            private val listeners = mutableSetOf<FullScreenPresentation.Listener>()
            override var presenting = true
            override fun addListener(listener: FullScreenPresentation.Listener) { listeners.add(listener) }
            override fun removeListener(listener: FullScreenPresentation.Listener) { listeners.remove(listener) }
            fun dismiss() {
                presenting = false
                listeners.toList().forEach { it.presentationEnded() }
            }
        }
        mount(ShellBanner(false, false, { 0 }, { _, _, _ -> }, cover) {})
        expectDisplays(0)
        rule.runOnIdle { cover.dismiss() }
        expectDisplays(1)
        rule.runOnIdle { focusOverride.value = false }
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.onNodeWithTag(ShellTags.page(Tab.DAILY)).assertIsDisplayed()
        expectDisplays(1, focused = false)
        rule.runOnIdle { focusOverride.value = null }
        expectDisplays(2)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.onNodeWithTag(ShellTags.MENU).assertIsDisplayed()
        expectDisplays(2)
        rule.onNodeWithTag(ShellTags.row(MenuRow.UNITS)).performScrollTo().performClick()
        rule.onNodeWithTag(SettingsTags.PAGE).assertIsDisplayed()
        expectDisplays(2)
        rule.onNodeWithTag(SettingsTags.BACK).performClick()
        expectDisplays(3)
    }

    @Test fun pollenAndSourceDialogsBlockTheReadyForecast() {
        val body = Json.parseToJsonElement(data).jsonObject
        val mid = body.getValue("midData").jsonObject
        val days = mid.getValue("dailyData").jsonArray.map { day ->
            if (day.jsonObject["date"] != JsonPrimitive("20261108")) day else JsonObject(day.jsonObject + mapOf(
                "pollenGrade" to JsonPrimitive(2), "pollenStr" to JsonPrimitive("높음"),
                "flowerPineGrade" to JsonPrimitive(2), "flowerPineStr" to JsonPrimitive("높음")))
        }
        val withPollen = JsonObject(mid + ("dailyData" to JsonArray(days)))
        response = CompletableDeferred(JsonObject(body + ("midData" to withPollen)).toString())
        allowed.value = false
        mount()
        rule.onNodeWithTag(ForecastTags.POLLEN).performScrollTo().performClick()
        rule.onNodeWithTag(WeatherTabTags.POLLEN_DIALOG).assertIsDisplayed()
        allowed.value = true
        expectDisplays(0)
        val close = rule.activity.getString(R.string.LOC_CLOSE)
        rule.onNodeWithText(close).performClick()
        expectDisplays(1)
        rule.onNodeWithText("AIRKOREA ", substring = true, useUnmergedTree = true).performScrollTo().performClick()
        rule.onNodeWithTag(WeatherTabTags.SOURCE_DIALOG).assertIsDisplayed()
        expectDisplays(1)
        rule.onNodeWithText(close).performClick()
        expectDisplays(2)
    }

    @Test fun visibleForecastReachesTheRecorder() {
        mount()
        rule.onNodeWithText("Fixture Seoul").assertIsDisplayed()
        expectDisplays(1)
    }

    @Test fun consentWhileCoveredWaitsForTheCurrentForecast() {
        allowed.value = false
        widgetPrompt.value = WidgetPrompt.Choose(listOf(WidgetOptions.key(seoul)))
        mount()
        rule.onNodeWithTag(WidgetPromptTags.choice(0)).assertIsDisplayed()
        expectDisplays(0)
        allowed.value = true
        rule.waitForIdle()
        expectDisplays(0)
        rule.onNodeWithTag(WidgetPromptTags.choice(0)).performClick()
        rule.onNodeWithText("Fixture Seoul").assertIsDisplayed()
        expectDisplays(1)
        rule.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        expectDisplays(1, focused = false)
        rule.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        expectDisplays(2)
    }

    @Test fun currentPositionUsesTheResponseLocation() {
        val requested = Location(37.56, 126.98)
        val returned = Location(37.57, 126.99)
        val current = seoul.copy(currentPosition = true, location = requested)
        state.value = state.value.copy(places = listOf(current), placeIndex = 0)
        val body = Json.parseToJsonElement(data).jsonObject
        val coordinates = JsonObject(mapOf("lat" to JsonPrimitive(returned.lat), "long" to JsonPrimitive(returned.long)))
        response = CompletableDeferred(JsonObject(body + ("location" to coordinates)).toString())
        allowed.value = false
        mount()
        rule.waitUntil(4_000) { state.value.places[0].location == returned }
        assertEquals(WeatherRepository.locationKey(current), repository.weather.value["current"]?.currentLocationKey)

        val normalized = state.value
        rule.runOnIdle {
            state.value = normalized.copy(places = listOf(normalized.places[0].copy(location = Location(36.0, 127.0))))
            allowed.value = true
        }
        expectDisplays(0)
        rule.runOnIdle { state.value = normalized }
        expectDisplays(1)
    }

    @Test fun visibleSelectedCacheCountsDuringRefresh() {
        allowed.value = false
        mount()
        rule.onNodeWithText("Fixture Seoul").assertIsDisplayed()
        expectDisplays(0)
        rule.runOnIdle { response = CompletableDeferred() }
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { swipeDown(startY = height * 0.25f) }
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.REFRESHING, useUnmergedTree = true).assertExists()
        allowed.value = true
        expectDisplays(1)
        rule.runOnIdle {
            assertEquals(2, requests)
            checkNotNull(response).complete(data)
        }
        rule.waitForIdle()
        expectDisplays(1)
    }

    @Test fun weatherDisplaySmoke() {
        fail = true
        val context = rule.activity
        val sink = object : AnalyticsSdk {
            override fun setCollectionEnabled(enabled: Boolean) = Unit
            override fun setConsent(analytics: Boolean) = Unit
            override fun logEvent(name: String, params: Map<String, Any>) {
                if (name == "weather_display") {
                    assertEquals(setOf("measurement_version", "traffic_type"), params.keys)
                    displays++
                }
            }
        }
        val records = ConsentStore(context.getSharedPreferences("fixture-choice", Context.MODE_PRIVATE),
            context.getSharedPreferences("fixture-collection", Context.MODE_PRIVATE))
        val analytics = Analytics(sink, records, "development") { "KR" }.also(Analytics::start)
        mount { analytics.track("weather_display", emptyMap()) }
        rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
        expectDisplays(0)
        rule.runOnIdle {
            fail = false
            response = CompletableDeferred()
        }
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_OK)).performClick()
        rule.runOnIdle { widgetPrompt.value = WidgetPrompt.Choose(listOf(WidgetOptions.key(seoul))) }
        rule.onNodeWithTag(WidgetPromptTags.choice(0)).assertIsDisplayed()
        rule.runOnIdle { checkNotNull(response).complete(data) }
        rule.waitForIdle()
        expectDisplays(0)
        rule.onNodeWithTag(WidgetPromptTags.choice(0)).performClick()
        rule.onNodeWithText("Fixture Seoul").assertIsDisplayed()
        rule.onNodeWithText("어제보다 -2˚, 구름많음", useUnmergedTree = true).assertExists()
        expectDisplays(1)
        rule.runOnIdle {
            assertEquals(2, requests)
            state.value = state.value.copy(expandShortChart = !state.value.expandShortChart)
        }
        rule.waitForIdle()
        expectDisplays(1)
    }
}
