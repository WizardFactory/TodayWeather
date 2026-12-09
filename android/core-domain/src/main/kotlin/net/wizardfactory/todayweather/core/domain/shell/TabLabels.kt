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
     * The width a label may take: the narrowest of [tabs] tabs sharing [barPx] (a Row's weights give the odd pixels to
     * some tabs, never fewer than the floor of the share), less the tab's [paddingPx] on each side.
     */
    fun labelWidthPx(barPx: Int, tabs: Int, paddingPx: Int): Int = barPx / tabs - 2 * paddingPx

    /** The form for labels of [full] and [short] widths, in the bar's order, each with [labelWidthPx] to lie in. */
    fun form(labelWidthPx: Int, full: List<LabelWidths>, short: List<LabelWidths>): TabLabelForm = when {
        labelWidthPx <= 0 -> TabLabelForm.NONE
        full.all { it.fitIn(labelWidthPx) } -> TabLabelForm.FULL
        short.all { it.fitIn(labelWidthPx) } -> TabLabelForm.SHORT
        else -> TabLabelForm.NONE
    }
}
