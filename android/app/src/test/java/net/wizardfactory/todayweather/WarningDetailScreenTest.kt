package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.io.File
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.LinkOpener
import net.wizardfactory.todayweather.core.data.LinkPreview
import net.wizardfactory.todayweather.core.data.NationSource
import net.wizardfactory.todayweather.core.data.PushEntry
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.nation.RegionalEntry
import net.wizardfactory.todayweather.core.domain.share.DeepLink
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.nation.NationLoads
import net.wizardfactory.todayweather.ui.nation.NationRoutes
import net.wizardfactory.todayweather.ui.nation.NationTags
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * What the warnings page shows for a reader's choice while its answer changes (issue 2613, A1), in the app's own
 * screens with the page's requests answered by the test:
 * - a line or section chosen in the list waits for the new answer and follows its notice into it by the raw fields no
 *   language changes; a choice the new answer does not name returns to the list, which says so;
 * - a choice in an answer without those fields is read only in that answer;
 * - the area of a weather summary is a hint, looked up in each answer, that never stands in for the reader's choice;
 * - a delivered notification stays the snapshot that was delivered and ends at its known end;
 * - each of them through a recreated activity and a new process (DR-11);
 * - two notices alike in every raw field are followed by nothing, also when one of them is the only one left (S15);
 * - what the pages of Korea had ends when the device leaves Korea, and a choice made on a page that has closed opens
 *   nothing (S17, DR-12, DR-14, DR-16).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class WarningDetailScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val seoulBody = File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    /** A saved place by the name a weather summary passes on as its area. */
    private val seoul = Place(false, false, "서울", "대한민국 서울특별시", "KR", Location(37.56, 126.98))

    private class Memory(initial: AppState) : StateAccess {
        val flow = MutableStateFlow<AppState?>(initial)
        override fun current() = flow.value
        override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value!!) }
    }

    /** The screens' lifecycle, which a test moves as a return to the app does. */
    private val owner = object : LifecycleOwner {
        val registry = LifecycleRegistry(this)
        override val lifecycle: Lifecycle get() = registry
    }
    private val restorer by lazy { StateRestorationTester(rule) }
    private lateinit var memory: Memory
    private lateinit var opener: LinkOpener
    private lateinit var loads: NationLoads

    /** The warning requests not answered yet, oldest first, and how many were sent. */
    private val waiting = ArrayDeque<CompletableDeferred<String>>()
    private var requests = 0
    private var tags = listOf("ko-KR")
    private var now = START * 1000

    /** The device's region, which a test changes as a new system locale does. */
    private var region by mutableStateOf<String?>("KR")
    /** How many nationwide weather requests were sent; each is answered at once, without values. */
    private var nationRequests = 0
    /** While set, a choice made in the list waits in [held], as it can wait in the app's queue, until [release]. */
    private var hold = false
    private val held = ArrayDeque<RegionalEntry>()
    /** Set before [show]: the screens are recreated by [Recreation], which the tests of a changed region need. */
    private var recreation: Recreation? = null

    @After fun stop() = scope.cancel()

    private fun newLoads() = NationLoads(
        NationSource("https://server.test.invalid", HttpGet { _, _ -> nationRequests++; "{}" },
            HttpGet { _, _ -> requests++; CompletableDeferred<String>().also(waiting::addLast).await() }, Dispatchers.Unconfined),
        scope, { memory.current()?.units }, { tags }, { "Asia/Seoul" }, Dispatchers.Unconfined)

    private fun show(weatherBody: String = seoulBody) {
        memory = Memory(AppState(places = listOf(seoul), placeIndex = 0, units = UnitSettings.defaults("KR"),
            cordovaExtras = mapOf("startVersion" to JsonPrimitive(1))))
        val preview = LinkPreview(memory)
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ -> weatherBody },
            io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, preview, { listOf("ko-KR") }, { null })
        opener = LinkOpener(memory.flow, preview, openPlace = { session.openPlace(it.toDouble()) },
            reload = { session.reload(WeatherSession.Sender.DEEPLINK) })
        loads = newLoads()
        rule.runOnUiThread { owner.registry.currentState = Lifecycle.State.RESUMED }
        val content = @Composable {
            val saved by memory.flow.collectAsState()
            val unsaved by preview.unsaved.collectAsState()
            val link by opener.requests.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val context = LocalContext.current
            val host = WeatherTabHost(forecastTexts(context), PhotoLoader(context), { repository.cached(it) }, session::previous, session::next, {})
            val app = @Composable {
                AppContent(LinkPreview.overlay(saved!!, unsaved), entries, loading, retry, session, host, "test", onExit = {},
                    nation = loads, link = link, onLinkHandled = opener::handled,
                    onRegional = { entry -> if (hold) held.addLast(entry) else scope.launch { opener.openRegional(entry) } },
                    forecastNow = { now }, deviceRegion = region)
            }
            CompositionLocalProvider(LocalLifecycleOwner provides owner, content = app)
        }
        recreation?.setContent(content) ?: restorer.setContent(content)
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
    }

    // The page and its answers.

    private fun openWarnings() {
        scope.launch { opener.open(DeepLink.parse("https://link.todayweather.ai/warnings")!!) }
        rule.waitForIdle()
    }

    private fun reply(body: String) {
        rule.runOnUiThread { waiting.removeFirst().complete(body) }
        rule.waitForIdle()
    }

    private fun fail() {
        rule.runOnUiThread { waiting.removeFirst().completeExceptionally(HttpStatusException(500)) }
        rule.waitForIdle()
    }

    /** A unit changes, so the open page asks again. */
    private fun changeUnits() {
        rule.runOnUiThread {
            memory.change { it.copy(units = it.units.copy(temperatureUnit = if (it.units.temperatureUnit == "C") "F" else "C")) }
        }
        rule.waitForIdle()
    }

    /** The activity is recreated from its saved state; with [process], in a new process, which has no answer. */
    private fun recreate(process: Boolean = false) {
        if (process) {
            waiting.clear()
            loads = newLoads()
        }
        recreation?.recreate() ?: restorer.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
    }

    private fun resume() {
        rule.runOnUiThread {
            owner.registry.currentState = Lifecycle.State.STARTED
            owner.registry.currentState = Lifecycle.State.RESUMED
        }
        rule.waitForIdle()
    }

    private fun tap(text: String) {
        rule.onNodeWithText(text).performClick()
        rule.waitForIdle()
    }

    private fun back() {
        rule.onNodeWithTag(NationTags.BACK).performClick()
        rule.waitForIdle()
    }

    // What shows.

    private fun area(line: String) = rule.onNodeWithTag("warning-affected-area").assertTextContains(line, substring = true)
    private fun noDetail() = rule.onNodeWithTag("warning-detail").assertDoesNotExist()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).assertCountEquals(1)
    private fun gone(text: String) = rule.onAllNodesWithText(text, substring = true).assertCountEquals(0)

    /** The detail waits for the page's answer: nothing of an earlier answer shows. */
    private fun waits(vararg earlier: String) {
        rule.onNodeWithTag("warning-detail-loading").assertIsDisplayed()
        noDetail()
        earlier.forEach(::gone)
    }

    /** The list shows, with the note that the reader's choice was not found in it, or without one. */
    private fun list(lost: Boolean) {
        noDetail()
        rule.onNodeWithTag("warning-detail-loading").assertDoesNotExist()
        rule.onNodeWithTag(NationTags.WARNINGS).assertExists()
        val note = rule.onNodeWithTag("warning-selection-unavailable")
        if (!lost) return note.assertDoesNotExist()
        note.assertIsDisplayed().assertTextEquals(LOST)
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite))
    }

    // Answers.

    /** A line of a section: its time and its location as JSON text. */
    private data class Row(val time: String, val location: String)
    private data class Part(val weather: Int = 5, val level: Int = 1, val title: Pair<String, String> = "건조" to "주의보",
                            val rows: List<Row>)
    private data class Bulletin(val type: Int = 1, val announcement: String = "2026-11-07T15:00:00.000Z",
                                val name: String = "기상특보", val comment: String = "건조한 날씨", val parts: List<Part>)

    /** Without codes the answer is as an old one: nothing in it says which notice a row is. */
    private fun answer(vararg bulletins: Bulletin, coded: Boolean = true): String = bulletins.joinToString(",", "[", "]") { b ->
        val sections = b.parts.joinToString(",") { p ->
            val info = p.rows.joinToString(",") { """{"timeStr":"${it.time}","location":${it.location}}""" }
            val codes = if (coded) """"weather":${p.weather},"level":${p.level},""" else ""
            """{$codes"weatherStr":"${p.title.first}","levelStr":"${p.title.second}","info":[$info]}"""
        }
        val type = if (coded) """"type":${b.type},""" else ""
        """{"name":"${b.name}",$type"announcement":"${b.announcement}","comment":"${b.comment}","situationList":[$sections]}"""
    }

    private val gangwon = Row("11월 06일", "\"강원도\"")
    private val gyeongbuk = Row("11월 07일", "\"경상북도\"")
    private val dry = Part(rows = listOf(gangwon, gyeongbuk))
    private val first = Bulletin(parts = listOf(dry))
    private val second = Bulletin(2, "2026-11-06T03:00:00.000Z", "예비특보", "먼바다",
        listOf(Part(2, 3, "풍랑" to "예비특보", listOf(Row("11월 06일 밤", "[\"동해남부앞바다\",\"제주도앞바다\"]")))))
    private val korean = answer(first, second)

    /** The same notices in English, after a newer bulletin, with the lines the other way round. */
    private val translated = first.copy(name = "Weather warning", comment = "Dry weather", parts = listOf(
        Part(title = "Dry conditions" to " advisory", rows = listOf(Row("Nov 7", "\"경상북도\""), Row("Nov 6", "\"강원도\""))),
    ))
    private val newer = Bulletin(1, "2026-11-08T01:00:00.000Z", comment = "newer", parts = listOf(
        Part(7, 2, "Heavy rain" to " warning", listOf(Row("Nov 8", "\"경상북도\""))),
    ))
    private val english = answer(newer, second, translated)

    private fun chosen(body: String = korean, line: String = LINE) {
        show()
        openWarnings()
        reply(body)
        tap(line)
        area(line)
    }

    @Test
    fun aChosenLineWaitsForTheNewAnswerAndFollowsItsNoticeIntoIt() {
        chosen()
        shown("건조주의보")
        changeUnits()
        assertEquals(2, requests)
        waits(LINE, "건조주의보", "건조한 날씨")
        reply(english)
        rule.onNodeWithTag("warning-detail-loading").assertDoesNotExist()
        // The same notice in the new answer's words: not the newer bulletin, which has the same area, nor the same row.
        area("Nov 7 경상북도")
        shown("Dry conditions advisory")
        shown("Dry weather")
        gone("11월 07일")
        gone("Heavy rain")
        rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
        assertEquals(2, requests)
        // Back leaves the detail for the list of the new answer.
        back()
        list(lost = false)
        shown("Nov 6 강원도")
    }

    @Test
    fun aChosenSectionStaysASection() {
        show()
        openWarnings()
        reply(korean)
        tap("건조주의보")
        rule.onNodeWithTag("warning-detail").assertIsDisplayed()
        rule.onNodeWithTag("warning-affected-area").assertDoesNotExist()
        shown("11월 06일 강원도")
        shown(LINE)
        changeUnits()
        waits(LINE, "11월 06일 강원도")
        // The section has one line now: the section shows, never one line as the reader's.
        reply(answer(second, first.copy(parts = listOf(Part(rows = listOf(gangwon))))))
        rule.onNodeWithTag("warning-detail").assertIsDisplayed()
        rule.onNodeWithTag("warning-affected-area").assertDoesNotExist()
        shown("11월 06일 강원도")
        gone(LINE)
    }

    @Test
    fun aChoiceTheNewAnswerDoesNotNameReturnsToTheListAndSaysSo() {
        show()
        for ((name, next) in listOf(
            "the bulletin is gone" to answer(second),
            "another announcement replaced it" to answer(first.copy(announcement = "2026-11-07T18:00:00.000Z"), second),
            "its level changed" to answer(first.copy(parts = listOf(dry.copy(level = 2, title = "건조" to "경보"))), second),
            "its hazard changed" to answer(first.copy(parts = listOf(dry.copy(weather = 4))), second),
            "its bulletin type changed" to answer(first.copy(type = 3), second),
            "its line is gone" to answer(first.copy(parts = listOf(Part(rows = listOf(gangwon)))), second),
            "two sections read the same" to answer(first.copy(parts = listOf(dry, dry)), second),
            "two lines read the same" to answer(first.copy(parts = listOf(Part(rows = listOf(gyeongbuk, gyeongbuk)))), second),
            "its location is a list now" to answer(first.copy(parts = listOf(Part(rows = listOf(Row("11월 07일", "[\"경상북도\"]"))))), second),
            "the answer has no codes" to answer(first, second, coded = false),
            "the answer is empty" to "[]",
        )) {
            openWarnings()
            reply(korean)
            tap(LINE)
            area(LINE)
            changeUnits()
            waits(LINE)
            reply(next)
            runCatching { list(lost = true) }.onFailure { throw AssertionError(name, it) }
        }
        // The note stays with the list until the reader chooses again or leaves.
        changeUnits()
        reply(korean)
        list(lost = true)
        tap("11월 06일 강원도")
        area("11월 06일 강원도")
        back()
        list(lost = false)
        back()
        rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
    }

    @Test
    fun aChoiceInAnAnswerWithoutCodesIsReadOnlyInThatAnswer() {
        val old = answer(first, second, coded = false)
        chosen(old)
        // A rotation keeps the page's answer, so the choice is still read in it.
        recreate()
        area(LINE)
        assertEquals(1, requests)
        // The same answer again is the same answer.
        changeUnits()
        waits(LINE)
        reply(old)
        area(LINE)
        // Another answer reads the same on that line, and nothing proves it is the same notice.
        changeUnits()
        reply(answer(first.copy(comment = "다른 발표"), second, coded = false))
        list(lost = true)
        gone("대상 지역")
    }

    @Test
    fun aChoiceSavedWithoutCodesEndsInANewProcess() {
        val old = answer(first, second, coded = false)
        chosen(old)
        recreate(process = true)
        waits(LINE)
        reply(old)
        list(lost = true)
    }

    @Test
    fun backBeforeALateAnswerKeepsTheDetailClosed() {
        chosen()
        changeUnits()
        waits(LINE)
        back()
        noDetail()
        rule.onNodeWithTag("warning-detail-loading").assertDoesNotExist()
        rule.onNodeWithTag(NationTags.PAGE).assertExists()
        reply(english)
        list(lost = false)
        shown("Nov 7 경상북도")
    }

    @Test
    fun onlyTheNewestAnswerDecidesTheDetail() {
        chosen()
        changeUnits()
        changeUnits()
        assertEquals(3, requests)
        // The first of the two requests was replaced: its answer, whenever it comes, shows nothing.
        rule.runOnUiThread { waiting.removeFirst().complete(answer(second)) }
        rule.waitForIdle()
        waits(LINE)
        reply(english)
        area("Nov 7 경상북도")
    }

    @Test
    fun aFailedAnswerShowsNothingOfTheEarlierOneAndSaysNothing() {
        chosen()
        changeUnits()
        waits(LINE)
        fail()
        list(lost = false)
        gone(LINE)
        gone("건조주의보")
        // The reader's choice ended with the failure: the next answer does not open it.
        changeUnits()
        reply(korean)
        list(lost = false)
        shown(LINE)
    }

    @Test
    fun aChosenLineIsLookedUpAgainAfterARecreationAndNeverReadFromTheSavedText() {
        chosen()
        recreate()
        area(LINE)
        assertEquals(1, requests, "a rotation keeps the page's answer")
        // The language changed with the activity: the page asks again and the saved words do not show meanwhile.
        tags = listOf("en-KR")
        recreate()
        assertEquals(2, requests)
        waits(LINE, "건조주의보")
        reply(english)
        area("Nov 7 경상북도")
        shown("Dry conditions advisory")
        // A new process has the saved choice and no answer.
        recreate(process = true)
        waits("Nov 7 경상북도", "Dry conditions advisory")
        reply(korean)
        area(LINE)
        shown("건조주의보")
        // And when its notice is gone, the saved words are not what shows.
        recreate(process = true)
        reply(answer(second))
        list(lost = true)
        gone(LINE)
    }

    // The area of a weather summary.

    /** The weather tab with a warning as its first summary row, which opens the warnings page on the place's name (서울). */
    private fun showSummary() {
        val body = Json.parseToJsonElement(seoulBody).jsonObject
        val meta = JsonObject(mapOf("kind" to JsonPrimitive("warning"), "id" to JsonPrimitive("kr:20261215:warning"),
            "validFrom" to JsonPrimitive(START), "expiresAt" to JsonPrimitive(START + 60)))
        val current = JsonObject(body.getValue("current").jsonObject +
            mapOf("summary1st" to JsonPrimitive("건조주의보 발효 중"), "summary1stMeta" to meta))
        show(JsonObject(body + ("current" to current)).toString())
        rule.onNodeWithTag("forecast-ranked-row-1").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(NationTags.PAGE).assertExists()
    }

    private val capital = Row("11월 06일", "\"서울특별시\"")

    @Test
    fun theSummaryHintIsLookedUpInEachAnswerAndBackClearsIt() {
        showSummary()
        noDetail()
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(gangwon, capital)))), second))
        area("11월 06일 서울특별시")
        changeUnits()
        noDetail()
        gone("11월 06일 서울특별시")
        reply(answer(first.copy(parts = listOf(Part(title = "Dry conditions" to " advisory", rows = listOf(Row("Nov 6", "\"서울특별시\""))))), second))
        area("Nov 6 서울특별시")
        // An answer without the area shows its list, and says nothing: a hint is not a choice the reader lost.
        changeUnits()
        reply(korean)
        list(lost = false)
        changeUnits()
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(capital)))), second))
        area("11월 06일 서울특별시")
        back()
        list(lost = false)
        changeUnits()
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(capital)))), second))
        list(lost = false)
    }

    @Test
    fun theSummaryHintNeverStandsInForTheReadersOwnChoice() {
        showSummary()
        // The area is in two lines, so the hint opens nothing and the reader chooses a line.
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(gangwon, capital)))),
            second.copy(parts = listOf(Part(2, 3, "풍랑" to "예비특보", listOf(Row("11월 06일 밤", "\"서울특별시\"")))))))
        list(lost = false)
        tap("11월 06일 강원도")
        area("11월 06일 강원도")
        changeUnits()
        waits("11월 06일 강원도")
        // The reader's line is gone and the summary's area is in one line now.
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(capital)))), second))
        list(lost = true)
        changeUnits()
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(capital)))), second))
        list(lost = true)
    }

    @Test
    fun aFailedAnswerDoesNotBringTheSummaryHintBackAfterAChoice() {
        showSummary()
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(gangwon, capital)))),
            second.copy(parts = listOf(Part(2, 3, "풍랑" to "예비특보", listOf(Row("11월 06일 밤", "\"서울특별시\"")))))))
        tap("11월 06일 강원도")
        changeUnits()
        fail()
        list(lost = false)
        changeUnits()
        reply(answer(first.copy(parts = listOf(Part(rows = listOf(capital)))), second))
        list(lost = false)
    }

    // A delivered notification.

    private val end = Instant.parse("2000-11-07T00:45:00Z").toEpochMilli()

    private fun deliver(end: Long? = this.end) {
        val notice = PushEntry.Kind.Notice(PushEntry.Reference("KR2", "200011070900", "7", "2", "0", "1"), end, "대구 가상 특보", "대구광역시 동구")
        rule.runOnUiThread { opener.openPush(0, WeatherView.HOURLY, null, RegionalEntry.Warning(notice.selection(now))) }
        rule.waitForIdle()
    }

    /** The delivered title, area and issue minute, with the status in the app's language. */
    private fun snapshot(status: String) {
        rule.onNodeWithTag("warning-detail").assertIsDisplayed()
        // The delivered title is the heading and the section.
        rule.onAllNodesWithText("대구 가상 특보").assertCountEquals(2).onFirst().assertIsDisplayed()
        area("대구광역시 동구")
        rule.onNodeWithTag("warning-issued-at").assertTextEquals("2000-11-07 09:00 KST")
        rule.onNodeWithTag("warning-status").assertTextEquals(status)
        rule.onNodeWithTag("warning-detail-loading").assertDoesNotExist()
        rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
    }

    /** A bulletin of the same area and hazard in the list, which neither replaces nor confirms the delivered one. */
    private val similar = answer(Bulletin(name = "대구 가상 특보", parts = listOf(Part(2, 1, "풍랑" to "주의보", listOf(Row("11월 07일", "\"대구광역시 동구\""))))))

    @Test
    fun aDeliveredWarningStaysTheSnapshotWhateverTheListAnswers() {
        now = end - 60_000
        show()
        deliver()
        // Before the list has answered.
        snapshot(UNVERIFIED)
        reply(similar)
        snapshot(UNVERIFIED)
        gone("풍랑주의보")
        changeUnits()
        snapshot(UNVERIFIED)
        fail()
        snapshot(UNVERIFIED)
        changeUnits()
        reply("[]")
        snapshot(UNVERIFIED)
        assertEquals(3, requests)
        back()
        list(lost = false)
    }

    @Test
    fun aDeliveredWarningEndsAtItsKnownEndOnAReturnAndStaysEnded() {
        now = end - 60_000
        show()
        deliver()
        reply(similar)
        now = end - 1
        resume()
        snapshot(UNVERIFIED)
        now = end
        resume()
        snapshot(ENDED)
        // An ended notice is not current again, whatever the clock says later.
        now = end - 60_000
        resume()
        snapshot(ENDED)
        recreate()
        snapshot(ENDED)
    }

    @Test
    fun aDeliveredWarningEndsAtItsKnownEndWhenTheListAnswers() {
        now = end - 60_000
        show()
        deliver()
        snapshot(UNVERIFIED)
        now = end
        reply(similar)
        snapshot(ENDED)
    }

    @Test
    fun aDeliveredWarningWithoutAKnownEndDoesNotEnd() {
        now = end - 60_000
        show()
        deliver(end = null)
        reply("[]")
        now = end + 86_400_000
        resume()
        snapshot(UNVERIFIED)
        recreate(process = true)
        snapshot(UNVERIFIED)
    }

    @Test
    fun aDeliveredWarningSurvivesARecreationBeforeAtAndAfterItsEnd() {
        now = end - 60_000
        show()
        deliver()
        reply(similar)
        recreate()
        snapshot(UNVERIFIED)
        // A new process: the snapshot shows before the list has answered, and after an empty or failed answer.
        recreate(process = true)
        snapshot(UNVERIFIED)
        reply("[]")
        snapshot(UNVERIFIED)
        recreate(process = true)
        fail()
        snapshot(UNVERIFIED)
        now = end
        recreate(process = true)
        snapshot(ENDED)
        now = end + 60_000
        recreate()
        snapshot(ENDED)
    }

    @Test
    fun aDeliveredWarningOpenedAtOrAfterItsEndIsEnded() {
        show()
        // Opened in the minute before its end, at it and after it; the list has not answered.
        for ((at, status) in listOf(end - 1 to UNVERIFIED, end to ENDED, end + 60_000 to ENDED)) {
            now = at
            deliver()
            runCatching { snapshot(status) }.onFailure { throw AssertionError("${at - end} ms from the end", it) }
        }
        // Without a known end it is never ended by the time it opens at.
        now = end + 86_400_000
        deliver(end = null)
        snapshot(UNVERIFIED)
    }

    // Two notices that share every raw field (issue 2613, A1, correction 3, S15).

    /**
     * Busan at 10:00 and at 11:00 under one set of codes: two lines of one section, two sections of one bulletin or two
     * bulletins of one answer, opened by a line or by a section's title.
     */
    private enum class Twins {
        LINES, SECTIONS_BY_LINE, SECTIONS_BY_TITLE, BULLETINS_BY_LINE, BULLETINS_BY_TITLE;

        val byTitle get() = this == SECTIONS_BY_TITLE || this == BULLETINS_BY_TITLE
    }

    /** Busan at each of [times], then the sea bulletin. Section titles differ in words only, so that each can be tapped. */
    private fun busan(twins: Twins, vararg times: String): List<Bulletin> {
        fun part(title: String, vararg at: String) = Part(1, 1, title to "주의보", at.map { Row(it, "\"부산\"") })
        return when (twins) {
            Twins.LINES -> listOf(Bulletin(comment = "부산", parts = listOf(part("강풍", *times))))
            Twins.SECTIONS_BY_LINE, Twins.SECTIONS_BY_TITLE ->
                listOf(Bulletin(comment = "부산", parts = times.map { part("강풍 $it ", it) }))
            Twins.BULLETINS_BY_LINE, Twins.BULLETINS_BY_TITLE ->
                times.map { Bulletin(comment = "부산 $it", parts = listOf(part("강풍 $it ", it))) }
        } + second
    }

    private fun answer(bulletins: List<Bulletin>) = answer(*bulletins.toTypedArray())

    /** What the reader taps to open Busan at [time]. */
    private fun target(twins: Twins, time: String) = if (twins.byTitle) "강풍 $time 주의보" else "$time 부산"

    /** The detail of Busan at [time] shows, and nothing of Busan at [other]. */
    private fun opened(twins: Twins, time: String, other: String) {
        rule.onNodeWithTag("warning-detail").assertIsDisplayed()
        if (twins.byTitle) rule.onNodeWithTag("warning-affected-area").assertDoesNotExist() else area("$time 부산")
        shown("$time 부산")
        gone("$other 부산")
    }

    @Test
    fun aTwinThatIsWithdrawnIsNotReplacedByTheOther() {
        show()
        for (twins in Twins.entries) runCatching {
            val both = answer(busan(twins, "10:00", "11:00"))
            val left = answer(busan(twins, "11:00"))
            openWarnings()
            reply(both)
            tap(target(twins, "10:00"))
            opened(twins, "10:00", "11:00")
            // The same answer again, asked for in other units: still the one that was opened.
            changeUnits()
            reply(both)
            opened(twins, "10:00", "11:00")
            rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
            // 10:00 is withdrawn. 11:00 has its codes and its area, and is another notice.
            changeUnits()
            reply(left)
            list(lost = true)
            shown("11:00 부산")
            // One of a kind now, it is still not the one that was opened: a later answer opens nothing.
            changeUnits()
            reply(left)
            list(lost = true)
            // Chosen itself, it carries its key and follows into an answer that orders the bulletins differently.
            tap(target(twins, "11:00"))
            opened(twins, "11:00", "10:00")
            changeUnits()
            reply(answer(busan(twins, "11:00").reversed()))
            opened(twins, "11:00", "10:00")
            rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
        }.onFailure { throw AssertionError("$twins", it) }
    }

    @Test
    fun theTwinThatIsLeftIsNotTakenForTheOneThatWasOpened() {
        show()
        for (twins in Twins.entries) runCatching {
            openWarnings()
            reply(answer(busan(twins, "10:00", "11:00")))
            tap(target(twins, "11:00"))
            opened(twins, "11:00", "10:00")
            changeUnits()
            // Its twin is withdrawn. Being the only one left does not prove it is the one that was opened.
            reply(answer(busan(twins, "11:00")))
            list(lost = true)
            shown("11:00 부산")
        }.onFailure { throw AssertionError("$twins", it) }
    }

    @Test
    fun aTwinIsNotFollowedThroughARecreationOrIntoANewProcess() {
        show()
        for (twins in Twins.entries) runCatching {
            openWarnings()
            reply(answer(busan(twins, "10:00", "11:00")))
            tap(target(twins, "10:00"))
            // A rotation keeps the page's answer, in which the choice is still read.
            val sent = requests
            recreate()
            opened(twins, "10:00", "11:00")
            assertEquals(sent, requests)
            // A new process has what was saved and no answer. Nothing saved names a notice, so the one notice the next
            // answer has under those codes is not taken for the choice.
            recreate(process = true)
            waits("10:00 부산")
            reply(answer(busan(twins, "10:00")))
            list(lost = true)
        }.onFailure { throw AssertionError("$twins", it) }
    }

    @Test
    fun aSectionOfTwoIdenticalLinesIsFollowedAsASection() {
        show()
        openWarnings()
        reply(answer(busan(Twins.LINES, "10:00", "11:00")))
        tap("강풍주의보")
        rule.onNodeWithTag("warning-detail").assertIsDisplayed()
        rule.onNodeWithTag("warning-affected-area").assertDoesNotExist()
        changeUnits()
        waits("10:00 부산")
        // The section is one of a kind: it follows into other words and another order, whatever its lines are.
        reply(answer(second, Bulletin(name = "Weather warning", comment = "Busan",
            parts = listOf(Part(1, 1, "Strong wind" to " advisory", listOf(Row("11:00", "\"부산\""), Row("10:00", "\"부산\"")))))))
        rule.onNodeWithTag("warning-detail").assertIsDisplayed()
        shown("Strong wind advisory")
        rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
    }

    // Leaving Korea, and a choice whose page has closed (issue 2613, correction 3, S17, DR-12, DR-14, DR-16).

    /**
     * The screens through a recreated activity, as StateRestorationTester takes them: their state is saved, they leave
     * the composition and are composed again from what was saved. Here something can change while they are away (the
     * device's locale, which is what recreates the activity), and saved values can be lost on the way, as state saved
     * by an earlier build has none of the values this build added.
     */
    private inner class Recreation {
        private var registry: SaveableStateRegistry? = null
        private var restored: Map<String, List<Any?>> = emptyMap()
        private var composed by mutableStateOf(true)

        fun setContent(content: @Composable () -> Unit) = rule.setContent {
            if (composed) {
                val platform = LocalSaveableStateRegistry.current
                val own = remember { SaveableStateRegistry(restored) { platform?.canBeSaved(it) ?: true } }
                registry = own
                CompositionLocalProvider(LocalSaveableStateRegistry provides own, content = content)
            }
        }

        /** What the screens would save now, by key, without the state objects around the values. */
        fun saved(): Map<String, Any?> = rule.runOnIdle { registry!!.performSave().mapValues { plain(it.value) } }

        /**
         * [between] runs while the screens are away; [keep] says which saved values survive. Returns how many did not.
         * States that share a key restore by their order, so a lost value leaves its place empty.
         */
        fun recreate(between: () -> Unit = {}, keep: (Any?) -> Boolean = { true }): Int {
            var lost = 0
            rule.runOnIdle {
                restored = registry!!.performSave()
                    .mapValues { (_, values) -> values.map { value -> if (keep(plain(value))) value else null.also { lost++ } } }
                composed = false
            }
            rule.runOnIdle {
                between()
                composed = true
            }
            rule.waitForIdle()
            return lost
        }

        private fun plain(value: Any?): Any? = when (value) {
            is State<*> -> plain(value.value)
            is List<*> -> value.map(::plain)
            is Map<*, *> -> value.mapValues { plain(it.value) }
            else -> value
        }
    }

    /** Every string in saved state, whatever holds it. */
    private fun strings(value: Any?): List<String> = when (value) {
        is String -> listOf(value)
        is Iterable<*> -> value.flatMap(::strings)
        is Map<*, *> -> value.values.flatMap(::strings)
        else -> emptyList()
    }

    /**
     * The device's region becomes [to]: at once, or with [recreated] through a recreated activity, as a new system
     * locale brings it (the state is saved under the old region), with [language] as the device's language then.
     * [arriving] is what reaches the app with the change.
     */
    private fun region(to: String?, recreated: Boolean = false, language: String? = null, arriving: () -> Unit = {}) {
        val change = {
            region = to
            if (language != null) tags = listOf(language)
            arriving()
        }
        if (recreated) recreation!!.recreate(between = change) else rule.runOnUiThread(change)
        rule.waitForIdle()
    }

    private fun androidBack() {
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
    }

    private fun sent() = requests to nationRequests

    /** Nothing of the pages of Korea is left: no page, detail, note, answer, captured answer or route, and no request since [sent]. */
    private fun nothingOfKorea(sent: Pair<Int, Int>) {
        rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
        noDetail()
        rule.onNodeWithTag("warning-detail-loading").assertDoesNotExist()
        rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
        assertEquals(emptyMap(), loads.pages.value)
        assertNull(loads.chosenIn)
        assertEquals(sent, sent(), "no request once the device has left Korea")
        val saved = strings(recreation!!.saved())
        assertEquals(emptyList(), saved.filter { it == LINE || it == "대구 가상 특보" || NationRoutes.known(it) })
    }

    /** What covers the tabs when the device leaves Korea, by its route. */
    private enum class Over(val route: String) {
        LIST(NationRoutes.WARNINGS), CHOICE(NationRoutes.WARNINGS), REFRESHING(NationRoutes.WARNINGS), LOST(NationRoutes.WARNINGS),
        DELIVERED(NationRoutes.WARNINGS), WEATHER(NationRoutes.NATION), AIR(NationRoutes.NATION_AIR)
    }

    private fun link(url: String) {
        scope.launch { opener.open(DeepLink.parse(url)!!) }
        rule.waitForIdle()
    }

    private fun open(over: Over) {
        when (over) {
            Over.WEATHER -> link("https://link.todayweather.ai/nation/weather")
            Over.AIR -> link("https://link.todayweather.ai/nation/air")
            Over.DELIVERED -> {
                // The list has not answered when the device leaves.
                deliver(end = null)
                snapshot(UNVERIFIED)
            }
            else -> {
                openWarnings()
                reply(korean)
                if (over == Over.LIST) return list(lost = false)
                tap(LINE)
                area(LINE)
                if (over == Over.CHOICE) return
                changeUnits()
                // Refreshing: the answer is still on its way when the device leaves.
                if (over == Over.REFRESHING) return waits(LINE)
                reply(answer(second))
                list(lost = true)
            }
        }
        rule.onNodeWithTag(NationTags.PAGE).assertExists()
    }

    @Test
    fun leavingKoreaEndsWhatThePagesOfKoreaHad() {
        recreation = Recreation()
        show()
        val failed = mutableListOf<String>()
        for (over in Over.entries) for (to in listOf("US", null)) for (recreated in listOf(false, true)) runCatching {
            region("KR", language = "ko-KR")
            waiting.clear()
            open(over)
            // The page is there, with its route in saved state, before the device leaves.
            rule.onNodeWithTag(NationTags.PAGE).assertExists()
            assertEquals(setOf(over.route), loads.pages.value.keys)
            assertTrue(over.route in strings(recreation!!.saved()))
            val sent = sent()
            region(to, recreated, language = if (to == null) "en" else "en-$to")
            nothingOfKorea(sent)
            // An answer that comes late and a return to the app find nothing to act on.
            while (waiting.isNotEmpty()) reply(korean)
            now += 86_400_000
            resume()
            nothingOfKorea(sent)
            // Back in Korea nothing returns.
            region("KR", recreated, language = "ko-KR")
            nothingOfKorea(sent)
        }.onFailure { failed += "$over to $to${if (recreated) ", recreated" else ""}: ${it.message?.lineSequence()?.firstOrNull()}" }
        assertEquals(emptyList(), failed)
    }

    /** Frame by frame: the first frame after the device left Korea has no page of Korea, and none after it has. */
    @Test
    fun noFrameAfterTheDeviceLeftKoreaShowsAPageOfKorea() {
        show()
        open(Over.CHOICE)
        val sent = sent()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { region = "US" }
        // No frame has run since the change: the page is as it was.
        rule.onNodeWithTag(NationTags.PAGE).assertExists()
        repeat(3) {
            rule.mainClock.advanceTimeByFrame()
            rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(sent, sent())
    }

    @Test
    fun leavingKoreaEndsTheSummaryHintAndTheNoteOfALostChoice() {
        recreation = Recreation()
        showSummary()
        val failed = mutableListOf<String>()
        for (to in listOf("US", null)) for (recreated in listOf(false, true)) runCatching {
            // The page shows the area the summary opened it on.
            reply(answer(first.copy(parts = listOf(Part(rows = listOf(gangwon, capital)))), second))
            area("11월 06일 서울특별시")
            assertTrue("서울" in strings(recreation!!.saved()))
            val sent = sent()
            region(to, recreated)
            nothingOfKorea(sent)
            assertTrue("서울" !in strings(recreation!!.saved()), "the hint went with the page")
            region("KR", recreated)
            nothingOfKorea(sent)
            rule.onNodeWithTag("forecast-ranked-row-1").performClick()
            rule.waitForIdle()
        }.onFailure { failed += "hint to $to${if (recreated) ", recreated" else ""}: ${it.message?.lineSequence()?.firstOrNull()}" }
        assertEquals(emptyList(), failed)

        // The note of a lost choice: the one saved flag that it set is cleared. States that share a key are saved in order.
        fun flags() = recreation!!.saved().flatMap { (key, values) -> (values as List<*>).mapIndexed { i, value -> "$key/$i" to value } }.toMap()
        reply(korean)
        tap(LINE)
        area(LINE)
        val chosen = flags()
        changeUnits()
        reply(answer(second))
        list(lost = true)
        val lost = flags()
        val flag = lost.keys.single { chosen[it] == false && lost[it] == true }
        region("US", recreated = true)
        assertEquals(false, flags()[flag])
    }

    /** DR-16: only a Korean region followed by another, or by none, ends the pages. */
    @Test
    fun aChangeOfRegionThatDoesNotLeaveKoreaEndsNothing() {
        recreation = Recreation()
        show()
        val failed = mutableListOf<String>()
        val changes = listOf("KR" to "KR", "US" to "US", "US" to "KR", "US" to "JP", "US" to null, null to "US", null to "KR", null to null)
        for ((from, to) in changes) for (recreated in listOf(false, true)) runCatching {
            region(from)
            // Outside Korea too, a link opens the page (specs/deeplink.md §6.2).
            openWarnings()
            reply(korean)
            tap(LINE)
            area(LINE)
            val sent = sent()
            region(to, recreated)
            area(LINE)
            rule.onNodeWithTag("warning-selection-unavailable").assertDoesNotExist()
            assertEquals(sent, sent())
            back()
            list(lost = false)
            back()
            rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
        }.onFailure { failed += "$from to $to${if (recreated) ", recreated" else ""}: ${it.message?.lineSequence()?.firstOrNull()}" }
        assertEquals(emptyList(), failed)
        // In Korea a new language keeps the rules of the detail: it waits for the answer in that language and follows.
        region("KR")
        openWarnings()
        reply(korean)
        tap(LINE)
        region("KR", recreated = true, language = "en-KR")
        waits(LINE)
        reply(english)
        area("Nov 7 경상북도")
    }

    /**
     * DR-16: state saved without a recorded region (an earlier build's) and restored outside Korea is not a departure
     * from Korea. The same restoration with the record is one.
     */
    @Test
    fun aRestorationWithoutARecordedRegionEndsNothing() {
        recreation = Recreation()
        show()
        openWarnings()
        reply(korean)
        tap(LINE)
        area(LINE)
        val sent = sent()
        val lost = recreation!!.recreate(between = { region = "US" }, keep = { it != "KR" })
        assertEquals(1, lost, "the recorded region is the one saved value that names Korea")
        area(LINE)
        assertEquals(sent, sent())
        // With its record: back in Korea, then restored outside it.
        region("KR")
        area(LINE)
        region("US", recreated = true)
        nothingOfKorea(sent)
    }

    @Test
    fun whatArrivesAsTheDeviceLeavesKoreaOpensOnceAfterThePagesOfKoreaEnded() {
        recreation = Recreation()
        show()
        // A public link: the pages of Korea stay reachable by it outside Korea (specs/deeplink.md §6.2).
        open(Over.CHOICE)
        var sent = sent()
        region("US", recreated = true, language = "en-US") {
            runBlocking { opener.open(DeepLink.parse("https://link.todayweather.ai/warnings")!!) }
        }
        rule.onNodeWithTag(NationTags.PAGE).assertExists()
        noDetail()
        assertNull(opener.requests.value, "the link was applied")
        assertEquals(setOf(NationRoutes.WARNINGS), loads.pages.value.keys)
        assertNull(loads.chosenIn)
        assertEquals(sent.first + 1 to sent.second, sent(), "the linked page asked once, and the page before it did not ask again")
        reply(korean)
        list(lost = false)
        // That page is not Korea's to end: a recreation outside Korea keeps it (DR-14).
        sent = sent()
        region("US", recreated = true)
        list(lost = false)
        assertEquals(sent, sent())

        // A delivered notification.
        region("KR", language = "ko-KR")
        open(Over.CHOICE)
        sent = sent()
        region("US", recreated = true, language = "en-US") {
            val notice = PushEntry.Kind.Notice(PushEntry.Reference("KR2", "200011070900", "7", "2", "0", "1"), null, "대구 가상 특보", "대구광역시 동구")
            opener.openPush(0, WeatherView.HOURLY, null, RegionalEntry.Warning(notice.selection(now)))
        }
        snapshot(UNVERIFIED)
        assertNull(opener.requests.value)
        assertNull(loads.chosenIn)
        assertEquals(sent.first + 1 to sent.second, sent())
        // The delivered snapshot stays through a recreation outside Korea, also in a new process (DR-14).
        waiting.clear()
        loads = newLoads()
        region("US", recreated = true)
        snapshot(UNVERIFIED)
    }

    /** The choice the list made while [hold] was set reaches the app's queue now. */
    private fun release() {
        hold = false
        val entry = held.removeFirst()
        scope.launch { opener.openRegional(entry) }
        rule.waitForIdle()
    }

    /** A line is tapped in the open list and its choice waits, as it can in the app's queue. */
    private fun tapAndHold() {
        hold = true
        tap(LINE)
        noDetail()
        assertEquals(1, held.size)
    }

    /** DR-12: a choice in the list belongs to the page it was made on. */
    @Test
    fun aChoiceWhosePageHasClosedOpensNothing() {
        recreation = Recreation()
        show()
        // While its page is open, a choice that waited is applied.
        openWarnings()
        reply(korean)
        tapAndHold()
        release()
        area(LINE)

        // Back closed the page before the choice was applied.
        openWarnings()
        reply(korean)
        tapAndHold()
        back()
        rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
        var sent = sent()
        release()
        rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
        assertNull(opener.requests.value, "the choice was taken from the queue")
        assertEquals(emptyMap(), loads.pages.value)
        assertEquals(sent, sent())

        // The page was closed and opened again: the choice was made on the page that closed.
        openWarnings()
        reply(korean)
        tapAndHold()
        back()
        openWarnings()
        reply(korean)
        sent = sent()
        release()
        list(lost = false)
        assertNull(opener.requests.value)
        assertEquals(sent, sent())

        // The device left Korea before the choice was applied.
        tapAndHold()
        sent = sent()
        region("US", recreated = true, language = "en-US")
        release()
        nothingOfKorea(sent)
        assertNull(opener.requests.value)

        // An entry from outside the app does open there: a public link, then a delivered notification.
        openWarnings()
        reply(korean)
        list(lost = false)
        deliver(end = null)
        snapshot(UNVERIFIED)
    }

    @Test
    fun afterLeavingKoreaOneBackIsTheTabsOwnAndAConsumedNotificationDoesNotReturn() {
        recreation = Recreation()
        show()
        open(Over.DELIVERED)
        val sent = sent()
        region("US", recreated = true, language = "en-US")
        nothingOfKorea(sent)
        assertNull(opener.requests.value)
        // The notification was applied once, before: no recreation brings it back (DR-14).
        region("US", recreated = true)
        nothingOfKorea(sent)
        region("KR", recreated = true, language = "ko-KR")
        nothingOfKorea(sent)
        // No page is left under the tabs: one Back asks about leaving the app.
        androidBack()
        rule.onNodeWithTag(ShellTags.EXIT_DIALOG).assertExists()
    }

    @Test
    fun aPageThatIsNotOfKoreaStaysWhenTheDeviceLeavesKorea() {
        recreation = Recreation()
        show()
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.onNodeWithTag(ShellTags.row(MenuRow.UNITS)).performClick()
        rule.waitForIdle()
        // A unit's list over the units page: two pages over the tabs.
        rule.onNodeWithTag(SettingsTags.row(0)).performClick()
        rule.waitForIdle()
        rule.onAllNodesWithTag(SettingsTags.CHECK, useUnmergedTree = true).assertCountEquals(1)
        for (recreated in listOf(false, true)) {
            region("KR")
            region("US", recreated)
            rule.onAllNodesWithTag(SettingsTags.CHECK, useUnmergedTree = true).assertCountEquals(1)
        }
        // Each Back leaves one of them.
        rule.onNodeWithTag(SettingsTags.BACK).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(SettingsTags.PAGE).assertExists()
        rule.onAllNodesWithTag(SettingsTags.CHECK, useUnmergedTree = true).assertCountEquals(0)
        rule.onNodeWithTag(SettingsTags.BACK).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(SettingsTags.PAGE).assertDoesNotExist()
        rule.onNodeWithTag(NationTags.PAGE).assertDoesNotExist()
    }

    private companion object {
        /** 2026-12-15 13:00 KST, when the summary row of [showSummary] starts. */
        const val START = 1_797_307_200L
        const val LINE = "11월 07일 경상북도"
        const val LOST = "선택한 특보를 최신 목록에서 찾을 수 없습니다."
        const val UNVERIFIED = "현재 발효 여부 미확인"
        const val ENDED = "종료된 특보"
    }
}
