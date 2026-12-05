package net.wizardfactory.todayweather.ui.chart

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextMeasurer
import kotlin.math.floor
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics

/** Least room in dp between neighbouring hour labels: the Web chart's quarter rem at the default text size (#2613). */
internal const val HOUR_LABEL_GAP_DP = 4.0

/**
 * The hourly chart's column width in dp. It is the screen's column ([ChartMetrics.columnWidth]) unless the widest of the
 * localized [labels] (as the chart draws them, in [measurer]'s density and font scale) would leave less than
 * [HOUR_LABEL_GAP_DP] to its neighbours. Then the screen holds as many whole columns of at least that label's width plus
 * the gap as fit, so the labels at the screen's edges are whole at the opening scroll, as the screen's seven columns are.
 * As on the Web (dcb757e9a), the chart scrolls further rather than shortening, wrapping or dropping a label; locales
 * whose labels fit keep the screen's columns.
 */
internal fun hourlyColumnWidth(labels: List<String>, metrics: ChartMetrics, measurer: TextMeasurer): Double {
    val style = chartTextStyle(Color.Black, ChartStyle.title)
    val widest = labels.distinct().maxOfOrNull { measurer.measure(it, style, softWrap = false).let { r -> r.size.width / r.layoutInput.density.density } }
        ?: return metrics.columnWidth
    val needed = widest + HOUR_LABEL_GAP_DP
    if (needed <= metrics.columnWidth) return metrics.columnWidth
    val columns = floor(metrics.bodyWidth / needed)
    return if (columns >= 1) metrics.bodyWidth / columns else needed
}
