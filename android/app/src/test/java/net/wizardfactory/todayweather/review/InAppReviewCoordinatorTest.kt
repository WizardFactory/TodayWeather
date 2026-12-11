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
import org.junit.Assert.assertNull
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
        val afterLaunchResults = mutableListOf<InAppReviewLaunchResult>()
        override val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        override fun isResumedAndUsable(): Boolean = resumed
        override fun inErrorState(): Boolean = errorState
        override fun isOverlayActive(): Boolean = overlayActive
        override fun hasHealthyWeather(): Boolean = healthyWeather
        override fun onBeforeLaunch() {
            beforeLaunchCalls++
        }
        override fun onAfterLaunch(result: InAppReviewLaunchResult) {
            afterLaunchResults += result
        }
    }

    private class RecordingPlatform(
        private val action: suspend (Activity, () -> Boolean) -> InAppReviewLaunchResult = { _, canLaunch ->
            if (canLaunch()) InAppReviewLaunchResult.LAUNCHED else InAppReviewLaunchResult.ABORTED
        },
    ) : InAppReviewPlatform {
        var calls = 0

        override suspend fun requestAndLaunch(activity: Activity, canLaunch: () -> Boolean): InAppReviewLaunchResult {
            calls++
            return action(activity, canLaunch)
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
        assertEquals(listOf(InAppReviewLaunchResult.LAUNCHED), host.afterLaunchResults)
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

        // Subsequent launch -> now eligible and triggers when resumed & healthy
        coordinator.onAppLaunch()
        coordinator.attach(host)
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
    fun staleWeatherLoadedBeforeFailureDoesNotClearFailureOrPrompt() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                completedWeatherLoads = 5,
                distinctLoadDays = setOf(2026300L, 2026301L, 2026302L),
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
            localDay = { 2026303L },
        )

        // Enqueue an older success immediately followed by a newer failure before the consumer runs.
        coordinator.attach(host)
        coordinator.onWeatherLoaded()
        coordinator.onWeatherLoadFailed()
        runCurrent()
        assertEquals("stale success must not clear newer failure or trigger prompt", 0, platform.calls)
        assertNull(store.state.lastPromptedAtMs)

        // Even a subsequent attach remains suppressed while lastLoadFailed is true.
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // A genuinely newer successful load clears lastLoadFailed and triggers cleanly.
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(1, platform.calls)
    }

    @Test
    fun errorStateOverlayUnhealthyWeatherAndUnavailableHostSuppressWithoutBurningCooldown() = runTest {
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
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(0, platform.calls)
        assertNull(store.state.lastPromptedAtMs)

        // Not resumed
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // Resumed, error cleared, overlay cleared, but healthyWeather is false (even on WeatherLoaded!)
        host.resumed = true
        host.errorState = false
        host.overlayActive = false
        host.healthyWeather = false
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals("unhealthy weather must suppress even on WeatherLoaded", 0, platform.calls)
        assertNull(store.state.lastPromptedAtMs)

        // Healthy weather, but error state active
        host.healthyWeather = true
        host.errorState = true
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)

        // Error state cleared, but overlay still active
        host.errorState = false
        host.overlayActive = true
        coordinator.attach(host)
        runCurrent()
        assertEquals(0, platform.calls)
        assertNull(store.state.lastPromptedAtMs)

        // Overlay cleared -> triggers!
        host.overlayActive = false
        coordinator.attach(host)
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
        coordinator.attach(host)
        runCurrent()
        assertEquals(1, platform.calls)
        assertEquals(now, store.state.lastPromptedAtMs)
    }

    @Test
    fun playFailureIsCaughtGracefullyWithoutBurningNinetyDayCooldownAndStopsSameSessionSpam() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val now = 1_760_000_000_000L
        val store = MemoryStore(
            InAppReviewState(
                launchCount = 2,
                widgetAdded = true,
            ),
        )
        val failingPlatform = RecordingPlatform { _, canLaunch ->
            canLaunch()
            throw IllegalStateException("Play Store missing")
        }
        val host = FakeHost()

        val coordinator = InAppReviewCoordinator(
            store = store,
            platform = failingPlatform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { now },
            localDay = { 2026300L },
        )

        coordinator.attach(host)
        runCurrent()
        assertEquals(1, failingPlatform.calls)
        assertEquals(1, host.beforeLaunchCalls)
        assertEquals(listOf(InAppReviewLaunchResult.FAILED), host.afterLaunchResults)
        assertNull("Play failure must not burn the 90-day cooldown", store.state.lastPromptedAtMs)

        // Does not retry-spam within the same session
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(1, failingPlatform.calls)

        // A new session (new coordinator) can try again once Play is healthy
        val succeedingPlatform = RecordingPlatform()
        val nextSession = InAppReviewCoordinator(
            store = store,
            platform = succeedingPlatform,
            scope = backgroundScope,
            mainDispatcher = dispatcher,
            nowMs = { now + 60_000L },
            localDay = { 2026300L },
        )
        nextSession.attach(host)
        runCurrent()
        assertEquals(1, succeedingPlatform.calls)
        assertEquals(now + 60_000L, store.state.lastPromptedAtMs)
    }

    @Test
    fun abortedInFlightLaunchDoesNotBurnNinetyDayCooldown() = runTest {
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
            val ok = canLaunch()
            canLaunchAfterAwait = ok
            if (ok) InAppReviewLaunchResult.LAUNCHED else InAppReviewLaunchResult.ABORTED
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
        assertEquals(emptyList<InAppReviewLaunchResult>(), host.afterLaunchResults)
        assertNull("aborted attempt must not burn the 90-day cooldown", store.state.lastPromptedAtMs)

        // Once recovered on a later successful load, user is still eligible and launches cleanly!
        coordinator.onWeatherLoaded()
        runCurrent()
        assertEquals(2, platform.calls)
        assertEquals(1, host.beforeLaunchCalls)
        assertEquals(listOf(InAppReviewLaunchResult.LAUNCHED), host.afterLaunchResults)
        assertEquals(1_760_000_000_000L, store.state.lastPromptedAtMs)
    }
}
