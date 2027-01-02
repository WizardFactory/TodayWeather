package net.wizardfactory.todayweather.core.domain.assistant

import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.util.Locale

internal class AssistantSummary(language: String, private val phrase: (section: String, key: String) -> String?) {
    private val locale = Locale.forLanguageTag(language)
    private val date = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale)
    private val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
    private val numbers = NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = 1 }

    fun render(answer: AssistantAnswer): String = buildList {
        add(label("statuses", answer.status))
        val sites = answer.sites.associateBy { it.inputIndex }
        val multipleSites = sites.size > 1
        for (site in answer.sites) {
            val window = site.window
            add(if (window == null) site.label else {
                val period = if (Duration.between(window.from, window.until) <= Duration.ofMillis(1)) {
                    instant(window.from, window.zone)
                } else {
                    span(window.from, window.until, window.zone, datesOnly = true)
                }
                join(site.label, period, zoneName(window.zone, window.from))
            })
        }
        for ((_, choice) in answer.choices) {
            add(join(choice.label, choice.locality, choice.country))
        }
        for ((_, choice) in answer.timeChoices) {
            val options = choice.options.mapNotNull { option -> offsetTime(option.at) }
            if (options.isNotEmpty()) {
                val first = options.first()
                val zone = verifiedZone(choice.zone)?.let { zoneName(it, first.toInstant()) }
                add(join(date.format(first), zone, options.joinToString(" / ") { "${time.format(it)} ${offset(it.offset)}" }))
            }
        }

        val credits = linkedSetOf<String>()
        val (extrema, other) = answer.facts.partition { it.metric == "temperature" && it.coverage == "aggregate" &&
            it.statistic in setOf("min", "max") && it.value != null }
        for (pair in extrema.sortedBy { it.from }.groupBy(::extremaKey).values) {
            val first = pair.first()
            val site = sites[first.inputIndex]
            val zone = zone(site)
            val period = span(first.from, first.until, zone, sameDate(site), datesOnly = true)
            val readings = listOf("min", "max").mapNotNull { statistic ->
                pair.firstOrNull { it.statistic == statistic }?.let {
                    label("statistics", statistic) + " " + reading(it)
                }
            }.joinToString(" · ")
            add(join(site?.label?.takeIf { multipleSites }, period, readings))
            credits += first.credit.trim()
        }
        var previousDay: Pair<Int, LocalDate>? = null
        for (fact in other.sortedWith(compareBy(AssistantFact::inputIndex, AssistantFact::from)).take(otherLimit)) {
            val site = sites[fact.inputIndex]
            val location = site?.label?.takeIf { multipleSites }
            val zone = zone(site)
            val day = fact.from.atZone(zone).toLocalDate()
            val coveredUntil = if (fact.coverage == "aggregate" && fact.from < fact.until) fact.until.minusNanos(1) else fact.until
            val dayKey = fact.inputIndex to day
            val shownDate = sameDate(site) ?: day.takeIf { previousDay == dayKey }
            val period = span(fact.from, fact.until, zone, shownDate, datesOnly = fact.coverage == "aggregate")
            previousDay = dayKey.takeIf { coveredUntil.atZone(zone).toLocalDate() == day }
            val metric = if (fact.metric == "food_safety") label("labels", "foodSafetyRisk") else label("metrics", fact.metric)
            val field = fact.pollutant?.let { phrase("metrics", it) }?.let { "$metric ($it)" } ?: metric
            add(join(location, field, reading(fact), fact.standard?.let(airStandards::get), period))
            credits += fact.credit.trim()
        }
        if (other.size > otherLimit) add(label("labels", "moreReadings"))

        answer.precipitation?.takeIf { answer.status != "unavailable" && answer.facts.isNotEmpty() }?.let { precipitation ->
            val site = answer.sites.singleOrNull()
            val zone = zone(site)
            add(label("precipitation", precipitation.state))
            precipitation.firstWetAt?.let { add(join(label("labels", "firstWetAt"), instant(it, zone, sameDate(site)))) }
            precipitation.onsetAt?.let { add(join(label("labels", "onsetAt"), instant(it, zone, sameDate(site)))) }
        }
        val decision = answer.decision?.takeIf { answer.status != "unavailable" || it.kind == "abstain" }
        if (decision != null) {
            decision.action?.let { add(label("actions", it)) }
            if (decision.kind == "tie") add(label("labels", "tie"))
            val winner = sites[decision.winnerIndex]
            if (multipleSites && winner != null) add(join(label("labels", "recommend"), winner.label))
        }
        addAll((answer.gaps.map { it.reason } + listOfNotNull(decision?.reason))
            .distinct().map { label("reasons", it) })
        val attribution = credits.filter(String::isNotBlank)
        if (attribution.isNotEmpty()) add(attribution.joinToString(" · "))
    }.joinToString("\n")

    private fun reading(fact: AssistantFact): String {
        if (fact.metric == "pollen") return fact.text?.let(::pollen) ?: label("labels", "noReading")
        val value = fact.text
        if (value != null) {
            return when (fact.metric) {
                "sky" -> phrase("sky", value)
                "precipitation_type" -> phrase("wetTypes", value)
                "warning" -> label("labels", if (value == "none") "noWarning" else "warningIssued")
                "ranked_summary" -> value
                else -> null
            } ?: label("labels", "noReading")
        }
        val number = fact.value ?: return label("labels", "noReading")
        if (fact.metric == "food_safety") {
            return level(number.toInt().takeIf { it.toDouble() == number }, riskLevels)
                ?: label("labels", "noReading")
        }
        val unit = when (fact.unit) {
            "C", "F" -> "°${fact.unit}"
            "category", "text", "grade", "index" -> ""
            else -> fact.unit
        }
        return (numbers.format(number) + " " + unit).trimEnd()
    }

    private fun pollen(value: String): String? {
        val risk = regionalPollen.matchEntire(value)
        val indexed = indexedPollen.matchEntire(value)
        val (kind, rawLevel) = (risk ?: indexed ?: return null).destructured
        val key = when {
            risk == null -> kind
            kind == "weeds" -> "kma_weeds"
            else -> "plant_" + kind.uppercase(Locale.ROOT)
        }
        val name = phrase("pollenKinds", key) ?: label("metrics", "pollen")
        val level = level(rawLevel.toIntOrNull(), if (risk != null) riskLevels else pollenLevels) ?: return null
        return "$name: $level"
    }

    private fun level(index: Int?, keys: List<String>): String? =
        index?.let(keys::getOrNull)?.let { phrase("levels", it) }

    private fun span(from: Instant, until: Instant, zone: ZoneId, context: LocalDate? = null, datesOnly: Boolean = false): String {
        if (from == until) return instant(from, zone, context)
        val first = from.atZone(zone)
        val last = until.atZone(zone)
        val firstDay = first.toLocalDate()
        val lastCoveredDay = until.minusNanos(1).atZone(zone).toLocalDate()
        if (datesOnly && from == firstDay.atStartOfDay(zone).toInstant() &&
            until == lastCoveredDay.plusDays(1).atStartOfDay(zone).toInstant()) {
            return if (firstDay != lastCoveredDay) "${date.format(firstDay)} – ${date.format(lastCoveredDay)}"
                else if (firstDay == context) "" else date.format(firstDay)
        }
        val changedOffset = first.offset != last.offset
        val start = clock(first, changedOffset)
        val end = clock(last, changedOffset)
        return if (firstDay == last.toLocalDate()) {
            if (firstDay == context) "$start – $end" else "${date.format(firstDay)} $start – $end"
        } else {
            "${date.format(firstDay)} $start – ${date.format(last)} $end"
        }
    }

    private fun instant(at: Instant, zone: ZoneId, context: LocalDate? = null): String {
        val local = at.atZone(zone)
        val clock = clock(local)
        return if (local.toLocalDate() == context) clock else "${date.format(local)} $clock"
    }

    private fun clock(at: ZonedDateTime, showOffset: Boolean = false): String {
        val display = time.format(at)
        return if (showOffset || at.zone.rules.getValidOffsets(at.toLocalDateTime()).size > 1) {
            "$display (${offset(at.offset)})"
        } else display
    }

    private fun zoneName(zone: ZoneId, at: Instant): String =
        zone.getDisplayName(TextStyle.SHORT, locale).takeUnless { '/' in it } ?: "UTC${offset(at.atZone(zone).offset)}"

    private fun sameDate(site: AssistantSite?) = site?.window?.let { it.localDate.takeIf { day -> day == it.endLocalDate } }
    private fun zone(site: AssistantSite?) = site?.window?.zone ?: verifiedZone(site?.zone) ?: ZoneOffset.UTC
    private fun offset(value: ZoneOffset) = if (value == ZoneOffset.UTC) "+00:00" else value.id
    private fun offsetTime(value: String) = runCatching { OffsetDateTime.parse(value) }.getOrNull()
    private fun label(section: String, key: String) = checkNotNull(phrase(section, key))
    private fun join(vararg parts: String?) = parts.filterNotNull().filter(String::isNotEmpty).joinToString(" · ")

    private data class ExtremaKey(
        val inputIndex: Int, val from: Instant, val until: Instant, val unit: String, val basis: String,
        val source: String, val credit: String, val issuedAt: Instant?,
    )

    private fun extremaKey(fact: AssistantFact) = ExtremaKey(
        fact.inputIndex, fact.from, fact.until, fact.unit, fact.basis, fact.source, fact.credit, fact.issuedAt,
    )

    private companion object {
        const val otherLimit = 8
        val regionalPollen = Regex("kma_(oak|pine|weeds)_grade_([0-3])")
        val indexedPollen = Regex("((?:type|plant)_[A-Z][A-Z0-9_]{0,63})_index_([0-5])")
        val riskLevels = listOf("low", "moderate", "high", "very_high")
        val pollenLevels = listOf("none", "very_low", "low", "moderate", "high", "very_high")
        val airStandards = mapOf("airkorea" to "AirKorea", "airkorea_who" to "AirKorea WHO", "airnow" to "AirNow", "aqicn" to "AQICN")
    }
}
