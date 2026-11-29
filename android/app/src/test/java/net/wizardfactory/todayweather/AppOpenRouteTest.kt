package net.wizardfactory.todayweather

import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import kotlin.test.assertEquals
import net.wizardfactory.todayweather.core.domain.ads.EntryRoute
import net.wizardfactory.todayweather.notify.NotificationTaps
import net.wizardfactory.todayweather.widget.WidgetOptions
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** E-8 (#3258): the existing entry routing names the widget, notification and deep-link entries App Open skips. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppOpenRouteTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()

    private fun launcher() = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(context, MainActivity::class.java)

    @Test fun E_1_E_2_launcherAndPlainReturnsAreOrdinaryEntries() {
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(null), "a return without a new intent")
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(launcher()))
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(Intent(context, MainActivity::class.java)))
    }

    @Test fun E_8_widgetNotificationAndDeepLinkEntriesAreNamed() {
        assertEquals(EntryRoute.WIDGET, appOpenRoute(Intent(context, MainActivity::class.java).setAction(WidgetOptions.OPEN)
            .putExtra(WidgetOptions.PLACE_KEY, "x")))
        assertEquals(EntryRoute.NOTIFICATION, appOpenRoute(launcher().putExtra("google.message_id", "m").putExtra("cityIndex", "0")))
        assertEquals(EntryRoute.NOTIFICATION, appOpenRoute(launcher().putExtra(NotificationTaps.MARKER, true)))
        assertEquals(EntryRoute.DEEP_LINK, appOpenRoute(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://1"))))
        assertEquals(EntryRoute.DEEP_LINK, appOpenRoute(Intent(Intent.ACTION_VIEW, Uri.parse("https://link.todayweather.ai/place/abc"))))
        assertEquals(EntryRoute.DEEP_LINK, appOpenRoute(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://link.todayweather.ai/open"))))
    }

    @Test fun aTaskReopenedFromRecentsIsAnOrdinaryEntry() {
        // The routing opens nothing for an intent relaunched from history: the user chose the app itself.
        val history = Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(Intent(context, MainActivity::class.java).setAction(WidgetOptions.OPEN).addFlags(history)))
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(launcher().putExtra(NotificationTaps.MARKER, true).addFlags(history)))
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(Intent(Intent.ACTION_VIEW, Uri.parse("todayweather://1")).addFlags(history)))
    }

    @Test fun otherViewLinksAreNotDeepLinks() {
        assertEquals(EntryRoute.LAUNCHER, appOpenRoute(Intent(Intent.ACTION_VIEW, Uri.parse("https://todayweather.ai/"))))
    }
}
