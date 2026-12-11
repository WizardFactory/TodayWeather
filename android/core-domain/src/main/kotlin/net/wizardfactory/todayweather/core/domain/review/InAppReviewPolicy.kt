package net.wizardfactory.todayweather.core.domain.review

/**
 * Installation-local state for Google Play In-App Review eligibility (#3412).
 *
 * [distinctLoadDays] stores local calendar days encoded as `year * 1000 + dayOfYear` (minSdk 24 safe,
 * using `Calendar` fields). Once [InAppReviewPolicy.MIN_DISTINCT_LOAD_DAYS] distinct days are recorded,
 * further days are ignored so persisted state stays bounded.
 */
data class InAppReviewState(
    val launchCount: Int = 0,
    val completedWeatherLoads: Int = 0,
    val distinctLoadDays: Set<Long> = emptySet(),
    val widgetAdded: Boolean = false,
    val lastPromptedAtMs: Long? = null,
)

/**
 * Pure eligibility and cooldown rules for the native Android Google Play In-App Review prompt (#3412).
 *
 * A prompt is eligible only after:
 * - at least one subsequent launch/session ([MIN_LAUNCH_COUNT], never on first launch),
 * - a positive engagement milestone:
 *   - Path A: at least [MIN_WEATHER_LOADS] completed weather loads across at least [MIN_DISTINCT_LOAD_DAYS]
 *     distinct local calendar days, OR
 *   - Path B: a TodayWeather home-screen widget has been added/enabled,
 * - no active error state, no recent failed weather fetch, and no ad/consent/dialog overlay,
 * - at least [COOLDOWN_MS] (90 days) since the last prompt attempt.
 */
object InAppReviewPolicy {
    /** Minimum launches so the prompt never triggers on first launch. */
    const val MIN_LAUNCH_COUNT = 2

    /** Minimum completed weather loads for the usage milestone (Path A). */
    const val MIN_WEATHER_LOADS = 5

    /** Minimum distinct local calendar days for the usage milestone (Path A). */
    const val MIN_DISTINCT_LOAD_DAYS = 3

    /** Local cooldown between prompt attempts: 90 days in milliseconds. */
    const val COOLDOWN_MS = 90L * 24 * 60 * 60 * 1000

    enum class Outcome {
        FIRST_LAUNCH,
        ERROR_STATE,
        LAST_LOAD_FAILED,
        OVERLAY_ACTIVE,
        COOLDOWN,
        NOT_ENGAGED,
        ELIGIBLE,
    }

    fun recordLaunch(state: InAppReviewState): InAppReviewState {
        val next = if (state.launchCount < Int.MAX_VALUE) state.launchCount + 1 else state.launchCount
        return state.copy(launchCount = next)
    }

    fun recordWeatherLoad(state: InAppReviewState, localDay: Long): InAppReviewState {
        val nextLoads = if (state.completedWeatherLoads < Int.MAX_VALUE) state.completedWeatherLoads + 1 else state.completedWeatherLoads
        val nextDays = if (localDay in state.distinctLoadDays || state.distinctLoadDays.size >= MIN_DISTINCT_LOAD_DAYS) {
            state.distinctLoadDays
        } else {
            state.distinctLoadDays + localDay
        }
        return state.copy(completedWeatherLoads = nextLoads, distinctLoadDays = nextDays)
    }

    fun recordWidgetAdded(state: InAppReviewState): InAppReviewState =
        if (state.widgetAdded) state else state.copy(widgetAdded = true)

    fun recordPromptAttempt(state: InAppReviewState, nowMs: Long): InAppReviewState =
        state.copy(lastPromptedAtMs = nowMs)

    fun hasPositiveMilestone(state: InAppReviewState): Boolean =
        state.widgetAdded ||
            (state.completedWeatherLoads >= MIN_WEATHER_LOADS && state.distinctLoadDays.size >= MIN_DISTINCT_LOAD_DAYS)

    fun evaluate(
        state: InAppReviewState,
        nowMs: Long,
        inErrorState: Boolean = false,
        lastLoadFailed: Boolean = false,
        overlayActive: Boolean = false,
    ): Outcome {
        if (state.launchCount < MIN_LAUNCH_COUNT) return Outcome.FIRST_LAUNCH
        if (inErrorState) return Outcome.ERROR_STATE
        if (lastLoadFailed) return Outcome.LAST_LOAD_FAILED
        if (overlayActive) return Outcome.OVERLAY_ACTIVE
        val lastPrompted = state.lastPromptedAtMs
        if (lastPrompted != null) {
            val elapsed = nowMs - lastPrompted
            if (elapsed < COOLDOWN_MS) return Outcome.COOLDOWN
        }
        if (!hasPositiveMilestone(state)) return Outcome.NOT_ENGAGED
        return Outcome.ELIGIBLE
    }
}
