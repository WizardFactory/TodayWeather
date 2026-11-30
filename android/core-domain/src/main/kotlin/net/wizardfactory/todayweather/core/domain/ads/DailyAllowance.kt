package net.wizardfactory.todayweather.core.domain.ads

/** The persisted pair of the allowance: a local calendar date (ordered as a number) and the count charged on it. */
data class AllowanceDay(val date: Long, val count: Long)

/** One reservation: its date, and whether its first impression callback or its refund has been handled. */
class AllowanceCharge internal constructor(val date: Long) {
    internal var impressed = false
    internal var refunded = false
}

/**
 * The daily allowance of App Open (specs/issue-3246.md "Allowance"): the retired forecast interstitial's cap
 * store (`ForecastVisits` until #3262: durable charge at reservation, refund on a failure before display, charge of a
 * later display date, earlier dates skipped) generalized from one display to a cap of N charges. It keeps its own
 * record, so it never shares the interstitial's allowance (AL-13).
 *
 * [load] reads the record (null: none, a fresh install); [save] writes it (null removes it) and answers whether it
 * reached the disk. [save] may change what [load] reads even when it fails, as SharedPreferences' `commit()` updates
 * memory before the disk write reports its result. So a reservation whose write fails puts the previous record back
 * (CODEX-3265-16), and every write that failed (that restoration, a refund, a later impression date) stays pending: it
 * counts in this process and is written again before any other read of the record (CODEX-3265-5).
 *
 * One instance owns the record of an installation (`TodayWeatherApp`): every coordinator reads, retries and reserves
 * through it, so a pending write is never retried over a newer record written by another one (CODEX-3265-15).
 */
class DailyAllowance(private val load: () -> AllowanceDay?, private val save: (AllowanceDay?) -> Boolean) {
    /** A record whose write failed: [day], or none (null) for a restored fresh install. */
    private class Unwritten(val day: AllowanceDay?)

    private var pending: Unwritten? = null

    /** The record: the pending write, tried again now, or the stored one. */
    private fun current(): AllowanceDay? {
        val unwritten = pending ?: return load()
        if (save(unwritten.day)) pending = null
        return unwritten.day
    }

    /** Writes [day] now, or keeps it pending when the write fails. */
    private fun write(day: AllowanceDay?) {
        pending = if (save(day)) null else Unwritten(day)
    }

    /** The count charged on [date], or null when [date] is earlier than the stored date (the opportunity is skipped). */
    fun charged(date: Long): Long? = charged(current(), date)

    private fun charged(record: AllowanceDay?, date: Long): Long? {
        val stored = record ?: return 0
        return when {
            date < stored.date -> null
            date == stored.date -> stored.count
            else -> 0
        }
    }

    /** [date] is not earlier than the stored date and its count is below [cap]. */
    fun permits(date: Long, cap: Long): Boolean = charged(date)?.let { it < cap } ?: false

    /**
     * Charges [date] before the SDK's present call (AL-1, AL-8): the count goes up by one and is written durably. Null
     * when the allowance does not permit it or the write failed; then nothing may be presented, and the previous record
     * is put back.
     */
    fun reserve(date: Long, cap: Long): AllowanceCharge? {
        val before = current()
        val count = charged(before, date) ?: return null
        if (count >= cap) return null
        if (!save(AllowanceDay(date, count + 1))) {
            write(before)
            return null
        }
        pending = null
        return AllowanceCharge(date)
    }

    /** A presentation error before any impression gives the charge back (AL-9); once only, never after an impression. */
    fun refund(charge: AllowanceCharge) {
        if (charge.impressed || charge.refunded) return
        charge.refunded = true
        val stored = current() ?: return
        if (stored.date == charge.date && stored.count > 0) write(stored.copy(count = stored.count - 1))
    }

    /**
     * The SDK's first impression callback for [charge], with the date read then (AL-4d, AL-11): a date later than the
     * stored one is charged too, as (date, 1); an earlier or equal date changes nothing. Later callbacks are ignored.
     */
    fun impression(charge: AllowanceCharge, date: Long) {
        if (charge.impressed) return
        charge.impressed = true
        val stored = current()
        if (stored == null || date > stored.date) write(AllowanceDay(date, 1))
    }
}
