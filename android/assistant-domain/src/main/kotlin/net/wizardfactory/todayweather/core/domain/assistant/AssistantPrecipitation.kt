package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Duration

private val precipitationTypes = setOf("dry", "rain", "snow", "sleet", "ice")

private fun AssistantFact.isForecastType() =
    metric == "precipitation_type" && coverage == "period" && basis == "forecast" && from < until && text in precipitationTypes

internal fun AssistantFact.isPrecedingDry(window: TimeResolution.Window) =
    isForecastType() && text == "dry" && until == window.from

/** Accumulation and probability stay independent of the state established by forecast types. */
internal fun precipitationEvidence(
    facts: List<AssistantFact>, window: TimeResolution.Window,
): Pair<PrecipitationState, List<AssistantGap>> {
    val periods = facts.filter { it.isForecastType() }.sortedBy { it.from }
    val inWindow = periods.filter { it.overlaps(window) }
    val conflict = inWindow.withIndex().any { (index, left) ->
        inWindow.subList(index + 1, inWindow.size).any { right ->
            left.text != right.text && right.from < left.until && left.from < right.until
        }
    }
    if (conflict) {
        return PrecipitationState("unknown") to listOf(
            AssistantGap("coverage_mismatch", "precipitation_type", 0, from = window.from, until = window.until),
        )
    }

    val gaps = mutableListOf<AssistantGap>()
    var coveredUntil = window.from
    for (period in inWindow) {
        if (period.from > coveredUntil) {
            gaps += AssistantGap("gap", "precipitation_type", 0, from = coveredUntil, until = period.from)
        }
        coveredUntil = maxOf(coveredUntil, period.until)
    }
    if (coveredUntil < window.until) {
        gaps += AssistantGap("gap", "precipitation_type", 0, from = coveredUntil, until = window.until)
    }

    val wet = inWindow.firstOrNull { it.text != "dry" }
        ?: return PrecipitationState(if (gaps.isEmpty()) "dry" else "unknown") to gaps
    val prior = periods.singleOrNull { it.until == wet.from }
    val onset = wet.from.takeIf {
        wet.from >= window.from && wet.issuedAt != null && prior?.text == "dry" &&
            prior.source == wet.source && prior.issuedAt == wet.issuedAt &&
            Duration.between(prior.from, prior.until) == Duration.between(wet.from, wet.until)
    }
    return PrecipitationState("wet", maxOf(window.from, wet.from), onset) to gaps
}
