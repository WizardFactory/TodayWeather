package net.wizardfactory.todayweather.ui.chart

import android.content.Context
import android.content.res.Configuration
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.test.core.app.ApplicationProvider
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.ui.forecast.ForecastCharts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * AND-HOURLY-KO-01..03 (#2613): the hourly chart's localized hour labels as the forecast page draws them. The page
 * measures in the window's density (the app's LocalDensity, with the system's non-linear font scale) and draws the chart
 * inside `Zoomed`, a linear zoom by the font scale. For each locale, font scale and window width every label is one
 * complete line inside the chart, neighbours are at least [MIN_GAP_DP] (zoomed dp) apart, and at the opening scroll no
 * label is cut by the edges of the visible chart.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "420dpi")
class HourLabelFitTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val core = File(project, "../core-domain/src/test/resources")
    private val images by lazy { ForecastChartImages(context) }

    private fun place(name: String): JsonObject = File(core, "corpus/conversion/$name.json").readText()
        .let { Json.parseToJsonElement(it).jsonObject }
        .let { case -> WeatherConverter.convert(Json.parseToJsonElement(File(core, "corpus/" + (case["inputFile"] as JsonPrimitive).content).readText()))!! }

    /** The window's density at [scale], as the app's LocalDensity has it (API 34: non-linear font scaling). */
    private fun windowDensity(scale: Float): Density {
        val config = Configuration(context.resources.configuration).apply {
            fontScale = scale
            densityDpi = 420
        }
        return Density(context.createConfigurationContext(config))
    }

    @Test
    fun hourLabelsAreCompleteSeparatedAndWholeAtTheOpeningScroll() {
        val resolver = createFontFamilyResolver(context)
        val failures = mutableListOf<String>()
        val places = listOf("kma-seoul", "vc-london").associateWith(::place)
        // 12- and 24-hour regional conventions, and it-IT, which falls back to the international format.
        val tags = listOf("ko-KR", "en-US", "en-CA", "en-AU", "en-GB", "es-CO", "es-MX", "es-ES", "ja-JP", "de-DE", "fr-FR",
            "pt-BR", "it-IT")
        for (tag in tags) {
            val texts = ChartTexts(emptyMap(), DeviceWeatherFormats(listOf(tag)))
            for ((name, place) in places) for (scale in SCALES) for ((width, sides) in WINDOWS) {
                val case = "$tag $name ${scale}x ${"%.1f".format(width)}dp" + if (sides > 0) " sides ${sides}dp" else ""
                val window = windowDensity(scale)
                val zoomed = Density(window.density * window.fontScale, 1f)
                val metrics = ChartMetrics(width, 914.0)
                // As WeatherTab: the fit of the window, then the chart.
                val fit = hourLabelFit(window, resolver, LayoutDirection.Ltr, width, sides)
                val chart = ForecastCharts().hourly(place, metrics, texts, "mm", "m/s", fit)!!
                // As HourlyChartView inside Zoomed.
                val prepared = PreparedChartCache().hourly(chart, false, ChartColors.LIGHT, zoomed, LayoutDirection.Ltr, resolver, images)
                val px = zoomed.density
                val labels = prepared.hourLabels
                assertEquals(case, chart.hourLabels.size, labels.size)
                labels.forEachIndexed { i, label ->
                    val text = chart.hourLabels[i]
                    val layout = label.layout
                    assertEquals("$case label $i", text, layout.layoutInput.text.text)
                    if (layout.lineCount != 1 || layout.getLineEnd(0) != text.length || layout.hasVisualOverflow) {
                        failures += "$case: $text is not one complete line"
                    }
                    if (label.topLeft.x < -0.5f || label.topLeft.x + layout.size.width > chart.width * px + 0.5f) {
                        failures += "$case: $text is outside the chart"
                    }
                }
                val gap = labels.zipWithNext { a, b -> b.topLeft.x - (a.topLeft.x + a.layout.size.width) }.min() / px
                if (gap < MIN_GAP_DP - 0.01f) failures += "$case: gap ${"%.1f".format(gap)} dp"
                // The visible chart: the window's width between the side insets in device pixels, from the opening scroll.
                val start = scrollPixels(chart.openingOffset, px).toFloat()
                val end = start + ((width - sides) * window.density).toFloat()
                labels.forEachIndexed { i, label ->
                    val left = label.topLeft.x
                    val right = left + label.layout.size.width
                    if (left < end - 0.5f && right > start + 0.5f && (left < start - 0.5f || right > end + 0.5f)) {
                        failures += "$case: ${chart.hourLabels[i]} is cut by the edge of the visible chart"
                    }
                }
                val widest = labels.maxOf { it.layout.size.width } / px
                // At the default text size, a phone whose labels already fit keeps the screen's seven columns.
                if (scale == 1f && width <= 420.0 && sides == 0.0 && widest + MIN_GAP_DP <= metrics.columnWidth && chart.columnWidth != metrics.columnWidth) {
                    failures += "$case: widened to ${chart.columnWidth} dp though the labels fit ${metrics.columnWidth} dp"
                }
                if (name == "kma-seoul") {
                    println("$case column=${"%.1f".format(chart.columnWidth)}dp widest=${"%.1f".format(widest)}dp " +
                        "visibleColumns=${"%.2f".format((width - sides) / scale / chart.columnWidth)} minGap=${"%.1f".format(gap)}dp")
                }
            }
        }
        assertTrue("${failures.size} failures:\n" + failures.joinToString("\n"), failures.isEmpty())
    }

    private companion object {
        /** Pixel 8: 1080 px at 420 dpi. */
        const val PIXEL_8_WIDTH_DP = 1080 / 2.625
        /**
         * Window width and side insets in dp: a narrow phone, Pixel 8, a split or unfolded window, a tablet in landscape,
         * and a phone in landscape with a 48 dp camera cutout and navigation bar at its sides.
         */
        val WINDOWS = listOf(360.0 to 0.0, PIXEL_8_WIDTH_DP to 0.0, 640.0 to 0.0, 1280.0 to 0.0, 832.0 to 48.0)
        val SCALES = listOf(0.85f, 1f, 1.3f)
        /** The Web chart keeps a quarter rem (4 CSS px at the default text size) beside its widest hour label. */
        const val MIN_GAP_DP = 4f
    }
}
