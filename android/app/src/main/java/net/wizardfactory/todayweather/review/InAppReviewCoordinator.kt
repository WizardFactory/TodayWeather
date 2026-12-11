package net.wizardfactory.todayweather.review

import android.app.Activity
import android.util.Log
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.core.domain.review.InAppReviewPolicy
import net.wizardfactory.todayweather.core.domain.review.InAppReviewState
import net.wizardfactory.todayweather.localDate

/**
 * Resumed activity surface that hosts an in-app review prompt (#3412).
 * Attached in `onResume` and detached in `onPause` so the application-scoped coordinator never leaks an [Activity].
 */
interface InAppReviewHost {
    val activity: Activity
    fun isResumedAndUsable(): Boolean
    fun inErrorState(): Boolean
    fun isOverlayActive(): Boolean
    fun hasHealthyWeather(): Boolean
    /** Invoked on the main thread immediately before launching Play's review activity (e.g. to mark an app hand-off). */
    fun onBeforeLaunch() {}
    /** Invoked on the main thread after `requestAndLaunch` settles whenever [onBeforeLaunch] was called. */
    fun onAfterLaunch(result: InAppReviewLaunchResult) {}
}

/**
 * Application-scoped coordinator for Google Play In-App Review (#3412).
 *
 * All state mutations, persistence, and eligibility checks execute sequentially through an unbounded
 * FIFO event channel so disk I/O stays off the main thread and concurrent weather loads or resumes
 * can never trigger duplicate prompt attempts.
 */
class InAppReviewCoordinator(
    private val store: InAppReviewStore,
    private val platform: InAppReviewPlatform,
    scope: CoroutineScope,
    private val mainDispatcher: CoroutineDispatcher = Dispatchers.Main.immediate,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val localDay: () -> Long = ::localDate,
) {
    private sealed interface Event {
        data object AppLaunch : Event
        data class WeatherLoaded(val day: Long, val generation: Long) : Event
        data object WeatherLoadFailed : Event
        data object WidgetAdded : Event
        data object CheckEligibility : Event
    }

    private data class HostSnapshot(
        val host: InAppReviewHost,
        val usable: Boolean,
        val inErrorState: Boolean,
        val overlayActive: Boolean,
        val healthyWeather: Boolean,
    )

    @Volatile private var currentHost: InAppReviewHost? = null
    @Volatile private var lastLoadFailed: Boolean = false
    private val loadGeneration = AtomicLong(0L)

    private val events = Channel<Event>(Channel.UNLIMITED)

    init {
        scope.launch {
            var state: InAppReviewState? = null
            var failedThisSession = false
            suspend fun ensureLoaded(): InAppReviewState {
                state?.let { return it }
                return store.load().also { state = it }
            }

            suspend fun maybePrompt(current: InAppReviewState): InAppReviewState {
                if (failedThisSession) return current
                val host = currentHost ?: return current
                val snapshot = withContext(mainDispatcher) {
                    if (currentHost !== host) return@withContext null
                    HostSnapshot(
                        host = host,
                        usable = host.isResumedAndUsable() && !host.activity.isFinishing && !host.activity.isDestroyed,
                        inErrorState = host.inErrorState(),
                        overlayActive = host.isOverlayActive(),
                        healthyWeather = host.hasHealthyWeather(),
                    )
                } ?: return current

                if (!snapshot.usable || !snapshot.healthyWeather) return current

                val now = nowMs()
                val outcome = InAppReviewPolicy.evaluate(
                    state = current,
                    nowMs = now,
                    inErrorState = snapshot.inErrorState,
                    lastLoadFailed = lastLoadFailed,
                    overlayActive = snapshot.overlayActive,
                )
                if (outcome != InAppReviewPolicy.Outcome.ELIGIBLE) return current

                var beforeLaunchCalled = false
                val result = try {
                    withContext(mainDispatcher) {
                        platform.requestAndLaunch(snapshot.host.activity) {
                            val allowed = currentHost === snapshot.host &&
                                snapshot.host.isResumedAndUsable() &&
                                !snapshot.host.activity.isFinishing &&
                                !snapshot.host.activity.isDestroyed &&
                                !lastLoadFailed &&
                                !snapshot.host.inErrorState() &&
                                !snapshot.host.isOverlayActive() &&
                                snapshot.host.hasHealthyWeather()
                            if (allowed) {
                                beforeLaunchCalled = true
                                snapshot.host.onBeforeLaunch()
                            }
                            allowed
                        }
                    }
                } catch (e: CancellationException) {
                    if (beforeLaunchCalled) {
                        withContext(NonCancellable + mainDispatcher) {
                            snapshot.host.onAfterLaunch(InAppReviewLaunchResult.FAILED)
                        }
                    }
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "in-app review launch threw", e)
                    InAppReviewLaunchResult.FAILED
                }
                if (beforeLaunchCalled) {
                    withContext(mainDispatcher) {
                        snapshot.host.onAfterLaunch(result)
                    }
                }

                return when (result) {
                    InAppReviewLaunchResult.LAUNCHED -> {
                        val promptedState = InAppReviewPolicy.recordPromptAttempt(current, now)
                        store.save(promptedState)
                        promptedState
                    }
                    InAppReviewLaunchResult.FAILED -> {
                        failedThisSession = true
                        current
                    }
                    InAppReviewLaunchResult.ABORTED -> current
                }
            }

            for (event in events) {
                try {
                    when (event) {
                        Event.AppLaunch -> {
                            val updated = InAppReviewPolicy.recordLaunch(ensureLoaded())
                            state = updated
                            store.save(updated)
                        }
                        is Event.WeatherLoaded -> {
                            val updated = InAppReviewPolicy.recordWeatherLoad(ensureLoaded(), event.day)
                            state = updated
                            store.save(updated)
                            // Only clear failure suppression and consider prompting if no newer load/failure arrived.
                            if (event.generation == loadGeneration.get()) {
                                lastLoadFailed = false
                                state = maybePrompt(updated)
                            }
                        }
                        Event.WeatherLoadFailed -> {
                            lastLoadFailed = true
                        }
                        Event.WidgetAdded -> {
                            val current = ensureLoaded()
                            val updated = InAppReviewPolicy.recordWidgetAdded(current)
                            if (updated != current) {
                                state = updated
                                store.save(updated)
                            }
                        }
                        Event.CheckEligibility -> {
                            val current = ensureLoaded()
                            state = maybePrompt(current)
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "in-app review coordinator error", e)
                }
            }
        }
    }

    /** Registers a resumed [MainActivity] host and checks whether a healthy prompt opportunity exists. */
    fun attach(host: InAppReviewHost) {
        currentHost = host
        events.trySend(Event.CheckEligibility)
    }

    /** Unregisters [host] on `onPause` so no Activity reference is retained. */
    fun detach(host: InAppReviewHost) {
        if (currentHost === host) currentHost = null
    }

    /** Records a real foreground app launch/session (not a config change, hand-off, or ad return). */
    fun onAppLaunch() {
        events.trySend(Event.AppLaunch)
    }

    /** Records a completed weather load, clearing any prior fetch-failure suppression if latest, and checks eligibility. */
    fun onWeatherLoaded() {
        val generation = loadGeneration.incrementAndGet()
        events.trySend(Event.WeatherLoaded(localDay(), generation))
    }

    /** Marks the most recent weather fetch as failed, immediately suppressing any in-flight or subsequent prompt. */
    fun onWeatherLoadFailed() {
        loadGeneration.incrementAndGet()
        lastLoadFailed = true
        events.trySend(Event.WeatherLoadFailed)
    }

    /** Records that the user added/enabled a TodayWeather home-screen widget. */
    fun onWidgetAdded() {
        events.trySend(Event.WidgetAdded)
    }

    companion object {
        private const val TAG = "TwReview"
    }
}
