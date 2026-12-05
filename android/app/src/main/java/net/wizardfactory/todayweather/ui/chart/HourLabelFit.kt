package net.wizardfactory.todayweather.ui.chart

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.abs
import kotlin.math.floor

/** Least room between neighbouring hour labels, in the chart's dp: the Web chart's quarter rem at the default text size (#2613). */
internal const val HOUR_LABEL_GAP_DP = 4.0

/** The charts' density (`Zoomed`): the window's, zoomed linearly by the font scale, so chart text keeps its proportions. */
internal fun Density.zoomed(): Density = Density(density * fontScale, 1f)

/**
 * How the hourly chart fits its hour labels, in the coordinates it is drawn in (inside `Zoomed`): [measurer] lays the
 * labels out in the zoomed density, and [viewport] is the width of the visible chart in zoomed dp.
 */
internal class HourLabelFit(val measurer: TextMeasurer, val viewport: Double) {
    /**
     * The column width in zoomed dp for the localized hour [labels]: at least the screen's column ([screenColumn], a
     * seventh of the window, at most 60 dp) and at least the widest label plus [HOUR_LABEL_GAP_DP], as wide as fits
     * a whole number of times in the visible chart, so the labels at its edges are whole at the opening scroll. As on
     * the Web (dcb757e9a), the chart scrolls further rather than shortening, wrapping or dropping a label. A phone at
     * the default text size whose labels fit keeps its seven columns.
     */
    fun columnWidth(labels: List<String>, screenColumn: Double): Double {
        val style = chartTextStyle(Color.Black, ChartStyle.title)
        val widest = labels.distinct().maxOfOrNull { measurer.measure(it, style, softWrap = false).let { r -> (r.size.width / r.layoutInput.density.density).toDouble() } } ?: 0.0
        val needed = maxOf(screenColumn, widest + HOUR_LABEL_GAP_DP)
        val columns = floor(viewport / needed + 1e-9)
        if (columns < 1) return needed
        val column = viewport / columns
        return if (abs(column - screenColumn) < 1e-9) screenColumn else column
    }
}

/**
 * The hourly fit of a window: its LocalDensity [window] (outside `Zoomed`), its width [windowWidth] and the horizontal
 * insets [sides] the shell pads the pages by, both in the window's dp.
 */
internal fun hourLabelFit(window: Density, fontFamilyResolver: FontFamily.Resolver, layoutDirection: LayoutDirection,
                          windowWidth: Double, sides: Double): HourLabelFit =
    HourLabelFit(TextMeasurer(fontFamilyResolver, window.zoomed(), layoutDirection), (windowWidth - sides) / window.fontScale)
