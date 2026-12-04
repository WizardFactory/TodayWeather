package net.wizardfactory.todayweather.ui.forecast

import java.net.URI
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import net.wizardfactory.todayweather.core.data.CoordinateAirForecast
import net.wizardfactory.todayweather.core.data.CoordinatePollenForecast
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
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
import net.wizardfactory.todayweather.core.domain.forecast.ForecastFormat
import net.wizardfactory.todayweather.core.domain.forecast.PollenRow
import net.wizardfactory.todayweather.core.domain.nation.BoundHtml
import net.wizardfactory.todayweather.core.storage.UnitSettings

internal data class RegionalHour(val metrics: RegionalWeather, val displayWind: Double?)
internal data class RegionalAirHour(val at: Long, val values: Map<String, Double>)
internal data class RegionalDay(
    val date: LocalDate,
    val lowC: Double?,
    val highC: Double?,
    val rainChance: Double?,
    val rainMm: Double?,
    val rainBasis: String?,
    val uv: Double?,
    val warning: Boolean,
    val pollen: RegionalPollen?,
    val kmaPollen: Boolean,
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
)

/** Maps the viewed response into RX-1's SI policy inputs and preserves the display data's provenance. */
internal class RegionalForecast private constructor(
    val policy: RegionalForecastPolicy,
    val warnings: List<RegionalWarning>,
    val hours: List<RegionalHour>,
    val days: List<RegionalDay>,
    val observed: List<JsonObject>,
    val observedHours: List<RegionalAirHour>,
    val airSummary: String?,
    val airForecast: CoordinateAirForecast?,
    val zone: ZoneId,
    val units: UnitSettings,
    val now: Long,
    val feelsPeak: Double?,
    val uvPeak: Double?,
    val kmaPollen: List<PollenRow>,
    val feedsPending: Boolean,
) {
    val hasWarning get() = warnings.isNotEmpty()
    val hasAir get() = observed.isNotEmpty() || !airSummary.isNullOrBlank() || airForecast != null

    companion object {
        fun of(
            entry: WeatherEntry?, country: String?, units: UnitSettings, now: Long,
            allowWarnings: Boolean, warnings: CoordinateWarnings?,
            air: CoordinateAirForecast?, pollen: CoordinatePollenForecast?, feedsPending: Boolean = false,
        ): RegionalForecast {
            val weather = entry?.liveWeather ?: entry?.weather
            val zone = zone(entry?.timeZoneId) ?: when (country) {
                "KR" -> ZoneId.of("Asia/Seoul")
                "FR" -> ZoneId.of("Europe/Paris")
                "ES" -> ZoneId.of("Europe/Madrid")
                else -> ZoneOffset.UTC
            }
            val instant = Instant.ofEpochMilli(now)
            val date = instant.atZone(zone).toLocalDate()
            val today = date.window(zone)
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
            val hourRows = weather?.objects("timeTable").orEmpty().mapNotNull { row ->
                val at = row.at() ?: row.text("dateObj")?.let { localTimestamp(it, zone) }
                    ?: row.date()?.let { day -> solarTime(row.text("time"), day, zone) } ?: return@mapNotNull null
                if (at < now - HOUR || at > now + 24 * HOUR) return@mapNotNull null
                RegionalHour(row.metrics(tempUnit, windUnit, at, details[at]), row.nonnegative("wsd").takeIf { windUnit == units.windSpeedUnit })
            }
            val usedHours = hourRows.mapNotNull { it.metrics.atMs }.toSet()
            val hours = (hourRows + details.filterKeys { it !in usedHours && it in (now - HOUR)..(now + 24 * HOUR) }
                .map { (at, row) -> RegionalHour(row.metrics(tempUnit, windUnit, at, row), null) }).sortedBy { it.metrics.atMs }
            val observed = observations(weather, current)
            val airForecast = air?.takeIf { now < it.validUntilMillis }?.let { forecast ->
                val rows = forecast.rows.filterIsInstance<JsonObject>().filter { row ->
                    row.at()?.let { it > now } == true && (row.obj("indexes")?.isNotEmpty() == true || row.obj("pollutants")?.isNotEmpty() == true)
                }
                forecast.copy(rows = JsonArray(rows)).takeIf { rows.isNotEmpty() }
            }
            val latestAir = current?.obj("arpltn") ?: observed.firstOrNull()
            val currentMetrics = current?.metrics(tempUnit, windUnit)?.copy(
                airKoreaGrade = latestAir?.number("aqiGrade").takeIf { latestAir?.text("source") in setOf("airkorea", "airkorea_who") ||
                    (country == "KR" && latestAir?.text("source") == null) } ?: latestAir?.number("khaiGrade").takeIf { country == "KR" },
                epaAqi = latestAir?.number("aqiValue").takeIf { latestAir?.text("source") in setOf("airnow", "aqicn", "waqi") },
                owm = latestAir?.obj("indexes")?.number("owm"),
            )
            val active = if (!allowWarnings) emptyList() else if (country == "KR") {
                if (entry?.liveWeather != null && now < entry.loadedAt + WeatherRepository.GATE_MS) domesticWarnings(current) else emptyList()
            } else warnings?.current(now)?.warnings.orEmpty().map { it.presentation(country) }
            val pollenPayload = pollen?.takeIf { it.region == country }?.payload()
            val pollenZone = zone(pollen?.timeZone) ?: zone
            val localPollenDay = instant.atZone(pollenZone).toLocalDate().toString()
            val utcPollenDay = instant.atZone(ZoneOffset.UTC).toLocalDate().toString()
            val kma = country == "KR"
            val input = RegionalForecastInput(
                nowMs = now.toDouble(),
                today = today,
                daylight = daylight,
                current = currentMetrics,
                hourly = hours.map { it.metrics },
                airForecast = airForecast?.rows?.filterIsInstance<JsonObject>()?.mapNotNull { it.airMetrics() }.orEmpty(),
                observedAir = observed.isNotEmpty(),
                activeWarning = active.isNotEmpty(),
                dailyUvIndex = todayRow?.uv(),
                dailyLowC = todayRow?.temperature("tempMin_c", "tmn", tempUnit),
                kmaGrades = if (kma) todayRow?.domesticPollen()?.map { it.first }.orEmpty() else emptyList(),
            )
            val pollenContext = PollenContext(entry?.coordinatePollenForecastAvailable == true, pollenPayload, localPollenDay, utcPollenDay)
            val policy = ViewedCityProfile(country).evaluate(input, pollenContext)
            val days = daily.mapNotNull { row ->
                val day = row.date()?.takeIf { it >= date } ?: return@mapNotNull null
                val window = day.window(zone)
                val sourceRain = row.nonnegative("precip").takeUnless { kma }
                val forecastRain = row.nonnegative("r06").takeUnless { row.number("r06Hours") == 0.0 }
                val displayedRain = if (kma) forecastRain else row.nonnegative("rn1") ?: forecastRain
                val dayPollen = day.toString()
                RegionalDay(day, row.temperature("tempMin_c", "tmn", tempUnit), row.temperature("tempMax_c", "tmx", tempUnit),
                    row.number("pop")?.takeIf { it in 0.0..100.0 },
                    sourceRain ?: displayedRain?.let { if (precipitationUnit == "in") it * 25.4 else it },
                    row.text("precipitationBasis") ?: "forecast",
                    row.uv(),
                    active.any { warning -> warning.from?.let { it < window.endMs } == true && warning.end?.let { it > window.startMs } == true },
                    RegionalPolicy.validateCoordinatePollen(country, now.toDouble(), pollenContext.copy(todayLocal = dayPollen, todayUtc = dayPollen)),
                    kma && row.domesticPollen().isNotEmpty())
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
            return RegionalForecast(policy, active, hours, days, observed, observedHours(weather, zone),
                current?.text("summaryAir"), airForecast, zone, units, now, feelsPeak, uvPeak,
                if (kma) ForecastFormat.pollenRows(todayRow) ?: todayRow?.domesticPollen()?.map { it.second }.orEmpty() else emptyList(), feedsPending)
        }
    }
}

private const val HOUR = 3_600_000.0

private fun zone(value: String?) = value?.let { runCatching { ZoneId.of(it) }.getOrNull() }
private fun LocalDate.window(zone: ZoneId) = TimeWindow(
    atStartOfDay(zone).toInstant().toEpochMilli().toDouble(),
    plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli().toDouble(),
)

private fun parseDay(value: String): LocalDate? = runCatching {
    if (value.length == 8) LocalDate.parse(value, DateTimeFormatter.BASIC_ISO_DATE) else LocalDate.parse(value.take(10))
}.getOrNull()

private fun JsonObject.date() = text("date")?.let(::parseDay)
private fun JsonObject.warningText(name: String): String? =
    text(name)?.let { BoundHtml.lines(JsonPrimitive(it)).joinToString("\n").takeIf(String::isNotBlank) }
private fun solarTime(text: String?, day: LocalDate, zone: ZoneId): Double? {
    if (text.isNullOrBlank()) return null
    if (text.length > 10) return parseInstant(text) ?: localTimestamp(text, zone)
    val time = if (':' in text) text else if (text.length <= 2) text.padStart(2, '0') + ":00" else text.padStart(4, '0').let {
        it.take(2) + ":" + it.takeLast(2)
    }
    return runCatching {
        val local = if (time == "24:00") day.plusDays(1).atStartOfDay() else LocalDateTime.of(day, LocalTime.parse(time))
        local.atZone(zone).toInstant().toEpochMilli().toDouble()
    }.getOrNull()
}
private fun localTimestamp(value: String, zone: ZoneId): Double? {
    val date = value.take(10).replace('.', '-').let(::parseDay) ?: return null
    return solarTime(value.drop(11).take(5), date, zone)
}
private fun parseInstant(value: String?) = value?.let {
    runCatching { Instant.parse(it).toEpochMilli().toDouble() }.getOrNull() ?: it.toDoubleOrNull()?.takeIf { n -> n >= 1e12 }
}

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

private fun observations(weather: JsonObject?, current: JsonObject?): List<JsonObject> {
    val stations = weather?.objects("airInfoList").orEmpty()
    val rows = if (weather?.get("airInfoList") is JsonArray) stations else listOfNotNull(weather?.obj("airInfo") ?: current?.obj("arpltn"))
    return rows.mapNotNull { row ->
        val reading = row.obj("last") ?: row
        reading.takeIf { hasAirValues(it) }?.let {
            val metadata = row.filterKeys { key -> key in setOf("source", "attribution", "observedAt") }
            JsonObject(metadata + it)
        }
    }
}

internal val airCodes = listOf("aqi", "khai", "pm25", "pm10", "o3", "no2", "so2", "co")
private fun hasAirValues(reading: JsonObject) = airCodes.any { reading.nonnegative(it + "Value") != null }

private fun observedHours(weather: JsonObject?, zone: ZoneId): List<RegionalAirHour> {
    val station = weather?.objects("airInfoList")?.firstOrNull() ?: weather?.obj("airInfo") ?: return emptyList()
    val reading = station.obj("last") ?: return emptyList()
    fun time(value: String?) = value?.let { parseInstant(it) ?: localTimestamp(it, zone) }?.toLong()
    val observedAt = time(reading.text("observedAt") ?: reading.text("dataTime")) ?: return emptyList()
    val pollutants = station.obj("pollutants") ?: return emptyList()
    val byHour = sortedMapOf<Long, MutableMap<String, Double>>()
    for (code in listOf("aqi", "pm25", "o3")) {
        for (row in pollutants.obj(code)?.objects("hourly").orEmpty()) {
            val at = time(row.text("date")) ?: continue
            val value = row.nonnegative("val") ?: continue
            if (at <= observedAt && row.text("pubDate") == null) byHour.getOrPut(at) { mutableMapOf() }[code] = value
        }
    }
    return byHour.entries.toList().takeLast(12).map { RegionalAirHour(it.key, it.value) }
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
    put("retrievedAt", Instant.ofEpochMilli(validUntilMillis - 86_400_000L).toString())
    put("days", days)
    timeZone?.let { put("timeZone", it) }
    unit?.let { put("unit", it) }
    aggregation?.let { put("aggregation", it) }
    referenceTime?.let { put("referenceTime", it) }
}

private fun domesticWarnings(current: JsonObject?): List<RegionalWarning> {
    val rows = current?.objects("specialInfo").orEmpty().ifEmpty { current?.objects("special").orEmpty() }
    return rows.mapIndexedNotNull { index, row ->
        val event = row.warningText("event") ?: row.warningText("weatherStr") ?: row.warningText("name") ?: return@mapIndexedNotNull null
        RegionalWarning(row.text("id") ?: "KMA-$index", event, "KMA", row.text("levelStr"),
            parseInstant(row.text("effectiveAt"))?.toLong(), parseInstant(row.text("endsAt"))?.toLong(),
            row.warningText("description") ?: row.warningText("comment"), row.warningText("instruction"), row.text("region"), RegionalPolicy.officialWarningPortal("KR"))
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
    return RegionalWarning("$issuer:$id", payload.warningText("headline") ?: event, payload.text("issuerLabel") ?: issuer,
        payload.text("level") ?: payload.text("severity"), effectiveAt, effectiveEnd, payload.warningText("description"),
        payload.warningText("instruction"), area?.text("name") ?: area?.text("code") ?: payload.text("scope"),
        source.takeIf { allowed } ?: portal)
}
