package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Duration
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** Approval is injected by the conformance harness. The Android app uses the default empty approval. */
class AssistantPolicy(approvedVersion: String? = null, approvedCriteria: Set<String> = emptySet()) {
    private val table = Json.parseToJsonElement(resource("policy-v1")) as JsonObject
    val version = checkNotNull(table.text("version"))
    private val approved = if (approvedVersion == version && table.text("scope") == "conformance") approvedCriteria.toSet() else emptySet()
    private val criteria = table.obj("criteria")

    fun inputs(criterion: String): Set<String> = criteria.obj(criterion).rows("inputs").mapNotNull { it.text("metric") }.toSet()

    fun evaluate(
        request: AssistantRead,
        sites: List<AssistantSite>,
        facts: List<AssistantFact>,
        gaps: List<AssistantGap>,
        now: Instant,
    ): AssistantDecision {
        val criterion = request.selection ?: return abstain("approval_missing")
        val policy = criteria.obj(criterion)
        val comparing = request.operation == ReadOperation.COMPARE
        val numeric = policy.text("kind") == "numeric"
        if (criterion !in approved || policy.isEmpty() ||
            comparing && !numeric && (policy["compare"] as? JsonPrimitive)?.booleanOrNull != true) {
            return abstain("approval_missing")
        }
        if (numeric && request.direction !in setOf("higher", "lower")) return abstain("direction_required")
        gaps.firstOrNull { it.essential }?.let { return abstain(it.reason) }
        if (sites.size !in (if (comparing) 2..5 else 1..1)) return abstain("insufficient")
        val point = request.time?.kind in setOf("now", "instant")
        val seriesBySite = mutableListOf<Map<String, List<Sample>>>()
        var duration: Duration? = null
        for (site in sites) {
            if (site.resolution != table.text("geographicFit")) return abstain("unsuitable_terrain")
            val window = site.window ?: return abstain("coverage_mismatch")
            val span = Duration.between(window.from, window.until)
            if (span.isZero || span.isNegative || window.from < now ||
                span > Duration.ofSeconds(policy.seconds("maxWindowSeconds")) ||
                window.until > now.plusSeconds(table.seconds("maxLeadSeconds")) ||
                duration != null && duration != span) return abstain("coverage_mismatch")
            duration = span

            val series = linkedMapOf<String, List<Sample>>()
            for (input in policy.rows("inputs")) {
                val metric = checkNotNull(input.text("metric"))
                val coverage = checkNotNull(input.text("coverage"))
                gaps.firstOrNull { it.metric == metric && (it.inputIndex == null || it.inputIndex == site.inputIndex) }
                    ?.let { return abstain(it.reason) }
                val available = facts.filter { it.inputIndex == site.inputIndex && it.metric == metric }
                val selected = select(available, coverage, window, request.time?.kind == "now", point)
                val first = selected.firstOrNull() ?: return abstain(if (available.isEmpty()) "missing_field" else "coverage_mismatch")
                val measurements = selected.sortedBy { it.from }.map { fact ->
                    usability(fact, now)?.let { return abstain(it) }
                    if (!compatible(first, fact) || first.source != fact.source || first.credit != fact.credit ||
                        first.issuedAt != fact.issuedAt) return abstain("coverage_mismatch")
                    Sample(fact, normalize(fact) ?: return abstain("coverage_mismatch"),
                        Duration.between(window.from, fact.from), Duration.between(window.from, fact.until))
                }
                if (!covers(measurements, span, point)) return abstain("coverage_mismatch")
                series[metric] = measurements
            }
            seriesBySite += series
        }
        if (comparing && !seriesBySite.indices.all { left ->
                (left + 1 until seriesBySite.size).all { right -> aligned(seriesBySite[left], seriesBySite[right]) }
            }) return abstain("coverage_mismatch")

        val support = seriesBySite.flatMap { site -> site.values.flatten().map { it.fact.id } }.distinct()
        if (support.size > table.seconds("maxSupportingFacts")) return abstain("insufficient")
        val winners = seriesBySite.map { series ->
            if (numeric) {
                val score = reduce(series.values.single(), checkNotNull(policy.text("reduce")))
                Score(if (request.direction == "lower") -score else score, null)
            } else {
                val rule = policy.rows("rules").first { candidate ->
                    val tests = candidate.rows("anyOf")
                    tests.isEmpty() || tests.any { condition ->
                        val samples = series.getValue(checkNotNull(condition.text("metric")))
                        val difference = reduce(samples, checkNotNull(condition.text("reduce"))) -
                            checkNotNull(condition.number("threshold"))
                        val tolerance = checkNotNull(table.number("thresholdTolerance"))
                        if (condition.text("comparison") == "gte") difference >= -tolerance else difference <= tolerance
                    }
                }
                Score(checkNotNull(rule.number("rank")), rule)
            }
        }
        val best = winners.maxOf { it.value }
        val tolerance = policy.number("tieTolerance") ?: 0.0
        val leaders = winners.indices.filter { best - winners[it].value <= tolerance }
        val leaderIndex = leaders.first()
        val rule = winners[leaderIndex].rule
        val reason = rule?.text("reason") ?: if (request.direction == "higher") "higher_value" else "lower_value"
        val action = rule?.text("action")
        val ranking = table.obj("ranking")
        if (action == "abstain" || comparing && action == "avoid") {
            return abstain(if (comparing) checkNotNull(ranking.text("unsafeBestReason")) else reason)
        }
        if (leaders.size == winners.size && comparing) {
            return AssistantDecision("tie", checkNotNull(ranking.text("tieReason")), facts = support)
        }
        if (leaders.size > 1) return abstain(checkNotNull(ranking.text("tiedSubsetReason")))
        return AssistantDecision("recommend", reason, action, sites[leaderIndex].inputIndex, support)
    }

    private data class Sample(val fact: AssistantFact, val value: Double, val start: Duration, val end: Duration)
    private data class Score(val value: Double, val rule: JsonObject?)

    private fun JsonObject.seconds(key: String) = checkNotNull(number(key)).toLong()
    private fun abstain(reason: String) = AssistantDecision("abstain", reason, "abstain")

    private fun select(
        facts: List<AssistantFact>, coverage: String, window: TimeResolution.Window, now: Boolean, point: Boolean,
    ): List<AssistantFact> {
        if (coverage == "instant" && now) {
            val observed = facts.filter { it.basis == "observed" && it.coverage == "instant" && it.from <= window.from }
            observed.maxOfOrNull { it.from }?.let { latest -> return observed.filter { it.from == latest } }
        }
        return facts.filter {
            it.overlaps(window) && when {
                coverage == "instant" -> it.coverage == "instant" && it.basis == "forecast"
                coverage == "period-or-point" && point && it.coverage == "instant" -> it.basis == "derived"
                else -> it.coverage == "period" && (it.basis == "forecast" || coverage == "period-or-point" && it.basis == "derived")
            }
        }
    }

    private fun usability(fact: AssistantFact, now: Instant): String? {
        val forecast = fact.basis == "forecast"
        val stamp = if (forecast) fact.issuedAt else fact.observedAt ?: fact.issuedAt
        if (stamp == null) return if (fact.basis == "observed") "unknown_observation" else "unknown_issue"
        if (fact.credit.isBlank()) return "approval_missing"
        val age = table.seconds(if (forecast) "maxForecastAgeSeconds" else "maxObservationAgeSeconds")
        return if (fact.retrievedAt > now || fact.expiresAt <= now || stamp > now || stamp < now.minusSeconds(age)) "expired" else null
    }

    private fun normalize(fact: AssistantFact): Double? = when (fact.metric) {
        "precipitation_type" -> fact.text?.let { table.obj("precipitationType").number(it) }
        "warning" -> table.obj("warningValue").let {
            fact.text?.let { text -> it.number(if (text == it.text("clear")) "clearScore" else "alertScore") }
        }
        else -> table.obj("normalization").obj(fact.unit).let {
            val scale = it.number("scale") ?: return@let null
            val offset = it.number("offset") ?: return@let null
            fact.value?.let { value -> (value + offset) * scale }?.takeIf(Double::isFinite)
        }
    }

    private fun compatible(left: AssistantFact, right: AssistantFact) =
        left.metric == right.metric && left.unit == right.unit && left.coverage == right.coverage &&
            left.basis == right.basis && left.standard == right.standard && left.statistic == right.statistic

    private fun covers(samples: List<Sample>, span: Duration, point: Boolean): Boolean {
        val first = samples.first()
        if (point) return samples.size == 1 && if (first.fact.coverage == "instant") {
            first.start.isZero || first.fact.basis == "observed" && first.start.isNegative
        } else first.start <= Duration.ZERO && first.end >= span
        if (first.fact.coverage == "instant") {
            val cadence = Duration.ofSeconds(table.seconds("sampleSeconds"))
            return span == cadence.multipliedBy(samples.size.toLong()) &&
                samples.withIndex().all { (index, item) -> item.start == cadence.multipliedBy(index.toLong()) }
        }
        var cursor = Duration.ZERO
        for (sample in samples) {
            if (sample.start != cursor || sample.end <= cursor) return false
            cursor = sample.end
        }
        return cursor == span
    }

    private fun aligned(left: Map<String, List<Sample>>, right: Map<String, List<Sample>>): Boolean =
        left.all { (metric, samples) ->
            val other = right.getValue(metric)
            samples.size == other.size && samples.zip(other).all { (a, b) ->
                compatible(a.fact, b.fact) && if (a.fact.basis == "observed") {
                    (a.start - b.start).abs() <= Duration.ofSeconds(table.seconds("maxObservationSkewSeconds"))
                } else a.start == b.start && a.end == b.end
            }
        }

    private fun reduce(samples: List<Sample>, method: String): Double = when (method) {
        "maximum" -> samples.maxOf { it.value }
        "minimum" -> samples.minOf { it.value }
        "sum" -> samples.sumOf { it.value }
        "mean" -> samples.map { it.value }.average()
        else -> error("Unknown reduction")
    }
}
