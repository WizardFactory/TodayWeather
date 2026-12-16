package net.wizardfactory.todayweather.core.domain.air

import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.nation.RegionalNavigation
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.JsonPrimitive
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics

class RegionalNavigationTest {
    @Test
    fun allMapRegionsResolveAndTomorrowUsesTheKoreanCalendar() {
        assertEquals(15, Nationwide.WEATHER_CITIES.size)
        assertEquals(17, Nationwide.AIR_CITIES.size)
        for (label in Nationwide.WEATHER_CITIES) {
            assertNotNull(RegionalNavigation.weatherTarget(label.name, WeatherView.DAILY))
        }
        for (label in Nationwide.AIR_CITIES) {
            for (code in Nationwide.AIR_TYPES) assertNotNull(RegionalNavigation.airTarget(label.name, code))
        }
        assertEquals(DeepLinkTarget.Coordinate(36.6012, 126.6608, "홍성", WeatherView.AIR, "pm25"),
            RegionalNavigation.airTarget("충남", "pm2.5"))
        assertEquals(DeepLinkTarget.Coordinate(35.2280, 128.6811, "창원", WeatherView.AIR, "o3"),
            RegionalNavigation.airTarget("경남", "o3"))
        assertEquals(DeepLinkTarget.Coordinate(36.4800, 127.2890, "세종", WeatherView.AIR, "co"),
            RegionalNavigation.airTarget("세종", "co"))
        val before = java.time.Instant.parse("2026-12-16T14:59:59Z").toEpochMilli()
        assertEquals("20261217", RegionalNavigation.tomorrow(before))
        assertEquals("20261218", RegionalNavigation.tomorrow(before + 1_000))
        assertEquals("20261217", RegionalNavigation.forecastDate(
            Json.parseToJsonElement("""{"date":"20261216","time":24}""").jsonObject,
        ))
    }

    @Test
    fun selectedMetricSurvivesPartialAirAndRecovery() {
        fun record(pm25: Int?) = Json.parseToJsonElement(
            """{"name":"대구","airInfoList":[{"last":{"pm25Value":$pm25,"pm10Value":40,"pm25Grade":1,"pm25Str":"Good","pm25ActionGuide":"Synthetic advice"},"pollutants":{}}]}"""
        ).jsonObject
        val scope = AirScope(ChartMetrics(393.0, 852.0), "airkorea", TimeZone.getTimeZone("Asia/Seoul"))
        scope.open(record(19), "pm25", 1, false, retainMetric = true)
        scope.applyEvent(record(null), 1, false)
        assertEquals("pm25", scope.aqiCode)
        assertEquals(JsonPrimitive("-"), scope.airCodeValue)
        assertNull(scope.airCodeGrade)
        assertNull(scope.airCodeActionGuide)
        scope.applyEvent(record(20), 1, false)
        assertEquals(JsonPrimitive(20), scope.airCodeValue)
        scope.setCode("pm10")
        scope.applyEvent(record(21), 1, false)
        assertEquals("pm10", scope.aqiCode)
        assertEquals(JsonPrimitive(40), scope.airCodeValue)
    }
}
