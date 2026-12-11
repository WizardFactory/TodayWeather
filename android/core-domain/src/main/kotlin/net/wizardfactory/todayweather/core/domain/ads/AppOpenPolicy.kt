package net.wizardfactory.todayweather.core.domain.ads

/**
 * The App Open values of Remote Config (#3258, specs/issue-3246.md "Remote Config"): the switch, the draw per eligible
 * opportunity as a percentage and the impressions allowed per installation and local calendar day.
 */
data class AppOpenSettings(val enabled: Boolean, val chance: Int, val dailyCap: Long) {
    companion object {
        /** Before any activation and without Remote Config (RC-10). */
        val DEFAULT = AppOpenSettings(enabled = false, chance = AppOpenPolicy.DEFAULT_CHANCE, dailyCap = AppOpenPolicy.DEFAULT_DAILY_CAP)
    }
}

/**
 * The App Open rules shared with the iOS app (specs/issue-3246.md "App Open"): parsing of the three keys and the
 * evaluation order of one opportunity.
 */
object AppOpenPolicy {
    const val ENABLED = "tw_app_open_enabled"
    const val CHANCE = "tw_app_open_chance"
    const val DAILY_CAP = "tw_app_open_daily_cap"
    const val DEFAULT_CHANCE = 30
    const val DEFAULT_DAILY_CAP = 1L

    /** A loaded ad older than this is discarded (Google: App Open ads time out after four hours). */
    const val MAX_AGE_MS = 4 * 60 * 60 * 1000L

    /** The in-app defaults (`setDefaults`). */
    val DEFAULTS: Map<String, Any> = mapOf(ENABLED to false, CHANCE to DEFAULT_CHANCE.toLong(), DAILY_CAP to DEFAULT_DAILY_CAP)

    /** Each key on its own (RC-7): an absent or invalid value gives that key's default. */
    fun parse(values: Map<String, String?>): AppOpenSettings =
        AppOpenSettings(values[ENABLED] == "true", chance(values[CHANCE]), dailyCap(values[DAILY_CAP]))

    /** ASCII digits from 0 to 100, leading zeros allowed (RC-3, RC-4). */
    fun chance(value: String?): Int {
        val digits = significantDigits(value) ?: return DEFAULT_CHANCE
        if (digits.length > 3) return DEFAULT_CHANCE
        val n = if (digits.isEmpty()) 0 else digits.toInt()
        return if (n <= 100) n else DEFAULT_CHANCE
    }

    /** ASCII digits of any length, as a 64-bit count that saturates at [Long.MAX_VALUE] (RC-5, RC-6, RC-6a). */
    fun dailyCap(value: String?): Long {
        val digits = significantDigits(value) ?: return DEFAULT_DAILY_CAP
        if (digits.isEmpty()) return 0
        if (digits.length > MAX_LONG_DIGITS) return Long.MAX_VALUE
        return digits.toLongOrNull() ?: Long.MAX_VALUE
    }

    /** The digits without leading zeros (empty for zero), or null unless [value] is one or more ASCII digits. */
    private fun significantDigits(value: String?): String? {
        if (value.isNullOrEmpty() || !value.all { it in '0'..'9' }) return null
        return value.trimStart('0')
    }

    private const val MAX_LONG_DIGITS = 19

    /** Where an evaluation stopped; only [SHOW] presents. */
    enum class Outcome { GATED, NO_AD, EXPIRED, NO_ALLOWANCE, NOT_DRAWN, SHOW }

    /**
     * One opportunity, in the spec's order, stopping at the first failure without drawing: the gates (consent, the
     * all-ads switch, the App Open switch, no privacy form), a loaded ad younger than [MAX_AGE_MS] ([adAgeMs] null: none),
     * the [allowance], then one [draw] of an integer from 0 to 99; it shows when the draw is below [chance].
     */
    fun evaluate(gatesOpen: Boolean, adAgeMs: Long?, allowance: () -> Boolean, chance: Int, draw: () -> Int): Outcome {
        if (!gatesOpen) return Outcome.GATED
        if (adAgeMs == null) return Outcome.NO_AD
        if (adAgeMs >= MAX_AGE_MS) return Outcome.EXPIRED
        if (!allowance()) return Outcome.NO_ALLOWANCE
        return if (draw() < chance) Outcome.SHOW else Outcome.NOT_DRAWN
    }

    private val UNIT = Regex("ca-app-pub-[0-9]{16}/[0-9]{10}")
    private const val SAMPLE_PUBLISHER = "3940256099942544"

    /**
     * An AdMob unit App Open may request (spec "Units"): absent or malformed turns App Open off; a release build also
     * refuses Google's sample publisher, as the release checks refuse sample units.
     */
    fun unitUsable(unitId: String, release: Boolean): Boolean =
        UNIT.matches(unitId) && !(release && SAMPLE_PUBLISHER in unitId)
}

/** How the app was entered, from its existing intent routing. */
enum class EntryRoute { LAUNCHER, WIDGET, NOTIFICATION, DEEP_LINK }

/** What the app knows about an entry when it classifies it (specs/issue-3246.md "Opportunities"). */
data class EntrySignal(
    /** A process-level foreground transition; false for activity recreation, dialogs and duplicate signals (E-3, E-4, E-5, E-11). */
    val transition: Boolean,
    /** The return lands on a full-screen ad, or one was being presented (E-6, E-10). */
    val fromAd: Boolean,
    /** The return follows a hand-off the app started or an ad click-through (E-9, E-10). */
    val handoff: Boolean,
    /** The route of the entry intent (E-8). */
    val route: EntryRoute,
    /** First-use setup is done; null while the saved state is not read yet (E-7, checked again at evaluation). */
    val setupDone: Boolean?,
)

object AppOpenEntries {
    /** One opportunity (E-1, E-2) or none. */
    fun isOpportunity(signal: EntrySignal): Boolean = with(signal) {
        transition && !fromAd && !handoff && route == EntryRoute.LAUNCHER && setupDone != false
    }
}
