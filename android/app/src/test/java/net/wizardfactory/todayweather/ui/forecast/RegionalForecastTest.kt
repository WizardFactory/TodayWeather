package net.wizardfactory.todayweather.ui.forecast

import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.CoordinateAirForecast
import net.wizardfactory.todayweather.core.data.CoordinatePollenForecast
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.domain.HourlyPill
import net.wizardfactory.todayweather.core.domain.Tier1Key
import net.wizardfactory.todayweather.core.domain.WindKind
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import org.junit.Assert.*
import org.junit.Test

class RegionalForecastTest {
    private val now = Instant.parse("2026-04-15T08:30:00Z").toEpochMilli()
    private val units = UnitSettings.defaults("US")
    private val weather = json("""
        {
            "timeTable": [
                {"date":"20260415","time":11,"temp_c":23,"ftemp_c":26.2,"t3h":73,"wsd":6,"windSpd_ms":10.9,"pop":35},
                {"dateObj":"2026-04-15T10:00:00Z","temp_c":22,"wsd":5,"windSpd_ms":8}
            ],
            "hourlyDetails":[{"at":"2026-04-15T09:00:00Z","uvIndex":7,"wbgtC":27.5}],
            "dayChart":[{"values":[{"date":"20260415","tempMin_c":21,"tempMax_c":27,"tmn":70,"tmx":80,"pop":40,"precip":25.4}]}]
        }
    """)
    private val entry = WeatherEntry(weather, now, "F", timeZoneId = "Europe/Madrid",
        coordinatePollenForecastAvailable = true, windSpeedUnit = "bft", precipitationUnit = "in", liveWeather = weather)

    @Test
    fun explicitStationEvidenceUsesVisibleStationsOrTheRawSelection() {
        val point = Instant.parse("2027-01-02T11:17:23.250Z").toEpochMilli()
        val record = json("""
            {"source":"KMA","airInfoList":[{},{"last":{"stationName":"Model","dataTime":"2027-01-02 20:00",
              "pm25Value":-1,"aqiGrade":2},"pollutants":{"pm25":{"hourly":[
                {"date":"2027-01-02T20:17:23.250+09:00","pubDate":"2027-01-02 20:00","val":0}]}}},
              {"last":{"stationName":"Only PM10","dataTime":"2027-01-02 20:00","pm10Value":11}}]}
        """)
        fun forecast(at: Long) = RegionalForecast.of(WeatherEntry(record, at), "KR", UnitSettings.defaults("KR"), at,
            allowWarnings = false, warnings = null, air = null, pollen = null)
        assertFalse(regionalAirAvailable(forecast(point), "pm25", null, stationIndex = 0))
        assertTrue(regionalAirAvailable(forecast(point - 1), "pm25", null, stationIndex = 1))
        assertTrue(regionalAirAvailable(forecast(point), "pm25", null, stationIndex = 1))
        assertTrue(regionalAirAvailable(forecast(point), "pm25", null))
        assertFalse(regionalAirAvailable(forecast(point), "pm25", null, stationIndex = 2))
        assertFalse(regionalAirAvailable(forecast(point + 1), "pm25", null))
        assertTrue(regionalAirAvailable(forecast(point), "aqi", null, stationIndex = 1))
    }

    @Test
    fun sameHourReadingUsesTheRetainedHistoricalChartWithoutReplacingForecastHours() {
        val record = json("""
            {"timeTable":[{"date":"20261213","time":6,"t3h":2.7},{"date":"20261214","time":6,"t3h":6}],
             "timeChart":[{"name":"yesterday","values":[{"value":{"date":"20261212","time":6,"t3h":0.4}},
                           {"value":{"date":"20261213","time":6,"t3h":99}}]}]}
        """)
        val today = Instant.parse("2026-12-14T06:00:00+09:00").toEpochMilli()
        val yesterday = Instant.parse("2026-12-13T06:00:00+09:00").toEpochMilli()
        val forecast = RegionalForecast.of(WeatherEntry(record, today), "KR", UnitSettings.defaults("KR"), today,
            allowWarnings = false, warnings = null, air = null, pollen = null)
        assertEquals(listOf(6.0), forecast.hours.mapNotNull { it.metrics.tempC })
        assertEquals(listOf(0.4, 2.7, 6.0), forecast.readingHours.mapNotNull { it.metrics.tempC })
        assertEquals(0.4, forecast.priorSameHour(yesterday)?.metrics?.tempC)
        assertEquals(2.7, forecast.priorSameHour(today)?.metrics?.tempC)
    }

    @Test
    fun pastMeasuredZeroStaysDistinctFromMissingRainAndAForecastZero() {
        val record = json("""
            {"dayChart":[{"values":[{"date":"20261212"},
              {"date":"20261213","rn1":0}, {"date":"20261214","r06":0,"r06Hours":24}]}]}
        """)
        val now = Instant.parse("2026-12-14T06:00:00+09:00").toEpochMilli()
        val forecast = RegionalForecast.of(WeatherEntry(record, now), "KR", UnitSettings.defaults("KR"), now,
            allowWarnings = false, warnings = null, air = null, pollen = null)
        assertEquals(listOf(null, 0.0, 0.0), forecast.days.map { it.rainMm })
        assertEquals(listOf(null, "observed", "forecast"), forecast.days.map { it.rainBasis })
    }

    @Test
    fun fc2_fc3_fc5_fc7_fc9_joinsExactHoursAndUsesRawSiWithFahrenheitAndBeaufort() {
        val forecast = forecast("JP")
        assertEquals(listOf(Tier1Key.WBGT_HEAT, Tier1Key.UV), forecast.policy.tier1Keys)
        assertEquals(listOf(HourlyPill.WEATHER, HourlyPill.WIND, HourlyPill.FEELS), forecast.policy.pills)
        assertEquals(2, forecast.hours.size)
        val metrics = forecast.hours.first().metrics
        assertEquals(27.5, metrics.wbgtC!!, 0.0)
        assertEquals(10.9, metrics.windMps!!, 0.0)
        assertEquals(26.2, forecast.feelsPeak!!, 0.0)

        val windy = forecast("GB")
        assertEquals(Tier1Key.WIND_GUST, windy.policy.tier1Keys.first())
        assertEquals(WindKind.SUSTAINED, windy.policy.windKind)
        val day = forecast.days.single()
        assertEquals(21.0, day.lowC!!, 0.0)
        assertEquals(25.4, day.rainMm!!, 0.0)
        assertEquals(40.0, day.rainChance!!, 0.0)
    }

    @Test
    fun mn5_mn6_mn7_warningUsesEarliestBoundaryAndIssuerLink() {
        val row = CoordinateWarnings.Warning("AEMET", "one", "Wind", now - 1, now + 8000, now + 5000,
            json("""{"level":"orange","sourceUrl":"https://www.aemet.es/es/eltiempo/prediccion/avisos","area":{"name":"Madrid"}}"""))
        val source = CoordinateWarnings.Source("AEMET", CoordinateWarnings.State.Current, now, now + 3000, json("{}"))
        val warnings = CoordinateWarnings(40.4, -3.7, now, listOf(source), listOf(row))
        val active = forecast("ES", warnings = warnings)
        assertEquals(now + 3000, warnings.nextBoundary(now))
        assertEquals(now + 5000, active.warnings.single().end)
        assertEquals("https://www.aemet.es/es/eltiempo/prediccion/avisos", active.warnings.single().url)
        assertTrue(active.days.single().warning)
        assertFalse(forecast("ES", warnings = warnings, now = now + 3000).hasWarning)
        assertFalse(forecast("ES", warnings = warnings, online = false).days.single().warning)
        val forged = warnings.copy(warnings = listOf(row.copy(payload = json("""{"sourceUrl":"https://www.aemet.es@unrelated.invalid/"}"""))))
        assertEquals("https://www.aemet.es/en/eltiempo/prediccion/avisos", forecast("ES", forged).warnings.single().url)
    }

    @Test
    fun mn8_changedCurrentCoordinatesRejectOldWeatherMetadata() {
        val old = Location(40.4, -3.7)
        val place = Place(currentPosition = true, disable = false, location = Location(51.5, -0.12))
        val entries = mapOf("current" to entry.copy(responseLocation = old))
        assertNull(regionalEntry(place, entries))
        assertEquals(entries["current"], regionalEntry(place.copy(location = old), entries))
    }

    @Test
    fun pl1_pl2_pl4_pollenKeepsItsProviderScaleAndExpires() {
        val cams = CoordinatePollenForecast("CC BY 4.0", "ES", JsonArray(listOf(json("""
            {"dateLocal":"2026-04-15","hours":24,"plants":[{"code":"BIRCH","concentration":142.5}],"types":[]}
        """))), now + 86_400_000, "cams_europe", "Europe/Madrid", "grains/m3", "daily-max", "2026-04-15T00:00:00Z")
        val local = forecast("ES", pollen = cams).policy.coordinatePollen!!
        assertEquals("2026-04-15", local.date)
        assertEquals(142.5, local.plants.single().concentration!!, 0.0)
        assertNull(local.plants.single().index)
        val google = cams.copy(source = "google", attribution = "Google Maps", days = JsonArray(listOf(json("""
            {"dateUtc":"2026-04-15","plants":[{"code":"JAPANESE_CEDAR","index":4,"inSeason":true}],"types":[]}
        """))))
        val utc = forecast("ES", pollen = google).policy.coordinatePollen!!
        assertEquals("google", utc.source)
        assertEquals(4.0, utc.plants.single().index!!, 0.0)
        assertNull(utc.plants.single().concentration)
        assertNull(forecast("CO", pollen = google.copy(region = "CO")).policy.coordinatePollen)
        assertNull(forecast("ES", pollen = cams.copy(region = "FR")).policy.coordinatePollen)
        assertNull(forecast("ES", pollen = cams, now = cams.validUntilMillis).policy.coordinatePollen)
        assertNull(forecast("ES", pollen = cams, entry = entry.copy(coordinatePollenForecastAvailable = false)).policy.coordinatePollen)
    }

    @Test
    fun pl5_forecastOnlyAirRemainsSeparateFromObservations() {
        val air = CoordinateAirForecast("openweather", "OpenWeather", now + 3600000, null,
            JsonArray(listOf(json("""{"at":"2026-04-15T09:00:00Z","indexes":{"owm":4},"pollutants":{"pm25":32}}"""))))
        val forecast = forecast("MX", air = air)
        assertTrue(forecast.hasAir)
        assertTrue(forecast.airStations.isEmpty())
        assertEquals("openweather", forecast.airForecast?.source)
        assertEquals(Tier1Key.AQI, forecast.policy.tier1Keys.first())
        assertFalse(forecast("MX", air = air, now = air.validUntilMillis).hasAir)
    }

    private fun forecast(
        country: String, warnings: CoordinateWarnings? = null, pollen: CoordinatePollenForecast? = null,
        air: CoordinateAirForecast? = null, now: Long = this.now, online: Boolean = true, entry: WeatherEntry = this.entry,
    ) = RegionalForecast.of(entry, country, units, now, online, warnings, air, pollen)

    private fun json(body: String): JsonObject = Json.parseToJsonElement(body).jsonObject
}
