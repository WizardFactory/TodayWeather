package net.wizardfactory.todayweather.ads

import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.junit.Test

/**
 * Process-level entries for App Open (specs/issue-3246.md "Opportunities", #3258): one entry per process-level foreground
 * transition, none for activity recreation or dialogs, and a mark for returns from hand-offs the app started.
 */
class AppEntriesTest {
    private var now = 0L
    private val entries = AppEntries({ now })

    private fun background() {
        entries.mainPaused()
        entries.activityStopped(changingConfigurations = false)
    }

    @Test fun E_1_aColdStartIsAnEntry() {
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false, cold = true), entries.take())
    }

    @Test fun E_2_aReturnAfterAProcessLevelStopIsAnEntry() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        background()
        assertNull(entries.take())
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false), entries.take())
    }

    @Test fun E_3_aDialogOrTheShadeWithoutAStopIsNoEntry() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        entries.mainPaused()
        entries.mainResumed()
        assertNull(entries.take())
    }

    @Test fun E_4_activityRecreationIsNoEntry() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        entries.mainPaused()
        entries.activityStopped(changingConfigurations = true)
        entries.activityStarted(main = true)
        assertNull(entries.take())
        // A later return to the recreated activity is an entry again.
        background()
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(false, false), entries.take())
    }

    @Test fun E_6_aFullScreenAdOverTheActivityIsNoEntryAndAReturnLandingOnItIsMarked() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        // The ad's activity starts in this process, then the main activity stops: still in the foreground.
        entries.expectReturn()
        entries.mainPaused()
        entries.activityStarted(main = false)
        entries.activityStopped(changingConfigurations = false)
        assertNull(entries.take())
        // E-10: a click-through leaves from the ad; the return lands on the ad's activity first.
        entries.activityStopped(changingConfigurations = false)
        entries.activityStarted(main = false)
        assertEquals(true, entries.take()?.fromOtherActivity)
    }

    @Test fun E_9_aReturnFromAHandOffIsMarked() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        now = 1_000
        entries.expectReturn()
        now = 1_200
        background()
        now = 60_000
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = true, fromOtherActivity = false), entries.take())
        entries.mainResumed()
        // The mark served that return only.
        background()
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false), entries.take())
    }

    @Test fun E_9_aHandOffThatNeverLeftDoesNotMarkALaterReturn() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        entries.expectReturn()
        // Nothing opened (no app for the intent): the user leaves much later.
        now += AppEntries.HANDOFF_PAUSE_MS + 1
        background()
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false), entries.take())
    }

    @Test fun E_9_aHandOffReturningWithoutAStopClearsItsMark() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        // A permission prompt over the activity: paused, resumed, never stopped.
        entries.expectReturn()
        entries.mainPaused()
        entries.mainResumed()
        background()
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false), entries.take())
    }

    @Test fun E_10_aClickThroughFromAPresentedAdMarksTheReturnEvenIfTheAdClosed() {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        entries.mainPaused()
        entries.activityStarted(main = false)
        entries.activityStopped(changingConfigurations = false)
        // The main activity was paused long before: the ad's click reports that the app is being left.
        now += 60_000
        entries.expectReturn(leaving = true)
        entries.activityStopped(changingConfigurations = false)
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = true, fromOtherActivity = false), entries.take())
    }

    /** The persisted mark, shared by the processes of one installation. */
    private class Disk : AppEntries.HandoffStore {
        var left = false
        override fun load() = left
        override fun save(left: Boolean) {
            this.left = left
        }
    }

    private fun leaveForAHandOff(entries: AppEntries) {
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        entries.expectReturn()
        entries.mainPaused()
        entries.activityStopped(changingConfigurations = false)
    }

    @Test fun E_9_aHandOffReturnAfterTheProcessEndedIsMarkedOnce() {
        val disk = Disk()
        leaveForAHandOff(AppEntries({ now }, disk))
        assertEquals(true, disk.left)
        // The process ends during the hand-off; Android restores the task in a new process.
        val restored = AppEntries({ now }, disk)
        restored.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = true, fromOtherActivity = false, cold = true), restored.take(restoredActivity = true))
        assertEquals(false, disk.left, "consumed")
        restored.mainResumed()
        restored.mainPaused()
        restored.activityStopped(changingConfigurations = false)
        restored.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false), restored.take(restoredActivity = true),
            "a later ordinary return is evaluated normally")
    }

    @Test fun E_2_aFreshLaunchAfterAnUnreturnedHandOffIsOrdinaryAndConsumesTheMark() {
        val disk = Disk()
        leaveForAHandOff(AppEntries({ now }, disk))
        val fresh = AppEntries({ now }, disk)
        fresh.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false, cold = true), fresh.take(restoredActivity = false))
        assertEquals(false, disk.left)
    }

    @Test fun E_9_aHandOffWithinAProcessClearsItsPersistedMarkOnReturn() {
        val disk = Disk()
        val entries = AppEntries({ now }, disk)
        leaveForAHandOff(entries)
        entries.activityStarted(main = true)
        assertEquals(true, entries.take()?.handoff)
        assertEquals(false, disk.left)
    }

    @Test fun E_2_aFailedHandOffStartClearsItsMarkForTheImmediateReturn() {
        val disk = Disk()
        val entries = AppEntries({ now }, disk)
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        kotlin.test.assertFailsWith<IllegalStateException> { entries.handOff { throw IllegalStateException("no app for the intent") } }
        // Home within a second of the failure, then back.
        now += 500
        entries.mainPaused()
        entries.activityStopped(changingConfigurations = false)
        assertEquals(false, disk.left)
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false), entries.take())
    }

    @Test fun E_9_aSuccessfulHandOffStartKeepsItsMark() {
        val entries = AppEntries({ now })
        entries.activityStarted(main = true)
        entries.take()
        entries.mainResumed()
        var started = false
        entries.handOff { started = true }
        assertEquals(true, started)
        entries.mainPaused()
        entries.activityStopped(changingConfigurations = false)
        entries.activityStarted(main = true)
        assertEquals(true, entries.take()?.handoff)
    }

    /**
     * AO-6c (CODEX-3265-22): the cold launch is a process property: only the process's first foreground entry is cold;
     * a main activity created anew in the live process (after it finished, or recreated) enters as a return.
     */
    @Test fun AO_6c_onlyTheFirstEntryOfTheProcessIsCold() {
        entries.activityStarted(main = true)
        assertEquals(true, entries.take()?.cold)
        entries.mainResumed()
        background()
        // The activity finished; a new one opens in the same process.
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false, cold = false), entries.take(restoredActivity = true))
    }

    @Test fun E_1_aProcessStartedInTheBackgroundIsColdAtItsFirstForegroundEntry() {
        // A push or a worker started the process; nothing was in the foreground until now.
        entries.activityStarted(main = true)
        assertEquals(AppEntries.Entry(handoff = false, fromOtherActivity = false, cold = true), entries.take())
    }

    @Test fun E_11_twoForegroundSignalsForOneTransitionAreOneEntry() {
        entries.activityStarted(main = true)
        entries.activityStarted(main = false)
        assertEquals(AppEntries.Entry(false, false, cold = true), entries.take())
        assertNull(entries.take())
        entries.activityStopped(changingConfigurations = false)
        assertNull(entries.take(), "one of two activities stopping is not a background")
    }
}
