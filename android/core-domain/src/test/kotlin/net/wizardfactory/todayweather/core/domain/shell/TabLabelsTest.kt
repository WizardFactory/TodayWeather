package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The tab bar's one label form (#3395, AK 2026-12-09; specs/issue-3246.md BA-8): full labels when every full label fits on
 * one line in its tab in both weights, else short labels when every short label does, else icons only.
 */
class TabLabelsTest {
    /** Four labels whose regular and selected (semibold) single-line widths are [px] and [px] + 2. */
    private fun labels(vararg px: Int) = px.map { LabelWidths(regularPx = it, selectedPx = it + 2) }

    @Test
    fun everyFullLabelFitsInBothWeights_full() {
        assertEquals(TabLabelForm.FULL, TabLabels.form(100, labels(60, 98, 40, 30), labels(40, 40, 30, 30)))
    }

    @Test
    fun aLabelExactlyAsWideAsItsTabFits() {
        assertEquals(TabLabelForm.FULL, TabLabels.form(100, labels(60, 98, 40, 30).map { it.copy(selectedPx = 100) }, labels(1, 1, 1, 1)))
    }

    @Test
    fun aFullLabelThatFitsOnlyInTheRegularWeight_short() {
        // The selected (semibold) weight is one pixel too wide: the label would wrap when its tab is selected.
        val full = labels(60, 99, 40, 30)
        assertEquals(TabLabelForm.SHORT, TabLabels.form(100, full, labels(40, 40, 30, 30)))
    }

    @Test
    fun oneFullLabelTooWide_allFourShort() {
        assertEquals(TabLabelForm.SHORT, TabLabels.form(100, labels(60, 140, 40, 30), labels(40, 60, 30, 30)))
    }

    @Test
    fun oneShortLabelTooWideToo_iconsOnly() {
        assertEquals(TabLabelForm.NONE, TabLabels.form(100, labels(160, 140, 40, 30), labels(40, 99, 30, 30)))
        assertEquals(TabLabelForm.NONE, TabLabels.form(100, labels(160, 140, 40, 30), labels(140, 120, 130, 130)))
    }

    @Test
    fun theFullFormWinsWhenItFitsWhateverTheShortLabels() {
        assertEquals(TabLabelForm.FULL, TabLabels.form(100, labels(60, 60, 60, 60), labels(160, 160, 160, 160)))
    }

    @Test
    fun noRoomForALabel_iconsOnly() {
        assertEquals(TabLabelForm.NONE, TabLabels.form(0, labels(1, 1, 1, 1), labels(1, 1, 1, 1)))
        assertEquals(TabLabelForm.NONE, TabLabels.form(-4, labels(1, 1, 1, 1), labels(1, 1, 1, 1)))
    }

    /**
     * The room a label has: the narrowest tab of four sharing the bar (a Row's weights give the odd pixels to some tabs),
     * less the tab's horizontal padding on each side.
     */
    @Test
    fun theLabelsRoomIsTheNarrowestTabLessItsPadding() {
        // 320 dp at mdpi and xhdpi, 4 dp padding.
        assertEquals(72, TabLabels.labelWidthPx(barPx = 320, tabs = 4, paddingPx = 4))
        assertEquals(144, TabLabels.labelWidthPx(barPx = 640, tabs = 4, paddingPx = 8))
        // 1,081 px at 2.625 (420 dpi): tabs of 270 and 271 px, padding 4 dp = 11 px (10.5 rounded).
        assertEquals(248, TabLabels.labelWidthPx(barPx = 1081, tabs = 4, paddingPx = 11))
    }
}
