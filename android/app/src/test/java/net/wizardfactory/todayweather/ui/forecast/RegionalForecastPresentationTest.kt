package net.wizardfactory.todayweather.ui.forecast

import android.text.format.DateFormat
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import java.text.SimpleDateFormat
import java.time.Instant
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.domain.HourlyPill
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.UnitSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-rUS-w384dp-h832dp-xhdpi")
class RegionalForecastPresentationTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val now = Instant.parse("2026-04-15T08:30:00Z").toEpochMilli()
    private val colors = ForecastColors.of(Theme.LIGHT, daily = false)

    @Test
    fun aemetWarningsUseProviderLevelsInAccessibleBannerAndDetails() {
        assertEquals(Color(0xFFFCE5E5), warningColors("rojo").second)
        assertEquals(Color(0xFFFFE6CC), warningColors("naranja").second)

        val source = CoordinateWarnings.Source("AEMET", CoordinateWarnings.State.Current, now, now + 60_000, json("{}"))
        val red = CoordinateWarnings.Warning("AEMET", "one", "Wind", now, now + 60_000, null,
            json("""{"level":"rojo","area":{"name":"Madrid"}}"""))
        val orange = red.copy(id = "two", event = "Rain", payload = json("""{"level":"naranja"}"""))
        val warnings = CoordinateWarnings(40.4, -3.7, now, listOf(source), listOf(red, orange))
        val forecast = forecast("ES", "{}", warnings = warnings)
        val open = mutableStateOf(false)
        rule.setContent {
            RegionalHighlights(forecast, colors, onWarning = { open.value = true }, onAir = {}, onMetric = {})
            if (open.value) RegionalWarningDetails(forecast, onClose = {}, onExternal = {})
        }
        rule.onNodeWithText("Wind · rojo", substring = true).assertHasClickAction().performClick()
        rule.onNodeWithText("rojo").assertExists()
        rule.onNodeWithText("naranja").assertExists()
        rule.onNodeWithText("Madrid").assertExists()
    }

    @Test
    fun stationOnlyHoursEnableAirAndKeepSameTimeObservationAndForecastSeparate() {
        val forecast = forecast("JP", stationAir(modelHours = true))
        assertTrue(forecast.hasAir)
        assertTrue(HourlyPill.AIR_POLLEN in forecast.policy.pills)
        rule.setContent { RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText("Observed air quality").assertExists()
        val time = SimpleDateFormat(DateFormat.getBestDateTimePattern(Locale.US, "yyyyMdjm"), Locale.US)
            .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(Instant.parse("2026-04-15T08:00:00Z").toEpochMilli()))
        rule.onNodeWithText("Tokyo station · $time · US EPA", substring = true).assertExists()
        rule.onNodeWithText("AQI 47", substring = true).assertExists()
        rule.onNodeWithText("PM₂.₅ 12.5 µg/m³", substring = true).assertExists()
        rule.onNodeWithText("O₃ 0.041 ppm", substring = true).assertExists()
        rule.onNodeWithText("Air quality forecast").assertExists()
        rule.onNodeWithText("AQI 89", substring = true).assertExists()
    }

    /** AND-AIRTIME-01: the station's reading and its hours share one locale date-time without seconds. */
    @Test
    @Config(qualifiers = "de-rDE-w384dp-h832dp-xhdpi")
    fun stationReadingAndHoursUseOneLocaleDateTimeWithoutSeconds() {
        val forecast = forecast("JP", stationAir(modelHours = false))
        rule.setContent { RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText("Tokyo station · 15.4.2026, 08:00 · US EPA", substring = true).assertExists()
        rule.onNodeWithText("15.4.2026, 08:00 · AQI 47", substring = true).assertExists()
        rule.onAllNodesWithText("08:00:00", substring = true).assertCountEquals(0)
        rule.onAllNodesWithText("2026-04-15T", substring = true).assertCountEquals(0)
    }

    /**
     * AND-NUM-04: AirKorea's local wall-clock readings, `24:00` (the midnight that starts the next day) included, read in
     * the city's zone; the station reading and its hours keep that wall clock.
     */
    @Test
    @Config(qualifiers = "de-rDE-w384dp-h832dp-xhdpi")
    fun airKoreaLocalReadingsKeepTheCityWallClock() {
        val forecast = forecast("KR", airKorea("중구" to "2026-11-08 00:00", "한강대로" to "2026-11-07 24:00"), zone = "Asia/Seoul")
        rule.setContent { RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText("중구 · 8.11.2026, 00:00 · AirKorea", substring = true).assertExists()
        rule.onNodeWithText("한강대로 · 8.11.2026, 00:00 · AirKorea", substring = true).assertExists()
        rule.onAllNodesWithText("7.11.2026, 23:00 · AQI 43", substring = true).assertCountEquals(2)
        rule.onAllNodesWithText("8.11.2026, 00:00 · AQI 40", substring = true).assertCountEquals(2)
    }

    /** AND-NUM-04: an instant shows in the city's zone, not UTC. */
    @Test
    @Config(qualifiers = "de-rDE-w384dp-h832dp-xhdpi")
    fun instantReadingsShowInTheCityZone() {
        val forecast = forecast("JP", stationAir(modelHours = false), zone = "Asia/Tokyo")
        rule.setContent { RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText("Tokyo station · 15.4.2026, 17:00 · US EPA", substring = true).assertExists()
        rule.onNodeWithText("15.4.2026, 17:00 · AQI 47", substring = true).assertExists()
    }

    /** AND-NUM-04: a reading time that cannot be read stays as the provider sent it. */
    @Test
    @Config(qualifiers = "de-rDE-w384dp-h832dp-xhdpi")
    fun unreadableReadingTimeKeepsTheProviderText() {
        val forecast = forecast("JP", stationAir(modelHours = false, observedAt = "soon"))
        rule.setContent { RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText("Tokyo station · soon · US EPA", substring = true).assertExists()
        rule.onNodeWithText("15.4.2026, 08:00 · AQI 47", substring = true).assertExists()
    }

    /** AND-NUM-04: an unsupported language falls back to the international date and time, still without seconds. */
    @Test
    @Config(qualifiers = "it-rIT-w384dp-h832dp-xhdpi")
    fun italianFallsBackToTheInternationalTime() = internationalTime()

    @Test
    @Config(qualifiers = "vi-rVN-w384dp-h832dp-xhdpi")
    fun vietnameseFallsBackToTheInternationalTime() = internationalTime()

    private fun internationalTime() {
        val forecast = forecast("JP", stationAir(modelHours = false))
        rule.setContent { RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText("Tokyo station · 2026-04-15 08:00 · US EPA", substring = true).assertExists()
        rule.onNodeWithText("2026-04-15 08:00 · AQI 47", substring = true).assertExists()
    }

    @Test
    fun observationOnlyStillEnablesAirDetailsAndPreservesOzonePrecision() {
        val forecast = forecast("JP", stationAir(modelHours = false))
        rule.setContent { RegionalAirDetails(forecast, "o3", onClose = {}) }
        rule.onNodeWithText("O₃ 0.041 ppm", substring = true).assertExists()
        rule.onNodeWithText("Air quality forecast").assertDoesNotExist()
        assertTrue(forecast.hasAir)
    }

    @Test
    fun wbgtPeakUsesTheNext24HoursAndAppliesCelsiusBoundaryInFahrenheit() {
        rule.setContent { highlights(wbgt(25.0, "F")) }
        rule.onNodeWithText("WBGT · 24h peak 77 °F · Warning").assertExists()
    }

    @Test
    @Config(qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
    fun wbgtSevereWarningStartsAt28CInKorean() {
        rule.setContent { highlights(wbgt(28.0, "C")) }
        rule.onNodeWithText("습구흑구온도(WBGT) · 24시간 최고 28 °C · 엄중 경계").assertExists()
    }

    @Test
    fun wbgtDangerStartsAt31C() {
        rule.setContent { highlights(wbgt(31.0, "C")) }
        rule.onNodeWithTag("regional-highlight-wbgt_heat").assertExists()
        rule.onNodeWithText("WBGT · 24h peak 31 °C · Danger").assertExists()
    }

    @Test
    fun domesticWarningDetailsDistinguishTheTwoSeogwipoZones() {
        val forecast = forecast("KR", """
            {"currentWeather":{"specialInfo":[
                {"weather":3,"weatherStr":"호우","level":2,"levelStr":"경보","locationName":"서귀포시남부"},
                {"weather":3,"weatherStr":"호우","level":2,"levelStr":"경보","locationName":"서귀포시동부"}
            ]}}
        """.trimIndent())
        rule.setContent { RegionalWarningDetails(forecast, onClose = {}, onExternal = {}) }
        rule.onNodeWithText("서귀포시남부").assertExists()
        rule.onNodeWithText("서귀포시동부").assertExists()
    }

    @Composable
    private fun highlights(forecast: RegionalForecast) =
        RegionalHighlights(forecast, colors, onWarning = {}, onAir = {}, onMetric = {})

    private fun wbgt(value: Double, unit: String) = forecast("JP", """
        {"hourlyDetails":[
            {"at":"2026-04-15T08:00:00Z","wbgtC":35},
            {"at":"2026-04-16T08:30:00Z","wbgtC":$value},
            {"at":"2026-04-16T09:00:00Z","wbgtC":35}
        ]}
    """.trimIndent(), unit)

    private fun airKorea(vararg stations: Pair<String, String>) = stations.joinToString(",", """{"airInfoList":[""", "]}") { (name, reading) ->
        """{"last":{"stationName":"$name","source":"airkorea","dataTime":"$reading"},
            "pollutants":{"aqi":{"hourly":[{"date":"2026-11-07 23:00","val":43},{"date":"2026-11-08 00:00","val":40}]}}}"""
    }

    private fun stationAir(modelHours: Boolean, observedAt: String = "2026-04-15T08:00:00Z"): String {
        val modelRow = if (modelHours) """,{"date":"2026-04-15T08:00:00Z","val":89,"pubDate":"2026-04-15T06:00:00Z"}""" else ""
        return """
            {"airInfoList":[{"last":{"stationName":"Tokyo station","source":"airnow","observedAt":"$observedAt"},
                "pollutants":{
                    "aqi":{"hourly":[{"date":"2026-04-15T08:00:00Z","val":47}$modelRow]},
                    "pm25":{"hourly":[{"date":"2026-04-15T08:00:00Z","val":12.5}]},
                    "o3":{"hourly":[{"date":"2026-04-15T08:00:00Z","val":0.041}]}
                }}]}
        """.trimIndent()
    }

    private fun forecast(country: String, data: String, unit: String = "C", warnings: CoordinateWarnings? = null,
                         zone: String = "UTC"): RegionalForecast {
        val weather = json(data)
        return RegionalForecast.of(WeatherEntry(weather, now, liveWeather = weather, timeZoneId = zone), country,
            UnitSettings.defaults(country).copy(temperatureUnit = unit), now, true, warnings, null, null)
    }

    private fun json(body: String) = Json.parseToJsonElement(body).jsonObject
}
