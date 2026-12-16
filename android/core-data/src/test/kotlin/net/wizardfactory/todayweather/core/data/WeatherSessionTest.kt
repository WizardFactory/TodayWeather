package net.wizardfactory.todayweather.core.data

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import net.wizardfactory.todayweather.core.domain.shell.WeatherPhotos
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings

/**
 * TabCtrl's loading of the weather pages (#2887 AC1): which reloads run and when, the refresh timer, the swipes, the
 * retry confirmation and what a response saves to its place. Responses are the AN-02 corpus captures.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class WeatherSessionTest {
    private val corpus = File(javaClass.getResource("/corpus")!!.toURI())
    private val seoulBody = File(corpus, "inputs/kma-seoul.json").readText()
    private val londonBody = File(corpus, "inputs/vc-london.json").readText()
    private val current = Place(currentPosition = true, disable = false, name = "이전", address = "대한민국 서울특별시", location = Location(37.56, 126.98))
    private val london = Place(currentPosition = false, disable = false, name = "런던", address = "영국 런던", location = Location(51.51, -0.13))
    private val feed = WeatherPhotos.parse(Json.parseToJsonElement("""[
        {"tags": ["moon", "bigcloud"], "twUrls": {"regular": "https://photos.test.invalid/moon-1.jpg"}},
        {"tags": ["moon", "bigcloud"], "twUrls": {"regular": "https://photos.test.invalid/moon-2.jpg"}}]"""))

    private class Memory(var value: AppState) : StateAccess {
        override fun current() = value
        override fun change(update: (AppState) -> AppState) { value = update(value) }
    }

    private class Setup(val state: Memory, val session: WeatherSession, val requests: MutableList<String>)

    private fun TestScope.setup(
        interval: String = "0",
        index: Int = 0,
        photos: WeatherPhotos? = null,
        http: HttpGet? = null,
    ): Setup {
        val requests = mutableListOf<String>()
        val state = Memory(AppState(places = listOf(current, london), placeIndex = index, units = UnitSettings.defaults("KR"),
            settings = Settings(refreshInterval = interval)))
        val get = http ?: HttpGet { url, _ -> if ("51.51" in url) londonBody else seoulBody }
        val dispatcher = StandardTestDispatcher(testScheduler)
        val repository = WeatherRepository("https://server.test.invalid", null, { url, h -> requests += url; get.get(url, h) },
            { testScheduler.currentTime }, dispatcher, dispatcher)
        val session = WeatherSession(repository, backgroundScope, state, { listOf("ko-KR") }, { photos }) { 0.5 }
        return Setup(state, session, requests)
    }

    /**
     * CODEX-3164-11: places at latitude 0 without an address are told apart by their coordinates, as their requests
     * are, so a response for one never changes the other.
     */
    @Test
    fun equatorPlacesWithoutAnAddressKeepTheirOwnWeatherAndLocation() = runTest {
        val east30 = Place(currentPosition = false, disable = false, name = "A", location = Location(0.0, 30.0))
        val east60 = Place(currentPosition = false, disable = false, name = "B", location = Location(0.0, 60.0))
        assertTrue(WeatherRepository.key(east30) != WeatherRepository.key(east60), "one key per place")
        // With an address, latitude 0 keeps the address key, as its request keeps the address (Cordova).
        assertEquals("addr:대한민국 서울특별시", WeatherRepository.key(east30.copy(address = "대한민국 서울특별시")))
        val t = setup()
        t.state.value = t.state.value.copy(places = listOf(east30, east60), placeIndex = 1)
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertTrue("/coord/0,60" in t.requests.last(), t.requests.last())
        assertEquals(Location(0.0, 30.0), t.state.value.places[0].location, "the other place keeps its longitude")
        // CODEX-3164-13: the place that asked keeps its own coordinates too, though the fixture answers with Seoul's.
        assertEquals(Location(0.0, 60.0), t.state.value.places[1].location)
        // A legacy place with an address and latitude 0 still takes the response's location (#1971).
        val legacy = Place(currentPosition = false, disable = false, name = "C", address = "대한민국 서울특별시", location = Location(0.0, 0.0))
        t.state.value = t.state.value.copy(places = listOf(legacy), placeIndex = 0)
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertTrue(t.state.value.places[0].location!!.lat != 0.0, "the address place got the response's location")
    }

    /** `branchInit` (A20): `setCityIndex` within the list, then `reloadEvent 'deeplink'`, which loads at once. */
    @Test
    fun anEntryLinkSelectsItsPlaceAndLoadsIt() = runTest {
        val t = setup()
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        t.session.openPlace(1.0)
        runCurrent()
        assertEquals(1, t.state.value.placeIndex)
        assertTrue("51.51" in t.requests.last(), "London loads")
        val before = t.requests.size
        t.session.openPlace(1.0)
        runCurrent()
        assertEquals(before + 1, t.requests.size, "a link loads also within the ten minutes")
        for (index in listOf(2.0, -1.0, 1e20)) {
            t.session.openPlace(index)
            runCurrent()
            assertEquals(1, t.state.value.placeIndex, "$index is out of range: the selection stays")
        }
        assertEquals(before + 4, t.requests.size, "and the selected place still reloads")
    }

    @Test
    fun anEntryLinkWhileTheRetryConfirmationIsOpenOnlySelects() = runTest {
        val t = setup(http = HttpGet { _, _ -> throw HttpStatusException(500) })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertTrue(t.session.retry.value)
        val before = t.requests.size
        t.session.openPlace(1.0)
        runCurrent()
        assertEquals(1, t.state.value.placeIndex)
        assertEquals(before, t.requests.size, "reloadEvent is skipped while the popup is open")
    }

    @Test
    fun theAppOpenAndATabTapLoadAtOnceAResumeWaitsForTheGate() = runTest {
        val t = setup()
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        assertEquals(2, t.requests.size, "init and the tab tap bypass the gate")
        t.session.reload(WeatherSession.Sender.RESUME)
        t.session.reload(WeatherSession.Sender.SEARCH)
        runCurrent()
        assertEquals(2, t.requests.size, "within ten minutes a resume loads nothing")
        advanceTimeBy(WeatherRepository.GATE_MS + 1)
        t.session.reload(WeatherSession.Sender.RESUME)
        runCurrent()
        assertEquals(3, t.requests.size)
    }

    @Test
    fun swipesMoveThroughThePlacesAndLoadThroughTheGate() = runTest {
        val t = setup()
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        t.session.next()
        runCurrent()
        assertEquals(1, t.state.value.placeIndex)
        assertTrue("51.51" in t.requests.last(), "London has not loaded yet")
        t.session.previous()
        runCurrent()
        assertEquals(0, t.state.value.placeIndex)
        assertEquals(2, t.requests.size, "the current position loaded a moment ago")

        // One enabled place: swipes do nothing.
        t.state.value = t.state.value.copy(places = listOf(current.copy(disable = true), london), placeIndex = 1)
        t.session.next()
        t.session.previous()
        runCurrent()
        assertEquals(1, t.state.value.placeIndex)
    }

    @Test
    fun aFailureAsksToRetryAndBlocksReloadsUntilAnswered() = runTest {
        var fail = true
        val t = setup(http = { url, _ -> if (fail) throw HttpStatusException(500) else if ("51.51" in url) londonBody else seoulBody })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertTrue(t.session.retry.value)
        t.session.reload(WeatherSession.Sender.TAB)
        t.session.reload(WeatherSession.Sender.TIMER)
        runCurrent()
        assertEquals(1, t.requests.size, "the failed first attempt decides; reloads wait for the answer")
        t.session.closeRetry()
        assertFalse(t.session.retry.value)
        runCurrent()
        assertEquals(1, t.requests.size, "close loads nothing")

        fail = false
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        assertFalse(t.session.retry.value)
        fail = true
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        assertTrue(t.session.retry.value)
        fail = false
        val before = t.requests.size
        t.session.confirmRetry()
        runCurrent()
        assertFalse(t.session.retry.value)
        assertEquals(before + 1, t.requests.size, "OK reloads at once")
    }

    /** #2913 F2: the failure of a request a later one replaced does not ask to retry. */
    @Test
    fun anOlderFailureDoesNotAskToRetry() = runTest {
        val first = CompletableDeferred<String>()
        var call = 0
        val t = setup(http = { url, _ -> if (++call == 1) first.await() else if ("51.51" in url) londonBody else seoulBody })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        first.completeExceptionally(HttpStatusException(500))
        runCurrent()
        assertFalse(t.session.retry.value)
        assertEquals("회현동", t.state.value.places[0].name, "the later answer was saved")
    }

    /**
     * #3487 (GEM-1): a widget's place owns the retry state. The current position's load is still in flight when a widget
     * opens London; its later failure does not ask to retry over London, and the open O02 closes.
     */
    @Test
    fun aFailureThatStartedBeforeAWidgetEntryDoesNotAskToRetry() = runTest {
        val first = CompletableDeferred<String>()
        val t = setup(http = { url, _ -> if ("51.51" in url) londonBody else first.await() })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        t.session.openStartPopup()
        t.session.beginWidgetEntry()
        assertFalse(t.session.startPopup.value)
        t.session.next()
        runCurrent()
        assertEquals(1, t.state.value.placeIndex)
        first.completeExceptionally(HttpStatusException(500))
        runCurrent()
        assertFalse(t.session.retry.value, "the earlier place's failure stays silent")

        // A load that starts after the entry still asks.
        val second = CompletableDeferred<String>()
        val u = setup(http = { url, _ -> if ("51.51" in url) londonBody else second.await() })
        u.session.beginWidgetEntry()
        u.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        second.completeExceptionally(HttpStatusException(500))
        runCurrent()
        assertTrue(u.session.retry.value)
    }

    /** S05's station reset (#2888): `applyEvent` at each load start, the gate included, and after each applied response. */
    @Test
    fun applyEventsComeWithEachLoadStartAndEachAppliedResponse() = runTest {
        var fail = false
        val t = setup(http = { url, _ -> if (fail) throw HttpStatusException(500) else if ("51.51" in url) londonBody else seoulBody })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertEquals(2, t.session.applies.value, "the load's start and its response")
        t.session.reload(WeatherSession.Sender.RESUME)
        t.session.reload(WeatherSession.Sender.REFRESH_INTERVAL)
        runCurrent()
        assertEquals(2, t.session.applies.value, "a resume within the gate and a new interval fire none")
        t.session.next()
        runCurrent()
        assertEquals(4, t.session.applies.value, "a swipe to London: its load and response")
        t.session.previous()
        runCurrent()
        assertEquals(5, t.session.applies.value, "back to the current position: the gate stops the load, the event still comes")
        fail = true
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        assertEquals(6, t.session.applies.value, "a failed load fires only its start")
    }

    @Test
    fun theRefreshTimerRestartsWithEveryLoad() = runTest {
        val t = setup(interval = "30")
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        advanceTimeBy(20 * 60_000)
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        advanceTimeBy(20 * 60_000)
        runCurrent()
        assertEquals(2, t.requests.size, "the tab tap restarted the 30-minute timer")
        advanceTimeBy(10 * 60_000 + 1)
        runCurrent()
        assertEquals(3, t.requests.size, "30 minutes after the last load")

        // A changed interval only restarts the timer.
        t.state.value = t.state.value.copy(settings = Settings(refreshInterval = "60"))
        t.session.reload(WeatherSession.Sender.REFRESH_INTERVAL)
        advanceTimeBy(59 * 60_000)
        runCurrent()
        assertEquals(3, t.requests.size)
        advanceTimeBy(60_001)
        runCurrent()
        assertEquals(4, t.requests.size)

        val manual = setup(interval = "0")
        manual.session.reload(WeatherSession.Sender.INIT)
        advanceTimeBy(24 * 60 * 60_000)
        runCurrent()
        assertEquals(1, manual.requests.size, "manual: no timer")
    }

    @Test
    fun aResponseUpdatesThePlaceThatAskedEvenAfterASwipe() = runTest {
        val seoulAnswer = CompletableDeferred<String>()
        val t = setup(photos = feed, http = { url, _ -> if ("51.51" in url) londonBody else seoulAnswer.await() })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        t.session.next()
        runCurrent()
        seoulAnswer.complete(seoulBody)
        runCurrent()
        val (here, there) = t.state.value.places
        assertEquals("회현동", here.name, "the current position takes the response's name")
        assertEquals("서울특별시 중구 회현동", here.address)
        assertEquals("KR", here.country)
        assertEquals("https://photos.test.invalid/moon-1.jpg", here.photo, "findWeatherPhoto for its sky")
        assertEquals("KMA", here.source)
        assertEquals("런던", there.name, "London keeps its own name")
        assertEquals("VC", there.source)
        assertEquals(1, t.state.value.placeIndex)
    }

    @Test
    fun theFeedGivesPhotosToPlacesWithoutOne() = runTest {
        var photos: WeatherPhotos? = null
        val requests = mutableListOf<String>()
        val state = Memory(AppState(places = listOf(current, london), placeIndex = 0, units = UnitSettings.defaults("KR")))
        val dispatcher = StandardTestDispatcher(testScheduler)
        val repository = WeatherRepository("https://server.test.invalid", null, { url, _ -> requests += url; seoulBody },
            { testScheduler.currentTime }, dispatcher, dispatcher)
        var feedLoads = 0
        val session = WeatherSession(repository, backgroundScope, state, { listOf("ko") }, { photos }, { feedLoads++ }) { 0.5 }
        session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertEquals(null, state.value.places[0].photo, "no feed yet: no photo")
        assertEquals(1, feedLoads, "a weather update without the feed loads it (`_getPhoto`)")
        photos = feed
        session.photosLoaded()
        assertEquals("https://photos.test.invalid/moon-1.jpg", state.value.places[0].photo)
        assertEquals(null, state.value.places[1].photo, "London has no weather yet")
    }

    /**
     * The repository's loading ends with the HTTP answer; parsing and conversion run after it, and the session applies
     * the response (its second `applyEvent`) last. A check that waits only for the loading to end can count that late
     * apply with its next step (PullRefreshDeviceTest, #3258 round 7): it must wait for [WeatherSession.applies].
     */
    @Test
    fun aResponseAppliesAfterTheLoadingEnds() = runTest {
        val seoul = current.copy(currentPosition = false)
        val state = Memory(AppState(places = listOf(seoul), placeIndex = 0, units = UnitSettings.defaults("KR")))
        // The repository's parsing and conversion run here, held until the test runs them.
        val conversion = object : kotlinx.coroutines.CoroutineDispatcher() {
            val queue = ArrayDeque<Runnable>()
            override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) {
                queue += block
            }
            fun runAll() {
                while (queue.isNotEmpty()) queue.removeFirst().run()
            }
        }
        val asked = mutableListOf<String>()
        val repository = WeatherRepository("https://server.test.invalid", null, { url, _ -> asked += url; seoulBody }, { testScheduler.currentTime },
            StandardTestDispatcher(testScheduler), conversion)
        val session = WeatherSession(repository, backgroundScope, state, { listOf("ko-KR") }, { null }) { 0.5 }
        session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertEquals(1, asked.size, "the request was answered")
        assertTrue(repository.loading.value.isEmpty(), "the loading has ended with the answer")
        assertEquals(1, session.applies.value, "only loadWeatherData's event: the response is not applied yet")
        // The conversion runs; the response then applies.
        repeat(10) {
            conversion.runAll()
            runCurrent()
        }
        assertFalse(session.retry.value, "the response was not refused")
        assertTrue(repository.weather.value.isNotEmpty())
        assertEquals(2, session.applies.value, "the applied response")
    }

    /** #3403: backgrounding cancels the refresh timer and suppresses background reloads so Doze failures cannot trip `retry`. */
    @Test
    fun backgroundStopsTheRefreshTimerAndSuppressesBackgroundReloads() = runTest {
        var fail = false
        val t = setup(interval = "30", http = { url, _ ->
            if (fail) throw HttpStatusException(500) else if ("51.51" in url) londonBody else seoulBody
        })
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertEquals(1, t.requests.size)

        // App moves to background while network is restricted (Doze).
        fail = true
        t.session.setForeground(false)
        advanceTimeBy(60 * 60_000)
        runCurrent()
        assertEquals(1, t.requests.size, "backgrounded timer must not fire")
        assertFalse(t.session.retry.value, "backgrounded timer must not trip retry")

        // Background-only triggers and interval changes do not fire or re-arm while backgrounded.
        t.session.reload(WeatherSession.Sender.TIMER)
        t.session.reload(WeatherSession.Sender.LOCATION_ON)
        t.session.reload(WeatherSession.Sender.REFRESH_INTERVAL)
        advanceTimeBy(60 * 60_000)
        runCurrent()
        assertEquals(1, t.requests.size, "TIMER and LOCATION_ON are suppressed in background")
        assertFalse(t.session.retry.value)

        // Returning to foreground with network restored allows gated RESUME because retry stayed false.
        fail = false
        t.session.setForeground(true)
        t.session.reload(WeatherSession.Sender.RESUME)
        runCurrent()
        assertEquals(2, t.requests.size, "RESUME runs on foreground return")
        assertFalse(t.session.retry.value)
    }

    /** #3403: returning to foreground re-arms the refresh timer even when RESUME is gated, and repeated foreground is idempotent. */
    @Test
    fun returningToForegroundRearmsTimerAndRepeatedForegroundIsIdempotent() = runTest {
        val t = setup(interval = "30")
        t.session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertEquals(1, t.requests.size)

        // Calling setForeground(true) while already foreground must not reset the running 30-minute timer.
        advanceTimeBy(10 * 60_000)
        t.session.setForeground(true)
        advanceTimeBy(20 * 60_000 + 1)
        runCurrent()
        assertEquals(2, t.requests.size, "idempotent setForeground(true) kept the existing timer deadline")

        // Background and return within the 10-minute gate: RESUME is skipped, so setForeground(true) must re-arm the timer.
        advanceTimeBy(2 * 60_000)
        t.session.setForeground(false)
        advanceTimeBy(3 * 60_000)
        t.session.setForeground(true)
        t.session.reload(WeatherSession.Sender.RESUME)
        runCurrent()
        assertEquals(2, t.requests.size, "within 10 minutes RESUME is gated")

        advanceTimeBy(29 * 60_000)
        runCurrent()
        assertEquals(2, t.requests.size, "re-armed timer counts a fresh interval from foreground return")
        advanceTimeBy(60_001)
        runCurrent()
        assertEquals(3, t.requests.size, "re-armed timer fires in foreground")
    }

    /** #3403 (CLAUDE-3408-1): an in-flight load that fails after moving to background must not leave a stale retry dialog. */
    @Test
    fun inFlightFailureAfterBackgroundingDoesNotTripRetry() = runTest {
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        var fail = true
        val t = setup(interval = "30", http = { _, _ ->
            if (fail) {
                gate.await()
                throw HttpStatusException(500)
            }
            seoulBody
        })
        t.session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        assertEquals(1, t.requests.size)

        t.session.setForeground(false)
        gate.complete(Unit)
        runCurrent()
        assertFalse(t.session.retry.value, "failure settling in background must not trip retry")

        // Returning to foreground reloads cleanly via RESUME since retry stayed false and the failed load did not stamp loadTimes.
        fail = false
        t.session.setForeground(true)
        t.session.reload(WeatherSession.Sender.RESUME)
        runCurrent()
        assertEquals(2, t.requests.size, "RESUME reloads on foreground return")
        assertFalse(t.session.retry.value)
    }

    /** #3412: WeatherSession notifies onWeatherLoadSettled(true) on success and false on failure. */
    @Test
    fun weatherLoadSettledReportsSuccessAndFailure() = runTest {
        val outcomes = mutableListOf<Boolean>()
        var fail = false
        val state = Memory(AppState(places = listOf(current, london), placeIndex = 1, units = UnitSettings.defaults("KR"),
            settings = Settings(refreshInterval = "0")))
        val dispatcher = StandardTestDispatcher(testScheduler)
        val repository = WeatherRepository("https://server.test.invalid", null, { _, _ ->
            if (fail) throw HttpStatusException(500)
            londonBody
        }, { testScheduler.currentTime }, dispatcher, dispatcher)
        val session = WeatherSession(
            repository, backgroundScope, state, { listOf("ko-KR") }, { null },
            onWeatherLoadSettled = { outcomes += it },
        )

        session.reload(WeatherSession.Sender.INIT)
        runCurrent()
        assertEquals(listOf(true), outcomes)

        fail = true
        session.reload(WeatherSession.Sender.TAB)
        runCurrent()
        assertEquals(listOf(true, false), outcomes)

        // Multi-place list refreshes (`PlacesPage` -> `refresh(place)`) must not fire onWeatherLoadSettled.
        fail = false
        assertTrue(session.refresh(london, force = true))
        fail = true
        assertFalse(session.refresh(london, force = true))
        assertEquals(listOf(true, false), outcomes)
    }
}
