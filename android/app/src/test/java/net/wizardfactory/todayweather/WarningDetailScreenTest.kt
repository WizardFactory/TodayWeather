package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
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
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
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
import net.wizardfactory.todayweather.ui.nation.NationTags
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
 * - each of them through a recreated activity and a new process (DR-11).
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

    @After fun stop() = scope.cancel()

    private fun newLoads() = NationLoads(
        NationSource("https://server.test.invalid", HttpGet { _, _ -> error("unused") },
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
        restorer.setContent {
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
                    onRegional = { entry -> scope.launch { opener.openRegional(entry) } },
                    forecastNow = { now }, deviceRegion = "KR")
            }
            CompositionLocalProvider(LocalLifecycleOwner provides owner, content = app)
        }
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
        restorer.emulateSavedInstanceStateRestore()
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

    private companion object {
        /** 2026-12-15 13:00 KST, when the summary row of [showSummary] starts. */
        const val START = 1_797_307_200L
        const val LINE = "11월 07일 경상북도"
        const val LOST = "선택한 특보를 최신 목록에서 찾을 수 없습니다."
        const val UNVERIFIED = "현재 발효 여부 미확인"
        const val ENDED = "종료된 특보"
    }
}
