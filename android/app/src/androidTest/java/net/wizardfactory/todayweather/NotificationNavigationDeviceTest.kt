package net.wizardfactory.todayweather

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Build
import android.os.LocaleList
import android.service.notification.StatusBarNotification
import android.util.Log
import android.net.Uri
import java.util.Locale
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.core.storage.bindPushSlot
import net.wizardfactory.todayweather.notify.NotificationTaps
import net.wizardfactory.todayweather.notify.PushMessage
import net.wizardfactory.todayweather.ui.air.AirTags
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.nation.NationTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.PopupTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.shell.WidgetPromptTags
import net.wizardfactory.todayweather.widget.Kind
import net.wizardfactory.todayweather.widget.WidgetOptions
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NotificationNavigationDeviceTest {
    private val app get() = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
    private val rule = createEmptyComposeRule()
    private val notifications get() = app.getSystemService(NotificationManager::class.java)
    private val systemUI get() = InstrumentationRegistry.getInstrumentation().uiAutomation
    private val daegu = Place(false, false, "대구", "대한민국 대구광역시", "KR", Location(35.871, 128.601))
    private val seoul = Place(false, false, "서울", "서울특별시 중구", "KR", Location(37.567, 126.978))
    private val busan = Place(false, false, "부산", "대한민국 부산광역시", "KR", Location(35.179, 129.075))
    private val daejeon = Place(false, false, "대전", "대한민국 대전광역시", "KR", Location(36.350, 127.385))

    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule { state ->
        state.copy(places = listOf(Place.currentPositionPlaceholder(), seoul, daegu, busan), placeIndex = 1,
            settings = state.settings.copy(startupPage = "1"), units = UnitSettings.defaults("KR"))
    }).around(rule)

    private var scenario: ActivityScenario<MainActivity>? = null
    private var shownActivity: MainActivity? = null
    private var launchIntent: Intent? = null

    @After fun close() {
        notifications.cancelAll()
        restoreScenarioIntent()
        scenario?.close()
    }

    private fun restoreScenarioIntent() {
        // ActivityScenario identifies the activity by its initial intent even after real singleTop deliveries.
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            launchIntent?.let { shownActivity?.intent = it }
        }
    }

    private fun recreate() {
        restoreScenarioIntent()
        checkNotNull(scenario).recreate()
        checkNotNull(scenario).onActivity { shownActivity = it }
    }

    private fun seed(): Map<String, String> {
        assumeTrue("regionalNavigation=fixture supplies offline weather", RegionalNavigationFixture.enabled())
        val state = change { checkNotNull(it.bindPushSlot(2)).first }
        val identity = state.pushPlaces!![2]
        return mapOf("navVersion" to "1", "placeKey" to identity.key, "cityIndex" to identity.slot.toString(), "navKind" to "weather")
    }

    private fun change(update: (AppState) -> AppState): AppState = runBlocking { app.appState.dataStore.updateData(update) }
    private fun selected(): String? = app.appState.current()?.let { it.places.getOrNull(it.placeIndex)?.name }

    private fun push(data: Map<String, String>, id: String): Intent = Intent(Intent.ACTION_MAIN).setClass(app, MainActivity::class.java).apply {
        data.forEach { (key, value) -> putExtra(key, value) }
        putExtra("google.message_id", id)
        putExtra(NotificationTaps.MARKER, true)
    }

    private fun launch(intent: Intent = Intent(Intent.ACTION_MAIN).setClass(app, MainActivity::class.java)) {
        scenario = ActivityScenario.launch<MainActivity>(intent).also { current ->
            current.onActivity { activity ->
                shownActivity = activity
                launchIntent = activity.intent
            }
        }
    }

    private fun deliver(intent: Intent) {
        if (intent.action == Intent.ACTION_MAIN) {
            app.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        } else {
            // The pulse targets the real Activity callback. Keep ActivityScenario's launcher filter stable across
            // cross-action widget and URL cases before it observes the next lifecycle transition.
            val instrumentation = InstrumentationRegistry.getInstrumentation()
            instrumentation.runOnMainSync {
                val activity = checkNotNull(shownActivity)
                instrumentation.callActivityOnNewIntent(activity, intent)
                activity.intent = checkNotNull(launchIntent)
            }
        }
    }

    private fun text(id: Int): String {
        var value = ""
        checkNotNull(scenario).onActivity { value = it.getString(id) }
        return value
    }

    private fun visible(tag: String) {
        rule.waitUntil(10_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().size == 1 }
        rule.onNodeWithTag(tag).assertIsDisplayed()
    }

    private fun shows(name: String, tab: Tab) {
        rule.waitUntil(12_000) {
            selected() == name && runCatching { rule.onNodeWithTag(ShellTags.tab(tab)).assertIsSelected() }.isSuccess
        }
        rule.onNodeWithTag(ShellTags.tab(tab)).assertIsSelected()
    }

    private fun metric() {
        visible(AirTags.HEADER)
        val pm = hasText(text(R.string.LOC_PM25), substring = true) and hasAnyAncestor(hasTestTag(AirTags.HEADER))
        rule.onNode(pm, useUnmergedTree = true).assertIsDisplayed()
    }

    private fun capture(name: String) {
        rule.waitForIdle()
        var directory: File? = null
        checkNotNull(scenario).onActivity { directory = File(it.getExternalFilesDir(null), "notification-navigation") }
        val dir = checkNotNull(directory).apply { mkdirs() }
        val shot = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        File(dir, "3488-android-$name.png").outputStream().use { check(shot.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        shot.recycle()
    }

    @Test fun coldTapOpensTheSavedTargetOnce() {
        val data = seed() + ("eventId" to "cold")
        change { it.copy(places = listOf(it.places[0], seoul, busan, daegu)) }
        launch(push(data, "cold-1"))
        shows("대구", Tab.DAILY)
        change { it.copy(placeIndex = 1) }
        deliver(push(data, "cold-duplicate"))
        recreate()
        shows("서울", Tab.DAILY)
        deliver(push(data + ("eventId" to "fresh"), "fresh"))
        shows("대구", Tab.DAILY)
    }

    @Test fun backgroundTapWaitsForReadiness() {
        val data = seed()
        launch()
        shows("서울", Tab.DAILY)
        change { it.copy(cordovaExtras = it.cordovaExtras - "startVersion") }
        checkNotNull(scenario).moveToState(Lifecycle.State.CREATED)
        deliver(push(data, "warm-old"))
        deliver(push(data + mapOf("navKind" to "air", "navMetric" to "pm25"), "warm-new"))
        rule.waitUntil(10_000) { app.handled.any { it.first.getStringExtra("google.message_id") == "warm-new" } }
        assertEquals("서울", selected())
        change { it.afterStart() }
        shows("대구", Tab.AIR)
        metric()
    }

    @Test fun staleTargetsOfferChoiceOrGuidance() {
        val data = seed()
        launch()
        shows("서울", Tab.DAILY)
        change { it.copy(places = listOf(it.places[0], seoul, daejeon, busan)) }
        deliver(push(data, "deleted"))
        visible(WidgetPromptTags.choice(1))
        assertEquals("서울", selected())
        capture("stale-picker")
        rule.onNodeWithText(text(R.string.LOC_CLOSE)).performClick()
        change { it.copy(places = it.places.map { p -> p.copy(disable = true) }) }
        deliver(push(mapOf("cityIndex" to "2"), "legacy"))
        rule.waitUntil(10_000) {
            runCatching { rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).assertIsSelected() }.isSuccess
        }
        rule.onNode(hasText(text(R.string.push_entry_no_place)) and hasAnyAncestor(hasTestTag(PopupTags.POPUP)),
            useUnmergedTree = true).assertIsDisplayed()
        capture("empty-guidance")
        rule.onNodeWithText(text(R.string.LOC_OK)).performClick()
        change { it.copy(places = it.places.mapIndexed { i, p -> if (i == 1) p.copy(disable = false) else p }) }
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).assertIsSelected()
    }

    private fun allowNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            systemUI.grantRuntimePermission(app.packageName, Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun posted(title: String): StatusBarNotification {
        fun matches() = notifications.activeNotifications.filter {
            it.notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() == title
        }
        rule.waitUntil(10_000) { matches().size == 1 }
        return matches().single()
    }

    /** The host smoke driver can perform the gesture in System UI via adb. */
    private fun notificationAction(action: String, fallback: () -> Unit) {
        if (TestRunner.args.getString("notificationShade") == "host") {
            Log.i("TWNotificationSmoke", action)
        } else {
            fallback()
        }
    }

    @Test fun foregroundSystemNotificationDismissAndOpen() {
        val data = seed() + mapOf("navKind" to "air", "navMetric" to "pm25")
        allowNotifications()
        launch()
        shows("서울", Tab.DAILY)
        val ordinary = PushMessage("대구 가상 알림", "대구광역시 동구", data, "dismiss")
        app.receive(ordinary)
        val dismiss = posted(checkNotNull(ordinary.title))
        rule.onNodeWithTag(PopupTags.POPUP).assertDoesNotExist()
        shows("서울", Tab.DAILY)

        notificationAction("dismiss") { notifications.cancel(dismiss.id) }
        rule.waitUntil(10_000) { notifications.activeNotifications.isEmpty() }
        shows("서울", Tab.DAILY)
        rule.onNodeWithTag(PopupTags.POPUP).assertDoesNotExist()

        app.receive(PushMessage(null, null, data, "silent"))
        assertEquals(0, notifications.activeNotifications.size)
        shows("서울", Tab.DAILY)
        rule.onNodeWithTag(PopupTags.POPUP).assertDoesNotExist()

        val flagged = ordinary.copy(title = "대구 가상 대기 알림", data = data + ("notification_foreground" to "true"),
            id = "air-open", deliveryId = "air-open")
        app.receive(flagged)
        val item = posted(checkNotNull(flagged.title))
        val open = item.notification.contentIntent
        shows("서울", Tab.DAILY)
        rule.onNodeWithTag(PopupTags.POPUP).assertDoesNotExist()
        notificationAction("open") {
            open.send()
            notifications.cancel(item.id)
        }
        shows("대구", Tab.AIR)
        rule.waitUntil(10_000) { notifications.activeNotifications.isEmpty() }
        metric()
        capture("daegu-pm25")
        change { it.copy(placeIndex = 1) }
        app.receive(flagged)
        rule.waitUntil(10_000) { notifications.activeNotifications.isEmpty() }
        open.send()
        shows("서울", Tab.AIR)
    }

    @Test fun staleSystemTapOffersPickerWithoutReplayingTheReceipt() {
        val data = seed()
        allowNotifications()
        launch()
        shows("서울", Tab.DAILY)
        change { it.copy(places = listOf(it.places[0], seoul, daejeon, busan)) }
        val stale = PushMessage("Stale synthetic alert", "Synthetic message", data, "stale-system")
        app.receive(stale)
        val open = posted(checkNotNull(stale.title)).notification.contentIntent
        rule.onNodeWithTag(PopupTags.POPUP).assertDoesNotExist()
        open.send()
        visible(WidgetPromptTags.choice(1))
        rule.onNodeWithText(text(R.string.LOC_CLOSE)).performClick()
        open.send()
        shows("서울", Tab.DAILY)
        rule.onNodeWithTag(WidgetPromptTags.choice(1)).assertDoesNotExist()
    }

    @Test fun rainOnlyOpensWeather() {
        val data = seed()
        launch()
        shows("서울", Tab.DAILY)
        allowNotifications()
        app.receive(PushMessage("Rain fixture", "Weather only", data + ("navMetric" to "pm25"), "rain"))
        posted("Rain fixture").notification.contentIntent.send()
        shows("대구", Tab.DAILY)
        visible(ForecastTags.PAGE)
        capture("daegu-weather")
    }

    @Test fun warningUsesTheMatchedSnapshot() {
        val data = seed() + mapOf("navKind" to "warning", "issuer" to "KMA", "areaCode" to "KR2", "tmFc" to "200011070900",
            "tmSeq" to "7", "warnVar" to "2", "warnStress" to "0", "command" to "1",
            "notification_title" to "대구 가상 특보", "notification_body" to "대구광역시 동구")
        launch()
        deliver(push(data, "warning"))
        visible("warning-affected-area")
        visible("warning-issued-at")
        val korean = app.resources.configuration.locales[0].language == "ko"
        rule.onNodeWithTag("warning-status").assertTextContains(if (korean) "현재 발효 여부 미확인" else "Current status unverified")
        rule.onNodeWithTag("warning-affected-area").assertTextContains("대구광역시 동구", substring = true)
        capture("matched-warning")
        recreate()
        visible("warning-affected-area")
        allowNotifications()
        val ended = data + ("endTime" to "200011070945")
        app.receive(PushMessage("대구 가상 특보", "대구광역시 동구", ended, "warning-ended"))
        posted("대구 가상 특보").notification.contentIntent.send()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("warning-status")
            .assertTextContains(if (korean) "종료된 특보" else "Warning ended") }.isSuccess }
        capture("warning-ended")
    }

    @Test fun newerEntriesReplaceOldPromptsAndDetails() {
        val savedLocales = LocaleList.getDefault()
        val krLocales = LocaleList(Locale.KOREA)
        LocaleList.setDefault(krLocales)
        try {
            val data = seed()
            launch()
            shows("서울", Tab.DAILY)
            fun widget() = WidgetOptions.openIntent(app, WidgetOptions.key(daejeon), Kind.FORECAST, WeatherView.DAILY)
            deliver(widget())
            visible(WidgetPromptTags.choice(1))
            deliver(Intent(Intent.ACTION_VIEW, Uri.parse("https://link.todayweather.ai/place/daegu?view=hourly"), app, MainActivity::class.java))
            shows("대구", Tab.HOURLY)
            rule.onNodeWithTag(WidgetPromptTags.choice(1)).assertDoesNotExist()
            deliver(widget())
            visible(WidgetPromptTags.choice(1))
            deliver(push(data, "new-push"))
            shows("대구", Tab.DAILY)
            rule.onNodeWithTag(WidgetPromptTags.choice(1)).assertDoesNotExist()

            fun open(row: MenuRow) {
                LocaleList.setDefault(krLocales)
                rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
                rule.onNodeWithTag(ShellTags.row(row)).performScrollTo().performClick()
                rule.waitUntil(10_000) { rule.onAllNodesWithTag(NationTags.LOADING).fetchSemanticsNodes().isEmpty() }
            }
            open(MenuRow.NATIONAL_WEATHER)
            rule.onNodeWithTag("nation-tomorrow").performClick()
            rule.onNodeWithTag(NationTags.label("대구")).performClick()
            visible("regional-chart-column")
            recreate()
            rule.onNodeWithTag("regional-day-20261108").performScrollTo().assertIsSelected()

            open(MenuRow.NATIONAL_AIR)
            rule.onNodeWithTag(NationTags.tab("pm2.5")).performClick()
            rule.onNodeWithTag(NationTags.label("충남")).performClick()
            visible("regional-air-reading")
            recreate()
            visible("regional-air-reading")
            metric()
            deliver(push(data, "fresh-place"))
            shows("대구", Tab.DAILY)
            rule.onNodeWithTag("regional-air-reading").assertDoesNotExist()
        } finally {
            LocaleList.setDefault(savedLocales)
        }
    }
}
