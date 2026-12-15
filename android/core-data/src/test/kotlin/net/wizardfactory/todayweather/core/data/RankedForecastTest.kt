package net.wizardfactory.todayweather.core.data

import java.text.SimpleDateFormat
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.PageAction
import net.wizardfactory.todayweather.core.domain.forecast.PageUnits
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecast
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecastKind
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecastKind.*
import net.wizardfactory.todayweather.core.domain.share.ShareMessage
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Mirrors iOS's fixtures from the #3467 baseline and seasonal server scenarios. */
class RankedForecastTest {
    private data class Fact(val text: String, val kind: RankedForecastKind, val key: String) {
        val action: PageAction?
            get() = when (key) {
                "air:pm25" -> PageAction.AirInfo("aqi")
                "warning:snow", "warning:wind" -> PageAction.Warnings
                else -> null
            }
    }

    private val range = Fact("최고 9℃, 최저 3℃", RANGE, "range")
    private val quiet = Fact("어제보다 -1℃, 흐림", COMPARISON, "comparison")
    private val uv = Fact("예상 최고 자외선 매우 높음", UV, "uv")
    private val units = UnitSettings.defaults("KR")
    private val pageUnits = PageUnits("C", "m/s", "hPa", "km", "mm", "airkorea")
    private val shareTexts = ShareMessage.Texts("현재", "최고", "최저", "오늘날씨")
    private val template = javaClass.getResource("/corpus/inputs/kma-seoul.json")!!.readText().let {
        val body = Json.parseToJsonElement(it).jsonObject
        val current = body.getValue("current").jsonObject + mapOf(
            "summaryWeather" to JsonPrimitive("기존 날씨"), "summaryAir" to JsonPrimitive("기존 공기"),
        )
        JsonObject(body + ("current" to JsonObject(current)))
    }
    private val original = template.getValue("current").jsonObject

    @Test
    fun nationwideWireRows() {
        val coords = listOf(
            37.564 to 126.980, 37.879 to 127.732, 37.749 to 128.878, 36.347 to 127.387, 36.642 to 127.489,
            35.824 to 127.148, 35.157 to 126.853, 35.869 to 128.604, 35.177 to 129.077, 33.496 to 126.533,
            37.453 to 126.707, 34.809 to 126.394, 34.757 to 127.664, 36.565 to 128.732, 35.535 to 129.314,
        )
        var count = 0
        for ((city, coord) in Nationwide.WEATHER_CITIES.zip(coords)) {
            val place = Place(false, false, city.name, "대한민국 ${city.name}", location = Location(coord.first, coord.second))
            for (month in listOf("04", "07", "10", "12")) {
                for (time in listOf("02:00", "08:00", "13:00", "17:15", "21:00")) {
                    val day = "2026${month}15"
                    val now = instant("2026-$month-15T$time:00+09:00")
                    check(place, day, now, listOf(if (time == "13:00") uv else quiet, range))
                    check(place, day, now, seasonal(month, daytime = time == "13:00"))
                    count++
                }
            }
        }
        assertEquals(300, count)
    }

    private fun seasonal(month: String, daytime: Boolean): List<Fact> = when (month) {
        "04" -> listOf(Fact("초미세먼지 나쁨", AIR, "air:pm25"), Fact("최고 21℃, 최저 13℃", RANGE, "range"))
        "07" -> {
            val thermal = Fact("불쾌지수 매우 높음", THERMAL, "temperature-risk:dspls")
            if (daytime) listOf(uv, thermal) else listOf(thermal, Fact("최고 33℃, 최저 26℃", RANGE, "range"))
        }
        "10" -> listOf(Fact("일교차 15℃", RANGE, "swing"), Fact("최고 22℃, 최저 7℃", RANGE, "range"))
        else -> listOf(Fact("초미세먼지 매우나쁨", AIR, "air:pm25"), Fact("체감온도 -12℃", THERMAL, "temperature-risk:feels"))
    }

    @Test
    fun shortBoundariesAndLocalHazards() {
        data class Scenario(val name: String, val loc: Location, val time: String, val seconds: Long, val facts: List<Fact>)
        val scenarios = listOf(
            Scenario("수원시", Location(37.263, 127.029), "2026-04-15T14:59:30+09:00", 30,
                listOf(Fact("15시부터 비", WEATHER, "rain:start-202604151500"), range)),
            Scenario("강릉시", Location(37.749, 128.878), "2026-12-15T08:00:00+09:00", 60,
                listOf(Fact("강릉시 대설경보", WARNING, "warning:snow"), Fact("초미세먼지 매우나쁨", AIR, "air:pm25"))),
            Scenario("제주시", Location(33.496, 126.533), "2026-07-15T17:15:00+09:00", 120,
                listOf(Fact("바람강함", WEATHER, "wind"), range)),
            Scenario("포항시", Location(36.019, 129.343), "2026-04-15T15:59:30+09:00", 30,
                listOf(Fact("예상 최고 자외선 위험", UV, "uv"), range)),
            Scenario("포항시", Location(36.019, 129.343), "2026-04-15T08:59:30+09:00", 30, listOf(quiet, range)),
            Scenario("수원시", Location(37.263, 127.029), "2026-04-15T23:59:30+09:00", 30, listOf(quiet, range)),
            Scenario("제주시", Location(33.496, 126.533), "2026-07-15T13:00:00+09:00", 60,
                listOf(Fact("초미세먼지 나쁨", AIR, "air:pm25"), Fact("제주시 강풍경보", WARNING, "warning:wind"))),
        )
        for ((name, loc, time, seconds, facts) in scenarios) {
            val place = Place(false, false, name, "대한민국 $name", location = loc)
            check(place, time.take(10).replace("-", ""), instant(time), facts, seconds)
        }
    }

    @Test
    fun invalidRowsFallBackAndDistantStartsDoNotSchedule() {
        val start = instant("2026-04-15T23:59:30+09:00")
        val now = start / 1000
        val current = adding(listOf(quiet, range), "20260415", now, now + 60)
        val meta = current.getValue("summary2ndMeta").jsonObject
        val seoul = Place(false, false, "서울", "대한민국 서울", location = Location(37.564, 126.980))
        fun record(current: JsonObject) = bound(current, seoul, start)
        val city = record(current)
        assertEquals(start, RankedForecast.select(city, start - 1000).changesAt)
        assertTrue(RankedForecast.select(city, start - 1000).rows.isEmpty())
        assertEquals(start + 30_000, RankedForecast.select(city, start).changesAt)
        assertTrue(RankedForecast.select(city, start + 30_000).rows.isEmpty())
        val far = adding(listOf(quiet), "20260415", 9_007_199_254_740_390, 9_007_199_254_740_990)
        val distant = RankedForecast.select(record(far), start)
        assertTrue(distant.rows.isEmpty())
        assertNull(distant.changesAt)

        for (malformed in listOf(
            current - "summary1st", current - "summary1stMeta",
            current + ("summary1st" to JsonPrimitive("  ")), current + ("summary1st" to JsonPrimitive(12)),
            current + ("summary1stMeta" to JsonObject(meta + ("kind" to JsonPrimitive("url")))),
            current + ("summary1stMeta" to JsonObject(meta + ("validFrom" to JsonPrimitive(now + 0.5)))),
            current + ("summary1stMeta" to JsonObject(meta + ("validFrom" to JsonPrimitive(now.toString())))),
            current + ("summary1stMeta" to JsonObject(meta + ("expiresAt" to JsonPrimitive(now + 601)))),
            current + ("summary1stMeta" to JsonObject(meta + ("expiresAt" to JsonPrimitive(now)))),
        )) {
            val invalid = record(JsonObject(malformed))
            assertTrue(RankedForecast.select(invalid, start).rows.isEmpty())
            assertFalse(assertNotNull(ShareMessage.build(invalid, shareTexts, now = start)).contains(range.text))
        }
        for (second in listOf(
            current - "summary2nd", current - "summary2ndMeta",
            current + ("summary2ndMeta" to JsonObject(meta + ("id" to JsonPrimitive(" ")))),
            current + ("summary2ndMeta" to JsonObject(meta + ("validFrom" to JsonPrimitive(now + 1)))),
            current + ("summary2ndMeta" to JsonObject(meta + ("expiresAt" to JsonPrimitive(now + 59)))),
            current + ("summary2ndMeta" to JsonObject(meta + ("id" to JsonPrimitive("kr:20260415:comparison")))),
            current + ("summary2nd" to JsonPrimitive(quiet.text)),
        )) {
            assertEquals(listOf(quiet.text), RankedForecast.select(record(JsonObject(second)), start).rows.map { it.text })
        }
    }

    private fun check(place: Place, day: String, now: Long, facts: List<Fact>, seconds: Long = 600) {
        val start = now / 1000
        val city = bound(adding(facts, day, start, start + seconds), place, now)
        val legacy = bound(original, place, now)
        val expectedText = facts.map { it.text }
        for ((type, view) in listOf(ForecastType.SHORT to WeatherView.HOURLY, ForecastType.MID to WeatherView.DAILY)) {
            val scope = ForecastScope(type, ChartMetrics(393.0, 852.0), false, false, YesterdayText("", ""), false)
            scope.apply(city, false, now)
            val hero = assertNotNull(ForecastPage(scope, pageUnits, ChartTexts(emptyMap())).hero)
            assertEquals(expectedText, hero.rankedRows.map { it.text })
            assertEquals(facts.map { it.action }, hero.rankedRows.map { it.action })
            assertNull(hero.summaryAir)
            val message = assertNotNull(ShareMessage.build(city, shareTexts, view, now = now))
            val lines = message.split('\n')
            assertEquals(place.name, lines.first())
            assertEquals(expectedText, lines.filter { it in expectedText })
            assertEquals(facts.none { it.kind == RANGE }, lines[2].contains("˚, "))
            assertEquals(view == WeatherView.DAILY, message.contains("view=daily"))
            val expired = now + seconds * 1000
            scope.refreshSummary(city, expired)
            assertTrue(scope.rankedRows.isEmpty())
            assertEquals(JsonPrimitive("기존 날씨"), scope.summary)
            assertEquals(ShareMessage.build(legacy, shareTexts, view, now = expired), ShareMessage.build(city, shareTexts, view, now = expired))
        }
        val air = assertNotNull(ShareMessage.build(city, shareTexts, WeatherView.AIR, "pm10", now))
        assertEquals(ShareMessage.build(legacy, shareTexts, WeatherView.AIR, "pm10", now), air)
        assertTrue(air.contains("기존 공기") && air.contains("pollutant=pm10"))
    }

    private fun adding(facts: List<Fact>, day: String, start: Long, end: Long): JsonObject {
        val fields = original.toMutableMap()
        fields["date"] = JsonPrimitive(day)
        for ((key, fact) in listOf("summary1st", "summary2nd").zip(facts)) {
            fields[key] = JsonPrimitive(fact.text)
            fields[key + "Meta"] = JsonObject(mapOf(
                "kind" to JsonPrimitive(fact.kind.wire), "id" to JsonPrimitive("kr:$day:${fact.key}"),
                "validFrom" to JsonPrimitive(start), "expiresAt" to JsonPrimitive(end),
            ))
        }
        return JsonObject(fields)
    }

    private fun bound(current: JsonObject, place: Place, now: Long): JsonObject {
        val body = JsonObject(template + ("current" to current))
        val converted = assertNotNull(WeatherConverter.convert(Json.parseToJsonElement(body.toString())))
        val request = WeatherRepository.summaryRequest(place, units, listOf("ko"))
        val entry = WeatherEntry(WeatherRepository.merge(null, converted), now, summaryRequest = request)
        return cityRecord(place, entry, request)
    }

    private fun instant(text: String): Long = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US).parse(text)!!.time
}
