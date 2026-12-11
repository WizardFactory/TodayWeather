package net.wizardfactory.todayweather

import android.graphics.Rect
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.chart.EXPANDER_TAG
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import java.io.File

/**
 * The Play Store screens (#3122) from the actual app and live read-only data, with Seoul saved: hourly weather with
 * yesterday's comparison, the expanded hourly details, daily forecasts and air quality ([store]), then the home-screen
 * widgets ([widgets]). Run by
 * `android/tools/store/capture.sh` with `manual` `true`, `weather` `production`, `ads` `off` and `region` (the units a
 * new install of that region gets); the app language is set by the script. Same safety as the manual walk: push
 * intercepted, no token, analytics off and asserted at each capture.
 */
class StoreCaptureTest {
    val rule = createAndroidComposeRule<MainActivity>()
    private val locale get() = TestRunner.args.getString("storeLocale")
    private val fixture get() = TestRunner.args.getString("weather") == "store-fixture"
    private val region get() = TestRunner.args.getString("region") ?: "KR"
    private val city get() = if (fixture) checkNotNull(TestRunner.args.getString("storeCity")) else "서울"
    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule {
        val place = Place(false, false, city, if (fixture) city else "대한민국 서울특별시 중구", "KR", Location(37.56, 126.98))
        it.copy(places = listOf(Place.currentPositionPlaceholder(), place), placeIndex = 1,
            units = UnitSettings.defaults(region))
    }).around(rule)
    private val walk get() = ManualWalk(rule)

    @Before fun ready() {
        assumeTrue(TestRunner.args.getString("manual") == "true" &&
            (fixture || TestRunner.args.getString("weather") == "production") && adsOff())
        rule.waitUntil(30_000) { walk.app.appState.current() != null }
        walk.tab(Tab.DAILY); walk.tab(Tab.HOURLY); walk.tap(ShellTags.tab(Tab.HOURLY)); walk.weather()
        if (fixture) assertLocalizedTabs()
    }

    private fun saveObservation(file: String, data: JSONObject) {
        val dir = File(rule.activity.getExternalFilesDir(null), "manual").apply { mkdirs() }
        File(dir, file).writeText(data.toString(2))
    }

    private fun assertLocalizedTabs() {
        val requested = java.util.Locale.forLanguageTag(checkNotNull(locale))
        assertEquals(requested.language, rule.activity.resources.configuration.locales[0].language)
        assertEquals(region, AppLocale.deviceRegion())
        val config = android.content.res.Configuration(rule.activity.resources.configuration)
        config.setLocale(java.util.Locale.ENGLISH)
        val english = rule.activity.createConfigurationContext(config).resources
        val tabs = mapOf(Tab.LOCATIONS to R.string.saved_locations,
            Tab.HOURLY to R.string.LOC_HOURLY_FORECAST, Tab.DAILY to R.string.LOC_DAILY_FORECAST)
        assertTrue("native tab labels must not all fall back to English",
            requested.language == "en" || tabs.values.any { rule.activity.getString(it) != english.getString(it) })
        tabs.forEach { (tab, id) ->
            rule.onNodeWithTag(ShellTags.tab(tab)).assert(hasContentDescription(rule.activity.getString(id)))
        }
        val air = rule.onNodeWithTag(ShellTags.tab(Tab.AIR))
        if (region == "KR") air.assertExists() else air.assertDoesNotExist()
        val visible = Tab.entries.filter { rule.onNodeWithTag(ShellTags.tab(it)).isDisplayed() }
        val state = checkNotNull(walk.app.appState.current())
        val savedCity = state.places[state.placeIndex].name
        assertEquals(city, savedCity)
        saveObservation("store-shell-observation.json",
            JSONObject().put("tabs", JSONArray(visible.map { it.state })).put("city", savedCity))
    }

    /**
     * The fifth Play image: the app's home-screen widgets on the launcher, following Seoul with the weather the app has
     * just loaded. Each widget is pinned through the launcher's own confirmation (`requestPinAppWidget`, then its add
     * button), so the screen shows real placed widgets; the capture script uninstalls the app afterwards, which removes
     * them.
     */
    @Test fun widgets() {
        val manager = android.appwidget.AppWidgetManager.getInstance(walk.app)
        assertTrue("the launcher can pin widgets", manager.isRequestPinAppWidgetSupported)
        val receivers = listOf(net.wizardfactory.todayweather.widget.ForecastReceiver::class.java,
            net.wizardfactory.todayweather.widget.ClockReceiver::class.java,
            net.wizardfactory.todayweather.widget.CurrentReceiver::class.java,
            net.wizardfactory.todayweather.widget.AirReceiver::class.java)
        val confirmations = JSONArray()
        val pinObservation = JSONObject().put("confirmed", confirmations)
        if (fixture && locale == "es-ES") {
            val forecast = android.content.ComponentName(walk.app, receivers.first())
            val before = manager.getAppWidgetIds(forecast).toSet()
            rule.runOnUiThread { check(manager.requestPinAppWidget(forecast, null, null)) }
            val label = walk.storeLauncherPin("es-ES", cancel = true)
            val after = manager.getAppWidgetIds(forecast).toSet()
            assertEquals("Cancelar must leave the forecast widget placement unchanged", before, after)
            pinObservation.put("cancelled", JSONObject().put("label", label)
                .put("before", JSONArray(before.toList())).put("after", JSONArray(after.toList())))
        }
        for (receiver in receivers) {
            rule.runOnUiThread { manager.requestPinAppWidget(android.content.ComponentName(walk.app, receiver), null, null) }
            if (fixture) {
                val label = walk.storeLauncherPin(checkNotNull(locale))
                confirmations.put(JSONObject().put("provider", receiver.simpleName).put("label", label))
            } else walk.launcherAdd()
        }
        for (receiver in receivers) {
            assertTrue("${receiver.simpleName} is placed",
                manager.getAppWidgetIds(android.content.ComponentName(walk.app, receiver)).size == 1)
        }
        if (fixture) saveObservation("store-launcher-pin-observation.json", pinObservation)
        // Home twice: the first returns to the page of the last placed widget, the second to the first page. The launcher
        // puts the two wide widgets on the next page and the current and air widgets on the one after it.
        repeat(2) {
            walk.automation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME)
            Thread.sleep(2500)
        }
        val size = walk.app.resources.displayMetrics
        fun swipePage(left: Boolean) {
            val leftX = size.widthPixels / 6
            val rightX = size.widthPixels * 5 / 6
            val from = if (left) rightX else leftX
            val to = if (left) leftX else rightX
            // Read to the end so the shell gesture has completed before querying the workspace.
            android.os.ParcelFileDescriptor.AutoCloseInputStream(walk.automation.executeShellCommand(
                "input swipe $from ${size.heightPixels / 2} $to ${size.heightPixels / 2} 300")
            ).use { it.readBytes() }
            Thread.sleep(if (fixture) 1500 else 3000)
        }
        if (!fixture) {
            swipePage(left = true)
            walk.capture("store-05-widgets", system = true)
            swipePage(left = true)
            walk.capture("store-06-widgets", system = true)
            return
        }

        walk.automation.serviceInfo = walk.automation.serviceInfo.apply {
            flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        }
        val temperature = checkNotNull(TestRunner.args.getString("storeTemperature"))
        val airIndex = checkNotNull(TestRunner.args.getString("storeAirIndex"))
        val pages = JSONObject()
        var lastText = emptyList<String>()
        // Pin confirmation can leave the launcher on different pages on consecutive boots.
        // Look in both directions and record each page by its visible widgets.
        val moves = listOf(null, true, true, true, false, false, false, false)
        for (move in moves) {
            move?.let(::swipePage)
            val deadline = SystemClock.elapsedRealtime() + 5_000
            while (SystemClock.elapsedRealtime() < deadline) {
                val nodes = visibleLauncherNodes()
                lastText = nodes.map { it.text }
                val wide = widgetPage(nodes, temperature, temperature, widePage = true)
                val details = widgetPage(nodes, temperature, airIndex, widePage = false)
                if (wide != null && !pages.has("05-widgets")) {
                    pages.put("05-widgets", wide)
                    walk.capture("store-05-widgets", system = true)
                } else if (details != null && !pages.has("06-widgets")) {
                    pages.put("06-widgets", details)
                    walk.capture("store-06-widgets", system = true)
                }
                if (pages.length() == 2) {
                    saveObservation("store-widget-observation.json", pages)
                    return
                }
                if (wide != null || details != null) break
                Thread.sleep(500)
            }
        }
        error("Missing $city widget page. Observed: $pages; last visible text: $lastText")
    }

    private data class VisibleNode(val text: String, val bounds: Rect, val clock: Boolean)

    private fun visibleLauncherNodes(): List<VisibleNode> {
        val root = walk.automation.rootInActiveWindow ?: return emptyList()
        if (root.packageName?.toString()?.contains("launcher") != true) return emptyList()
        val screen = Rect().also(root::getBoundsInScreen)
        return buildList {
            fun visit(node: AccessibilityNodeInfo) {
                val bounds = Rect().also(node::getBoundsInScreen)
                if (node.isVisibleToUser && Rect.intersects(bounds, screen)) {
                    val text = node.text?.toString()?.trim().orEmpty()
                    val clock = node.className?.toString() == "android.widget.TextClock" ||
                        node.viewIdResourceName?.endsWith(":id/widget_clock_time") == true
                    if (text.isNotEmpty() || clock) add(VisibleNode(text, bounds, clock))
                }
                for (i in 0 until node.childCount) node.getChild(i)?.let(::visit)
            }
            visit(root)
        }
    }

    private fun widgetPage(nodes: List<VisibleNode>, firstValue: String, secondValue: String, widePage: Boolean): JSONArray? {
        val axis: (Rect) -> Int = if (widePage) { b -> b.top } else { b -> b.left }
        val cities = nodes.filter { it.text == city }.distinctBy { it.bounds }.sortedBy { axis(it.bounds) }
        if (cities.size != 2 || axis(cities[1].bounds) - axis(cities[0].bounds) <= 100) return null

        val boundary = axis(cities[1].bounds) - 12
        val (first, second) = nodes.partition { axis(it.bounds) < boundary }
        val expectedPage = if (widePage) second.any { it.clock } && first.none { it.clock }
            else second.any { it.text == "PM2.5" } && second.any { it.text == "PM10" } && first.none { it.clock }
        if (!expectedPage) return null
        val firstReading = first.firstOrNull { it.text == firstValue } ?: return null
        val secondReading = second.firstOrNull { it.text == secondValue } ?: return null

        fun observed(role: String, name: VisibleNode, reading: VisibleNode) =
            JSONObject().put("widget", role).put("city", name.text).put("reading", reading.text)
        return JSONArray()
            .put(observed(if (widePage) "forecast" else "current", cities[0], firstReading))
            .put(observed(if (widePage) "clock" else "air", cities[1], secondReading))
    }

    @Test fun store() {
        Thread.sleep(1500)
        walk.capture("store-01-compare")
        rule.onNodeWithTag(EXPANDER_TAG).performScrollTo().performClick()
        rule.waitForIdle()
        walk.capture("store-02-hourly")
        walk.tab(Tab.DAILY)
        Thread.sleep(1000)
        walk.capture("store-03-daily")
        if (!fixture || region == "KR") {
            walk.tab(Tab.AIR)
        } else {
            walk.tab(Tab.HOURLY)
            rule.onNodeWithTag("forecast-summary-air").performScrollTo().performClick()
            rule.onNodeWithTag("regional-air-details", useUnmergedTree = true).assertExists()
        }
        Thread.sleep(1500)
        walk.capture("store-04-air")
    }
}
