package net.wizardfactory.todayweather

import android.graphics.Bitmap
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.air.AirTags
import net.wizardfactory.todayweather.ui.nation.NationTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

internal fun rankedForecastFixture() = RankedForecastFixture.mode in setOf("warning-first", "air-first", "quiet-hourly", "rain-daily")

internal object RankedForecastFixture {
    const val start = 1_797_307_200L
    const val warning = "서울특별시 대설경보 외 2건"
    const val air = "초미세먼지 매우나쁨"
    const val quiet = "어제보다 -1℃, 흐림"
    const val rain = "15시부터 비"
    const val range = "최고 9℃, 최저 3℃"
    val mode get() = TestRunner.args.getString("rankedForecast")
    val airFirst get() = mode == "air-first"
    val staticRows get() = mode == "quiet-hourly" || mode == "rain-daily"
    val warningRequests = AtomicInteger()

    val weather = HttpGet { url, _ ->
        check("/weather/v000903/" in url || "/v000903/kma/addr/" in url)
        val body = Json.parseToJsonElement(asset("kma-seoul")).jsonObject.toMutableMap()
        val current = body.getValue("current").jsonObject.toMutableMap()
        current["summaryWeather"] = JsonPrimitive("흐림")
        val rows = when (mode) {
            "quiet-hourly", "rain-daily" -> {
                val rainy = mode == "rain-daily"
                current += mapOf(
                    "date" to JsonPrimitive("20261215"), "time" to JsonPrimitive(13), "liveTime" to JsonPrimitive("1300"),
                    "dateObj" to JsonPrimitive("2026.12.15 13:00"), "t1h" to JsonPrimitive(8),
                    "yesterday" to JsonObject(mapOf("t1h" to JsonPrimitive(9))),
                    "sky" to JsonPrimitive(4), "skyIcon" to JsonPrimitive("cloud"), "night" to JsonPrimitive(false),
                    "weather" to JsonPrimitive("흐림"), "sensorytem" to JsonPrimitive(8),
                )
                val mid = body.getValue("midData").jsonObject
                val daily = mid.getValue("dailyData").jsonArray.map { day ->
                    val row = day.jsonObject
                    if (row["fromToday"] != JsonPrimitive(0)) day else JsonObject(row + mapOf(
                        "tmx" to JsonPrimitive(9), "tmn" to JsonPrimitive(3),
                        "skyIcon" to JsonPrimitive(if (rainy) "cloud_rain" else "cloud"),
                        "skyPm" to JsonPrimitive(if (rainy) "cloud_rain" else "cloud"),
                        "wfPm" to JsonPrimitive(if (rainy) "흐리고 비" else "흐림"),
                        "pty" to JsonPrimitive(if (rainy) 1 else 0), "pop" to JsonPrimitive(if (rainy) 60 else 0),
                        "r06" to JsonPrimitive(if (rainy) 1.5 else 0),
                    ))
                }
                body["midData"] = JsonObject(mid + ("dailyData" to JsonArray(daily)))
                val event = if (rainy) Triple(rain, "weather", "rain:start-202612151500") else Triple(quiet, "comparison", "comparison")
                listOf(event, Triple(range, "range", "range"))
            }
            else -> {
                val actions = listOf(Triple(warning, "warning", "warning:snow"), Triple(air, "air", "air:pm25"))
                if (airFirst) actions.reversed() else actions
            }
        }
        for ((key, row) in listOf("summary1st", "summary2nd").zip(rows)) {
            val (text, kind, id) = row
            current[key] = JsonPrimitive(text)
            current[key + "Meta"] = JsonObject(mapOf(
                "kind" to JsonPrimitive(kind), "id" to JsonPrimitive("kr:20261215:$id"),
                "validFrom" to JsonPrimitive(start), "expiresAt" to JsonPrimitive(start + 60),
            ))
        }
        JsonObject(body + ("current" to JsonObject(current))).toString()
    }

    val warnings = HttpGet { url, _ ->
        check(url.endsWith("/v000903/kma/special"))
        warningRequests.incrementAndGet()
        asset("special")
    }

    private fun asset(name: String) = InstrumentationRegistry.getInstrumentation().context.assets
        .open("corpus/inputs/$name.json").bufferedReader().use { it.readText() }
}

@RunWith(AndroidJUnit4::class)
class RankedForecastDeviceTest {
    private val rule = createAndroidComposeRule<MainActivity>()
    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule {
        if (!rankedForecastFixture()) it else {
            val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))
            it.copy(places = listOf(Place.currentPositionPlaceholder(), seoul), placeIndex = 1, units = UnitSettings.defaults("KR"))
        }
    }).around(rule)

    @Test
    fun rankedRowsOnBothTabsOpenWarningsAndAir() {
        assumeTrue("pass rankedForecast=warning-first or air-first", rankedForecastFixture() && !RankedForecastFixture.staticRows)
        val mode = fontMode()
        val first = "forecast-ranked-row-1"
        val second = "forecast-ranked-row-2"
        val warning = if (RankedForecastFixture.airFirst) second else first
        val air = if (RankedForecastFixture.airFirst) first else second
        val order = RankedForecastFixture.mode

        fun checkRows() {
            rule.onNodeWithTag(warning).assertIsDisplayed().assertHasClickAction().assertTextEquals(RankedForecastFixture.warning)
            rule.onNodeWithTag(air).assertIsDisplayed().assertHasClickAction().assertTextEquals(RankedForecastFixture.air)
            val top = rule.onNodeWithTag(first).fetchSemanticsNode().boundsInRoot
            val bottom = rule.onNodeWithTag(second).fetchSemanticsNode().boundsInRoot
            assertTrue("the two rows do not overlap", top.bottom <= bottom.top + 1)
        }

        rule.waitUntil(10_000) { rule.onAllNodesWithTag(second).fetchSemanticsNodes().size == 1 }
        checkRows()
        capture("$mode-$order-hourly")
        val previousRequests = RankedForecastFixture.warningRequests.get()
        rule.onNodeWithTag(warning).performClick()
        rule.waitUntil(10_000) { RankedForecastFixture.warningRequests.get() > previousRequests }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag(NationTags.card(0)).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag(NationTags.card(0)).assertIsDisplayed()
        capture("$mode-$order-warnings")
        rule.onNodeWithTag(NationTags.BACK).performClick()

        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        checkRows()
        capture("$mode-$order-daily")
        rule.onNodeWithTag(air).performClick()
        rule.onNodeWithTag(AirTags.GAUGE).assertIsDisplayed()
        capture("$mode-$order-air")
    }

    @Test
    fun staticForecastFallbackRows() {
        assumeTrue("pass rankedForecast=quiet-hourly or rain-daily", RankedForecastFixture.staticRows)
        val mode = fontMode()
        val rain = RankedForecastFixture.mode == "rain-daily"
        val tab = if (rain) Tab.DAILY else Tab.HOURLY
        rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
        val firstLabel = if (rain) RankedForecastFixture.rain else RankedForecastFixture.quiet
        fun rowLabel(index: Int, text: String) = hasText(text) and hasAnyAncestor(hasTestTag("forecast-ranked-row-$index"))
        val first = rowLabel(1, firstLabel)
        val range = rowLabel(2, RankedForecastFixture.range)
        rule.waitUntil(10_000) { rule.onAllNodes(first, useUnmergedTree = true).fetchSemanticsNodes().size == 1 }
        rule.onNode(first, useUnmergedTree = true).assertIsDisplayed().assertHasNoClickAction()
        rule.onNode(range, useUnmergedTree = true).assertIsDisplayed().assertHasNoClickAction()
        rule.onNodeWithTag("forecast-ranked-row-1", useUnmergedTree = true).assertHasNoClickAction()
        rule.onNodeWithTag("forecast-ranked-row-2", useUnmergedTree = true).assertHasNoClickAction()
        capture("$mode-${RankedForecastFixture.mode}")
    }

    private fun fontMode(): String {
        val large = TestRunner.args.getString("rankedFont") == "large"
        val scale = rule.activity.resources.configuration.fontScale
        if (large) assertTrue("large text is enabled ($scale)", scale >= 1.3f)
        else assertEquals("standard text", 1.0f, scale, 0.01f)
        return if (large) "large" else "standard"
    }

    private fun capture(name: String) {
        rule.waitForIdle()
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val image = checkNotNull(automation.takeScreenshot())
        val folder = File(rule.activity.getExternalFilesDir(null), "ranked-forecast").apply { mkdirs() }
        File(folder, "ranked-$name.png").outputStream().use { check(image.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        image.recycle()
    }
}
