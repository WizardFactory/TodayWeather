package net.wizardfactory.todayweather.ui.chart

import android.content.Context
import android.content.res.Configuration
import androidx.compose.ui.text.TextMeasurer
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * AND-HOURLY-KO-01 (#2613): every localized hour label of the hourly chart is drawn in full, with at least
 * [MIN_GAP_DP] between neighbours, at the Pixel 8 width (1080 px at 420 dpi) and a narrow 360 dp phone, at font
 * scales 1.0 and 1.3, and none is cut by the screen edges at the opening scroll. The labels are measured by the same
 * prepare step that draws them.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "420dpi")
class HourLabelFitTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val core = File(project, "../core-domain/src/test/resources")

    private fun place(): JsonObject = File(core, "corpus/conversion/kma-seoul.json").readText()
        .let { Json.parseToJsonElement(it).jsonObject }
        .let { case -> WeatherConverter.convert(Json.parseToJsonElement(File(core, "corpus/" + (case["inputFile"] as JsonPrimitive).content).readText()))!! }

    private fun density(scale: Float): Density {
        val config = Configuration(context.resources.configuration).apply {
            fontScale = scale
            densityDpi = 420
        }
        return Density(context.createConfigurationContext(config))
    }

    @Test
    fun localizedHourLabelsAreCompleteAndSeparated() {
        val place = place()
        val resolver = createFontFamilyResolver(context)
        val failures = mutableListOf<String>()
        // en-US and en-GB: the same language where the device's regional convention switches 12- and 24-hour labels.
        val expected = mapOf(
            "ko-KR" to "오후 9시", "en-US" to "9 PM", "en-GB" to "21", "ja-JP" to "21時",
            "de-DE" to "21 Uhr", "es-ES" to "21", "fr-FR" to "21 h", "pt-BR" to "21",
        )
        for ((tag, ninePm) in expected) {
            val texts = ChartTexts(emptyMap(), DeviceWeatherFormats(listOf(tag)))
            assertEquals("$tag keeps its own hour convention", ninePm, texts.hour("21").normalizeSpaces())
            for (scale in listOf(1f, 1.3f)) {
                val density = density(scale)
                for (width in listOf(PIXEL_8_WIDTH_DP, NARROW_WIDTH_DP)) {
                    val case = "$tag ${scale}x ${"%.1f".format(width)}dp"
                    val measurer = TextMeasurer(resolver, density, LayoutDirection.Ltr)
                    val chart = ForecastCharts().hourly(place, ChartMetrics(width, 914.0), texts, "mm", "m/s", measurer)!!
                    val prepared = PreparedChartCache().hourly(chart, false, ChartColors.LIGHT, density, LayoutDirection.Ltr,
                        resolver, ForecastChartImages(context))
                    val d = density.density
                    val labels = prepared.hourLabels
                    assertEquals(case, chart.hourLabels.size, labels.size)
                    assertTrue(case, labels.size >= 8)
                    labels.forEachIndexed { i, label ->
                        val text = chart.hourLabels[i]
                        val layout = label.layout
                        assertEquals("$case label $i", text, layout.layoutInput.text.text)
                        assertEquals("$case $text on one line", 1, layout.lineCount)
                        assertEquals("$case $text drawn to its last character", text.length, layout.getLineEnd(0))
                        assertFalse("$case $text overflows its layout", layout.hasVisualOverflow)
                        if (label.topLeft.x < 0f) failures += "$case: $text starts ${-label.topLeft.x / d}dp before the chart"
                        val end = label.topLeft.x + layout.size.width - chart.width * d
                        if (end > 0.5f) failures += "$case: $text ends ${end / d}dp after the chart"
                    }
                    val gaps = labels.zipWithNext { a, b -> (b.topLeft.x - (a.topLeft.x + a.layout.size.width)) / d }
                    val gap = gaps.min()
                    val widest = labels.maxOf { it.layout.size.width } / d
                    println("$case column=${"%.1f".format(chart.columnWidth)}dp widest=${"%.1f".format(widest)}dp minGap=${"%.1f".format(gap)}dp")
                    // Labels that already fit keep the screen's columns (a seventh of the width, at most 60 dp).
                    val screenColumn = ChartMetrics(width, 914.0).columnWidth
                    if (widest + MIN_GAP_DP <= screenColumn) assertEquals(case, screenColumn, chart.columnWidth, 0.0)
                    if (gap < MIN_GAP_DP - 0.01f) failures += "$case: '${chart.hourLabels.joinToString("|")}' gap ${"%.1f".format(gap)}dp"
                    // At the opening scroll the screen shows whole labels only, none cut by its edges.
                    val viewStart = scrollPixels(chart.openingOffset, d).toFloat()
                    val viewEnd = viewStart + (width * d).toFloat()
                    labels.forEachIndexed { i, label ->
                        val left = label.topLeft.x
                        val right = left + label.layout.size.width
                        if (left < viewEnd - 0.5f && right > viewStart + 0.5f && (left < viewStart - 0.5f || right > viewEnd + 0.5f)) {
                            failures += "$case: ${chart.hourLabels[i]} is cut by the screen edge at the opening scroll"
                        }
                    }
                }
            }
        }
        assertTrue("hour labels clipped or closer than $MIN_GAP_DP dp:\n" + failures.joinToString("\n"), failures.isEmpty())
    }

    private fun String.normalizeSpaces() = replace(' ', ' ').replace(' ', ' ')

    private companion object {
        /** Pixel 8: 1080 px at 420 dpi. */
        const val PIXEL_8_WIDTH_DP = 1080 / 2.625
        const val NARROW_WIDTH_DP = 360.0
        /** The Web chart keeps a quarter rem (4 CSS px at the default text size) beside its widest hour label. */
        const val MIN_GAP_DP = 4f
    }
}
