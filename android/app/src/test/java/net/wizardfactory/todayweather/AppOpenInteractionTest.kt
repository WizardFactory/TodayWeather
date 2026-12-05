package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.foundation.focusable
import androidx.compose.ui.test.performScrollTo
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import net.wizardfactory.todayweather.ui.air.AirTags
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.closeStart
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * PR-4 (#3258, CODEX-3265-6): a deliberate weather interaction releases the banner held for App Open whatever its input:
 * a tab selected without a touch of the activity (keyboard, accessibility or Compose's own click) and a scroll.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class AppOpenInteractionTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    @After fun stop() = scope.cancel()

    @Test fun PR_4_aTabSelectedWithoutATouchIsADeliberateInteraction() {
        val state = AppState().closeStart().copy(places = listOf(Place(false, false, "서울", "서울", "KR", Location(37.56, 126.98))))
        val memory = object : StateAccess {
            override fun current() = state
            override fun change(update: (AppState) -> AppState) = Unit
        }
        val repository = WeatherRepository("https://fixture.invalid", null, HttpGet { _, _ -> error("No request expected") },
            io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        var interactions = 0
        rule.setContent {
            val host = WeatherTabHost(forecastTexts(rule.activity), PhotoLoader(rule.activity), {}, {}, {}, {})
            AppContent(state, emptyMap(), emptySet(), false, session, host, "test", onExit = {}, onInteraction = { interactions++ })
        }
        rule.waitForIdle()
        assertEquals(0, interactions)
        // The accessibility click of the tab (TalkBack, a keyboard's Enter): no touch reaches the activity.
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertTrue("the tab change releases the hold", interactions >= 1)
    }

    /**
     * CODEX-3265-6: S05's current weather opens S03 from the page body (`onWeather`), by an accessibility click that
     * makes no touch, no scroll and no tab bar call: the change of the selected tab itself is the interaction.
     */
    @Test fun PR_4_aTabChangedFromThePageBodyWithoutATouchIsADeliberateInteraction() {
        val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))
        val body = java.io.File(java.io.File(System.getProperty("tw.projectDir")!!), "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json")
            .readText()
        val memory = object : StateAccess {
            val flow = kotlinx.coroutines.flow.MutableStateFlow(AppState(places = listOf(seoul), placeIndex = 0,
                units = net.wizardfactory.todayweather.core.storage.UnitSettings.defaults("KR"),
                settings = net.wizardfactory.todayweather.core.storage.Settings(startupPage = "3")).closeStart())
            override fun current() = flow.value
            override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value) }
        }
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ -> body },
            io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        var interactions = 0
        rule.setContent {
            val state by memory.flow.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val host = WeatherTabHost(forecastTexts(rule.activity), PhotoLoader(rule.activity), { repository.cached(it) }, {}, {}, {})
            AppContent(state, entries, loading, false, session, host, "test", onExit = {}, onInteraction = { interactions++ })
        }
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertIsSelected()
        rule.onNodeWithTag(AirTags.WEATHER).performScrollTo()
        rule.waitForIdle()
        val before = interactions
        rule.onNodeWithTag(AirTags.WEATHER).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        assertTrue("the body's tab change releases the hold", interactions > before)
    }

    /**
     * CODEX-3348-5: the share button clicked by an accessibility service (TalkBack's double tap, through the real node
     * provider) makes no touch, no tab change and no scroll; the action itself ends the hold. The share sheet's own cover
     * (BA-6) stays apart: it ends when the app is resumed.
     */
    @Test fun PR_4_anAccessibilityShareClickIsADeliberateInteraction() {
        val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))
        val body = java.io.File(java.io.File(System.getProperty("tw.projectDir")!!), "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json")
            .readText()
        val memory = object : StateAccess {
            val flow = kotlinx.coroutines.flow.MutableStateFlow(AppState(places = listOf(seoul), placeIndex = 0,
                units = net.wizardfactory.todayweather.core.storage.UnitSettings.defaults("KR"),
                settings = net.wizardfactory.todayweather.core.storage.Settings(startupPage = "0")).closeStart())
            override fun current() = flow.value
            override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value) }
        }
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ -> body },
            io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        var interactions = 0
        var shares = 0
        rule.setContent {
            val state by memory.flow.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val host = WeatherTabHost(forecastTexts(rule.activity), PhotoLoader(rule.activity), { repository.cached(it) }, {}, {}, {})
            AppContent(state, entries, loading, false, session, host, "test", onExit = {}, onInteraction = { interactions++ },
                share = { _, _ -> shares++; true })
        }
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
        rule.runOnUiThread { observeAccessibilityActions(rule.activity.findViewById(android.R.id.content)) { interactions++ } }
        // A screen reader is on: Compose reports its actions only while a service is enabled.
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabledAccessibilityServiceList(listOf(android.accessibilityservice.AccessibilityServiceInfo()))
            setEnabled(true)
            setTouchExplorationEnabled(true)
        }
        rule.waitForIdle()
        val before = interactions
        val share = rule.onNodeWithTag(net.wizardfactory.todayweather.ui.forecast.WeatherTabTags.SHARE).fetchSemanticsNode().id
        rule.runOnUiThread {
            val compose = (rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0) as android.view.ViewGroup).getChildAt(0)
            val provider = compose.accessibilityNodeProvider ?: error("no accessibility node provider")
            assertTrue(provider.performAction(share, android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK, null))
        }
        rule.waitForIdle()
        assertEquals("the share ran", 1, shares)
        assertTrue("the accessibility share click releases the hold", interactions > before)

        // Every element with a click action reaches the root observer the same way (CODEX-3348-9): each one still shown,
        // clicked through the real node provider, reports an interaction.
        val clickable = rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick), useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.id }
        assertTrue("the page has actionable elements: ${clickable.size}", clickable.size >= 10)
        var clicked = 0
        for (id in clickable) {
            val shown = rule.onAllNodes(SemanticsMatcher("id $id") { it.id == id }, useUnmergedTree = true).fetchSemanticsNodes()
                .any { it.config.contains(SemanticsActions.OnClick) }
            if (!shown) continue
            val count = interactions
            var handled = false
            rule.runOnUiThread {
                val compose = (rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0) as android.view.ViewGroup).getChildAt(0)
                handled = compose.accessibilityNodeProvider!!.performAction(id, android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK, null)
            }
            rule.waitForIdle()
            if (!handled) continue
            clicked++
            assertTrue("the click on node $id reaches the observer", interactions > count)
        }
        assertTrue("clicked $clicked of ${clickable.size}", clicked >= 5)
    }

    /** CODEX-3348-5: a key pressed on a keyboard is a deliberate interaction, whatever element takes it. */
    @Test fun PR_4_aKeyIsADeliberateInteraction() {
        var interactions = 0
        rule.setContent {
            DeliberateInteractions(onInteraction = { interactions++ }) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().focusable().testTag("target"))
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("target").requestFocus()
        rule.waitForIdle()
        assertEquals(0, interactions)
        rule.onNodeWithTag("target").performKeyInput { pressKey(androidx.compose.ui.input.key.Key.DirectionDown) }
        rule.waitForIdle()
        assertTrue("a key", interactions >= 1)
    }

    /**
     * CODEX-3348-10: media, volume and power keys are not the user's weather interaction, whatever `isSystem` says (a
     * media skip key is not a system key); Tab and Enter are.
     */
    @Test fun PR_4_mediaVolumeAndPowerKeysAreNoInteractionTabAndEnterAre() {
        var interactions = 0
        rule.setContent {
            DeliberateInteractions(onInteraction = { interactions++ }) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().focusable().testTag("target"))
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("target").requestFocus()
        rule.waitForIdle()
        for (key in listOf(android.view.KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD, android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                android.view.KeyEvent.KEYCODE_MEDIA_NEXT, android.view.KeyEvent.KEYCODE_HEADSETHOOK, android.view.KeyEvent.KEYCODE_VOLUME_UP,
                android.view.KeyEvent.KEYCODE_VOLUME_MUTE, android.view.KeyEvent.KEYCODE_POWER, android.view.KeyEvent.KEYCODE_BRIGHTNESS_UP)) {
            rule.onNodeWithTag("target").performKeyInput { pressKey(androidx.compose.ui.input.key.Key(key)) }
            rule.waitForIdle()
            assertEquals("key $key", 0, interactions)
        }
        rule.onNodeWithTag("target").performKeyInput { pressKey(androidx.compose.ui.input.key.Key.Tab) }
        rule.waitForIdle()
        assertEquals("Tab", 1, interactions)
        rule.onNodeWithTag("target").performKeyInput { pressKey(androidx.compose.ui.input.key.Key.Enter) }
        rule.waitForIdle()
        assertEquals("Enter", 2, interactions)
    }

    @Test fun PR_4_aScrollIsADeliberateInteraction() {
        var interactions = 0
        rule.setContent {
            DeliberateInteractions(onInteraction = { interactions++ }) {
                LazyColumn(Modifier.fillMaxSize().testTag("list")) {
                    items(100) { BasicText("row $it", Modifier.height(48.dp)) }
                }
            }
        }
        rule.waitForIdle()
        assertEquals(0, interactions)
        rule.onNodeWithTag("list").performTouchInput { swipeUp() }
        rule.waitForIdle()
        assertTrue("a touch scroll", interactions >= 1)
        val afterSwipe = interactions
        // An accessibility scroll (TalkBack's scroll action, a keyboard page down): no touch at all.
        rule.onNodeWithTag("list").performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 500f) }
        rule.waitForIdle()
        assertTrue("an accessibility scroll", interactions > afterSwipe)
    }
}
