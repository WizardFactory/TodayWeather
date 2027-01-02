package net.wizardfactory.todayweather.ui.forecast

import android.content.res.Configuration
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
import net.wizardfactory.todayweather.core.data.ForecastPresentation
import net.wizardfactory.todayweather.core.domain.ForecastSelectionFact
import net.wizardfactory.todayweather.core.domain.ForecastSelectionInput
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.domain.ForecastSelector
import net.wizardfactory.todayweather.core.domain.VigilancePeriod
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.domain.HourlyPill
import net.wizardfactory.todayweather.core.domain.share.ShareMessage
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
    fun warningDetailsUseExplicitUtcUntilTheCityZoneIsKnown() {
        val source = CoordinateWarnings.Source("AEMET", CoordinateWarnings.State.Current, now - 1_800_000,
            now + 1_800_000, json("{}"))
        val warning = CoordinateWarnings.Warning("AEMET", "one", "Wind", now - 1_800_000,
            now + 5_400_000, null, json("""{"area":{"name":"Madrid"}}"""))
        val warnings = CoordinateWarnings(40.4, -3.7, now, listOf(source), listOf(warning))
        val weather = json("""{"dayChart":[{"values":[{"date":"20260415","tmn":10,"tmx":20}]}]}""")
        val entry = WeatherEntry(weather, now, liveWeather = weather)
        val withZone = mutableStateOf(false)
        rule.setContent {
            val forecast = RegionalForecast.of(entry.copy(timeZoneId = "Atlantic/Canary".takeIf { withZone.value }),
                null, UnitSettings.defaults("ES"), now, true, warnings, null, null)
            assertEquals(if (withZone.value) "Atlantic/Canary" else null, forecast.warningZone?.id)
            assertEquals(withZone.value, forecast.days.single().warning)
            RegionalWarningDetails(forecast, onClose = {}, onExternal = {})
        }
        rule.onAllNodesWithText("UTC", substring = true).assertCountEquals(2)
        rule.onNodeWithText("Madrid").assertExists()
        rule.runOnIdle { withZone.value = true }
        rule.onAllNodesWithText("UTC", substring = true).assertCountEquals(0)
        rule.onNodeWithText("Madrid").assertExists()
    }

    @Test
    fun frenchRangeSharesHighThenLowOnCivilDate() {
        val date = Instant.parse("2026-12-13T23:00:00Z").toEpochMilli()
        val instant = Instant.parse("2026-12-14T00:20:00Z").toEpochMilli()
        val range = ForecastSelectionFact("day-range", "range", "range", null, date,
            untilMs = date + 86_400_000L, lowC = 6.4, highC = 10.4)
        val scope = ForecastSelectionScope("paris", "FR", "1", "fr-FR", "airnow", "v000903", "live")
        val decision = ForecastSelector.select(scope, ForecastSelectionInput(listOf(range)), instant)
        val shown = ForecastPresentation.build(decision, emptyList(), emptyList(), instant,
            TimeZone.getTimeZone("Europe/Paris"), UnitSettings("C", "km/h", "hPa", "km", "mm", "airnow"), Locale.FRANCE) {
            if (it == "LOC_FORECAST_RANGE") "Maximale {high}, minimale {low}" else it
        }
        val text = shown.messages.single().text
        assertTrue(text.contains("Maximale 10,4°C, minimale 6,4°C"))
        assertTrue(!text.contains("0:00"))
        val city = json("""{"name":"Paris","location":{"lat":48.86,"long":2.35}}""")
        val share = ShareMessage.build(city, ShareMessage.Texts("Actuel", "Maximale", "Minimale", "TodayWeather"),
            now = instant, forecastMessages = shown.messages.map { it.text })
        assertTrue(share.orEmpty().contains(text))
    }

    @Test
    fun frenchWarningRemainderAndPeriodMaximumUseTheCatalogInScreenAndShare() {
        val start = now - 3_600_000L
        val end = now + 21_600_000L
        val locale = Locale.FRANCE
        val context = rule.activity.createConfigurationContext(Configuration(rule.activity.resources.configuration).apply {
            setLocale(locale)
        })
        fun warning(id: String, event: String, code: String, grade: String, maximum: Boolean): CoordinateWarnings.Warning {
            val startKey = if (maximum) "periodStartsAt" else "onsetAt"
            return CoordinateWarnings.Warning("meteo-france", id, event, start, end, end, json(
                """{"$startKey":"${Instant.ofEpochMilli(start)}","severity":"$grade","eventCode":"$code","area":{"type":"department","code":"75"}}""",
            ))
        }
        fun render(rows: List<CoordinateWarnings.Warning>, maximum: Boolean): ForecastPresentation {
            val facts = rows.map { warning ->
                val code = warning.payload.getValue("eventCode").toString().trim('"')
                val grade = warning.payload.getValue("severity").toString().trim('"')
                ForecastSelectionFact(warning.id, "warning", "warning", null, now, untilMs = end,
                    eligibleUntilMs = now + 60_000, source = "meteo-france", action = "warnings",
                    hazard = "meteo-france:75:$code", periodStartMs = start,
                    vigilance = VigilancePeriod(warning.id, "75", code, grade,
                        if (maximum) "period-maximum" else "interval", start, end))
            }
            val scope = ForecastSelectionScope("paris", "FR", "1", "fr-FR", "airnow", "v000903", "live")
            val decision = ForecastSelector.select(scope, ForecastSelectionInput(facts), now)
            return ForecastPresentation.build(decision, rows, emptyList(), now, TimeZone.getTimeZone("Europe/Paris"),
                UnitSettings("C", "km/h", "hPa", "km", "mm", "airnow"), locale) { forecastMessageText(context, it) }
        }
        val tier = render(listOf(warning("low", "Vent", "1", "Jaune", false),
            warning("high", "Orages", "3", "Rouge", false)), maximum = false)
        val flood = render(listOf(warning("flood", "Crues", "4", "Orange", true)), maximum = true)
        val tierText = tier.messages.single().text
        val floodText = flood.messages.single().text
        assertTrue(tierText.contains("Autres phénomènes : 1"))
        assertTrue(floodText.contains("Niveau maximal de la période"))
        assertTrue(!Regex("\\d{1,2}:\\d{2}").containsMatchIn(floodText))
        assertTrue(!floodText.contains("quotidien"))
        rule.setContent { ForecastMessages(flood.messages, colors, onAction = {}, onWarning = {}) }
        rule.onNodeWithText(floodText).assertHasClickAction()
        for (projection in listOf(tier, flood)) {
            val city = json("""{"name":"Paris","location":{"lat":48.86,"long":2.35}}""")
            val share = ShareMessage.build(city, ShareMessage.Texts("Actuel", "Maximale", "Minimale", "TodayWeather"),
                now = now, forecastMessages = projection.messages.map { it.text })
            assertTrue(share.orEmpty().contains(projection.messages.single().text))
        }
    }

    @Test
    fun frenchCurrentLevelAndLaterPeakShareOneAccessibleAction() {
        assertFrenchLead("Jaune", "Jaune")
    }

    @Test
    fun frenchUnknownLevelRetainsTheLeadAndNamesTheLaterAlert() {
        assertFrenchLead("red", null)
    }

    private fun assertFrenchLead(rawGrade: String, knownGrade: String?) {
        val source = CoordinateWarnings.Source("meteo-france", CoordinateWarnings.State.Current, now, now + 60_000, json("{}"))
        fun period(id: String, grade: String, starts: Long, ends: Long) = CoordinateWarnings.Warning(
            "meteo-france", id, "Orages", now, ends, ends,
            json("""{"onsetAt":"${Instant.ofEpochMilli(starts)}","severity":"$grade","eventCode":"3","area":{"type":"department","code":"75"}}"""),
        )
        val current = period("current", rawGrade, now - 3_600_000, now + 3_600_000)
        val peak = period("peak", "Rouge", now + 3_600_000, now + 7_200_000)
        val response = CoordinateWarnings(48.85, 2.35, now, listOf(source), listOf(peak, current))
        val input = ForecastSelectionInput(listOf(
            ForecastSelectionFact("peak", "warning", "warning", null, now,
                untilMs = peak.effectiveEnd, eligibleUntilMs = now + 60_000, source = "meteo-france", action = "warnings",
                hazard = "meteo-france:75:3", periodStartMs = now + 3_600_000,
                vigilance = VigilancePeriod("peak", "75", "3", "Rouge", "interval", now + 3_600_000, peak.effectiveEnd)),
            ForecastSelectionFact("current", "warning", "warning", null, now,
                untilMs = current.effectiveEnd, eligibleUntilMs = now + 60_000, source = "meteo-france", action = "warnings",
                hazard = "meteo-france:75:3", periodStartMs = now - 3_600_000,
                vigilance = VigilancePeriod("current", "75", "3", knownGrade, "interval", now - 3_600_000, current.effectiveEnd)),
        ))
        val decision = ForecastSelector.select(ForecastSelectionScope("paris", "FR", "1", "fr", "airnow", "v000903", "live"), input, now)
        val presentation = ForecastPresentation.build(decision, response.warnings, emptyList(), now,
            TimeZone.getTimeZone("Europe/Paris"), UnitSettings("C", "km/h", "hPa", "km", "mm", "airnow"), Locale.FRANCE) { forecastMessageText(rule.activity, it) }
        rule.setContent { ForecastMessages(presentation.messages, colors, onAction = {}, onWarning = {}) }
        rule.onNodeWithTag("regional-warning").assertHasClickAction()
        rule.onNodeWithText("Orages", substring = true).assertExists()
        if (knownGrade != null) rule.onNodeWithText(knownGrade, substring = true).assertExists()
        rule.onNodeWithText("Rouge", substring = true).assertExists()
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

    @Test
    fun gradeOnlyExplicitAirShowsTheActualScaleAndHidesCoveredStatus() {
        val units = mutableStateOf("airnow")
        val covered = mutableStateOf(false)
        val wire = json("""
            {"airInfoList":[{},{"last":{"stationName":"Madrid North","dataTime":"2026-04-15T08:27:23.456Z",
              "source":"airnow","aqiValue":-100,"aqiGrade":5,"aqiStr":"—"}},
              {"last":{"stationName":"Madrid South","dataTime":"2026-04-15T08:27:23.456Z",
              "source":"airnow","aqiGrade":6,"aqiStr":"  "}},
              {"last":{"stationName":"Invalid grade","dataTime":"2026-04-15T08:27:23.456Z",
              "source":"airnow","aqiGrade":7,"aqiStr":"Unsupported label"}}]}
        """)
        rule.setContent {
            val forecast = RegionalForecast.of(WeatherEntry(wire, now, liveWeather = wire), "ES",
                UnitSettings.defaults("ES").copy(airUnit = units.value), now, true, null, null, null)
            RegionalAirDetails(forecast, "aqi", explicit = true, covered = covered.value, onClose = {})
        }
        rule.onNodeWithText("Madrid North", substring = true).assertExists()
        rule.onNodeWithText("Very unhealthy", substring = true).assertExists()
        rule.onNodeWithText("Hazardous", substring = true).assertExists()
        rule.onNodeWithText("Unsupported label", substring = true).assertDoesNotExist()
        rule.onNodeWithTag("regional-air-unavailable").assertDoesNotExist()
        rule.runOnIdle { units.value = "airkorea" }
        rule.onNodeWithTag("regional-air-unavailable").assertExists()
        rule.onNodeWithText("Very unhealthy", substring = true).assertDoesNotExist()
        rule.runOnIdle { covered.value = true }
        rule.onNodeWithTag("regional-air-unavailable", useUnmergedTree = true).assertDoesNotExist()
        rule.runOnIdle { covered.value = false }
        rule.onNodeWithTag("regional-air-unavailable").assertExists()
    }

    private fun forecast(country: String, data: String, unit: String = "C", warnings: CoordinateWarnings? = null,
                         zone: String = "UTC"): RegionalForecast {
        val weather = json(data)
        return RegionalForecast.of(WeatherEntry(weather, now, liveWeather = weather, timeZoneId = zone), country,
            UnitSettings.defaults(country).copy(temperatureUnit = unit), now, true, warnings, null, null)
    }

    private fun json(body: String) = Json.parseToJsonElement(body).jsonObject
}
