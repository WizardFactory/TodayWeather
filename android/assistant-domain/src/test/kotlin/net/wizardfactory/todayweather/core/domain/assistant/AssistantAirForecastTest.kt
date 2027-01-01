package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AssistantAirForecastTest {
    private val now = Instant.parse("2026-12-31T04:00:00Z")
    private val units = AssistantUnits("C", "m/s", "mm", "airkorea")
    private val kma = (Json.parseToJsonElement(checkNotNull(javaClass.getResource("/weather-wire.json")).readText()) as JsonObject)
        .obj("korea")
    private val pollutants = listOf("pm25", "pm10", "aqi")
    private val today = AssistantTime("civil", day = "today")
    private val tomorrow = AssistantTime("civil", day = "tomorrow")

    @Test
    fun observationsAndOtherPollutantsDoNotAnswerTodayOrTomorrow() = runTest {
        val observationOnly = kma.rows("airInfoList").single() - setOf("forecastSource", "forecastStationName", "pollutants")
        val raws = listOf(JsonObject(observationOnly), forecastFor("pm25"), forecastFor("pm10"))
        for (time in listOf(today, tomorrow)) for (metric in pollutants) {
            for (row in raws.filter { it.obj("pollutants").obj(metric).isEmpty() }) {
                val result = readKma(row, metric, time)
                assertEquals("unavailable", result.status, "$metric/${time.day}")
                assertTrue(result.facts.isEmpty(), "$metric/${time.day}")
                assertGap(result, metric, "missing_field")
            }
        }
    }

    @Test
    fun matchingForecastCanUseZeroAndTheStartButNotTheEndOfTheFutureWindow() = runTest {
        for (metric in listOf("pm25", "pm10")) {
            for ((time, rowAt) in listOf(
                today to "2026-12-31 13:00",
                tomorrow to "2027-01-01 00:00",
            )) {
                val answer = readKma(forecastFor(metric, rowAt), metric, time)
                assertEquals("ok", answer.status, "$metric/${time.day}")
                val reading = answer.facts.single { it.metric == metric }
                assertEquals("forecast", reading.basis)
                assertEquals(0.0, reading.value)
                assertEquals(if (time == today) now else Instant.parse("2026-12-31T15:00:00Z"), reading.from)
                assertEquals(metric, answer.facts.single { it.metric == "air_grade" }.pollutant)
            }
            for ((rowAt, time) in listOf(
                "2026-12-31 12:00" to today,
                "2027-01-01 00:00" to today,
                "2027-01-02 00:00" to tomorrow,
            )) {
                val answer = readKma(forecastFor(metric, rowAt), metric, time)
                assertEquals("unavailable", answer.status, "$metric/$rowAt")
                assertGap(answer, metric, "missing_field")
            }
        }
    }

    @Test
    fun missingExpiredOrUnqualifiedRowsLeaveSpecificEssentialGaps() = runTest {
        val good = forecastFor("pm25")
        val variants = listOf(
            "missing_field" to JsonObject(good - "forecastSource"),
            "missing_field" to JsonObject(good - "pollutants"),
            "missing_field" to forecastFor("pm25", value = JsonNull),
            "coverage_mismatch" to JsonObject(good - "forecastStationName"),
            "expired" to forecastFor("pm25", issue = "2026-12-31 04:00"),
        )
        for ((reason, row) in variants) {
            val answer = readKma(row, "pm25", today)
            assertEquals("unavailable", answer.status, reason)
            assertTrue(answer.facts.isEmpty(), reason)
            assertGap(answer, "pm25", reason)
        }
    }

    @Test
    fun nowRemainsObservationalForAllThreeMetrics() = runTest {
        for ((metric, value) in listOf("pm25" to 0.0, "pm10" to 20.0, "aqi" to 42.0)) {
            val result = readKma(forecastFor(metric), metric, AssistantTime("now"))
            assertEquals("ok", result.status, metric)
            assertTrue(result.facts.all { it.basis == "observed" && it.observedAt == now }, metric)
            assertEquals(value, result.facts.single { it.metric == metric }.value)
        }
    }

    @Test
    fun forecastRequirementSurvivesObservationContextAndUnrelatedGaps() = runTest {
        for (time in listOf(today, tomorrow)) for (metric in pollutants) {
            val context = fact(metric).copy(basis = "observed", observedAt = now, issuedAt = null)
            val sampleAt = if (time == today) now.plusSeconds(60) else Instant.parse("2026-12-31T15:01:00Z")
            val grade = fact("air_grade", sampleAt).copy(pollutant = metric, unit = "grade")
            val otherMetric = fact(if (metric == "pm25") "pm10" else "pm25", sampleAt)
            val unrelated = AssistantGap("coverage_mismatch", "air_grade", essential = false)
            val optional = AssistantGap("unknown_issue", metric, essential = false)
            for (evidence in listOf(
                ReadEvidence(listOf(context), emptyList()),
                ReadEvidence(listOf(context), listOf(optional)),
                ReadEvidence(listOf(grade, otherMetric), listOf(unrelated)),
            )) {
                val answer = engine(evidence).read(request(metric, time))
                assertEquals("partial", answer.status, "$metric/${time.day}")
                assertEquals(evidence.facts.map { it.basis }, answer.facts.map { it.basis })
                assertGap(answer, metric, "missing_field")
            }
        }
    }

    @Test
    fun forecastPeriodsMustIntersectTheFuturePortionAndPointsRespectItsLowerBound() = runTest {
        val metric = "pm25"
        val before = now.minusSeconds(3600)
        val future = now.plusSeconds(3600)
        val earlierPoint = fact(metric, before)
        val pastPeriod = earlierPoint.copy(coverage = "period", until = now)
        val crossingPeriod = pastPeriod.copy(until = future)
        for (evidence in listOf(earlierPoint, pastPeriod)) {
            val answer = engine(ReadEvidence(listOf(evidence), emptyList())).read(request(metric, today))
            assertEquals("unavailable", answer.status)
            assertTrue(answer.facts.isEmpty())
            assertGap(answer, metric, "missing_field")
        }
        for (evidence in listOf(fact(metric), crossingPeriod)) {
            val answer = engine(ReadEvidence(listOf(evidence), emptyList())).read(request(metric, today))
            assertEquals("ok", answer.status)
            assertTrue(answer.gaps.isEmpty())
        }
    }

    @Test
    fun futureAirComparisonAbstainsWithoutOutsideWindowObservationContext() = runTest {
        val observation = fact("aqi").copy(basis = "observed", observedAt = now, issuedAt = null)
        val policy = AssistantPolicy(AssistantPolicy().version, setOf("air_quality"))
        val engine = AssistantEngine(AssistantReader { _, _, _, _, _ -> ReadEvidence(listOf(observation), emptyList()) },
            clock = { now }, policy = policy)
        val answer = engine.read(AssistantRead(ReadOperation.COMPARE, "en",
            listOf(AssistantPlace(name = "Seoul"), AssistantPlace(name = "Busan")),
            AssistantTime("instant", at = now.plusSeconds(3600).toString()), "air_quality", direction = "lower", units = units))
        assertEquals("unavailable", answer.status)
        assertTrue(answer.facts.isEmpty())
        assertEquals(listOf(0, 1), answer.gaps.filter { it.metric == "aqi" && it.reason == "missing_field" }.map { it.inputIndex })
        assertEquals("abstain", answer.decision?.kind)
        assertNull(answer.decision?.winnerIndex)
    }

    private fun request(metric: String, time: AssistantTime) =
        AssistantRead(ReadOperation.AIR, "en", listOf(AssistantPlace(name = "Seoul")), time, metric, units = units)

    private fun engine(evidence: ReadEvidence) =
        AssistantEngine(AssistantReader { _, _, _, _, _ -> evidence }, clock = { now })

    private suspend fun readKma(air: JsonObject, metric: String, time: AssistantTime): AssistantAnswer {
        val reader = AssistantEvidence(setOf("airkorea", "KMA"))
        val engine = AssistantEngine(AssistantReader { target, request, window, wanted, at ->
            val point = JsonObject(mapOf("lat" to JsonPrimitive(target.latitude), "long" to JsonPrimitive(target.longitude)))
            val raw = JsonObject(kma + mapOf("location" to point, "airInfoList" to JsonArray(listOf(air))))
            reader.read(raw, target, request, window, wanted, at)
        }, clock = { now })
        return engine.read(request(metric, time))
    }

    private fun forecastFor(
        metric: String, date: String = "2026-12-31 14:00", issue: String = "2026-12-31 12:00",
        value: JsonPrimitive = JsonPrimitive(0),
    ): JsonObject {
        val row = JsonObject(mapOf("date" to JsonPrimitive(date), "pubDate" to JsonPrimitive(issue),
            "val" to value, "grade" to JsonPrimitive(1)))
        val pollutant = JsonObject(mapOf("hourly" to JsonArray(listOf(row))))
        return JsonObject(kma.rows("airInfoList").single() + ("pollutants" to JsonObject(mapOf(metric to pollutant))))
    }

    private fun fact(metric: String, from: Instant = now) =
        AssistantFact(metric, if (metric == "aqi") "index" else "µg/m³", "instant", "airkorea", "AirKorea",
            "forecast", from, from, now, now.plusSeconds(7200), issuedAt = now.minusSeconds(3600), value = 0.0)

    private fun assertGap(answer: AssistantAnswer, metric: String, reason: String) {
        assertEquals(listOf(AssistantGap(reason, metric, inputIndex = 0)),
            answer.gaps.filter { it.metric == metric && it.essential })
    }
}
