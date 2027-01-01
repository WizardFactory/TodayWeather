package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AssistantContractTest {
    private val units = AssistantUnits("C", "m/s", "mm", "airkorea")

    @Test
    fun sharedCivilTimeVectors() {
        val fixture = fixture("policy-time") as JsonObject
        val weekend = fixture.strings("weekendZones").toSet()
        val cases = fixture.rows("cases")
        assertEquals(27, cases.size)
        for (vector in cases) {
            val id = vector.text("id")
            val time = vector.obj("time").time()
            val zone = checkNotNull(vector.text("zone"))
            val at = Instant.parse(vector.text("requestAt"))
            val result = resolveTime(time, zone, at, weekend)
            if (vector["window"] != null) {
                val window = assertIs<TimeResolution.Window>(result, id)
                assertEquals(vector.strings("window"), listOf(window.from.toString(), window.until.toString(),
                    window.localDate.toString(), window.endLocalDate.toString()), id)
            } else {
                val clarification = assertIs<TimeResolution.Clarification>(result, id)
                assertEquals(vector.text("reason"), clarification.reason, id)
                val options = vector.rows("options").map {
                    TimeResolution.Option(checkNotNull(it.text("at")), checkNotNull(it.text("offset")))
                }
                assertEquals(options, clarification.options, id)
            }
        }
        val invalid = AssistantTime("civil", day = "2026-01-05", clock = "01:30", fold = "earlier")
        assertEquals(TimeResolution.Invalid, resolveTime(invalid, "Asia/Seoul", Instant.EPOCH))
        assertFalse(AssistantTime("civil", day = "today", endClock = "08:00").validShape())
        assertFalse(AssistantTime("interval", from = "2026-01-02T01:00:00Z", until = "2026-01-02T00:00:00Z").validShape())
    }

    @Test
    fun sharedDecisionsUseTheSamePolicyAndAreOffByDefault() {
        val vectors = fixture("policy-decisions") as JsonObject
        val at = Instant.parse(vectors.text("requestAt"))
        val time = vectors.obj("time").time()
        val sites = vectors.rows("sites").mapIndexed { index, site ->
            val zone = checkNotNull(site.text("zone"))
            AssistantSite(index, checkNotNull(site.text("id")), zone, "exact", resolveTime(time, zone, at) as TimeResolution.Window)
        }
        val cases = vectors.rows("advice") + vectors.rows("comparisons")
        assertTrue(cases.size >= 50)
        val policy = AssistantPolicy(vectors.text("policyVersion"), cases.mapNotNull { it.text("activity") ?: it.text("criterion") }.toSet())
        val defaults = vectors.obj("factDefaults")
        for (case in cases) {
            val activity = case.text("activity")
            val criterion = checkNotNull(activity ?: case.text("criterion"))
            val comparing = activity == null
            val selected = if (comparing) sites else sites.take(1)
            val request = AssistantRead(if (comparing) ReadOperation.COMPARE else ReadOperation.ADVICE, "en",
                selected.map { AssistantPlace(name = it.label) }, time, criterion, direction = case.text("direction"), units = units)
            val override = if (comparing) case.rows("measurements") else listOf(case.obj("measurements"))
            val metrics = vectors.obj("profiles").strings(checkNotNull(case.text("profile")))
            val facts = selected.flatMapIndexed { index, site ->
                val window = checkNotNull(site.window)
                metrics.mapNotNull { metric ->
                    val measurement = (if (metric in override[index]) override[index][metric] else vectors.obj("measurements")[metric]) as? JsonArray
                        ?: return@mapNotNull null
                    val reading = measurement[0] as JsonPrimitive
                    val unit = (measurement[1] as JsonPrimitive).content
                    val coverage = (measurement[2] as JsonPrimitive).content
                    val attributes = measurement.getOrNull(3) as? JsonObject ?: JsonObject(emptyMap())
                    val meta = JsonObject(defaults + attributes)
                    AssistantFact(metric, unit, coverage, checkNotNull(meta.text("source")), checkNotNull(meta.text("credit")),
                        checkNotNull(meta.text("basis")), window.from, if (coverage == "instant") window.from else window.until,
                        Instant.parse(meta.text("retrievedAt")), Instant.parse(meta.text("expiresAt")),
                        meta.text("issuedAt")?.let(Instant::parse), meta.text("observedAt")?.let(Instant::parse),
                        reading.takeUnless { it.isString }?.doubleOrNull, reading.takeIf { it.isString }?.content,
                        meta.text("standard"), inputIndex = index, id = "${index}_$metric")
                }
            }
            val actual = policy.evaluate(request, selected, facts, emptyList(), at)
            val id = case.text("id")
            assertEquals(case.text("reason"), actual.reason, id)
            if (comparing) {
                assertEquals(case.text("kind"), actual.kind, id)
                assertEquals(case.text("winner"), actual.winnerIndex?.let { index -> sites[index].label }, id)
            } else assertEquals(case.text("action"), actual.action, id)
            assertEquals("approval_missing", AssistantPolicy().evaluate(request, selected, facts, emptyList(), at).reason, id)
        }
    }

    @Test
    fun matchingPublicNamesChoicesExpiryAndNoWeatherOnClarification() = runTest {
        var time = Instant.parse("2026-12-31T04:05:00Z")
        var reads = 0
        val engine = AssistantEngine(AssistantReader { _, _, _, _, _ -> reads++; ReadEvidence(emptyList(), emptyList()) }, clock = { time })
        val base = AssistantRead(ReadOperation.LOCATION, "ko", listOf(AssistantPlace(name = "광주")), units = units)
        val ambiguous = engine.read(base)
        assertEquals("needs_location", ambiguous.status)
        assertEquals(setOf("광주광역시", "광주시"), ambiguous.choices.map { it.value.label }.toSet())
        assertTrue(ambiguous.choices.all { it.inputIndex == 0 && it.value.expiresAt == time.plusSeconds(120) })
        val selection = base.copy(places = listOf(AssistantPlace(ref = ambiguous.choices.first { it.value.label == "광주광역시" }.value.ref)))
        assertEquals("https://link.todayweather.ai/place/gwangju", engine.read(selection).detailUrl)
        time = time.plusSeconds(120)
        assertEquals("expired_ref", engine.read(selection).gaps.single().reason)
        val landmark = engine.read(base.copy(places = listOf(AssistantPlace(name = "Disneyland", country = "JP"))))
        assertEquals("ok", landmark.status)
        assertNull(landmark.detailUrl)
        val alias = engine.read(base.copy(places = listOf(AssistantPlace(name = "우리집"))))
        assertEquals("needs_location", alias.status)
        assertEquals("unknown_name", alias.gaps.single().reason)
        assertEquals("permission_required", engine.read(base.copy(places = listOf(AssistantPlace(device = "saved")))).status)
        val compare = base.copy(operation = ReadOperation.COMPARE, places = listOf(AssistantPlace(name = "Seoul"), AssistantPlace(name = "Gwangju")),
            time = AssistantTime("now"), selection = "temperature", direction = "lower")
        assertTrue(engine.read(compare).choices.all { it.inputIndex == 1 })
        assertEquals(0, reads)
    }

    @Test
    fun sharedPublicHintsAndPreviewVectors() = runTest {
        val at = Instant.parse("2026-12-31T04:05:00Z")
        val fixture = (fixture("locations") as JsonObject).obj("native")
        val engine = AssistantEngine(AssistantReader { _, _, _, _, _ -> ReadEvidence(emptyList(), emptyList()) }, clock = { at })
        val request = AssistantRead(ReadOperation.LOCATION, "en", listOf(AssistantPlace(name = "Gwangju")), units = units)
        for (key in listOf("query", "hinted")) {
            val input = fixture.obj(key)
            val place = AssistantPlace(input.text("query"), input.text("country"), input.text("locality"))
            val answer = engine.read(request.copy(language = checkNotNull(input.text("language")), places = listOf(place)))
            if (key == "query") {
                assertEquals("needs_location", answer.status)
                assertEquals(2, answer.choices.size)
            } else {
                assertEquals("ok", answer.status)
                assertEquals("광주시", answer.sites.single().label)
                assertNull(answer.detailUrl)
            }
        }

        for (row in (fixture("presentation-links") as JsonArray).filterIsInstance<JsonObject>()) {
            val target = row.obj("target")
            val selection = row.obj("selection")
            val place = AssistantTarget("fixture", "Fixture", checkNotNull(target.number("lat")), checkNotNull(target.number("lon")),
                "UTC", target.text("country"), slug = target.text("slug"))
            val operation = checkNotNull(row.text("operation"))
            val option = selection.text("view") ?: selection.text("pollutant")
            assertEquals(row.text("url")?.takeUnless { it.startsWith("https://link.todayweather.ai/loc?") },
                detailUrl(place, operation, option), row.text("name"))
            val private = AssistantTarget("private", "Synthetic private", place.latitude, place.longitude, "UTC", null, isPrivate = true)
            assertNull(detailUrl(private, operation, option))
        }
    }

    @Test
    fun localizedDiscoveryNamesResolveFromTheBundledCatalog() = runTest {
        val engine = AssistantEngine(AssistantReader { _, _, _, _, _ -> error("Location lookup does not read weather") })
        val examples = mapOf(
            "en" to listOf("Seoul", "Tokyo", "New York City", "Tokyo Disneyland"),
            "es" to listOf("Seúl", "Tokio", "Nueva York", "Tokyo Disneyland"),
            "ja" to listOf("ソウル", "東京", "ニューヨーク", "東京ディズニーランド"),
            "de" to listOf("Seoul", "Tokio", "New York", "Tokyo Disneyland"),
            "pt" to listOf("Seul", "Tóquio", "Nova Iorque", "Tokyo Disneyland"),
            "fr" to listOf("Séoul", "Tokyo", "New York", "Tokyo Disneyland"),
            "ko" to listOf("서울특별시", "도쿄", "뉴욕", "도쿄 디즈니랜드"),
        )
        for ((language, names) in examples) for (name in names) {
            val answer = engine.read(AssistantRead(ReadOperation.LOCATION, language, listOf(AssistantPlace(name = name)), units = units))
            assertEquals("ok", answer.status, "$language/$name")
        }
    }

    @Test
    fun sharedKoreaWireKeepsBoundsSourcesAndZeros() {
        val fixture = fixture("weather-wire") as JsonObject
        val raw = fixture.obj("korea")
        val reader = AssistantEvidence(setOf("KMA", "airkorea", "MFDS"))
        val target = AssistantTarget("fixture", "Synthetic city", 37.5, 127.0, "Asia/Seoul", "KR")
        val at = Instant.parse("2026-12-31T04:05:00Z")
        val base = AssistantRead(ReadOperation.WEATHER, "en", listOf(AssistantPlace(name = "Seoul")), AssistantTime("now"), "briefing", units = units)
        val now = resolveTime(checkNotNull(base.time), target.zone, at) as TimeResolution.Window
        val temp = reader.read(raw, target, base.copy(units = units.copy(temperature = "F")), now, setOf("yesterday_delta"), at)
        assertEquals(-2.7, checkNotNull(temp.facts.single().value), 0.00001)
        val air = reader.read(raw, target, base.copy(operation = ReadOperation.AIR, selection = "pm25"), now, setOf("pm25", "air_grade"), at)
        assertEquals(0.0, air.facts.first { it.metric == "pm25" }.value)
        assertEquals("airkorea", air.facts.first { it.metric == "air_grade" }.standard)
        val today = resolveTime(AssistantTime("civil", day = "today"), target.zone, at) as TimeResolution.Window
        val daily = reader.read(raw, target, base.copy(selection = "daily"), today, setOf("temperature", "uv", "food_safety"), at)
        assertEquals(listOf(-2.0, 4.0), daily.facts.filter { it.metric == "temperature" }.map { it.value })
        assertTrue(daily.facts.filter { it.metric == "temperature" }.all { it.issuedAt == null && it.coverage == "aggregate" })
        assertEquals(0.0, daily.facts.single { it.metric == "uv" }.value)
        val range = resolveTime(AssistantTime("interval", from = "2026-12-31T05:00:00Z", until = "2026-12-31T08:00:00Z"), target.zone, at)
            as TimeResolution.Window
        val rain = reader.read(raw, target, base.copy(operation = ReadOperation.PRECIPITATION, selection = null),
            range, setOf("precipitation_type", "precipitation_amount", "precipitation_probability"), at)
        assertEquals(Instant.parse(fixture.obj("expected").text("koreaOnset")), precipitationEvidence(rain.facts, range).first.onsetAt)
        assertTrue(rain.facts.any { it.metric == "precipitation_probability" && it.value == 0.0 && it.from == range.from })
        assertTrue(AssistantEvidence(emptySet()).read(raw, target, base, now, setOf("temperature"), at).facts.isEmpty())
    }

    @Test
    fun sharedOverseasWireUsesConverterAndDoesNotInventAnIssueOrOnset() {
        val raw = (fixture("overseas-hourly-evidence") as JsonObject).obj("qualified")
        val target = AssistantTarget("new-york", "New York", 40.71, -74.01, "America/New_York", "US")
        val at = Instant.parse("2026-11-01T04:35:00Z")
        val time = AssistantTime("interval", from = at.toString(), until = "2026-11-01T08:00:00Z")
        val request = AssistantRead(ReadOperation.PRECIPITATION, "en", listOf(AssistantPlace(name = "New York")), time, units = units)
        val window = resolveTime(time, target.zone, at) as TimeResolution.Window
        val reader = AssistantEvidence(setOf("VC"))
        val evidence = reader.read(raw, target, request, window, setOf("temperature", "precipitation_amount", "precipitation_probability"), at)
        assertTrue(evidence.facts.any { it.metric == "temperature" && it.value == -17.77777777777778 })
        assertEquals(listOf(3.175, 0.0), evidence.facts.filter { it.metric == "precipitation_amount" }.map { it.value })
        assertTrue(evidence.facts.all { it.issuedAt == null && it.expiresAt == Instant.parse("2026-11-01T10:31:00Z") })
        val rain = precipitationEvidence(evidence.facts, window).first
        assertEquals("unknown", rain.state)
        assertNull(rain.firstWetAt)
        assertNull(rain.onsetAt)
    }

    @Test
    fun remainingOverseasWireVectorsDoNotCreateUnqualifiedPeriods() {
        val cases = fixture("overseas-hourly-evidence") as JsonObject
        val reader = AssistantEvidence(setOf("VC"))
        val at = Instant.parse("2026-11-01T04:35:00Z")
        val time = AssistantTime("interval", from = at.toString(), until = "2026-11-01T10:00:00Z")
        val request = AssistantRead(ReadOperation.PRECIPITATION, "en", listOf(AssistantPlace(name = "New York")), time, units = units)
        val target = AssistantTarget("new-york", "New York", 40.71, -74.01, "America/New_York", "US")
        val window = resolveTime(time, target.zone, at) as TimeResolution.Window
        val wanted = setOf("temperature", "precipitation_amount", "precipitation_probability")
        val standard = reader.read(cases.obj("default"), target, request, window, wanted, at)
        assertTrue(standard.facts.any { it.metric == "precipitation_amount" && it.value == 3.175 })
        assertTrue(standard.facts.none { it.metric == "precipitation_probability" })
        val invalid = reader.read(cases.obj("mixedInvalid"), target, request, window, wanted, at)
        assertEquals(listOf(0.0), invalid.facts.filter { it.metric == "precipitation_amount" }.map { it.value })
        assertTrue(invalid.facts.none { it.metric == "precipitation_probability" })
        assertTrue(reader.read(cases.obj("legacy"), target, request, window, wanted, at).facts.isEmpty())
        val kathmandu = AssistantTarget("kathmandu", "Kathmandu", 27.71, 85.32, "Asia/Kathmandu", "NP")
        val fractionalWindow = resolveTime(time, kathmandu.zone, at) as TimeResolution.Window
        val fractional = reader.read(cases.obj("fractionalOffset"), kathmandu, request, fractionalWindow, wanted, at)
        assertEquals(Instant.parse("2026-11-01T04:15:00Z"), fractional.facts.first { it.metric == "precipitation_amount" }.from)
        assertTrue(fractional.facts.filter { it.metric == "precipitation_amount" }.all { it.value == 0.0 })
    }

    @Test
    fun everySharedReasonAndActionHasAStringInAllSevenLanguages() {
        val catalogs = Json.parseToJsonElement(resource("phrases")) as JsonObject
        val phrases = AssistantPhrases()
        assertEquals(languages, catalogs.keys)
        val english = catalogs.obj("en")
        for (language in languages) {
            for (section in listOf("reasons", "actions", "statuses", "metrics")) {
                assertEquals(english.obj(section).keys, catalogs.obj(language).obj(section).keys, "$language/$section")
                assertTrue(english.obj(section).keys.all { phrases.phrase(language, section, it).isNotBlank() })
            }
            assertTrue(phrases.summary(AssistantAnswer("unavailable", gaps = listOf(AssistantGap("approval_missing"))), language)
                .contains(phrases.phrase(language, "reasons", "approval_missing")))
        }
        assertEquals(7, languages.map { phrases.phrase(it, "reasons", "approval_missing") }.toSet().size)
    }

    private fun JsonObject.time() = AssistantTime(checkNotNull(text("kind")), text("at"), text("from"), text("until"),
        text("day"), text("clock"), text("zone"), text("endDay"), text("endClock"), text("fold"))

    private fun fixture(name: String) = Json.parseToJsonElement(checkNotNull(javaClass.getResourceAsStream("/$name.json"))
        .bufferedReader().use { it.readText() })
}
