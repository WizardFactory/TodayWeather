package net.wizardfactory.todayweather.core.domain.review

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class InAppReviewPolicyTest {
    private val baseTimeMs = 1_760_000_000_000L

    private fun stateAfterLoads(vararg days: Long, launches: Int = 2): InAppReviewState {
        var state = InAppReviewState()
        repeat(launches) { state = InAppReviewPolicy.recordLaunch(state) }
        for (day in days) {
            state = InAppReviewPolicy.recordWeatherLoad(state, day)
        }
        return state
    }

    @Test
    fun fiveLoadsAcrossThreeDistinctDaysIsEligible() {
        val state = stateAfterLoads(2026300L, 2026300L, 2026301L, 2026301L, 2026302L, launches = 2)
        assertEquals(5, state.completedWeatherLoads)
        assertEquals(3, state.distinctLoadDays.size)
        assertTrue(InAppReviewPolicy.hasPositiveMilestone(state))
        assertEquals(
            InAppReviewPolicy.Outcome.ELIGIBLE,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs),
        )
    }

    @Test
    fun fourLoadsAcrossThreeDaysIsNotEligible() {
        val state = stateAfterLoads(2026300L, 2026301L, 2026302L, 2026302L, launches = 2)
        assertEquals(4, state.completedWeatherLoads)
        assertEquals(3, state.distinctLoadDays.size)
        assertFalse(InAppReviewPolicy.hasPositiveMilestone(state))
        assertEquals(
            InAppReviewPolicy.Outcome.NOT_ENGAGED,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs),
        )
    }

    @Test
    fun fiveLoadsAcrossTwoDaysIsNotEligible() {
        val state = stateAfterLoads(2026300L, 2026300L, 2026300L, 2026301L, 2026301L, launches = 2)
        assertEquals(5, state.completedWeatherLoads)
        assertEquals(2, state.distinctLoadDays.size)
        assertFalse(InAppReviewPolicy.hasPositiveMilestone(state))
        assertEquals(
            InAppReviewPolicy.Outcome.NOT_ENGAGED,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs),
        )
    }

    @Test
    fun widgetAddedMilestoneIsEligiblePastFirstLaunch() {
        var state = InAppReviewPolicy.recordLaunch(InAppReviewState())
        state = InAppReviewPolicy.recordWidgetAdded(state)
        state = InAppReviewPolicy.recordLaunch(state)
        assertTrue(state.widgetAdded)
        assertTrue(InAppReviewPolicy.hasPositiveMilestone(state))
        assertEquals(
            InAppReviewPolicy.Outcome.ELIGIBLE,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs),
        )
    }

    @Test
    fun firstLaunchNeverTriggersForWeatherLoadOrWidgetMilestones() {
        val fiveLoadsFirstLaunch = stateAfterLoads(2026300L, 2026301L, 2026302L, 2026302L, 2026302L, launches = 1)
        assertEquals(
            InAppReviewPolicy.Outcome.FIRST_LAUNCH,
            InAppReviewPolicy.evaluate(fiveLoadsFirstLaunch, nowMs = baseTimeMs),
        )

        val widgetBeforeLaunch = InAppReviewPolicy.recordWidgetAdded(InAppReviewState())
        assertEquals(
            InAppReviewPolicy.Outcome.FIRST_LAUNCH,
            InAppReviewPolicy.evaluate(widgetBeforeLaunch, nowMs = baseTimeMs),
        )

        val widgetFirstLaunch = InAppReviewPolicy.recordLaunch(widgetBeforeLaunch)
        assertEquals(
            InAppReviewPolicy.Outcome.FIRST_LAUNCH,
            InAppReviewPolicy.evaluate(widgetFirstLaunch, nowMs = baseTimeMs),
        )
    }

    @Test
    fun failedWeatherFetchAndErrorStateSuppressTrigger() {
        val state = stateAfterLoads(2026300L, 2026300L, 2026301L, 2026301L, 2026302L, launches = 2)
        assertEquals(
            InAppReviewPolicy.Outcome.LAST_LOAD_FAILED,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs, lastLoadFailed = true),
        )
        assertEquals(
            InAppReviewPolicy.Outcome.ERROR_STATE,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs, inErrorState = true),
        )
        assertEquals(
            InAppReviewPolicy.Outcome.OVERLAY_ACTIVE,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs, overlayActive = true),
        )
        // Recovery once healthy again
        assertEquals(
            InAppReviewPolicy.Outcome.ELIGIBLE,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs, inErrorState = false, lastLoadFailed = false, overlayActive = false),
        )
    }

    @Test
    fun cooldownEnforcesNinetyDaysAndHandlesClockSkew() {
        var state = stateAfterLoads(2026300L, 2026300L, 2026301L, 2026301L, 2026302L, launches = 2)
        state = InAppReviewPolicy.recordPromptAttempt(state, baseTimeMs)

        // Immediately after prompt -> blocked
        assertEquals(
            InAppReviewPolicy.Outcome.COOLDOWN,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs),
        )
        // 89 days 23h 59m 59s 999ms -> blocked
        assertEquals(
            InAppReviewPolicy.Outcome.COOLDOWN,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs + InAppReviewPolicy.COOLDOWN_MS - 1L),
        )
        // Clock moved backwards -> blocked
        assertEquals(
            InAppReviewPolicy.Outcome.COOLDOWN,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs - 1_000L),
        )
        // Exactly 90 days -> allowed
        assertEquals(
            InAppReviewPolicy.Outcome.ELIGIBLE,
            InAppReviewPolicy.evaluate(state, nowMs = baseTimeMs + InAppReviewPolicy.COOLDOWN_MS),
        )
    }

    @Test
    fun distinctLoadDaysStaysBoundedOnceMilestoneMet() {
        var state = stateAfterLoads(2026300L, 2026301L, 2026302L, 2026303L, 2026304L, launches = 2)
        state = InAppReviewPolicy.recordWeatherLoad(state, 2026305L)
        assertEquals(6, state.completedWeatherLoads)
        assertEquals(InAppReviewPolicy.MIN_DISTINCT_LOAD_DAYS, state.distinctLoadDays.size)
        assertTrue(InAppReviewPolicy.hasPositiveMilestone(state))
    }
}
