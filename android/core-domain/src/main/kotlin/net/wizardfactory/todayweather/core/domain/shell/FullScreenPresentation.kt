package net.wizardfactory.todayweather.core.domain.shell

/**
 * A full-screen ad's presentation over the app (App Open, #3258, #3297), as its owner delivers it: [presenting] now, and
 * each start and end to a [Listener], synchronously on the main thread when they happen (the SDK's show call, and its
 * dismissal or failure), not through a later frame.
 */
interface FullScreenPresentation {
    /** A full-screen ad is presented over the app now. */
    val presenting: Boolean

    fun addListener(listener: Listener)

    fun removeListener(listener: Listener)

    interface Listener {
        /** A presentation started: the ad covers the app from now on. */
        fun presentationStarted()

        /** It ended, dismissed or failed: the ad no longer covers the app. */
        fun presentationEnded()
    }
}
