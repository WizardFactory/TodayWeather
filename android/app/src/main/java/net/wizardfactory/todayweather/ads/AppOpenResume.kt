package net.wizardfactory.todayweather.ads

import androidx.annotation.MainThread

/**
 * Cordova's `resume` reload of the main activity with App Open (PR-3, #3258): the entry's resume reloads the selected
 * place, as every return from the background does; the resume that follows the ad's close returns to that same entry,
 * so it does not reload again. A presentation error before the activity paused leaves the next resume alone. An
 * activity's first resume never reloads (the start loads the place), as before App Open. One per app open, so a
 * configuration change during the ad keeps it.
 */
@MainThread
class AppOpenResume {
    private var afterAd = false

    /** App Open is about to cover the activity. */
    fun presenting() {
        afterAd = true
    }

    /** The presentation ended; [failed] before an impression, when no ad covered the activity. */
    fun ended(failed: Boolean) {
        if (failed) afterAd = false
    }

    /** The activity resumed, [resumedBefore] when it is not its first resume: true when the selected place reloads now. */
    fun reloadOnResume(resumedBefore: Boolean): Boolean {
        val reload = resumedBefore && !afterAd
        afterAd = false
        return reload
    }
}

/**
 * The main activity resumed: it registers with App Open's owner first, so the end of a presentation it missed in the
 * background (a failure there means no ad covered it) is applied before the resume reload is decided (PR-3,
 * CODEX-3265-29). True when the selected place reloads now, before the entry is evaluated.
 */
fun AppOpenResume.onActivityResumed(service: AppOpenService, presenter: AppOpenPresenter, resumedBefore: Boolean): Boolean {
    service.attach(presenter)
    return reloadOnResume(resumedBefore)
}
