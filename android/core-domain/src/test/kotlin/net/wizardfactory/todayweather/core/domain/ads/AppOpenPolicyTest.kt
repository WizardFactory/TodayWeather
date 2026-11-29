package net.wizardfactory.todayweather.core.domain.ads

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy.Outcome
import org.junit.Test

/** The App Open Remote Config keys, the evaluation order and the entry classification (specs/issue-3246.md, #3258). */
class AppOpenPolicyTest {
    private fun parse(vararg values: Pair<String, String>) = AppOpenPolicy.parse(values.toMap())

    @Test fun RC_1_onlyTrueTurnsTheSwitchOn() {
        assertTrue(parse(AppOpenPolicy.ENABLED to "true").enabled)
    }

    @Test fun RC_2_anythingElseLeavesItOff() {
        for (value in listOf("false", "", "TRUE", "1", " true", "true ")) {
            assertFalse(parse(AppOpenPolicy.ENABLED to value).enabled, "value '$value'")
        }
        assertFalse(parse().enabled, "absent")
    }

    @Test fun RC_3_validChances() {
        for ((value, expected) in listOf("0" to 0, "30" to 30, "100" to 100, "050" to 50, "0100" to 100)) {
            assertEquals(expected, parse(AppOpenPolicy.CHANCE to value).chance, "value '$value'")
        }
    }

    @Test fun RC_4_invalidChancesUse30() {
        for (value in listOf("", "101", "-1", "3.5", " 30", "30%", "+5", "٣٠", "99999999999999999999", "true")) {
            assertEquals(30, parse(AppOpenPolicy.CHANCE to value).chance, "value '$value'")
        }
        assertEquals(30, parse().chance, "absent")
    }

    @Test fun RC_5_validCaps() {
        for ((value, expected) in listOf("0" to 0L, "1" to 1L, "3" to 3L)) {
            assertEquals(expected, parse(AppOpenPolicy.DAILY_CAP to value).dailyCap, "value '$value'")
        }
    }

    @Test fun RC_6_invalidCapsUse1() {
        for (value in listOf("", "-1", "x", "1.5", " 1", "1 ", "+2", "٣")) {
            assertEquals(1L, parse(AppOpenPolicy.DAILY_CAP to value).dailyCap, "value '$value'")
        }
        assertEquals(1L, parse().dailyCap, "absent")
    }

    @Test fun RC_6a_largeCapsKeepTheirValue() {
        val cases = listOf(
            "2147483648" to 2147483648L,
            "99999999999" to 99999999999L,
            "99999999999999999999" to Long.MAX_VALUE,
            "9223372036854775807" to Long.MAX_VALUE,
            "9223372036854775808" to Long.MAX_VALUE,
            "0002" to 2L,
            "00000000000000000000000000000003" to 3L,
            "000" to 0L,
        )
        for ((value, expected) in cases) assertEquals(expected, parse(AppOpenPolicy.DAILY_CAP to value).dailyCap, "value '$value'")
    }

    @Test fun RC_7_eachKeyFallsBackIndependently() {
        assertEquals(AppOpenSettings(true, 30, 5), parse(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "3.5",
            AppOpenPolicy.DAILY_CAP to "5"))
        assertEquals(AppOpenSettings(true, 70, 1), parse(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "70",
            AppOpenPolicy.DAILY_CAP to "x"))
        assertEquals(AppOpenSettings(false, 70, 5), parse(AppOpenPolicy.ENABLED to "yes", AppOpenPolicy.CHANCE to "70",
            AppOpenPolicy.DAILY_CAP to "5"))
    }

    @Test fun RC_10_theDefaultsAreOff30And1() {
        assertEquals(AppOpenSettings(enabled = false, chance = 30, dailyCap = 1), AppOpenSettings.DEFAULT)
        assertEquals(AppOpenSettings.DEFAULT, AppOpenPolicy.parse(emptyMap()))
        assertEquals(mapOf<String, Any>(AppOpenPolicy.ENABLED to false, AppOpenPolicy.CHANCE to 30L, AppOpenPolicy.DAILY_CAP to 1L),
            AppOpenPolicy.DEFAULTS)
    }

    // Evaluation order: gates, a fresh ad, the allowance, then one draw.

    private class Draws(private val r: Int) : () -> Int {
        var count = 0
        override fun invoke(): Int {
            count++
            return r
        }
    }

    private fun evaluate(
        gates: Boolean = true,
        adAgeMs: Long? = 0,
        allowance: Boolean = true,
        chance: Int = 30,
        draw: Draws = Draws(0),
    ): Outcome {
        var allowanceRead = false
        val outcome = AppOpenPolicy.evaluate(gates, adAgeMs, { allowanceRead = true; allowance }, chance, draw)
        if (outcome == Outcome.GATED || outcome == Outcome.NO_AD || outcome == Outcome.EXPIRED) {
            assertFalse(allowanceRead, "the allowance is not read after an earlier failure")
        }
        return outcome
    }

    @Test fun AO_1_chance0NeverShows() {
        for (r in 0..99) assertEquals(Outcome.NOT_DRAWN, evaluate(chance = 0, draw = Draws(r)), "r $r")
    }

    @Test fun AO_2_chance100Shows() {
        for (r in 0..99) assertEquals(Outcome.SHOW, evaluate(chance = 100, draw = Draws(r)), "r $r")
    }

    @Test fun AO_3_chance30BoundaryIsRBelowChance() {
        assertEquals(Outcome.SHOW, evaluate(chance = 30, draw = Draws(29)))
        assertEquals(Outcome.NOT_DRAWN, evaluate(chance = 30, draw = Draws(30)))
    }

    @Test fun AO_4_noLoadedAdStopsWithoutADraw() {
        val draws = Draws(0)
        assertEquals(Outcome.NO_AD, evaluate(adAgeMs = null, chance = 100, draw = draws))
        assertEquals(0, draws.count)
    }

    @Test fun AO_5_anAdLoaded4HoursAgoOrMoreIsExpired() {
        val draws = Draws(0)
        assertEquals(Outcome.EXPIRED, evaluate(adAgeMs = AppOpenPolicy.MAX_AGE_MS, chance = 100, draw = draws))
        assertEquals(Outcome.EXPIRED, evaluate(adAgeMs = AppOpenPolicy.MAX_AGE_MS + 1, chance = 100, draw = draws))
        assertEquals(0, draws.count)
        assertEquals(Outcome.SHOW, evaluate(adAgeMs = AppOpenPolicy.MAX_AGE_MS - 1, chance = 100))
        assertEquals(4 * 60 * 60 * 1000L, AppOpenPolicy.MAX_AGE_MS)
    }

    @Test fun AO_8_oneEvaluationDrawsAtMostOnce() {
        for (chance in listOf(0, 30, 100)) {
            val draws = Draws(50)
            evaluate(chance = chance, draw = draws)
            assertEquals(1, draws.count, "chance $chance")
        }
    }

    @Test fun RC_8_aClosedGateStopsBeforeEverything() {
        val draws = Draws(0)
        assertEquals(Outcome.GATED, evaluate(gates = false, chance = 100, draw = draws))
        assertEquals(0, draws.count)
    }

    @Test fun AL_7_noAllowanceStopsBeforeTheDraw() {
        val draws = Draws(0)
        assertEquals(Outcome.NO_ALLOWANCE, evaluate(allowance = false, chance = 100, draw = draws))
        assertEquals(0, draws.count)
    }

    // Units (spec "Units"): an absent or malformed unit turns App Open off; release builds refuse Google's sample unit.

    @Test fun unitsAbsentOrMalformedTurnAppOpenOff() {
        val test = "ca-app-pub-3940256099942544/9257395921"
        assertTrue(AppOpenPolicy.unitUsable(test, release = false))
        assertFalse(AppOpenPolicy.unitUsable(test, release = true), "a release build never requests Google's sample unit")
        assertTrue(AppOpenPolicy.unitUsable("ca-app-pub-1234567890123456/1234567890", release = true))
        for (bad in listOf("", " ", "ca-app-pub-1234567890123456", "ca-app-pub-1234567890123456/12345", "ca-app-pub-1234567890123456~1234567890",
            " ca-app-pub-1234567890123456/1234567890", "ca-app-pub-1234567890123456/1234567890 ", "TW_ADMOB_APP_OPEN_ANDROID")) {
            assertFalse(AppOpenPolicy.unitUsable(bad, release = true), "release '$bad'")
            assertFalse(AppOpenPolicy.unitUsable(bad, release = false), "debug '$bad'")
        }
    }

    // Opportunities (E-1 .. E-11).

    private fun signal(
        transition: Boolean = true,
        fromAd: Boolean = false,
        handoff: Boolean = false,
        route: EntryRoute = EntryRoute.LAUNCHER,
        setupDone: Boolean? = true,
    ) = EntrySignal(transition, fromAd, handoff, route, setupDone)

    @Test fun E_1_E_2_aLauncherEntryOrAReturnFromTheBackgroundIsAnOpportunity() {
        assertTrue(AppOpenEntries.isOpportunity(signal()))
        assertTrue(AppOpenEntries.isOpportunity(signal(setupDone = null)), "a cold start whose saved state is not read yet")
    }

    @Test fun E_3_E_4_E_5_E_11_noProcessLevelTransitionIsNoOpportunity() {
        assertFalse(AppOpenEntries.isOpportunity(signal(transition = false)))
    }

    @Test fun E_6_E_10_aReturnToAnAdIsNoOpportunity() {
        assertFalse(AppOpenEntries.isOpportunity(signal(fromAd = true)))
    }

    @Test fun E_7_firstUseSetupIsNoOpportunity() {
        assertFalse(AppOpenEntries.isOpportunity(signal(setupDone = false)))
    }

    @Test fun E_8_widgetNotificationAndDeepLinkEntriesAreNoOpportunity() {
        for (route in listOf(EntryRoute.WIDGET, EntryRoute.NOTIFICATION, EntryRoute.DEEP_LINK)) {
            assertFalse(AppOpenEntries.isOpportunity(signal(route = route)), "$route")
        }
    }

    @Test fun E_9_aReturnFromAHandOffIsNoOpportunity() {
        assertFalse(AppOpenEntries.isOpportunity(signal(handoff = true)))
    }
}
