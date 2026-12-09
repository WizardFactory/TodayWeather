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

    /** Four tabs whose labels each have [px]. */
    private fun rooms(px: Int) = List(4) { px }

    @Test
    fun everyFullLabelFitsInBothWeights_full() {
        assertEquals(TabLabelForm.FULL, TabLabels.form(rooms(100), labels(60, 98, 40, 30), labels(40, 40, 30, 30)))
    }

    @Test
    fun aLabelExactlyAsWideAsItsTabFits() {
        assertEquals(TabLabelForm.FULL, TabLabels.form(rooms(100), labels(60, 98, 40, 30).map { it.copy(selectedPx = 100) }, labels(1, 1, 1, 1)))
    }

    @Test
    fun aFullLabelThatFitsOnlyInTheRegularWeight_short() {
        // The selected (semibold) weight is one pixel too wide: the label would wrap when its tab is selected.
        val full = labels(60, 99, 40, 30)
        assertEquals(TabLabelForm.SHORT, TabLabels.form(rooms(100), full, labels(40, 40, 30, 30)))
    }

    @Test
    fun oneFullLabelTooWide_allFourShort() {
        assertEquals(TabLabelForm.SHORT, TabLabels.form(rooms(100), labels(60, 140, 40, 30), labels(40, 60, 30, 30)))
    }

    @Test
    fun oneShortLabelTooWideToo_iconsOnly() {
        assertEquals(TabLabelForm.NONE, TabLabels.form(rooms(100), labels(160, 140, 40, 30), labels(40, 99, 30, 30)))
        assertEquals(TabLabelForm.NONE, TabLabels.form(rooms(100), labels(160, 140, 40, 30), labels(140, 120, 130, 130)))
    }

    @Test
    fun theFullFormWinsWhenItFitsWhateverTheShortLabels() {
        assertEquals(TabLabelForm.FULL, TabLabels.form(rooms(100), labels(60, 60, 60, 60), labels(160, 160, 160, 160)))
    }

    @Test
    fun noRoomForALabel_iconsOnly() {
        assertEquals(TabLabelForm.NONE, TabLabels.form(rooms(0), labels(1, 1, 1, 1), labels(1, 1, 1, 1)))
        assertEquals(TabLabelForm.NONE, TabLabels.form(rooms(-4), labels(1, 1, 1, 1), labels(1, 1, 1, 1)))
    }

    /**
     * The tabs' widths as Compose Foundation 1.12.1's Row gives four equal weights (RowColumnMeasurePolicy): each the bar's
     * quarter rounded (Math.round), the difference from the bar spread one pixel at a time over the first tabs.
     */
    @Test
    fun theTabsAreAsWideAsTheRowMakesThem() {
        assertEquals(listOf(84, 85, 85, 85), TabLabels.tabWidthsPx(339, 4))
        assertEquals(listOf(81, 80, 80, 80), TabLabels.tabWidthsPx(321, 4))
        assertEquals(listOf(80, 80, 80, 80), TabLabels.tabWidthsPx(320, 4))
        assertEquals(listOf(271, 270, 270, 270), TabLabels.tabWidthsPx(1081, 4))
        assertEquals(listOf(270, 270, 271, 271), TabLabels.tabWidthsPx(1082, 4))
        assertEquals(listOf(0, 0, 0, 0), TabLabels.tabWidthsPx(0, 4))
        for (bar in 0..2000) assertEquals(bar, TabLabels.tabWidthsPx(bar, 4).sum(), "$bar px")
    }

    /** A label's room is its own tab's width less the tab's padding on each side. */
    @Test
    fun eachLabelHasItsOwnTabsRoom() {
        assertEquals(listOf(76, 77, 77, 77), TabLabels.labelRoomsPx(339, 4, paddingPx = 4))
        assertEquals(listOf(72, 72, 72, 72), TabLabels.labelRoomsPx(320, 4, paddingPx = 4))
    }

    /**
     * CODEX-3396-3: at 339 px the first tab is 84 px and the others 85; a 77 px Hourly label fits its own 77 px room although
     * the narrowest room is 76, so the full labels show.
     */
    @Test
    fun aLabelWiderThanTheNarrowestRoomFitsItsOwnTab() {
        val rooms = TabLabels.labelRoomsPx(339, 4, paddingPx = 4)
        val full = listOf(LabelWidths(70, 76), LabelWidths(75, 77), LabelWidths(40, 41), LabelWidths(30, 31))
        assertEquals(TabLabelForm.FULL, TabLabels.form(rooms, full, labels(1, 1, 1, 1)))
        // The first label one pixel too wide for its 76 px: short.
        assertEquals(TabLabelForm.SHORT, TabLabels.form(rooms, full.mapIndexed { i, w -> if (i == 0) w.copy(selectedPx = 77) else w }, labels(1, 1, 1, 1)))
    }
}
