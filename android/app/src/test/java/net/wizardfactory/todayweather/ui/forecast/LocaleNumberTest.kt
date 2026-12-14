package net.wizardfactory.todayweather.ui.forecast

import java.io.File
import java.util.TimeZone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.cityRecord
import net.wizardfactory.todayweather.core.domain.ForecastText
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.air.AirPage
import net.wizardfactory.todayweather.core.domain.air.AirScope
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.PageUnits
import net.wizardfactory.todayweather.core.domain.nation.NationPages
import net.wizardfactory.todayweather.core.model.NationResponse
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * AND-NUM-01 (#2613): the app's fractional values follow the device locale's decimal separator through the shared
 * [DeviceWeatherFormats.decimal] helper: a comma for de-DE, es-ES, fr-FR and pt-BR, a point for en-US and es-MX, and the
 * international point for an unsupported language. The values come from the Seoul fixture the store captures show.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LocaleNumberTest {
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val corpus = File(project, "../core-domain/src/test/resources/corpus")
    private val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))

    private fun city(): JsonObject {
        val raw = Json.parseToJsonElement(File(corpus, "inputs/kma-seoul.json").readText()).jsonObject
        // A fractional feels-like temperature, as the server can send.
        val current = JsonObject(raw["current"]!!.jsonObject + ("sensorytem" to JsonPrimitive(1.5)))
        // A fractional UV index, as the world-weather server copies it unrounded (AND-NUM-02).
        val mid = raw["midData"]!!.jsonObject
        val days = JsonArray(mid["dailyData"]!!.jsonArray.map { JsonObject(it.jsonObject + ("ultrv" to JsonPrimitive(6.4))) })
        val converted = WeatherConverter.convert(JsonObject(raw + ("current" to current) +
            ("midData" to JsonObject(mid + ("dailyData" to days)))))!!
        return cityRecord(seoul, WeatherEntry(WeatherRepository.merge(null, converted), 0))
    }

    private fun texts(tag: String) = ChartTexts(emptyMap(), DeviceWeatherFormats(listOf(tag)))
    private fun List<net.wizardfactory.todayweather.core.domain.forecast.TextRun>.joined() = joinToString("") { it.text }

    @Test
    fun forecastAirAndNationValuesFollowTheLocaleDecimalSeparator() {
        val expectations = mapOf("de-DE" to ',', "es-ES" to ',', "fr-FR" to ',', "pt-BR" to ',',
            "en-US" to '.', "es-MX" to '.', "it-IT" to '.')
        val failures = mutableListOf<String>()
        val metrics = ChartMetrics(411.0, 914.0)
        val nation = NationResponse(Json.parseToJsonElement(File(corpus, "inputs/nation.json").readText()).jsonObject)
        for ((tag, sep) in expectations) {
            val texts = texts(tag)
            fun check(what: String, actual: String?, expected: String) {
                if (actual == null || expected !in actual) failures += "$tag $what: expected '$expected' in '$actual'"
            }
            fun n(value: String) = value.replace('.', sep)

            val scope = ForecastScope(ForecastType.SHORT, metrics, fahrenheit = false, photoTheme = false,
                YesterdayText("same", "than %s", texts.formats), expandShortChart = false)
            scope.open(city(), 1, hasPush = false)
            val page = ForecastPage(scope, PageUnits("C", "m/s", "hPa", "km", "mm", "airkorea"), texts)
            val hero = page.hero!!.temperature
            if (hero != n("3.3")) failures += "$tag header temperature: expected '${n("3.3")}', was '$hero'"
            val rows = page.detailWeather!!.map { it.text.joined() }
            check("wind row", rows.firstOrNull { it.startsWith("LOC_WIND") }, n("2.3"))
            check("pressure row", rows.firstOrNull { it.startsWith("LOC_PRESSURE") }, n("1035.1"))
            check("feels-like row", rows.firstOrNull { it.startsWith("LOC_FEELS_LIKE") }, n("1.5"))
            check("yesterday row", rows.firstOrNull { it.startsWith("than") }, n("-2.3"))
            val air = page.detailAir!!.map { it.label + " " + it.text.joined() }
            check("O3 row", air.firstOrNull { it.startsWith("LOC_O3") }, n("0.013") + "ppm")
            check("CO row", air.firstOrNull { it.startsWith("LOC_CO") }, n("0.600") + "ppm")
            check("UV row", rows.firstOrNull { it.startsWith("LOC_UV") }, "(" + n("6.4") + ")")

            val daily = ForecastScope(ForecastType.MID, metrics, fahrenheit = false, photoTheme = false,
                YesterdayText("same", "than %s", texts.formats), expandShortChart = false)
            daily.open(city(), 1, hasPush = false)
            val uvDays = ForecastPage(daily, PageUnits("C", "m/s", "hPa", "km", "mm", "airkorea"), texts).dayDetails!!
                .flatMap { it.rows }.filter { it.label == "LOC_UV" }.map { it.value.joined() }
            if (uvDays.isEmpty() || uvDays.any { "(" + n("6.4") + ")" !in it }) failures += "$tag daily UV rows: $uvDays"

            val airScope = AirScope(metrics, "airkorea", TimeZone.getTimeZone("Asia/Seoul"))
            airScope.open(city(), "o3", 1, false)
            val airPage = AirPage(airScope, texts)
            check("Air tab main value", airPage.main?.value, n("0.0"))
            check("Air tab weather", airPage.main?.weather?.text, n("3.3"))
            check("Air tab stations", airPage.stations?.joinToString(" | ") { it.text }, n("0.0"))

            val weather = NationPages.weather(nation, Nationwide.Mode.SKY_TEMPERATURE, texts::decimal) { null }
                .flatMap { it.lines }.map { it.text }
            val wind = NationPages.weather(nation, Nationwide.Mode.WIND, texts::decimal) { null }.flatMap { it.lines }.map { it.text }
            val o3 = NationPages.air(nation, "o3", "airkorea", texts::decimal).flatMap { it.lines }.map { it.text }
            val other = if (sep == ',') '.' else ','
            for ((what, values) in listOf("nation temperature" to weather, "nation wind" to wind, "nation o3" to o3)) {
                val wrong = values.filter { other in it }
                if (wrong.isNotEmpty()) failures += "$tag $what: $wrong"
                if (values.none { sep in it }) failures += "$tag $what has no fractional value with '$sep': $values"
            }
        }
        assertTrue(failures.joinToString("\n"), failures.isEmpty())
    }

    @Test
    fun yesterdayDifferenceKeepsItsSignAndLocaleSeparator() {
        val current = JsonPrimitive(3.3)
        val yesterday = JsonObject(mapOf("t1h" to JsonPrimitive(0.8)))
        assertEquals("than +2,5", ForecastText.diffTodayYesterday(current, yesterday, false,
            YesterdayText("same", "than %s", texts("de-DE").formats)))
        assertEquals("than +2.5", ForecastText.diffTodayYesterday(current, yesterday, false,
            YesterdayText("same", "than %s", texts("en-US").formats)))
        assertEquals("than +2.5", ForecastText.diffTodayYesterday(current, yesterday, false, YesterdayText("same", "than %s")))
    }
}
