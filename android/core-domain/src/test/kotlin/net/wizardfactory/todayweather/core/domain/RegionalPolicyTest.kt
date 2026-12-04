package net.wizardfactory.todayweather.core.domain

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.*
import net.wizardfactory.todayweather.core.domain.analytics.AnalyticsDefault
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage
import net.wizardfactory.todayweather.core.domain.shell.ShellCapabilities
import net.wizardfactory.todayweather.core.domain.shell.Tab

class RegionalPolicyTest {
    private val repo = File(System.getProperty("tw.projectDir")).parentFile.parentFile
    private val golden = Json.parseToJsonElement(File(repo, "specs/regional-ux-2613.golden.json").readText()).jsonObject

    @Test
    fun rawRegionParity() {
        for (row in golden.rows("regions")) {
            assertEquals(row.text("expected"), AppLanguage.detectRegion(row.strings("tags")), row.id)
        }
        assertFalse(AnalyticsDefault.onByDefault(AppLanguage.detectRegion(listOf("ja"))))
        assertTrue(AnalyticsDefault.onByDefault(AppLanguage.detectRegion(listOf("ko-KR"))))
    }

    @Test
    fun shellAndLinksParity() {
        assertEquals(golden.strings("managedRegions"), RegionalPolicy.managedRegions)
        for ((country, expected) in golden.getValue("portals").jsonObject) {
            assertEquals(expected.jsonPrimitive.content, RegionalPolicy.officialWarningPortal(country), country)
        }
        assertNull(RegionalPolicy.officialWarningPortal("SG"))
        val tabs = mapOf("locations" to Tab.LOCATIONS, "hourly" to Tab.HOURLY, "daily" to Tab.DAILY, "air" to Tab.AIR)
        val options = mapOf("hourly" to "0", "daily" to "1", "locations" to "2", "air" to "3")
        for (row in golden.rows("shell")) {
            val shell = ShellCapabilities(row.text("region"))
            val country = row.text("country")
            val links = shell.officialWarningLinks(country, row.flag("activeWarning"))
            assertEquals(row.flag("hasAirTab"), shell.hasAirTab, row.id)
            assertEquals(row.strings("tabs").map(tabs::getValue), shell.visibleTabs, row.id)
            assertEquals(row.strings("menu"), shell.visibleMenuRows(country), row.id)
            assertEquals(row.strings("options").map(options::getValue), shell.startupOptions, row.id)
            assertEquals(tabs.getValue(row.text("resolved")!!), shell.resolveStartupTab(options[row.text("stored")]), row.id)
            assertEquals(row.text("side"), links.side, row.id)
            assertEquals(row.text("footer"), links.footer, row.id)
        }
        for (row in golden.rows("wind")) {
            assertEquals(row.text("expected"), RegionalPolicy.nullschoolUrl(row.num("lat"), row.num("lon")), row.id)
        }
    }

    @Test
    fun forecastParity() {
        for ((country, keys) in golden.getValue("profiles").jsonObject) {
            val expected = keys.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(expected, ViewedCityProfile(country.takeUnless { it == "DEFAULT" }).priority.map { it.id }, country)
        }
        for (row in golden.rows("forecasts")) {
            val country = row.text("country")!!
            val input = RegionalForecastInput(
                nowMs = row.num("nowMs")!!,
                today = row.obj("today")?.let { TimeWindow(it.num("startMs")!!, it.num("endMs")!!) },
                daylight = row.obj("daylight")?.let { TimeWindow(it.num("startMs")!!, it.num("endMs")!!) },
                current = row.obj("current")?.weather(), hourly = row.rows("hourly").map { it.weather() },
                airForecast = row.rows("airForecast").map { air ->
                    RegionalAirForecast(air.num("atMs")!!, air.num("uaqi"), air.text("localCode"), air.num("localAqi"),
                        air.num("airKoreaGrade"), air.num("epaAqi"), air.num("owm"))
                },
                dailyLowC = row.num("dailyLowC"), dailyUvIndex = row.num("dailyUvIndex"),
                observedAir = row.flag("observedAir"), activeWarning = row.flag("activeWarning"),
                kmaGrades = row.numbers("kmaGrades"),
            )
            for (viewedCountry in if (country == "*") RegionalPolicy.managedRegions else listOf(country)) {
                val result = ViewedCityProfile(viewedCountry).evaluate(input)
                val message = "${row.id}, $viewedCountry"
                assertEquals(row.strings("keys"), result.tier1Keys.map { it.id }, message)
                assertEquals(row.strings("pills"), result.pills.map { it.id }, message)
                assertEquals(row.text("windKind"), result.windKind?.id, message)
                assertEquals(row.obj("uvWindow")?.let { UVWindow(it.num("startMs")!!, it.num("endMs")!!, it.num("peak")!!) },
                    result.uvWindow, message)
            }
        }
    }

    @Test
    fun pollenParity() {
        val retrievedAt = golden.num("pollenRetrievedAtMs")!!
        for (row in golden.rows("pollen")) {
            val nowMs = retrievedAt + row.num("ageMs")!!
            val grades = row.numbers("kmaGrades")
            val pollen = PollenContext(row.flag("available"), row.obj("payload"), row.text("todayLocal")!!, row.text("todayUtc")!!)
            val result = ViewedCityProfile(row.text("country")).evaluate(RegionalForecastInput(nowMs, kmaGrades = grades), pollen)
            val expected = row.obj("expected")?.let {
                RegionalPollen(
                    it.text("source")!!, it.text("dateBasis")!!, it.text("date")!!, it.text("attribution")!!,
                    it.rows("plants").map(JsonObject::pollenEntry), it.rows("types").map(JsonObject::pollenEntry),
                    it.text("unit"), it.text("aggregation"), it.text("timeZone"), it.text("referenceTime"), it.num("hours")?.toInt(),
                )
            }
            assertEquals(expected, result.coordinatePollen, row.id)
            assertEquals(grades, result.kmaGrades, row.id)
            assertEquals(row.strings("keys"), result.tier1Keys.map { it.id }, row.id)
            assertEquals(row.strings("pills"), result.pills.map { it.id }, row.id)
        }
    }
}

private val JsonObject.id get() = text("id")
private fun JsonObject.text(name: String) = this[name]?.jsonPrimitive?.contentOrNull
private fun JsonObject.num(name: String) = this[name]?.jsonPrimitive?.doubleOrNull
private fun JsonObject.flag(name: String) = this[name]?.jsonPrimitive?.booleanOrNull == true
private fun JsonObject.obj(name: String) = this[name] as? JsonObject
private fun JsonObject.rows(name: String) = this[name]?.jsonArray.orEmpty().map { it.jsonObject }
private fun JsonObject.strings(name: String) = this[name]?.jsonArray.orEmpty().map { it.jsonPrimitive.content }
private fun JsonObject.numbers(name: String) = this[name]?.jsonArray.orEmpty().map { it.jsonPrimitive.double }
private fun JsonObject.weather() = RegionalWeather(
    atMs = num("atMs"), tempC = num("tempC"), feelsLikeC = num("feelsLikeC"), uvIndex = num("uvIndex"),
    wbgtC = num("wbgtC"), windMps = num("windMps"), windGustMps = num("windGustMps"),
    windDegrees = num("windDegrees"), humidity = num("humidity"), airKoreaGrade = num("airKoreaGrade"),
    epaAqi = num("epaAqi"), owm = num("owm"),
)
private fun JsonObject.pollenEntry() = RegionalPollenEntry(
    text("code")!!, num("index"), (this["inSeason"] as? JsonPrimitive)?.booleanOrNull, num("concentration"),
)
