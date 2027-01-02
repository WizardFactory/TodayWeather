package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.abs
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import net.wizardfactory.todayweather.core.domain.WeatherConverter

private const val HOUR = 3600L
private val kst = ZoneId.of("Asia/Seoul")
private const val KMA_CREDIT = "Korea Meteorological Administration"
private val kmaStationSources = setOf("KMA_ASOS", "KMA_STATION_HOURLY", "KMA_STATION_LIVE")
private val credits = kmaStationSources.associateWith { KMA_CREDIT } + mapOf(
    "KMA" to KMA_CREDIT, "VC" to "Visual Crossing",
    "MFDS" to "Ministry of Food and Drug Safety", "airkorea" to "AirKorea", "kaq" to "KAQ",
    "google" to "Google Air Quality", "openweather" to "OpenWeather", "visualcrossing" to "Visual Crossing",
)

/** Primary coordinate evidence. Read the raw response once, before the UI repository merges cache rows. */
class AssistantEvidence(
    private val approvals: Set<String>,
) {
    fun read(
        raw: JsonObject, target: AssistantTarget, request: AssistantRead, window: TimeResolution.Window,
        wanted: Set<String>, at: Instant,
    ): ReadEvidence {
        val source = primarySource(raw)
        if (source == null || (target.country == "KR") != (source == "KMA") ||
            !matchesPoint(raw, target.latitude, target.longitude, source)) {
            return ReadEvidence(emptyList(), listOf(AssistantGap("coverage_mismatch")))
        }
        val zone = verifiedZone(target.zone) ?: return ReadEvidence(emptyList(), listOf(AssistantGap("unknown_zone")))
        val wireTimezone = raw.obj("timezone")
        val hasWireZone = "timezoneId" in wireTimezone
        if (source == "KMA" && zone != kst ||
            source == "VC" && hasWireZone && verifiedZone(wireTimezone.text("timezoneId"))?.rules != zone.rules) {
            return ReadEvidence(emptyList(), listOf(AssistantGap("unknown_zone")))
        }
        val civilZone = zone.takeIf { source == "KMA" || hasWireZone }
        val collector = EvidenceCollector(at, window, wanted, approvals)
        with(collector) {
            val units = raw.obj("units")
            val tempOk = units.text("temperatureUnit") == "C"
            val windOk = units.text("windSpeedUnit") == "m/s"
            val precipOk = units.text("precipitationUnit") == "mm"
            val airOk = units.text("airUnit") == request.units.air
            if (!tempOk) listOf("temperature", "feels_like", "yesterday_delta").forEach { gap("coverage_mismatch", it) }
            if (!windOk) gap("coverage_mismatch", "wind")
            if (!precipOk) gap("coverage_mismatch", "precipitation_amount")
            val now = request.time?.kind == "now"
            val daily = request.selection in setOf("daily", "life")
            val issueText = raw.obj("pubDate").text("VC")
            val anchor = wall(issueText, civilZone)?.takeIf { it <= at }?.plusSeconds(6 * HOUR)
            if (now && !daily && request.operation != ReadOperation.PRECIPITATION) {
                readCurrent(raw, source, civilZone, tempOk, windOk)
            }
            if (!daily && (!now || request.operation in setOf(ReadOperation.PRECIPITATION, ReadOperation.ADVICE) || request.selection == "hourly")) {
                if (source == "VC") {
                    val hours = WeatherConverter.readHourlyDetails(raw)
                    if (hours.isNotEmpty() && civilZone == null && isCivilStamp(issueText)) {
                        listOf("temperature", "feels_like", "uv", "precipitation_amount", "precipitation_probability")
                            .forEach { gap("unknown_zone", it) }
                    }
                    for (hour in hours) {
                        val start = parseInstant(hour.at) ?: continue
                        number(source, "temperature", hour.temperatureC?.takeIf { it in -90.0..60.0 }, "C", start, expires = anchor)
                        number(source, "feels_like", hour.feelsLikeC?.takeIf { it in -273.15..90.0 }, "C", start, expires = anchor)
                        number(source, "uv", hour.uvIndex, "index", start, expires = anchor)
                        val from = parseInstant(hour.precipFrom)
                        val until = parseInstant(hour.precipUntil)
                        if (from == start.minusSeconds(HOUR) && until == start) {
                            number(source, "precipitation_amount", hour.precipAmountMm, "mm", from, until, anchor)
                            number(source, "precipitation_probability", hour.precipProbabilityPct, "%", from, until, anchor)
                        }
                    }
                } else {
                    val issue = wall(raw.text("shortestPubDate"), zone)?.takeIf { it <= at }
                    if (issue == null) {
                        if (raw.rows("shortest").isNotEmpty()) gap("missing_validity", "precipitation_type")
                    } else for (row in raw.rows("shortest")) {
                        val start = slot(row, zone)?.takeIf { it > issue } ?: continue
                        val local = start.atZone(zone)
                        if (local.minute != 0 && start != local.toLocalDate().atStartOfDay(zone).toInstant()) continue
                        val latest = Instant.ofEpochSecond(issue.epochSecond / HOUR * HOUR).plusSeconds(6 * HOUR)
                        if (row.text("pubDate")?.let { wall(it, zone) != issue } ?: (start > latest)) continue
                        val until = start.plusSeconds(HOUR)
                        val expires = issue.plusSeconds(3 * HOUR)
                        val pty = row.number("pty")?.takeIf { it in 0.0..7.0 && it % 1 == 0.0 }?.toInt()
                        val kind = pty?.let { listOf("dry", "rain", "sleet", "snow", "rain", "rain", "sleet", "snow")[it] }
                        text(source, "precipitation_type", kind, start, until, expires, issue,
                            allowPriorDry = kind == "dry" && request.operation == ReadOperation.PRECIPITATION)
                        number(source, "precipitation_probability", row.number("pop")?.takeIf { it in 0.0..100.0 }, "%", start, until, expires, issue)
                        if (precipOk && row.number("rn1Hours") == 1.0 && row["rn1Approx"] == JsonPrimitive(false)) {
                            number(source, "precipitation_amount", row.nonnegative("rn1"), "mm", start.minusSeconds(HOUR), start, expires, issue)
                        }
                        if (tempOk) {
                            number(source, "temperature", temperature(row, "t1h", source), "C", start, expires = expires, issue = issue)
                            number(source, "feels_like", temperature(row, "sensorytem", source), "C", start, expires = expires, issue = issue)
                        }
                        if (windOk) number(source, "wind", row.nonnegative("wsd"), "m/s", start, expires = expires, issue = issue)
                        text(source, "sky", kmaSky(row.number("sky")), start, expires = expires, issue = issue)
                    }
                }
            }
            val readsDaily = daily || request.selection == "briefing"
            if (readsDaily && civilZone == null) {
                if (request.selection == "daily") gap("unknown_zone", "temperature")
                gap("unknown_zone", "uv")
            }
            if (readsDaily && civilZone != null) {
                val mid = raw.obj("midData")
                val days = if (source == "VC") raw.rows("daily") else mid.rows("dailyData")
                val today = at.atZone(zone).toLocalDate()
                for ((date, rows) in days.groupBy { date(it.text("date")) }) {
                    if (date == null || date < today) continue
                    val start = date.atStartOfDay(zone).toInstant()
                    val end = date.plusDays(1).atStartOfDay(zone).toInstant()
                    if (start >= end || start >= window.until || end <= window.from) continue
                    if (rows.size != 1 || rows.first().text("date") in mid.obj("dailyStatus").strings("unavailableDates")) {
                        gap("coverage_mismatch", "temperature")
                        continue
                    }
                    val row = rows.single()
                    val expires = if (source == "VC") anchor else domesticDayExpiry(raw, date, at)
                    if (tempOk && request.selection == "daily") {
                        val min = temperature(row, "tmn", source)
                        val max = temperature(row, "tmx", source)
                        if (min != null && max != null && min > max) gap("coverage_mismatch", "temperature")
                        else {
                            if (min == null || max == null) gap("missing_field", "temperature")
                            number(source, "temperature", min, "C", start, end, expires?.let { minOf(it, end) }, statistic = "min")
                            number(source, "temperature", max, "C", start, end, expires?.let { minOf(it, end) }, statistic = "max")
                        }
                    }
                    number(source, "uv", row.nonnegative(if (source == "KMA") "ultrv" else "uvIndex"), "index", start, end,
                        if (source == "KMA") end else anchor, aggregate = true)
                    if (source == "KMA") {
                        val food = grade(row, "fsnGrade", 0..3)?.takeIf { row.number("fsn")?.let { it in 0.0..100.0 } == true }
                        number("MFDS", "food_safety", food, "grade", start, end, end, aggregate = true)
                        for ((field, plant) in listOf("flowerWoody" to "oak", "flowerPine" to "pine", "flowerWeeds" to "weeds")) {
                            val value = grade(row, field + "Grade", 0..3)?.takeIf { row.nonnegative(field) != null }
                            text(source, "pollen", value?.let { "kma_${plant}_grade_${it.toInt()}" }, start, end, end, aggregate = true)
                        }
                    }
                }
            }
            if (source == "KMA" && now && request.selection == "briefing" && !target.isPrivate &&
                raw.text("country")?.let { it == "KR" } != false) {
                val row = raw.obj("current")
                val first = row.obj("summary1stMeta")
                val valid = first.number("validFrom")?.toLong()?.let(Instant::ofEpochSecond)
                val expiry = first.number("expiresAt")?.toLong()?.let(Instant::ofEpochSecond)
                if (valid != null && expiry != null && valid <= at && expiry > at && expiry <= valid.plusSeconds(600) &&
                    valid.atZone(kst).toLocalDate() == at.atZone(kst).toLocalDate() && !first.text("id").isNullOrBlank()) {
                    val until = minOf(expiry, valid.atZone(kst).toLocalDate().plusDays(1).atStartOfDay(kst).toInstant())
                    val firstText = row.text("summary1st")?.takeIf(::safeSummary)
                    text(source, "ranked_summary", firstText, valid, until, until, aggregate = true)
                    val second = row.obj("summary2ndMeta")
                    val secondText = row.text("summary2nd")?.takeIf(::safeSummary)
                    if (firstText != null && secondText != null && firstText != secondText && !second.text("id").isNullOrBlank() &&
                        second.text("id") != first.text("id") && second.number("validFrom") == first.number("validFrom") &&
                        second.number("expiresAt") == first.number("expiresAt")) {
                        text(source, "ranked_summary", secondText, valid, until, until, aggregate = true)
                    }
                }
            }
            if (wanted.any { it in pollutants }) readAir(raw, source, civilZone, request, airOk, now)
        }
        return collector.result(request.units)
    }

    companion object {
        fun primarySource(raw: JsonObject): String? {
            val source = raw.text("source") ?: "VC".takeIf { raw.obj("pubDate").text("VC") != null }
            return source?.takeIf { it == "KMA" || it == "VC" }
        }

        /** The primary coordinate route returns the exact KMA point or VC's three-decimal point. */
        fun matchesPoint(raw: JsonObject, latitude: Double, longitude: Double, source: String): Boolean {
            val point = raw.obj("location")
            val lat = point.number("lat") ?: return false
            val lon = if (point["lon"] != null && point["lon"] != JsonNull) point.number("lon")
                else point.number("long")
            if (lon == null || lat !in -90.0..90.0 || lon !in -180.0..180.0 ||
                latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return false
            return when (source) {
                "KMA" -> lat == latitude && lon == longitude
                "VC" -> abs(lat - latitude) <= 0.000501 && abs(lon - longitude) <= 0.000501
                else -> false
            }
        }
    }
}

private class EvidenceCollector(
    val at: Instant, val window: TimeResolution.Window, val wanted: Set<String>, val approvals: Set<String>,
) {
    private val facts = mutableListOf<AssistantFact>()
    private val gaps = mutableListOf<AssistantGap>()

    fun gap(reason: String, metric: String, essential: Boolean = true) {
        if (metric in wanted) gaps += AssistantGap(reason, metric, essential = essential)
    }

    fun number(
        source: String, metric: String, value: Double?, unit: String, from: Instant, until: Instant = from,
        expires: Instant?, issue: Instant? = null, observed: Instant? = null, statistic: String? = null,
        aggregate: Boolean = statistic != null, standard: String? = null, pollutant: String? = null,
        stationId: String? = null, basis: String = if (observed == null) "forecast" else "observed",
    ) {
        if (value != null) add(source, metric, unit, from, until, expires, issue, observed, statistic, aggregate,
            value, null, standard, pollutant = pollutant, stationId = stationId, basis = basis)
    }

    fun text(
        source: String, metric: String, value: String?, from: Instant, until: Instant = from, expires: Instant?,
        issue: Instant? = null, observed: Instant? = null, aggregate: Boolean = false, allowPriorDry: Boolean = false,
    ) {
        if (value != null) add(source, metric, "category", from, until, expires, issue, observed, null, aggregate,
            null, value, null, allowPriorDry)
    }

    private fun add(
        source: String, metric: String, unit: String, from: Instant, until: Instant, expires: Instant?, issue: Instant?,
        observed: Instant?, statistic: String?, aggregate: Boolean, value: Double?, text: String?, standard: String?,
        allowPriorDry: Boolean = false, pollutant: String? = null, stationId: String? = null,
        basis: String = if (observed == null) "forecast" else "observed",
    ) {
        if (metric !in wanted || from > until) return
        val coverage = if (aggregate) "aggregate" else if (from == until) "instant" else "period"
        val overlaps = if (coverage == "instant") window.contains(from) else from < window.until && until > window.from
        if (!overlaps && observed == null && !(allowPriorDry && until == window.from)) return
        if (source !in approvals || source !in credits) return gap("approval_missing", metric)
        if (expires == null) return gap("missing_validity", metric)
        if (expires <= at) return gap("expired", metric)
        if (expires < from && observed != null) return gap("missing_validity", metric)
        if (issue == null && observed == null) gap("unknown_issue", metric, essential = false)
        facts += AssistantFact(metric, unit, coverage, source, credits.getValue(source),
            basis, from, until, at, expires, issue, observed, value, text, standard, statistic,
            pollutant = pollutant, stationId = stationId)
    }

    fun readCurrent(raw: JsonObject, source: String, civilZone: ZoneId?, tempOk: Boolean, windOk: Boolean) {
        val domestic = source == "KMA"
        val current = if (domestic) raw.obj("current") else raw.rows("thisTime").lastOrNull() ?: JsonObject(emptyMap())
        val stationTime = current.text("stnDateTime")
        val rowTime = current.text("dateObj")
        val primaryStamp = when {
            domestic -> slot(current, kst)?.takeIf { it == wall(raw.text("currentPubDate"), kst) }
            civilZone != null -> wall(stationTime ?: rowTime, civilZone)
            else -> parseInstant(stationTime) ?: parseInstant(rowTime)
        }
        val observationGap = if (primaryStamp == null && civilZone == null && (isCivilStamp(stationTime) || isCivilStamp(rowTime))) {
            "unknown_zone"
        } else "unknown_observation"
        val maxAge = if (domestic) 3 * HOUR else 900L

        fun origin(row: JsonObject, field: String, fallback: Instant?): ObservationOrigin? {
            val fields = row.obj("fieldObservations")
            if (domestic && field in fields) {
                val evidence = fields.obj(field)
                val name = evidence.text("source")?.takeIf { it in kmaStationSources } ?: return null
                val station = (evidence["stationId"] as? JsonPrimitive)?.takeIf {
                    it.isString || it.doubleOrNull?.isFinite() == true
                }?.content?.takeIf(String::isNotBlank) ?: return null
                val stamp = wall(evidence.text("key"), kst)?.takeIf { it <= at } ?: return null
                return ObservationOrigin(name, stamp, station)
            }
            return fallback?.takeIf { it <= at }?.let { ObservationOrigin(source, it) }
        }

        fun observation(metric: String, reading: Double?, unit: String, field: ObservationOrigin?) {
            if (field == null) {
                gap(observationGap, metric)
                return
            }
            number(field.source, metric, reading, unit, field.stamp, expires = field.stamp.plusSeconds(maxAge),
                observed = field.stamp, stationId = field.stationId)
        }

        if (tempOk) {
            val latest = origin(current, "t1h", primaryStamp)
            val currentValue = temperature(current, "t1h", source)
            observation("temperature", currentValue, "C", latest)
            observation("feels_like", temperature(current, "sensorytem", source), "C", latest)
            if (domestic && "yesterday_delta" in wanted) {
                val yesterday = current.obj("yesterday")
                val prior = origin(yesterday, "t1h", slot(yesterday, kst))
                val priorValue = temperature(yesterday, "t1h", source)
                if (latest != null && prior != null && currentValue != null && priorValue != null &&
                    yesterday.flag("comparisonAvailable") && !yesterday.flag("missing") &&
                    latest.source == prior.source && latest.stationId == prior.stationId &&
                    latest.stamp == prior.stamp.plusSeconds(24 * HOUR) &&
                    latest.stamp.atZone(kst).toLocalDate() == at.atZone(kst).toLocalDate()) {
                    number(latest.source, "yesterday_delta", currentValue - priorValue, "C", window.from,
                        expires = latest.stamp.plusSeconds(maxAge), observed = latest.stamp,
                        stationId = latest.stationId, basis = "derived")
                }
            }
        }
        if (windOk) observation("wind", current.nonnegative("wsd"), "m/s", origin(current, "wsd", primaryStamp))
        if (primaryStamp == null || primaryStamp > at) {
            gap(observationGap, "sky")
        } else {
            val sky = if (domestic) {
                val local = current["dongnae"]
                val forecast = local as? JsonObject
                val matchesSlot = when (local) {
                    is JsonObject -> slot(local, kst) == primaryStamp
                    null -> true
                    is JsonPrimitive -> local != JsonNull
                    else -> false
                }
                if (matchesSlot) {
                    val forecastSky = forecast?.get("sky")
                    kmaSky(if (forecastSky == null || forecastSky == JsonNull) current.number("sky") else forecast.number("sky"))
                } else null
            } else current.number("cloud")?.takeIf { it in 0.0..100.0 }?.let {
                when {
                    it <= 20 -> "clear"
                    it <= 50 -> "partly_cloudy"
                    it <= 80 -> "mostly_cloudy"
                    else -> "overcast"
                }
            }
            text(source, "sky", sky, primaryStamp, expires = primaryStamp.plusSeconds(maxAge), observed = primaryStamp)
        }
    }

    fun readAir(raw: JsonObject, primary: String, zone: ZoneId?, request: AssistantRead, unitOk: Boolean, now: Boolean) {
        val row = raw.rows("airInfoList").firstOrNull() ?: raw.obj("airInfo")
        val last = row.obj("last")
        val source = last.text("source") ?: row.text("source")
        val range = if (request.units.air.startsWith("airkorea")) 1..4 else 1..6
        if (!unitOk) gap("coverage_mismatch", "air_grade")
        for (metric in wanted.intersect(pollutants)) {
            val unit = when (metric) { "pm25", "pm10" -> "µg/m³"; "aqi" -> "index"; else -> "ppm" }
            if (now && source != null && (row.text("source") == null || row.text("source") == source) &&
                (metric != "aqi" || unitOk)) {
                val observationTime = last.text("observedAt")
                val rowTime = last.text("dataTime")
                val observed = if (zone == null) parseInstant(observationTime) ?: parseInstant(rowTime)
                    else wall(observationTime ?: rowTime, zone)
                if (observed == null || observed > at) {
                    val reason = if (observed == null && zone == null && (isCivilStamp(observationTime) || isCivilStamp(rowTime))) {
                        "unknown_zone"
                    } else "unknown_observation"
                    gap(reason, metric)
                } else if (source in credits) {
                    val expires = observed.plusSeconds(8 * HOUR)
                    val value = last.nonnegative(metric + "Value")
                    number(source, metric, value, unit, observed, expires = expires, observed = observed,
                        standard = request.units.air.takeIf { metric == "aqi" })
                    if (value != null && unitOk) number(source, "air_grade", grade(last, metric + "Grade", range), "grade",
                        observed, expires = expires, observed = observed, standard = request.units.air, pollutant = metric)
                } else gap("unsupported_region", metric)
            }
            val forecast = row.text("forecastSource")
            if (now || window.until <= at || primary != "KMA" || metric !in setOf("pm25", "pm10") ||
                forecast !in setOf("airkorea", "kaq")) continue
            if (row.text("forecastStationName").isNullOrBlank()) {
                gap("coverage_mismatch", metric)
                continue
            }
            for (hour in row.obj("pollutants").obj(metric).rows("hourly")) {
                val from = wall(hour.text("date"), zone)?.takeIf { it >= at && window.contains(it) } ?: continue
                val issue = wall(hour.text("pubDate"), zone)?.takeIf { it <= at && it <= from }
                if (issue == null) {
                    gap("missing_validity", metric)
                    continue
                }
                val expires = minOf(issue.plusSeconds(if (forecast == "kaq") 15 * HOUR else 9 * HOUR), from.plusSeconds(HOUR))
                val concentration = hour.nonnegative("val") ?: continue
                number(checkNotNull(forecast), metric, concentration, unit, from, expires = expires, issue = issue)
                if (unitOk) number(forecast, "air_grade", grade(hour, "grade", range), "grade", from,
                    expires = expires, issue = issue, standard = request.units.air, pollutant = metric)
            }
        }
    }

    fun result(units: AssistantUnits): ReadEvidence {
        for (metric in wanted) {
            if (facts.none { it.metric == metric } && gaps.none { it.metric == metric }) gap("missing_field", metric)
        }
        return ReadEvidence(facts.map { fact ->
            val value = fact.value ?: return@map fact
            when {
                fact.unit == "C" && units.temperature == "F" -> fact.copy(
                    value = value * 1.8 + if (fact.metric == "yesterday_delta") 0.0 else 32.0, unit = "F",
                )
                fact.unit == "mm" && units.precipitation == "in" -> fact.copy(value = value / 25.4, unit = "in")
                fact.unit == "m/s" && units.speed == "mph" -> fact.copy(value = value / 0.44704, unit = "mph")
                fact.unit == "m/s" && units.speed == "km/h" -> fact.copy(value = value * 3.6, unit = "km/h")
                else -> fact
            }
        }, gaps.distinct())
    }
}

private data class ObservationOrigin(val source: String, val stamp: Instant, val stationId: String? = null)

private fun JsonObject.flag(key: String) = (get(key) as? JsonPrimitive)?.booleanOrNull == true
private fun JsonObject.nonnegative(key: String) = number(key)?.takeIf { it >= 0 }
private fun grade(row: JsonObject, key: String, range: IntRange) =
    row.number(key)?.takeIf { it % 1 == 0.0 && it >= range.first && it <= range.last }
private fun temperature(row: JsonObject, field: String, source: String) =
    row.number(field)?.takeIf { if (source == "KMA") it > -50 && it <= 60 else it in -90.0..90.0 }
private fun kmaSky(value: Double?) = when (value) {
    1.0 -> "clear"
    3.0 -> "partly_cloudy"
    4.0 -> "overcast"
    else -> null
}
private fun safeSummary(text: String) = text.isNotBlank() && text.length <= 160 &&
    !Regex("""[\p{Cc}\p{Cf}]|://|[+-]?\d+\.\d+\s*[,/]\s*[+-]?\d+\.\d+""").containsMatchIn(text)

private fun date(value: String?): LocalDate? = value?.let {
    runCatching { LocalDate.parse(it, if (it.length == 8) DateTimeFormatter.BASIC_ISO_DATE else DateTimeFormatter.ISO_LOCAL_DATE) }.getOrNull()
}

private fun localInstant(date: LocalDate, hour: Int, minute: Int, zone: ZoneId): Instant? {
    if (hour == 24 && minute == 0) return date.plusDays(1).atStartOfDay(zone).toInstant()
    if (hour !in 0..23 || minute !in 0..59) return null
    val local = date.atTime(LocalTime.of(hour, minute))
    return zone.rules.getValidOffsets(local).singleOrNull()?.let(local::toInstant)
}

private val hourText = Regex("[0-9]{1,2}")
private val compactClock = Regex("[0-9]{4}")
private val colonClock = Regex("[0-9]{2}:[0-9]{2}")

private fun slot(row: JsonObject, zone: ZoneId): Instant? {
    val date = date(row.text("date")) ?: return wall(row.text("dateObj"), zone)
    val hour = row.number("time")?.takeIf { it in 0.0..24.0 && it % 1 == 0.0 }
    if (hour != null) return localInstant(date, hour.toInt(), 0, zone)
    val time = row.text("time") ?: return wall(row.text("dateObj"), zone)
    return when {
        hourText.matches(time) -> localInstant(date, time.toInt(), 0, zone)
        compactClock.matches(time) || colonClock.matches(time) ->
            localInstant(date, time.take(2).toInt(), time.takeLast(2).toInt(), zone)
        else -> null
    }
}

private val wallPattern = Regex("""(\d{4})[.-]?(\d{2})[.-]?(\d{2})[ T]?(\d{2}):?(\d{2})""")
private fun isCivilStamp(value: String?) = value?.let(wallPattern::matches) == true

private fun wall(value: String?, zone: ZoneId?): Instant? {
    parseInstant(value)?.let { return it }
    if (zone == null) return null
    val (year, month, day, hour, minute) = value?.let(wallPattern::matchEntire)?.destructured ?: return null
    val date = date("$year-$month-$day") ?: return null
    return localInstant(date, hour.toInt(), minute.toInt(), zone)
}

private fun domesticDayExpiry(raw: JsonObject, day: LocalDate, requestAt: Instant): Instant? {
    val sources = listOf(
        Triple(raw.obj("midData").text("tempPubDate"), 36L, 3L..10L),
        Triple(raw.text("shortPubDate"), 24L, 0L..4L),
        Triple(raw.text("shortRssPubDate"), 24L, 0L..4L),
    )
    val dates = sources.mapNotNull { (value, hours, lead) ->
        val issued = wall(value, kst)?.takeIf { it <= requestAt } ?: return@mapNotNull null
        val date = issued.atZone(kst).toLocalDate()
        if (day < date.plusDays(lead.first) || day > date.plusDays(lead.last)) return@mapNotNull null
        issued.plusSeconds(hours * HOUR)
    }
    return dates.filter { it > requestAt }.minOrNull() ?: dates.minOrNull()
}
