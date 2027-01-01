package net.wizardfactory.todayweather

import android.graphics.Bitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.NationSource
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.air.AirTags
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.forecast.WeatherTabTags
import net.wizardfactory.todayweather.ui.nation.NationTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

internal object RegionalNavigationFixture {
    val now = java.time.Instant.parse("2026-11-07T14:59:00Z").toEpochMilli()
    fun enabled() = TestRunner.args.getString("regionalNavigation") == "fixture"

    val weather = HttpGet { url, _ ->
        check("/weather/v000903/" in url)
        val name = when {
            "/35.871" in url -> "대구"
            "/36.601" in url -> "홍성"
            else -> "서울"
        }
        val body = Json.parseToJsonElement(asset("kma-seoul")).jsonObject
        val fields = body.toMutableMap()
        fields["name"] = JsonPrimitive(name)
        if (name == "홍성") {
            val stations = (fields.getValue("airInfoList") as JsonArray).map { value ->
                val station = value.jsonObject
                val last = station.getValue("last").jsonObject
                val pollutants = station.getValue("pollutants").jsonObject
                JsonObject(station + mapOf(
                    "last" to JsonObject(last + mapOf("pm25Value" to JsonNull, "pm10Value" to JsonPrimitive(40))),
                    "pollutants" to JsonObject(pollutants - "pm25"),
                ))
            }
            fields["airInfoList"] = JsonArray(stations)
        }
        JsonObject(fields).toString()
    }

    private val nationwide = HttpGet { url, _ ->
        check("/nation/KR" in url)
        asset("nation")
    }

    private val special = HttpGet { url, _ ->
        check(java.net.URI(url).path.endsWith("/kma/special"))
        val body = Json.parseToJsonElement(asset("special")) as JsonArray
        val notice = body.first().jsonObject
        // Keep two recognizably different notices, with one selectable affected area in the second.
        val section = Json.parseToJsonElement(
            """[{"weatherStr":"강풍","levelStr":"주의보","info":[{"location":"대구광역시 동구"}]}]"""
        )
        JsonArray(listOf(notice, JsonObject(notice + mapOf(
            "name" to JsonPrimitive("가상 특보 B"), "situationList" to section,
            "comment" to JsonPrimitive("두 번째 가상 특보"),
        )))).toString()
    }

    fun nation() = NationSource("https://regional.test.invalid", nationHttp = nationwide, specialHttp = special)

    private fun asset(name: String): String = InstrumentationRegistry.getInstrumentation().context.assets
        .open("corpus/inputs/$name.json").bufferedReader().use { it.readText() }
}

@RunWith(AndroidJUnit4::class)
class RegionalNavigationDeviceTest {
    private val rule = createAndroidComposeRule<MainActivity>()
    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule { state ->
        if (!RegionalNavigationFixture.enabled()) state else state.copy(
            places = listOf(Place.currentPositionPlaceholder(), Place(false, false, "서울", "서울특별시 중구", "KR", Location(37.567, 126.978))),
            placeIndex = 1, settings = state.settings.copy(startupPage = "1"), units = UnitSettings.defaults("KR"),
        )
    }).around(rule)

    @Test
    fun nationwideActionsOpenForecastAirAndTheActualWarning() {
        assumeTrue("needs regionalNavigation=fixture with Korean locale", RegionalNavigationFixture.enabled())
        open(MenuRow.NATIONAL_WEATHER)
        rule.onNodeWithTag("nation-tomorrow").performClick().assertIsSelected()
        val jeju = rule.onNodeWithTag(NationTags.label("제주")).fetchSemanticsNode().boundsInRoot
        val firstRow = rule.onNodeWithTag("nation-row-서울").fetchSemanticsNode().boundsInRoot
        org.junit.Assert.assertTrue("Jeju label ends above the list", jeju.bottom <= firstRow.top)
        capture("nation-weather")
        rule.onNodeWithTag(NationTags.label("대구")).performClick()
        visible(ForecastTags.PAGE)
        visible(WeatherTabTags.STAR)
        visible("regional-chart-column")
        rule.onNodeWithTag("regional-chart-column").assertIsSelected()
        capture("forecast-preview")
        visible(ForecastTags.DATED_ROWS, scroll = true)
        visible("regional-day-20261108", scroll = true)
        rule.onNodeWithTag("regional-day-20261108").assertIsSelected()
        capture("forecast-selected-day")
        rule.onNodeWithTag("regional-day-20261108").performClick()
        visible("forecast-reading-details")
        capture("forecast-selected-reading")
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        rule.onNodeWithTag("regional-day-20261108").assertIsSelected()

        open(MenuRow.NATIONAL_AIR)
        rule.onNodeWithTag(NationTags.tab("pm10")).performClick()
        rule.onNodeWithTag(NationTags.tab("pm2.5")).performClick()
        rule.onNodeWithTag(NationTags.label("충남")).performClick()
        visible(AirTags.PAGE)
        visible("regional-air-reading")
        val localMetric = hasText("초미세먼지", substring = true) and hasAnyAncestor(hasTestTag(AirTags.HEADER))
        rule.onNode(localMetric, useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithTag("air-main-value", useUnmergedTree = true).assertTextContains("-", substring = true)
        visible(WeatherTabTags.STAR)
        capture("air-preview")

        open(MenuRow.SPECIAL_WEATHER)
        visible(NationTags.card(1), scroll = true)
        rule.onNodeWithText("대구광역시 동구").performScrollTo().performClick()
        visible("warning-affected-area")
        rule.onNodeWithText("두 번째 가상 특보").assertIsDisplayed()
        capture("warning-detail")
        rule.onNodeWithTag(NationTags.BACK).performClick()
        visible(NationTags.card(1), scroll = true)
    }

    @Test
    fun airReturnsToBothMountedForecasts() {
        assumeTrue("needs regionalNavigation=fixture with Korean locale", RegionalNavigationFixture.enabled())
        val inlineAir = rule.onNodeWithTag("regional-inline-air")
        fun select(tab: Tab) {
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.waitForIdle()
        }
        fun x() = rule.onNode(hasAnyAncestor(hasTestTag(ForecastTags.block(1))) and
            SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange))
            .fetchSemanticsNode().config[SemanticsProperties.HorizontalScrollAxisRange].value()
        fun y() = rule.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange))
            .fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        for (tab in listOf(Tab.HOURLY, Tab.DAILY)) {
            select(tab)
            visible(ForecastTags.PAGE)
            visible("regional-inline-air", scroll = true)
            rule.onNodeWithTag(ForecastTags.block(1)).performScrollTo().performTouchInput { swipeLeft(durationMillis = 100) }
            if (tab == Tab.HOURLY) rule.onNodeWithTag("chart-expander").performScrollTo().performClick()
            inlineAir.performScrollTo()
            val beforeX = x()
            val beforeY = y()
            org.junit.Assert.assertTrue(beforeX > 0 && beforeY > 0)
            inlineAir.performClick()
            visible(AirTags.PAGE)
            rule.onNodeWithTag(AirTags.code("pm25")).performScrollTo().performClick()
            if (tab == Tab.HOURLY) select(tab)
            else rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
            rule.waitForIdle()
            inlineAir.assertIsFocused()
            org.junit.Assert.assertEquals(beforeX, x(), 2f)
            org.junit.Assert.assertEquals(beforeY, y(), 2f)
            capture("c7-return-${tab.name.lowercase()}")
        }
    }

    private fun open(row: MenuRow) {
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.onNodeWithTag(ShellTags.row(row)).performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag(NationTags.LOADING).fetchSemanticsNodes().isEmpty() }
    }

    private fun visible(tag: String, scroll: Boolean = false) {
        rule.waitUntil(10_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().size == 1 }
        val node = rule.onNodeWithTag(tag)
        if (scroll) node.performScrollTo()
        node.assertIsDisplayed()
    }

    private fun capture(name: String) {
        val shot = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val dir = File(rule.activity.getExternalFilesDir(null), "regional-navigation").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { check(shot.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        shot.recycle()
    }
}
