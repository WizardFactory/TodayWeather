package net.wizardfactory.todayweather.core.domain.ads

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Test

/**
 * The App Open allowance (specs/issue-3246.md "Allowance"): the interstitial's daily cap store generalized from one
 * display to N charges. A new [DailyAllowance] over the same [Disk] is a restart.
 */
class DailyAllowanceTest {
    private class Disk(var stored: AllowanceDay? = null) {
        var failWrites = false
        val writes = mutableListOf<AllowanceDay?>()
        fun allowance() = DailyAllowance(load = { stored }, save = { day ->
            if (failWrites) false else {
                stored = day
                writes += day
                true
            }
        })
    }

    private val A = 2026_334L
    private val B = 2026_335L

    @Test fun AL_1_aReservationChargesItsDateDurablyBeforeItReturns() {
        val disk = Disk()
        val charge = assertNotNull(disk.allowance().reserve(A, cap = 1))
        assertEquals(A, charge.date)
        assertEquals(AllowanceDay(A, 1), disk.stored)
    }

    @Test fun AL_2_oneImpressionThenARestartWithCap1IsSkipped() {
        val disk = Disk()
        val charge = assertNotNull(disk.allowance().reserve(A, 1))
        disk.allowance().impression(charge, A)
        val restarted = disk.allowance()
        assertFalse(restarted.permits(A, 1))
        assertNull(restarted.reserve(A, 1))
    }

    @Test fun AL_3_aLaterDateStartsAt0() {
        val disk = Disk(AllowanceDay(A, 5))
        assertEquals(0, disk.allowance().charged(B))
        assertTrue(disk.allowance().permits(B, 1))
        disk.allowance().reserve(B, 1)
        assertEquals(AllowanceDay(B, 1), disk.stored)
    }

    @Test fun AL_4_aFreshInstallStartsAt0() {
        val disk = Disk()
        assertEquals(0, disk.allowance().charged(A))
        assertTrue(disk.allowance().permits(A, 1))
    }

    @Test fun AL_4a_anEarlierDateIsSkipped() {
        val disk = Disk()
        val first = assertNotNull(disk.allowance().reserve(A, 1))
        disk.allowance().impression(first, A)
        val second = assertNotNull(disk.allowance().reserve(B, 1))
        disk.allowance().impression(second, B)
        assertNull(disk.allowance().charged(A), "A is earlier than the stored B")
        assertFalse(disk.allowance().permits(A, 1))
        assertFalse(disk.allowance().permits(A, Long.MAX_VALUE))
        assertNull(disk.allowance().reserve(A, Long.MAX_VALUE))
        // AL-4b: the clock returns to B, whose count is 1.
        assertFalse(disk.allowance().permits(B, 1))
        assertEquals(AllowanceDay(B, 1), disk.stored)
    }

    @Test fun AL_4c_anImpressionOnAnEarlierDateChangesNothing() {
        val disk = Disk(AllowanceDay(B, 1))
        val charge = assertNotNull(disk.allowance().reserve(B, 2))
        disk.allowance().impression(charge, A)
        assertEquals(AllowanceDay(B, 2), disk.stored)
        assertFalse(disk.allowance().permits(B, 2))
        assertFalse(disk.allowance().permits(A, 2))
    }

    @Test fun AL_4d_anImpressionAfterMidnightChargesTheImpressionDate() {
        val disk = Disk()
        val charge = assertNotNull(disk.allowance().reserve(A, 1))
        disk.allowance().impression(charge, B)
        assertEquals(AllowanceDay(B, 1), disk.stored)
        assertFalse(disk.allowance().permits(B, 1))
    }

    @Test fun AL_5_aRaisedCapAllowsMoreToday() {
        val disk = Disk()
        disk.allowance().run { impression(assertNotNull(reserve(A, 1)), A) }
        assertFalse(disk.allowance().permits(A, 1))
        repeat(2) { disk.allowance().run { impression(assertNotNull(reserve(A, 3)), A) } }
        assertEquals(AllowanceDay(A, 3), disk.stored)
        assertFalse(disk.allowance().permits(A, 3))
    }

    @Test fun AL_6_AL_6a_aLoweredCapAppliesToTheChargedCount() {
        val full = Disk(AllowanceDay(A, 3))
        assertFalse(full.allowance().permits(A, 1))
        val one = Disk(AllowanceDay(A, 1))
        assertFalse(one.allowance().permits(A, 1), "the count equals the cap")
        assertTrue(one.allowance().permits(A, 3))
    }

    @Test fun AL_7_cap0NeverChargesOrShows() {
        val disk = Disk()
        assertFalse(disk.allowance().permits(A, 0))
        assertNull(disk.allowance().reserve(A, 0))
        assertNull(disk.stored)
    }

    @Test fun AL_8_aFailedPersistGivesNoReservation() {
        val disk = Disk(AllowanceDay(A, 0))
        disk.failWrites = true
        assertNull(disk.allowance().reserve(A, 1))
        assertEquals(AllowanceDay(A, 0), disk.stored)
    }

    @Test fun AL_9_aPresentationErrorBeforeAnImpressionRefunds() {
        val disk = Disk(AllowanceDay(A, 1))
        val charge = assertNotNull(disk.allowance().reserve(A, 3))
        assertEquals(AllowanceDay(A, 2), disk.stored)
        disk.allowance().refund(charge)
        assertEquals(AllowanceDay(A, 1), disk.stored)
        disk.allowance().refund(charge)
        assertEquals(AllowanceDay(A, 1), disk.stored, "a second refund of the same charge changes nothing")
    }

    @Test fun AL_9_noRefundAfterAnImpression() {
        val disk = Disk()
        val allowance = disk.allowance()
        val charge = assertNotNull(allowance.reserve(A, 1))
        allowance.impression(charge, A)
        allowance.refund(charge)
        assertEquals(AllowanceDay(A, 1), disk.stored)
    }

    @Test fun AL_10_AL_10a_anUnfinishedReservationKeepsItsDateOnly() {
        val disk = Disk()
        assertNotNull(disk.allowance().reserve(A, 1))
        // The process ends: no impression callback.
        assertEquals(AllowanceDay(A, 1), disk.stored)
        assertFalse(disk.allowance().permits(A, 1))
        assertEquals(0, disk.allowance().charged(B))
        assertTrue(disk.allowance().permits(B, 1))
    }

    @Test fun AL_10b_aChargeMovedToTheImpressionDateStaysThere() {
        val disk = Disk()
        val charge = assertNotNull(disk.allowance().reserve(A, 1))
        disk.allowance().impression(charge, B)
        // The process ends, restart on B.
        assertEquals(AllowanceDay(B, 1), disk.stored)
        assertFalse(disk.allowance().permits(B, 1))
    }

    @Test fun AL_11_aSecondImpressionCallbackChargesNothing() {
        val disk = Disk()
        val allowance = disk.allowance()
        val charge = assertNotNull(allowance.reserve(A, 5))
        allowance.impression(charge, A)
        allowance.impression(charge, B)
        allowance.impression(charge, B)
        assertEquals(AllowanceDay(A, 1), disk.stored)
        assertEquals(1, disk.writes.size)
    }

    @Test fun AL_12_dismissalKeepsTheCharge() {
        val disk = Disk()
        val allowance = disk.allowance()
        allowance.reserve(A, 2)
        // Dismissal without an impression callback: nothing to undo, the next opportunity is evaluated normally.
        assertEquals(AllowanceDay(A, 1), disk.stored)
        assertTrue(allowance.permits(A, 2))
    }

    @Test fun AL_4b_theClockReturningToBIsSkippedWithItsCount1() {
        val disk = Disk(AllowanceDay(B, 1))
        // After AL-4a's change back to A, the clock returns to B: its count is 1, cap 1.
        assertFalse(disk.allowance().permits(A, 1))
        assertEquals(1, disk.allowance().charged(B))
        assertFalse(disk.allowance().permits(B, 1))
        assertNull(disk.allowance().reserve(B, 1))
    }

    @Test fun AL_4d_aFailedSaveOfTheImpressionDateIsKeptAndRetriedBeforeTheNextReservation() {
        val disk = Disk()
        val allowance = disk.allowance()
        val charge = assertNotNull(allowance.reserve(A, 1))
        disk.failWrites = true
        allowance.impression(charge, B)
        assertEquals(AllowanceDay(A, 1), disk.stored, "the write failed")
        // The impression on B still counts in this process.
        assertFalse(allowance.permits(B, 1))
        assertEquals(1, allowance.charged(B))
        allowance.impression(charge, B)
        disk.failWrites = false
        // The next read retries the pending write before anything else.
        assertFalse(allowance.permits(B, 1))
        assertEquals(AllowanceDay(B, 1), disk.stored)
        assertNull(allowance.reserve(B, 1))
        assertTrue(allowance.permits(B, 2))
        assertNotNull(allowance.reserve(B, 2))
        assertEquals(AllowanceDay(B, 2), disk.stored)
    }

    @Test fun AL_9_aFailedSaveOfTheRefundIsKeptAndRetriedBeforeTheNextReservation() {
        val disk = Disk()
        val allowance = disk.allowance()
        val charge = assertNotNull(allowance.reserve(A, 1))
        disk.failWrites = true
        allowance.refund(charge)
        assertEquals(AllowanceDay(A, 1), disk.stored, "the write failed")
        assertTrue(allowance.permits(A, 1), "the refund counts in this process")
        disk.failWrites = false
        val next = assertNotNull(allowance.reserve(A, 1))
        assertEquals(A, next.date)
        assertEquals(AllowanceDay(A, 1), disk.stored, "the refunded charge, then the new one")
        assertEquals(listOf<AllowanceDay?>(AllowanceDay(A, 1), AllowanceDay(A, 0), AllowanceDay(A, 1)), disk.writes)
    }

    @Test fun AL_8_aReservationWhileAPendingWriteCannotBeSavedPresentsNothing() {
        val disk = Disk()
        val allowance = disk.allowance()
        val charge = assertNotNull(allowance.reserve(A, 2))
        disk.failWrites = true
        allowance.refund(charge)
        assertNull(allowance.reserve(A, 2))
        assertEquals(AllowanceDay(A, 1), disk.stored)
    }

    /**
     * SharedPreferences' `commit()`: the new values are in memory (what every later read sees) before the disk write
     * reports its result; [diskFails] makes that result false. [disk] is what a new process would read.
     */
    private class CommitDisk(var memory: AllowanceDay? = null) {
        var diskFails = false
        var disk: AllowanceDay? = memory
        fun allowance() = DailyAllowance(load = { memory }, save = { day ->
            memory = day
            if (!diskFails) disk = day
            !diskFails
        })
    }

    @Test fun AL_8_aFailedReservationCommitPutsThePreviousRecordBack() {
        for (previous in listOf(null, AllowanceDay(A, 1))) {
            val store = CommitDisk(previous)
            val allowance = store.allowance()
            store.diskFails = true
            assertNull(allowance.reserve(A, 2), "previous $previous")
            assertEquals(previous, store.memory, "previous $previous: the day's allowance is not consumed")
            assertTrue(allowance.permits(A, 2))
            // The disk recovers: the previous record is written again and the next reservation counts from it.
            store.diskFails = false
            assertNotNull(allowance.reserve(A, 2))
            assertEquals(AllowanceDay(A, (previous?.count ?: 0) + 1), store.disk)
        }
    }

    @Test fun AL_8_aFailedReservationCommitAtCap1LeavesTheAllowance() {
        val store = CommitDisk()
        val allowance = store.allowance()
        store.diskFails = true
        assertNull(allowance.reserve(A, 1))
        assertTrue(allowance.permits(A, 1), "CODEX-3265-16: the failed reservation consumed nothing")
    }

    @Test fun AL_9_AL_4d_failedRefundAndImpressionCommitsStayPendingWithCommitSemantics() {
        val store = CommitDisk()
        val allowance = store.allowance()
        val refunded = assertNotNull(allowance.reserve(A, 1))
        store.diskFails = true
        allowance.refund(refunded)
        assertTrue(allowance.permits(A, 1))
        store.diskFails = false
        assertTrue(allowance.permits(A, 1))
        assertEquals(AllowanceDay(A, 0), store.disk, "the refund reached the disk at the next read")
        val shown = assertNotNull(allowance.reserve(A, 1))
        store.diskFails = true
        allowance.impression(shown, B)
        assertFalse(allowance.permits(B, 1))
        store.diskFails = false
        assertFalse(allowance.permits(B, 1))
        assertEquals(AllowanceDay(B, 1), store.disk)
    }

    /**
     * CODEX-3265-15: two coordinators (two app opens, or an old and a new activity's) use the installation's one
     * allowance, so a refund that failed on A is retried before the other's reservation on B, never after it.
     */
    @Test fun AL_9_aStaleRefundThroughTheOneOwnerCannotOverwriteANewerDate() {
        val store = CommitDisk()
        val owner = store.allowance()
        val first = owner
        val second = owner
        val charge = assertNotNull(first.reserve(A, 1))
        store.diskFails = true
        first.refund(charge)
        store.diskFails = false
        assertNotNull(second.reserve(B, 1))
        assertEquals(AllowanceDay(B, 1), store.disk)
        assertFalse(first.permits(B, 1))
        assertEquals(AllowanceDay(B, 1), store.disk, "reading again through the owner keeps the newer date")
        assertEquals(AllowanceDay(B, 1), store.memory)
    }

    @Test fun RC_6a_aSaturatedCapNeverOverflowsTheCount() {
        val disk = Disk(AllowanceDay(A, Long.MAX_VALUE - 1))
        assertNotNull(disk.allowance().reserve(A, Long.MAX_VALUE))
        assertEquals(AllowanceDay(A, Long.MAX_VALUE), disk.stored)
        assertNull(disk.allowance().reserve(A, Long.MAX_VALUE))
    }
}
