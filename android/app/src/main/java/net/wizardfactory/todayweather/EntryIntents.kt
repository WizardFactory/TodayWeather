package net.wizardfactory.todayweather

import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.core.domain.ads.EntryRoute
import net.wizardfactory.todayweather.notify.NotificationTaps
import net.wizardfactory.todayweather.widget.WidgetOptions

/**
 * Holds the intents that open the app (launcher, notification taps, links) until the Cordova data migration
 * ([migration]) has finished, then hands them to [handle] in arrival order on the main thread (#2886).
 */
class EntryIntents(scope: CoroutineScope, migration: Deferred<*>, handle: (Intent) -> Unit) {
    private val queue = Channel<Intent>(Channel.UNLIMITED)

    init {
        scope.launch(Dispatchers.Main) {
            migration.await()
            for (intent in queue) handle(intent)
        }
    }

    fun submit(intent: Intent) {
        queue.trySend(Intent(intent))
    }
}

/**
 * The route of an entry intent for App Open (#3258, spec E-8), by the same tests as the routing above: a widget's
 * place, a notification tap or an entry link is skipped. No new intent (a plain return) and a task reopened from
 * Recents, for which the routing opens nothing, are ordinary entries.
 */
fun appOpenRoute(intent: Intent?): EntryRoute {
    if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return EntryRoute.LAUNCHER
    return when {
        intent.action == WidgetOptions.OPEN -> EntryRoute.WIDGET
        EntryLinks.matches(intent) -> EntryRoute.DEEP_LINK
        NotificationTaps.matches(intent) -> EntryRoute.NOTIFICATION
        else -> EntryRoute.LAUNCHER
    }
}
