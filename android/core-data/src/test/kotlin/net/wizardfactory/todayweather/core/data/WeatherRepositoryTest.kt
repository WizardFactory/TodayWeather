package net.wizardfactory.todayweather.core.data

import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.nio.file.Files
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.domain.ForecastSelector
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecast
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings

/**
 * The weather of the saved places (#2887 AC1): requests, the A01 fix, the ten-minute gate, `updateCity`'s merge (A02)
 * and place updates, failures and the cache. Responses are the AN-02 corpus captures.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class WeatherRepositoryTest {
    @Test fun rejectedSupplementDoesNotQualifyAsAReplacement() {
        val now = java.time.Instant.parse("2026-12-14T00:00:00Z").toEpochMilli()
        val scope = ForecastSelectionScope("Paris", "FR", "1", "fr-FR", "airnow", WeatherRequests.VERSION, "live")
        val air = SelectionTarget(SelectionProduct.AIR, 48.85, 2.35, "fr-FR", "", "1")
        val pollen = air.copy(product = SelectionProduct.POLLEN)
        val airPayload = Json.parseToJsonElement("""
            {"source":"openweather","attribution":"OpenWeather","retrievedAt":"2026-12-14T00:00:00Z",
             "rows":[{"at":"2026-12-14T02:00:00Z","indexes":{"owm":4},"pollutants":{"pm25":20}}]}
        """.trimIndent()).jsonObject
        val pollenPayload = Json.parseToJsonElement("""
            {"source":"google","attribution":"Google Maps","region":"FR","retrievedAt":"2026-12-14T00:00:00Z",
             "days":[{"dateUtc":"2026-12-14","plants":[{"code":"BIRCH","index":4}]}]}
        """.trimIndent()).jsonObject
        assertTrue(ForecastPresentation.canReplace(airPayload, air, scope, now + 3_599_999))
        assertFalse(ForecastPresentation.canReplace(airPayload, air, scope, now + 3_600_000))
        assertTrue(ForecastPresentation.canReplace(pollenPayload, pollen, scope, now))
        val foreign = JsonObject(pollenPayload + ("region" to JsonPrimitive("ES")))
        assertFalse(ForecastPresentation.canReplace(foreign, pollen, scope, now))
    }

    private val corpus = File(javaClass.getResource("/corpus")!!.toURI())
    private val seoulBody = File(corpus, "inputs/kma-seoul.json").readText()
    private val londonBody = File(corpus, "inputs/vc-london.json").readText()
    private val units = UnitSettings.defaults("KR")
    private val seoul = Place(currentPosition = false, disable = false, name = "서울", address = "대한민국 서울특별시 중구", location = Location(37.5665, 126.978))
    private val london = Place(currentPosition = false, disable = false, name = "런던", address = "영국 런던", location = Location(51.51, -0.13))
    private var now = 1_000_000L

    @Test
    fun matchingWidgetPublicationClearsOnlyItsFailedTarget() = runTest {
        val tags = listOf("ko-KR")
        val language = WeatherRequests.acceptLanguage(tags)
        val current = seoul.copy(currentPosition = true)
        var body = "{"
        var starts = 0
        val repository = repository({ _, _ -> starts++; body })
        fun status(place: Place) = repository.presentationLoad(place, units, language)

        assertIs<LoadResult.Failed>(repository.load(current, units, tags, force = true))
        assertIs<LoadResult.Failed>(repository.load(seoul, units, tags, force = true))
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status(current))
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status(seoul))
        body = seoulBody
        val previousRevision = repository.presentationChanges.value
        val widget = assertIs<LoadResult.Loaded>(repository.loadFromWidget(seoul, units, tags) { true })
        assertEquals(WeatherRepository.key(seoul), widget.entry.selectionEvidence?.placeId)
        assertEquals(WeatherRepository.PresentationLoad.PUBLISHED, status(seoul))
        assertTrue(repository.presentationChanges.value > previousRevision)
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status(current))
        assertIs<LoadResult.Skipped>(repository.load(seoul, units, tags, force = false))
        assertEquals(3, starts)
        body = "{"
        assertIs<LoadResult.Failed>(repository.load(seoul, units, tags, force = true))
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status(seoul))
    }

    @Test
    fun exactCurrentWidgetCanRecoverButAnOlderWidgetCannotSettleANewerFailure() = runTest {
        val tags = listOf("ko-KR")
        val language = WeatherRequests.acceptLanguage(tags)
        val current = seoul.copy(currentPosition = true, location = Location(37.56, 126.98))
        val widgetReply = CompletableDeferred<String>()
        var starts = 0
        val repository = repository({ _, _ ->
            when (starts++) {
                1 -> widgetReply.await()
                3 -> seoulBody
                else -> "{"
            }
        })
        fun status() = repository.presentationLoad(current, units, language)

        assertIs<LoadResult.Failed>(repository.load(current, units, tags, force = true))
        val oldWidget = async { repository.loadFromWidget(current, units, tags) { true } }
        runCurrent()
        assertEquals(2, starts)
        assertIs<LoadResult.Failed>(repository.load(current, units, tags, force = true))
        widgetReply.complete(seoulBody)
        assertIs<LoadResult.Superseded>(oldWidget.await())
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status())

        val widget = assertIs<LoadResult.Loaded>(repository.loadFromWidget(current, units, tags) { true })
        assertEquals("current", widget.entry.selectionEvidence?.placeId)
        assertEquals(WeatherRepository.PresentationLoad.PUBLISHED, status())
        assertIs<LoadResult.Skipped>(repository.load(current, units, tags, force = false))
        assertEquals(4, starts)
    }

    @Test
    fun movingWidgetTargetAndDifferentSettingsDoNotClearFailure() = runTest {
        val tags = listOf("ko-KR")
        val language = WeatherRequests.acceptLanguage(tags)
        val current = seoul.copy(currentPosition = true, location = Location(37.55, 126.97))
        var body = "{"
        val repository = repository({ _, _ -> body })
        assertIs<LoadResult.Failed>(repository.load(current, units, tags, force = true))
        assertIs<LoadResult.Failed>(repository.loadFromWidget(current, units, tags) { true })
        body = seoulBody
        assertIs<LoadResult.Loaded>(repository.loadFromWidget(current, units, tags) { true })
        assertEquals(WeatherRepository.PresentationLoad.FAILED, repository.presentationLoad(current, units, language))
        now += 3_600_001L
        body = "{"
        assertIs<LoadResult.Failed>(repository.load(seoul, units, tags, force = true))
        body = seoulBody
        assertIs<LoadResult.Loaded>(repository.loadFromWidget(seoul, units, listOf("en-KR")) { true })
        assertEquals(WeatherRepository.PresentationLoad.FAILED, repository.presentationLoad(seoul, units, language))
    }

    @Test
    fun presentationKeepsFailureUntilTheRetryPublishes() = runTest {
        val replies = List(3) { CompletableDeferred<String>() }
        var starts = 0
        val tags = listOf("ko-KR")
        val repository = repository({ _, _ -> replies[starts++].await() })
        fun status() = repository.presentationLoad(seoul, units, WeatherRequests.acceptLanguage(tags))

        assertEquals(WeatherRepository.PresentationLoad.UNDECIDED, status())
        val first = async { repository.load(seoul, units, tags, force = true) }
        runCurrent()
        assertEquals(WeatherRepository.PresentationLoad.RUNNING, status())
        replies[0].complete("{")
        assertIs<LoadResult.Failed>(first.await())
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status())

        val retry = async { repository.load(seoul, units, tags, force = true) }
        runCurrent()
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status())
        replies[1].complete("{")
        assertIs<LoadResult.Failed>(retry.await())
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status())

        val recovery = async { repository.load(seoul, units, tags, force = true) }
        runCurrent()
        assertEquals(WeatherRepository.PresentationLoad.FAILED, status())
        replies[2].complete(seoulBody)
        assertIs<LoadResult.Loaded>(recovery.await())
        assertEquals(WeatherRepository.PresentationLoad.PUBLISHED, status())
        assertEquals(3, starts)
    }

    @Test
    fun parisSelectionAcrossProductBoundaries() = runTest {
        now = 1_794_614_410_000
        val place = london.copy(name = "Paris", address = "Paris", country = "FR", location = Location(48.85, 2.35))
        val weather = """
            {"source":"VC","country":"FR","location":{"lat":48.85,"long":2.35},"timezone":{"timezoneId":"Europe/Paris"},
             "units":{"temperatureUnit":"C","airUnit":"airkorea"},"pubDate":{"VC":"2026-11-14T00:00:00.000Z"},
             "thisTime":[{},{"date":"20261114","time":1}],"hourly":[],"daily":[],"airForecastAvailable":true,"pollenForecastAvailable":true}
        """
        val warning = """
            {"location":{"lat":48.851,"lon":2.351,"country":"FR"},"checkedAt":"2026-11-14T00:00:10.000Z",
             "sources":[{"issuer":"meteo-france","state":"current","asOf":"2026-11-14T00:00:00.000Z","freshUntil":"2026-11-14T00:05:10.000Z"}],
             "warnings":[{"issuer":"meteo-france","event":"Orages","id":"now","area":{"type":"department","code":"75"},"eventCode":"3",
               "severity":"Jaune","effectiveAt":"2026-11-14T00:00:00.000Z","onsetAt":"2026-11-14T00:00:00.000Z","expiresAt":"2026-11-14T00:03:00.000Z"},
              {"issuer":"meteo-france","event":"Orages","id":"next","area":{"type":"department","code":"75"},"eventCode":"3",
               "severity":"Rouge","effectiveAt":"2026-11-14T00:00:00.000Z","onsetAt":"2026-11-14T00:03:00.000Z","expiresAt":"2026-11-14T02:00:00.000Z"}]}
        """
        val air = """
            {"source":"google","attribution":"Source: Includes air quality data from Google","retrievedAt":"2026-11-14T00:00:10.000Z",
             "rows":[{"at":"2026-11-14T00:00:00.000Z","pollutants":{"pm25":2},"indexes":{"uaqi":70}},
                     {"at":"2026-11-14T01:00:00.000Z","pollutants":{"pm25":40},"indexes":{"uaqi":26}},
                     {"at":"2026-11-14T02:00:00.000Z","pollutants":{"pm25":41},"indexes":{"uaqi":25}}]}
        """
        val pollen = """
            {"source":"google","attribution":"Google Maps","region":"FR","retrievedAt":"2026-11-14T00:00:10.000Z",
             "days":[{"dateUtc":"2026-11-15","plants":[{"code":"OAK","index":4}],"types":[]}]}
        """
        val calls = mutableListOf<String>()
        val repo = repository({ url, _ ->
            calls += url
            when {
                url.endsWith("warnings") -> warning
                url.endsWith("air-forecast") -> air
                url.endsWith("pollen-forecast") -> pollen
                else -> weather
            }
        })
        val pending = ForecastSelectionScope(WeatherRepository.key(place), "FR", "pending", "fr",
            units.airUnit, WeatherRequests.VERSION, "live")
        val targets = SelectionProduct.entries.map {
            val point = if (it == SelectionProduct.WARNINGS) Location(48.851, 2.351) else place.location!!
            SelectionTarget(it, point.lat, point.long, "fr", "", it.name)
        }
        val products = SelectionProducts()
        products.enter(pending, targets)
        val w = assertNotNull(products.dispatch(SelectionProduct.WARNINGS))
        val district = place.copy(location = Location(48.851, 2.351))
        val warnings = assertNotNull(repo.coordinateWarnings(district, listOf("fr")))
        assertTrue(products.accept(w, warnings, now))
        val before = ForecastSelector.select(pending, products.input(pending, now), now)
        assertEquals("warnings", before.rows.single().action)
        assertEquals(0, before.additionalWarningCount)
        assertEquals("next", before.vigilance?.upgrades?.single()?.next?.id)
        val loaded = assertIs<LoadResult.Loaded>(repo.load(place, units, listOf("fr"), true))
        val evidence = assertNotNull(loaded.entry.selectionEvidence)
        val live = pending.copy(generation = evidence.generation)
        products.resolve(live, targets)
        val a = assertNotNull(products.dispatch(SelectionProduct.AIR))
        val p = assertNotNull(products.dispatch(SelectionProduct.POLLEN))
        val decodedAir = assertNotNull(repo.coordinateAirForecast(loaded, listOf("fr")))
        val decodedPollen = assertNotNull(repo.coordinatePollenForecast(loaded, listOf("fr")))
        assertTrue(products.accept(p, decodedPollen, now, null))
        assertTrue(products.accept(a, decodedAir, now))
        val failed = live.copy(status = "failed")
        products.resolve(failed, targets)
        fun select(at: Long) = ForecastSelector.select(failed, products.input(failed, at, evidence), at)
        val onset = select(now).supportingFacts.single { it.kind == "onset" }
        assertEquals("Source: Includes air quality data from Google", onset.attribution)
        assertEquals("now", select(now + 169_999).vigilance?.lead?.id)
        assertEquals("next", select(now + 170_000).vigilance?.lead?.id)
        assertNull(select(now + 300_000).vigilance)
        val midnight = now + 86_390_000
        assertEquals(midnight, select(midnight - 1).nextChangeMs)
        assertEquals(listOf("pollen"), select(midnight).rows.map { it.topic })
        assertTrue(select(midnight + 10_000).rows.isEmpty())
        assertEquals(4, calls.size)
    }

    @Test
    fun selectionRecoversAtTheSamePlace() {
        val base = ForecastSelectionScope("paris", "FR", "1", "fr", "airnow", WeatherRequests.VERSION, "live")
        val targets = SelectionProduct.entries.map { SelectionTarget(it, 48.85, 2.35, "fr", "", it.name) }
        val visit = SelectionProducts()
        visit.enter(base.copy(country = "KR"), targets)
        assertNull(visit.dispatch(SelectionProduct.WARNINGS))
        visit.enter(base.copy(country = null), targets)
        val unresolved = assertNotNull(visit.dispatch(SelectionProduct.WARNINGS))
        visit.resolve(base, targets)
        assertFalse(visit.empty(unresolved))
        val pending = assertNotNull(visit.dispatch(SelectionProduct.WARNINGS))
        visit.resolve(base.copy(generation = "2", status = "failed"), targets)
        assertEquals("2", visit.dispatch(SelectionProduct.AIR)?.scope?.generation)
        assertTrue(visit.empty(pending))
        val stale = assertNotNull(visit.dispatch(SelectionProduct.WARNINGS))
        visit.resolve(base.copy(status = "offline"), emptyList())
        visit.resolve(base, targets)
        assertFalse(visit.empty(stale))
        for (inactive in listOf("cache", "offline", "unavailable")) {
            for (status in listOf("live", "failed")) {
                val products = SelectionProducts()
                products.enter(base.copy(status = inactive), emptyList())
                products.resolve(base.copy(status = status), targets)
                for (target in targets) assertNotNull(products.dispatch(target.product))
            }
        }
    }

    @Test
    fun independentSelectionReceiptsAcrossWeatherVisits() = runTest {
        now = 1_794_614_400_000
        val calls = mutableListOf<String>()
        val weather = JsonObject(Json.parseToJsonElement(londonBody).jsonObject + mapOf(
            "airForecastAvailable" to JsonPrimitive(true), "pollenForecastAvailable" to JsonPrimitive(true),
        )).toString()
        val warning = """
            {"location":{"lat":51.5,"lon":-0.1,"country":"GB"},"checkedAt":"2026-11-14T00:00:00.000Z",
             "sources":[{"issuer":"test","state":"current","asOf":"2026-11-14T00:00:00.000Z","freshUntil":"2026-11-14T00:05:00.000Z"}],
             "warnings":[{"issuer":"test","event":"Wind","id":"bulletin","effectiveAt":"2026-11-14T00:00:00.000Z","expiresAt":"2026-11-14T02:00:00.000Z"}]}
        """
        val air = """
            {"source":"google","attribution":"Google","retrievedAt":"2026-11-14T00:00:00.000Z",
             "rows":[{"at":"2026-11-14T00:00:00.000Z","pollutants":{"pm25":2},"indexes":{"uaqi":70}},
                     {"at":"2026-11-14T01:00:00.000Z","pollutants":{"pm25":40},"indexes":{"uaqi":26}}]}
        """
        val pollen = """
            {"source":"google","attribution":"Google Maps","region":"GB","retrievedAt":"2026-11-14T00:00:00.000Z",
             "days":[{"dateUtc":"2026-11-14","plants":[{"code":"OAK","index":4}],"types":[]}]}
        """
        val repo = repository({ url, _ ->
            calls += url
            when {
                url.endsWith("warnings") -> warning
                url.endsWith("air-forecast") -> air
                url.endsWith("pollen-forecast") -> pollen
                else -> weather
            }
        })
        val scope = ForecastSelectionScope(WeatherRepository.key(london), "GB", "pending", "en",
            units.airUnit, WeatherRequests.VERSION, "live")
        val targets = SelectionProduct.entries.map {
            val point = if (it == SelectionProduct.WARNINGS) Location(51.5, -0.1) else london.location!!
            SelectionTarget(it, point.lat, point.long, "en", "", it.name)
        }
        val products = SelectionProducts()
        products.enter(scope, targets)
        val tickets = targets.associate { it.product to assertNotNull(products.dispatch(it.product)) }
        val w = tickets.getValue(SelectionProduct.WARNINGS)
        val warningReply = assertNotNull(repo.coordinateWarnings(london.copy(location = Location(51.5, -0.1)), listOf("en")))
        assertTrue(products.accept(w, warningReply, now))
        assertFalse(products.accept(w, warningReply, now))
        assertEquals("bulletin", ForecastSelector.select(scope, products.input(scope, now), now).rows.single().id)
        val loaded = assertIs<LoadResult.Loaded>(repo.load(london, units, listOf("en"), true))
        val a = tickets.getValue(SelectionProduct.AIR)
        val p = tickets.getValue(SelectionProduct.POLLEN)
        val decodedAir = assertNotNull(repo.coordinateAirForecast(loaded, listOf("en")))
        val decodedPollen = assertNotNull(repo.coordinatePollenForecast(loaded, listOf("en")))
        assertEquals(1, decodedAir.rows.size)
        assertFalse(products.accept(p, decodedAir, now))
        assertTrue(products.accept(p, decodedPollen, now, null))
        assertTrue(products.accept(a, decodedAir, now))
        assertEquals(1, products.input(scope, now).facts.size)
        val evidence = assertNotNull(loaded.entry.selectionEvidence)
        val live = scope.copy(generation = evidence.generation)
        fun selected(at: Long, s: ForecastSelectionScope = live) =
            products.input(s, at, evidence).facts.filter { it.source in setOf("google", "test") && it.kind != "observation" }
        assertEquals(4, selected(now).size)
        assertEquals(4, selected(now, live.copy(status = "failed")).size)
        assertTrue(selected(now, live.copy(status = "offline")).isEmpty())
        assertTrue(selected(now, live.copy(country = "FR")).isEmpty())
        assertTrue(selected(now, live.copy(language = "de")).isEmpty())
        val late = assertNotNull(products.dispatch(SelectionProduct.AIR))
        products.enter(live.copy(placeId = "elsewhere"), targets)
        assertFalse(products.accept(late, decodedAir, now))
        for (changed in listOf(targets.map { it.copy(lon = it.lon + 0.001) }, targets.map { it.copy(units = "mph") },
            targets.map { it.copy(key = "other") })) {
            products.enter(live, changed)
            for (ticket in tickets.values) assertFalse(products.reuse(ticket, now))
        }
        products.enter(live, targets)
        assertFalse(products.reuse(late, now))
        for (ticket in tickets.values) assertTrue(products.reuse(ticket, now + 59_999))
        assertEquals(4, selected(now + 60_000).size)
        assertTrue(selected(now + 299_999).any { it.id == "bulletin" })
        assertFalse(selected(now + 300_000).any { it.id == "bulletin" })
        assertTrue(selected(now + 3_599_999).any { it.topic == "aqi" })
        assertFalse(selected(now + 3_600_000).any { it.topic == "aqi" })
        val older = assertNotNull(products.dispatch(SelectionProduct.POLLEN))
        val newer = assertNotNull(products.dispatch(SelectionProduct.POLLEN))
        assertFalse(products.accept(older, decodedPollen, now, null))
        assertTrue(products.empty(newer))
        assertFalse(products.accept(older, decodedPollen, now, null))
        products.enter(live, targets)
        assertFalse(products.reuse(p, now))
        assertEquals(4, calls.size)
    }

    private fun converted(body: String) = WeatherConverter.convert(Json.parseToJsonElement(body))!!

    private fun currentOf(entry: WeatherEntry?) = entry!!.weather["currentWeather"]!!.jsonObject

    private fun TestScope.repository(http: HttpGet, cache: File? = null, isOnline: () -> Boolean = { true }) =
        WeatherRepository("https://server.test.invalid", cache, http, { now }, compute = StandardTestDispatcher(testScheduler), isOnline = isOnline)

    @Test
    fun rankedPairSurvivesCacheAndTracksValidity() = runTest {
        val dir = Files.createTempDirectory("ranked-cache").toFile()
        try {
            val body = Json.parseToJsonElement(seoulBody).jsonObject
            val start = 1_794_614_400L
            now = start * 1000
            val warning = "수원시 대설경보"
            val range = "최고 9℃, 최저 3℃"
            fun meta(kind: String, id: String) = JsonObject(mapOf(
                "kind" to JsonPrimitive(kind), "id" to JsonPrimitive(id),
                "validFrom" to JsonPrimitive(start), "expiresAt" to JsonPrimitive(start + 60),
            ))
            val current = body.getValue("current").jsonObject + mapOf(
                "summaryWeather" to JsonPrimitive("흐림"),
                "summary1st" to JsonPrimitive(warning), "summary2nd" to JsonPrimitive(range),
                "summary1stMeta" to meta("warning", "kr:20261114:snow:heavy"),
                "summary2ndMeta" to meta("range", "kr:20261114:range"),
            )
            val ranked = JsonObject(body + ("current" to JsonObject(current))).toString()
            val degraded = JsonObject(body + ("current" to JsonObject(
                body.getValue("current").jsonObject + ("summaryWeather" to JsonPrimitive("흐림")),
            ))).toString()
            val live = repository({ _, _ -> if (now == start * 1000) ranked else degraded }, dir)
            assertIs<LoadResult.Loaded>(live.load(seoul, units, listOf("ko"), true))
            val restored = repository({ _, _ -> error("offline") }, dir)
            val request = WeatherRepository.summaryRequest(seoul, units, listOf("ko"))
            val entries = listOf(live.cached(seoul), restored.cached(seoul))
            // Check every outcome even when the pre-feature implementation fails.
            val actual = entries.map { entry ->
                val matching = cityRecord(seoul, entry, request)
                val mismatch = cityRecord(seoul, entry, WeatherRepository.summaryRequest(seoul, units, listOf("en")))
                val screens = ForecastType.entries.map { type ->
                    val scope = ForecastScope(type, ChartMetrics(375.0, 667.0), false, false, YesterdayText("", ""), false)
                    scope.apply(matching, false, start * 1000)
                    val shown = listOf(scope.summary, scope.summaryExpiresAt)
                    scope.apply(matching, false, (start + 60) * 1000)
                    shown + scope.summary
                }
                listOf(entry?.summaryRequest, matching["currentWeather"]!!.jsonObject["summary2nd"], screens,
                    mismatch["currentWeather"]!!.jsonObject["summary1st"], mismatch["currentWeather"]!!.jsonObject["summary2ndMeta"],
                    mismatch["currentWeather"]!!.jsonObject["summaryWeather"])
            }
            val expectedScreen = listOf(JsonPrimitive(warning), (start + 60) * 1000, JsonPrimitive("흐림"))
            val expected = listOf(request, JsonPrimitive(range), List(2) { expectedScreen }, null, null, JsonPrimitive("흐림"))
            assertEquals(List(2) { expected }, actual)
            for (entry in entries) {
                assertEquals(JsonPrimitive("KR"), cityRecord(seoul, entry, request)["country"])
                val foreign = cityRecord(seoul.copy(country = "GB"), entry, request)
                assertEquals(JsonPrimitive("GB"), foreign["country"])
                assertTrue(RankedForecast.keys.none { it in foreign.getValue("currentWeather").jsonObject })
                for ((place, key) in listOf(
                    seoul to null, seoul to WeatherRepository.summaryRequest(seoul, units.copy(temperatureUnit = "F"), listOf("ko")),
                    london to WeatherRepository.summaryRequest(london, units, listOf("ko")),
                )) {
                    val mismatch = cityRecord(place, entry, key).getValue("currentWeather").jsonObject
                    assertTrue(RankedForecast.keys.none { it in mismatch })
                    assertEquals(JsonPrimitive("흐림"), mismatch["summaryWeather"])
                }
            }
            val inherited = WeatherRepository.merge(entries.first()?.weather, JsonObject(emptyMap())).getValue("currentWeather").jsonObject
            assertTrue(RankedForecast.keys.none { it in inherited })
            assertEquals(JsonPrimitive("흐림"), inherited["summaryWeather"])
            now += 60_000
            assertIs<LoadResult.Skipped>(live.load(seoul, units, listOf("ko"), false))
            now += 540_001
            assertIs<LoadResult.Loaded>(live.load(seoul, units, listOf("ko"), false))
            val cold = repository({ _, _ -> error("offline") }, dir)
            for (entry in listOf(live.cached(seoul), cold.cached(seoul))) {
                assertNull(entry?.summaryRequest)
                val refreshed = currentOf(entry)
                assertTrue(RankedForecast.keys.none { it in refreshed })
                assertEquals(JsonPrimitive("흐림"), refreshed["summaryWeather"])
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun normalizedCurrentPositionKeepsRankedRows() = runTest {
        checkNormalizedSummary(currentPosition = true, ranked = true)
    }

    @Test
    fun normalizedSavedPlaceKeepsRankedRows() = runTest {
        checkNormalizedSummary(currentPosition = false, ranked = true)
    }

    @Test
    fun normalizedCurrentPositionKeepsDatedSummary() = runTest {
        checkNormalizedSummary(currentPosition = true, ranked = false)
    }

    @Test
    fun normalizedSavedPlaceKeepsDatedSummary() = runTest {
        checkNormalizedSummary(currentPosition = false, ranked = false)
    }

    private suspend fun TestScope.checkNormalizedSummary(currentPosition: Boolean, ranked: Boolean) {
        val dir = Files.createTempDirectory("normalized-summary").toFile()
        try {
            val place = seoul.copy(currentPosition = currentPosition,
                location = if (currentPosition) Location(37.55874, 126.97732) else null)
            val normalized = Location(37.56, 126.98)
            val body = Json.parseToJsonElement(seoulBody).jsonObject
            val start = 1_794_614_400L
            now = start * 1000
            fun meta(kind: String, id: String) = JsonObject(mapOf(
                "kind" to JsonPrimitive(kind), "id" to JsonPrimitive(id),
                "validFrom" to JsonPrimitive(start), "expiresAt" to JsonPrimitive(start + 60),
            ))
            val prose = if (ranked) mapOf(
                "summary1st" to JsonPrimitive("15시부터 비"), "summary2nd" to JsonPrimitive("최고 9℃, 최저 3℃"),
                "summary1stMeta" to meta("weather", "kr:20261114:rain:start-202611141500"),
                "summary2ndMeta" to meta("range", "kr:20261114:range"),
            ) else mapOf("summary" to JsonPrimitive("입동"), "summaryForDate" to JsonPrimitive("2026-11-14"))
            val current = JsonObject(body.getValue("current").jsonObject + prose + mapOf(
                "summaryWeather" to JsonPrimitive("흐림"), "summaryAir" to JsonPrimitive("대기상태가 좋아요"),
            ))
            val response = JsonObject(body + mapOf(
                "current" to current, "location" to JsonObject(mapOf(
                    "lat" to JsonPrimitive(normalized.lat), "long" to JsonPrimitive(normalized.long),
                )),
            )).toString()
            val attempts = mutableListOf<String>()
            val live = repository({ url, _ -> attempts.add(url); response }, dir)
            val updated = assertIs<LoadResult.Loaded>(live.load(place, units, listOf("ko"), false)).place
            val expectedPath = if (currentPosition) "/coord/37.55874,126.97732" else "/kma/addr/"
            assertTrue(attempts.single().contains(expectedPath))
            assertEquals(normalized, updated.location)
            val request = assertNotNull(WeatherRepository.summaryRequest(updated, units, listOf("ko")))
            assertNotEquals(WeatherRepository.summaryRequest(place, units, listOf("ko")), request)
            val offline = repository({ _, _ -> error("cache restore must not fetch") }, dir)
            val memory = assertNotNull(live.cached(updated))
            val disk = assertNotNull(offline.cached(updated))
            val moved = updated.copy(location = Location(37.27, 127.01))
            val keys = if (ranked) RankedForecast.keys else setOf("summary")
            val entries = listOf(memory, disk)
            // Assert both cache reads in the same failure report.
            val actual = entries.map { entry ->
                entry.summaryRequest to cityRecord(updated, entry, request).getValue("currentWeather").jsonObject.filterKeys { it in keys }
            }
            assertEquals(List(2) { request to prose.filterKeys { it in keys } }, actual, "memory and disk use the normalized identity")
            val mismatches = listOf(
                moved to WeatherRepository.summaryRequest(moved, units, listOf("ko")),
                updated to WeatherRepository.summaryRequest(updated, units.copy(temperatureUnit = "F"), listOf("ko")),
                updated to WeatherRepository.summaryRequest(updated, units, listOf("en")),
            )
            for (entry in entries) {
                for ((selection, token) in mismatches) {
                    val stripped = cityRecord(selection, entry, token).getValue("currentWeather").jsonObject
                    assertTrue(keys.none { it in stripped })
                    assertEquals(JsonPrimitive("흐림"), stripped["summaryWeather"])
                    assertEquals(JsonPrimitive("대기상태가 좋아요"), stripped["summaryAir"])
                }
            }
            assertEquals(1, attempts.size, "normalization and cache reads send no additional requests")
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun datedSummaryKeepsItsRequestWhenReopeningOffline() = runTest {
        val dir = Files.createTempDirectory("summary-cache").toFile()
        try {
            val body = Json.parseToJsonElement(seoulBody).jsonObject
            val current = body.getValue("current").jsonObject + mapOf(
                "summary" to JsonPrimitive("calendar"), "summaryForDate" to JsonPrimitive("2026-02-04"))
            val marked = JsonObject(body + ("current" to JsonObject(current))).toString()
            val place = seoul.copy(country = "KR")
            val live = repository({ _, _ -> marked }, dir)
            assertIs<LoadResult.Loaded>(live.load(place, units, listOf("ko"), true))
            val cached = repository({ _, _ -> error("offline") }, dir).cached(place)
            fun summary(p: Place, u: UnitSettings, lang: String) = cityRecord(p, cached,
                WeatherRepository.summaryRequest(p, u, listOf(lang)))["currentWeather"]!!.jsonObject["summary"]
            assertEquals(JsonPrimitive("calendar"), summary(place, units, "ko"))
            assertNull(summary(place, units, "en"))
            assertNull(summary(place, units.copy(temperatureUnit = "F"), "ko"))
            assertNull(summary(london, units, "ko"))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun storesTheProviderTimeZoneWithItsPlaceCache() = runTest {
        val dir = Files.createTempDirectory("place-clock").toFile()
        try {
            val repo = repository({ _, _ -> londonBody }, dir)
            assertIs<LoadResult.Loaded>(repo.load(london, units, emptyList(), true))
            val disk = Json.parseToJsonElement(dir.listFiles()!!.single().readText()).jsonObject
            assertEquals("Europe/London", disk["timeZoneId"]?.jsonPrimitive?.content)
            fun offline() = repository({ _, _ -> error("offline") }, dir)
            assertEquals("Europe/London", offline().cachedForWidget(london)?.timeZoneId)
            val cacheFile = dir.listFiles()!!.single()
            cacheFile.writeText(JsonObject(disk - "timeZoneId").toString())
            assertNull(offline().cachedForWidget(london)?.timeZoneId)
            val bad = londonBody.replace("Europe/London", "Missing/City")
            val invalid = repository({ _, _ -> bad }, dir)
            assertIs<LoadResult.Loaded>(invalid.load(london, units, emptyList(), true))
            assertNull(offline().cachedForWidget(london)?.timeZoneId)
            assertIs<LoadResult.Loaded>(repository({ _, _ -> seoulBody }, dir).load(seoul, units, emptyList(), true))
            assertEquals("Asia/Seoul", offline().cachedForWidget(seoul)?.timeZoneId)
            val korean = dir.listFiles()!!.single { it != cacheFile }
            val legacy = Json.parseToJsonElement(korean.readText()).jsonObject - "timeZoneId"
            korean.writeText(JsonObject(legacy).toString())
            assertEquals("Asia/Seoul", offline().cachedForWidget(seoul)?.timeZoneId)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun readsCoordinateAirForecastThroughLiveWeatherWithoutPersistingIt() = runTest {
        val dir = Files.createTempDirectory("coordinate-air").toFile()
        try {
            now = 1_800_000_000_000
            val requests = mutableListOf<String>()
            val liveBody = JsonObject(Json.parseToJsonElement(londonBody).jsonObject +
                ("airForecastAvailable" to kotlinx.serialization.json.JsonPrimitive(true))).toString()
            val repo = repository({ url, _ ->
                requests += url
                if (!url.endsWith("/air-forecast")) liveBody
                else """{
                    "source":"google", "attribution":"Source: Includes air quality data from Google",
                    "retrievedAt":"2027-01-15T08:00:00.000Z",
                    "rows":[{"at":"2027-01-15T08:00:00.000Z","pollutants":{"pm25":0},"indexes":{"uaqi":85}},
                            {"at":"2027-01-15T09:00:00.000Z","pollutants":{"pm25":0},"indexes":{"uaqi":80}}]
                }"""
            }, dir)
            val loaded = assertIs<LoadResult.Loaded>(repo.load(london, units, listOf("en"), true))
            val air = repo.coordinateAirForecast(loaded, listOf("en"))
            assertEquals("google", air?.source)
            assertEquals("Europe/London", air?.timeZoneId)
            assertEquals(2, (air?.selectionPayload?.get("rows") as? kotlinx.serialization.json.JsonArray)?.size)
            assertEquals(0, air?.rows?.single()?.jsonObject?.get("pollutants")?.jsonObject?.get("pm25")?.jsonPrimitive?.int)
            assertTrue(requests.last().endsWith("/weather/v000903/coord/51.51,-0.13/air-forecast"))
            assertFalse(dir.listFiles()!!.single().readText().contains("airForecastAvailable"))
            assertFalse(dir.listFiles()!!.single().readText().contains("retrievedAt"))
            now += 3_600_000
            assertNull(repo.coordinateAirForecast(loaded, listOf("en")))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun readsUnroundedPollenDateAndOptionalIndexFromLiveWeather() = runTest {
        val dir = Files.createTempDirectory("coordinate-pollen").toFile()
        try {
            now = 1_800_000_000_000
            val requests = mutableListOf<String>()
            val liveBody = JsonObject(Json.parseToJsonElement(londonBody).jsonObject +
                ("pollenForecastAvailable" to kotlinx.serialization.json.JsonPrimitive(true))).toString()
            val repo = repository({ url, _ ->
                requests += url
                if (!url.endsWith("/pollen-forecast")) liveBody
                else """{
                    "source":"google", "attribution":"Google Maps", "region":"GB", "retrievedAt":"2027-01-15T08:00:00.000Z",
                    "days":[{"dateUtc":"2027-01-15","plants":[{"code":"BIRCH"},{"code":"OAK","index":0}],"types":[]}]
                }"""
            }, dir)
            val loaded = assertIs<LoadResult.Loaded>(repo.load(london, units, listOf("ko"), true))
            val pollen = repo.coordinatePollenForecast(loaded, listOf("ko"))
            assertEquals("google", pollen?.source)
            assertEquals("GB", pollen?.region)
            assertNotNull(pollen?.selectionPayload?.get("retrievedAt"))
            val day = pollen?.days?.single()?.jsonObject
            assertEquals("2027-01-15", day?.get("dateUtc")?.jsonPrimitive?.content)
            val plants = day?.get("plants")?.jsonArray
            assertNull(plants?.get(0)?.jsonObject?.get("index"))
            assertEquals(0, plants?.get(1)?.jsonObject?.get("index")?.jsonPrimitive?.int)
            assertTrue(requests.last().endsWith("/weather/v000903/coord/51.51,-0.13/pollen-forecast"))
            assertFalse(dir.listFiles()!!.single().readText().contains("pollenForecastAvailable"))
            now += 86_400_000
            assertNull(repo.coordinatePollenForecast(loaded, listOf("ko")))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun readsCamsEuropeLocalCivilDayPollenAndRejectsUnknownSource() = runTest {
        val dir = Files.createTempDirectory("coordinate-pollen-cams").toFile()
        try {
            now = 1_800_000_000_000
            val liveBody = JsonObject(Json.parseToJsonElement(londonBody).jsonObject +
                ("pollenForecastAvailable" to kotlinx.serialization.json.JsonPrimitive(true))).toString()
            var mode = "cams"
            val repo = repository({ url, _ ->
                if (!url.endsWith("/pollen-forecast")) liveBody
                else if (mode == "cams") """{
                    "source":"cams_europe",
                    "attribution":"Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)",
                    "region":"GB",
                    "timeZone":"Europe/London",
                    "unit":"grains/m3",
                    "aggregation":"daily-max",
                    "referenceTime":"2027-01-15T00:00:00.000Z",
                    "retrievedAt":"2027-01-15T08:00:00.000Z",
                    "days":[{"dateLocal":"2027-01-15","hours":24,"plants":[{"code":"GRASS","concentration":0.0},{"code":"ALDER"}],"types":[]}]
                }"""
                else """{
                    "source":"unknown", "attribution":"X", "region":"GB", "retrievedAt":"2027-01-15T08:00:00.000Z",
                    "days":[{"dateLocal":"2027-01-15","hours":24,"plants":[{"code":"GRASS"}],"types":[]}]
                }"""
            }, dir)
            val loaded = assertIs<LoadResult.Loaded>(repo.load(london, units, listOf("en"), true))
            val pollen = repo.coordinatePollenForecast(loaded, listOf("en"))
            assertEquals("cams_europe", pollen?.source)
            assertEquals("Europe/London", pollen?.timeZone)
            assertEquals("grains/m3", pollen?.unit)
            assertEquals("daily-max", pollen?.aggregation)
            val day = pollen?.days?.single()?.jsonObject
            assertEquals("2027-01-15", day?.get("dateLocal")?.jsonPrimitive?.content)
            assertEquals(24, day?.get("hours")?.jsonPrimitive?.int)
            val plants = day?.get("plants")?.jsonArray
            assertEquals(0.0, plants?.get(0)?.jsonObject?.get("concentration")?.jsonPrimitive?.double)
            assertNull(plants?.get(1)?.jsonObject?.get("concentration"))
            mode = "unknown"
            assertNull(repo.coordinatePollenForecast(loaded, listOf("en")))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun widgetUsesOneWireRequestIncludingSlowRetryableResponses() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            server.enqueue(MockResponse.Builder().code(503).addHeader("Retry-After", "0")
                .headersDelay(3, TimeUnit.SECONDS).build())
            server.enqueue(MockResponse.Builder().body(seoulBody).build())
            val repo = WeatherRepository(server.url("/").toString().trimEnd('/'), null)
            val result = repo.loadFromWidget(seoul, units, listOf("ko")) { true }
            assertIs<LoadResult.Failed>(result)
            assertEquals(1, server.requestCount)
            assertNull(repo.cached(seoul))
        }
    }

    @Test
    fun widgetSharesAnInFlightForegroundRequestWithoutSupersedingIt() = runTest {
        val response = CompletableDeferred<String>()
        var calls = 0
        val repo = repository({ _, _ -> calls++; response.await() })
        val appLoad = async { repo.load(seoul, units, listOf("ko"), force = true) }
        runCurrent()
        assertIs<LoadResult.Skipped>(repo.loadFromWidget(seoul.copy(currentPosition = true), units, listOf("ko")) { error("busy request must not consume another attempt") })
        response.complete(seoulBody)
        assertIs<LoadResult.Loaded>(appLoad.await())
        assertEquals(1, calls)
    }

    private fun seoulWithSummary(summary: JsonPrimitive, responseUnits: UnitSettings? = null): String {
        val body = Json.parseToJsonElement(seoulBody).jsonObject
        val current = body.getValue("current").jsonObject + mapOf(
            "summary" to summary, "summaryForDate" to JsonPrimitive("2026-11-08"))
        val fields = body + ("current" to JsonObject(current))
        val units = responseUnits?.let { values ->
            JsonObject(UnitSettings.KEYS.associateWith { JsonPrimitive(values.value(it)) })
        }
        return JsonObject(if (units == null) fields else fields + ("units" to units)).toString()
    }

    @Test
    fun newerCurrentPositionAtTheSameCoordinatesWinsOverAnOlderPinnedWidgetInMemoryAndOnDisk() = runTest {
        val cache = Files.createTempDirectory("weather-widget-equivalent-keys").toFile()
        val previous = CompletableDeferred<String>()
        val pinned = seoul.copy(location = Location(37.56, 126.98))
        val current = pinned.copy(currentPosition = true)
        val french = listOf("fr-CA")
        val canadian = UnitSettings.defaults("CA")
        val summary = JsonPrimitive("Nuageux à Séoul")
        val requests = mutableListOf<String>()
        try {
            val repo = repository({ _, headers ->
                val locale = headers.getValue("Accept-Language")
                requests += locale
                if (locale == "en-US") previous.await() else seoulWithSummary(summary, canadian)
            }, cache)
            val widget = async { repo.loadFromWidget(pinned, UnitSettings.defaults("US"), listOf("en-US")) { true } }
            runCurrent()
            assertEquals(listOf("en-US"), requests)
            assertIs<LoadResult.Loaded>(repo.load(current, canadian, french, force = false))
            assertEquals("C", repo.cached(current)?.temperatureUnit)

            now++
            previous.complete(File(corpus, "inputs/kma-seoul-f.json").readText())
            val earlier = widget.await()
            val restarted = repository({ _, _ -> error("offline") }, cache)
            val memory = repo.cachedForWidget(current)
            val disk = restarted.cachedForWidget(current)
            assertEquals(listOf("C", "C"), listOf(memory?.temperatureUnit, disk?.temperatureUnit))
            assertIs<LoadResult.Superseded>(earlier)
            val expected = WeatherRepository.summaryRequest(current, canadian, french)
            for (entry in listOf(memory, disk, repo.cached(current), repo.cached(pinned), restarted.cached(current), restarted.cached(pinned))) {
                assertEquals(expected, entry?.summaryRequest)
                assertEquals(summary, currentOf(entry)["summary"])
                assertEquals(summary, cityRecord(pinned, entry, expected)["currentWeather"]?.jsonObject?.get("summary"))
                assertEquals("C", entry?.temperatureUnit)
                assertEquals("km/h", entry?.windSpeedUnit)
                assertEquals("mm", entry?.precipitationUnit)
            }
            assertIs<LoadResult.Skipped>(repo.load(pinned, canadian, french, force = false))
            assertEquals(listOf("en-US", "fr-CA"), requests)
        } finally {
            cache.deleteRecursively()
        }
    }

    @Test
    fun aForegroundCacheHitRetiresAWidgetRequestUnderAnEquivalentKey() = runTest {
        val english = CompletableDeferred<String>()
        val french = listOf("fr-CA")
        val canadian = UnitSettings.defaults("CA")
        val current = seoul.copy(currentPosition = true)
        val requests = mutableListOf<String>()
        val repo = repository({ _, headers ->
            val locale = headers.getValue("Accept-Language")
            requests += locale
            if (locale == "en-US") english.await() else seoulWithSummary(JsonPrimitive("Nuageux"), canadian)
        })
        assertIs<LoadResult.Loaded>(repo.load(current, canadian, french, force = false))
        val widget = async { repo.loadFromWidget(seoul, UnitSettings.defaults("US"), listOf("en-US")) { true } }
        runCurrent()
        assertFalse(repo.canLoad(current, canadian, french))
        english.complete(File(corpus, "inputs/kma-seoul-f.json").readText())
        assertIs<LoadResult.Superseded>(widget.await())
        assertEquals(listOf("fr-CA", "en-US"), requests)
        assertEquals("C", repo.cachedForWidget(current)?.temperatureUnit)
        assertEquals("C", repo.cached(seoul)?.temperatureUnit)
    }

    @Test
    fun movingCurrentPositionKeepsOtherCoordinatesIndependentAndUsesTheirOwnAgeGate() = runTest {
        val previous = CompletableDeferred<String>()
        val requests = mutableListOf<String>()
        val canadian = UnitSettings.defaults("CA")
        val french = listOf("fr-CA")
        val repo = repository({ url, headers ->
            val locale = headers.getValue("Accept-Language")
            requests += locale
            when {
                locale == "en-US" -> previous.await()
                "51.51" in url -> londonBody
                else -> seoulBody
            }
        })
        val widget = async { repo.loadFromWidget(seoul, UnitSettings.defaults("US"), listOf("en-US")) { true } }
        runCurrent()
        val londonCurrent = london.copy(currentPosition = true)
        assertIs<LoadResult.Loaded>(repo.load(londonCurrent, canadian, french, force = false))
        previous.complete(File(corpus, "inputs/kma-seoul-f.json").readText())
        assertIs<LoadResult.Loaded>(widget.await(), "the London request cannot supersede weather at Seoul")
        assertEquals("F", repo.cached(seoul)?.temperatureUnit)
        assertIs<LoadResult.Skipped>(repo.load(londonCurrent, canadian, french, force = false))

        val seoulCurrent = seoul.copy(currentPosition = true)
        assertIs<LoadResult.Loaded>(repo.load(seoulCurrent, canadian, french, force = false))
        assertEquals("C", repo.cachedForWidget(seoulCurrent)?.temperatureUnit)
        assertEquals(listOf("en-US", "fr-CA", "fr-CA"), requests)
    }

    @Test
    fun failureOrCancellationOfANewerEquivalentRequestCannotPublishTheOlderWidgetResponse() = runTest {
        for (cancel in listOf(false, true)) {
            val english = CompletableDeferred<String>()
            val french = CompletableDeferred<String>()
            val repo = repository({ _, headers ->
                if (headers.getValue("Accept-Language") == "en-US") english.await() else french.await()
            })
            val current = seoul.copy(currentPosition = true)
            val widget = async { repo.loadFromWidget(seoul, UnitSettings.defaults("US"), listOf("en-US")) { true } }
            runCurrent()
            val latest = async { repo.load(current, UnitSettings.defaults("CA"), listOf("fr-CA"), force = false) }
            runCurrent()
            if (cancel) {
                latest.cancel()
                latest.join()
            } else {
                french.completeExceptionally(HttpStatusException(500))
                assertIs<LoadResult.Failed>(latest.await())
            }
            english.complete(File(corpus, "inputs/kma-seoul-f.json").readText())
            assertIs<LoadResult.Superseded>(widget.await())
            assertNull(repo.cachedForWidget(current))
            assertTrue(repo.loading.value.isEmpty())
            var budget = 0
            assertIs<LoadResult.Skipped>(repo.loadFromWidget(seoul, units, listOf("ko")) { budget++; false })
            assertEquals(1, budget, "both finished requests release their active ownership")
        }
    }

    @Test
    fun rejectedWidgetInAnotherLocaleLeavesTheForegroundRequestAndCacheIntact() = runTest {
        val response = CompletableDeferred<String>()
        val requested = mutableListOf<Pair<String, String>>()
        var budgetChecks = 0
        val cache = Files.createTempDirectory("weather-widget-locale").toFile()
        val canadian = UnitSettings.defaults("CA")
        val key = WeatherRepository.key(seoul)
        val french = listOf("fr-CA")
        try {
            val dispatcher = StandardTestDispatcher(testScheduler)
            val repo = WeatherRepository("https://server.test.invalid", cache, { url, headers ->
                requested += url to headers.getValue("Accept-Language")
                response.await()
            }, { now }, io = dispatcher, compute = dispatcher)
            val appLoad = async { repo.load(seoul, canadian, french, force = false) }
            runCurrent()
            assertNull(repo.cached(seoul))
            assertEquals(setOf(key), repo.loading.value)
            val widgetLoad = repo.loadFromWidget(seoul, UnitSettings.defaults("US"), listOf("en-US")) {
                budgetChecks++
                false
            }
            assertIs<LoadResult.Skipped>(widgetLoad)
            val loadingAfterWidget = repo.loading.value

            val summary = JsonPrimitive("Nuageux à Séoul")
            response.complete(seoulWithSummary(summary))

            assertIs<LoadResult.Loaded>(appLoad.await())
            assertEquals(setOf(key), loadingAfterWidget, "the app's spinner remains until its own request completes")
            assertEquals(0, budgetChecks, "an in-flight duplicate does not reserve a widget attempt")
            assertEquals(listOf("fr-CA"), requested.map { it.second }, "the skipped widget sends no HTTP request")
            assertTrue(requested.single().first.contains("temperatureUnit=C&windSpeedUnit=km/h"))
            assertTrue(repo.loading.value.isEmpty())
            val stored = repository({ _, _ -> error("offline") }, cache).cached(seoul)
            val request = WeatherRepository.summaryRequest(seoul, canadian, french)
            assertEquals("C", stored?.temperatureUnit)
            assertEquals(request, stored?.summaryRequest)
            assertEquals(summary, currentOf(stored)["summary"])
            assertEquals(stored?.weather, repo.cached(seoul)?.weather)
            assertEquals(request, repo.cached(seoul)?.summaryRequest)
        } finally {
            cache.deleteRecursively()
        }
    }

    @Test
    fun widgetCannotReplaceAForegroundRequestWhileItsHttpResponseWaitsToBeParsed() = runTest {
        assertWidgetSkipsDuringForegroundCompletion(pauseAtDiskWrite = false)
    }

    @Test
    fun widgetCannotReplaceAForegroundRequestBetweenMemoryPublishAndDiskWrite() = runTest {
        assertWidgetSkipsDuringForegroundCompletion(pauseAtDiskWrite = true)
    }

    @Test
    fun cancelledOlderRequestCannotReleaseTheNewerOwnerAndParseFailureReleasesIt() = runTest {
        val compute = Manual()
        val requests = mutableListOf<String>()
        val repo = WeatherRepository("https://server.test.invalid", null, { _, headers ->
            val locale = headers.getValue("Accept-Language")
            requests += locale
            if (locale == "fr-CA") seoulBody else "{not-json"
        }, { now }, StandardTestDispatcher(testScheduler), compute)
        val older = async { repo.load(seoul, units, listOf("fr-CA"), force = true) }
        runCurrent()
        val newer = async { repo.load(seoul, units, listOf("en-US"), force = true) }
        runCurrent()

        older.cancel()
        compute.runFirst()
        runCurrent()
        older.join()

        var attempts = 0
        suspend fun widget() = repo.loadFromWidget(seoul, units, listOf("ja-JP")) {
            attempts++
            false
        }
        assertIs<LoadResult.Skipped>(widget())
        assertEquals(0, attempts, "the newer request still owns the place while its JSON is queued")
        compute.runFirst()
        runCurrent()
        assertIs<LoadResult.Failed>(newer.await())
        assertIs<LoadResult.Skipped>(widget())
        assertEquals(1, attempts, "a failed response releases ownership before the next retry")
        assertEquals(listOf("fr-CA", "en-US"), requests)
        assertTrue(repo.loading.value.isEmpty())
    }

    private suspend fun TestScope.assertWidgetSkipsDuringForegroundCompletion(pauseAtDiskWrite: Boolean) {
        val cache = Files.createTempDirectory("weather-widget-in-progress").toFile()
        val io = Manual()
        val compute = Manual()
        val requests = mutableListOf<String>()
        val french = listOf("fr-CA")
        val canadian = UnitSettings.defaults("CA")
        val summary = JsonPrimitive("Nuageux à Séoul")
        val frenchBody = seoulWithSummary(summary)
        val repo = WeatherRepository("https://server.test.invalid", cache, { _, headers ->
            val locale = headers.getValue("Accept-Language")
            requests += locale
            if (locale == "fr-CA") frenchBody else seoulBody
        }, { now }, io, compute)
        try {
            val app = async { repo.load(seoul, canadian, french, force = false) }
            runCurrent()
            assertTrue(compute.pending(), "HTTP has returned and strictJson is queued")
            assertEquals(listOf("fr-CA"), requests)
            if (pauseAtDiskWrite) {
                compute.runFirst()
                runCurrent()
                compute.runFirst()
                runCurrent()
                io.runFirst() // Check the previous disk entry.
                runCurrent()
                assertEquals(summary, currentOf(repo.weather.value[WeatherRepository.key(seoul)])["summary"])
                assertTrue(io.pending(), "memory has been published and the write is queued")
                assertTrue(cache.listFiles()!!.isEmpty())
            }

            var budgetChecks = 0
            val widget = async {
                repo.loadFromWidget(seoul, UnitSettings.defaults("US"), listOf("en-US")) {
                    budgetChecks++
                    true
                }
            }
            runCurrent()
            while (compute.pending() || io.pending()) {
                compute.runAll()
                io.runAll()
                runCurrent()
            }
            val appResult = app.await()
            assertIs<LoadResult.Loaded>(appResult)
            assertIs<LoadResult.Skipped>(widget.await())
            assertEquals(0, budgetChecks)
            assertEquals(listOf("fr-CA"), requests)
            assertTrue(repo.loading.value.isEmpty())
            val stored = repository({ _, _ -> error("offline") }, cache).cached(seoul)
            val context = WeatherRepository.summaryRequest(seoul, canadian, french)
            assertEquals(context, stored?.summaryRequest)
            assertEquals("C", stored?.temperatureUnit)
            assertEquals(summary, currentOf(stored)["summary"])
            assertEquals(stored?.weather, repo.cached(seoul)?.weather)
        } finally {
            cache.deleteRecursively()
        }
    }

    /** #3238 AC1: reserveWidgetAttempt runs outside WeatherRepository's monitor so canLoad does not block on it. */
    @Test
    fun canLoadReturnsWhileReserveWidgetAttemptIsBlocked() {
        val repo = WeatherRepository("https://server.test.invalid", null, { _, _ -> seoulBody }, { now })
        val enteredReserve = CountDownLatch(1)
        val releaseReserve = CountDownLatch(1)
        val widgetResult = AtomicReference<LoadResult>()
        val widgetThread = thread(name = "widget-reserve-test") {
            widgetResult.set(runBlocking {
                repo.loadFromWidget(seoul, units, listOf("ko")) {
                    enteredReserve.countDown()
                    releaseReserve.await(5, TimeUnit.SECONDS)
                    false
                }
            })
        }
        try {
            assertTrue(enteredReserve.await(5, TimeUnit.SECONDS), "widget load must enter reserveWidgetAttempt")
            val canLoadDone = CountDownLatch(1)
            val canLoadResult = AtomicReference<Boolean>()
            val mainProbe = thread(name = "main-canload-probe") {
                canLoadResult.set(repo.canLoad(seoul, units, listOf("ko")))
                canLoadDone.countDown()
            }
            assertTrue(canLoadDone.await(500, TimeUnit.MILLISECONDS), "canLoad must return while reserveWidgetAttempt blocks")
            assertEquals(true, canLoadResult.get())
            mainProbe.join(1_000)
        } finally {
            releaseReserve.countDown()
            widgetThread.join(5_000)
        }
        assertEquals(LoadResult.Skipped, widgetResult.get())
    }

    /** #3238 AC1: a foreground request starting while widget reservation runs causes the widget load to return Skipped. */
    @Test
    fun widgetSkipsWhenForegroundRequestStartsDuringReservation() {
        val httpCalls = AtomicInteger(0)
        val fgEnteredHttp = CountDownLatch(1)
        val releaseFgHttp = CountDownLatch(1)
        val repo = WeatherRepository("https://server.test.invalid", null, { _, _ ->
            httpCalls.incrementAndGet()
            fgEnteredHttp.countDown()
            assertTrue(releaseFgHttp.await(5, TimeUnit.SECONDS))
            seoulBody
        }, { now })
        val enteredReserve = CountDownLatch(1)
        val releaseReserve = CountDownLatch(1)
        val widgetResult = AtomicReference<LoadResult>()
        val fgResult = AtomicReference<LoadResult>()
        val widgetThread = thread(name = "widget-race-test") {
            widgetResult.set(runBlocking {
                repo.loadFromWidget(seoul.copy(currentPosition = true), units, listOf("ko")) {
                    enteredReserve.countDown()
                    releaseReserve.await(5, TimeUnit.SECONDS)
                    true
                }
            })
        }
        var fgThread: Thread? = null
        try {
            assertTrue(enteredReserve.await(5, TimeUnit.SECONDS), "widget load must enter reserveWidgetAttempt")
            fgThread = thread(name = "fg-race-test") {
                fgResult.set(runBlocking { repo.load(seoul, units, listOf("ko"), force = true) })
            }
            assertTrue(fgEnteredHttp.await(500, TimeUnit.MILLISECONDS), "foreground load must start without waiting for reserveWidgetAttempt")
            releaseReserve.countDown()
            widgetThread.join(5_000)
            assertEquals(LoadResult.Skipped, widgetResult.get(), "widget must re-check in-flight state and skip")
            assertEquals(1, httpCalls.get(), "widget must not send an extra HTTP request")
        } finally {
            releaseReserve.countDown()
            releaseFgHttp.countDown()
            widgetThread.join(5_000)
            fgThread?.join(5_000)
        }
        assertIs<LoadResult.Loaded>(fgResult.get())
    }

    /** #3238 CODEX-1 / CODEX-R2-3: foreground load for the same key completing HTTP (paused on compute) during widget reservation must not be superseded. */
    @Test
    fun widgetSkipsWhenForegroundCompletesHttpForSameKeyDuringReservation() {
        val httpCalls = AtomicInteger(0)
        val firstParseQueued = CountDownLatch(1)
        val compute = Manual(onEnqueue = { firstParseQueued.countDown() })
        val repo = WeatherRepository("https://server.test.invalid", null, { _, _ ->
            httpCalls.incrementAndGet()
            seoulBody
        }, { now }, io = kotlinx.coroutines.Dispatchers.Unconfined, compute = compute)
        val enteredReserve = CountDownLatch(1)
        val releaseReserve = CountDownLatch(1)
        val widgetResult = AtomicReference<LoadResult>()
        val fgResult = AtomicReference<LoadResult>()
        val widgetThread = thread(name = "widget-same-key-race") {
            widgetResult.set(runBlocking {
                repo.loadFromWidget(seoul, units, listOf("ko")) {
                    enteredReserve.countDown()
                    releaseReserve.await(5, TimeUnit.SECONDS)
                    true
                }
            })
        }
        var fgThread: Thread? = null
        try {
            assertTrue(enteredReserve.await(5, TimeUnit.SECONDS), "widget load must enter reserveWidgetAttempt")
            fgThread = thread(name = "fg-same-key-race") {
                fgResult.set(runBlocking { repo.load(seoul, units, listOf("ko"), force = true) })
            }
            // HTTP stops the spinner before strictJson is queued. The request keeps ownership through the cache write.
            assertTrue(firstParseQueued.await(5, TimeUnit.SECONDS), "foreground parse must be queued on compute")
            assertTrue(compute.pending(), "foreground parse must be queued on compute")
            assertTrue(repo.loading.value.isEmpty(), "foreground HTTP must have completed and stopped the spinner")

            releaseReserve.countDown()
            widgetThread.join(5_000)
            assertEquals(LoadResult.Skipped, widgetResult.get(), "widget must skip when foreground already started for the same key")
            assertEquals(1, httpCalls.get(), "widget must not send an extra HTTP request")

            // Drain foreground parse + convert on Manual compute; foreground must succeed, not be Superseded.
            assertTrue(compute.runNext(5_000), "foreground strictJson task must run")
            assertTrue(compute.runNext(5_000), "foreground WeatherConverter.convert task must run")
            fgThread.join(5_000)
            assertIs<LoadResult.Loaded>(fgResult.get(), "foreground load must succeed and not be superseded")
        } finally {
            releaseReserve.countDown()
            widgetThread.join(5_000)
            while (fgThread?.isAlive == true && compute.runNext(200)) {
                // drain any remaining compute work cleanly
            }
            fgThread?.join(5_000)
        }
    }

    /** #3238 CODEX-1: foreground load for a different key at the same location completing during widget reservation causes widget to skip. */
    @Test
    fun widgetSkipsWhenForegroundCompletesForSameLocationDifferentKeyDuringReservation() {
        val httpCalls = AtomicInteger(0)
        val repo = WeatherRepository("https://server.test.invalid", null, { _, _ ->
            httpCalls.incrementAndGet()
            seoulBody
        }, { now })
        val enteredReserve = CountDownLatch(1)
        val releaseReserve = CountDownLatch(1)
        val widgetResult = AtomicReference<LoadResult>()
        val widgetThread = thread(name = "widget-same-loc-race") {
            widgetResult.set(runBlocking {
                repo.loadFromWidget(seoul.copy(currentPosition = true), units, listOf("ko")) {
                    enteredReserve.countDown()
                    releaseReserve.await(5, TimeUnit.SECONDS)
                    true
                }
            })
        }
        try {
            assertTrue(enteredReserve.await(5, TimeUnit.SECONDS), "widget load must enter reserveWidgetAttempt")
            // Foreground loads the saved place at identical coordinates (different key, same location) and finishes completely.
            val fgLoaded = runBlocking { repo.load(seoul, units, listOf("ko"), force = true) }
            assertIs<LoadResult.Loaded>(fgLoaded)
            assertTrue(repo.loading.value.isEmpty(), "foreground load finished and cleared inFlightLocations")

            releaseReserve.countDown()
            widgetThread.join(5_000)
            assertEquals(LoadResult.Skipped, widgetResult.get(), "widget must skip when same location already loaded during reservation")
            assertEquals(1, httpCalls.get(), "widget must not send an extra HTTP request")
        } finally {
            releaseReserve.countDown()
            widgetThread.join(5_000)
        }
    }

    @Test
    fun widgetsShareOnlyMatchingCoordinatesAndCanReadLegacyCurrentCaches() = runTest {
        val dir = Files.createTempDirectory("widget-weather").toFile()
        try {
            val current = seoul.copy(currentPosition = true)
            val moved = london.copy(currentPosition = true)
            val initial = repository({ _, _ -> seoulBody }, dir)
            val seoulEntry = assertIs<LoadResult.Loaded>(initial.load(current, units, emptyList(), true)).entry
            val reopened = repository({ _, _ -> londonBody }, dir)
            assertNotNull(seoulEntry.selectionEvidence)
            assertEquals(seoulEntry, initial.cached(current))
            assertEquals(seoulEntry.copy(liveWeather = null, selectionEvidence = null, preciseHours = emptyList()), reopened.cachedForWidget(seoul))
            assertNull(reopened.cachedForWidget(london))
            assertNull(reopened.cachedForWidget(moved))
            val currentName = MessageDigest.getInstance("SHA-256").digest("current".toByteArray())
                .joinToString("") { "%02x".format(it) } + ".json"
            val currentFile = File(dir, currentName)
            val serialized = Json.parseToJsonElement(currentFile.readText()).jsonObject
            assertFalse("liveWeather" in serialized || "selectionEvidence" in serialized || "preciseHours" in serialized)
            val old = JsonObject(serialized - "currentLocationKey")
            val legacyDir = File(dir, "legacy").apply { mkdir() }
            File(legacyDir, currentName).writeText(old.toString())
            val legacy = repository({ _, _ -> londonBody }, legacyDir)
            assertNull(legacy.cachedForWidget(seoul)) // An old current cache has no proven coordinates.
            assertEquals(seoulEntry.weather, legacy.cachedForWidget(current)?.weather)
            now++
            val londonEntry = assertIs<LoadResult.Loaded>(legacy.load(london, units, emptyList(), true)).entry
            assertEquals(londonEntry, legacy.cachedForWidget(moved))
        } finally {
            dir.deleteRecursively()
        }
    }

    /** #2887 A01: Cordova put the answer for the place it asked about on the place selected when it came. */
    @Test
    fun aResponseAppliesToThePlaceThatRequestedIt() = runTest {
        val cordova = Json.parseToJsonElement(File(corpus, "weather-info.json").readText()).jsonArray.first().jsonObject
        assertEquals("A01", cordova["anomaly"]!!.jsonPrimitive.content)
        assertEquals(0, cordova["requestedForIndex"]!!.jsonPrimitive.int)
        assertEquals(1, cordova["appliedToIndex"]!!.jsonPrimitive.int)

        val seoulAnswer = CompletableDeferred<String>()
        val repo = repository({ url, _ -> if ("37.5665" in url) seoulAnswer.await() else londonBody })
        val seoulLoad = async { repo.load(seoul, units, listOf("ko-KR"), force = true) }
        runCurrent()
        assertTrue(WeatherRepository.key(seoul) in repo.loading.value)
        // The user moves to London while Seoul's request is out; London's answer comes first.
        assertIs<LoadResult.Loaded>(repo.load(london, units, listOf("ko-KR"), force = true))
        seoulAnswer.complete(seoulBody)
        assertIs<LoadResult.Loaded>(seoulLoad.await())
        assertEquals(currentOf(WeatherEntry(converted(seoulBody), 0)), currentOf(repo.cached(seoul)))
        assertEquals(currentOf(WeatherEntry(converted(londonBody), 0)), currentOf(repo.cached(london)))
        assertFalse(WeatherRepository.key(seoul) in repo.loading.value)
    }

    @Test
    fun requestsCarryTheRouteUnitsAndAcceptLanguage() = runTest {
        val seen = mutableListOf<Pair<String, Map<String, String>>>()
        val repo = repository({ url, headers -> seen += url to headers; seoulBody })
        repo.load(seoul, units, listOf("ko-KR", "en-US"), force = true)
        assertEquals(WeatherRequests.url("https://server.test.invalid", seoul, units), seen.single().first)
        assertEquals("https://server.test.invalid/weather/v000903/coord/37.5665,126.978?temperatureUnit=C&windSpeedUnit=m/s" +
            "&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airkorea&airForecastSource=kaq", seen.single().first)
        assertEquals(mapOf("Accept-Language" to "ko-KR"), seen.single().second)
    }

    @Test
    fun theTenMinuteGateHoldsInMemoryOnly() = runTest {
        val cache = Files.createTempDirectory("weather").toFile()
        var calls = 0
        val repo = repository({ _, _ -> calls++; seoulBody }, cache)
        assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = false))
        now += 5 * 60_000
        assertEquals(LoadResult.Skipped, repo.load(seoul, units, listOf("ko"), force = false))
        assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = true), "a tab tap, the retry button or the timer")
        now += WeatherRepository.GATE_MS
        assertEquals(LoadResult.Skipped, repo.load(seoul, units, listOf("ko"), force = false), "exactly ten minutes: still fresh")
        now += 1
        assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = false))
        repo.invalidate(seoul)
        assertTrue(repo.canLoad(seoul, units, listOf("ko")), "reloadCity")
        assertEquals(3, calls, "loads at 0, at 5 min (forced) and after 15 min")
        assertFalse(repo.canLoad(seoul.copy(disable = true), units, listOf("ko")))

        // A new process shows the cached weather and loads at once (Cordova's loadTime starts null).
        val restarted = repository({ _, _ -> calls++; seoulBody }, cache)
        assertEquals(currentOf(repo.cached(seoul)), currentOf(restarted.cached(seoul)))
        assertTrue(restarted.canLoad(seoul, units, listOf("ko")))
        cache.deleteRecursively()
    }

    @Test
    fun cacheHitsSupersedeOtherLocaleErrorsAndCancellationKeepsTheCachedStamp() = runTest {
        val french = CompletableDeferred<String>()
        val japanese = CompletableDeferred<String>()
        val requested = mutableListOf<String>()
        val repository = repository({ _, headers ->
            headers.getValue("Accept-Language").let { tag ->
                requested += tag
                when (tag) {
                    "fr-CA" -> french.await()
                    "ja-JP" -> japanese.await()
                    else -> seoulBody
                }
            }
        })
        val english = listOf("en-US")
        assertIs<LoadResult.Loaded>(repository.load(seoul, units, english, force = false))
        val failed = async { repository.load(seoul, units, listOf("fr-CA"), force = false) }
        runCurrent()
        assertIs<LoadResult.Skipped>(repository.load(seoul, units, english, force = false))
        french.completeExceptionally(HttpStatusException(500))
        assertIs<LoadResult.Superseded>(failed.await())
        val cancelled = async { repository.load(seoul, units, listOf("ja-JP"), force = false) }
        runCurrent()
        cancelled.cancel()
        cancelled.join()
        assertIs<LoadResult.Skipped>(repository.load(seoul, units, english, force = false))
        assertEquals(listOf("en-US", "fr-CA", "ja-JP"), requested)
        assertTrue(repository.loading.value.isEmpty())
        assertIs<LoadResult.Loaded>(repository.load(seoul, units, english, force = true))
    }

    @Test
    fun diskCacheKeepsTheResponseUnitAndReadsEntriesFromBeforeWidgets() = runTest {
        val cache = Files.createTempDirectory("weather-unit").toFile()
        try {
            val fahrenheit = File(corpus, "inputs/kma-seoul-imperial.json").readText()
            val repo = repository({ _, _ -> fahrenheit }, cache)
            assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = true))
            val restart = { repository({ _, _ -> error("offline") }, cache) }
            val stored = restart().cached(seoul)!!
            assertEquals("F", stored.temperatureUnit, "the cached response carries its own units")
            val file = cache.listFiles()!!.single()
            file.writeText(JsonObject(Json.parseToJsonElement(file.readText()).jsonObject - "temperatureUnit").toString())
            val legacy = restart().cached(seoul)!!
            assertEquals(stored.weather, legacy.weather)
            assertNull(legacy.temperatureUnit)
        } finally {
            cache.deleteRecursively()
        }
    }

    @Test
    fun aLaterRequestForTheSamePlaceWins() = runTest {
        val first = CompletableDeferred<String>()
        var call = 0
        val modified = converted(seoulBody).let { Json.parseToJsonElement(seoulBody).jsonObject }
            .let { JsonObject(it + ("current" to JsonObject(it["current"]!!.jsonObject + ("t1h" to kotlinx.serialization.json.JsonPrimitive(-5))))) }
            .toString()
        val repo = repository({ _, _ -> if (++call == 1) first.await() else modified })
        val older = async { repo.load(seoul, units, listOf("ko"), force = true) }
        runCurrent()
        assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = true))
        first.complete(seoulBody)
        assertEquals(LoadResult.Superseded, older.await())
        assertEquals("-5", currentOf(repo.cached(seoul))["t1h"]!!.jsonPrimitive.content)
    }

    /** #2913 F2: a failed answer to a request a later one replaced does not count (no retry confirmation for it). */
    @Test
    fun anOlderFailureIsSuperseded() = runTest {
        val first = CompletableDeferred<String>()
        var call = 0
        // The cache runs on the test's scheduler, so no time passes and the older request makes one attempt only.
        val dispatcher = StandardTestDispatcher(testScheduler)
        val repo = WeatherRepository("https://server.test.invalid", null, { _, _ -> if (++call == 1) first.await() else seoulBody },
            { now }, dispatcher, dispatcher)
        val older = async { repo.load(seoul, units, listOf("ko"), force = true) }
        runCurrent()
        assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = true))
        assertEquals(2, call, "one attempt each")
        first.completeExceptionally(HttpStatusException(500))
        assertEquals(LoadResult.Superseded, older.await())
        assertEquals(currentOf(WeatherEntry(converted(seoulBody), 0)), currentOf(repo.cached(seoul)))
    }

    /**
     * #2913 F4: answers are stored one at a time. The older answer's cache write is held while a newer request is sent
     * and answered; the I/O then runs newest first, as a thread pool may. The newer answer stays in memory and in the
     * cache, because it cannot start storing before the older one has finished.
     */
    @Test
    fun aSlowerWriteOfAnOlderAnswerCannotFollowANewerOne() = runTest {
        val cache = Files.createTempDirectory("weather").toFile()
        val io = Manual()
        val newer = Json.parseToJsonElement(seoulBody).jsonObject
            .let { JsonObject(it + ("current" to JsonObject(it["current"]!!.jsonObject + ("t1h" to kotlinx.serialization.json.JsonPrimitive(-5))))) }
            .toString()
        val compute = StandardTestDispatcher(testScheduler)
        var call = 0
        val repo = WeatherRepository("https://server.test.invalid", cache, { _, _ -> if (++call == 1) seoulBody else newer }, { now }, io, compute)
        val older = async { repo.load(seoul, units, listOf("ko"), force = true) }
        runCurrent()
        io.runAll() // the older answer reads the cache, then queues its write
        runCurrent()
        val later = async { repo.load(seoul, units, listOf("ko"), force = true) }
        runCurrent()
        while (io.pending()) {
            io.runLast()
            runCurrent()
        }
        assertIs<LoadResult.Loaded>(later.await())
        older.await()
        assertEquals("-5", currentOf(repo.cached(seoul))["t1h"]!!.jsonPrimitive.content)
        val restarted = WeatherRepository("https://server.test.invalid", cache, { _, _ -> error("no request") }, { now }, io, compute)
        val fromCache = async { restarted.cached(seoul) }
        runCurrent()
        while (io.pending()) {
            io.runLast()
            runCurrent()
        }
        assertEquals("-5", currentOf(fromCache.await())["t1h"]!!.jsonPrimitive.content, "the cache keeps the newer answer")
        cache.deleteRecursively()
    }

    /** A thread-safe dispatcher whose tasks run when the test says, in the order it chooses. */
    private class Manual(private val onEnqueue: (() -> Unit)? = null) : kotlinx.coroutines.CoroutineDispatcher() {
        private val lock = Object()
        private val tasks = ArrayDeque<Runnable>()

        override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) {
            synchronized(lock) {
                tasks += block
                lock.notifyAll()
            }
            onEnqueue?.invoke()
        }

        fun pending(): Boolean = synchronized(lock) { tasks.isNotEmpty() }

        fun runFirst() {
            val task = synchronized(lock) { tasks.removeFirst() }
            task.run()
        }

        fun runLast() {
            val task = synchronized(lock) { tasks.removeLast() }
            task.run()
        }

        fun runNext(timeoutMs: Long): Boolean {
            val deadline = System.currentTimeMillis() + timeoutMs
            val task = synchronized(lock) {
                while (tasks.isEmpty()) {
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) return false
                    lock.wait(remaining)
                }
                tasks.removeFirst()
            }
            task.run()
            return true
        }

        fun runAll() {
            while (true) {
                val task = synchronized(lock) { if (tasks.isEmpty()) null else tasks.removeFirst() } ?: return
                task.run()
            }
        }
    }

    /** #3233 AC1: JSON parsing and WeatherConverter.convert run on the injected compute dispatcher, not the caller's. */
    @Test
    fun parseAndConvertRunOnTheComputeDispatcher() = runTest {
        val compute = Manual()
        var fetched = 0
        val telemetry = Telemetry { name, _ -> if (name == "weather_fetch") fetched++ }
        val repo = WeatherRepository("https://server.test.invalid", null, { _, _ -> seoulBody }, { now },
            StandardTestDispatcher(testScheduler), compute, telemetry)
        val load = async { repo.load(seoul, units, listOf("ko"), force = true) }
        runCurrent()
        assertTrue(load.isActive, "load must wait for strictJson on compute")
        assertTrue(compute.pending(), "strictJson must be queued on compute")
        assertEquals(0, fetched, "telemetry must wait until strictJson finishes")

        compute.runFirst()
        runCurrent()
        assertEquals(1, fetched, "telemetry runs on caller dispatcher after strictJson")
        assertTrue(load.isActive, "load must wait for WeatherConverter.convert on compute")
        assertTrue(compute.pending(), "WeatherConverter.convert must be queued on compute")

        compute.runFirst()
        runCurrent()
        assertFalse(compute.pending())
        val result = assertIs<LoadResult.Loaded>(load.await())
        assertEquals(currentOf(WeatherEntry(converted(seoulBody), 0)), currentOf(result.entry))
    }

    /** #3233 AC2: a newer request finishing while an older request is queued on compute supersedes the older one and preserves memory and cache. */
    @Test
    fun aNewerRequestSupersedesAnOlderOneQueuedOnCompute() = runTest {
        val cache = Files.createTempDirectory("weather-compute-supersede").toFile()
        try {
            val io = StandardTestDispatcher(testScheduler)
            val compute = Manual()
            val newer = Json.parseToJsonElement(seoulBody).jsonObject
                .let { JsonObject(it + ("current" to JsonObject(it["current"]!!.jsonObject + ("t1h" to JsonPrimitive(-5))))) }
                .toString()
            var call = 0
            val repo = WeatherRepository("https://server.test.invalid", cache, { _, _ -> if (++call == 1) seoulBody else newer },
                { now }, io, compute)

            val older = async { repo.load(seoul, units, listOf("ko"), force = true) }
            runCurrent()
            assertTrue(older.isActive && compute.pending(), "older strictJson queued on compute")
            // Advance older past strictJson (and the first latest() check) so its convert is queued on compute.
            compute.runFirst()
            runCurrent()
            assertTrue(older.isActive && compute.pending(), "older convert queued on compute")

            // Newer request arrives and completes both parse and convert on compute before older's convert runs.
            val later = async { repo.load(seoul, units, listOf("ko"), force = true) }
            runCurrent()
            assertTrue(later.isActive && compute.pending(), "newer strictJson queued on compute")
            compute.runLast()
            runCurrent()
            assertTrue(later.isActive && compute.pending(), "newer convert queued on compute")
            compute.runLast()
            runCurrent()
            assertIs<LoadResult.Loaded>(later.await())
            assertEquals("-5", currentOf(repo.cached(seoul))["t1h"]!!.jsonPrimitive.content)

            // Now older's convert runs; commits.withLock sees it is no longer latest and returns Superseded.
            assertTrue(compute.pending(), "older convert still queued")
            compute.runFirst()
            runCurrent()
            assertEquals(LoadResult.Superseded, older.await())
            assertEquals("-5", currentOf(repo.cached(seoul))["t1h"]!!.jsonPrimitive.content)

            val restarted = WeatherRepository("https://server.test.invalid", cache, { _, _ -> error("no request") },
                { now }, io, io)
            assertEquals("-5", currentOf(restarted.cached(seoul))["t1h"]!!.jsonPrimitive.content,
                "disk cache keeps the newer answer")
        } finally {
            cache.deleteRecursively()
        }
    }

    /** #3233 CODEX-1: a superseded off-main strictJson failure returns Superseded and leaves memory and cache intact. */
    @Test
    fun aSupersededStrictJsonFailureOnComputeIsSuperseded() = runTest {
        assertSupersededComputeFailure(olderBody = "{not-json", advancePastStrictJson = false)
    }

    /** #3233 CODEX-1: a superseded off-main WeatherConverter.convert null result returns Superseded and leaves memory and cache intact. */
    @Test
    fun aSupersededConvertNullOnComputeIsSuperseded() = runTest {
        assertSupersededComputeFailure(olderBody = "{}", advancePastStrictJson = true)
    }

    /** #3233 CODEX-1: a superseded off-main WeatherConverter.convert exception returns Superseded and leaves memory and cache intact. */
    @Test
    fun aSupersededConvertExceptionOnComputeIsSuperseded() = runTest {
        assertSupersededComputeFailure(olderBody = "null", advancePastStrictJson = true)
    }

    private suspend fun TestScope.assertSupersededComputeFailure(olderBody: String, advancePastStrictJson: Boolean) {
        val cache = Files.createTempDirectory("weather-compute-fail-supersede").toFile()
        try {
            val io = StandardTestDispatcher(testScheduler)
            val compute = Manual()
            val newer = Json.parseToJsonElement(seoulBody).jsonObject
                .let { JsonObject(it + ("current" to JsonObject(it["current"]!!.jsonObject + ("t1h" to JsonPrimitive(-5))))) }
                .toString()
            var call = 0
            val repo = WeatherRepository("https://server.test.invalid", cache, { _, _ -> if (++call == 1) olderBody else newer },
                { now }, io, compute)

            val older = async { repo.load(seoul, units, listOf("ko"), force = true) }
            runCurrent()
            assertTrue(older.isActive && compute.pending(), "older strictJson queued on compute")
            if (advancePastStrictJson) {
                compute.runFirst()
                runCurrent()
                assertTrue(older.isActive && compute.pending(), "older convert queued on compute")
            }

            // Newer request arrives and completes both parse and convert on compute before older's pending compute task runs.
            val later = async { repo.load(seoul, units, listOf("ko"), force = true) }
            runCurrent()
            assertTrue(later.isActive && compute.pending(), "newer strictJson queued on compute")
            compute.runLast()
            runCurrent()
            assertTrue(later.isActive && compute.pending(), "newer convert queued on compute")
            compute.runLast()
            runCurrent()
            assertIs<LoadResult.Loaded>(later.await())
            assertEquals("-5", currentOf(repo.cached(seoul))["t1h"]!!.jsonPrimitive.content)

            // Older's queued compute failure runs after supersession and must return Superseded, leaving memory and cache intact.
            assertTrue(compute.pending(), "older compute task still queued")
            compute.runFirst()
            runCurrent()
            assertFalse(compute.pending())
            assertEquals(LoadResult.Superseded, older.await())
            assertEquals("-5", currentOf(repo.cached(seoul))["t1h"]!!.jsonPrimitive.content)

            val restarted = WeatherRepository("https://server.test.invalid", cache, { _, _ -> error("no request") },
                { now }, io, io)
            assertEquals("-5", currentOf(restarted.cached(seoul))["t1h"]!!.jsonPrimitive.content,
                "disk cache keeps the newer answer")
        } finally {
            cache.deleteRecursively()
        }
    }

    /** A02 (kept): `updateCity` replaces a field only when the response has a truthy value for it. */
    @Test
    fun fieldsAResponseLeavesOutKeepTheirValues() = runTest {
        val withoutAir = Json.parseToJsonElement(seoulBody).jsonObject.let { JsonObject(it - "airInfoList") }.toString()
        var body = seoulBody
        val repo = repository({ _, _ -> body })
        repo.load(seoul, units, listOf("ko"), force = true)
        val air = repo.cached(seoul)!!.weather["airInfoList"]
        body = withoutAir
        repo.load(seoul, units, listOf("ko"), force = true)
        assertEquals(air, repo.cached(seoul)!!.weather["airInfoList"])
    }

    @Test
    fun theCurrentPositionTakesTheResponsesPlaceAndOldPlacesTheirLocation() = runTest {
        val repo = repository({ _, _ -> seoulBody })
        val current = Place(currentPosition = true, disable = false, name = "이전", address = "대한민국 서울특별시", location = Location(37.56, 126.98))
        val loaded = repo.load(current, units, listOf("ko"), force = true) as LoadResult.Loaded
        assertEquals("회현동", loaded.place.name)
        assertEquals("서울특별시 중구 회현동", loaded.place.address)
        assertEquals("KR", loaded.place.country)
        val response = Json.parseToJsonElement(seoulBody).jsonObject["location"]!!.jsonObject
        assertEquals(Location(response["lat"]!!.jsonPrimitive.content.toDouble(), response["long"]!!.jsonPrimitive.content.toDouble()), loaded.place.location)

        val addressOnly = Place(currentPosition = false, disable = false, name = "회현동", address = "대한민국 서울특별시 중구 회현동")
        val updated = (repo.load(addressOnly, units, listOf("ko"), force = true) as LoadResult.Loaded).place
        assertEquals(loaded.place.location, updated.location, "an old saved place gets the response's location")
        assertEquals("회현동", updated.name)
        assertEquals(seoul, (repo.load(seoul, units, listOf("ko"), force = true) as LoadResult.Loaded).place, "a saved place keeps its own")
        assertEquals(repo.cached(addressOnly), repo.cached(updated), "found under its new key")
    }

    @Test
    fun aFailureKeepsWhatWasThere() = runTest {
        var fail = false
        val repo = repository({ _, _ -> if (fail) throw HttpStatusException(501) else seoulBody })
        repo.load(seoul, units, listOf("ko"), force = true)
        val before = repo.cached(seoul)
        fail = true
        val failed = repo.load(seoul, units, listOf("ko"), force = true)
        assertEquals(501, ((failed as LoadResult.Failed).error as HttpStatusException).code)
        assertEquals(before, repo.cached(seoul))

        val freeForm = Place(currentPosition = false, disable = false, address = "United Kingdom London Westminster Abbey Road")
        assertIs<LoadResult.Failed>(repo.load(freeForm, units, listOf("ko"), force = true))
        assertNull(repo.cached(freeForm))

        val nothing = Place(currentPosition = false, disable = false)
        assertIs<LoadResult.Failed>(repository({ _, _ -> error("no request expected") }).load(nothing, units, listOf("ko"), force = true))

        val unconvertible = repository({ _, _ -> "{}" }).load(seoul, units, listOf("ko"), force = true)
        assertIs<LoadResult.Failed>(unconvertible, "a body WeatherConverter cannot read")
    }

    @Test
    fun recordsCombineThePlaceAndItsWeather() {
        val entry = WeatherEntry(converted(seoulBody), 0)
        val record = cityRecord(seoul.copy(photo = "p.jpg"), entry)
        assertEquals("서울", record["name"]!!.jsonPrimitive.content)
        assertEquals("p.jpg", record["photo"]!!.jsonPrimitive.content)
        assertEquals("false", record["currentPosition"]!!.jsonPrimitive.content)
        assertEquals(entry.weather["dayChart"], record["dayChart"])
    }

    /** #3405: a fast transient non-HTTP IOException while online retries once after backoff and recovers. */
    @Test
    fun fastTransientIoFailureRetriesOnceAndRecoversWhileOnline() = runTest {
        val startedAt = mutableListOf<Long>()
        val repo = repository({ _, _ ->
            startedAt += currentTime
            if (startedAt.size == 1) {
                delay(50)
                throw UnknownHostException("temporary dns")
            }
            delay(100)
            seoulBody
        })
        val result = repo.load(seoul, units, listOf("ko"), force = true)
        assertIs<LoadResult.Loaded>(result)
        assertEquals(listOf(0L, 550L), startedAt)
        assertEquals(650L, currentTime)
    }

    /** #3405: persistent transient IOExceptions stop after one bounded retry rather than looping. */
    @Test
    fun persistentTransientIoFailureStopsAfterOneRetryWhileOnline() = runTest {
        val startedAt = mutableListOf<Long>()
        val repo = repository({ _, _ ->
            startedAt += currentTime
            delay(50)
            throw SocketException("connection reset")
        })
        val result = assertIs<LoadResult.Failed>(repo.load(seoul, units, listOf("ko"), force = true))
        assertTrue(result.network)
        assertIs<SocketException>(result.error)
        assertEquals(listOf(0L, 550L), startedAt)
        assertEquals(600L, currentTime)
    }

    /** #3405: HTTP error statuses fail fast with zero retries. */
    @Test
    fun httpStatusFailureDoesNotRetry() = runTest {
        var calls = 0
        val repo = repository({ _, _ ->
            calls++
            delay(50)
            throw HttpStatusException(500)
        })
        val result = assertIs<LoadResult.Failed>(repo.load(seoul, units, listOf("ko"), force = true))
        assertEquals(500, assertIs<HttpStatusException>(result.error).code)
        assertEquals(1, calls)
        assertEquals(50L, currentTime)
    }

    /** #3405: timeout exceptions (InterruptedIOException / SocketTimeoutException) fail fast without transient retry. */
    @Test
    fun timeoutFailureDoesNotRetryAsTransient() = runTest {
        var calls = 0
        val socketTimeoutRepo = repository({ _, _ ->
            calls++
            delay(50)
            throw SocketTimeoutException("read timed out")
        })
        val socketResult = assertIs<LoadResult.Failed>(socketTimeoutRepo.load(seoul, units, listOf("ko"), force = true))
        assertIs<SocketTimeoutException>(socketResult.error)
        assertEquals(1, calls)
        assertEquals(50L, currentTime)

        calls = 0
        val callTimeoutRepo = repository({ _, _ ->
            calls++
            delay(50)
            throw InterruptedIOException("timeout")
        })
        val callResult = assertIs<LoadResult.Failed>(callTimeoutRepo.load(seoul, units, listOf("ko"), force = true))
        assertIs<InterruptedIOException>(callResult.error)
        assertEquals(1, calls)
        assertEquals(100L, currentTime)
    }

    /** #3405: a transient IOException on an earlier attempt does not cancel an already-in-flight hedged attempt. */
    @Test
    fun transientFailureOnEarlierAttemptDoesNotCancelInFlightHedgedAttempt() = runTest {
        val startedAt = mutableListOf<Long>()
        val repo = repository({ _, _ ->
            val attempt = startedAt.size + 1
            startedAt += currentTime
            if (attempt == 1) {
                delay(2_100)
                throw IOException("stale socket reset")
            }
            delay(300)
            seoulBody
        })
        val result = repo.load(seoul, units, listOf("ko"), force = true)
        assertIs<LoadResult.Loaded>(result)
        assertEquals(listOf(0L, 2_000L), startedAt)
        assertEquals(2_300L, currentTime)
    }

    /** #3405: widget loads stay strictly single-attempt even on fast transient IOException. */
    @Test
    fun widgetLoadDoesNotRetryFastTransientIoFailure() = runTest {
        var calls = 0
        val repo = repository({ _, _ ->
            calls++
            delay(50)
            throw UnknownHostException("temporary dns")
        })
        val result = assertIs<LoadResult.Failed>(repo.loadFromWidget(seoul, units, listOf("ko")) { true })
        assertIs<UnknownHostException>(result.error)
        assertEquals(1, calls)
        assertEquals(50L, currentTime)
    }

    /** #3405: fast transient IOExceptions fail fast when the device reports offline. */
    @Test
    fun offlineTransientIoFailureDoesNotRetry() = runTest {
        var calls = 0
        val repo = repository({ _, _ ->
            calls++
            delay(50)
            throw UnknownHostException("offline")
        }, isOnline = { false })
        val result = assertIs<LoadResult.Failed>(repo.load(seoul, units, listOf("ko"), force = true))
        assertIs<UnknownHostException>(result.error)
        assertEquals(1, calls)
        assertEquals(50L, currentTime)
    }

    /** #3405: going offline during the transient retry backoff cancels the pending retry without a second request. */
    @Test
    fun goingOfflineDuringRetryBackoffSkipsSecondAttempt() = runTest {
        var online = true
        var calls = 0
        val repo = repository({ _, _ ->
            calls++
            delay(50)
            throw UnknownHostException("temporary dns")
        }, isOnline = { online })
        val load = async { repo.load(seoul, units, listOf("ko"), force = true) }
        testScheduler.advanceTimeBy(200)
        runCurrent()
        assertEquals(1, calls)
        assertTrue(load.isActive, "waiting in transient retry backoff")
        online = false
        val result = assertIs<LoadResult.Failed>(load.await())
        assertIs<UnknownHostException>(result.error)
        assertEquals(1, calls)
        assertEquals(550L, currentTime)
    }

    /** #3405: after one fast transient retry, a slow second attempt still hedges with the third attempt within the 3-attempt budget. */
    @Test
    fun slowRetryAttemptStillHedgesWithinAttemptBudget() = runTest {
        val startedAt = mutableListOf<Long>()
        val repo = repository({ _, _ ->
            val attempt = startedAt.size + 1
            startedAt += currentTime
            when (attempt) {
                1 -> {
                    delay(50)
                    throw UnknownHostException("temporary dns")
                }
                2 -> {
                    delay(10_000)
                    seoulBody
                }
                else -> {
                    delay(100)
                    seoulBody
                }
            }
        })
        val result = assertIs<LoadResult.Loaded>(repo.load(seoul, units, listOf("ko"), force = true))
        assertEquals(listOf(0L, 550L, 2_550L), startedAt)
        assertEquals(2_650L, currentTime)
    }

    /** #3405 (CLAUDE-3407-1): HTTP and timeout failures must short-circuit before calling isOnline(). */
    @Test
    fun nonTransientFailureDoesNotQueryIsOnline() = runTest {
        var onlineChecks = 0
        val httpRepo = repository({ _, _ -> throw HttpStatusException(500) }, isOnline = { onlineChecks++; true })
        val httpFailed = assertIs<LoadResult.Failed>(httpRepo.load(seoul, units, listOf("ko"), force = true))
        assertIs<HttpStatusException>(httpFailed.error)
        assertEquals(0, onlineChecks, "HttpStatusException must not invoke isOnline()")

        val timeoutRepo = repository({ _, _ -> throw SocketTimeoutException("read timed out") }, isOnline = { onlineChecks++; true })
        val timeoutFailed = assertIs<LoadResult.Failed>(timeoutRepo.load(seoul, units, listOf("ko"), force = true))
        assertIs<SocketTimeoutException>(timeoutFailed.error)
        assertEquals(0, onlineChecks, "SocketTimeoutException must not invoke isOnline()")
    }
}
