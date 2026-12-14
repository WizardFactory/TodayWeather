package net.wizardfactory.todayweather.core.data

import java.math.BigDecimal
import net.wizardfactory.todayweather.core.domain.AddressFormat
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings

/**
 * The weather requests of the Cordova app (`getWeatherByGeoInfo` and its URL builders in service.weatherutil.js), with
 * path version `v000903` for every call (AN-06) and the native app's resolved locale.
 */
object WeatherRequests {
    const val VERSION = "v000903"

    /** `_getHttp(url)` in `getWeatherByGeoInfo`: 10 s per attempt. */
    const val TIMEOUT_MS = 10_000L

    /**
     * Whether [place]'s coordinates are its location: Cordova's `if (location.lat)` prefers the address at latitude 0;
     * without an address the coordinates stand (a linked equator place). The request, the weather key and
     * `updateCity`'s location all follow this one rule (CODEX-3164-5, -11, -13).
     */
    fun usesCoordinates(place: Place): Boolean {
        val location = place.location ?: return false
        return location.lat != 0.0 || place.address.isNullOrEmpty()
    }

    /**
     * The URL for [place], or null when it has neither coordinates nor an address (Cordova rejects with
     * `invalid_input`). Coordinates win when they are the place's location ([usesCoordinates]; A05: latitude 0 falls
     * back to the address when there is one). An address gets `대한민국 ` when it lacks it and is split into a KMA town;
     * when no part is left, the free-form route gets the address as stored, which the legacy server does not serve (its
     * gateway answers 404; the AWS Lambda answered 501; exception E1 of `RequestPathsTest`). Nothing is encoded here, as
     * in Cordova; the HTTP client encodes spaces and non-ASCII characters as the WebView did.
     */
    fun url(baseUrl: String, place: Place, units: UnitSettings): String? {
        val location = place.location
        if (location != null && usesCoordinates(place)) {
            return "$baseUrl/weather/$VERSION/coord/${jsNumber(location.lat)},${jsNumber(location.long)}${unitsQuery(units)}"
        }
        val address = place.address
        if (address.isNullOrEmpty()) return null
        val town = AddressFormat.town(AddressFormat.split(if (address.contains("대한민국")) address else "대한민국 $address"))
        if (town.first.isEmpty() && town.second.isEmpty() && town.third.isEmpty()) {
            return "$baseUrl/weather/$VERSION/addr/$address${unitsQuery(units)}"
        }
        val parts = listOf(town.first, town.second, town.third).filter { it.isNotEmpty() }.joinToString("") { "/$it" }
        return "$baseUrl/$VERSION/kma/addr$parts${unitsQuery(units)}"
    }

    /** `_getUnitsParams`: the units in `Units.getAllUnits()` order, then `airForecastSource=kaq`. */
    fun unitsQuery(units: UnitSettings): String = "?temperatureUnit=${units.temperatureUnit}&windSpeedUnit=${units.windSpeedUnit}" +
        "&pressureUnit=${units.pressureUnit}&distanceUnit=${units.distanceUnit}&precipitationUnit=${units.precipitationUnit}" +
        "&airUnit=${units.airUnit}&airForecastSource=kaq"

    fun warningUnitsQuery(units: UnitSettings): String =
        "?temperatureUnit=${units.temperatureUnit}&windSpeedUnit=${units.windSpeedUnit}" +
            "&pressureUnit=${units.pressureUnit}&distanceUnit=${units.distanceUnit}&precipitationUnit=${units.precipitationUnit}"

    internal fun coordinateForecastUrl(baseUrl: String, place: Place, product: String, units: UnitSettings? = null): String? {
        val location = place.location ?: return null
        return "$baseUrl/weather/$VERSION/coord/${jsNumber(location.lat)},${jsNumber(location.long)}/$product" + (units?.let(::warningUnitsQuery) ?: "")
    }

    fun acceptLanguage(languageTags: List<String>): String = AppLanguage.requestTag(languageTags)

    /** A number as JavaScript prints it in a string: no `.0` for integers, no exponent for small fractions. */
    internal fun jsNumber(value: Double): String = BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
}
