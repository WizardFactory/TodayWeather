package net.wizardfactory.todayweather.core.data

import java.text.DateFormat
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import net.wizardfactory.todayweather.core.domain.ForecastSelectionResult
import net.wizardfactory.todayweather.core.domain.ForecastSelectionRow
import net.wizardfactory.todayweather.core.domain.VigilancePeriod
import net.wizardfactory.todayweather.core.domain.Warnings
import net.wizardfactory.todayweather.core.storage.UnitSettings

/** Presentation of the accepted decision with the same row identity on the page and in share. */
data class ForecastPresentation(
    val owner: String,
    val messages: List<Message>,
    val nextChangeMs: Long?,
    val continuationIds: List<String>,
) {
    data class Message(val id: String, val text: String, val action: String?, val kind: String, val ranked: Boolean)

    companion object {
        fun windMeasurement(mps: Double, unit: String): Pair<Double, String> = when (unit) {
            "km/h" -> mps * 3.6 to unit
            "mph" -> mps / 0.44704 to unit
            "kt" -> mps * 3600 / 1852 to unit
            "bft" -> listOf(0.3, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7).count { mps >= it }.toDouble() to "Bft"
            else -> mps to "m/s"
        }

        fun authoritative(response: CoordinateWarnings, country: String?, now: Long): Boolean =
            country != null && country != "KR" &&
                response.selectionPayload?.record("location")?.text("country") == country &&
                response.sources.any {
                    (country != "FR" || it.issuer == "meteo-france") &&
                        (country != "ES" || it.issuer.equals("aemet", ignoreCase = true)) &&
                        it.state == CoordinateWarnings.State.Current &&
                        (it.asOf ?: Long.MAX_VALUE) <= now && now < (it.freshUntil ?: Long.MIN_VALUE)
                }

        fun build(
            result: ForecastSelectionResult,
            warnings: List<CoordinateWarnings.Warning>,
            domestic: List<JsonObject>,
            now: Long,
            zone: TimeZone?,
            units: UnitSettings,
            locale: Locale,
            text: (String) -> String,
        ): ForecastPresentation {
            val display = Formatter(result, warnings, domestic, now, zone, units, locale, text)
            val ranked = result.owner == "ranked"
            val changes = listOfNotNull(result.nextChangeMs) + result.supportingFacts.mapNotNull { it.eligibleUntilMs }
            return ForecastPresentation(
                result.owner,
                result.rows.mapIndexed { index, row ->
                    Message(row.id, if (ranked) result.rankedPhrases[index] else display.row(row), row.action, row.kind, ranked)
                },
                changes.filter { it > now }.minOrNull(),
                result.vigilance?.continuationIds.orEmpty(),
            )
        }
    }
}

private class Formatter(
    private val result: ForecastSelectionResult,
    private val warnings: List<CoordinateWarnings.Warning>,
    private val domestic: List<JsonObject>,
    private val now: Long,
    private val zone: TimeZone?,
    private val units: UnitSettings,
    locale: Locale,
    private val text: (String) -> String,
) {
    private val date = DateFormat.getDateInstance(DateFormat.MEDIUM, locale).apply {
        timeZone = zone ?: TimeZone.getTimeZone("UTC")
    }
    private val clock = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, locale).apply {
        timeZone = zone ?: TimeZone.getTimeZone("UTC")
    }
    private val utcDate = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
    private val number = NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = 1 }

    private fun temp(c: Double?, f: Double? = null): String? = when {
        c != null -> number.format(if (units.temperatureUnit == "F") c * 1.8 + 32 else c) + "°" + units.temperatureUnit
        f != null -> number.format(f) + "°F"
        else -> null
    }
    private fun time(at: Long) = clock.format(Date(at))
    private fun pieces(vararg values: String?) = values.filterNot { it.isNullOrBlank() }.joinToString(" · ")
    private fun label(key: String, vararg args: Pair<String, String>): String =
        args.fold(text("LOC_FORECAST_$key")) { template, (name, value) -> template.replace("{$name}", value) }

    private fun original(period: VigilancePeriod) = warnings.singleOrNull {
        it.issuer == "meteo-france" && it.id == period.id &&
            it.payload.record("area")?.text("code") == period.department &&
            it.payload.text("eventCode") == period.eventCode &&
            it.payload.text("severity") == period.severity &&
            (it.payload.text("onsetAt") ?: it.payload.text("periodStartsAt")).let(::instant) == period.startMs
    }

    private fun level(period: VigilancePeriod): Int = when (period.severity) {
        "Rouge" -> 3
        "Orange" -> 2
        "Jaune" -> 1
        else -> 0
    }

    private fun hazard(period: VigilancePeriod) = period.department to period.eventCode
    private fun period(period: VigilancePeriod) = pieces(original(period)?.event, period.severity,
        label("PERIOD_MAX").takeIf { period.timing == "period-maximum" },
        if (period.timing == "period-maximum") date.format(Date(period.startMs)) else time(period.startMs))

    private fun french(): String {
        val decision = checkNotNull(result.vigilance)
        val lead = decision.lead
        val originalLead = original(lead) ?: return label("WARNINGS")
        val clauses = mutableListOf(if (lead.startMs > now) label("LATER_ALERT", "alert" to period(lead)) else period(lead))
        val named = mutableSetOf<Pair<String, String>>()
        val upgrade = decision.upgrades.firstOrNull()?.let { it.peak ?: it.next }?.takeIf { original(it) != null }
        if (upgrade != null) {
            named += hazard(upgrade)
            clauses += label("ESCALATION", "alert" to period(upgrade))
        }
        if (lead.startMs <= now && now < originalLead.effectiveEnd) {
            val periods = result.supportingFacts.mapNotNull { it.vigilance }
            val current = periods.filter { p ->
                level(p) > 0 && p.startMs <= now && now < (original(p)?.effectiveEnd ?: Long.MIN_VALUE)
            }.map(::hazard).toSet()
            val later = periods.withIndex().filter { (_, p) ->
                p.startMs > now && level(p) > level(lead) && hazard(p) !in current &&
                    p.startMs < (original(p)?.effectiveEnd ?: Long.MIN_VALUE)
            }.sortedWith(compareByDescending<IndexedValue<VigilancePeriod>> { level(it.value) }
                .thenBy { it.value.startMs }.thenBy { it.index }.thenBy { it.value.id })
                .firstOrNull()?.value
            if (later != null && (upgrade == null || level(later) > level(upgrade))) {
                clauses += label("LATER_ALERT", "alert" to period(later))
                named += hazard(later)
            }
        }
        named.remove(hazard(lead))
        val remainder = (result.additionalWarningCount - named.size).coerceAtLeast(0)
        if (remainder > 0) clauses += label("MORE_WARNINGS", "count" to number.format(remainder))
        return clauses.joinToString(" · ")
    }

    fun row(row: ForecastSelectionRow): String {
        val fact = result.supportingFacts.singleOrNull {
            it.id == row.id && it.kind == row.kind && it.atMs == row.atMs && (it.topic == row.topic || row.kind == "range") &&
                it.detailOnly != true && it.canonicalValue == row.canonicalValue
        }
        val raw = fact?.canonicalValue
        val weatherClock = result.weatherClock
        val at = if (weatherClock?.basis == "reference" && weatherClock.atMs == row.atMs &&
            (row.kind == "observation" || row.kind == "comparison")) label("REFERENCE", "time" to time(row.atMs)) else time(row.atMs)
        if (row.kind == "range") {
            val high = temp(fact?.highC, fact?.highF)
            val low = temp(fact?.lowC, fact?.lowF)
            return pieces(if (high != null && low != null) label("RANGE", "high" to high, "low" to low) else label("RANGE_TITLE"),
                zone?.let { date.format(Date(row.atMs)) })
        }
        return when (row.topic) {
            "warning" -> {
                if (result.vigilance?.lead?.id == row.id) return french()
                val warning = warnings.singleOrNull { it.id == row.id && it.issuer == fact?.source }
                val kma = domestic.firstOrNull {
                    fact?.kmaWeather != null && it.text("weather")?.toIntOrNull() == fact.kmaWeather &&
                        it.text("level")?.toIntOrNull() == fact.kmaLevel
                }
                val event = kma?.text("weatherStr")?.let { it + (kma.text("levelStr") ?: "") }
                val end = warning?.endsAt?.takeIf { warning.issuer != "meteo-france" && it == row.untilMs }
                pieces(warning?.event ?: event ?: label("WARNINGS"), warning?.payload?.text("severity"),
                    warning?.payload?.record("area")?.text("name") ?: kma?.text("locationName"),
                    fact?.periodStartMs?.let(::time), end?.let(::time),
                    result.additionalWarningCount.takeIf { it > 0 }?.let { label("MORE_WARNINGS", "count" to number.format(it)) })
            }
            "aqi" -> pieces(text("LOC_AQI"), fact?.source?.let { if (it == "airkorea") "AirKorea" else it },
                fact?.station, fact?.standardCode ?: fact?.scale, raw?.let(number::format), at)
            "wind_gust" -> {
                val speed = raw?.let {
                    val (value, unit) = ForecastPresentation.windMeasurement(it, units.windSpeedUnit)
                    number.format(value) + " " + unit
                }
                pieces(text(if (row.kind == "gust") "LOC_REGIONAL_GUSTS" else "LOC_WIND_SPEED"), speed, at)
            }
            "heat_feels" -> pieces(text("LOC_FEELS_LIKE"), temp(fact?.feelsC, fact?.feelsF), at)
            "comparison" -> {
                val high = fact?.highC
                val low = fact?.lowC
                val delta = if (high != null && low != null) (high - low) * (if (units.temperatureUnit == "F") 1.8 else 1.0)
                    else fact?.highF?.let { h -> fact.lowF?.let { h - it } }
                pieces(label("PRIOR_HOUR"), delta?.let {
                    (if (it > 0) "+" else "") + number.format(it) + "°" + (if (fact?.highF != null) "F" else units.temperatureUnit)
                }, at)
            }
            "rain" -> {
                if (row.kind == "interval") return pieces(label("PRECIP_SAMPLES"), at, fact?.lastSampleMs?.let(::time))
                val kind = when (fact?.wetType) {
                    1, 5 -> "RAIN"
                    2, 6 -> "MIXED"
                    3, 7 -> "SNOW"
                    4 -> "SHOWER"
                    else -> "PRECIP"
                }
                val event = label(kind)
                val amount = raw?.takeIf { row.kind == "observation" }?.let {
                    number.format(if (units.precipitationUnit == "in") it / 25.4 else it) + " " + units.precipitationUnit
                }
                pieces(if (row.kind == "onset") label("ONSET", "event" to event) else event, at, amount)
            }
            "uv" -> pieces("UV", raw?.let(number::format), at, row.untilMs?.takeIf { row.kind == "window" }?.let(::time))
            "wbgt_heat" -> pieces(text("LOC_REGIONAL_WBGT"), temp(raw), at)
            "night_heat" -> pieces(label("NIGHT_HEAT"), temp(raw), at, row.untilMs?.let(::time))
            "pollen" -> pieces(text("LOC_POLLEN_RISK"), fact?.species, raw?.let(number::format), fact?.scale, fact?.source,
                if (fact?.dateBasis == "utc") utcDate.format(Date(row.atMs)) + " UTC" else at)
            else -> pieces(text("LOC_CURRENT"), at)
        }
    }
}

private fun JsonObject.record(key: String) = this[key] as? JsonObject
private fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
private val offsetSuffix = Regex("Z$|[+-]\\d{2}:\\d{2}$")
private fun instant(text: String?) = text?.takeIf(offsetSuffix::containsMatchIn)?.let { Warnings.jsDate(JsonPrimitive(it)) }
