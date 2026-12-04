package net.wizardfactory.todayweather.core.domain

import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

enum class Tier1Key(val id: String) {
    WARNING("warning"), AQI("aqi"), WBGT_HEAT("wbgt_heat"), HEAT_FEELS("heat_feels"),
    UV("uv"), WIND_GUST("wind_gust"), POLLEN("pollen"), NIGHT_HEAT("night_heat"),
}

enum class HourlyPill(val id: String) { WEATHER("weather"), WIND("wind"), FEELS("feels"), AIR_POLLEN("airPollen") }
enum class WindKind(val id: String) { GUST("gust"), SUSTAINED("sustained") }

object RegionalPolicy {
    val managedRegions = listOf("KR", "JP", "US", "DE", "GB", "CA", "AU", "FR", "BR", "ES", "MX", "CH", "AT", "BE", "IE", "NZ", "PT", "AR", "CL", "CO", "UY")
    private val portals = mapOf(
        "KR" to "https://www.weather.go.kr/w/weather/warning.do",
        "JP" to "https://www.jma.go.jp/bosai/warning/",
        "US" to "https://www.weather.gov/alerts",
        "DE" to "https://www.wettergefahren.de/",
        "GB" to "https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings",
        "CA" to "https://weather.gc.ca/?layers=alert",
        "AU" to "https://www.bom.gov.au/weather-and-climate/warnings-and-alerts",
        "FR" to "https://vigilance.meteofrance.fr/fr",
        "BR" to "https://avisos.inmet.gov.br/",
        "ES" to "https://www.aemet.es/en/eltiempo/prediccion/avisos",
        "MX" to "https://smn.conagua.gob.mx/es/",
        "CH" to "https://www.meteoswiss.admin.ch/services-and-publications/applications/hazards.html",
        "AT" to "https://warnungen.zamg.at/",
        "BE" to "https://www.meteo.be/en/belgium",
        "IE" to "https://www.met.ie/warnings/today",
        "NZ" to "https://www.metservice.com/warnings/home",
        "PT" to "https://www.ipma.pt/en/otempo/prev-sam/",
        "AR" to "https://www.smn.gob.ar/alertas",
        "CL" to "https://www.meteochile.gob.cl/PortalDMC-web/index.xhtml",
        "CO" to "https://www.ideam.gov.co/web/pronosticos-y-alertas",
        "UY" to "https://www.inumet.gub.uy/alerta",
    )

    private val profiles = mapOf(
        "KR" to listOf(Tier1Key.WARNING, Tier1Key.AQI, Tier1Key.WIND_GUST, Tier1Key.UV, Tier1Key.HEAT_FEELS, Tier1Key.POLLEN),
        "JP" to listOf(Tier1Key.WARNING, Tier1Key.POLLEN, Tier1Key.WBGT_HEAT, Tier1Key.UV, Tier1Key.WIND_GUST, Tier1Key.AQI, Tier1Key.HEAT_FEELS),
        "US" to listOf(Tier1Key.WARNING, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.AQI, Tier1Key.WIND_GUST, Tier1Key.POLLEN, Tier1Key.NIGHT_HEAT),
        "DE" to listOf(Tier1Key.WARNING, Tier1Key.POLLEN, Tier1Key.WIND_GUST, Tier1Key.AQI, Tier1Key.UV, Tier1Key.HEAT_FEELS, Tier1Key.NIGHT_HEAT),
        "GB" to listOf(Tier1Key.WARNING, Tier1Key.WIND_GUST, Tier1Key.POLLEN, Tier1Key.UV, Tier1Key.AQI, Tier1Key.HEAT_FEELS),
        "CA" to listOf(Tier1Key.WARNING, Tier1Key.HEAT_FEELS, Tier1Key.AQI, Tier1Key.WIND_GUST, Tier1Key.UV, Tier1Key.POLLEN),
        "AU" to listOf(Tier1Key.WARNING, Tier1Key.UV, Tier1Key.WIND_GUST, Tier1Key.HEAT_FEELS, Tier1Key.POLLEN, Tier1Key.AQI),
        "FR" to listOf(Tier1Key.WARNING, Tier1Key.NIGHT_HEAT, Tier1Key.HEAT_FEELS, Tier1Key.AQI, Tier1Key.WIND_GUST, Tier1Key.POLLEN, Tier1Key.UV),
        "BR" to listOf(Tier1Key.WARNING, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.AQI, Tier1Key.WIND_GUST, Tier1Key.POLLEN),
        "ES" to listOf(Tier1Key.WARNING, Tier1Key.NIGHT_HEAT, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.AQI, Tier1Key.WIND_GUST, Tier1Key.POLLEN),
        "MX" to listOf(Tier1Key.WARNING, Tier1Key.AQI, Tier1Key.UV, Tier1Key.HEAT_FEELS, Tier1Key.WIND_GUST, Tier1Key.POLLEN),
        "CH" to listOf(Tier1Key.WARNING, Tier1Key.POLLEN, Tier1Key.WIND_GUST, Tier1Key.UV, Tier1Key.HEAT_FEELS, Tier1Key.AQI),
        "AT" to listOf(Tier1Key.WARNING, Tier1Key.WIND_GUST, Tier1Key.POLLEN, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.AQI),
        "BE" to listOf(Tier1Key.WARNING, Tier1Key.POLLEN, Tier1Key.WIND_GUST, Tier1Key.AQI, Tier1Key.UV, Tier1Key.HEAT_FEELS),
        "IE" to listOf(Tier1Key.WARNING, Tier1Key.WIND_GUST, Tier1Key.POLLEN, Tier1Key.UV, Tier1Key.AQI, Tier1Key.HEAT_FEELS),
        "NZ" to listOf(Tier1Key.WARNING, Tier1Key.UV, Tier1Key.WIND_GUST, Tier1Key.HEAT_FEELS, Tier1Key.POLLEN, Tier1Key.AQI),
        "PT" to listOf(Tier1Key.WARNING, Tier1Key.WIND_GUST, Tier1Key.UV, Tier1Key.HEAT_FEELS, Tier1Key.AQI, Tier1Key.POLLEN),
        "AR" to listOf(Tier1Key.WARNING, Tier1Key.WIND_GUST, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.AQI, Tier1Key.POLLEN),
        "CL" to listOf(Tier1Key.WARNING, Tier1Key.AQI, Tier1Key.UV, Tier1Key.WIND_GUST, Tier1Key.HEAT_FEELS, Tier1Key.POLLEN),
        "CO" to listOf(Tier1Key.WARNING, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.WIND_GUST, Tier1Key.AQI),
        "UY" to listOf(Tier1Key.WARNING, Tier1Key.WIND_GUST, Tier1Key.HEAT_FEELS, Tier1Key.UV, Tier1Key.AQI),
        "DEFAULT" to listOf(Tier1Key.WARNING, Tier1Key.HEAT_FEELS, Tier1Key.WIND_GUST, Tier1Key.UV, Tier1Key.AQI, Tier1Key.POLLEN, Tier1Key.NIGHT_HEAT),
    )

    fun officialWarningPortal(country: String?): String? = portals[country]

    fun nullschoolUrl(lat: Double?, lon: Double?): String {
        val root = "https://earth.nullschool.net/"
        if (lat == null || lon == null || lat !in -90.0..90.0 || lon !in -180.0..180.0) return root
        return "${root}#current/wind/surface/level/orthographic=${Js.toFixed(lon, 2)},${Js.toFixed(lat, 2)},3000"
    }

    internal fun priority(country: String?): List<Tier1Key> = (profiles[country] ?: profiles.getValue("DEFAULT")).toList()

    /** Returns the matching day with the original provider's metrics and attribution. */
    fun validateCoordinatePollen(country: String?, nowMs: Double, context: PollenContext?): RegionalPollen? {
        if (context?.available != true || country !in managedRegions || country == "CO" || country == "UY") return null
        val raw = context.payload ?: return null
        if (raw.flag("available") == false || raw.text("region") != country) return null
        val source = raw.text("source") ?: return null
        if (source != "google" && source != "cams_europe") return null
        val attribution = raw.text("attribution")?.takeIf(String::isNotBlank) ?: return null
        val retrievedAt = parseTime(raw.text("retrievedAt")) ?: return null
        val age = nowMs - retrievedAt
        if (!age.isFinite() || age < -60_000 || age >= 86_400_000) return null

        val cams = source == "cams_europe"
        val unit = raw.text("unit").takeIf { cams }
        val aggregation = raw.text("aggregation").takeIf { cams }
        val timeZone = raw.text("timeZone")?.takeIf { cams && it.isNotBlank() }
        val referenceTime = raw.text("referenceTime").takeIf { cams }
        if (cams && (unit != "grains/m3" || aggregation != "daily-max" || timeZone == null || parseTime(referenceTime) == null)) return null

        val date = if (cams) context.todayLocal else context.todayUtc
        if (!pollenDate.matches(date)) return null
        for (day in (raw["days"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()) {
            val hours = day.number("hours")
            if (day.text(if (cams) "dateLocal" else "dateUtc") != date || (cams && !integerInRange(hours, 23.0, 25.0))) continue
            val plants = pollenEntries(day["plants"], cams)
            val types = pollenEntries(day["types"], cams)
            if (plants.isEmpty() && types.isEmpty()) continue
            return RegionalPollen(source, if (cams) "local" else "utc", date, attribution, plants, types,
                unit, aggregation, timeZone, referenceTime, if (cams) hours?.toInt() else null)
        }
        return null
    }

    private val pollenDate = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
    private val pollenCode = Regex("[A-Z][A-Z0-9_]{0,63}")

    private fun pollenEntries(raw: JsonElement?, cams: Boolean): List<RegionalPollenEntry> =
        (raw as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { row ->
            val code = row.text("code")?.takeIf(pollenCode::matches) ?: return@mapNotNull null
            if (cams) {
                val concentration = row.number("concentration")?.takeIf { inRange(it, 0.0) } ?: return@mapNotNull null
                RegionalPollenEntry(code, concentration = concentration)
            } else {
                val index = row.number("index").takeIf { integerInRange(it, 0.0, 5.0) }
                val inSeason = row.flag("inSeason")
                if (index == null && inSeason == null) null else RegionalPollenEntry(code, index, inSeason)
            }
        }

    private val pollenTime = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{3})?Z")

    private fun parseTime(value: String?): Long? {
        if (value == null || !pollenTime.matches(value)) return null
        val canonical = if (value.length == 20) value.dropLast(1) + ".000Z" else value
        val formatter = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply {
            timeZone = TimeZone.getTimeZone("UTC")
            isLenient = false
        }
        val position = ParsePosition(0)
        val date = formatter.parse(canonical, position)
        return date?.time?.takeIf { position.index == canonical.length }
    }

    private fun JsonObject.text(name: String) = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    private fun JsonObject.number(name: String) = (this[name] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
    private fun JsonObject.flag(name: String) = (this[name] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
}

data class TimeWindow(val startMs: Double, val endMs: Double)
data class UVWindow(val startMs: Double, val endMs: Double, val peak: Double)

/** Canonical measurements. Hourly samples have an epoch-millisecond timestamp. */
data class RegionalWeather(
    val atMs: Double? = null,
    val tempC: Double? = null,
    val feelsLikeC: Double? = null,
    val uvIndex: Double? = null,
    val wbgtC: Double? = null,
    val windMps: Double? = null,
    val windGustMps: Double? = null,
    val windDegrees: Double? = null,
    val humidity: Double? = null,
    val airKoreaGrade: Double? = null,
    val epaAqi: Double? = null,
    val owm: Double? = null,
)

/** A normalized forecast row may carry pollutants without any of these indexes. */
data class RegionalAirForecast(
    val atMs: Double,
    val uaqi: Double? = null,
    val localCode: String? = null,
    val localAqi: Double? = null,
    val airKoreaGrade: Double? = null,
    val epaAqi: Double? = null,
    val owm: Double? = null,
)

data class PollenContext(val available: Boolean, val payload: JsonObject?, val todayLocal: String, val todayUtc: String)
data class RegionalPollenEntry(
    val code: String, val index: Double? = null, val inSeason: Boolean? = null, val concentration: Double? = null,
)
data class RegionalPollen(
    val source: String, val dateBasis: String, val date: String, val attribution: String,
    val plants: List<RegionalPollenEntry>, val types: List<RegionalPollenEntry>,
    val unit: String? = null, val aggregation: String? = null, val timeZone: String? = null,
    val referenceTime: String? = null, val hours: Int? = null,
)

/** Canonical SI values and the viewed city's local day bounds, before display conversion. */
data class RegionalForecastInput(
    val nowMs: Double,
    val today: TimeWindow? = null,
    val daylight: TimeWindow? = null,
    val current: RegionalWeather? = null,
    val hourly: List<RegionalWeather> = emptyList(),
    val airForecast: List<RegionalAirForecast> = emptyList(),
    val observedAir: Boolean = false,
    val activeWarning: Boolean = false,
    val dailyUvIndex: Double? = null,
    val dailyLowC: Double? = null,
    val kmaGrades: List<Double> = emptyList(),
)

data class RegionalForecastPolicy(
    val tier1Keys: List<Tier1Key>, val pills: List<HourlyPill>, val windKind: WindKind?, val uvWindow: UVWindow?,
    val coordinatePollen: RegionalPollen?, val kmaGrades: List<Double>,
)

class ViewedCityProfile(private val country: String?) {
    val priority: List<Tier1Key> get() = RegionalPolicy.priority(country)

    fun evaluate(input: RegionalForecastInput, pollen: PollenContext? = null): RegionalForecastPolicy {
        val hourly = input.hourly
        val air = input.airForecast
        fun inHours(atMs: Double?, hours: Int) = inRange(atMs, input.nowMs, input.nowMs + hours * HOUR_MS)
        val next24 = hourly.filter { inHours(it.atMs, 24) }
        val coordinatePollen = RegionalPolicy.validateCoordinatePollen(country, input.nowMs, pollen)
        val pollenEntries = coordinatePollen?.let { it.plants + it.types }.orEmpty()
        val grades = if (country == "KR") input.kmaGrades.filter { integerInRange(it, 0.0, 3.0) } else emptyList()
        val lowUV = country in uvProtectionCountries
        val uvWindow = if (lowUV) uvProtectionWindow(hourly, input.nowMs, input.daylight) else null
        val windKind = windTrigger(next24)
        val todayHourlyUV = input.today?.let { today ->
            hourly.any { row ->
                val at = row.atMs
                at != null && at >= today.startMs && at < today.endMs && inRange(row.uvIndex, 6.0)
            }
        } ?: false

        val triggers = mapOf(
            Tier1Key.WARNING to input.activeWarning,
            Tier1Key.AQI to (input.current?.let { aqiElevated(it.airKoreaGrade, it.epaAqi, it.owm) } == true || air.any { row ->
                (inHours(row.atMs, 24) && (aqiElevated(row.airKoreaGrade, row.epaAqi, row.owm) ||
                    ((row.localCode == "usa_epa" || row.localCode == "usa_epa_nowcast") && inRange(row.localAqi, 101.0)))) ||
                    (inHours(row.atMs, 12) && inRange(row.uaqi, 0.0, 39.0))
            }),
            Tier1Key.WBGT_HEAT to next24.any { inRange(it.wbgtC, 25.0) },
            Tier1Key.HEAT_FEELS to (input.current?.let(::thermalDelta) == true ||
                next24.any { inHours(it.atMs, 12) && thermalDelta(it) }),
            Tier1Key.UV to (if (lowUV) uvWindow != null else inRange(input.current?.uvIndex, 6.0) ||
                inRange(input.dailyUvIndex, 6.0) || todayHourlyUV),
            Tier1Key.WIND_GUST to (windKind != null),
            Tier1Key.POLLEN to (grades.any { it >= 2 } || pollenEntries.any {
                if (coordinatePollen?.source == "cams_europe") inRange(it.concentration, 10.0) else inRange(it.index, 3.0, 5.0)
            }),
            Tier1Key.NIGHT_HEAT to inRange(input.dailyLowC, 20.0),
        )
        val keys = priority.filter { triggers[it] == true }.take(2)
        val pills = buildList {
            add(HourlyPill.WEATHER)
            if (hourly.any { inRange(it.windMps, 0.0) || inRange(it.windGustMps, 0.0) ||
                    inRange(it.windDegrees, 0.0, 360.0) }) add(HourlyPill.WIND)
            if (hourly.any { inRange(it.feelsLikeC, -273.15) || inRange(it.wbgtC, -273.15) ||
                    inRange(it.humidity, 0.0, 100.0) || inRange(it.uvIndex, 0.0) }) add(HourlyPill.FEELS)
            if (input.observedAir || air.isNotEmpty() || coordinatePollen != null || grades.isNotEmpty()) add(HourlyPill.AIR_POLLEN)
        }
        return RegionalForecastPolicy(keys, pills, windKind.takeIf { Tier1Key.WIND_GUST in keys },
            uvWindow.takeIf { Tier1Key.UV in keys }, coordinatePollen, grades)
    }
}

private const val HOUR_MS = 3_600_000.0
private val uvProtectionCountries = setOf("AU", "NZ", "CL")

private fun inRange(value: Double?, min: Double, max: Double = Double.POSITIVE_INFINITY) =
    value != null && value.isFinite() && value >= min && value <= max

private fun integerInRange(value: Double?, min: Double, max: Double) =
    value != null && inRange(value, min, max) && value % 1 == 0.0

private fun aqiElevated(airKoreaGrade: Double?, epaAqi: Double?, owm: Double?) =
    integerInRange(airKoreaGrade, 3.0, 4.0) || inRange(epaAqi, 101.0) || integerInRange(owm, 4.0, 5.0)

private fun thermalDelta(sample: RegionalWeather): Boolean {
    val temp = sample.tempC ?: return false
    val feels = sample.feelsLikeC ?: return false
    return inRange(temp, -273.15) && inRange(feels, -273.15) && abs(feels - temp) >= 3
}

private fun windTrigger(hourly: List<RegionalWeather>): WindKind? = when {
    hourly.any { inRange(it.windGustMps, 10.8) } -> WindKind.GUST
    hourly.any { !inRange(it.windGustMps, 0.0) && inRange(it.windMps, 10.8) } -> WindKind.SUSTAINED
    else -> null
}

/** UV samples cover one hour. Select the first remaining contiguous ≥3 daylight window. */
private fun uvProtectionWindow(hourly: List<RegionalWeather>, nowMs: Double, daylight: TimeWindow?): UVWindow? {
    if (daylight == null) return null
    val samples = hourly.mapNotNull { sample ->
        val at = sample.atMs
        val uv = sample.uvIndex
        if (at != null && at.isFinite() && uv != null && inRange(uv, 3.0)) at to uv else null
    }.sortedBy { it.first }
    var window: UVWindow? = null
    for ((at, uv) in samples) {
        val start = maxOf(at, daylight.startMs, nowMs)
        val end = minOf(at + HOUR_MS, daylight.endMs)
        if (start >= end) continue
        if (window != null && start > window.endMs) break
        window = UVWindow(window?.startMs ?: start, end, maxOf(window?.peak ?: 0.0, uv))
    }
    return window
}
