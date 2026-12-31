package net.wizardfactory.todayweather

import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performClick
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.data.cityRecord
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.core.domain.share.ShareMessage
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.closeStart
import net.wizardfactory.todayweather.core.storage.startShows
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.WeatherTabTags
import net.wizardfactory.todayweather.ui.start.LocationPopupTags
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Sharing from the weather and air tabs (#2895 AC1, O16) and the entry links (`todayweather://N`, `link.todayweather.ai`):
 * the share buttons of S03, S04 and S05 open the system chooser with the selected place's Cordova message as plain text,
 * ending with the `link.todayweather.ai` link of the tab shared from (#3096, D35); a place without a location shares
 * nothing (O02 comes with AN-10); a link's place index or target is queued for the session, other intents not.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShareTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val seoulBody = File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))

    private class Memory(initial: AppState) : StateAccess {
        val flow = MutableStateFlow(initial)
        override fun current() = flow.value
        override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value) }
    }

    @After fun stop() = scope.cancel()

    private lateinit var repository: WeatherRepository
    private lateinit var memory: Memory

    private fun show(places: List<Place>, banner: net.wizardfactory.todayweather.ui.shell.TestBanner? = null,
                     restorer: androidx.compose.ui.test.junit4.StateRestorationTester? = null, lifecycle: androidx.lifecycle.LifecycleOwner? = null,
                     weatherBody: String = seoulBody, now: () -> Long = System::currentTimeMillis) {
        memory = Memory(AppState(places = places, placeIndex = 0, units = UnitSettings.defaults("KR")))
        repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ -> weatherBody }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, ::languages, { null })
        render = {
            val state by memory.flow.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val context = LocalContext.current
            val share = WeatherShare(context, memory::current, { repository.weather.value }, session::openStartPopup, now = now)
            val host = WeatherTabHost(forecastTexts(context), PhotoLoader(context), { repository.cached(it) }, session::previous, session::next, {})
            val app = @androidx.compose.runtime.Composable {
                AppContent(state, entries, loading, retry, session, host, "test", onExit = {}, share = share::share, banner = banner?.host(), forecastNow = now)
            }
            // A test lifecycle for the app's screens, so the window stays shown while the app is not resumed.
            if (lifecycle == null) app() else androidx.compose.runtime.CompositionLocalProvider(androidx.lifecycle.compose.LocalLifecycleOwner provides lifecycle, content = app)
        }
        if (restorer != null) restorer.setContent(render) else rule.setContent(render)
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
    }

    /** What [show] set, for a recreated activity. */
    private lateinit var render: @androidx.compose.runtime.Composable () -> Unit

    private fun shared(): Intent? = shadowOf(rule.activity).nextStartedActivity

    /**
     * CODEX-3271-4 (round 2): the activity's state is restored (recreated) while the share sheet still covers it, never
     * resumed in between: the banner stays hidden and its strip released; the actual return (ON_RESUME) brings it back.
     */
    @Test
    fun theShareSheetStillCoversTheBannerAfterTheStateIsRestored() {
        val banner = net.wizardfactory.todayweather.ui.shell.TestBanner()
        val restorer = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        // The screens' lifecycle, which the test moves as the system would under the sheet (Robolectric hides a paused
        // activity's window from the test, so the activity itself stays resumed).
        val owner = object : androidx.lifecycle.LifecycleOwner {
            val registry = androidx.lifecycle.LifecycleRegistry(this)
            override val lifecycle: androidx.lifecycle.Lifecycle get() = registry
        }
        rule.runOnUiThread { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        show(listOf(seoul), banner, restorer, owner)
        quiet()
        assertTrue(bannerShows(), "the banner shows before the share")
        rule.onNodeWithTag(WeatherTabTags.SHARE).performClick()
        rule.waitForIdle()
        quiet()
        assertNull(banner.reservedStrip, "the strip is released under the sheet")
        rule.runOnUiThread { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED }
        // The composition's state is saved and restored (as a recreated activity's), the lifecycle staying at STARTED.
        restorer.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        quiet()
        assertTrue(!bannerShows(), "the restored screens keep the banner hidden")
        assertTrue(banner.covered, "TwAds hears it as covered")
        assertNull(banner.reservedStrip, "and the strip stays released")
        rule.runOnUiThread { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        rule.waitForIdle()
        quiet()
        assertTrue(bannerShows(), "the actual return (ON_RESUME) brings the banner back")
    }

    private fun quiet() {
        rule.mainClock.advanceTimeBy(net.wizardfactory.todayweather.ui.shell.StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun bannerShows() = rule.onAllNodesWithTag(ShellTags.BANNER).fetchSemanticsNodes().isNotEmpty()

    /**
     * CODEX-3271-4 (BA-6): the system's share sheet covers the app; the banner hides at the tap and its strip is released,
     * and once the app is back in front the other cover conditions decide again (none here: the banner returns).
     */
    @Test
    fun theShareSheetHidesTheBannerUntilTheAppIsBack() {
        val banner = net.wizardfactory.todayweather.ui.shell.TestBanner()
        show(listOf(seoul), banner)
        // The tap's retry dialog, if any, is not what this checks: no request fails here.
        quiet()
        assertTrue(bannerShows(), "the banner shows before the share")
        rule.onNodeWithTag(WeatherTabTags.SHARE).performClick()
        rule.waitForIdle()
        assertEquals(Intent.ACTION_CHOOSER, shared()?.action)
        assertTrue(!bannerShows(), "hidden at the tap")
        assertTrue(banner.covered, "TwAds hears it as covered")
        quiet()
        assertNull(banner.reservedStrip, "the strip is released")
        // The chooser closes: the activity is resumed again.
        rule.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.STARTED)
        rule.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
        rule.waitForIdle()
        quiet()
        assertTrue(bannerShows(), "back in front, nothing else covers it: the banner returns")
    }

    @Test
    fun eachTabSharesTheSelectedPlacesMessage() {
        show(listOf(seoul))
        val record = cityRecord(seoul, repository.weather.value[WeatherRepository.key(seoul)])
        val links = mapOf(Tab.HOURLY to (WeatherView.HOURLY to "https://link.todayweather.ai/place/seoul"),
            Tab.DAILY to (WeatherView.DAILY to "https://link.todayweather.ai/place/seoul?view=daily"),
            Tab.AIR to (WeatherView.AIR to "https://link.todayweather.ai/air/seoul"))
        for (tab in listOf(Tab.HOURLY, Tab.DAILY, Tab.AIR)) {
            val (view, link) = links.getValue(tab)
            val expected = ShareMessage.build(record, ShareMessage.Texts("현재", "최고", "최저", "오늘날씨"), view)!!
            assertTrue(expected.startsWith("회현동\n현재 ") && expected.endsWith("\n\n오늘날씨 $link"), expected)
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.waitForIdle()
            rule.onNodeWithTag(WeatherTabTags.SHARE).performClick()
            rule.waitForIdle()
            val chooser = shared()!!
            assertEquals(Intent.ACTION_CHOOSER, chooser.action, "$tab")
            assertNull(chooser.getCharSequenceExtra(Intent.EXTRA_TITLE), "no chooser title")
            @Suppress("DEPRECATION")
            val send = chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!
            assertEquals(Intent.ACTION_SEND, send.action)
            assertEquals("text/plain", send.type)
            assertEquals(expected, send.getStringExtra(Intent.EXTRA_TEXT), "$tab")
            assertNull(send.getStringExtra(Intent.EXTRA_SUBJECT))
            assertTrue(send.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0 && send.flags and Intent.FLAG_ACTIVITY_CLEAR_WHEN_TASK_RESET != 0)
        }
    }

    @Test
    fun rankedShareUsesTheCurrentRequestAndTapTime() {
        val start = 1_797_307_200L
        var now = start * 1000
        val first = "15시부터 비"
        val second = "최고 9℃, 최저 3℃"
        fun meta(kind: String, key: String) = JsonObject(mapOf(
            "kind" to JsonPrimitive(kind), "id" to JsonPrimitive("kr:20261215:$key"),
            "validFrom" to JsonPrimitive(start), "expiresAt" to JsonPrimitive(start + 60),
        ))
        val body = Json.parseToJsonElement(seoulBody).jsonObject
        val current = JsonObject(body.getValue("current").jsonObject + mapOf(
            "summaryWeather" to JsonPrimitive("흐림"), "summaryAir" to JsonPrimitive("기존 공기"),
            "summary1st" to JsonPrimitive(first), "summary1stMeta" to meta("weather", "rain:start-202612151500"),
            "summary2nd" to JsonPrimitive(second), "summary2ndMeta" to meta("range", "range"),
        ))
        val owner = object : androidx.lifecycle.LifecycleOwner {
            val registry = androidx.lifecycle.LifecycleRegistry(this)
            override val lifecycle: androidx.lifecycle.Lifecycle get() = registry
        }
        rule.runOnUiThread { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        show(listOf(seoul), lifecycle = owner, weatherBody = JsonObject(body + ("current" to current)).toString(), now = { now })
        fun message(): String {
            rule.onNodeWithTag(WeatherTabTags.SHARE).performClick()
            rule.waitForIdle()
            @Suppress("DEPRECATION")
            return shared()!!.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!.getStringExtra(Intent.EXTRA_TEXT)!!
        }
        fun resumeAt(time: Long) {
            rule.runOnUiThread {
                owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED
                now = time
                owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED
            }
            rule.waitForIdle()
        }
        for (tab in listOf(Tab.HOURLY, Tab.DAILY)) {
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.onNodeWithTag("forecast-ranked-row-2").assertHasNoClickAction()
            val text = message()
            assertTrue(text.contains("$first\n$second\n"), text)
            assertTrue(!text.contains("기존 공기") && !text.contains("˚, "), text)
        }
        rule.runOnUiThread { now = (start + 60) * 1000 }
        val expired = message()
        assertTrue(!expired.contains(first) && expired.contains("흐림\n기존 공기"), expired)
        repeat(2) {
            resumeAt(start * 1000)
            rule.onNodeWithTag("forecast-ranked-row-2").assertExists()
            resumeAt((start + 60) * 1000)
            rule.onNodeWithTag("forecast-ranked-row-2").assertDoesNotExist()
        }
        resumeAt(start * 1000)
        rule.runOnUiThread { memory.change { it.copy(units = it.units.copy(temperatureUnit = "F")) } }
        rule.onNodeWithTag("forecast-ranked-row-2").assertDoesNotExist()
        assertTrue(!message().contains(first))
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).performClick()
        val air = message()
        assertTrue(air.contains("기존 공기") && !air.contains(first) && air.contains("/air/"), air)
    }

    @Config(qualifiers = "en-rUS-w384dp-h832dp-xhdpi")
    @Test
    fun otherLanguagesShareTheSameLink() {
        show(listOf(seoul))
        rule.onNodeWithTag(WeatherTabTags.SHARE).performClick()
        rule.waitForIdle()
        @Suppress("DEPRECATION")
        val text = shared()!!.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!.getStringExtra(Intent.EXTRA_TEXT)!!
        assertTrue(text.startsWith("회현동\nCurrent ") && text.endsWith("\n\nTodayWeather https://link.todayweather.ai/place/seoul"), text)
    }

    /** `doTabShare` without a location shares nothing and asks how to start (O02, AN-10). */
    @Test
    fun aPlaceWithoutALocationOpensTheStartChoice() {
        show(listOf(Place(currentPosition = true, disable = false)))
        rule.onNodeWithTag(LocationPopupTags.START_CHOICE).assertDoesNotExist()
        // INIT cannot load a current place without coordinates. Dismiss its modal error
        // before pressing the underlying share control, as a user must on device.
        rule.onNodeWithTag(net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG).assertExists()
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_CLOSE)).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(WeatherTabTags.SHARE).performClick()
        rule.waitForIdle()
        assertNull(shared())
        rule.onNodeWithTag(LocationPopupTags.START_CHOICE).assertExists()
    }

    @Test
    fun linksQueueTheirPlaceIndex() {
        val links = EntryLinks()
        assertTrue(links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://2"))))
        assertTrue(links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://"))), "a link without an index selects nothing")
        assertTrue(links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://x"))))
        assertTrue(!links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayair://3"))))
        assertTrue(!links.accept(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)))
        assertTrue(!links.accept(Intent(Intent.ACTION_SEND, Uri.parse("todayweather://1"))))
        val fromRecents = Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://0")).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertTrue(links.accept(fromRecents), "a task opened again from Recents gets its first link again, which selects nothing")
        assertEquals(2.0, links.indexes.tryReceive().getOrNull())
        assertNull(links.indexes.tryReceive().getOrNull())
    }

    /** Verified App Links of link.todayweather.ai (#3096) queue their target; other hosts are not entry links. */
    @Test
    fun appLinksQueueTheirTarget() {
        val links = EntryLinks()
        fun view(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        assertTrue(links.accept(view("https://link.todayweather.ai/place/seoul?view=daily")))
        assertTrue(links.accept(view("https://LINK.todayweather.ai/nation/air/")))
        assertTrue(links.accept(view("https://link.todayweather.ai/unknown")), "a link of the host that opens nothing is still taken")
        assertTrue(links.accept(view("https://link.todayweather.ai/loc?lat=37.5&lon=127").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)),
            "Recents replays nothing")
        for (other in listOf("https://todayweather.ai/mobile/privacy.html", "https://app.todayweather.ai/weather/seoul/hourly",
            "http://link.todayweather.ai/place/seoul")) {
            assertTrue(!links.accept(view(other)), other)
        }
        assertEquals(DeepLinkTarget.Place("seoul", WeatherView.DAILY, null), links.targets.tryReceive().getOrNull())
        assertEquals(DeepLinkTarget.NationAir, links.targets.tryReceive().getOrNull())
        assertNull(links.targets.tryReceive().getOrNull())
        assertNull(links.indexes.tryReceive().getOrNull())
    }

    /** Android web-fallback handoffs (`todayweather://link.todayweather.ai/...`, #3219) queue to `targets` like App Links. */
    @Test
    fun customSchemeLinkHostQueuesItsTarget() {
        val links = EntryLinks()
        fun view(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        assertTrue(links.accept(view("todayweather://link.todayweather.ai/place/seoul?view=daily")))
        assertTrue(links.accept(view("TODAYWEATHER://LINK.todayweather.ai/air/jeju?pollutant=o3")))
        assertTrue(links.accept(view("todayweather://link.todayweather.ai/warnings")))
        assertTrue(links.accept(view("todayweather://2@link.todayweather.ai/warnings")))
        assertTrue(links.accept(view("todayweather://2@link.todayweather.ai:abc/warnings")), "non-numeric port on the link host is consumed and queues neither target nor index")
        assertTrue(links.accept(view("todayweather://link.todayweather.ai/unknown")), "an unknown path on the link host is still consumed")
        assertTrue(links.accept(view("todayweather://link.todayweather.ai/place/seoul").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)),
            "Recents replays nothing")
        assertTrue(links.accept(view("todayweather://todayweather.ai/place/seoul")), "other custom-scheme hosts queue nothing")
        assertTrue(links.accept(view("todayweather://widget?place=seoul")), "iOS widget links queue nothing on Android")
        assertTrue(links.accept(view("todayweather://2")), "numeric widget links still queue their place index")
        assertEquals(DeepLinkTarget.Place("seoul", WeatherView.DAILY, null), links.targets.tryReceive().getOrNull())
        assertEquals(DeepLinkTarget.Place("jeju", WeatherView.AIR, "o3"), links.targets.tryReceive().getOrNull())
        assertEquals(DeepLinkTarget.Warnings, links.targets.tryReceive().getOrNull())
        assertEquals(DeepLinkTarget.Warnings, links.targets.tryReceive().getOrNull())
        assertNull(links.targets.tryReceive().getOrNull())
        assertEquals(2.0, links.indexes.tryReceive().getOrNull())
        assertNull(links.indexes.tryReceive().getOrNull())
    }

    /**
     * A cold start's link arrives with the migration's end, which can be before the saved state is read (the state is
     * null until then): the link waits for the state instead of being dropped.
     */
    @Test
    fun aLinkWaitsForTheSavedState() = runTest {
        val links = EntryLinks()
        val state = MutableStateFlow<AppState?>(null)
        val opened = mutableListOf<Double>()
        val delivery = launch { links.deliver(state) { opened += it } }
        links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://2")))
        runCurrent()
        assertEquals(emptyList(), opened, "nothing before the saved state")
        state.value = AppState()
        runCurrent()
        assertEquals(listOf(2.0), opened)
        links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://1")))
        runCurrent()
        assertEquals(listOf(2.0, 1.0), opened, "later links at once")
        delivery.cancel()
    }

    /** While the start page shows (AN-10), a link waits for it to close. */
    @Test
    fun aLinkWaitsForTheStartPage() = runTest {
        val links = EntryLinks()
        val state = MutableStateFlow<AppState?>(AppState())
        val opened = mutableListOf<Double>()
        val delivery = launch { links.deliver(state, ready = { !it.startShows }) { opened += it } }
        links.accept(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://0")))
        runCurrent()
        assertEquals(emptyList(), opened, "a new install shows the start page")
        state.value = AppState().closeStart()
        runCurrent()
        assertEquals(listOf(0.0), opened)
        delivery.cancel()
    }
}
