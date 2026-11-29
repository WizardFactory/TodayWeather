package net.wizardfactory.todayweather.analytics

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.BannerPolicy
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #3258: the App Open keys in Remote Config (specs/issue-3246.md "Remote Config"). Their activated values are read at each
 * opportunity; the legacy keys of older builds resolve as before with the App Open keys present.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppOpenConfigTest {
    /** Answers like Firebase: `getAll` returns the registered defaults overlaid by the activated values. */
    private class Source(var activated: Map<String, String>, val fetched: Map<String, String>?) : RemoteConfigSource {
        var defaults: Map<String, Any> = emptyMap()
        var fetch: ((Boolean) -> Unit)? = null
        override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) {
            this.defaults = defaults
            done(true)
        }
        override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
        override fun loadActivated(done: (Boolean) -> Unit) = done(true)
        override fun fetchAndActivate(done: (Boolean) -> Unit) {
            fetch = { ok -> if (ok) fetched?.let { activated = it }; done(ok) }
        }
        override fun values() = defaults.mapValues { it.value.toString() } + activated
    }

    private val on = mapOf(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "100", AppOpenPolicy.DAILY_CAP to "3")

    @Test fun RC_10_theDefaultsAreRegisteredAndApplyWithoutAnActivation() = runTest {
        val source = Source(emptyMap(), null)
        val config = RemoteBannerConfig(source, backgroundScope)
        assertEquals(AppOpenSettings.DEFAULT, config.appOpenSettings())
        config.load()
        assertEquals(false, source.defaults[AppOpenPolicy.ENABLED])
        assertEquals(30L, source.defaults[AppOpenPolicy.CHANCE])
        assertEquals(1L, source.defaults[AppOpenPolicy.DAILY_CAP])
        assertEquals(AppOpenSettings(false, 30, 1), config.appOpenSettings())
        assertEquals(AppOpenSettings(false, 30, 1), config.appOpen.value.settings)
    }

    @Test fun RC_10_withoutFirebaseTheDefaultsApply() = runTest {
        val config = RemoteBannerConfig(null, backgroundScope)
        config.load()
        assertEquals(AppOpenSettings.DEFAULT, config.appOpenSettings())
        assertEquals(AppOpenSettings.DEFAULT, config.appOpen.value.settings)
    }

    @Test fun RC_9_aFailedFetchKeepsTheEarlierActivatedValues() = runTest {
        val source = Source(on, null)
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        source.fetch!!(false)
        assertEquals(AppOpenSettings(true, 100, 3), config.appOpenSettings())
        assertEquals(AppOpenSettings(true, 100, 3), config.appOpen.value.settings)
    }

    @Test fun RC_11_valuesActivatedInTheRunningProcessApplyToTheNextOpportunity() = runTest {
        val source = Source(mapOf(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "30", AppOpenPolicy.DAILY_CAP to "2"),
            mapOf(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "100", AppOpenPolicy.DAILY_CAP to "2"))
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertEquals(30, config.appOpenSettings().chance)
        // The fetch answers after the 12 s policy timeout: the finished policy stays, App Open reads the activation.
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        val finished = config.policy.value
        source.fetch!!(true)
        assertEquals(finished, config.policy.value)
        assertEquals(AppOpenSettings(true, 100, 2), config.appOpenSettings())
        assertEquals(AppOpenSettings(true, 100, 2), config.appOpen.value.settings, "the switch flow follows a late activation")
    }

    @Test fun RC_15_aSwitchTurnedOffByAnActivationReachesTheFlow() = runTest {
        val source = Source(on, mapOf(AppOpenPolicy.ENABLED to "false"))
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertTrue(config.appOpen.value.settings.enabled)
        source.fetch!!(true)
        assertFalse(config.appOpen.value.settings.enabled)
        assertFalse(config.appOpenSettings().enabled)
    }

    @Test fun RC_7_invalidAppOpenValuesFallBackPerKeyAndLeaveTheOtherFormatsAlone() = runTest {
        val source = Source(mapOf(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "30%", AppOpenPolicy.DAILY_CAP to "4",
            RemoteBannerConfig.NATIVE_ENABLED to "false"), null)
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertEquals(AppOpenSettings(true, 30, 4), config.appOpenSettings())
        assertFalse(config.policy.value.nativeEnabled)
    }

    /**
     * CODEX-3265-3: an opportunity reads the values the activation callbacks applied, never Firebase's cache (`getAll`
     * can wait on the main thread before Firebase has initialized).
     */
    @Test fun RC_11_anOpportunityReadsTheAppliedValuesNotTheCache() = runTest {
        var reads = 0
        var ready = false
        val inner = Source(on, null)
        val source = object : RemoteConfigSource by inner {
            override fun loadActivated(done: (Boolean) -> Unit) {
                ready = true
                inner.loadActivated(done)
            }
            override fun values(): Map<String, String> {
                check(ready) { "the cache is read before the activated values were loaded" }
                reads++
                return inner.values()
            }
        }
        val config = RemoteBannerConfig(source, backgroundScope)
        assertEquals(AppOpenSettings.DEFAULT, config.appOpenSettings(), "before the load: the defaults, without a read")
        config.load()
        val afterLoad = reads
        repeat(10) { assertEquals(AppOpenSettings(true, 100, 3), config.appOpenSettings()) }
        assertEquals(afterLoad, reads)
    }

    /** RC-8, RC-15 (CODEX-3265-2): an all-ads switch-off activated after the 12 s timeout reaches App Open. */
    @Test fun RC_8_RC_15_anAllAdsOffActivatedAfterTheTimeoutStopsAppOpen() = runTest {
        val pair = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0")
        val source = Source(pair + on, pair + on + ("tw_banner_enabled" to "false"))
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        assertTrue(config.appOpenAllowed(consent = true))
        val finished = config.policy.value
        source.fetch!!(true)
        assertFalse(config.appOpen.value.allAds)
        assertFalse(config.appOpenAllowed(consent = true))
        assertEquals(finished, config.policy.value, "the banner keeps its finished policy (existing timeout behaviour)")
    }

    @Test fun RC_13_anInvalidPairAfterAValidOffKeepsAppOpenOff() = runTest {
        val off = mapOf("tw_banner_enabled" to "false", "tw_banner_delay_seconds" to "0")
        val invalid = mapOf("tw_banner_enabled" to "maybe", "tw_banner_delay_seconds" to "0")
        // Within the deadline and after it.
        for (late in listOf(false, true)) {
            val source = Source(off + on, invalid + on)
            val config = RemoteBannerConfig(source, backgroundScope)
            config.load()
            assertFalse(config.appOpen.value.allAds, "late $late: the stored valid off")
            if (late) advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
            source.fetch!!(true)
            assertFalse(config.appOpen.value.allAds, "late $late: the invalid pair keeps the last valid off")
            assertFalse(config.appOpenAllowed(consent = true))
        }
    }

    @Test fun RC_8_theAllAdsGateNeedsTheFinishedPolicyAndConsent() = runTest {
        val pair = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0")
        val source = Source(pair + on, null)
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertFalse(config.appOpenAllowed(consent = true), "the fetch has not answered: the policy is not final")
        source.fetch!!(true)
        assertTrue(config.appOpenAllowed(consent = true))
        assertFalse(config.appOpenAllowed(consent = false))
    }

    /**
     * Older builds (spec "Older builds"): the template with the App Open keys and the redesigned builds' conditional
     * `tw_app_banner_enabled=true` leaves `tw_native_enabled`, `tw_interstitial_enabled`, `tw_interstitial_chance`
     * and `tw_app_banner_enabled` resolving as before.
     */
    @Test fun olderBuildsResolveTheLegacyKeysAsBeforeWithTheAppOpenKeysPresent() = runTest {
        val legacy = mapOf(
            "tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0",
            RemoteBannerConfig.NATIVE_ENABLED to "false", RemoteBannerConfig.INTERSTITIAL_ENABLED to "true",
            RemoteBannerConfig.INTERSTITIAL_CHANCE to "45", RemoteBannerConfig.APP_BANNER_ENABLED to "true",
        )
        fun resolve(values: Map<String, String>): Triple<RemoteBannerConfig.State, Int, RemoteBannerConfig> {
            val config = RemoteBannerConfig(Source(values, null), backgroundScope)
            config.load()
            advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
            return Triple(config.policy.value, config.interstitialChance, config)
        }
        val (before, beforeChance) = resolve(legacy)
        for (appOpen in listOf(on, mapOf(AppOpenPolicy.ENABLED to "false", AppOpenPolicy.CHANCE to "x", AppOpenPolicy.DAILY_CAP to "-1"))) {
            val (after, afterChance, config) = resolve(legacy + appOpen)
            assertEquals(before, after, "format switches and banner policy with $appOpen")
            assertEquals(beforeChance, afterChance)
            assertEquals(45, afterChance)
            assertFalse(after.nativeEnabled)
            assertTrue(after.interstitialEnabled)
            assertTrue(after.appBannerEnabled)
            assertEquals(BannerPolicy(true, 0), after.policy)
            assertEquals(AppOpenPolicy.parse(appOpen), config.appOpenSettings())
        }
        // The defaults of the keys older builds read are unchanged.
        val source = Source(emptyMap(), null)
        RemoteBannerConfig(source, backgroundScope).load()
        assertEquals(true, source.defaults[RemoteBannerConfig.NATIVE_ENABLED])
        assertEquals(true, source.defaults[RemoteBannerConfig.INTERSTITIAL_ENABLED])
        assertEquals(false, source.defaults[RemoteBannerConfig.APP_BANNER_ENABLED])
        assertEquals(30, source.defaults[RemoteBannerConfig.INTERSTITIAL_CHANCE])
    }
}
