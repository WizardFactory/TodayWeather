package net.wizardfactory.todayweather.core.domain.ads

/** The persisted pair of the allowance: a local calendar date (ordered as a number) and the count charged on it. */
data class AllowanceDay(val date: Long, val count: Long)

/** One reservation: its date, and whether its first impression callback or its refund has been handled. */
class AllowanceCharge internal constructor(val date: Long) {
    internal var impressed = false
    internal var refunded = false
}

/**
 * The daily allowance of App Open (specs/issue-3246.md "Allowance"): the forecast interstitial's cap store
 * (`ForecastVisits`: durable charge at reservation, refund on a failure before display, charge of a later display date,
 * earlier dates skipped) generalized from one display to a cap of N charges. It keeps its own record, so it never
 * shares the interstitial's allowance (AL-13). [load] reads the stored pair (null: none, a fresh install); [save] writes
 * it durably and answers whether it did. Every read goes to [load], so a restart or a second instance sees the same
 * count.
 */
class DailyAllowance(private val load: () -> AllowanceDay?, private val save: (AllowanceDay) -> Boolean) {
    /** The count charged on [date], or null when [date] is earlier than the stored date (the opportunity is skipped). */
    fun charged(date: Long): Long? {
        val stored = load() ?: return 0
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
     * when the allowance does not permit it or the write failed; then nothing may be presented.
     */
    fun reserve(date: Long, cap: Long): AllowanceCharge? {
        val count = charged(date) ?: return null
        if (count >= cap) return null
        return if (save(AllowanceDay(date, count + 1))) AllowanceCharge(date) else null
    }

    /** A presentation error before any impression gives the charge back (AL-9); once only, never after an impression. */
    fun refund(charge: AllowanceCharge) {
        if (charge.impressed || charge.refunded) return
        charge.refunded = true
        val stored = load() ?: return
        if (stored.date == charge.date && stored.count > 0) save(stored.copy(count = stored.count - 1))
    }

    /**
     * The SDK's first impression callback for [charge], with the date read then (AL-4d, AL-11): a date later than the
     * stored one is charged too, as (date, 1); an earlier or equal date changes nothing. Later callbacks are ignored.
     */
    fun impression(charge: AllowanceCharge, date: Long) {
        if (charge.impressed) return
        charge.impressed = true
        val stored = load()
        if (stored == null || date > stored.date) save(AllowanceDay(date, 1))
    }
}
