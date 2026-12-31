package net.wizardfactory.todayweather.ui.nation

import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.NationSource
import net.wizardfactory.todayweather.core.domain.nation.WarningLocation
import net.wizardfactory.todayweather.core.domain.nation.WarningSource
import net.wizardfactory.todayweather.core.storage.UnitSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The open pages' requests (#2892): a page loads when it opens, keeps its answer while open, drops it when it closes;
 * a failed answer leaves S10 and S11 without values and S12 without cards; the warning times are formatted in the app's
 * language and the device's time zone.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NationLoadsTest {
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val inputs = File(project, "../core-domain/src/test/resources/corpus/inputs")
    private val nationBody = File(inputs, "nation.json").readText()
    private val specialBody = File(inputs, "special.json").readText()
    private val requests = mutableListOf<String>()

    private fun TestScope.loads(nation: suspend () -> String = { nationBody }, special: suspend () -> String = { specialBody },
                                units: UnitSettings? = UnitSettings.defaults("KR"), language: String = "ko-KR",
                                compute: CoroutineDispatcher = StandardTestDispatcher(testScheduler)) =
        NationLoads(NationSource("https://server", HttpGet { url, _ -> requests += url; nation() },
            HttpGet { url, _ -> requests += url; special() }, StandardTestDispatcher(testScheduler)),
            this, { units }, { listOf(language) }, { "Asia/Seoul" }, compute)

    @Test
    fun aPageLoadsWhenItOpensAndDropsItsAnswerWhenItCloses() = runTest {
        val loads = loads()
        loads.open(NationRoutes.NATION)
        assertEquals(NationPageState.Loading, loads.pages.value[NationRoutes.NATION])
        advanceUntilIdle()
        val page = loads.pages.value[NationRoutes.NATION] as NationPageState.Nation
        assertEquals(15, page.response!!.weather.size)
        loads.close(NationRoutes.NATION)
        assertNull(loads.pages.value[NationRoutes.NATION])
        assertEquals(1, requests.size)
    }

    @Test
    fun failedAnswersLeaveNoValuesAndNoCards() = runTest {
        val loads = loads(nation = { throw HttpStatusException(500) }, special = { throw HttpStatusException(500) })
        loads.open(NationRoutes.NATION_AIR)
        loads.open(NationRoutes.WARNINGS)
        advanceUntilIdle()
        assertEquals(NationPageState.Nation(null), loads.pages.value[NationRoutes.NATION_AIR])
        assertEquals(NationPageState.Warnings(emptyList()), loads.pages.value[NationRoutes.WARNINGS])
    }

    /** Issue 2613, A1: an answer that failed is not an answer without warnings, though both show no card. */
    @Test
    fun aFailedWarningsAnswerIsKnownFromAnEmptyOne() = runTest {
        for ((failed, special) in listOf<Pair<Boolean, suspend () -> String>>(true to { throw HttpStatusException(500) }, false to { "[]" })) {
            val loads = loads(special = special)
            loads.open(NationRoutes.WARNINGS)
            advanceUntilIdle()
            val page = loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings
            assertEquals(NationPageState.Warnings(emptyList()), page)
            assertEquals(failed, page.failed)
        }
    }

    /** Issue 2613, A1: the cards carry the fields of the answer that no language changes, so a choice can be found again. */
    @Test
    fun warningCardsCarryTheRawFieldsOfTheAnswer() = runTest {
        val loads = loads(language = "en-KR", special = {
            """[{"name":"Weather warning","type":1,"announcement":"2026-11-07T15:00:00.000Z","comment":"c","situationList":[{"weather":5,"level":1,"weatherStr":"Dry conditions","levelStr":" advisory","info":[{"timeStr":"Nov 6","location":"강원도"},{"timeStr":"Nov 6","location":["동해남부앞바다","제주도앞바다"]}]}]}]"""
        })
        loads.open(NationRoutes.WARNINGS)
        advanceUntilIdle()
        val section = (loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).cards.single().situations.single()
        assertEquals(WarningSource(1, "2026-11-07T15:00:00.000Z", 5, 1), section.source)
        assertEquals(listOf(WarningLocation.Name("강원도"), WarningLocation.Names(listOf("동해남부앞바다", "제주도앞바다"))), section.rawLocations)
        assertFalse((loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).failed)
    }

    /** DR-11: the answer a reader chose in is kept as long as the page, through its reloads, and goes when it closes. */
    @Test
    fun theAnswerOfAReadersChoiceStaysUntilThePageCloses() = runTest {
        val loads = loads()
        loads.open(NationRoutes.WARNINGS)
        advanceUntilIdle()
        val cards = (loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).cards
        assertNull(loads.chosenIn)
        loads.chosenIn = cards
        loads.open(NationRoutes.WARNINGS)
        advanceUntilIdle()
        assertEquals(cards, loads.chosenIn)
        loads.open(NationRoutes.NATION)
        loads.close(NationRoutes.NATION)
        assertEquals(cards, loads.chosenIn)
        loads.close(NationRoutes.WARNINGS)
        assertNull(loads.chosenIn)
    }

    @Test
    fun warningTimesAreInTheAppsLanguage() = runTest {
        for ((language, heading) in listOf(
            "ko-KR" to "기상특보 2026\\. 11\\. 8\\. 오전 12:00:00",
            "en-KR" to "기상특보 11/8/2026,? 12:00:00 AM",
        )) {
            val loads = loads(language = language)
            loads.open(NationRoutes.WARNINGS)
            advanceUntilIdle()
            val actual = (loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).cards.first().heading
            assertTrue(actual, Regex(heading).matches(actual.replace('\u202F', ' ').replace('\u00A0', ' ')))
        }
    }

    @Test
    fun aCommentWithAnEntityOutsideUnicodeShowsItsCard() = runTest {
        // Review F1: such an entity threw while the cards were built, out of the page's load.
        val loads = loads(special = { """[{"name": "기상정보", "announcement": "2026-11-07T07:20:00.000Z", "type": 3, "comment": "a &#1114112; b"}]""" })
        loads.open(NationRoutes.WARNINGS)
        advanceUntilIdle()
        assertEquals(listOf("a \uFFFD b"), (loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).cards.single().comment)
    }

    @Test
    fun anAnswerAfterThePageClosedIsDropped() = runTest {
        val answer = CompletableDeferred<String>()
        val loads = loads(nation = { answer.await() })
        loads.open(NationRoutes.NATION)
        advanceUntilIdle()
        loads.close(NationRoutes.NATION)
        answer.complete(nationBody)
        advanceUntilIdle()
        assertTrue(loads.pages.value.isEmpty())
    }

    @Test
    fun ensureOpensOnlyAPageWithoutState() = runTest {
        val loads = loads()
        loads.open(NationRoutes.NATION)
        advanceUntilIdle()
        loads.ensure(NationRoutes.NATION)
        advanceUntilIdle()
        assertEquals("a page with an answer keeps it", 1, requests.size)
        loads.ensure(NationRoutes.WARNINGS)
        advanceUntilIdle()
        assertEquals("a page restored without one loads", 2, requests.size)
    }

    @Test
    fun restoredWarningsRefetchWithTheNewLocaleAndReformatTheSameInstant() = runTest {
        var tag = "ko-KR"
        val headers = mutableListOf<String>()
        val dispatcher = StandardTestDispatcher(testScheduler)
        val source = NationSource("https://server", HttpGet { _, _ -> error("unused") },
            HttpGet { _, h -> headers += h.getValue("Accept-Language"); specialBody }, dispatcher)
        val loads = NationLoads(source, this, { UnitSettings.defaults("KR") }, { listOf(tag) }, { "Asia/Seoul" }, dispatcher)
        fun heading() = (loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).cards.first().heading
        loads.open(NationRoutes.WARNINGS)
        advanceUntilIdle()
        val korean = heading()
        tag = "en-KR"
        loads.ensure(NationRoutes.WARNINGS)
        advanceUntilIdle()
        assertEquals(listOf("ko-KR", "en-KR"), headers)
        assertTrue("Korean heading: $korean", korean.contains("오전"))
        assertTrue("English-locale heading: ${heading()}", heading().contains("AM"))
    }

    @Test
    fun warningUnitsRefetchAndTheFirstRequestCannotReplaceTheLatest() = runTest {
        var units = UnitSettings.defaults("KR")
        val pending = mutableListOf<CompletableDeferred<String>>()
        val dispatcher = StandardTestDispatcher(testScheduler)
        val source = NationSource("https://server", HttpGet { _, _ -> error("unused") },
            HttpGet { url, _ ->
                requests += url
                val response = CompletableDeferred<String>()
                pending += response
                withContext(NonCancellable) { response.await() }
            }, dispatcher)
        val loads = NationLoads(source, this, { units }, { listOf("en-KR") }, { "Asia/Seoul" }, dispatcher)
        fun bulletin(comment: String) =
            """[{"name":"Weather notice","announcement":"2026-11-07T07:20:00.000Z","type":3,"comment":"$comment"}]"""
        fun currentComment() = (loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings).cards.single().comment

        loads.open(NationRoutes.WARNINGS)
        runCurrent()
        units = units.copy(temperatureUnit = "F")
        loads.ensure(NationRoutes.WARNINGS)
        runCurrent()
        units = units.copy(temperatureUnit = "C")
        loads.ensure(NationRoutes.WARNINGS)
        runCurrent()
        assertEquals(listOf("C", "F", "C"), requests.map { it.substringAfter("temperatureUnit=").substringBefore("&") })
        pending[2].complete(bulletin("latest C"))
        runCurrent()
        assertEquals(listOf("latest C"), currentComment())
        pending[1].complete(bulletin("late F"))
        pending[0].complete(bulletin("first C"))
        advanceUntilIdle()
        assertEquals(listOf("latest C"), currentComment())
    }

    @Test
    fun withoutStoredUnitsNothingIsRequested() = runTest {
        val loads = loads(units = null)
        loads.open(NationRoutes.NATION)
        advanceUntilIdle()
        assertEquals(NationPageState.Nation(null), loads.pages.value[NationRoutes.NATION])
        assertTrue(requests.isEmpty())
    }

    private class Manual : CoroutineDispatcher() {
        private val tasks = ArrayDeque<Runnable>()
        override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) { tasks += block }
        fun pending() = tasks.isNotEmpty()
        fun runAll() { while (tasks.isNotEmpty()) tasks.removeFirst().run() }
    }

    /** #3233 AC3: Warnings.parse and WarningCards.cards run on the injected compute dispatcher while states stay on caller. */
    @Test
    fun warningCardsBuildOnTheComputeDispatcher() = runTest {
        val compute = Manual()
        val loads = loads(compute = compute)
        loads.open(NationRoutes.WARNINGS)
        runCurrent()
        assertEquals(NationPageState.Loading, loads.pages.value[NationRoutes.WARNINGS])
        assertTrue("warning card building must be queued on compute", compute.pending())
        compute.runAll()
        runCurrent()
        assertFalse(compute.pending())
        val page = loads.pages.value[NationRoutes.WARNINGS] as NationPageState.Warnings
        assertEquals("기상특보 2026. 11. 8. 오전 12:00:00", page.cards.first().heading)
    }

    /** DR-16 (issue 2613, S17): only Korea followed by another region, or by none, is the device leaving Korea. */
    @Test
    fun onlyKoreaFollowedByAnotherRegionOrNoneIsLeavingKorea() {
        val regions = listOf("KR", "US", "JP", null)
        val leaving = regions.flatMap { shown -> regions.map { device -> shown to device } }
            .filter { (shown, device) -> NationRoutes.leftKorea(shown, device) }
        assertEquals(listOf("KR" to "US", "KR" to "JP", "KR" to null), leaving)
    }
}
