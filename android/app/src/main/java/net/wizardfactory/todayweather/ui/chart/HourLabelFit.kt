package net.wizardfactory.todayweather.ui.chart

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextMeasurer

/** Least room in dp between neighbouring hour labels: the Web chart's quarter rem at the default text size (#2613). */
internal const val HOUR_LABEL_GAP_DP = 4.0

/**
 * The hourly chart's column width in dp: the screen's [screenColumn], or, when the widest of the localized [labels]
 * (as the chart draws them, in [measurer]'s density and font scale) would leave less than [HOUR_LABEL_GAP_DP] to its
 * neighbours, that label's width plus the gap. As on the Web (dcb757e9a), the chart scrolls further rather than
 * shortening, wrapping or dropping a label; locales whose labels fit keep the screen's columns.
 */
internal fun hourlyColumnWidth(labels: List<String>, screenColumn: Double, measurer: TextMeasurer): Double {
    val style = chartTextStyle(Color.Black, ChartStyle.title)
    val widest = labels.distinct().maxOfOrNull { measurer.measure(it, style, softWrap = false).let { r -> r.size.width / r.layoutInput.density.density } }
        ?: return screenColumn
    val needed = widest + HOUR_LABEL_GAP_DP
    return if (needed > screenColumn) needed else screenColumn
}
