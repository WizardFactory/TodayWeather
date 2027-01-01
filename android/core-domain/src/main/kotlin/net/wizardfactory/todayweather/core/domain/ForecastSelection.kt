package net.wizardfactory.todayweather.core.domain

import kotlin.math.abs

data class ForecastSelectionScope(
    val placeId: String,
    val country: String?,
    val generation: String,
    val language: String,
    val airUnit: String,
    val version: String,
    val status: String,
)

data class ForecastSelectionClock(
    val atMs: Long,
    val eligibleUntilMs: Long? = null,
    val precision: String? = null,
    val basis: String? = null,
)

data class HazardPeriod(val start: Long, val end: Long?)

data class VigilancePeriod(
    val id: String, val department: String, val eventCode: String, val severity: String?,
    val timing: String, val startMs: Long, val endsAtMs: Long?,
) {
    val level: Int get() = when (severity) {
        "Rouge" -> 3
        "Orange" -> 2
        "Jaune" -> 1
        else -> 0
    }
}

data class VigilanceUpgrade(val next: VigilancePeriod, val peak: VigilancePeriod?)
data class VigilanceDecision(
    val lead: VigilancePeriod, val upgrades: List<VigilanceUpgrade>, val continuationIds: List<String>,
)

data class ForecastSelectionFact(
    val id: String,
    val topic: String,
    val kind: String,
    val canonicalValue: Double?,
    val atMs: Long,
    val untilMs: Long? = null,
    val eligibleFromMs: Long? = null,
    val eligibleUntilMs: Long? = null,
    val action: String? = null,
    val source: String? = null,
    val sourceOrder: Int? = null,
    val placeId: String? = null,
    val generation: String? = null,
    val scale: String? = null,
    val standardCode: String? = null,
    val identity: String? = null,
    val revision: Long? = null,
    val authority: Int? = null,
    val kmaWeather: Int? = null,
    val kmaLevel: Int? = null,
    val hazard: String? = null,
    val covers: List<String> = emptyList(),
    val horizonHours: Long? = null,
    val detailOnly: Boolean = false,
    val lowC: Double? = null,
    val highC: Double? = null,
    val dateBasis: String? = null,
    val attribution: String? = null,
    val retrievedAtMs: Long? = null,
    val publicationAtMs: Long? = null,
    val temperatureC: Double? = null,
    val feelsC: Double? = null,
    val previousAtMs: Long? = null,
    val temperatureF: Double? = null,
    val feelsF: Double? = null,
    val lowF: Double? = null,
    val highF: Double? = null,
    val wetType: Int? = null,
    val lastSampleMs: Long? = null,
    val peakAtMs: Long? = null,
    val species: String? = null,
    val station: String? = null,
    val periodStartMs: Long? = null,
    val vigilance: VigilancePeriod? = null,
    val updateMs: Long? = null,
    val dependsOnCurrent: Boolean? = null,
    val coverage: List<HazardPeriod>? = null,
)

data class ForecastSelectionRankedRow(
    val id: String, val text: String, val kind: String, val validFrom: Long, val expiresAt: Long,
)

data class ForecastSelectionInput(
    val facts: List<ForecastSelectionFact> = emptyList(),
    val rankedContext: Boolean = false,
    val ranked: List<ForecastSelectionRankedRow> = emptyList(),
    val weatherClock: ForecastSelectionClock? = null,
    val airClock: ForecastSelectionClock? = null,
    val reevaluateAtMs: Long? = null,
)

data class ForecastSelectionRow(
    val id: String, val topic: String, val kind: String, val atMs: Long, val untilMs: Long?,
    val eligibleUntilMs: Long?, val canonicalValue: Double?, val action: String?,
)

data class ForecastSelectionResult(
    val owner: String,
    val rows: List<ForecastSelectionRow>,
    val supportingFacts: List<ForecastSelectionFact>,
    val groupedIds: List<String>,
    val nextChangeMs: Long?,
    val pairing: String,
    val weatherClock: ForecastSelectionClock?,
    val airClock: ForecastSelectionClock?,
    val rankedPhrases: List<String>,
    val additionalWarningCount: Int,
    val vigilance: VigilanceDecision? = null,
) {
    val supportingIds get() = supportingFacts.map { it.id }.distinct().sorted()
}

/** One deterministic decision at the caller's time and scope, alongside the existing display contract. */
object ForecastSelector {
    // Only reorder French bulletin slots. Preserve detail and other issuers in source order.
    private fun orderVigilance(facts: List<ForecastSelectionFact>, now: Long): List<ForecastSelectionFact> {
        fun french(fact: ForecastSelectionFact) = fact.source == "meteo-france" && fact.topic == "warning"
        val ordered = facts.filter(::french).sortedWith(
            compareBy<ForecastSelectionFact> { it.vigilance == null }
                .thenBy { (it.vigilance?.startMs ?: 0) > now }
                .thenByDescending { it.vigilance?.level }
                .thenBy { it.vigilance?.startMs }
        ).iterator()
        return facts.map { if (french(it)) ordered.next() else it }
    }

    private fun vigilanceDecision(warnings: List<ForecastSelectionFact>, now: Long): VigilanceDecision? {
        val lead = warnings.firstOrNull()?.vigilance ?: return null
        val periods = warnings.mapNotNull { it.vigilance }
        val upgrades = periods.groupBy { it.department to it.eventCode }.values.mapNotNull { group ->
            val baseline = group.firstOrNull { it.startMs <= now && it.level > 0 } ?: return@mapNotNull null
            // Severity first, then time and source order. The first minimum wins a tie.
            val higher = group.filter { it.startMs > now && it.level > baseline.level && it.id != baseline.id }
            val next = higher.minByOrNull { it.startMs } ?: return@mapNotNull null
            VigilanceUpgrade(next, higher.first().takeUnless { it.id == next.id })
        }.sortedWith(compareByDescending<VigilanceUpgrade> { (it.peak ?: it.next).level }
            .thenBy { it.next.startMs }.thenBy { it.next.department }.thenBy { it.next.eventCode })
        val continuation = mutableListOf<String>()
        var end = lead.endsAtMs
        while (lead.level > 0 && end != null) {
            val following = periods.firstOrNull { it.department == lead.department && it.eventCode == lead.eventCode &&
                it.level == lead.level && it.startMs == end && it.timing == "interval" && it.id != lead.id } ?: break
            if (following.id in continuation) break
            continuation += following.id
            end = following.endsAtMs
        }
        return VigilanceDecision(lead, upgrades, continuation)
    }

    const val HOUR_MS = 3_600_000L
    private val thermal = setOf("heat_feels", "night_heat", "wbgt_heat")
    private val rankedKinds = setOf("air", "warning", "weather", "thermal", "uv", "term", "range", "comparison")
    private val futurePoints = setOf("forecast", "gust", "sustained")
    private val safeEpoch = -9_007_199_254_740_991L..9_007_199_254_740_991L

    private fun urgency(fact: ForecastSelectionFact, profile: List<String>): Int = when (fact.topic) {
        "warning" -> 0
        "immediate" -> 1
        "aqi" -> if (fact.kind == "observation") 2 else profile.indexOf(fact.topic).takeIf { it >= 0 }?.plus(4) ?: Int.MAX_VALUE
        "rain" -> 3
        "comparison" -> 20
        "observed" -> 21
        "range" -> 22
        else -> profile.indexOf(fact.topic).takeIf { it >= 0 }?.plus(4) ?: Int.MAX_VALUE
    }

    private fun qualified(fact: ForecastSelectionFact, country: String?): Boolean {
        if (fact.kind == "onset" && (fact.eligibleFromMs == null || fact.eligibleUntilMs == null ||
                fact.eligibleUntilMs > fact.atMs)) return false
        if (fact.detailOnly || fact.canonicalValue?.isFinite() == false) return false
        val value = fact.canonicalValue ?: Double.NEGATIVE_INFINITY
        return when (fact.topic) {
            "aqi" -> when (fact.scale) {
                "epa" -> value >= 101
                "airkorea" -> value == 3.0 || value == 4.0
                "owm" -> value == 4.0 || value == 5.0
                "uaqi" -> fact.kind != "observation" && value in 0.0..39.0
                else -> false
            }
            "wind_gust" -> fact.scale != "bft" && value >= 10.8
            "heat_feels" -> value >= 3
            "comparison" -> value >= if (fact.kind == "range") 12 else 0
            "wbgt_heat" -> value >= 25
            "night_heat" -> fact.kind == "interval" && value >= 20
            "uv" -> value >= if (fact.kind == "window" && country in setOf("AU", "NZ", "CL")) 3 else 6
            "pollen" -> value >= when (fact.scale) { "cams" -> 10; "kma" -> 2; else -> 3 }
            "rain" -> fact.lastSampleMs != null || fact.wetType != null || value > 0 || fact.kind == "onset"
            else -> true
        }
    }

    private fun bounds(fact: ForecastSelectionFact): Pair<Long, Long> {
        val point = fact.kind in futurePoints
        val horizon = (fact.horizonHours ?: if (fact.topic == "heat_feels" || fact.scale == "uaqi") 12L else 24L).coerceIn(0L, 24L)
        val start = if (point || fact.kind == "onset") maxOf(fact.eligibleFromMs ?: Long.MIN_VALUE, fact.atMs - horizon * HOUR_MS + 1) else fact.eligibleFromMs ?: fact.atMs
        val end = minOf(fact.eligibleUntilMs ?: Long.MAX_VALUE, fact.untilMs ?: Long.MAX_VALUE,
            if (point) fact.atMs + 1 else Long.MAX_VALUE)
        return start to end
    }

    private fun row(fact: ForecastSelectionFact): ForecastSelectionRow =
        ForecastSelectionRow(fact.id, fact.topic, fact.kind, fact.atMs, fact.untilMs,
            bounds(fact).second.takeUnless { it == Long.MAX_VALUE }, fact.canonicalValue, fact.action)

    private fun validClock(clock: ForecastSelectionClock?, scope: ForecastSelectionScope, now: Long) = clock?.takeIf {
        scope.status == "live" && it.atMs in safeEpoch && it.atMs <= now && now < (it.eligibleUntilMs ?: Long.MAX_VALUE)
    }

    private fun validRanked(row: ForecastSelectionRankedRow): Boolean =
        row.id.isNotBlank() && row.text.isNotBlank() && row.kind in rankedKinds &&
            row.validFrom >= 0 && row.expiresAt <= 9_007_199_254_740 &&
            row.expiresAt > row.validFrom && row.expiresAt - row.validFrom <= 600

    private fun rankedAt(rows: List<ForecastSelectionRankedRow>, now: Long): Pair<List<ForecastSelectionRankedRow>, Long> {
        val first = rows.firstOrNull()?.takeIf(::validRanked) ?: return emptyList<ForecastSelectionRankedRow>() to Long.MAX_VALUE
        val start = first.validFrom * 1000
        val end = minOf(first.expiresAt * 1000, start + 24 * HOUR_MS - (start + 9 * HOUR_MS) % (24 * HOUR_MS))
        if (now < start) return emptyList<ForecastSelectionRankedRow>() to if (start - now <= 600_000) start else Long.MAX_VALUE
        if (now >= end) return emptyList<ForecastSelectionRankedRow>() to Long.MAX_VALUE
        val second = rows.getOrNull(1)?.takeIf {
            validRanked(it) && it.id != first.id && it.text != first.text &&
                it.validFrom == first.validFrom && it.expiresAt == first.expiresAt
        }
        return listOfNotNull(first, second) to end
    }

    private data class Equivalence(
        val topic: String, val kind: String, val at: Long, val until: Long?, val scale: String?, val standardCode: String?, val value: Double?,
    ) {
        constructor(fact: ForecastSelectionFact) : this(fact.topic, fact.kind, fact.atMs, fact.untilMs, fact.scale, fact.standardCode, fact.canonicalValue)
    }

    private fun distinct(facts: List<ForecastSelectionFact>, grouped: MutableSet<String>): List<ForecastSelectionFact> {
        val seen = mutableSetOf<Equivalence>()
        val warningIds = mutableSetOf<String>()
        val unique = facts.filter {
            val fresh = if (it.topic == "warning") warningIds.add(it.id) else seen.add(Equivalence(it))
            if (!fresh) grouped.add(it.id)
            fresh
        }
        val lineages = unique.filter { it.identity != null }.groupBy { it.identity }
        return unique.filter { fact ->
            val others = lineages[fact.identity].orEmpty()
            val better = others.any { other ->
                (other.revision ?: 0) > (fact.revision ?: 0) ||
                    (other.revision ?: 0) == (fact.revision ?: 0) && (other.authority ?: 0) > (fact.authority ?: 0)
            }
            val conflict = others.any {
                (it.revision ?: 0) == (fact.revision ?: 0) && (it.authority ?: 0) == (fact.authority ?: 0) && Equivalence(it) != Equivalence(fact)
            }
            if (better || conflict) grouped.add(fact.id)
            !better && !conflict
        }
    }

    private fun priorities(profile: List<String>) = compareBy<ForecastSelectionFact> { urgency(it, profile) }
        .thenByDescending { it.kind == "observation" }
        .thenBy { if (it.topic == "rain") it.atMs else 0L }
        .thenByDescending { it.kind == "gust" || it.kind == "onset" }
        .thenBy { it.kind == "range" }
        .thenComparator { a, b ->
            when {
                a.topic != b.topic || a.topic == "warning" -> 0
                a.topic == "pollen" && a.authority != b.authority -> (b.authority ?: 0).compareTo(a.authority ?: 0)
                a.topic == "aqi" && (a.scale != b.scale || a.standardCode != b.standardCode) -> 0
                a.scale == "uaqi" -> (a.canonicalValue ?: 0.0).compareTo(b.canonicalValue ?: 0.0)
                else -> (b.canonicalValue ?: 0.0).compareTo(a.canonicalValue ?: 0.0)
            }
        }
        .thenBy { if (it.topic == "warning") (it.sourceOrder ?: 0).toLong() else it.atMs }
        .thenBy { it.sourceOrder ?: 0 }.thenBy { it.id }

    fun select(scope: ForecastSelectionScope, input: ForecastSelectionInput, asOfMs: Long): ForecastSelectionResult {
        val profile = ViewedCityProfile(scope.country).priority.map { it.id }
        val supporting = input.facts.filter {
            (it.placeId == null || it.placeId == scope.placeId) && (it.generation == null || it.generation == scope.generation)
        }
        val weather = validClock(input.weatherClock, scope, asOfMs)
        val air = validClock(input.airClock, scope, asOfMs)
        var next = minOf(weather?.eligibleUntilMs ?: Long.MAX_VALUE, air?.eligibleUntilMs ?: Long.MAX_VALUE)
        if (scope.status == "live") for (clock in listOfNotNull(input.weatherClock, input.airClock)) {
            if (clock.atMs in safeEpoch && asOfMs < clock.atMs && clock.atMs < (clock.eligibleUntilMs ?: Long.MAX_VALUE)) {
                next = minOf(next, clock.atMs)
            }
        }
        if (scope.status == "live" || scope.status == "failed") input.reevaluateAtMs?.takeIf { it > asOfMs }?.let { next = minOf(next, it) }
        val rankedContext = input.rankedContext && scope.country == "KR" &&
            scope.language.substringBefore('-').substringBefore('_').substringBefore(',').substringBefore(';').equals("ko", ignoreCase = true)
        val active = supporting.filter { fact ->
            if (scope.status != "live" && (scope.status != "failed" || fact.kind == "observation" ||
                    fact.kind == "comparison" || fact.dependsOnCurrent == true) ||
                fact.atMs !in safeEpoch || !qualified(fact, scope.country) || urgency(fact, profile) == Int.MAX_VALUE ||
                rankedContext && fact.topic != "warning") return@filter false
            val (start, end) = bounds(fact)
            if (start >= end || asOfMs >= end) return@filter false
            if (asOfMs < start) {
                if (fact.kind != "observation") next = minOf(next, start)
                return@filter false
            }
            next = minOf(next, end)
            for (edge in listOfNotNull(fact.updateMs, fact.periodStartMs)) if (edge > asOfMs) next = minOf(next, edge)
            true
        }.sortedWith(priorities(profile))
        val grouped = mutableSetOf<String>()
        val resolved = distinct(active, grouped)
        val candidates = if (scope.country == "FR") orderVigilance(resolved, asOfMs) else resolved
        val warnings = candidates.filter { it.topic == "warning" }
        val selected = mutableListOf<ForecastSelectionFact>()
        fun quiet(f: ForecastSelectionFact) = f.kind == "comparison" && (f.canonicalValue ?: 0.0) < 3
        for (fact in candidates) {
            if (quiet(fact) || fact.topic == "range") continue
            val already = selected.any { it.topic == fact.topic || it.topic in thermal && fact.topic in thermal }
            val covered = warnings.any { warning ->
                val related = warning.covers.any { it == fact.topic ||
                    it in thermal && fact.kind == "comparison" && warning == warnings.first() }
                val periods = warning.coverage ?: listOf(HazardPeriod(warning.periodStartMs ?: warning.atMs, warning.untilMs))
                related && periods.any { (start, end) ->
                    start < (end ?: Long.MAX_VALUE) && start < (fact.untilMs ?: fact.atMs + 1) && fact.atMs < (end ?: Long.MAX_VALUE)
                }
            }
            if (already || covered || fact.topic == "comparison" && selected.any { it.topic in thermal }) {
                grouped.add(fact.id)
            } else selected.add(fact)
        }
        if (selected.isEmpty()) candidates.firstOrNull(::quiet)?.let(selected::add)
        if (selected.size < 2 && selected.none { it.kind == "range" }) {
            candidates.firstOrNull {
                it.kind == "range" && (it.topic == "range" ||
                    it.lowC != null && it.highC != null && it.lowC <= it.highC ||
                    it.lowF != null && it.highF != null && it.lowF <= it.highF)
            }?.let { selected.add(it.copy(topic = "range")) }
        }
        selected.take(2).forEach { grouped.remove(it.id) }
        val (ranked, rankedChange) = if (rankedContext && scope.status == "live") rankedAt(input.ranked, asOfMs)
            else emptyList<ForecastSelectionRankedRow>() to Long.MAX_VALUE
        next = minOf(next, rankedChange)
        val rows = if (rankedContext) ranked.map {
            val action = when (it.kind) { "warning" -> "warnings"; "air" -> "air"; else -> null }
            val topic = when (it.kind) { "warning" -> "warning"; "air" -> "aqi"; else -> "observed" }
            ForecastSelectionRow(it.id, topic, it.kind, it.validFrom * 1000, it.expiresAt * 1000, rankedChange, null, action)
        } else selected.take(2).map(::row)
        val pairing = if (weather == null || air == null) "unknown"
            else if (abs(weather.atMs - air.atMs) <= HOUR_MS) "matched" else "distinct"
        return ForecastSelectionResult(
            owner = if (ranked.isNotEmpty()) "ranked" else if (rows.isNotEmpty()) "structured" else "compatibility",
            rows = rows, supportingFacts = supporting, groupedIds = if (rankedContext) emptyList() else grouped.sorted(),
            nextChangeMs = next.takeUnless { it == Long.MAX_VALUE }, pairing = pairing, weatherClock = weather, airClock = air,
            vigilance = vigilanceDecision(warnings, asOfMs),
            rankedPhrases = ranked.map { it.text }, additionalWarningCount =
                warnings.mapNotNull { it.hazard }.filter { it != warnings.firstOrNull()?.hazard }.distinct().size,
        )
    }
}
