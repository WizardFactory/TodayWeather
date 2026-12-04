package net.wizardfactory.todayweather.core.data

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings

/** The weather requests against `getWeatherByGeoInfo` run under Node (corpus/requests.json, tools/corpus/generate.mjs). */
class WeatherRequestsTest {
    private val cases = Json.parseToJsonElement(File(javaClass.getResource("/corpus/requests.json")!!.toURI()).readText()).jsonArray

    @Test
    fun urlsMatchTheCordovaCode() {
        assertEquals(15, cases.size)
        for (case in cases.map { it.jsonObject }) {
            val name = case["name"]!!.jsonPrimitive.content
            val geo = case["geoInfo"]!!.jsonObject
            val location = geo["location"]?.jsonObject?.let { Location(it["lat"]!!.jsonPrimitive.double, it["long"]!!.jsonPrimitive.double) }
            val place = Place(currentPosition = false, disable = false, address = geo["address"]?.jsonPrimitive?.contentOrNull, location = location)
            val url = WeatherRequests.url("https://server.test.invalid", place, units(case["units"]!!.jsonObject))
            assertEquals(case["url"]?.jsonPrimitive?.content, url, name)
            case["timeout"]?.let { assertEquals(it.jsonPrimitive.long, WeatherRequests.TIMEOUT_MS, "$name timeout") }
        }
    }

    /**
     * CODEX-3164-5: latitude 0 counts as no location only when an address can stand in (Cordova's `if (location.lat)`,
     * kept by the corpus case `latitude-zero-uses-address`); a linked equator place without one asks by coordinates.
     */
    @Test
    fun latitudeZeroWithoutAnAddressAsksByCoordinates() {
        val units = UnitSettings.defaults("KR")
        val equator = Place(currentPosition = false, disable = false, name = "Equator", location = Location(0.0, 30.0))
        assertEquals("https://server.test.invalid/weather/v000903/coord/0,30" + WeatherRequests.unitsQuery(units),
            WeatherRequests.url("https://server.test.invalid", equator, units))
    }

    @Test
    fun acceptLanguageUsesTheUiCatalogAndManagedDeviceRegion() {
        for (tag in listOf("fr-CA", "es-MX", "es-ES", "en-US", "en-GB", "pt-BR", "ja-JP", "ko-KR")) {
            assertEquals(tag, WeatherRequests.acceptLanguage(listOf(tag, "en-AU")))
        }
        assertEquals("en-CH", WeatherRequests.acceptLanguage(listOf("it-CH")))
        assertEquals("en", WeatherRequests.acceptLanguage(listOf("zh-Hant-TW", "ko-KR")))
        assertEquals("en", WeatherRequests.acceptLanguage(listOf("en-SG", "en-GB")))
        assertEquals("ja", WeatherRequests.acceptLanguage(listOf("ja")))
    }

    private fun units(u: JsonObject) = UnitSettings(
        temperatureUnit = u.text("temperatureUnit"), windSpeedUnit = u.text("windSpeedUnit"), pressureUnit = u.text("pressureUnit"),
        distanceUnit = u.text("distanceUnit"), precipitationUnit = u.text("precipitationUnit"), airUnit = u.text("airUnit"),
    )

    private fun JsonObject.text(key: String) = this[key]!!.jsonPrimitive.content
}
