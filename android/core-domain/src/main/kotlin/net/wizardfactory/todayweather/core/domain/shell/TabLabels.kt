package net.wizardfactory.todayweather.core.domain.shell

/** A tab label's width on one line, in whole pixels, in the regular weight and in the selected tab's (semibold). */
data class LabelWidths(val regularPx: Int, val selectedPx: Int) {
    fun fitIn(px: Int) = regularPx <= px && selectedPx <= px
}

/** The tab bar's label form (#3395): the full labels, the short labels, or icons only. */
enum class TabLabelForm { FULL, SHORT, NONE }

/**
 * The tab bar's one label form (#3395, AK 2026-12-09; specs/issue-3246.md BA-8). A label that would wrap uses its short
 * label, and if a short label would wrap too, the tabs show icons only; one form for the whole bar:
 * - [TabLabelForm.FULL]: every tab's full label fits on one line in its tab, in both weights;
 * - [TabLabelForm.SHORT]: not every full label does, but every short label does;
 * - [TabLabelForm.NONE]: neither; the tabs show their icons only.
 * The widths are measured with the label's style at the current text size and the font's weight adjustment (Bold Text),
 * so the form is decided again whenever the bar's width, the density, the font scale, the weight adjustment or the
 * language changes. The accessible name of each tab stays its full label in every form.
 */
object TabLabels {
    /**
     * The tabs' widths when [tabs] equal weights share [barPx], as Compose Foundation 1.12.1's Row lays them out
     * (RowColumnMeasurePolicy, CODEX-3396-3): each tab gets the share `barPx / tabs` (a Float) rounded by `Math.round`,
     * and the difference between the bar and their sum is spread one pixel at a time over the first tabs (added when the
     * rounded shares fall short, taken when they run over).
     */
    fun tabWidthsPx(barPx: Int, tabs: Int): List<Int> {
        val share = barPx.toFloat() / tabs.toFloat()
        val rounded = Math.round(share)
        var remainder = barPx.toLong() - rounded.toLong() * tabs
        return List(tabs) {
            val sign = java.lang.Long.signum(remainder)
            remainder -= sign
            maxOf(0, rounded + sign)
        }
    }

    /** Each label's room: its own tab's width ([tabWidthsPx]) less the tab's [paddingPx] on each side. */
    fun labelRoomsPx(barPx: Int, tabs: Int, paddingPx: Int): List<Int> = tabWidthsPx(barPx, tabs).map { it - 2 * paddingPx }

    /**
     * The form for labels of [full] and [short] widths, in the bar's order, each compared with its own tab's room in
     * [roomsPx] ([labelRoomsPx]).
     */
    fun form(roomsPx: List<Int>, full: List<LabelWidths>, short: List<LabelWidths>): TabLabelForm {
        fun fit(labels: List<LabelWidths>) = labels.size == roomsPx.size && labels.indices.all { roomsPx[it] > 0 && labels[it].fitIn(roomsPx[it]) }
        return when {
            fit(full) -> TabLabelForm.FULL
            fit(short) -> TabLabelForm.SHORT
            else -> TabLabelForm.NONE
        }
    }
}
