package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AssistantEvidenceRegressionTest {
    private val units = AssistantUnits("C", "m/s", "mm", "airkorea")
    private val at = instant("04:10")
    private val korea = AssistantTarget("seoul", "Seoul", 37.5, 127.0, "Asia/Seoul", "KR")
    private val world = AssistantTarget("new-york", "New York", 40.71, -74.01, "America/New_York", "US")
    private val forecast = AssistantTime("interval", from = instant("05:00").toString(), until = instant("08:00").toString())
    private val kma = fixture("weather-wire").obj("korea")
    private val vc = fixture("overseas-hourly-evidence").obj("qualified")
    private val air = request(ReadOperation.AIR, forecast, "pm25")
    private val rain = request(ReadOperation.PRECIPITATION, forecast)
    private val precipitationWindow = resolveTime(forecast, korea.zone, at) as TimeResolution.Window

    @Test
    fun kmaPollenGradesSurviveTheReaderAndFoodSafetyUsesTheSharedScale() {
        val time = AssistantTime("interval", from = at.toString(), until = "2027-01-01T10:00:00Z")
        val window = resolveTime(time, korea.zone, at) as TimeResolution.Window
        val fields = setOf("pollen", "food_safety")
        val query = request(ReadOperation.WEATHER, time, "life")
        val evidence = AssistantEvidence(setOf("KMA", "MFDS")).read(kma, korea, query, window, fields, at)
        assertEquals("kma_pine_grade_0", evidence.facts.single { it.metric == "pollen" }.text)
        assertEquals(0.0, evidence.facts.single { it.metric == "food_safety" }.value)
        val output = AssistantPhrases().summary(AssistantAnswer("ok", facts = evidence.facts), "pt")
        assertTrue("Pinheiro: Baixo" in output, output)
        assertTrue("Risco de intoxicação alimentar · Baixo" in output, output)
    }

    @Test
    fun domesticMidnightRowsAndHalfOpenWindows() = runTest {
        val midnight = fixture("domestic-midnight")
        for (episode in listOf(midnight, midnight.obj("skippedMidnight"))) {
            val now = Instant.parse(episode.text("requestAt"))
            val dry = checkNotNull(episode.text("dryAt"))
            val wet = checkNotNull(episode.text("wetAt"))
            val until = checkNotNull(episode.text("until"))
            val reader = AssistantEvidence(setOf("KMA"))
            for (rows in episode["rows"] as JsonArray) {
                val raw = kma.with("shortest", rows).with("shortestPubDate", episode.getValue("issue"))
                val engine = AssistantEngine(AssistantReader { _, query, window, wanted, at ->
                    reader.read(raw, korea, query, window, wanted, at)
                }, clock = { now })
                for ((from, end, state) in listOf(Triple(dry, until, "wet"), Triple(wet, until, "wet"), Triple(dry, wet, "dry"))) {
                    val time = AssistantTime("interval", from = from, until = end)
                    val answer = engine.read(request(ReadOperation.PRECIPITATION, time))
                    assertEquals(state, answer.precipitation?.state, rows.toString())
                    assertEquals(Instant.parse(wet).takeIf { state == "wet" }, answer.precipitation?.onsetAt, rows.toString())
                    val expectedDay = if (state == "wet") episode.text("wetLocalDate") else episode.text("dryLocalDate")
                    assertEquals(expectedDay, answer.sites.single().window?.endLocalDate.toString())
                }
            }
        }
    }

    @Test
    fun domesticObservationSlotsKeepMinutesAndHandleTheMidnightGap() {
        val midnight = fixture("domestic-midnight")
        val reader = AssistantEvidence(setOf("KMA"))
        for (item in midnight.rows("observations")) {
            val expected = item.text("at")?.let(Instant::parse)
            val now = expected ?: Instant.parse(midnight.text("until"))
            val time = AssistantTime("now")
            val window = resolveTime(time, korea.zone, now) as TimeResolution.Window
            val raw = kma.with("current", item.obj("row").with("t1h", JsonPrimitive(2)))
                .with("currentPubDate", item.getValue("published"))
            val observed = reader.read(raw, korea, request(ReadOperation.WEATHER, time, "briefing"),
                window, setOf("temperature"), now).facts.firstOrNull { it.basis == "observed" }
            assertEquals(expected, observed?.observedAt, item.toString())
        }
        assertIs<TimeResolution.Invalid>(
            resolveTime(AssistantTime("civil", day = "2026-12-31", clock = "24:00"), korea.zone, at))
    }

    @Test
    fun airForecastGradeNeedsAnEligibleConcentrationFromTheSameRow() {
        val raw = airForecast("airkorea", "09:00", null)
        val orphan = readAir(raw, "airkorea")
        assertTrue(orphan.facts.isEmpty())
        assertTrue(orphan.gaps.any { it.metric == "pm25" && it.reason == "missing_field" })
        assertTrue(readAir(airForecast("airkorea", "09:00", -1), "airkorea").facts.isEmpty())
        assertTrue(readAir(airForecast("airkorea", "09:00", 0), "kaq").facts.isEmpty())
        val zero = readAir(airForecast("airkorea", "09:00", 0), "airkorea").facts
        assertEquals(listOf("pm25", "air_grade"), zero.map { it.metric })
        assertEquals(0.0, zero.first().value)
        assertEquals("AirKorea", zero.last().credit)
        assertEquals("pm25", zero.last().pollutant)
        assertEquals("airkorea", zero.last().standard)
        assertEquals(instant("07:00"), zero.last().expiresAt)
        assertEquals(zero.first().expiresAt, zero.last().expiresAt)
        assertEquals(listOf("pm25"), readAir(airForecast("kaq", "09:00", 0, grade = 5), "kaq").facts.map { it.metric })
        val aqicn = air.copy(units = units.copy(air = "aqicn"))
        val otherScale = airForecast("kaq", "09:00", 0, grade = 6)
        val qualifiedScale = otherScale.with("units", otherScale.obj("units").with("airUnit", JsonPrimitive("aqicn")))
        val kaqGrade = readAir(qualifiedScale, "kaq", query = aqicn).facts.single { it.metric == "air_grade" }
        assertEquals(6.0, kaqGrade.value)
        assertEquals("KAQ", kaqGrade.credit)
        assertEquals(listOf("pm25"), readAir(otherScale, "kaq", query = aqicn).facts.map { it.metric })
    }

    @Test
    fun currentAirAtTheForecastHourKeepsOnlyObservations() {
        val now = instant("06:00")
        val time = AssistantTime("now")
        val window = resolveTime(time, korea.zone, now) as TimeResolution.Window
        val raw = airForecast("airkorea", "09:00", 0)
        val result = AssistantEvidence(setOf("airkorea")).read(raw, korea, air.copy(time = time),
            window, setOf("pm25", "air_grade"), now)
        assertEquals(listOf("observed", "observed"), result.facts.map { it.basis })
    }

    @Test
    fun coordinatesFollowTheSourceSpecificBoundaries() {
        val time = AssistantTime("now")
        val window = resolveTime(time, korea.zone, at) as TimeResolution.Window
        val query = request(ReadOperation.WEATHER, time, "briefing")
        val reader = AssistantEvidence(setOf("KMA", "VC"))
        fun readKma(lat: Double, lon: Double) = reader.read(
            kma.with("location", JsonObject(mapOf("lat" to JsonPrimitive(lat), "long" to JsonPrimitive(lon)))),
            korea, query, window, setOf("temperature"), at,
        )
        assertTrue(readKma(37.5, 127.0).facts.isNotEmpty())
        assertTrue(readKma(37.500001, 127.0).facts.isEmpty())
        assertTrue(readKma(37.5, 127.000001).facts.isEmpty())

        val now = Instant.parse("2026-11-01T04:35:00Z")
        val vcTime = AssistantTime("interval", from = now.toString(), until = "2026-11-01T08:00:00Z")
        val vcWindow = resolveTime(vcTime, world.zone, now) as TimeResolution.Window
        fun readVc(lat: Double?, lon: Double) = reader.read(
            vc.with("location", JsonObject(mapOf("lat" to (lat?.let(::JsonPrimitive) ?: JsonNull), "lon" to JsonPrimitive(lon)))),
            world, rain.copy(time = vcTime), vcWindow, setOf("temperature"), now,
        )
        assertTrue(readVc(world.latitude + 0.0005, world.longitude - 0.0005).facts.isNotEmpty())
        assertTrue(readVc(world.latitude + 0.000502, world.longitude).facts.isEmpty())
        assertTrue(readVc(world.latitude, world.longitude - 0.000502).facts.isEmpty())
        assertTrue(readVc(null, world.longitude).facts.isEmpty())
        assertTrue(readVc(91.0, world.longitude).facts.isEmpty())
    }

    @Test
    fun kmaSkyPrefersOnlyAMatchingDongnaeSlot() {
        val time = AssistantTime("now")
        val window = resolveTime(time, korea.zone, at) as TimeResolution.Window
        val query = request(ReadOperation.WEATHER, time, "briefing")
        val reader = AssistantEvidence(setOf("KMA"))
        val current = kma.obj("current")
        fun sky(row: JsonObject): String? =
            reader.read(kma.with("current", row), korea, query, window, setOf("sky"), at).facts.singleOrNull()?.text
        val matching = JsonObject(mapOf("date" to JsonPrimitive("20261231"), "time" to JsonPrimitive(13), "sky" to JsonPrimitive(4)))
        assertEquals("overcast", sky(current.with("dongnae", matching)))
        assertNull(sky(current.with("dongnae", matching.with("time", JsonPrimitive(12)))))
        assertEquals("clear", sky(current.with("dongnae", matching.without("sky"))))
        assertEquals("clear", sky(current))
        assertNull(sky(current.with("dongnae", JsonNull)))
    }

    @Test
    fun unavailableWeatherAndPrecipitationExposeNoDetailOrRainState() = runTest {
        val engine = AssistantEngine(AssistantReader { _, _, _, _, _ ->
            ReadEvidence(emptyList(), listOf(AssistantGap("approval_missing")))
        }, clock = { at })
        for (query in listOf(rain, request(ReadOperation.WEATHER, AssistantTime("now"), "briefing"))) {
            val answer = engine.read(query)
            assertEquals("unavailable", answer.status)
            assertNull(answer.precipitation)
            assertNull(answer.detailUrl)
            assertTrue(answer.gaps.any { it.reason == "approval_missing" })
        }
        val phrases = AssistantPhrases()
        val malformed = AssistantAnswer("unavailable", precipitation = PrecipitationState("wet"),
            decision = AssistantDecision("recommend", "comfort", "proceed"))
        assertEquals(phrases.summary(AssistantAnswer("unavailable"), "en"), phrases.summary(malformed, "en"))
    }

    @Test
    fun airForecastLifetimeIsSourceSpecificAndExclusive() {
        for ((provider, issue) in listOf("airkorea" to "04:10", "kaq" to "22:10")) {
            val raw = airForecast(provider, issue, 0, issueDay = if (provider == "kaq") "30" else "31")
            assertTrue(readAir(raw, provider).facts.isEmpty(), provider)
            assertEquals(listOf("pm25", "air_grade"), readAir(raw, provider, at.minusSeconds(1)).facts.map { it.metric }, provider)
        }
    }

    @Test
    fun precipitationConflictsAndIncompleteCoverageSetAnswerStatus() = runTest {
        val dry = period("05:00", "06:00", "dry")
        val wet = period("06:00", "07:00", "rain")
        val conflict = period("05:30", "06:30", "snow")
        val conflicted = precipitation(dry, wet, conflict)
        assertEquals("unknown", conflicted.precipitation?.state)
        assertEquals("partial", conflicted.status)
        assertTrue(conflicted.gaps.any { it.reason == "coverage_mismatch" && it.metric == "precipitation_type" })
        val dryHole = precipitation(dry, period("07:00", "08:00", "dry"))
        assertEquals("unknown", dryHole.precipitation?.state)
        assertEquals("partial", dryHole.status)
        assertEquals(AssistantGap("gap", "precipitation_type", 0, from = instant("06:00"), until = instant("07:00")),
            dryHole.gaps.single())
        val wetHole = precipitation(wet)
        assertEquals("partial", wetHole.status)
        assertEquals("wet", wetHole.precipitation?.state)
        val covered = precipitation(dry, wet, period("07:00", "08:00", "rain"))
        assertEquals("ok", covered.status)
        assertEquals(instant("06:00"), covered.precipitation?.onsetAt)
        assertEquals("dry", precipitation(period("05:00", "08:00", "dry")).precipitation?.state)
    }

    @Test
    fun precipitationClipsFirstWetAndKeepsAntecedentsOutOfAnswerFacts() = runTest {
        val clipped = precipitation(period("04:30", "05:30", "rain"), period("05:30", "08:00", "dry"))
        assertEquals(instant("05:00"), clipped.precipitation?.firstWetAt)
        assertNull(clipped.precipitation?.onsetAt)
        val prior = period("04:00", "05:00", "dry")
        val wet = period("05:00", "06:00", "rain")
        val withPrior = precipitation(prior, wet)
        assertEquals(instant("05:00"), withPrior.precipitation?.onsetAt)
        assertEquals(listOf(instant("04:00"), instant("05:00")), withPrior.facts.map { it.from })
        for (mismatch in listOf(prior.copy(source = "VC"), prior.copy(issuedAt = at.minusSeconds(60)),
            prior.copy(issuedAt = null), prior.copy(from = instant("04:30")))) {
            val result = precipitation(mismatch, wet)
            assertNull(result.precipitation?.onsetAt)
            assertEquals(listOf(instant("05:00")), result.facts.map { it.from })
        }
        assertNull(precipitation(prior, prior.copy(issuedAt = at.minusSeconds(60)), wet).precipitation?.onsetAt)
        val unrelated = precipitation(prior, period("08:00", "09:00", "rain"))
        assertEquals("unavailable", unrelated.status)
        assertTrue(unrelated.facts.isEmpty())
        assertNull(unrelated.precipitation)
        assertNull(unrelated.detailUrl)
    }

    @Test
    fun precipitationAmountAndProbabilityWithoutForecastTypeAreUsefulButUnknown() = runTest {
        val span = period("05:00", "08:00", "rain")
        val amount = span.copy(metric = "precipitation_amount", unit = "mm", value = 2.0, text = null)
        val probability = span.copy(metric = "precipitation_probability", unit = "%", value = 0.0, text = null)
        val observed = span.copy(basis = "observed")
        val result = precipitation(amount, probability, observed)
        assertEquals("partial", result.status)
        assertEquals("unknown", result.precipitation?.state)
        assertEquals(listOf(2.0, 0.0), result.facts.mapNotNull { it.value })
        assertNull(result.precipitation?.firstWetAt)
        assertEquals("unknown", precipitation(amount).precipitation?.state)
    }

    @Test
    fun missingVcZoneAllowsQualifiedUtcHoursButNoCivilDaily() {
        val now = Instant.parse("2026-11-01T04:35:00Z")
        val time = AssistantTime("interval", from = now.toString(), until = "2026-11-01T08:00:00Z")
        val window = resolveTime(time, world.zone, now) as TimeResolution.Window
        val request = rain.copy(time = time)
        val wanted = setOf("temperature", "precipitation_amount", "precipitation_probability")
        val missing = vc.with("timezone", vc.obj("timezone").without("timezoneId"))
        val reader = AssistantEvidence(setOf("VC"))
        val expected = reader.read(vc, world, request, window, wanted, now)
        assertTrue(expected.facts.isNotEmpty())
        assertEquals(expected.facts, reader.read(missing, world, request, window, wanted, now).facts)
        val utcOnly = missing.without("daily").without("hourly").without("thisTime")
        assertEquals(expected.facts, reader.read(utcOnly, world, request, window, wanted, now).facts)
        val invalidTarget = AssistantTarget("fixture", "Fixture", world.latitude, world.longitude, "Unknown/Town", "US")
        assertTrue(reader.read(missing, invalidTarget, request, window, wanted, now).facts.isEmpty())
        val daily = reader.read(missing, world, request.copy(operation = ReadOperation.WEATHER, selection = "daily"), window, setOf("temperature"), now)
        assertTrue(daily.facts.isEmpty())
        assertEquals(listOf("unknown_zone"), daily.gaps.map { it.reason })
        for (bad in listOf(JsonPrimitive("Asia/Seoul"), JsonPrimitive("Unknown/Town"), JsonPrimitive(1), JsonNull)) {
            val invalid = vc.with("timezone", vc.obj("timezone").with("timezoneId", bad))
            val result = reader.read(invalid, world, request, window, wanted, now)
            assertTrue(result.facts.isEmpty())
            assertEquals(listOf("unknown_zone"), result.gaps.map { it.reason })
        }
    }

    @Test
    fun missingVcZoneAcceptsOnlyOffsetBearingObservations() {
        val now = Instant.parse("2026-11-01T04:35:00Z")
        val time = AssistantTime("now")
        val window = resolveTime(time, world.zone, now) as TimeResolution.Window
        val request = request(ReadOperation.WEATHER, time, "briefing")
        val reader = AssistantEvidence(setOf("VC"))
        fun readStamp(key: String, stamp: String): ReadEvidence {
            val current = vc.rows("thisTime").last().without("stnDateTime").without("dateObj").with(key, JsonPrimitive(stamp))
            val raw = vc.without("timezone").with("thisTime", JsonArray(listOf(current)))
            return reader.read(raw, world, request, window, setOf("temperature"), now)
        }
        for (key in listOf("stnDateTime", "dateObj")) {
            val observed = readStamp(key, "2026-11-01T00:31:00-04:00").facts.single()
            assertEquals(Instant.parse("2026-11-01T04:31:00Z"), observed.observedAt)
            val naive = readStamp(key, "2026.11.01 00:31")
            assertTrue(naive.facts.isEmpty())
            assertEquals(listOf("unknown_zone"), naive.gaps.map { it.reason })
        }
        val missing = vc.without("timezone").without("thisTime")
        val absent = reader.read(missing, world, request, window, setOf("temperature"), now)
        assertTrue(absent.facts.isEmpty())
        assertEquals(listOf("unknown_observation"), absent.gaps.map { it.reason })
    }

    @Test
    fun missingVcZoneStillUsesAnOffsetBearingAlternateTimestamp() {
        val now = Instant.parse("2026-11-01T04:35:00Z")
        val time = AssistantTime("now")
        val window = resolveTime(time, world.zone, now) as TimeResolution.Window
        val absolute = JsonPrimitive("2026-11-01T00:31:00-04:00")
        val civil = JsonPrimitive("2026.11.01 00:31")
        val current = vc.rows("thisTime").last().with("stnDateTime", civil).with("dateObj", absolute)
        val selected = JsonObject(mapOf(
            "source" to JsonPrimitive("openweather"),
            "last" to JsonObject(mapOf(
                "observedAt" to civil, "dataTime" to absolute, "pm25Value" to JsonPrimitive(0),
            )),
        ))
        val raw = vc.without("timezone").with("thisTime", JsonArray(listOf(current)))
            .with("airInfoList", JsonArray(listOf(selected)))
        val reader = AssistantEvidence(setOf("VC", "openweather"))
        val weather = reader.read(raw, world, request(ReadOperation.WEATHER, time, "briefing"), window, setOf("temperature"), now)
        val air = reader.read(raw, world, request(ReadOperation.AIR, time, "pm25"), window, setOf("pm25"), now)
        val observed = Instant.parse("2026-11-01T04:31:00Z")
        assertEquals(observed, weather.facts.single().observedAt)
        assertEquals(observed, air.facts.single().observedAt)
    }

    @Test
    fun stationObservationUsesFieldTimeSourceAndApproval() {
        val fresh = kmaStation("202612311307", "202612301307")
        val evidence = readStation(fresh, setOf("KMA_STATION_LIVE"))
        val temperature = evidence.facts.single { it.metric == "temperature" }
        assertEquals("KMA_STATION_LIVE", temperature.source)
        assertEquals("Korea Meteorological Administration", temperature.credit)
        assertEquals("108", temperature.stationId)
        assertEquals(instant("04:07"), temperature.observedAt)
        assertEquals(instant("07:07"), temperature.expiresAt)
        assertTrue(readStation(fresh, setOf("KMA")).facts.isEmpty())
        val stale = readStation(kmaStation("202612311010", "202612301010"), setOf("KMA", "KMA_STATION_LIVE"))
        assertTrue(stale.facts.isEmpty())
        assertTrue(stale.gaps.any { it.reason == "expired" && it.metric == "temperature" })
        val future = readStation(kmaStation("202612311311", "202612301311"), setOf("KMA", "KMA_STATION_LIVE"))
        assertTrue(future.facts.isEmpty())
        assertTrue(future.gaps.any { it.reason == "unknown_observation" && it.metric == "temperature" })
    }

    @Test
    fun yesterdayDeltaRequiresExactFieldTimeStationAndSourceParity() {
        val approved = setOf("KMA", "KMA_STATION_LIVE", "KMA_STATION_HOURLY")
        val delta = readStation(kmaStation("202612311307", "202612301307"), approved).facts.single { it.metric == "yesterday_delta" }
        assertEquals(-1.5, delta.value)
        assertEquals("derived", delta.basis)
        assertEquals("108", delta.stationId)
        assertEquals("KMA_STATION_LIVE", delta.source)
        assertEquals("Korea Meteorological Administration", delta.credit)
        assertEquals(instant("04:07"), delta.observedAt)
        for (raw in listOf(
            kmaStation("202612311307", "202612301306"),
            kmaStation("202612311307", "202612301307", priorId = 107),
            kmaStation("202612311307", "202612301307", priorSource = "KMA_STATION_HOURLY"),
            kmaStation("202612311307", "202612301307", priorSource = null),
        )) {
            val evidence = readStation(raw, approved)
            assertEquals(listOf("temperature"), evidence.facts.map { it.metric })
        }
    }

    @Test
    fun weekendDefaultsMatchTheTenCatalogZonesAndHonorOverrides() {
        val time = AssistantTime("civil", day = "weekend")
        for (zone in listOf("Asia/Seoul", "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Shanghai",
            "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Europe/Berlin")) {
            val window = assertIs<TimeResolution.Window>(resolveTime(time, zone, at), zone)
            assertEquals("2027-01-02", window.localDate.toString())
            assertEquals("2027-01-03", window.endLocalDate.toString())
        }
        assertEquals("weekend_convention", assertIs<TimeResolution.Clarification>(resolveTime(time, "Asia/Dubai", at)).reason)
        assertIs<TimeResolution.Window>(resolveTime(time, "Asia/Dubai", at, setOf("Asia/Dubai")))
        assertIs<TimeResolution.Clarification>(resolveTime(time, "Europe/Paris", at, emptySet()))
    }

    @Test
    fun overseasPrecipitationEngineFixtureSmoke() = runTest {
        val now = Instant.parse("2026-11-01T04:35:00Z")
        val request = rain.copy(places = listOf(AssistantPlace(name = "New York")), time = AssistantTime(
            "interval", from = now.toString(), until = "2026-11-01T08:00:00Z",
        ))
        val reader = AssistantEvidence(setOf("VC"))
        var reads = 0
        val engine = AssistantEngine(AssistantReader { target, call, window, wanted, at ->
            reads++
            // Rebind the reusable timing fixture to the catalog's three-decimal request point.
            val location = JsonObject(mapOf("lat" to JsonPrimitive(40.713), "lon" to JsonPrimitive(-74.006)))
            reader.read(vc.without("timezone").with("location", location), target, call, window, wanted, at)
        }, clock = { now })
        val answer = engine.read(request)
        assertEquals(1, reads)
        assertEquals("partial", answer.status)
        assertEquals("America/New_York", answer.sites.single().zone)
        assertEquals("unknown", answer.precipitation?.state)
        assertEquals(listOf(3.175, 0.0), answer.facts.filter { it.metric == "precipitation_amount" }.map { it.value })
        assertTrue(answer.gaps.any { it.metric == "precipitation_type" && it.reason == "gap" })
    }

    private fun request(operation: ReadOperation, time: AssistantTime, selection: String? = null) =
        AssistantRead(operation, "en", listOf(AssistantPlace(name = "Seoul")), time, selection, units = units)

    private fun readAir(raw: JsonObject, approval: String, now: Instant = at, query: AssistantRead = air): ReadEvidence =
        AssistantEvidence(setOf(approval)).read(raw, korea, query, precipitationWindow, setOf("pm25", "air_grade"), now)

    private fun airForecast(provider: String, issue: String, value: Int?, issueDay: String = "31", grade: Int = 2): JsonObject {
        val row = JsonObject(mapOf(
            "date" to JsonPrimitive("2026-12-31 15:00"), "pubDate" to JsonPrimitive("2026-12-$issueDay $issue"),
            "val" to (value?.let(::JsonPrimitive) ?: JsonNull), "grade" to JsonPrimitive(grade),
        ))
        val pollutant = JsonObject(mapOf("hourly" to JsonArray(listOf(row))))
        val selected = kma.rows("airInfoList").single().with("forecastSource", JsonPrimitive(provider))
            .with("pollutants", JsonObject(mapOf("pm25" to pollutant)))
        return kma.with("airInfoList", JsonArray(listOf(selected)))
    }

    private fun kmaStation(key: String, priorKey: String, priorId: Int = 108, priorSource: String? = "KMA_STATION_LIVE"): JsonObject {
        fun station(source: String, id: Int, stamp: String): JsonObject = JsonObject(mapOf(
            "t1h" to JsonObject(mapOf("source" to JsonPrimitive(source), "stationId" to JsonPrimitive(id), "key" to JsonPrimitive(stamp))),
        ))
        val current = kma.obj("current")
        val yesterday = current.obj("yesterday")
        val prior = if (priorSource == null) yesterday else yesterday.with("fieldObservations", station(priorSource, priorId, priorKey))
        return kma.with("current", current.with("fieldObservations", station("KMA_STATION_LIVE", 108, key)).with("yesterday", prior))
    }

    private fun readStation(raw: JsonObject, approvals: Set<String>): ReadEvidence {
        val time = AssistantTime("now")
        val window = resolveTime(time, korea.zone, at) as TimeResolution.Window
        return AssistantEvidence(approvals).read(raw, korea, request(ReadOperation.WEATHER, time, "briefing"),
            window, setOf("temperature", "yesterday_delta"), at)
    }

    private suspend fun precipitation(vararg facts: AssistantFact): AssistantAnswer =
        AssistantEngine(AssistantReader { _, _, _, _, _ -> ReadEvidence(facts.toList(), emptyList()) }, clock = { at }).read(rain)

    private fun period(from: String, until: String, type: String) =
        AssistantFact("precipitation_type", "category", "period", "KMA", "KMA", "forecast",
            instant(from), instant(until), at, instant("09:00"), issuedAt = at, text = type)

    private fun fixture(name: String) = Json.parseToJsonElement(checkNotNull(javaClass.getResourceAsStream("/$name.json"))
        .bufferedReader().use { it.readText() }) as JsonObject

    private fun instant(time: String) = Instant.parse("2026-12-31T$time:00Z")
    private fun JsonObject.with(key: String, value: JsonElement) = JsonObject(this + (key to value))
    private fun JsonObject.without(key: String) = JsonObject(this - key)
}
