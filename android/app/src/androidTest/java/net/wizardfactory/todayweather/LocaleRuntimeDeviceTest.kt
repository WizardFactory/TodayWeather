package net.wizardfactory.todayweather

import android.appwidget.AppWidgetHostView
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.createAndroidComposeRule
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
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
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
        val tags = listOf("ko-KR", "en-US", "ja-JP", "de-AT", "pt-BR", "es-MX", "it-CH", "zh-TW", "fr-CA")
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
        for (locale in tags) {
            rule.runOnIdle { tag.value = locale }
            val air = rule.onNodeWithTag(ShellTags.tab(Tab.AIR))
            if (locale == "ko-KR") air.assertExists() else air.assertDoesNotExist()
            val hourly = rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
            val bounds = hourly.fetchSemanticsNode().boundsInRoot
            report += "$locale: region=${AppLanguage.detectRegion(listOf(locale))}, hourly hit bounds=${bounds.width}×${bounds.height} px"
        }
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.onNodeWithText("Carte des vents ↗").assertExists()
        rule.onNodeWithText("Alertes météo officielles ↗").assertExists()
        report("localized-tabs", report.joinToString("; "))
    }

    @OptIn(ExperimentalGlanceRemoteViewsApi::class)
    @Test
    fun frenchWidgetKeepsTheWholeTodayLabelAt130DpAndLargeText() {
        val config = Configuration(rule.activity.resources.configuration).apply { fontScale = 1.3f }
        val localized = AppLocale.wrap(rule.activity.createConfigurationContext(config), listOf("fr-CA"))
        val weather = Json.parseToJsonElement("""
            {"currentWeather":{"t1h":19},"dayChart":[{"values":[
                {"date":"20260416","fromToday":0,"tmn":7,"tmx":19,"skyIcon":"sunny"},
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
            val layout = today.layout
            assertTrue(layout.lineCount in 1..2)
            assertTrue(layout.height <= today.height)
            assertEquals(today.text.length, layout.getLineEnd(layout.lineCount - 1))
            repeat(layout.lineCount) { assertEquals(0, layout.getEllipsisCount(it)) }
            report("localized-widget", "fr-CA, 130×100 dp, fontScale=${config.fontScale}, today label=${today.width} px, lines=${layout.lineCount}")
        }
    }

    private fun report(key: String, value: String) {
        InstrumentationRegistry.getInstrumentation().sendStatus(0, Bundle().apply { putString(key, value) })
    }
}
