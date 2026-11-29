package net.wizardfactory.todayweather.ads

import android.app.Activity
import android.app.Application
import android.os.Bundle
import androidx.annotation.MainThread

/**
 * Process-level entries for App Open (#3258, specs/issue-3246.md "Opportunities"), on the main thread. Every activity of
 * the process reports its start and stop ([register]); an entry is the start that takes the process from no started
 * activity to one (E-1, E-2), so dialogs, the notification shade and permission prompts that only pause the activity
 * are none (E-3), nor is the restart of an activity recreated for a configuration change (E-4), and duplicate
 * signals of one transition are one entry (E-11). An entry that starts with another activity than the main one (a
 * full-screen ad's) is marked [Entry.fromOtherActivity] (E-6, E-10). [expectReturn] marks a hand-off the app starts
 * (settings, store, mail, browser, share, permission prompt, ad click-through: E-9, E-10): when the main activity
 * pauses within [HANDOFF_PAUSE_MS] of it, the next entry is marked [Entry.handoff]; a resume of the main activity
 * without a background clears it. The main activity takes each entry once ([take]).
 */
@MainThread
class AppEntries(private val clock: () -> Long) {
    data class Entry(val handoff: Boolean, val fromOtherActivity: Boolean)

    private var started = 0
    private var recreating = false
    private var pending: Entry? = null
    private var handoffAt: Long? = null
    private var handoffLeft = false

    fun activityStarted(main: Boolean) {
        val first = started == 0
        started++
        if (!first) return
        if (recreating) {
            recreating = false
            return
        }
        pending = Entry(handoff = handoffAt != null && handoffLeft, fromOtherActivity = !main)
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
        handoffLeft = leaving
    }

    fun mainPaused() {
        val at = handoffAt ?: return
        if (clock() - at <= HANDOFF_PAUSE_MS) handoffLeft = true else clearHandoff()
    }

    fun mainResumed() = clearHandoff()

    /** The entry not yet taken, once. */
    fun take(): Entry? = pending.also { pending = null }

    private fun clearHandoff() {
        handoffAt = null
        handoffLeft = false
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
    }
}
