package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.Action
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.Inputs
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.Load

/**
 * The banner decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; #3259 review
 * CODEX-3266-1..3, -13, -14, -19, -20): one pure function of every input. A request needs all of: eligible and wanted,
 * not covered, a slot of exactly the reserved width, that width without a no-fill in this activity, and the spacing
 * deadline passed. A loaded banner shows only while the same conditions (spacing excepted) hold for its width.
 */
class BannerDecisionTest {
    private val a = 328
    private val b = 600

    /** Everything allows a request at [a] now. */
    private val open = Inputs(reservedWidthDp = a, slotMatches = true, eligible = true, wanted = true, covered = false,
        noFillWidths = emptySet(), load = Load.None, requestNotBefore = null, now = 10_000)

    @Test
    fun theDecisionTable() {
        val loading = Load.Loading(a)
        val loaded = Load.Loaded(a)
        val cases = listOf(
            // name to (inputs, action)
            "everything holds: request the reserved width" to (open to Action.Request(a)),
            "no reserved strip" to (open.copy(reservedWidthDp = null) to Action.Hide),
            "BA-7/-14: the slot went (a fling keeps the strip)" to (open.copy(slotMatches = false) to Action.Hide),
            "not wanted (delay, page, full-screen ad)" to (open.copy(wanted = false) to Action.Hide),
            "-20: covered (keyboard, dialog, menu, editing)" to (open.copy(covered = true) to Action.Hide),
            "BA-4: the width got a no-fill" to (open.copy(noFillWidths = setOf(a)) to Action.Hide),
            "BA-9: another width's no-fill does not block" to (open.copy(noFillWidths = setOf(b)) to Action.Request(a)),
            "spacing: wait until the deadline" to (open.copy(requestNotBefore = 12_000) to Action.Wait(12_000)),
            "spacing: the deadline passed" to (open.copy(requestNotBefore = 10_000) to Action.Request(a)),
            "loading its width: inert" to (open.copy(load = loading) to Action.Hide),
            "loaded its width: show" to (open.copy(load = loaded) to Action.Show(a)),
            "loaded, spacing not passed: still show" to (open.copy(load = loaded, requestNotBefore = 99_000) to Action.Show(a)),
            "loaded, covered: hide, keep it" to (open.copy(load = loaded, covered = true) to Action.Hide),
            "loaded, slot went: hide, keep it" to (open.copy(load = loaded, slotMatches = false) to Action.Hide),
            "loaded, not wanted: hide, keep it" to (open.copy(load = loaded, wanted = false) to Action.Hide),
            "BA-9: loaded another width: request this one" to (open.copy(load = Load.Loaded(b)) to Action.Request(a)),
            "BA-9: loading another width: request this one" to (open.copy(load = Load.Loading(b)) to Action.Request(a)),
            "BA-9: another width loaded, spacing: wait" to (open.copy(load = Load.Loaded(b), requestNotBefore = 12_000) to Action.Wait(12_000)),
            "-19: back to a no-fill width from a loaded one" to (open.copy(load = Load.Loaded(b), noFillWidths = setOf(a)) to Action.Hide),
            "-19: back to a no-fill width from a loading one" to (open.copy(load = Load.Loading(b), noFillWidths = setOf(a)) to Action.Hide),
            "-20: covered while a request waits for the spacing" to (open.copy(covered = true, requestNotBefore = 12_000) to Action.Hide),
            "-14: slot went while a request waits" to (open.copy(slotMatches = false, requestNotBefore = 12_000) to Action.Hide),
            "not eligible with a banner: discard" to (open.copy(eligible = false, load = loaded) to Action.Discard),
            "not eligible while loading: discard" to (open.copy(eligible = false, load = loading) to Action.Discard),
            "not eligible after a no-fill: discard, forgetting it" to (open.copy(eligible = false, noFillWidths = setOf(a)) to Action.Discard),
            "not eligible, nothing held: hide" to (open.copy(eligible = false) to Action.Hide),
        )
        val wrong = cases.mapNotNull { (name, case) ->
            val (inputs, action) = case
            val actual = BannerDecision.decide(inputs)
            if (actual != action) "$name: expected $action, got $actual" else null
        }
        assertEquals(emptyList(), wrong)
    }

    /** Every combination of the boolean conditions: a request or a show needs all of them, any one missing hides. */
    @Test
    fun anyMissingConditionHides() {
        for (slot in listOf(true, false)) for (eligible in listOf(true, false)) for (wanted in listOf(true, false))
            for (covered in listOf(true, false)) for (noFill in listOf(true, false)) for (load in listOf(Load.None, Load.Loaded(a))) {
                val inputs = open.copy(slotMatches = slot, eligible = eligible, wanted = wanted, covered = covered,
                    noFillWidths = if (noFill) setOf(a) else emptySet(), load = load)
                val allHold = slot && eligible && wanted && !covered && !noFill
                val action = BannerDecision.decide(inputs)
                val expected = when {
                    !eligible && (load != Load.None || noFill) -> Action.Discard
                    !allHold -> Action.Hide
                    load == Load.Loaded(a) -> Action.Show(a)
                    else -> Action.Request(a)
                }
                assertEquals(expected, action, "$inputs")
            }
    }

    @Test
    fun aStripIsWantedUnlessItsWidthGotANoFill() {
        assertTrue(BannerDecision.wantsStrip(wanted = true, slotWidthDp = a, noFillWidths = setOf(b)))
        assertFalse(BannerDecision.wantsStrip(wanted = true, slotWidthDp = a, noFillWidths = setOf(a)))
        assertFalse(BannerDecision.wantsStrip(wanted = false, slotWidthDp = a, noFillWidths = emptySet()))
        assertTrue(BannerDecision.wantsStrip(wanted = true, slotWidthDp = null, noFillWidths = setOf(a)), "no slot: the layout decides")
    }
}
