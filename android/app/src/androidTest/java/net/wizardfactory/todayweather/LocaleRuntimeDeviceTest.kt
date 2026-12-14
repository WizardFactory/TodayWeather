package net.wizardfactory.todayweather

import android.appwidget.AppWidgetHostView
import android.content.res.Configuration
import android.os.LocaleList
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.core.view.descendants
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.GlanceRemoteViews
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.roundToInt
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.SvgGroup
import net.wizardfactory.todayweather.core.domain.chart.SvgText
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.chart.ForecastChartImages
import net.wizardfactory.todayweather.ui.forecast.ForecastCharts
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.forecast.rememberWeatherTab
import net.wizardfactory.todayweather.ui.shell.ShellColors
import net.wizardfactory.todayweather.ui.shell.ShellState
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.shell.TodayWeatherShell
import net.wizardfactory.todayweather.widget.Display
import net.wizardfactory.todayweather.widget.Kind
import net.wizardfactory.todayweather.widget.Panel
import net.wizardfactory.todayweather.widget.WidgetReadings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LocaleRuntimeDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun sevenCatalogsRenderTabsFromTheDeviceRegionWhileViewingParis() {
        val tag = mutableStateOf("ko-KR")
        val tabs = listOf(
            Triple("ko-KR", "시간별날씨", "일별날씨"),
            Triple("en-US", "Hourly", "Daily"),
            Triple("ja-JP", "時間ごとの天気", "日ごとの天気"),
            Triple("de-AT", "Stündlich", "Täglich"),
            Triple("pt-BR", "Por hora", "Por dia"),
            Triple("es-MX", "Por hora", "Por día"),
            Triple("it-CH", "Hourly", "Daily"),
            Triple("zh-TW", "Hourly", "Daily"),
            Triple("fr-CA", "Par heure", "Par jour"),
        )
        rule.setContent {
            val config = Configuration(rule.activity.resources.configuration).apply { fontScale = 1.3f }
            val localized = AppLocale.wrap(rule.activity.createConfigurationContext(config), listOf(tag.value))
            CompositionLocalProvider(LocalContext provides localized, LocalResources provides localized.resources,
                LocalConfiguration provides localized.resources.configuration) {
                TodayWeatherShell(ShellState(Theme.LIGHT, AppLanguage.detectRegion(listOf(tag.value)), Tab.HOURLY,
                    "Paris", viewedCountry = "FR"), onRefresh = {}, onMenuRow = {}, onExit = {})
            }
        }
        val report = mutableListOf<String>()
        for ((locale, hourlyLabel, dailyLabel) in tabs) {
            rule.runOnIdle { tag.value = locale }
            val air = rule.onNodeWithTag(ShellTags.tab(Tab.AIR))
            if (locale == "ko-KR") air.assertExists() else air.assertDoesNotExist()
            val hourly = rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
            hourly.assert(hasContentDescription(hourlyLabel))
            rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assert(hasContentDescription(dailyLabel))
            val bounds = hourly.fetchSemanticsNode().boundsInRoot
            report += "$locale: $hourlyLabel/$dailyLabel, region=${AppLanguage.detectRegion(listOf(locale))}, hourly hit bounds=${bounds.width}×${bounds.height} px"
        }
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.onNodeWithText("Carte des vents ↗").assertExists()
        rule.onNodeWithText("Alertes météo officielles ↗").assertExists()
        report("localized-tabs", report.joinToString("; "))
    }

    @Test
    fun germanAndFrenchForecastPagesAndDailyChartUseDeviceDatesAndDecimals() {
        val raw = InstrumentationRegistry.getInstrumentation().context.assets.open("corpus/inputs/kma-seoul.json")
            .bufferedReader().use { Json.parseToJsonElement(it.readText()) }
        val converted = checkNotNull(WeatherConverter.convert(raw))
        val current = converted.getValue("currentWeather").jsonObject
        val weather = JsonObject(converted + ("currentWeather" to JsonObject(current + ("rn1" to JsonPrimitive(0.5)))))
        val chartWeather = Json.parseToJsonElement("""
            {"dayChart":[{"values":[{"date":"20261108","fromToday":0,"dayOfWeek":0,"tmn":7,"tmx":17,"rn1":0.5}]}]}
        """).jsonObject
        val place = Place(false, false, "Seoul", country = "KR")
        val entries = mapOf(WeatherRepository.key(place) to WeatherEntry(weather, System.currentTimeMillis()))
        val tag = mutableStateOf("de-DE")
        val tab = mutableStateOf(Tab.HOURLY)
        val original = LocaleList.getDefault()
        val charts = ForecastCharts()

        try {
            rule.runOnUiThread { LocaleList.setDefault(LocaleList.forLanguageTags(tag.value)) }
            rule.setContent {
                val localized = AppLocale.wrap(rule.activity, listOf(tag.value))
                val state = AppState(places = listOf(place), placeIndex = 0, units = UnitSettings.defaults(AppLocale.deviceRegion()))
                CompositionLocalProvider(LocalContext provides localized, LocalResources provides localized.resources,
                    LocalConfiguration provides localized.resources.configuration) {
                    val texts = forecastTexts(localized)
                    val host = WeatherTabHost(texts, PhotoLoader(localized), {}, {}, {}, {})
                    val page = rememberWeatherTab(tab.value, state, entries, emptySet(), Theme.LIGHT, host, charts,
                        ForecastChartImages(localized))
                    Box(Modifier.fillMaxSize()) { page.page(this, ShellColors.of(Theme.LIGHT, tab.value)) }
                }
            }

            val measurements = mutableListOf<String>()
            for ((locale, precipitation, dateText) in listOf(
                Triple("de-DE", "Stündlicher Niederschlag 0,5", "8.11"),
                Triple("fr-FR", "Précipitations horaires 0,5", "08/11"),
            )) {
                rule.runOnIdle {
                    LocaleList.setDefault(LocaleList.forLanguageTags(locale))
                    tag.value = locale
                    tab.value = Tab.HOURLY
                }
                rule.onNodeWithText(precipitation, substring = true).assertExists()
                rule.runOnIdle { tab.value = Tab.DAILY }
                assertTrue(rule.onAllNodesWithText(dateText, substring = true).fetchSemanticsNodes().isNotEmpty())
                val date = rule.runOnIdle {
                    val localized = AppLocale.wrap(rule.activity)
                    val model = charts.daily(chartWeather, ChartMetrics(360.0, 640.0), forecastTexts(localized), "mm")!!
                    val rows = model.chart.children.filterIsInstance<SvgGroup>().flatMap { it.children }.filterIsInstance<SvgText>()
                    assertTrue(rows.any { it.text == "0,5" && it.tspan?.text == "mm" })
                    model.dates.single()
                }
                assertTrue("$locale chart date: $date", date.contains(dateText))
                measurements += "$locale: date=$date, precipitation=0,5 mm"
            }
            report("localized-forecast", measurements.joinToString("; "))
        } finally {
            rule.runOnUiThread { LocaleList.setDefault(original) }
        }
    }

    @OptIn(ExperimentalGlanceRemoteViewsApi::class)
    @Test
    fun frenchWidgetKeepsTheWholeTodayLabelAt130DpAndLargeText() {
        val config = Configuration(rule.activity.resources.configuration).apply { fontScale = 1.3f }
        val localized = AppLocale.wrap(rule.activity.createConfigurationContext(config), listOf("fr-CA"))
        val weather = Json.parseToJsonElement("""
            {"currentWeather":{"t1h":19},"dayChart":[{"values":[
                {"date":"20260416","fromToday":0,"tmn":7.5,"tmx":19.5,"skyIcon":"sunny"},
                {"date":"20260417","fromToday":1,"tmn":8,"tmx":20,"skyIcon":"sunny"}
            ]}]}
        """).jsonObject
        val readings = WidgetReadings(weather, "C", YesterdayText("", ""), DeviceWeatherFormats(listOf("fr-CA")))
        val remote = runBlocking {
            withTimeout(15_000) {
                GlanceRemoteViews().compose(localized, DpSize(130.dp, 100.dp)) {
                    Panel(localized, Kind.FORECAST, Display("paris", "Paris", daily = true, readings = readings, shortTime = "9 h"))
                }.remoteViews
            }
        }
        rule.runOnUiThread {
            val host = AppWidgetHostView(localized).apply { setPadding(0, 0, 0, 0) }
            host.addView(remote.apply(localized, host), ViewGroup.LayoutParams(-1, -1))
            val density = localized.resources.displayMetrics.density
            val width = (130 * density).roundToInt()
            val height = (100 * density).roundToInt()
            host.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
            host.layout(0, 0, width, height)
            val today = host.descendants.filterIsInstance<TextView>().single { it.text.toString() == "Aujourd’hui" }
            val values = host.descendants.filterIsInstance<TextView>().map { it.text.toString() }.toList()
            assertTrue(values.toString(), values.any { it.contains("19,5") })
            val layout = today.layout
            assertTrue(layout.lineCount in 1..2)
            assertTrue(layout.height <= today.height)
            assertEquals(today.text.length, layout.getLineEnd(layout.lineCount - 1))
            repeat(layout.lineCount) { assertEquals(0, layout.getEllipsisCount(it)) }
            report("localized-widget", "fr-CA, 130×100 dp, fontScale=${config.fontScale}, today label=${today.width} px, lines=${layout.lineCount}")
        }
    }

    private fun report(key: String, value: String) {
        // Zero is reserved for JUnit's result status, which the release runner counts.
        InstrumentationRegistry.getInstrumentation().sendStatus(2, Bundle().apply { putString(key, value) })
    }
}
