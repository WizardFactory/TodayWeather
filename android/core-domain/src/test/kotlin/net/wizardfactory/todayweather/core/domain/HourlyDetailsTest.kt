package net.wizardfactory.todayweather.core.domain

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.core.model.PlaceWeather
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HourlyDetailsTest {
    private fun fixture(): JsonObject {
        val repo = File(System.getProperty("tw.projectDir")).parentFile.parentFile
        val file = File(repo, "server/test/offline/fixtures/overseas-hourly-evidence.json")
        return Json.parseToJsonElement(file.readText()) as JsonObject
    }

    private fun convert(payload: JsonElement?) =
        PlaceWeather(requireNotNull(WeatherConverter.convert(requireNotNull(payload))))

    @Test
    fun convertsSupplementalForecastWithoutChangingTheChart() {
        val input = Json.parseToJsonElement(
            """{"daily":[],"hourly":[],"thisTime":[{},{}],"pubDate":{"VC":{}},"hourlyDetails":[
              {"at":"2026-09-23T08:00:00.000Z","uvIndex":0,"windGustMps":8,"wbgtC":-3}
            ]}"""
        ) as JsonObject
        val weather = PlaceWeather(requireNotNull(WeatherConverter.convert(input)))
        val detail = weather.hourlyDetails.single()
        assertEquals("2026-09-23T08:00:00.000Z", detail.at)
        assertEquals(0.0, detail.uvIndex)
        assertEquals(8.0, detail.windGustMps)
        assertEquals(-3.0, detail.wbgtC)
        assertNull(detail.severeRisk)

        val legacy = PlaceWeather(requireNotNull(WeatherConverter.convert(JsonObject(input - "hourlyDetails"))))
        assertEquals(weather.timeTable, legacy.timeTable)
        assertTrue(legacy.hourlyDetails.isEmpty())
    }

    @Test
    fun readsSharedHourlyEvidenceAlongsideTheLegacyCharts() {
        val fixtures = fixture()
        val legacy = convert(fixtures["legacy"])
        assertTrue(legacy.hourlyDetails.isEmpty())
        assertEquals(3, legacy.dayTable.size)
        for (name in listOf("default", "qualified", "mixedInvalid", "fractionalOffset")) {
            val input = fixtures[name] as JsonObject
            val hourly = input["hourly"] as JsonArray
            val history = List(8) { JsonObject(emptyMap()) }
            val chartInput = JsonObject(input + ("hourly" to JsonArray(history + hourly)))
            val weather = convert(chartInput)
            val baseline = convert(JsonObject(chartInput - "hourlyDetails"))
            assertEquals(2, baseline.timeTable.size)
            for (key in listOf("timeTable", "timeChart", "dayChart")) {
                assertEquals(baseline.raw(key), weather.raw(key))
            }
        }
        val qualified = convert(fixtures["qualified"])
        assertEquals((fixtures["qualified"] as JsonObject)["hourlyDetails"], qualified.raw("hourlyDetails"))
        assertEquals(listOf("2026-11-01T05:00:00.000Z", "2026-11-01T06:00:00.000Z"),
            qualified.hourlyDetails.take(2).map { it.at })
        val wet = qualified.hourlyDetails.first()
        assertEquals(0.0, wet.temperatureC)
        assertEquals(-10.0, wet.feelsLikeC)
        assertEquals(3.175, wet.precipAmountMm)
        assertEquals(35.0, wet.precipProbabilityPct)
        assertEquals("2026-11-01T04:00:00.000Z", wet.precipFrom)
        assertEquals(wet.at, wet.precipUntil)
        val dry = qualified.hourlyDetails[2]
        assertNull(dry.temperatureC)
        assertEquals(0.0, dry.precipAmountMm)
        assertEquals(0.0, dry.precipProbabilityPct)
        val standard = convert(fixtures["default"])
        assertEquals(6, standard.hourlyDetails.size)
        assertTrue(standard.hourlyDetails.none { it.has("precipProbabilityPct") })
        val fractional = convert(fixtures["fractionalOffset"])
        assertEquals((fixtures["fractionalOffset"] as JsonObject)["hourlyDetails"], fractional.raw("hourlyDetails"))
        assertEquals("2026-11-01T04:15:00.000Z", fractional.hourlyDetails.first().at)
    }

    @Test
    fun rejectsMalformedMeasurementsAndBoundsIndependently() {
        val fixtures = fixture()
        val mixed = convert(fixtures["mixedInvalid"])
        val expectedMixed = Json.parseToJsonElement("""
        [
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":0,"feelsLikeC":-10},
          {"at":"2026-11-01T06:00:00.000Z","temperatureC":-17.77777777777778},
          {"at":"2026-11-01T07:00:00.000Z","precipAmountMm":0,"precipFrom":"2026-11-01T06:00:00.000Z",
           "precipUntil":"2026-11-01T07:00:00.000Z"},
          {"at":"2026-11-01T08:00:00.000Z","temperatureC":10},
          {"at":"2026-11-01T10:00:00.000Z","uvIndex":0}
        ]
        """)
        assertEquals(expectedMixed, mixed.raw("hourlyDetails"))

        val input = fixtures["legacy"] as JsonObject
        val details = Json.parseToJsonElement("""
        [
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":false,"feelsLikeC":true,"precipAmountMm":true,
           "precipProbabilityPct":false,"precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z",
           "uvIndex":0,"windGustMps":8,"wbgtC":-3,"solarRadiationWm2":5,"solarEnergyMjm2":0,"severeRisk":100,"futureMetric":42},
          {"at":"2026-11-01T05:00:00.000Z","precipAmountMm":-1,"precipProbabilityPct":100,
           "precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z"},
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":0,"precipAmountMm":2,
           "precipFrom":"2026-11-01T05:00:00.000Z","precipUntil":"2026-11-01T06:00:00.000Z"},
          {"at":"2026-11-01T05:00:00.000Z","precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z"},
          {"at":"2026-02-30T05:00:00.000Z","temperatureC":5},
          {"at":"2026-11-01T08:00:00Z","precipAmountMm":1,
           "precipFrom":"2026-11-01T07:00:00Z","precipUntil":"2026-11-01T08:00:00.000Z"},
          {"at":"2026-11-01T09:00:00.999Z","precipAmountMm":2,
           "precipFrom":"2026-11-01T08:00:00.999Z","precipUntil":"2026-11-01T09:00:00.999Z"}
        ]
        """)
        val weather = convert(JsonObject(input + ("hourlyDetails" to details)))
        val expected = Json.parseToJsonElement("""
        [
          {"at":"2026-11-01T05:00:00.000Z","uvIndex":0,"windGustMps":8,"wbgtC":-3,
           "solarRadiationWm2":5,"solarEnergyMjm2":0,"severeRisk":100},
          {"at":"2026-11-01T05:00:00.000Z","precipProbabilityPct":100,
           "precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z"},
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":0},
          {"at":"2026-11-01T08:00:00Z","precipAmountMm":1,
           "precipFrom":"2026-11-01T07:00:00Z","precipUntil":"2026-11-01T08:00:00.000Z"},
          {"at":"2026-11-01T09:00:00.999Z","precipAmountMm":2,
           "precipFrom":"2026-11-01T08:00:00.999Z","precipUntil":"2026-11-01T09:00:00.999Z"}
        ]
        """)
        assertEquals(expected, weather.raw("hourlyDetails"))
    }
}
