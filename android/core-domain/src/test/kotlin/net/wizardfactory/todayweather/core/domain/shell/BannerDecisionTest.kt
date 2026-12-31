package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.Action
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.Inputs
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.Load
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.WidthState

/**
 * The banner decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; #3259 review
 * CODEX-3266-1..3, -13, -14, -19, -20): one pure function of every input. A request needs all of: eligible and wanted,
 * not covered, a slot of exactly the reserved width, that width without a no-fill in this activity, and the spacing
 * deadline passed. A loaded banner shows only while the same conditions (spacing excepted) hold for its width. A request
 * also needs the activity resumed (CODEX-3375-1); showing or hiding a loaded banner does not.
 */
class BannerDecisionTest {
    private val a = Strip(328, 51)
    private val b = Strip(600, 90)

    /** Everything allows a request at [a] now. */
    private val open = Inputs(reserved = a, slotMatches = true, eligible = true, wanted = true, covered = false,
        widthStates = emptyMap(), load = Load.None, requestNotBefore = null, now = 10_000, resumed = true)

    @Test
    fun theDecisionTable() {
        val loading = Load.Loading(a)
        val loaded = Load.Loaded(a)
        val cases = listOf(
            // name to (inputs, action)
            "everything holds: request the reserved width" to (open to Action.Request(a)),
            "no reserved strip" to (open.copy(reserved = null) to Action.Hide),
            "BA-7/-14: the slot went (a fling keeps the strip)" to (open.copy(slotMatches = false) to Action.Hide),
            "not wanted (delay, page, full-screen ad)" to (open.copy(wanted = false) to Action.Hide),
            "-20: covered (keyboard, dialog, menu, editing)" to (open.copy(covered = true) to Action.Hide),
            "BA-4: the width got a no-fill" to (open.copy(widthStates = mapOf(a.widthDp to WidthState.NoFill)) to Action.Hide),
            "BA-9: another width's no-fill does not block" to (open.copy(widthStates = mapOf(b.widthDp to WidthState.NoFill)) to Action.Request(a)),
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
            "-19: back to a no-fill width from a loaded one" to (open.copy(load = Load.Loaded(b), widthStates = mapOf(a.widthDp to WidthState.NoFill)) to Action.Hide),
            "-19: back to a no-fill width from a loading one" to (open.copy(load = Load.Loading(b), widthStates = mapOf(a.widthDp to WidthState.NoFill)) to Action.Hide),
            "-20: covered while a request waits for the spacing" to (open.copy(covered = true, requestNotBefore = 12_000) to Action.Hide),
            "-14: slot went while a request waits" to (open.copy(slotMatches = false, requestNotBefore = 12_000) to Action.Hide),
            "not eligible with a banner: discard" to (open.copy(eligible = false, load = loaded) to Action.Discard),
            "not eligible while loading: discard" to (open.copy(eligible = false, load = loading) to Action.Discard),
            "not eligible after a no-fill: discard, forgetting it" to (open.copy(eligible = false, widthStates = mapOf(a.widthDp to WidthState.NoFill)) to Action.Discard),
            "not eligible, nothing held: hide" to (open.copy(eligible = false) to Action.Hide),
            // PR-4, #3297 design F: a full-screen ad's hold hides the view, requests nothing and keeps what is loaded or
            // loading; the strip's plan is not an input here (wantsStrip has no hold).
            "held: no request" to (open.copy(held = true) to Action.Held),
            "held, loaded: hide the view, keep it" to (open.copy(held = true, load = loaded) to Action.Held),
            "held, loading: keep it" to (open.copy(held = true, load = loading) to Action.Held),
            "held, covered: held" to (open.copy(held = true, covered = true) to Action.Held),
            "held, not eligible: discard first" to (open.copy(held = true, eligible = false, load = loaded) to Action.Discard),
            // CODEX-3375-1: the SDK gets a new request only from a resumed activity: a paused one (under an ad, behind
            // another window) requests nothing and needs no timer, since its resume decides again; a loaded banner that
            // fits shows or hides as ever.
            "not resumed: no request" to (open.copy(resumed = false) to Action.Hide),
            "not resumed, spacing: no wait" to (open.copy(resumed = false, requestNotBefore = 12_000) to Action.Hide),
            "not resumed, another width loaded: keep it, no request" to (open.copy(resumed = false, load = Load.Loaded(b)) to Action.Hide),
            "not resumed, another width loading: no request" to (open.copy(resumed = false, load = Load.Loading(b)) to Action.Hide),
            "not resumed, loaded its width: show" to (open.copy(resumed = false, load = loaded) to Action.Show(a)),
            "not resumed, loading its width: inert" to (open.copy(resumed = false, load = loading) to Action.Hide),
            "not resumed, loaded, covered: hide, keep it" to (open.copy(resumed = false, load = loaded, covered = true) to Action.Hide),
            "not resumed, held" to (open.copy(resumed = false, held = true) to Action.Held),
            "not resumed, not eligible with a banner: discard" to (open.copy(resumed = false, eligible = false, load = loaded) to Action.Discard),
        )
        val wrong = cases.mapNotNull { (name, case) ->
            val (inputs, action) = case
            val actual = BannerDecision.decide(inputs)
            if (actual != action) "$name: expected $action, got $actual" else null
        }
        assertEquals(emptyList(), wrong)
    }

    /**
     * Every combination of the boolean conditions: a request or a show needs all of them, any one missing hides; a request
     * also needs the activity resumed, a show does not (CODEX-3375-1).
     */
    @Test
    fun anyMissingConditionHides() {
        for (slot in listOf(true, false)) for (eligible in listOf(true, false)) for (wanted in listOf(true, false))
            for (covered in listOf(true, false)) for (noFill in listOf(true, false)) for (load in listOf(Load.None, Load.Loaded(a)))
                for (resumed in listOf(true, false)) {
                    val inputs = open.copy(slotMatches = slot, eligible = eligible, wanted = wanted, covered = covered,
                        widthStates = if (noFill) mapOf(a.widthDp to WidthState.NoFill) else emptyMap(), load = load, resumed = resumed)
                    val allHold = slot && eligible && wanted && !covered && !noFill
                    val action = BannerDecision.decide(inputs)
                    val expected = when {
                        !eligible && (load != Load.None || noFill) -> Action.Discard
                        !allHold -> Action.Hide
                        load == Load.Loaded(a) -> Action.Show(a)
                        !resumed -> Action.Hide
                        else -> Action.Request(a)
                    }
                    assertEquals(expected, action, "$inputs")
                }
    }

    /**
     * CODEX-3271-3: the adaptive height can change at the same width (the window's height changed): a banner of the old
     * size neither shows nor stays loading for the new strip, a new one is requested; a no-fill stays keyed by width, so
     * the new height of a width that got no fill is not requested (CODEX-3269-12 on iOS).
     */
    @Test
    fun aNewHeightAtTheSameWidthRequestsANewBannerButANoFillStaysByWidth() {
        val taller = Strip(a.widthDp, 60)
        assertEquals(Action.Request(taller), BannerDecision.decide(open.copy(reserved = taller, load = Load.Loaded(a))))
        assertEquals(Action.Request(taller), BannerDecision.decide(open.copy(reserved = taller, load = Load.Loading(a))))
        assertEquals(Action.Show(taller), BannerDecision.decide(open.copy(reserved = taller, load = Load.Loaded(taller))))
        assertEquals(Action.Hide, BannerDecision.decide(open.copy(reserved = taller, widthStates = mapOf(a.widthDp to WidthState.NoFill))))
        assertFalse(BannerDecision.wantsStrip(wanted = true, slot = taller, widthStates = mapOf(a.widthDp to WidthState.NoFill)))
    }

    @Test
    fun aStripIsWantedUnlessItsWidthGotANoFill() {
        assertTrue(BannerDecision.wantsStrip(wanted = true, slot = a, widthStates = mapOf(b.widthDp to WidthState.NoFill)))
        assertFalse(BannerDecision.wantsStrip(wanted = true, slot = a, widthStates = mapOf(a.widthDp to WidthState.NoFill)))
        assertFalse(BannerDecision.wantsStrip(wanted = false, slot = a, widthStates = emptyMap()))
        assertTrue(BannerDecision.wantsStrip(wanted = true, slot = null, widthStates = mapOf(a.widthDp to WidthState.NoFill)), "no slot: the layout decides")
    }

    @Test
    fun recoveryOpensOnAnEligibleReportEvenWithoutAReservation() {
        val cooldown = mapOf(a.widthDp to WidthState.CoolingDown(until = 120_000))
        val open = this.open.copy(widthStates = cooldown, now = 120_000)
        val cases = listOf(
            Triple("before deadline", open.copy(now = 119_999), a to null),
            Triple("deadline without reservation", open.copy(reserved = null, slotMatches = false), a to a.widthDp),
            Triple("covered", open.copy(covered = true), a to null),
            Triple("paused", open.copy(resumed = false), a to null),
            Triple("held", open.copy(held = true), a to null),
            Triple("ineligible", open.copy(eligible = false), a to null),
            Triple("hidden", open.copy(wanted = false), a to null),
            Triple("different width", open, b to null),
            Triple("no slot", open, null to null),
        )
        for ((name, inputs, slotAndWidth) in cases) {
            val (slot, width) = slotAndWidth
            assertEquals(width, BannerDecision.recoveryWidth(inputs, slot), name)
        }
        assertFalse(BannerDecision.wantsStrip(true, a, cooldown))
        assertEquals(Action.Hide, BannerDecision.decide(open), "the deadline alone cannot start a request")
        assertEquals(Action.Discard, BannerDecision.decide(open.copy(eligible = false)))

        val ready = open.copy(widthStates = mapOf(a.widthDp to WidthState.RetryAvailable))
        assertTrue(BannerDecision.wantsStrip(true, a, ready.widthStates))
        assertEquals(Action.Hide, BannerDecision.decide(ready.copy(reserved = null, slotMatches = false)))
        assertEquals(Action.Hide, BannerDecision.decide(ready.copy(slotMatches = false)))
        assertEquals(Action.Hide, BannerDecision.decide(ready.copy(covered = true)))
        assertEquals(Action.Wait(120_001), BannerDecision.decide(ready.copy(requestNotBefore = 120_001)))
        assertEquals(Action.Request(a), BannerDecision.decide(ready))
        assertEquals(Action.Show(a), BannerDecision.decide(ready.copy(load = Load.Loaded(a))))
        assertEquals(Action.Request(b), BannerDecision.decide(open.copy(reserved = b)))
    }
}
