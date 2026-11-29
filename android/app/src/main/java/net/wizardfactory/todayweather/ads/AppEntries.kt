package net.wizardfactory.todayweather.ads

import android.app.Activity
import android.app.Application
import android.content.SharedPreferences
import android.os.Bundle
import androidx.annotation.MainThread

/**
 * Process-level entries for App Open (#3258, specs/issue-3246.md "Opportunities"), on the main thread. Every activity of
 * the process reports its start and stop ([register]); an entry is the start that takes the process from no started
 * activity to one (E-1, E-2), so dialogs, the notification shade and permission prompts that only pause the activity
 * are none (E-3), nor is the restart of an activity recreated for a configuration change (E-4), and duplicate
 * signals of one transition are one entry (E-11). An entry that starts with another activity than the main one (a
 * full-screen ad's) is marked [Entry.fromOtherActivity] (E-6, E-10).
 *
 * [expectReturn] (or [handOff] around the start) marks a hand-off the app starts (settings, store, mail, browser, share,
 * permission prompt, ad click-through: E-9, E-10): when the main activity pauses within [HANDOFF_PAUSE_MS] of it, the
 * next entry is marked [Entry.handoff]; a resume of the main activity without a background, or a start that failed
 * ([cancelReturn]), clears it. A mark that left the app is also kept in [store], so the return to a task Android
 * restores in a new process after the old one ended is marked too, once ([take] with `restoredActivity`). The main
 * activity takes each entry once ([take]).
 */
@MainThread
class AppEntries(private val clock: () -> Long, private val store: HandoffStore = HandoffStore.NONE) {
    /** [cold]: the process's first foreground entry, the cold launch (E-1); every later one is a return (E-2, AO-6c). */
    data class Entry(val handoff: Boolean, val fromOtherActivity: Boolean, val cold: Boolean = false)

    /** Whether a hand-off left the app, kept across the end of the process. */
    interface HandoffStore {
        fun load(): Boolean
        fun save(left: Boolean)

        companion object {
            val NONE = object : HandoffStore {
                override fun load() = false
                override fun save(left: Boolean) {}
            }
        }
    }

    private var started = 0
    private var recreating = false
    private var pending: Entry? = null
    private var handoffAt: Long? = null
    private var handoffLeft = false
    /** The previous process's mark, read at this process's first entry and consumed by its [take]. */
    private var previousProcess: Boolean? = null
    private var firstEntry = true

    fun activityStarted(main: Boolean) {
        val first = started == 0
        started++
        if (!first) return
        if (recreating) {
            recreating = false
            return
        }
        val cold = firstEntry
        if (firstEntry) {
            firstEntry = false
            previousProcess = store.load()
        }
        pending = Entry(handoff = handoffAt != null && handoffLeft, fromOtherActivity = !main, cold = cold)
        clearHandoff()
    }

    fun activityStopped(changingConfigurations: Boolean) {
        if (started > 0) started--
        if (started == 0 && changingConfigurations) recreating = true
    }

    /**
     * The app is about to start an activity outside the main one; [leaving] when it is already leaving it (a click-through
     * from a full-screen ad, while the main activity is paused).
     */
    fun expectReturn(leaving: Boolean = false) {
        handoffAt = clock()
        setLeft(leaving)
    }

    /** The start [expectReturn] announced failed (no app for it): nothing left the app (CODEX-3265-8). */
    fun cancelReturn() = clearHandoff()

    /** Marks a hand-off around [start]; a start that throws clears the mark and rethrows. */
    fun <T> handOff(start: () -> T): T {
        expectReturn()
        try {
            return start()
        } catch (e: RuntimeException) {
            cancelReturn()
            throw e
        }
    }

    fun mainPaused() {
        val at = handoffAt ?: return
        if (clock() - at <= HANDOFF_PAUSE_MS) setLeft(true) else clearHandoff()
    }

    fun mainResumed() = clearHandoff()

    /**
     * The entry not yet taken, once. [restoredActivity]: the main activity was restored from saved state in this process,
     * so a hand-off that left the app before the previous process ended marks this entry (E-9); either way that mark
     * is consumed by the process's first entry.
     */
    fun take(restoredActivity: Boolean = false): Entry? {
        val entry = pending ?: return null
        pending = null
        val previous = previousProcess
        previousProcess = null
        if (previous == true) store.save(false)
        return if (previous == true && restoredActivity) entry.copy(handoff = true) else entry
    }

    private fun setLeft(left: Boolean) {
        if (handoffLeft == left) return
        handoffLeft = left
        store.save(left)
    }

    private fun clearHandoff() {
        handoffAt = null
        setLeft(false)
    }

    /** Reports every activity of [application]; [isMain] names the app's main activity. */
    fun register(application: Application, isMain: (Activity) -> Boolean) {
        application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) = activityStarted(isMain(activity))
            override fun onActivityStopped(activity: Activity) = activityStopped(activity.isChangingConfigurations)
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }

    companion object {
        /** A hand-off moves the app out at once: a pause later than this after [expectReturn] is not that hand-off. */
        const val HANDOFF_PAUSE_MS = 5_000L

        /**
         * The mark in [preferences] (read lazily, as the application context is not ready while its fields initialize).
         * `apply()` is enough: Android finishes pending writes before an activity's stop completes.
         */
        fun preferencesStore(preferences: () -> SharedPreferences) = object : HandoffStore {
            private val prefs by lazy(preferences)
            override fun load() = prefs.getBoolean(KEY, false)
            override fun save(left: Boolean) = prefs.edit().putBoolean(KEY, left).apply()
        }

        const val FILE = "app_open_entries"
        private const val KEY = "handoff_left"
    }
}
