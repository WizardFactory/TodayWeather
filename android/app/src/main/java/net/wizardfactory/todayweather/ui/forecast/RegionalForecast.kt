package net.wizardfactory.todayweather.ui.forecast

import java.net.URI
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import net.wizardfactory.todayweather.core.data.CoordinateAirForecast
import net.wizardfactory.todayweather.core.data.CoordinatePollenForecast
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
import net.wizardfactory.todayweather.core.data.ForecastPresentation
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.domain.PollenContext
import net.wizardfactory.todayweather.core.domain.RegionalAirForecast
import net.wizardfactory.todayweather.core.domain.RegionalForecastInput
import net.wizardfactory.todayweather.core.domain.RegionalForecastPolicy
import net.wizardfactory.todayweather.core.domain.RegionalPolicy
import net.wizardfactory.todayweather.core.domain.RegionalPollen
import net.wizardfactory.todayweather.core.domain.RegionalWeather
import net.wizardfactory.todayweather.core.domain.TimeWindow
import net.wizardfactory.todayweather.core.domain.ViewedCityProfile
import net.wizardfactory.todayweather.core.domain.Warnings
import net.wizardfactory.todayweather.core.domain.forecast.ForecastFormat
import net.wizardfactory.todayweather.core.domain.forecast.PollenRow
import net.wizardfactory.todayweather.core.domain.nation.BoundHtml
import net.wizardfactory.todayweather.core.storage.UnitSettings

internal data class RegionalHour(
    val metrics: RegionalWeather,
    val displayWind: Double?,
    val precipitation: Double? = null,
    val precipitationBasis: String? = null,
    val rainChance: Double? = null,
    val rainHours: Double? = null,
    val snowDepth: Double? = null,
    val snowfall: Double? = null,
    val snowHours: Double? = null,
)
internal data class RegionalAirHour(val at: Long, val values: Map<String, Double>)
internal data class RegionalAirStation(
    val last: JsonObject,
    val observedHours: List<RegionalAirHour>,
    val forecastHours: List<RegionalAirHour>,
    val forecastSource: String?,
    /** The reading's `observedAt`, `dataTime` or `date` as epoch milliseconds; null when it is absent or unreadable. */
    val readingAt: Long? = null,
    val sourceIndex: Int = 0,
) {
    val hasObservation get() = last.hasAirValues() || observedHours.isNotEmpty()
}

internal data class RegionalDay(
    val date: String,
    val startMillis: Long,
    val lowC: Double?,
    val highC: Double?,
    val rainChance: Double?,
    val rainMm: Double?,
    val rainBasis: String?,
    val uv: Double?,
    val warning: Boolean,
    val pollen: RegionalPollen?,
    val kmaPollen: Boolean,
    val humidity: Double? = null,
    val wind: Double? = null,
    val sunrise: String? = null,
    val sunset: String? = null,
    val kmaPollenRows: List<PollenRow> = emptyList(),
    val foodSafety: String? = null,
    val rainHours: Double? = null,
    val snowDepth: Double? = null,
    val snowfall: Double? = null,
    val snowHours: Double? = null,
)

internal data class RegionalWarning(
    val id: String,
    val event: String,
    val issuer: String,
    val severity: String?,
    val from: Long?,
    val end: Long?,
    val description: String?,
    val instruction: String?,
    val area: String?,
    val url: String?,
    val french: Boolean = false,
    val maximum: Boolean = false,
    val hazard: Int? = null,
    val level: Int? = null,
    val publication: Long? = null,
)

/** Maps the viewed response into RX-1's SI policy inputs and preserves the display data's provenance. */
internal class RegionalForecast private constructor(
    val policy: RegionalForecastPolicy,
    val warnings: List<RegionalWarning>,
    val hours: List<RegionalHour>,
    val readingHours: List<RegionalHour>,
    val days: List<RegionalDay>,
    val airStations: List<RegionalAirStation>,
    val airSummary: String?,
    val airForecast: CoordinateAirForecast?,
    val zone: TimeZone,
    val units: UnitSettings,
    val now: Long,
    val feelsPeak: Double?,
    val uvPeak: Double?,
    val wbgtPeak: Double?,
    val kmaPollen: List<PollenRow>,
    val feedsPending: Boolean,
    val presentation: ForecastPresentation?,
    val presentAt: ((Long) -> ForecastPresentation)?,
    val country: String?,
    val warningZone: TimeZone?,
    val allowsCompatibility: Boolean,
    val airLoading: Boolean = false,
) {
    val hasWarning get() = warnings.isNotEmpty()
    val hasAir get() = airStations.any { it.hasObservation || it.forecastHours.isNotEmpty() } || !airSummary.isNullOrBlank() || airForecast != null

    fun priorSameHour(selected: Long): RegionalHour? {
        val day = Calendar.getInstance(zone).apply {
            timeInMillis = selected
            set(Calendar.HOUR_OF_DAY, 12)
            add(Calendar.DATE, -1)
        }
        val wall = SimpleDateFormat("yyyyMMddHHmm", Locale.ROOT).apply { timeZone = zone }
        val target = wall.format(day.time).take(8) + wall.format(Date(selected)).takeLast(4)
        return readingHours.singleOrNull { hour -> hour.metrics.atMs?.toLong()?.let {
            wall.format(Date(it)) == target
        } == true }
    }

    companion object {
        fun of(
            entry: WeatherEntry?, country: String?, units: UnitSettings, now: Long,
            allowWarnings: Boolean, warnings: CoordinateWarnings?,
            air: CoordinateAirForecast?, pollen: CoordinatePollenForecast?, feedsPending: Boolean = false,
            presentation: ForecastPresentation? = null, presentAt: ((Long) -> ForecastPresentation)? = null,
            weatherFailed: Boolean = false,
            allowsCompatibility: Boolean = true,
            airLoading: Boolean = false,
        ): RegionalForecast {
            val weather = entry?.liveWeather ?: entry?.weather
            val warningZone = zone(entry?.timeZoneId) ?: TimeZone.getTimeZone("Asia/Seoul").takeIf { country == "KR" }
            val zone = warningZone ?: UTC
            val date = localDate(now, zone)
            val today = checkNotNull(dayWindow(date, zone))
            val tempUnit = entry?.temperatureUnit ?: units.temperatureUnit
            val windUnit = entry?.windSpeedUnit ?: units.windSpeedUnit
            val precipitationUnit = entry?.precipitationUnit ?: units.precipitationUnit
            val current = weather?.obj("currentWeather")
            val daily = weather?.objects("dayChart")?.firstOrNull()?.objects("values").orEmpty()
            val todayRow = daily.firstOrNull { it.date() == date } ?: current?.obj("today")?.takeIf { it.date() == date }
            val daylight = todayRow?.let { row ->
                val rise = solarTime(row.text("sunrise"), date, zone)
                val set = solarTime(row.text("sunset"), date, zone)
                if (rise != null && set != null && set > rise) TimeWindow(rise, set) else null
            }
            val details = weather?.objects("hourlyDetails").orEmpty().mapNotNull { row ->
                row.at()?.let { it to row }
            }.toMap()
            fun reading(row: JsonObject): RegionalHour? {
                val at = row.forecastPoint(zone, daily = false) ?: return null
                val observed = row.nonnegative("rn1")
                val forecastRain = row.nonnegative("r06").takeUnless { row.number("r06Hours") == 0.0 }
                val approximate = row.text("rn1Approx") == "true"
                val useObserved = observed != null && (at < now || approximate || forecastRain == null)
                val rainMm = row.nonnegative("precip").takeUnless { country == "KR" }
                    ?: (if (useObserved) observed else forecastRain)?.let { if (precipitationUnit == "in") it * 25.4 else it }
                val basis = row.text("precipitationBasis") ?: if (country != "KR") null else when {
                    useObserved && approximate -> "approx"
                    useObserved && at < now -> "observed"
                    !useObserved && forecastRain != null -> "forecast"
                    else -> null
                }
                return RegionalHour(row.metrics(tempUnit, windUnit, at, details[at]),
                    row.nonnegative("wsd").takeIf { windUnit == units.windSpeedUnit },
                    rainMm?.let { if (units.precipitationUnit == "in") it / 25.4 else it }, basis,
                    row.number("pop")?.takeIf { at >= now && it in 0.0..100.0 },
                    row.number("r06Hours")?.takeIf { !useObserved && it > 0 }, row.nonnegative("sn1"),
                    row.nonnegative("s06")?.takeUnless { row.number("s06Hours") == 0.0 },
                    row.number("s06Hours")?.takeIf { it > 0 })
            }
            val hourRows = weather?.objects("timeTable").orEmpty().mapNotNull(::reading)
            val usedHours = hourRows.mapNotNull { it.metrics.atMs }.toSet()
            val extraDetails = details.filterKeys { it !in usedHours }
                .map { (at, row) -> RegionalHour(row.metrics(tempUnit, windUnit, at, row), null) }
            val history = weather?.objects("timeChart")?.firstOrNull { it.text("name") == "yesterday" }
                ?.objects("values").orEmpty().mapNotNull { it.obj("value")?.let(::reading) }
            val precise = entry?.preciseHours.orEmpty().mapNotNull(::reading)
            val readingHours = (hourRows + history + extraDetails + precise).distinctBy { it.metrics.atMs }.sortedBy { it.metrics.atMs }
            val hours = (hourRows + extraDetails).filter { (it.metrics.atMs ?: Double.NaN) in (now - HOUR)..(now + 24 * HOUR) }
                .sortedBy { it.metrics.atMs }
            val airStations = airStations(weather, current, zone, now)
            val airForecast = air?.takeIf { now < it.validUntilMillis }?.let { forecast ->
                val rows = forecast.rows.filterIsInstance<JsonObject>().filter { row ->
                    row.at()?.let { it > now } == true && (row.obj("indexes")?.isNotEmpty() == true || row.obj("pollutants")?.isNotEmpty() == true)
                }
                forecast.copy(rows = JsonArray(rows)).takeIf { rows.isNotEmpty() }
            }
            val latestAir = current?.obj("arpltn") ?: airStations.firstOrNull { it.last.hasAirValues() }?.last
            val currentMetrics = current?.metrics(tempUnit, windUnit)?.copy(
                airKoreaGrade = latestAir?.number("aqiGrade").takeIf { latestAir?.text("source") in setOf("airkorea", "airkorea_who") ||
                    (country == "KR" && latestAir?.text("source") == null) } ?: latestAir?.number("khaiGrade").takeIf { country == "KR" },
                epaAqi = latestAir?.number("aqiValue").takeIf { latestAir?.text("source") in setOf("airnow", "aqicn", "waqi") },
                owm = latestAir?.obj("indexes")?.number("owm"),
            )
            val active = if (!allowWarnings) emptyList() else if (country == "KR") {
                if (!weatherFailed && entry?.liveWeather != null && (now < entry.loadedAt + WeatherRepository.GATE_MS ||
                    presentation?.messages?.any { it.action == "warnings" && !it.ranked } == true)) domesticWarnings(current)
                else emptyList()
            } else warnings?.current(now)?.warnings.orEmpty().map { it.presentation(country) }
            val pollenPayload = pollen?.takeIf { it.region == country }?.payload()
            val pollenZone = zone(pollen?.timeZone) ?: zone
            val localPollenDay = localDate(now, pollenZone)
            val utcPollenDay = localDate(now, UTC)
            val kma = country == "KR"
            val input = RegionalForecastInput(
                nowMs = now.toDouble(),
                today = today,
                daylight = daylight,
                current = currentMetrics,
                hourly = hours.map { it.metrics },
                airForecast = airForecast?.rows?.filterIsInstance<JsonObject>()?.mapNotNull { it.airMetrics() }.orEmpty(),
                observedAir = airStations.isNotEmpty(),
                activeWarning = active.isNotEmpty(),
                dailyUvIndex = todayRow?.uv(),
                dailyLowC = todayRow?.temperature("tempMin_c", "tmn", tempUnit),
                kmaGrades = if (kma) todayRow?.domesticPollen()?.map { it.first }.orEmpty() else emptyList(),
            )
            val pollenContext = PollenContext(entry?.coordinatePollenForecastAvailable == true, pollenPayload, localPollenDay, utcPollenDay)
            val policy = ViewedCityProfile(country).evaluate(input, pollenContext)
            val days = daily.mapNotNull { row ->
                val day = row.date() ?: return@mapNotNull null
                val window = dayWindow(day, zone) ?: return@mapNotNull null
                val sourceRain = row.nonnegative("precip").takeUnless { kma }
                val forecastRain = row.nonnegative("r06").takeUnless { row.number("r06Hours") == 0.0 }
                val observedRain = row.nonnegative("rn1").takeUnless { kma && day >= date }
                val displayedRain = observedRain ?: forecastRain
                val rainBasis = row.text("precipitationBasis") ?: when {
                    kma && day < date && observedRain != null -> "observed"
                    day > date && !kma -> "forecast"
                    day >= date && sourceRain == null && observedRain == null && forecastRain != null -> "forecast"
                    else -> null
                }
                RegionalDay(day, window.startMs.toLong(), row.temperature("tempMin_c", "tmn", tempUnit), row.temperature("tempMax_c", "tmx", tempUnit),
                    row.number("pop")?.takeIf { day >= date && it in 0.0..100.0 },
                    sourceRain ?: displayedRain?.let { if (precipitationUnit == "in") it * 25.4 else it },
                    rainBasis,
                    row.uv(),
                    warningZone != null && active.any { warning -> warning.from?.let { it < window.endMs } == true && warning.end?.let { it > window.startMs } == true },
                    RegionalPolicy.validateCoordinatePollen(country, now.toDouble(), pollenContext.copy(todayLocal = day, todayUtc = day)),
                    kma && row.domesticPollen().isNotEmpty(), row.nonnegative("reh"), row.nonnegative("wsd"),
                    row.text("sunrise"), row.text("sunset"), if (kma) row.domesticPollen().map { it.second } else emptyList(),
                    row.text("fsnStr"), row.number("r06Hours")?.takeIf { observedRain == null && it > 0 },
                    row.nonnegative("sn1"), row.nonnegative("s06")?.takeUnless { row.number("s06Hours") == 0.0 },
                    row.number("s06Hours")?.takeIf { it > 0 })
            }
            val feelsPeak = (listOfNotNull(currentMetrics) + input.hourly.filter { it.atMs?.let { at -> at in now.toDouble()..(now + 12 * HOUR) } == true })
                .mapNotNull { row ->
                    val temp = row.tempC ?: return@mapNotNull null
                    val feels = row.feelsLikeC ?: return@mapNotNull null
                    feels to abs(temp - feels)
                }.maxByOrNull { it.second }?.first
            val uvPeak = (listOfNotNull(input.current?.uvIndex, input.dailyUvIndex) + input.hourly.filter {
                it.atMs?.let { at -> at >= today.startMs && at < today.endMs } == true
            }.mapNotNull { it.uvIndex }).maxOrNull()
            val wbgtPeak = input.hourly.filter { it.atMs?.let { at -> at in now.toDouble()..(now + 24 * HOUR) } == true }
                .mapNotNull { it.wbgtC }.maxOrNull()
            return RegionalForecast(policy, active, hours, readingHours, days, airStations,
                current?.text("summaryAir"), airForecast, zone, units, now, feelsPeak, uvPeak, wbgtPeak,
                if (kma) ForecastFormat.pollenRows(todayRow) ?: todayRow?.domesticPollen()?.map { it.second }.orEmpty() else emptyList(), feedsPending, presentation, presentAt, country, warningZone, allowsCompatibility, airLoading)
        }
    }
}

private const val HOUR = 3_600_000.0

private val UTC = TimeZone.getTimeZone("UTC")
private val zones by lazy { TimeZone.getAvailableIDs().toSet() }
private val basicDate = Regex("[0-9]{8}")
private val isoDate = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
private val absoluteSuffix = Regex("(Z|[+-][0-9]{2}:[0-9]{2})$")

private fun zone(value: String?) = value?.takeIf { it in zones }?.let(TimeZone::getTimeZone)
private fun dateFormat(pattern: String, zone: TimeZone) = SimpleDateFormat(pattern, Locale.ROOT).apply {
    timeZone = zone
    isLenient = false
}
private fun localDate(time: Long, zone: TimeZone) = dateFormat("yyyy-MM-dd", zone).format(Date(time))

private fun dayWindow(day: String, zone: TimeZone): TimeWindow? {
    val midnight = Warnings.jsDate(JsonPrimitive("${day}T00:00"), zone) ?: return null
    val tomorrow = Calendar.getInstance(zone).apply {
        timeInMillis = midnight
        add(Calendar.DAY_OF_MONTH, 1)
        set(Calendar.HOUR_OF_DAY, 0)
    }.timeInMillis
    return TimeWindow(midnight.toDouble(), tomorrow.toDouble())
}

private fun parseDay(value: String): String? = when {
    basicDate.matches(value) -> value.take(4) + "-" + value.substring(4, 6) + "-" + value.takeLast(2)
    else -> value.take(10).takeIf(isoDate::matches)
}

private fun JsonObject.date() = text("date")?.let(::parseDay)

internal fun JsonObject.forecastPoint(zone: TimeZone, daily: Boolean): Double? =
    if (daily) date()?.let { dayWindow(it, zone)?.startMs }
    else at() ?: text("dateObj")?.let { localTimestamp(it, zone) }
        ?: date()?.let { solarTime(text("time"), it, zone) }
private fun JsonObject.warningText(name: String): String? =
    text(name)?.let { BoundHtml.lines(JsonPrimitive(it)).joinToString("\n").takeIf(String::isNotBlank) }

private fun solarTime(text: String?, day: String, zone: TimeZone): Double? {
    if (text.isNullOrBlank()) return null
    if (text.length > 10) return parseInstant(text) ?: localTimestamp(text, zone)
    val time = if (':' in text) text else if (text.length <= 2) text.padStart(2, '0') + ":00" else text.padStart(4, '0').let {
        it.take(2) + ":" + it.takeLast(2)
    }
    return wallInstant(day, time, zone)?.toDouble()
}

private fun wallInstant(day: String, time: String, zone: TimeZone): Long? {
    val wall = Warnings.jsDate(JsonPrimitive("${day}T${time}Z")) ?: return null
    return listOf(wall - 86_400_000, wall, wall + 86_400_000)
        .map { wall - zone.getOffset(it) }.distinct()
        .singleOrNull { it + zone.getOffset(it) == wall }
}

private fun localTimestamp(value: String, zone: TimeZone): Double? {
    val date = value.take(10).replace('.', '-').let(::parseDay) ?: return null
    return solarTime(value.drop(11).take(5), date, zone)
}

private fun parseInstant(value: String?) = value?.let {
    if (absoluteSuffix.containsMatchIn(it)) Warnings.jsDate(JsonPrimitive(it))?.toDouble()
    else it.toDoubleOrNull()?.takeIf { n -> n.isFinite() && n >= 1e12 }
}

private val stationClock = Regex("\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?")

private fun stationTime(value: String, zone: TimeZone): Long? {
    parseInstant(value)?.let { return it.toLong() }
    val day = parseDay(value.take(10).replace('.', '-')) ?: return null
    val time = value.drop(11)
    if (!stationClock.matches(time)) return null
    return wallInstant(day, time, zone)
}

internal fun regionalAirTimestamp(at: String): Long? = stationTime(at, TimeZone.getTimeZone("Asia/Seoul"))

internal fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull?.takeIf(String::isNotBlank)
internal fun JsonObject.number(name: String): Double? = (this[name] as? JsonPrimitive)?.doubleOrNull?.takeIf(Double::isFinite)
internal fun JsonObject.nonnegative(name: String): Double? = number(name)?.takeIf { it >= 0.0 }
internal fun JsonObject.obj(name: String) = this[name] as? JsonObject
private fun JsonObject.objects(name: String) = (this[name] as? JsonArray)?.filterIsInstance<JsonObject>().orEmpty()
internal fun JsonObject.at() = parseInstant(text("at") ?: text("dateObj"))
private fun JsonObject.uv() = nonnegative("uvIndex") ?: nonnegative("ultrv")
private val domesticPollenFields = listOf(
    Triple("pollenOak", "flowerWoody", "LOC_POLLEN_OAK"),
    Triple("pollenPine", "flowerPine", "LOC_POLLEN_PINE"),
    Triple("pollenWeeds", "flowerWeeds", "LOC_POLLEN_WEEDS"),
)
private fun JsonObject.domesticPollen() = domesticPollenFields.mapNotNull { (name, raw, label) ->
    val grade = (number(name) ?: number(raw) ?: number(raw + "Grade"))
        ?.takeIf { it in 0.0..3.0 && it == it.toInt().toDouble() } ?: return@mapNotNull null
    grade to PollenRow(label, text(raw + "Str") ?: "${grade.toInt()} / 3", label + "_INFO", "LOC_POLLEN_ADVICE_${grade.toInt()}")
}
private fun JsonObject.temperature(canonical: String, display: String, unit: String) =
    (number(canonical) ?: number(display)?.takeUnless { it == -50.0 }?.let { if (unit == "F") (it - 32) / 1.8 else it })
        ?.takeIf { it > -90.0 && it < 75.0 }

private val compass = listOf("N", "NEN", "NE", "ENE", "E", "ESE", "ES", "SES", "S", "SWS", "SW", "WSW", "W", "WNW", "WN", "NWN")
private fun JsonObject.metrics(tempUnit: String, windUnit: String, at: Double? = null, detail: JsonObject? = null): RegionalWeather =
    RegionalWeather(atMs = at,
        tempC = temperature("temp_c", if ("t3h" in this) "t3h" else "t1h", tempUnit),
        feelsLikeC = temperature("ftemp_c", "sensorytem", tempUnit),
        uvIndex = detail?.uv() ?: uv(),
        wbgtC = detail?.number("wbgtC"),
        windMps = nonnegative("windMps") ?: nonnegative("windSpd_ms") ?: nonnegative("wsd")?.let { speed ->
            when (windUnit) {
                "m/s" -> speed
                "km/h" -> speed / 3.6
                "mph" -> speed * 0.44704
                "kt" -> speed * 1852 / 3600
                else -> null // A Beaufort grade cannot recover the original speed.
            }
        },
        windGustMps = detail?.nonnegative("windGustMps"),
        windDegrees = (detail?.number("windDegrees") ?: number("windDegrees") ?: number("windDir"))?.takeIf { it in 0.0..360.0 }
            ?: compass.indexOf(text("wdd")).takeIf { it >= 0 }?.times(22.5),
        humidity = (number("reh") ?: number("humidity"))?.takeIf { it in 0.0..100.0 },
    )

internal val airCodes = listOf("aqi", "khai", "pm25", "pm10", "o3", "no2", "so2", "co")
internal fun JsonObject.hasAirValues() = airCodes.any { nonnegative(it + "Value") != null }
internal fun JsonObject.validAirGrade(): Int? = number("aqiGrade")
    ?.takeIf { it in 1.0..6.0 && it == it.toInt().toDouble() }
    ?.toInt()?.takeIf { it <= 4 || text("aqiStr") != null }

internal fun regionalStationDeadlines(weather: JsonObject?, zone: TimeZone, now: Long): List<Long> =
    airStations(weather, weather?.obj("currentWeather"), zone, now).flatMap { station ->
        listOfNotNull(station.readingAt?.plus(10_800_001)) + station.forecastHours.map { it.at + 1 }
    }

private fun airStations(weather: JsonObject?, current: JsonObject?, zone: TimeZone, now: Long): List<RegionalAirStation> {
    val rows = weather?.get("airInfoList") as? JsonArray
        ?: JsonArray(listOfNotNull(weather?.obj("airInfo") ?: current?.obj("arpltn")))
    val stationZone = if (weather?.text("source") == "KMA") TimeZone.getTimeZone("Asia/Seoul") else zone
    fun time(value: String?) = value?.let { stationTime(it, stationZone) }
    return rows.mapIndexedNotNull { index, item ->
        val station = item as? JsonObject ?: return@mapIndexedNotNull null
        val metadata = station.filterKeys { it in setOf("stationName", "sidoName", "source", "attribution", "observedAt", "dataTime") }
        val last = JsonObject(metadata + (station.obj("last") ?: station))
        val readingAt = time(last.text("observedAt") ?: last.text("dataTime") ?: last.text("date"))
        val observedAt = readingAt ?: now
        val pollutants = station.obj("pollutants")
        val observed = sortedMapOf<Long, MutableMap<String, Double>>()
        val forecasts = sortedMapOf<Long, MutableMap<String, Double>>()
        for (code in airCodes) {
            for (row in pollutants?.obj(code)?.objects("hourly").orEmpty()) {
                val at = time(row.text("date")) ?: continue
                val value = row.nonnegative("val") ?: continue
                // Legacy forecast rows can omit a publication timestamp.
                val series = if (row.text("pubDate") != null || at > observedAt) forecasts else observed
                series.getOrPut(at) { mutableMapOf() }[code] = value
            }
        }
        RegionalAirStation(last, observed.map { RegionalAirHour(it.key, it.value) },
            forecasts.map { RegionalAirHour(it.key, it.value) }, station.text("forecastSource"), readingAt, index)
            .takeIf { it.hasObservation || it.forecastHours.isNotEmpty() || it.last.validAirGrade() != null }
    }
}

private fun JsonObject.airMetrics(): RegionalAirForecast? {
    val at = at() ?: return null
    val indexes = obj("indexes")
    val local = indexes?.obj("local")
    return RegionalAirForecast(at, uaqi = indexes?.number("uaqi"), epaAqi = indexes?.number("us"),
        owm = indexes?.number("owm"), localCode = local?.text("code"), localAqi = local?.number("aqi"))
}

private fun CoordinatePollenForecast.payload() = buildJsonObject {
    put("source", source)
    put("region", region)
    put("attribution", attribution)
    put("retrievedAt", dateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", UTC).format(Date(validUntilMillis - 86_400_000L)))
    put("days", days)
    timeZone?.let { put("timeZone", it) }
    unit?.let { put("unit", it) }
    aggregation?.let { put("aggregation", it) }
    referenceTime?.let { put("referenceTime", it) }
}

private fun domesticWarnings(current: JsonObject?): List<RegionalWarning> {
    val rows = current?.objects("specialInfo").orEmpty().ifEmpty { current?.objects("special").orEmpty() }
    return rows.mapIndexedNotNull { index, row ->
        val event = row.warningText("weatherStr")?.let { it + row.warningText("levelStr").orEmpty() }
            ?: row.warningText("event") ?: row.warningText("name") ?: return@mapIndexedNotNull null
        RegionalWarning(row.text("id") ?: "KMA-$index", event, "KMA", row.text("levelStr"),
            parseInstant(row.text("effectiveAt"))?.toLong(), parseInstant(row.text("endsAt"))?.toLong(),
            row.warningText("description") ?: row.warningText("comment"), row.warningText("instruction"),
            row.warningText("locationName") ?: row.warningText("region"), RegionalPolicy.officialWarningPortal("KR"),
            hazard = row.text("weather")?.toIntOrNull(), level = row.text("level")?.toIntOrNull())
    }
}

private fun CoordinateWarnings.Warning.presentation(country: String?): RegionalWarning {
    val area = payload.obj("area")
    val portal = RegionalPolicy.officialWarningPortal(country)
    val source = payload.text("sourceUrl")
    val allowed = source?.let { candidate ->
        runCatching {
            val uri = URI(candidate)
            uri.scheme in setOf("https", "http") && uri.userInfo == null && uri.host != null &&
                uri.host.equals(portal?.let { URI(it).host }, ignoreCase = true)
        }.getOrDefault(false)
    } == true
    val french = issuer == "meteo-france" && country == "FR"
    val starts = if (french) payload.text("onsetAt") ?: payload.text("periodStartsAt") else null
    val from = if (french) parseInstant(starts)?.toLong()
        ?.takeIf { it < effectiveEnd } else effectiveAt
    return RegionalWarning(id, payload.warningText("headline") ?: event, payload.text("issuerLabel") ?: issuer,
        payload.text("level") ?: payload.text("severity"), from, effectiveEnd, payload.warningText("description"),
        payload.warningText("instruction"), area?.text("name") ?: area?.text("code") ?: payload.text("scope"),
        source.takeIf { allowed } ?: portal, french, french && payload.text("onsetAt") == null &&
        payload.text("periodStartsAt") != null, publication = effectiveAt)
}
