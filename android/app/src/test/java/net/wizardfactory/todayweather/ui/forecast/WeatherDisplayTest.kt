package net.wizardfactory.todayweather.ui.forecast

import android.app.Application
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppContent
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.analytics.Analytics
import net.wizardfactory.todayweather.analytics.AnalyticsSdk
import net.wizardfactory.todayweather.analytics.ConsentStore
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.shell.WidgetPrompt
import net.wizardfactory.todayweather.ui.shell.WidgetPromptTags
import net.wizardfactory.todayweather.widget.WidgetOptions
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.StateAccess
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
    private val allowed = MutableStateFlow(true)
    private val widgetPrompt = MutableStateFlow<WidgetPrompt?>(null)
    @Volatile private var displays = 0

    @After fun stop() = scope.cancel()

    private fun mount(track: () -> Boolean = { displays++; true }) {
        val context = rule.activity
        val host = WeatherTabHost(forecastTexts(context), PhotoLoader(context), { repository.cached(it) },
            session::previous, session::next, {})
        rule.setContent {
            val current by state.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val collecting by allowed.collectAsState()
            val prompt by widgetPrompt.collectAsState()
            AppContent(current, entries, loading, retry, session, host, "test", onExit = {},
                widgetPrompt = prompt, onWidgetChoice = { widgetPrompt.value = null },
                weatherDisplayAllowed = collecting, onWeatherDisplay = track)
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
