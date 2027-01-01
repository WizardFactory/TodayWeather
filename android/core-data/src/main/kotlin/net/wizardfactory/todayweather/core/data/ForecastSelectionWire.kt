package net.wizardfactory.todayweather.core.data

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import net.wizardfactory.todayweather.core.domain.ForecastSelectionClock
import net.wizardfactory.todayweather.core.domain.ForecastSelectionFact
import net.wizardfactory.todayweather.core.domain.ForecastSelectionInput
import net.wizardfactory.todayweather.core.domain.ForecastSelectionRankedRow
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.domain.ForecastSelector.HOUR_MS
import net.wizardfactory.todayweather.core.domain.HazardPeriod
import net.wizardfactory.todayweather.core.domain.VigilancePeriod
import net.wizardfactory.todayweather.core.domain.ViewedCityProfile

/** Volatile provenance across legacy response conversion. Never serialized into the place cache. */
data class ForecastWireEvidence @JvmOverloads constructor(
    private val raw: JsonObject,
    val generation: String,
    val placeId: String,
    val airUnit: String,
    val language: String? = null,
    val version: String? = null,
) {
    fun input(scope: ForecastSelectionScope, atMs: Long, supplements: ForecastSelectionSupplements = ForecastSelectionSupplements()): ForecastSelectionInput {
        fun korean(value: String) = value.substringBefore('-').substringBefore('_').substringBefore(',').substringBefore(';').equals("ko", true)
        if (generation != scope.generation || placeId != scope.placeId || airUnit != scope.airUnit || version != WeatherRequests.VERSION || scope.version != version ||
            scope.country == "KR" && language != null && korean(language) != korean(scope.language)) {
            return ForecastSelectionInput()
        }
        return ForecastSelectionWire.adapt(raw, scope, atMs, supplements)
    }
}

data class ForecastSelectionSupplement(
    val payload: JsonObject, val generation: String, val placeId: String, val lat: Double, val lon: Double,
) {
    internal fun matches(scope: ForecastSelectionScope) = generation == scope.generation && placeId == scope.placeId
}

data class ForecastSelectionSupplements(
    val warnings: ForecastSelectionSupplement? = null,
    val air: ForecastSelectionSupplement? = null,
    val pollen: ForecastSelectionSupplement? = null,
)

object ForecastSelectionWire {
    private val utc = TimeZone.getTimeZone("UTC")
    private val zones = TimeZone.getAvailableIDs().toSet()
    private val pollutants = listOf("pm25", "pm10", "no2", "o3", "co", "so2")
    private val absoluteTime = Regex("""^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|[+-]\d\d:\d\d)$""")
    private val wallTime = Regex("""^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?$""")
    private val datePattern = Regex("""^\d{8}$""")
    private val timePattern = Regex("""^\d{4}$""")
    private val empty = JsonObject(emptyMap())

    private fun JsonObject.optional(key: String) = this[key]?.takeUnless { it == JsonNull }
    private fun JsonObject.obj(key: String) = this[key] as? JsonObject ?: empty
    private fun JsonObject.items(key: String) = (this[key] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
    private fun JsonObject.field(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    private fun JsonObject.number(key: String) =
        (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull?.takeIf { it.isFinite() }
    private fun JsonObject.int(key: String) = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
    private fun zone(name: String?) = name?.takeIf { (it == "UTC" || '/' in it) && it in zones }?.let(TimeZone::getTimeZone)
    private fun format(zone: TimeZone, pattern: String) = SimpleDateFormat(pattern, Locale.ROOT).apply {
        timeZone = zone
        isLenient = false
    }

    private fun absolute(value: String?): Long? {
        val parts = value?.let(absoluteTime::matchEntire)?.destructured ?: return null
        val (stamp, fraction, offset) = parts
        val time = stamp + "." + fraction.padEnd(3, '0') + offset
        return runCatching { format(utc, "yyyy-MM-dd'T'HH:mm:ss.SSSXXX").parse(time)?.time }.getOrNull()
    }

    private fun local(value: String?, zone: TimeZone?): Long? {
        absolute(value)?.let { return it }
        if (value == null || zone == null) return null
        val stamp = value.replaceFirst(Regex("""^(\d{4})[.\-](\d{2})[.\-](\d{2})[.T ]"""), "$1-$2-$3 ").takeIf(wallTime::matches) ?: return null
        val full = if (stamp.length == 16) stamp + ":00" else stamp
        if (full.endsWith(" 24:00:00") && zone.id == "Asia/Seoul") {
            val dates = format(utc, "yyyy-MM-dd")
            val day = full.take(10)
            val start = runCatching { dates.parse(day) }.getOrNull() ?: return null
            if (dates.format(start) != day) return null
            return local(dates.format(Date(start.time + 24 * HOUR_MS)) + " 00:00", zone)
        }
        val wall = runCatching { format(utc, "yyyy-MM-dd HH:mm:ss").parse(full)?.time }.getOrNull() ?: return null
        val city = format(zone, "yyyy-MM-dd HH:mm:ss")
        return listOf(wall - 24 * HOUR_MS, wall, wall + 24 * HOUR_MS).mapNotNull { probe ->
            val instant = wall - zone.getOffset(probe)
            instant.takeIf { city.format(Date(it)) == full }
        }.distinct().singleOrNull()
    }

    private fun kmaStamp(value: String?, zone: TimeZone?, allowEndOfDay: Boolean = false): Long? {
        if (value == null || !Regex("""^\d{12}$""").matches(value)) return local(value, zone)
        val hours = value.substring(8, 10).toInt()
        val minutes = value.substring(10).toInt()
        if (minutes > 59 || hours > 23 && !(allowEndOfDay && hours == 24 && minutes == 0)) return null
        val day = value.substring(0, 4) + "-" + value.substring(4, 6) + "-" + value.substring(6, 8)
        return local(day + " " + value.substring(8, 10) + ":" + value.substring(10), zone)
    }

    private fun slot(row: JsonObject, zone: TimeZone?, domestic: Boolean): Long? {
        if (zone == null) return null
        val date = row.field("date")?.replace("-", "")?.replace(".", "")?.takeIf(datePattern::matches) ?: return null
        val time = row.field("time")?.takeIf { domestic && timePattern.matches(it) }
        val hour = (time?.take(2)?.toLongOrNull() ?: row.int("time"))?.takeIf { it in 0L..(if (domestic) 24L else 23L) } ?: return null
        val datePrefix = date.substring(0, 4) + "-" + date.substring(4, 6) + "-" + date.substring(6)
        return local(datePrefix + " " + hour.toString().padStart(2, '0') + ":" + (time?.takeLast(2) ?: "00"), zone)
    }

    private fun time(row: JsonObject, zone: TimeZone?, domestic: Boolean): ForecastSelectionClock? {
        val reduced = slot(row, zone, domestic)
        if (!domestic) {
            val full = listOfNotNull(row["dateObj"], row["stnDateTime"]).filter { it != JsonNull }
            if (full.isNotEmpty()) {
                val stamps = full.map { local((it as? JsonPrimitive)?.contentOrNull, zone) }
                val at = stamps.first() ?: return null
                if (stamps.any { it != at }) return null
                if (reduced != null && zone != null) {
                    val hours = format(zone, "yyyy-MM-dd HH")
                    if (hours.format(Date(reduced)) != hours.format(Date(at))) return null
                }
                return ForecastSelectionClock(at, precision = "minute", basis = "reference")
            }
            return reduced?.let { ForecastSelectionClock(it, precision = "hour", basis = "reference") }
        }
        val station = local(row.field("stnDateTime"), zone)
        val current = local(row.field("dateObj"), zone)
        if (station != null && current != null && station != current) return null
        val at = station ?: current ?: reduced ?: return null
        val midnight = Calendar.getInstance(checkNotNull(zone)).apply {
            timeInMillis = at
            add(Calendar.DAY_OF_MONTH, 1)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
        return ForecastSelectionClock(at, minOf(at + 3 * HOUR_MS, midnight), "minute", "observation")
    }

    private fun air(wire: JsonObject, row: JsonObject, unit: String?, scope: ForecastSelectionScope, zone: TimeZone?, domestic: Boolean):
        Pair<ForecastSelectionClock, ForecastSelectionFact>? {
        val sample = row.obj("arpltn")
        val at = local(sample.field("dataTime"), zone) ?: return null
        val index = sample.number("aqiValue")
        val grade = sample.int("aqiGrade")
        val valid = index != null && index >= 0 && grade != null && grade in 1L..(if (domestic) 4L else 6L)
        val name = sample.field("stationName")?.takeIf { it.isNotBlank() }
        val stations = (wire.items("airInfoList") + wire.obj("airInfo")).filter {
            val last = it.obj("last")
            name != null && last.field("stationName") == name && local(last.field("dataTime"), zone) == at
        }
        val explicit = sample.field("source")
        val station = domestic && valid && name != null && (sample.optional("source") == null || explicit == "airkorea") &&
            if (stations.isEmpty()) explicit == "airkorea" else stations.size == 1 && stations.all {
                val last = it.obj("last")
                it.field("source") == "airkorea" && (last.optional("source") == null || last.field("source") == "airkorea") &&
                    last.number("aqiValue") == index && last.int("aqiGrade") == grade
            }
        val provider = if (station) "airkorea" else explicit?.takeIf { it.isNotBlank() } ?: "unknown"
        val last = wire.obj("airInfo").obj("last")
        val converted = !domestic && valid && provider in setOf("google", "openweather", "visualcrossing") &&
            (row.field("airSource") == provider || provider == "google" && row.optional("airSource") == null) &&
            local(row.field("mTime"), zone) == at && (last.optional("dataTime") == null || local(last.field("dataTime"), zone) == at) &&
            (last.optional("source") == null || last.field("source") == provider) &&
            listOf(row, sample, last).all { item ->
                listOf("aqiValue", "aqiIndex", "khaiValue").all { item.optional(it) == null || item.number(it) == index } &&
                    listOf("aqiGrade", "khaiGrade").all { item.optional(it) == null || item.int(it) == grade }
            } && pollutants.any { (sample.number(it + "Value") ?: -1.0) >= 0 &&
                (sample.number(it + "Grade") ?: 0.0) > 0 && (sample.number(it + "Index") ?: -1.0) >= 0 }
        val owm = if (!domestic && provider == "openweather") sample.int("owm") else null
        val scale = when {
            unit == scope.airUnit && owm != null && owm in 1L..5L -> "owm"
            unit == scope.airUnit && converted && unit == "airnow" -> "epa"
            unit == scope.airUnit && (converted || station) && unit == "airkorea" -> "airkorea"
            else -> "unknown"
        }
        val end = at + 8 * HOUR_MS
        val clock = ForecastSelectionClock(at, end, "minute", if (station) "observation" else if (converted) "modeled" else null)
        val fact = ForecastSelectionFact("air:$provider:$at", "aqi", "observation",
            sample.number(when (scale) { "airkorea" -> "aqiGrade"; "owm" -> "owm"; else -> "aqiValue" }), at,
            eligibleUntilMs = end, station = name, source = provider, scale = scale, action = "air", detailOnly = scale == "unknown")
        return clock to fact
    }

    private fun temp(value: Double?, unit: String?, domestic: Boolean): Double? {
        if (value == null || domestic && value == -50.0) return null
        if (domestic && unit == "F") return value.takeIf { it >= -459 && it % 1.0 == 0.0 }
        return when (unit) { "C" -> value; "F" -> (value - 32) * 5 / 9; else -> null }?.takeIf { it >= -273.15 }
    }

    // Lower bound on the gap after KMA floors the rounded Fahrenheit values.
    private fun gap(a: Double, b: Double, rounded: Boolean): Double {
        val delta = kotlin.math.abs(a - b)
        if (rounded) return maxOf(0.0, delta - 1) * 5 / 9
        if (a * 10 % 1 == 0.0 && b * 10 % 1 == 0.0) return kotlin.math.abs(a * 10 - b * 10) / 10
        // Only recover Fahrenheit tenths that round-trip exactly.
        val x = kotlin.math.round(a * 18 + 320)
        val y = kotlin.math.round(b * 18 + 320)
        return if ((x / 10 - 32) * 5 / 9 == a && (y / 10 - 32) * 5 / 9 == b) kotlin.math.abs(x - y) / 18 else delta
    }

    private fun wind(value: Double?, unit: String?): Double? {
        if (value == null || value < 0) return null
        return when (unit) {
            "m/s" -> value
            "km/h" -> value / 3.6
            "mph" -> value * 0.44704
            "kt" -> value * 1852 / 3600
            else -> null
        }
    }

    private fun weather(facts: MutableList<ForecastSelectionFact>, row: JsonObject, detail: JsonObject,
                        units: JsonObject, clock: ForecastSelectionClock, observation: Boolean, domestic: Boolean) {
        val at = clock.atMs
        val unit = units.field("temperatureUnit")
        val rounded = domestic && unit == "F"
        val temperature = temp(row.number("temp_c"), "C", domestic)
            ?: temp(row.number("t1h") ?: row.number("t3h") ?: row.number("temperature"), unit, domestic)
        val apparent = temp(row.number("ftemp_c"), "C", domestic)
            ?: temp(row.number("sensorytem") ?: row.number("apparentTemperature"), unit, domestic)
        if (temperature != null && apparent != null) {
            facts.add(ForecastSelectionFact("feels:$at", "heat_feels", if (observation) "observation" else "forecast",
                gap(temperature, apparent, rounded), at, eligibleUntilMs = clock.eligibleUntilMs,
                temperatureC = temperature.takeUnless { rounded }, feelsC = apparent.takeUnless { rounded },
                temperatureF = temperature.takeIf { rounded }, feelsF = apparent.takeIf { rounded }))
        }
        if (observation) {
            val type = row.int("pty")?.takeIf { it in 1L..(if (domestic) 7L else 3L) }
            val amount = (if (domestic) row.number("rn1")?.takeIf { units.field("precipitationUnit") == "mm" }
                else row.number("precip"))?.takeIf { it > 0 }
            if (type != null && (domestic || amount != null)) {
                facts.add(ForecastSelectionFact("rain:$at", "rain", "observation", amount, at,
                    wetType = type.toInt(), eligibleUntilMs = clock.eligibleUntilMs))
            }
            return
        }
        (detail.number("wbgtC") ?: row.number("wbgtC"))?.let {
            facts.add(ForecastSelectionFact("wbgt:$at", "wbgt_heat", "forecast", it, at))
        }
        val gust = (detail.number("windGustMps") ?: row.number("windGustMps"))?.takeIf { it >= 0 }
        val speed = gust ?: wind(row.number("windSpd_ms"), "m/s") ?: wind(row.number("wsd") ?: row.number("windSpeed"), units.field("windSpeedUnit"))
        if (speed != null) {
            val kind = if (gust != null) "gust" else "sustained"
            facts.add(ForecastSelectionFact("${if (gust != null) "gust" else "wind"}:$at", "wind_gust", kind, speed, at,
                scale = "m/s", eligibleUntilMs = clock.eligibleUntilMs))
        }
    }

    fun adapt(raw: JsonObject, scope: ForecastSelectionScope, now: Long, supplements: ForecastSelectionSupplements = ForecastSelectionSupplements()): ForecastSelectionInput {
        if (scope.version != WeatherRequests.VERSION) return ForecastSelectionInput()
        val country = raw.field("country")?.takeIf { it.isNotBlank() }
        if (country != null && country != scope.country) return ForecastSelectionInput()
        val domestic = raw.field("source") == "KMA" && scope.country == "KR"
        val publication = raw.obj("pubDate").field("VC")
        val world = (raw.field("source") == "VC" || raw.optional("source") == null && publication != null)
        if (!domestic && !world) return ForecastSelectionInput(facts = warnings(supplements.warnings, scope))
        val row = if (domestic) raw.obj("current") else (raw["thisTime"] as? JsonArray)?.getOrNull(1) as? JsonObject ?: empty
        val units = raw.obj("units")
        val zone = zone(if (domestic) "Asia/Seoul" else raw.obj("timezone").field("timezoneId"))
        val clock = time(row, zone, domestic)
        val air = air(raw, row, units.field("airUnit"), scope, zone, domestic)
        val facts = warnings(supplements.warnings, scope).toMutableList()
        air?.second?.let(facts::add)
        facts.addAll(airOutlook(supplements.air, scope, now))
        facts.addAll(pollen(supplements.pollen, scope, zone, now))
        var reevaluateAtMs: Long? = null
        fun schedule(edge: Long) {
            reevaluateAtMs = minOf(reevaluateAtMs ?: edge, edge)
        }
        if (domestic) facts.addAll(kmaWarnings(now, row, clock, zone) { if (scope.status == "live") schedule(it) })
        clock?.let { weather(facts, row, empty, units, it, observation = true, domestic = domestic) }
        val worldIssue = if (world) absolute(publication) else null
        if (worldIssue != null && worldIssue > now) schedule(worldIssue)
        val verifiedWorld = worldIssue != null && worldIssue <= now
        val hourlyIssue = if (domestic) kmaStamp(raw.field("shortestPubDate"), zone, true) else null
        val shortIssue = if (domestic) kmaStamp(raw.field("shortPubDate"), zone, true) else null
        val verifiedHourly = hourlyIssue != null && hourlyIssue <= now && now < hourlyIssue + 3 * HOUR_MS
        val verifiedShort = shortIssue != null && shortIssue <= now && now < shortIssue + 6 * HOUR_MS
        val forecastUntil = if (verifiedWorld) Long.MAX_VALUE else listOfNotNull(
            hourlyIssue?.takeIf { verifiedHourly }?.plus(3 * HOUR_MS),
            shortIssue?.takeIf { verifiedShort }?.plus(6 * HOUR_MS),
        ).maxOrNull()
        if (zone != null) facts.addAll(outlook(raw, row, units, zone, clock, scope, now, domestic,
            forecastUntil, hourlyIssue.takeIf { verifiedHourly }, shortIssue.takeIf { verifiedShort }, ::schedule))
        if (domestic && zone != null) {
            for ((series, issue) in listOf("shortest" to hourlyIssue, "short" to shortIssue)) {
                if (issue != null && issue > now && raw.items(series).any { (slot(it, zone, true) ?: 0) > issue }) schedule(issue)
            }
            val chosen = mutableMapOf<Pair<String, Long>, ForecastSelectionFact?>()
            for ((series, published, life) in listOf(Triple("shortest", hourlyIssue.takeIf { verifiedHourly }, 3),
                Triple("short", shortIssue.takeIf { verifiedShort }, 6))) {
                if (published == null) continue
                val samples = mutableListOf<ForecastSelectionFact>()
                for (item in raw.items(series)) {
                    val at = slot(item, zone, true) ?: continue
                    if (at < now || at <= published || at % HOUR_MS != 0L ||
                        series == "shortest" && (item.field("time") == null || at > published - published % HOUR_MS + 6 * HOUR_MS) ||
                        series == "short" && item.int("time") == null ||
                        item.optional("dateObj") != null && local(item.field("dateObj"), zone) != at ||
                        item.optional("pubDate") != null && kmaStamp(item.field("pubDate"), zone, true) != published) continue
                    weather(samples, item, empty, units, ForecastSelectionClock(at, published + life * HOUR_MS), false, true)
                }
                for ((key, group) in samples.groupBy { it.topic to it.atMs }) {
                    if (key !in chosen) chosen[key] = group.distinct().singleOrNull()?.copy(publicationAtMs = published)
                }
            }
            facts.addAll(chosen.values.filterNotNull())
        }
        if (verifiedWorld) {
            val samples = mutableListOf<ForecastSelectionFact>()
            for (item in raw.items("hourly")) {
                val at = local(item.field("at"), zone) ?: local(item.field("dateObj"), zone) ?: slot(item, zone, false) ?: continue
                weather(samples, item, empty, units, ForecastSelectionClock(at), false, false)
            }
            for (item in raw.items("hourlyDetails")) {
                val at = absolute(item.field("at")) ?: continue
                weather(samples, empty, item, units, ForecastSelectionClock(at), false, false)
            }
            // Conflicting or low gusts still preclude sustained fallback at that hour.
            val byMetric = samples.groupBy { it.id }
            for (group in byMetric.values) {
                val sample = group.distinct().singleOrNull() ?: continue
                if (sample.kind != "sustained" || "gust:${sample.atMs}" !in byMetric) facts.add(sample)
            }
        }
        val ranked = if (domestic) listOf("1st", "2nd").map { suffix ->
            val meta = row.obj("summary" + suffix + "Meta")
            ForecastSelectionRankedRow(meta.field("id").orEmpty(), row.field("summary" + suffix).orEmpty(),
                meta.field("kind").orEmpty(), meta.int("validFrom") ?: -1, meta.int("expiresAt") ?: -1)
        } else emptyList()
        return ForecastSelectionInput(facts.map {
            if (it.source != null) it else it.copy(source = if (domestic) "kma" else "VC",
                publicationAtMs = it.publicationAtMs ?: absolute(publication))
        }, domestic, ranked, clock, air?.first, reevaluateAtMs)
    }

    private fun dayKey(value: String?): String? {
        val date = value?.filter(Char::isDigit)?.takeIf(datePattern::matches) ?: return null
        return date.substring(0, 4) + "-" + date.substring(4, 6) + "-" + date.substring(6)
    }

    private fun dayInterval(zone: TimeZone, instant: Long): Pair<Long, Long> {
        val calendar = Calendar.getInstance(zone).apply {
            timeInMillis = instant
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val start = calendar.timeInMillis
        calendar.add(Calendar.DAY_OF_MONTH, 1)
        calendar.set(Calendar.HOUR_OF_DAY, 0)
        return start to calendar.timeInMillis
    }

    internal fun productFacts(target: SelectionTarget, reply: ForecastSelectionSupplement, scope: ForecastSelectionScope,
                              now: Long, timeZone: String?) = when (target.product) {
        SelectionProduct.WARNINGS -> warnings(reply, scope)
        SelectionProduct.AIR -> airOutlook(reply, scope, now)
        SelectionProduct.POLLEN -> pollen(reply, scope, zone(timeZone), now)
    }

    private fun warnings(supplement: ForecastSelectionSupplement?, scope: ForecastSelectionScope): List<ForecastSelectionFact> {
        if (supplement == null || !supplement.matches(scope) ||
            scope.country.isNullOrEmpty() || scope.country == "KR" ||
            supplement.payload.obj("location").field("country") != scope.country) return emptyList()
        val snapshot = CoordinateWarnings.decode(supplement.payload, supplement.lat, supplement.lon, ::absolute) ?: return emptyList()
        return snapshot.warnings.mapIndexedNotNull { order, row ->
            val fresh = snapshot.sources.firstOrNull { it.issuer == row.issuer && it.state == CoordinateWarnings.State.Current }
                ?.freshUntil ?: return@mapIndexedNotNull null
            val area = row.payload.obj("area")
            val code = (row.payload["eventCode"] as? JsonPrimitive)?.contentOrNull?.takeIf {
                it.length == 1 && it[0] in '1'..'9' && area.field("type") == "department" && !area.field("code").isNullOrBlank()
            }?.toLong()
            val exact = row.payload.optional("onsetAt") != null
            val key = if (exact) "onsetAt" else "periodStartsAt"
            val start = absolute(row.payload.field(key))?.takeIf { it < row.effectiveEnd }
            val department = area.field("code")
            val french = scope.country == "FR" && row.issuer == "meteo-france" && code != null
            val severity = row.payload.field("severity")
            if (french && severity == "Vert") return@mapIndexedNotNull null
            val period = if (french && start != null && department != null) VigilancePeriod(
                row.id, department, code.toString(), severity?.takeIf { it in setOf("Jaune", "Orange", "Rouge") },
                if (exact) "interval" else "period-maximum", start, row.endsAt?.takeIf { exact && it == row.effectiveEnd }
            ) else null
            val covers = if (!french || row.payload.optional(key) != null && start == null) emptyList() else when (code) {
                1L -> listOf("wind_gust")
                6L, 7L -> listOf("heat_feels", "night_heat", "wbgt_heat")
                else -> emptyList()
            }
            ForecastSelectionFact(row.id, "warning", "warning", null, row.effectiveAt,
                untilMs = row.effectiveEnd, eligibleUntilMs = minOf(fresh, row.effectiveEnd),
                action = "warnings", source = row.issuer, sourceOrder = order, covers = covers,
                periodStartMs = start, vigilance = period,
                hazard = if (french) row.issuer + ":" + department + ":" + code else null)
        }
    }

    private fun kmaWarnings(now: Long, current: JsonObject, clock: ForecastSelectionClock?, zone: TimeZone?,
                            schedule: (Long) -> Unit): List<ForecastSelectionFact> {
        val cutoff = clock?.eligibleUntilMs ?: return emptyList()
        if (clock.atMs > now || now >= cutoff) return emptyList()
        val rows = if (current.optional("specialInfo") != null) current.items("specialInfo") else current.items("special")
        val districts = rows.mapIndexedNotNull { order, row ->
            val code = row.int("weather")?.takeIf { it in 1L..100L } ?: return@mapIndexedNotNull null
            val level = row.int("level")?.takeIf { it in setOf(1L, 2L, 4L) } ?: return@mapIndexedNotNull null
            if (row.field("weatherStr").isNullOrBlank() || row.field("levelStr").isNullOrBlank() ||
                (row["cancelled"] as? JsonPrimitive)?.contentOrNull == "true") return@mapIndexedNotNull null
            val end = row.int("expiresAt")?.takeIf { it <= 9_007_199_254_740 }?.times(1000) ?: kmaStamp(row.field("expiresAt"), zone)
            if (row["expiresAt"] != null && row["expiresAt"] != JsonNull && end == null) return@mapIndexedNotNull null
            val issueKey = if (row.optional("issuedAt") != null) "issuedAt" else "sentAt"
            val issued = kmaStamp(row.field(issueKey), zone)
            if (issued != null && issued > now && issued < minOf(cutoff, end ?: Long.MAX_VALUE)) schedule(issued)
            if (row.optional(issueKey) != null && issued == null ||
                (issued ?: clock.atMs) > now || (end ?: Long.MAX_VALUE) <= now) return@mapIndexedNotNull null
            val area = (row.field("areaCode") ?: row.obj("area").field("code"))?.takeIf { it.isNotBlank() }
            val id = row.field("id")?.takeIf { it.isNotBlank() } ?: if (area != null && issued != null)
                "kma:$area:$code:$level:$issued" else "kma:local:$code:$level"
            val onset = row["onsetAt"]?.takeUnless { it == JsonNull } ?: row["periodStartsAt"]
            val start = if (onset == null || onset == JsonNull) issued ?: clock.atMs
                else kmaStamp((onset as? JsonPrimitive)?.contentOrNull, zone)
            val period = start?.takeIf { it < (end ?: Long.MAX_VALUE) }?.let { HazardPeriod(it, end) }
            val covers = when (code) {
                1L, 10L -> listOf("wind_gust")
                9L, 12L, 13L -> listOf("heat_feels", "night_heat", "wbgt_heat")
                else -> emptyList()
            }
            ForecastSelectionFact(id, "warning", "warning", null, issued ?: clock.atMs,
                untilMs = end, eligibleUntilMs = minOf(cutoff, end ?: cutoff), action = "warnings", source = "kma",
                sourceOrder = -level.toInt() * 100_000 - code.toInt() * 1_000 + order, covers = covers,
                hazard = "kma:$code", kmaWeather = code.toInt(), kmaLevel = level.toInt(),
                dependsOnCurrent = true, coverage = listOfNotNull(period))
        }
        return districts.groupBy { it.id }.values.map { group ->
            val periods = group.flatMap { it.coverage.orEmpty() }
            group.first().copy(untilMs = group.map { it.untilMs }.distinct().singleOrNull(), coverage = periods,
                updateMs = periods.map { it.start }.filter { it > now }.minOrNull(),
                eligibleUntilMs = group.minOf { it.eligibleUntilMs ?: cutoff })
        }
    }

    private fun airOutlook(supplement: ForecastSelectionSupplement?, scope: ForecastSelectionScope, now: Long): List<ForecastSelectionFact> {
        if (supplement == null || !supplement.matches(scope)) return emptyList()
        val wire = supplement.payload
        val source = wire.field("source")?.takeIf { it == "google" || it == "openweather" } ?: return emptyList()
        val attribution = wire.field("attribution")?.takeIf { it.isNotBlank() } ?: return emptyList()
        val retrieved = absolute(wire.field("retrievedAt"))?.takeIf { it <= now } ?: return emptyList()
        val issued = absolute(wire.field("issuedAt"))
        if (wire.optional("issuedAt") != null && (issued == null || issued > now) ||
            wire.optional("expiresAt") != null && absolute(wire.field("expiresAt")) == null) return emptyList()
        val series = mutableMapOf<Long, List<String>?>()
        val expiry = minOf(retrieved + HOUR_MS, absolute(wire.field("expiresAt")) ?: Long.MAX_VALUE)
        val points = wire.items("rows").mapNotNull { row ->
            val at = absolute(row.field("at")) ?: return@mapNotNull null
            val indexes = row.obj("indexes")
            val local = indexes.obj("local")
            val explicit = local.field("code") in setOf("usa_epa", "usa_epa_nowcast")
            val scale = if (source == "openweather") "owm" else if (explicit) "epa" else "uaqi"
            val value = (if (source == "openweather") indexes.number("owm") else if (explicit) local.number("aqi")
                else indexes.number("uaqi"))?.takeIf { it >= 0 } ?: return@mapNotNull null
            val species = pollutants.filter { (row.obj("pollutants").number(it) ?: -1.0) >= 0 }
            if (species.isEmpty() || scale == "owm" && (value !in 1.0..5.0 || value % 1.0 != 0.0) ||
                scale == "uaqi" && value > 100) return@mapNotNull null
            val signature = listOf("source", "station", "stationName", "model", "issuedAt").map {
                (row.optional(it) ?: wire.optional(it)).toString()
            } + species
            series[at] = if (at in series && series[at] != signature) null else signature
            ForecastSelectionFact("air-forecast:$source:$scale:$at", "aqi", "forecast", value, at,
                eligibleUntilMs = expiry, eligibleFromMs = retrieved, action = "air", source = source,
                scale = scale, standardCode = if (explicit) local.field("code") else null,
                attribution = attribution, retrievedAtMs = retrieved, publicationAtMs = issued)
        }
        val grouped = points.groupBy { (it.standardCode ?: it.scale) to it.atMs }
        fun unique(scale: String?, at: Long): ForecastSelectionFact? {
            val rows = grouped[scale to at].orEmpty()
            return rows.firstOrNull()?.takeIf { first -> rows.all { it.canonicalValue == first.canonicalValue } }
        }
        fun elevated(row: ForecastSelectionFact): Boolean {
            val value = row.canonicalValue ?: return false
            return when (row.scale) { "epa" -> value >= 101; "uaqi" -> value <= 39; else -> value == 4.0 || value == 5.0 }
        }
        val uniquePoints = points.distinct().filter { unique(it.standardCode ?: it.scale, it.atMs) != null }
        return uniquePoints + uniquePoints.mapNotNull { item ->
            val key = item.standardCode ?: item.scale
            val before = unique(key, item.atMs - HOUR_MS)
            val after = unique(key, item.atMs + HOUR_MS)
            if (unique(key, item.atMs) == null || before == null || elevated(before) ||
                !elevated(item) || after == null || !elevated(after) || series[item.atMs] == null ||
                series[item.atMs] != series[before.atMs] || series[item.atMs] != series[after.atMs]) return@mapNotNull null
            item.copy(id = item.id + ":onset", kind = "onset",
                eligibleFromMs = maxOf(retrieved, item.atMs - (if (item.scale == "uaqi") 12 else 24) * HOUR_MS + 1),
                eligibleUntilMs = minOf(expiry, item.atMs))
        }
    }

    private fun pollen(supplement: ForecastSelectionSupplement?, scope: ForecastSelectionScope, zone: TimeZone?, now: Long):
        List<ForecastSelectionFact> {
        if (supplement == null || !supplement.matches(scope)) return emptyList()
        val wire = supplement.payload
        val source = wire.field("source")?.takeIf { it == "google" || it == "cams_europe" } ?: return emptyList()
        val attribution = wire.field("attribution")?.takeIf { it.isNotBlank() } ?: return emptyList()
        if (wire.field("region") != scope.country) return emptyList()
        val retrieved = absolute(wire.field("retrievedAt"))?.takeIf { it <= now && now < it + 24 * HOUR_MS } ?: return emptyList()
        val cams = source == "cams_europe"
        val issued = absolute(wire.field("referenceTime"))
        if (cams && (wire.field("unit") != "grains/m3" || wire.field("aggregation") != "daily-max" ||
            zone(wire.field("timeZone")) != zone || issued == null || issued > now)) return emptyList()
        val basis = if (cams) zone ?: return emptyList() else utc
        val facts = mutableListOf<ForecastSelectionFact>()
        var cursor = now
        val expiry = retrieved + 24 * HOUR_MS
        while (cursor < expiry) {
            val (start, end) = dayInterval(basis, cursor)
            if (end <= cursor) break
            cursor = end
            val day = format(basis, "yyyy-MM-dd").format(Date(start))
            val matching = wire.items("days").firstOrNull {
                it.field(if (cams) "dateLocal" else "dateUtc") == day && (!cams || (it.int("hours") ?: 0) in 23L..25L)
            } ?: continue
            for (item in matching.items("plants") + matching.items("types")) {
                val code = item.field("code")?.takeIf { Regex("^[A-Z][A-Z0-9_]{0,63}$").matches(it) } ?: continue
                val value = item.number(if (cams) "concentration" else "index")
                    ?.takeIf { it >= 0 && (cams || it <= 5 && it == it.toInt().toDouble()) } ?: continue
                facts += ForecastSelectionFact("pollen:$source:$day:$code", "pollen", "day", value, start,
                    untilMs = end, eligibleFromMs = maxOf(start, retrieved), eligibleUntilMs = minOf(end, expiry), source = source,
                    species = code, scale = if (cams) "cams" else "google", authority = if (cams) 1 else 0, dateBasis = if (cams) "local" else "utc",
                    retrievedAtMs = retrieved, publicationAtMs = issued, attribution = attribution)
            }
        }
        return facts
    }

    private fun outlook(wire: JsonObject, row: JsonObject, units: JsonObject, zone: TimeZone,
                        weather: ForecastSelectionClock?, scope: ForecastSelectionScope,
                        now: Long, domestic: Boolean, forecastUntil: Long?, hourlyIssue: Long?, shortIssue: Long?,
                        schedule: (Long) -> Unit): List<ForecastSelectionFact> {
        val (start, end) = dayInterval(zone, now)
        val date = format(zone, "yyyy-MM-dd")
        val wallHour = format(zone, "yyyy-MM-dd HH")
        val day = date.format(Date(start))
        val dailyRows = if (domestic) wire.obj("midData").items("dailyData") else wire.items("daily")
        val daily = dailyRows.firstOrNull { dayKey(it.field("date")) == day }
        val unit = units.field("temperatureUnit")
        val rounded = domestic && unit == "F"
        fun temperature(point: JsonObject, field: String) = temp(point.number("temp_c"), "C", domestic)
            ?: temp(point.number(field), unit, domestic)
        val facts = mutableListOf<ForecastSelectionFact>()
        if (weather != null && weather.atMs <= now && now < (weather.eligibleUntilMs ?: Long.MAX_VALUE) &&
            date.format(Date(weather.atMs)) == day) {
            val previous = if (domestic) row.obj("yesterday") else (wire["thisTime"] as? JsonArray)?.firstOrNull() as? JsonObject ?: empty
            val at = local(previous.field("dateObj"), zone) ?: slot(previous, zone, domestic)
            val earlier = temperature(previous, "t1h")
            val current = temperature(row, "t1h")
            val expectedHour = date.format(Date(start - 1)) + " " + wallHour.format(Date(weather.atMs)).takeLast(2)
            if (earlier != null && current != null && at != null && wallHour.format(Date(at)) == expectedHour) {
                facts.add(ForecastSelectionFact("yesterday:${weather.atMs}", "comparison", "comparison",
                    gap(current, earlier, rounded), weather.atMs, eligibleUntilMs = minOf(end, weather.eligibleUntilMs ?: end),
                    detailOnly = rounded && gap(current, earlier, true) < 3 && (kotlin.math.abs(current - earlier) + 1) * 5 >= 27,
                    previousAtMs = at, lowC = earlier.takeUnless { rounded }, highC = current.takeUnless { rounded },
                    lowF = earlier.takeIf { rounded }, highF = current.takeIf { rounded }))
            }
        }
        if (forecastUntil == null) return facts
        val dailyUntil = minOf(end, forecastUntil)
        val tomorrow = date.format(Date(end))
        if (end < forecastUntil && dailyRows.any { dayKey(it.field("date")) == tomorrow }) schedule(end)
        val low = daily?.let { temp(it.number("tempMin_c"), "C", domestic) ?: temp(it.number("tmn"), unit, domestic) }
        val high = daily?.let { temp(it.number("tempMax_c"), "C", domestic) ?: temp(it.number("tmx"), unit, domestic) }
        if (low != null && high != null && low <= high) {
            val spread = gap(high, low, rounded)
            facts.add(ForecastSelectionFact("range:$start", if (spread >= 12) "comparison" else "range", "range",
                spread, start, untilMs = end, eligibleUntilMs = dailyUntil,
                lowC = low.takeUnless { rounded }, highC = high.takeUnless { rounded },
                lowF = low.takeIf { rounded }, highF = high.takeIf { rounded }))
        }
        if (domestic && daily != null) {
            for (species in listOf("flowerWoody", "flowerPine", "flowerWeeds")) {
                val grade = daily.int(species + "Grade") ?: continue
                if (grade in 2L..3L && daily.number(species) != null) {
                    facts.add(ForecastSelectionFact("pollen:kma:$day:$species", "pollen", "day", grade.toDouble(), start,
                        untilMs = end, eligibleUntilMs = dailyUntil, source = "kma", scale = "kma",
                        species = species, dateBasis = "local"))
                }
            }
        }
        val periods = sortedMapOf<Long, JsonObject?>()
        for (item in wire.items("shortest")) {
            val at = (if (item.optional("dateObj") != null) local(item.field("dateObj"), zone) else slot(item, zone, domestic)) ?: continue
            if (item.optional("time") != null && slot(item, zone, domestic) != at) continue
            if (domestic) {
                if (hourlyIssue == null || at <= hourlyIssue || at % HOUR_MS != 0L || item.field("time") == null ||
                    at > hourlyIssue - hourlyIssue % HOUR_MS + 6 * HOUR_MS ||
                    item.optional("pubDate") != null && kmaStamp(item.field("pubDate"), zone, true) != hourlyIssue) continue
            } else if (item.optional("pubDate") != null && absolute(item.field("pubDate")) != absolute(wire.obj("pubDate").field("VC"))) continue
            if (!periods.containsKey(at)) periods[at] = item
            else periods[at]?.let { old ->
                if (listOf("pty", "rn1", "t1h", "temp_c", "precip").any { old[it] != item[it] }) periods[at] = null
            }
        }
        fun scheduleDayChange(at: Long, cutoff: Long) {
            if (at < end + 12 * HOUR_MS) return
            val boundary = dayInterval(zone, at).first
            if (boundary <= at - 12 * HOUR_MS && boundary < cutoff) schedule(boundary)
        }
        for ((at, item) in periods) {
            if (at < now) continue
            val type = item?.int("pty")?.takeIf { it in 1L..(if (domestic) 7L else 3L) } ?: continue
            val prior = periods[at - HOUR_MS]
            val amount = if (domestic) item.number("rn1")?.takeIf { units.field("precipitationUnit") == "mm" }
                else item.number("precip")
            val transition = at > now && prior?.int("pty") == 0L && (amount ?: 0.0) > 0
            val horizon = if (at < end) 24L else 12L
            scheduleDayChange(at, hourlyIssue?.plus(3 * HOUR_MS) ?: Long.MAX_VALUE)
            facts.add(ForecastSelectionFact("rain-hour:$at", "rain", if (transition) "onset" else "forecast", type.toDouble(), at,
                wetType = type.toInt(), horizonHours = horizon, publicationAtMs = hourlyIssue,
                eligibleFromMs = maxOf(start, at - horizon * HOUR_MS + 1),
                eligibleUntilMs = minOf(if (transition) at else at + 1, hourlyIssue?.plus(3 * HOUR_MS) ?: Long.MAX_VALUE)))
            break
        }
        if (domestic && shortIssue == null) return facts
        if (domestic && wire.optional("shortest")?.let { it !is JsonArray || it.any { row -> row !is JsonObject } } == true) return facts
        // Server1 can overwrite part of a short group. Expiry cannot undo this merge.
        var covered = Long.MIN_VALUE
        if (domestic) for (item in wire.items("shortest")) {
            val at = slot(item, zone, true) ?: return facts
            if (item.field("time") == null || at % HOUR_MS != 0L ||
                item.optional("dateObj") != null && local(item.field("dateObj"), zone) != at) return facts
            covered = maxOf(covered, at)
        }
        val groups = sortedMapOf<Long, Long?>()
        for (item in wire.items(if (domestic) "short" else "hourly")) {
            val last = slot(item, zone, domestic) ?: continue
            if (last - 2 * HOUR_MS < now || item.int("time")?.rem(3L) != 0L) continue
            val valid = (item.optional("dateObj") == null || local(item.field("dateObj"), zone) == last) &&
                (item.optional("pubDate") == null || if (domestic) kmaStamp(item.field("pubDate"), zone, true) == shortIssue
                else absolute(item.field("pubDate")) == absolute(wire.obj("pubDate").field("VC")))
            val type = item.int("pty")
            groups[last] = if (!valid || last in groups && groups[last] != type) null else type
        }
        for ((last, type) in groups) {
            val first = last - 2 * HOUR_MS
            if (type == null || type !in 1L..(if (domestic) 7L else 3L) || first <= covered ||
                periods.keys.any { it in first..last }) continue
            val horizon = if (last < end) 24 else 12
            val cutoff = shortIssue?.plus(6 * HOUR_MS) ?: Long.MAX_VALUE
            scheduleDayChange(last, cutoff)
            facts.add(ForecastSelectionFact("rain-group:$first", "rain", "interval", null, first, lastSampleMs = last,
                eligibleFromMs = maxOf(start, last - horizon * HOUR_MS + 1), eligibleUntilMs = minOf(first + 1, cutoff),
                publicationAtMs = shortIssue))
            break
        }
        if (domestic) return facts
        if (ViewedCityProfile(scope.country).priority.any { it.id == "night_heat" }) {
            night(periods, row, unit, zone, weather, now, start, end, scope.status == "live", schedule)?.let(facts::add)
        }
        facts.addAll(ultraviolet(wire, daily, row, zone, weather, scope.country, now, start, end))
        return facts
    }

    private fun night(periods: Map<Long, JsonObject?>, row: JsonObject, unit: String?, zone: TimeZone,
                      weather: ForecastSelectionClock?, now: Long, start: Long, end: Long, live: Boolean,
                      schedule: (Long) -> Unit): ForecastSelectionFact? {
        val date = format(zone, "yyyy-MM-dd")
        val localHour = format(zone, "HH").format(Date(now)).toInt()
        val nightDay = date.format(Date(if (localHour >= 6) start else start - 1))
        val morningDay = date.format(Date(if (localHour < 6) start else end))
        val night = local(nightDay + " 19:00", zone) ?: return null
        val morning = local(morningDay + " 09:00", zone) ?: return null
        val reveal = local(nightDay + " 16:00", zone) ?: return null
        val cutoff = local(morningDay + " 06:00", zone) ?: return null
        val values = mutableListOf<Double>()
        var first = night
        fun temperature(point: JsonObject) = temp(point.number("temp_c"), "C", false) ?: temp(point.number("t1h"), unit, false)
        if (localHour < 6) {
            val from = local(date.format(Date(start)) + " 19:00", zone)
            val through = local(date.format(Date(end)) + " 09:00", zone)
            val nextReveal = local(date.format(Date(start)) + " 16:00", zone)
            if (from != null && through != null && nextReveal != null && (from until through step HOUR_MS).all {
                    (periods[it]?.let(::temperature) ?: Double.NEGATIVE_INFINITY) >= 20
                }) schedule(nextReveal)
        }
        val current = if (weather != null && weather.atMs <= now) temperature(row) else null
        if (now >= night) {
            values.add(current ?: return null)
            first = night + ((now - night + HOUR_MS - 1) / HOUR_MS) * HOUR_MS
        }
        var lastGap: Long? = null
        var complete = true
        for (at in first until morning step HOUR_MS) {
            val value = periods[at]?.let(::temperature)
            if (value == null || value < 20) lastGap = at
            if (value == null) complete = false else values.add(value)
        }
        if (live && lastGap != null && lastGap < cutoff && current != null && current >= 20) schedule(lastGap + 1)
        if (!complete) return null
        // At equality the first sample still contributes to the minimum.
        if (live && now >= night && first == now && values.size > 1 && values[1] < values[0] &&
            values.drop(2).all { values[1] < it }) schedule(now + 1)
        val low = values.minOrNull() ?: return null
        val boundary = if (now < night) night else if (first > now) first else first + HOUR_MS
        return ForecastSelectionFact("night:$night", "night_heat", "interval", low, night, untilMs = morning,
            dependsOnCurrent = now >= night, eligibleFromMs = reveal, eligibleUntilMs = minOf(cutoff, end, boundary))
    }

    private fun ultraviolet(wire: JsonObject, daily: JsonObject?, row: JsonObject, zone: TimeZone, weather: ForecastSelectionClock?,
                            country: String?, now: Long, start: Long, end: Long): List<ForecastSelectionFact> {
        val facts = mutableListOf<ForecastSelectionFact>()
        val rise = local(daily?.field("sunrise"), zone) ?: return facts
        val set = local(daily?.field("sunset"), zone) ?: return facts
        if (rise < start || set > end || rise >= set) return facts
        val window = country in setOf("AU", "NZ", "CL")
        val samples = sortedMapOf<Long, Double?>()
        for (item in wire.items("hourlyDetails")) {
            val at = absolute(item.field("at")) ?: continue
            val value = item.number("uvIndex") ?: continue
            samples[at] = if (samples.containsKey(at) && samples[at] != value) null else value
        }
        var beginning = 0L
        var endAt = Long.MIN_VALUE
        var peak = -1.0
        var peakAt = 0L
        for ((at, uv) in samples) {
            val from = maxOf(at, rise)
            val until = minOf(at + HOUR_MS, set)
            if (uv == null || uv < (if (window) 3 else 6) || from >= until) continue
            if (from != endAt) {
                if (endAt > now) break
                beginning = from
                peak = -1.0
            }
            endAt = until
            if (until > now && uv > peak) {
                peak = uv
                peakAt = at
            }
        }
        if (endAt > now) facts += ForecastSelectionFact("uv:$beginning", "uv", "window", peak, beginning,
            untilMs = endAt, eligibleFromMs = start, peakAtMs = peakAt,
            updateMs = if (beginning > now) beginning else minOf(endAt, peakAt + HOUR_MS))
        if (window || weather == null || weather.atMs !in rise until set || now !in rise until set) return facts
        val uv = row.number("uvIndex") ?: row.number("ultrv") ?: return facts
        facts += ForecastSelectionFact("uv-current:${weather.atMs}", "uv", "observation", uv, weather.atMs,
            eligibleUntilMs = minOf(set, weather.eligibleUntilMs ?: set))
        return facts
    }
}
