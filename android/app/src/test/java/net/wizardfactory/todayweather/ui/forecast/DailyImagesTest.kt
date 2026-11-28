package net.wizardfactory.todayweather.ui.forecast

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import java.io.File
import java.util.Collections
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.cityRecord
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.chart.DailyChart
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.PageUnits
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.ui.chart.ForecastChartImages
import net.wizardfactory.todayweather.ui.chart.LocalForecastChartImages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #3249: the paths prewarmed for Daily are exactly the images the composed Daily page asks the shared cache for, in each
 * theme, so a Daily entry after the prewarm decodes nothing on the main thread.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h2600dp-xhdpi")
class DailyImagesTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val inputs = File(project, "../core-domain/src/test/resources/corpus/inputs")
    private val units = PageUnits("C", "m/s", "hPa", "km", "mm", "airkorea")
    private val metrics = ChartMetrics(384.0, 832.0)

    @Test fun seoulPathsMatchTheComposedDailyPageInEveryTheme() =
        Theme.entries.forEach { assertPathsMatch("kma-seoul", it) }

    @Test fun londonPathsMatchTheComposedDailyPage() = listOf(Theme.LIGHT, Theme.DARK).forEach { assertPathsMatch("vc-london", it) }

    @Test fun aThemeChangePrewarmsTheOtherFolders() {
        lateinit var texts: ChartTexts
        rule.setContent { texts = forecastTexts(LocalContext.current) }
        rule.waitForIdle()
        val paths = Theme.entries.associateWith { dailyImagePaths(city("kma-seoul"), metrics, texts, units, it, fahrenheit = false) }
        for ((theme, set) in paths) {
            assertTrue("$theme has paths", set.isNotEmpty())
            assertTrue("$theme reads its own folders: $set",
                set.all { it.startsWith(theme.icons + "/") || it.startsWith(theme.weather + "/") || it == DARK_SKY_IMAGE })
        }
        assertTrue("the dark theme names other icons than the light one", paths[Theme.DARK] != paths[Theme.LIGHT])
    }

    private fun assertPathsMatch(place: String, theme: Theme) {
        val record = city(place)
        val icon = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val loads = Collections.synchronizedSet(LinkedHashSet<String>())
        val images = ForecastChartImages(maxBytes = 16 * 1024 * 1024) { path -> loads += path; icon }
        lateinit var texts: ChartTexts
        val activity = rule.activity
        rule.runOnUiThread {
            activity.setContent {
                texts = forecastTexts(LocalContext.current)
                val scope = ForecastScope(ForecastType.MID, metrics, fahrenheit = false, photoTheme = theme == Theme.PHOTO,
                    YesterdayText(texts["LOC_SAME_AS_YESTERDAY"], texts["LOC_THAN_YESTERDAY"]), expandShortChart = null)
                scope.open(record, 1, hasPush = false)
                val content = WeatherPageContent(ForecastType.MID, ForecastPage(scope, units, texts), metrics, null,
                    DailyChart.build(scope.chartPlace!!, metrics, texts, "mm"))
                CompositionLocalProvider(LocalForecastChartImages provides images) {
                    Box(Modifier.size(384.dp, 2600.dp)) {
                        WeatherPage(content, theme, photo = null, photoGradient = false, expanded = false, onToggleExpanded = {},
                            onPrevious = {}, onNext = {}, onAction = {})
                    }
                }
            }
        }
        rule.waitForIdle()
        val expected = dailyImagePaths(record, metrics, texts, units, theme, fahrenheit = false)
        assertTrue("$place/$theme: the page loads images", loads.isNotEmpty())
        assertEquals("$place/$theme", loads.toSet(), expected)
    }

    private fun city(place: String): JsonObject {
        val converted = WeatherConverter.convert(Json.parseToJsonElement(File(inputs, "$place.json").readText()))!!
        val saved = if (place == "kma-seoul") Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))
        else Place(false, false, "런던", "영국 런던", "GB", Location(51.51, -0.13))
        return cityRecord(saved, WeatherEntry(WeatherRepository.merge(null, converted), 0))
    }
}
