package net.wizardfactory.todayweather.review

import android.app.Activity
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.domain.review.InAppReviewPolicy
import net.wizardfactory.todayweather.core.domain.review.InAppReviewState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class InAppReviewCoordinatorTest {
    private class MemoryStore(initial: InAppReviewState = InAppReviewState()) : InAppReviewStore {
        var state: InAppReviewState = initial
        var saves = 0

        override suspend fun load(): InAppReviewState = state
        override suspend fun save(state: InAppReviewState) {
            this.state = state
            saves++
        }
    }

    private class FakeHost(
        var resumed: Boolean = true,
        var errorState: Boolean = false,
        var overlayActive: Boolean = false,
        var healthyWeather: Boolean = true,
    ) : InAppReviewHost {
        var beforeLaunchCalls = 0
        override val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        override fun isResumedAndUsable(): Boolean = resumed
        override fun inErrorState(): Boolean = errorState
        override fun isOverlayActive(): Boolean = overlayActive
        override fun hasHealthyWeather(): Boolean = healthyWeather
        override fun onBeforeLaunch() {
            beforeLaunchCalls++
        }
    }

    private class RecordingPlatform(
        private val action: suspend (Activity, () -> Boolean) -> Boolean = { _, canLaunch -> canLaunch() },
    ) : InAppReviewPlatform {
        var calls = 0
        var lastCanLaunchResult: Boolean? = null

        override suspend fun requestAndLaunch(activity: Activity, canLaunch: () -> Boolean): Boolean {
            calls++
            val result = action(activity, canLaunch)
            lastCanLaunchResult = result
            return result
        }
    }

    @Test
    fun triggersOnceAfterFiveLoadsAcrossThreeDaysPastFirstLaunch() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = MemoryStore()
        val platform = RecordingPlatform()
        val host = FakeHost()
        var now = 1_760_000_000_000L
        var day = 2026300L

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { now },
            localDay = { day },
        )

        coordinator.onAppLaunch()
        coordinator.attach(host)
        coordinator.onWeatherLoaded()
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(0, platform.calls)

        // Second launch on Day 2: 4 loads across 2 days -> not eligible yet
        day = 2026301L
        coordinator.onAppLaunch()
        coordinator.onWeatherLoaded()
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(0, platform.calls)

        // Day 3, 5th load -> eligible!
        day = 2026302L
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(1, platform.calls)
        assertEquals(1, host.beforeLaunchCalls)
        assertEquals(now, store.state.lastPromptedAtMs)

        // Subsequent loads within 90 days -> suppressed
        now += 10_000L
        day = 2026303L
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun neverTriggersOnFirstLaunchEvenWithFiveLoadsOrWidgetAdded() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = MemoryStore()
        val platform = RecordingPlatform()
        val host = FakeHost()
        val now = 1_760_000_000_000L
        var day = 2026300L

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { now },
            localDay = { day },
        )

        coordinator.onAppLaunch()
        coordinator.attach(host)
        coordinator.onWidgetAdded()
        repeat(5) {
            day = 2026300L + it
            coordinator.onWeatherLoaded()
        }
        runCurrent()
        assertEquals("must never trigger on first launch", 0, platform.calls)

        // Subsequent launch -> now eligible and triggers when healthy
        coordinator.onAppLaunch()
        coordinator.onHealthyOpportunity()
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun widgetAddedTriggersOnSubsequentHealthyLaunch() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = MemoryStore()
        val platform = RecordingPlatform()
        val host = FakeHost(healthyWeather = true)

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { 1_760_000_000_000L },
            localDay = { 2026300L },
        )

        coordinator.onAppLaunch()
        coordinator.onWidgetAdded()
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // Next launch with widget already added
        coordinator.onAppLaunch()
        coordinator.attach(host)
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun failedWeatherFetchSuppressesTriggerUntilSuccessfulRecovery() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                completedWeatherLoads = 4,
                distinctLoadDays = setOf(2026300L, 2026301L, 2026302L),
                widgetAdded = true,
            ),
        )
        val platform = RecordingPlatform()
        val host = FakeHost(healthyWeather = true)

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { 1_760_000_000_000L },
            localDay = { 2026302L },
        )

        // Failure happens -> even when host attaches with no dialog open, lastLoadFailed blocks trigger
        coordinator.onWeatherLoadFailed()
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // Recovery on a later successful load -> triggers!
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun errorStateAndOverlayAndUnavailableHostSuppressWithoutBurningCooldown() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                completedWeatherLoads = 5,
                distinctLoadDays = setOf(2026300L, 2026301L, 2026302L),
            ),
        )
        val platform = RecordingPlatform()
        val host = FakeHost(resumed = false, errorState = true, overlayActive = true, healthyWeather = false)

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { 1_760_000_000_000L },
            localDay = { 2026302L },
        )

        // No host attached
        coordinator.onHealthyOpportunity()
        runCurrent()
        assertEquals(0, platform.calls)
        assertEquals(null, store.state.lastPromptedAtMs)

        // Not resumed
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // Resumed, but error state active
        host.resumed = true
        host.healthyWeather = true
        coordinator.onHealthyOpportunity()
        runCurrent()
        assertEquals(0, platform.calls)

        // Error state cleared, but overlay still active
        host.errorState = false
        coordinator.onHealthyOpportunity()
        runCurrent()
        assertEquals(0, platform.calls)
        assertEquals(null, store.state.lastPromptedAtMs)

        // Overlay cleared -> triggers!
        host.overlayActive = false
        coordinator.onHealthyOpportunity()
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun cooldownEnforcedAcrossRestartsAndAllowsAtNinetyDays() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val t0 = 1_760_000_000_000L
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                completedWeatherLoads = 5,
                distinctLoadDays = setOf(2026300L, 2026301L, 2026302L),
                lastPromptedAtMs = t0,
            ),
        )
        val platform = RecordingPlatform()
        val host = FakeHost()
        var now = t0 + InAppReviewPolicy.COOLDOWN_MS - 3_600_000L // 89 days 23h

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { now },
            localDay = { 2026390L },
        )

        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // Advance to exact 90-day boundary -> allowed
        now = t0 + InAppReviewPolicy.COOLDOWN_MS
        coordinator.onHealthyOpportunity()
        runCurrent()
        assertEquals(1, platform.calls)
        assertEquals(now, store.state.lastPromptedAtMs)
    }

    @Test
    fun playFailureIsCaughtGracefullyAndStillRecordsCooldown() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val now = 1_760_000_000_000L
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                widgetAdded = true,
            ),
        )
        val platform = RecordingPlatform { _, _ -> throw IllegalStateException("Play Store missing") }
        val host = FakeHost()

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { now },
            localDay = { 2026300L },
        )

        coordinator.attach(host)
        runCurrent()
        assertEquals(1, platform.calls)
        assertEquals(now, store.state.lastPromptedAtMs)

        // Does not retry-spam on next load
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun canLaunchReturnsFalseIfErrorArrivesWhileRequestInFlight() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val gate = CompletableDeferred<Unit>()
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                widgetAdded = true,
            ),
        )
        var canLaunchAfterAwait: Boolean? = null
        val platform = RecordingPlatform { _, canLaunch ->
            gate.await()
            canLaunch().also { canLaunchAfterAwait = it }
        }
        val host = FakeHost()

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = platform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { 1_760_000_000_000L },
            localDay = { 2026300L },
        )

        coordinator.attach(host)
        testScheduler.runCurrent()
        assertEquals(1, platform.calls)

        // While requestReview is in flight, a weather load fails!
        coordinator.onWeatherLoadFailed()
        gate.complete(Unit)
        runCurrent()

        assertFalse("canLaunch must return false after in-flight failure", canLaunchAfterAwait!!)
        assertEquals(0, host.beforeLaunchCalls)
    }
}
