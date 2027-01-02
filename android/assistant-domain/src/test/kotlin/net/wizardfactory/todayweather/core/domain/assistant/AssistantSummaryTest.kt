package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AssistantSummaryTest {
    private val phrases = AssistantPhrases()
    private val utc = ZoneId.of("UTC")
    private val start = Instant.parse("2027-01-01T00:00:00Z")
    private val end = start.plusSeconds(86_400)

    @Test
    fun skyAndPollenAreReadableInAllSevenLanguages() {
        val sky = listOf("clear", "partly_cloudy", "mostly_cloudy", "overcast")
        val translated = mapOf(
            "en" to listOf("Clear", "Partly cloudy", "Mostly cloudy", "Overcast", "Oak"),
            "es" to listOf("Despejado", "Parcialmente nublado", "Mayormente nublado", "Cubierto", "Roble"),
            "ja" to listOf("晴れ", "時々曇り", "曇りがち", "曇り", "オーク"),
            "de" to listOf("Klar", "Teilweise bewölkt", "Überwiegend bewölkt", "Bedeckt", "Eiche"),
            "pt" to listOf("Céu limpo", "Parcialmente nublado", "Predominantemente nublado", "Encoberto", "Carvalho"),
            "fr" to listOf("Dégagé", "Partiellement nuageux", "Très nuageux", "Couvert", "Chêne"),
            "ko" to listOf("맑음", "구름 조금", "구름 많음", "흐림", "참나무"),
        )
        val items = sky.map { fact("sky", text = it) } + listOf(
            fact("pollen", text = "kma_oak_grade_2"),
            fact("pollen", text = "unsupported_internal_code"),
            fact("air_grade", number = 2.0, unit = "grade").copy(standard = "airkorea_who", pollutant = "pm25"),
        )
        for ((language, terms) in translated) {
            val summary = phrases.summary(answer(items), language)
            terms.forEach { assertTrue(it in summary, "$language: $it in $summary") }
            (sky + listOf("kma_oak_grade_2", "unsupported_internal_code", "airkorea_who", "2 grade")).forEach {
                assertFalse(it in summary, "$language: $it in $summary")
            }
            assertTrue("AirKorea WHO" in summary)
            assertTrue((if (language == "ko") "초미세먼지" else "PM2.5") in summary, summary)
        }
    }

    @Test
    fun indexedPollenUsesLocalizedPlantAndLevelOrGeneralLabel() {
        val plants = listOf("ALDER", "ASH", "BIRCH", "COTTONWOOD", "ELM", "MAPLE", "OLIVE", "JUNIPER",
            "OAK", "PINE", "CYPRESS_PINE", "HAZEL", "GRAMINALES", "RAGWEED", "MUGWORT",
            "JAPANESE_CEDAR", "JAPANESE_CYPRESS")
        val levelKeys = listOf("none", "very_low", "low", "moderate", "high", "very_high")
        for (language in listOf("en", "es", "ja", "de", "pt", "fr", "ko")) {
            val generic = phrases.phrase(language, "metrics", "pollen")
            fun reading(code: String): String {
                val summary = phrases.summary(answer(listOf(fact("pollen", text = code))), language)
                assertFalse(code in summary, summary)
                return summary
            }
            for ((index, key) in levelKeys.withIndex()) {
                val level = phrases.phrase(language, "levels", key)
                assertTrue("$generic: $level" in reading("plant_NOT_LISTED_index_$index"))
                for (plant in plants) {
                    val summary = reading("plant_${plant}_index_$index")
                    assertTrue(": $level" in summary, "$language $plant: $summary")
                    assertFalse("$generic: $level" in summary, "$language $plant: $summary")
                }
            }
        }
        val malformed = phrases.summary(answer(listOf(fact("pollen", text = "plant_OAK_index_6"))), "en")
        assertTrue("Reading unavailable" in malformed, malformed)
        val types = phrases.summary(answer(listOf(fact("pollen", text = "type_TREE_index_3"))), "pt")
        assertTrue("Árvores: Moderado" in types, types)
    }

    @Test
    fun warningsAndRiskLevelsUseTheDisplayCatalogWithoutChangingRankedProse() {
        val items = listOf(
            fact("warning", text = "none"),
            fact("warning", text = "severe_weather_warning"),
            fact("food_safety", number = 3.0, unit = "grade"),
            fact("precipitation_type", text = "rain"),
            fact("ranked_summary", text = "오후에는 바람이 강해집니다."),
        )
        val summary = phrases.summary(answer(items), "ko")
        for (phrase in listOf("특보 없음", "특보 발효", "식중독 위험 · 매우 높음", "강수 형태 · 비", "오후에는 바람이 강해집니다.")) {
            assertTrue(phrase in summary, summary)
        }
        assertFalse("severe_weather_warning" in summary, summary)
        assertFalse("3 grade" in summary, summary)
    }

    @Test
    fun sevenDaysOfExtremaSurviveTheHourlyLimitAndShareOneCredit() {
        val days = (1..7).map { LocalDate.of(2027, 1, it) }
        val extrema = days.flatMap { day ->
            val from = day.atStartOfDay(utc).toInstant()
            val until = day.plusDays(1).atStartOfDay(utc).toInstant()
            listOf(
                fact("temperature", from, until, -day.dayOfMonth.toDouble(), unit = "C").copy(coverage = "aggregate", statistic = "min"),
                fact("temperature", from, until, 10.0 + day.dayOfMonth, unit = "C").copy(coverage = "aggregate", statistic = "max"),
            )
        }
        val hourly = (0..8).map { fact("temperature", start.plusSeconds(3600L * it), number = it.toDouble(), unit = "C") }
        val summary = phrases.summary(answer(hourly + extrema, until = end.plusSeconds(6 * 86_400)), "en")
        for (day in days) {
            val expected = "Low -${day.dayOfMonth} °C · High ${day.dayOfMonth + 10} °C"
            assertTrue(summary.lineSequence().any { it.contains("Jan ${day.dayOfMonth}, 2027") && it.contains(expected) }, summary)
        }
        assertEquals(1, Regex("Forecast Service").findAll(summary).count(), summary)
        assertTrue("More readings are available in the detailed results." in summary)
        assertFalse(phrases.phrase("en", "labels", "more") in summary)
    }

    @Test
    fun singleDayAndLocalTimeUseOneDateAndOneCredit() {
        val morning = start.plusSeconds(10 * 3600)
        val later = start.plusSeconds(11 * 3600)
        val summary = phrases.summary(answer(listOf(
            fact("temperature", morning, number = 2.0, unit = "C"),
            fact("precipitation_amount", morning, later, 1.5, unit = "mm"),
        )).copy(precipitation = PrecipitationState("wet", firstWetAt = later)), "en")
        assertEquals(1, Regex("Jan 1, 2027").findAll(summary).count(), summary)
        assertEquals(1, Regex("Forecast Service").findAll(summary).count())
        assertTrue("10:00" in summary && "11:00" in summary, summary)
        assertFalse("2027-01-01T" in summary, summary)
    }

    @Test
    fun aNewDateIsPrintedOnceForConsecutiveHourlyReadings() {
        val laterDay = end.plusSeconds(8 * 3600)
        val summary = phrases.summary(answer(listOf(
            fact("temperature", laterDay, number = 2.0, unit = "C"),
            fact("temperature", laterDay.plusSeconds(3600), number = 3.0, unit = "C"),
        ), until = end.plusSeconds(2 * 86_400)), "en")
        assertEquals(1, Regex("Jan 2, 2027").findAll(summary).count(), summary)
        assertTrue("8:00" in summary && "9:00" in summary, summary)
    }

    @Test
    fun repeatedLocalHoursKeepTheOffsetsForFactsAndTimeChoices() {
        val zone = ZoneId.of("America/New_York")
        val earlier = Instant.parse("2026-11-01T05:30:00Z")
        val later = Instant.parse("2026-11-01T06:30:00Z")
        val summary = phrases.summary(answer(listOf(
            fact("temperature", earlier, number = 5.0, unit = "C"),
            fact("temperature", later, number = 6.0, unit = "C"),
        ), zone, earlier, later.plusSeconds(1800)), "en")
        assertTrue(summary.lines().any { "5 °C" in it && "1:30" in it && "-04:00" in it }, summary)
        assertTrue(summary.lines().any { "6 °C" in it && "1:30" in it && "-05:00" in it }, summary)
        assertFalse("T01:30" in summary, summary)

        val choices = AssistantAnswer("needs_time", timeChoices = listOf(IndexedTimeChoice(0,
            TimeResolution.Clarification("time_fold", zone.id, "2026-11-01", "01:30", listOf(
                TimeResolution.Option("2026-11-01T01:30:00-04:00", "-04:00"),
                TimeResolution.Option("2026-11-01T01:30:00-05:00", "-05:00"),
            )),
        )))
        val choiceSummary = phrases.summary(choices, "en")
        assertTrue("-04:00" in choiceSummary && "-05:00" in choiceSummary, choiceSummary)
        assertFalse("T01:30" in choiceSummary, choiceSummary)
    }

    private fun answer(
        facts: List<AssistantFact>,
        zone: ZoneId = utc,
        from: Instant = start,
        until: Instant = end,
    ) = AssistantAnswer("ok", listOf(AssistantSite(0, "Test City", zone.id, "exact", TimeResolution.Window(zone, from, until))), facts)

    private fun fact(
        metric: String,
        from: Instant = start,
        until: Instant = from,
        number: Double? = null,
        text: String? = null,
        unit: String = "category",
    ) = AssistantFact(metric, unit, if (from == until) "instant" else "period", "Fixture", "Forecast Service", "forecast",
        from, until, start, end, value = number, text = text)
}
