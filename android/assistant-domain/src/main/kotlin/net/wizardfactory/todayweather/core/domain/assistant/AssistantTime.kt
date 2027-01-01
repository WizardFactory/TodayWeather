package net.wizardfactory.todayweather.core.domain.assistant

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime

data class AssistantTime(
    val kind: String,
    val at: String? = null,
    val from: String? = null,
    val until: String? = null,
    val day: String? = null,
    val clock: String? = null,
    val zone: String? = null,
    val endDay: String? = null,
    val endClock: String? = null,
    val fold: String? = null,
) {
    fun validShape(): Boolean {
        val civil = listOf(day, clock, zone, endDay, endClock, fold)
        val absolute = listOf(at, from, until)
        return when (kind) {
            "now" -> (civil + absolute).all { it == null }
            "instant" -> at?.let(::parseInstant) != null && from == null && until == null && civil.all { it == null }
            "interval" -> at == null && civil.all { it == null } &&
                parseInstant(from)?.let { start -> parseInstant(until)?.isAfter(start) } == true
            "civil" -> absolute.all { it == null } && validDay(day) && (endDay == null || validDay(endDay)) &&
                (clock == null || clockPattern.matches(clock)) &&
                (endClock == null || endDay != null && clockPattern.matches(endClock)) &&
                (fold == null || clock != null && fold in setOf("earlier", "later"))
            else -> false
        }
    }
}

sealed interface TimeResolution {
    data class Window(val zone: ZoneId, val from: Instant, val until: Instant) : TimeResolution {
        val localDate: LocalDate get() = from.atZone(zone).toLocalDate()
        val endLocalDate: LocalDate get() = until.minusNanos(1).atZone(zone).toLocalDate()
        fun contains(at: Instant) = at >= from && at < until
    }

    data class Clarification(
        val reason: String,
        val zone: String? = null,
        val day: String? = null,
        val clock: String? = null,
        val options: List<Option> = emptyList(),
    ) : TimeResolution

    data class Option(val at: String, val offset: String)
    data object Invalid : TimeResolution
}

private val datePattern = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
private val clockPattern = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
private val instantPattern = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-5][0-9](?:\\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:[0-9]{2})")
private fun validDay(value: String?): Boolean = when (value) {
    "today", "tomorrow", "weekend" -> true
    null -> false
    else -> datePattern.matches(value) && runCatching { LocalDate.parse(value) }.isSuccess
}

internal fun parseInstant(value: String?): Instant? =
    value?.takeIf(instantPattern::matches)?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

internal fun verifiedZone(value: String?): ZoneId? =
    value?.takeIf { it in ZoneId.getAvailableZoneIds() || it == "UTC" }?.let(ZoneId::of)

fun resolveTime(
    time: AssistantTime,
    siteZone: String,
    requestAt: Instant,
    weekendZones: Set<String> = setOf(
        "Asia/Seoul", "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Shanghai",
        "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Europe/Berlin",
    ),
): TimeResolution {
    if (!time.validShape()) return TimeResolution.Invalid
    val site = verifiedZone(siteZone) ?: return TimeResolution.Clarification("unknown_zone")
    val zone = verifiedZone(time.zone ?: siteZone) ?: return TimeResolution.Clarification("unknown_zone")
    try {
        return when (time.kind) {
            "interval" -> TimeResolution.Window(site, parseInstant(time.from)!!, parseInstant(time.until)!!)
            "now", "instant" -> {
                val instant = parseInstant(time.at) ?: requestAt
                TimeResolution.Window(site, instant, instant.plusMillis(1))
            }
            else -> {
                if ((time.day == "weekend" || time.endDay == "weekend") && zone.id !in weekendZones) {
                    return TimeResolution.Clarification("weekend_convention")
                }
                val today = requestAt.atZone(zone).toLocalDate()
                val day = calendarDate(time.day!!, today)
                val clock = time.clock ?: "00:00"
                val starts = candidates(day, clock, zone)
                if (starts.isEmpty() || starts.size > 1 && time.fold == null) return clarify(day, clock, zone, starts)
                if (time.fold != null && starts.size != 2) return TimeResolution.Invalid
                val start = starts[if (time.fold == "later") 1 else 0].toInstant()
                if (time.clock != null && time.endDay == null) return TimeResolution.Window(site, start, start.plusSeconds(3600))
                val endDay = time.endDay?.let { calendarDate(it, today) }
                    ?: day.plusDays(if (time.day == "weekend") 2 else 1)
                val endClock = time.endClock ?: "00:00"
                val ends = candidates(endDay, endClock, zone)
                if (ends.size != 1) return clarify(endDay, endClock, zone, ends)
                val end = ends.single().toInstant()
                if (end <= start) TimeResolution.Invalid else TimeResolution.Window(site, start, end)
            }
        }
    } catch (_: DateTimeException) {
        return TimeResolution.Invalid
    }
}

private fun calendarDate(value: String, today: LocalDate): LocalDate = when (value) {
    "today" -> today
    "tomorrow" -> today.plusDays(1)
    "weekend" -> today.plusDays(6L - today.dayOfWeek.value)
    else -> LocalDate.parse(value)
}

private fun candidates(day: LocalDate, clock: String, zone: ZoneId): List<ZonedDateTime> {
    val local = day.atTime(LocalTime.parse(clock))
    return zone.rules.getValidOffsets(local).map { ZonedDateTime.ofStrict(local, it, zone) }
}

private fun clarify(day: LocalDate, clock: String, zone: ZoneId, candidates: List<ZonedDateTime>): TimeResolution.Clarification {
    if (candidates.isEmpty()) return TimeResolution.Clarification("time_gap")
    if (candidates.any { it.offset.id.length != 6 }) return TimeResolution.Clarification("time_choices")
    return TimeResolution.Clarification("time_fold", zone.id, day.toString(), clock, candidates.map {
        TimeResolution.Option("${day}T${clock}:00${it.offset}", it.offset.id)
    })
}
