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
 * #3258: the App Open keys as a screen's configuration ([RemoteBannerConfig]) hands its activations to the process's
 * reader ([AppOpenRemoteConfig]); the legacy keys of older builds resolve as before with the App Open keys present.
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

    private val pair = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0")
    private val on = mapOf(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "100", AppOpenPolicy.DAILY_CAP to "3")

    private fun kotlinx.coroutines.test.TestScope.screen(source: Source, reader: AppOpenRemoteConfig) =
        RemoteBannerConfig(source, backgroundScope, reader::activated).also { it.load() }

    @Test fun RC_10_theDefaultsAreRegisteredAndApplyWithoutAnActivation() = runTest {
        val source = Source(emptyMap(), null)
        val reader = AppOpenRemoteConfig(null)
        screen(source, reader)
        assertEquals(false, source.defaults[AppOpenPolicy.ENABLED])
        assertEquals(30L, source.defaults[AppOpenPolicy.CHANCE])
        assertEquals(1L, source.defaults[AppOpenPolicy.DAILY_CAP])
        assertEquals(AppOpenSettings(false, 30, 1), reader.current.settings)
    }

    @Test fun RC_9_aFailedFetchKeepsTheEarlierActivatedValues() = runTest {
        val source = Source(pair + on, null)
        val reader = AppOpenRemoteConfig(null)
        screen(source, reader)
        source.fetch!!(false)
        assertEquals(AppOpenSettings(true, 100, 3), reader.current.settings)
    }

    @Test fun RC_11_valuesActivatedInTheRunningProcessApplyToTheNextOpportunity() = runTest {
        val source = Source(pair + on + (AppOpenPolicy.CHANCE to "30") + (AppOpenPolicy.DAILY_CAP to "2"),
            pair + on + (AppOpenPolicy.DAILY_CAP to "2"))
        val reader = AppOpenRemoteConfig(null)
        val config = screen(source, reader)
        assertEquals(30, reader.current.settings.chance)
        // The fetch started before the deadline answers after it: the finished policy stays, App Open takes it.
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        val finished = config.policy.value
        source.fetch!!(true)
        assertEquals(finished, config.policy.value)
        assertEquals(AppOpenSettings(true, 100, 2), reader.current.settings)
    }

    @Test fun RC_15_aSwitchTurnedOffByAnActivationReachesTheReader() = runTest {
        val source = Source(pair + on, pair + (AppOpenPolicy.ENABLED to "false"))
        val reader = AppOpenRemoteConfig(null)
        var changes = 0
        reader.onChange = { changes++ }
        screen(source, reader)
        assertTrue(reader.current.settings.enabled)
        source.fetch!!(true)
        assertFalse(reader.current.settings.enabled)
        assertEquals(2, changes)
    }

    @Test fun RC_7_invalidAppOpenValuesFallBackPerKeyAndLeaveTheOtherFormatsAlone() = runTest {
        val source = Source(pair + on + (AppOpenPolicy.CHANCE to "30%") + (AppOpenPolicy.DAILY_CAP to "4") +
            (RemoteBannerConfig.NATIVE_ENABLED to "false"), null)
        val reader = AppOpenRemoteConfig(null)
        val config = screen(source, reader)
        assertEquals(AppOpenSettings(true, 30, 4), reader.current.settings)
        assertFalse(config.policy.value.nativeEnabled)
    }

    /** RC-8, RC-15: an all-ads switch-off from a fetch that answers after the deadline reaches App Open. */
    @Test fun RC_8_RC_15_anAllAdsOffActivatedAfterTheTimeoutStopsAppOpen() = runTest {
        val source = Source(pair + on, pair + on + ("tw_banner_enabled" to "false"))
        val reader = AppOpenRemoteConfig(null)
        val config = screen(source, reader)
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        assertTrue(reader.current.allAds)
        val finished = config.policy.value
        source.fetch!!(true)
        assertFalse(reader.current.allAds)
        assertEquals(finished, config.policy.value, "the banner keeps its finished policy (pre-#3258 timing)")
    }

    @Test fun RC_13_anInvalidPairAfterAValidOffKeepsAppOpenOff() = runTest {
        val off = mapOf("tw_banner_enabled" to "false", "tw_banner_delay_seconds" to "0")
        val invalid = mapOf("tw_banner_enabled" to "maybe", "tw_banner_delay_seconds" to "0")
        for (late in listOf(false, true)) {
            val source = Source(off + on, invalid + on)
            val reader = AppOpenRemoteConfig(null)
            screen(source, reader)
            assertFalse(reader.current.allAds, "late $late: the stored valid off")
            if (late) advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
            source.fetch!!(true)
            assertFalse(reader.current.allAds, "late $late: the invalid pair keeps the last valid off")
        }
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
        fun resolve(values: Map<String, String>): Triple<RemoteBannerConfig.State, Int, AppOpenRemoteConfig> {
            val reader = AppOpenRemoteConfig(null)
            val config = RemoteBannerConfig(Source(values, null), backgroundScope, reader::activated)
            config.load()
            advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
            return Triple(config.policy.value, config.interstitialChance, reader)
        }
        val (before, beforeChance) = resolve(legacy)
        for (appOpen in listOf(on, mapOf(AppOpenPolicy.ENABLED to "false", AppOpenPolicy.CHANCE to "x", AppOpenPolicy.DAILY_CAP to "-1"))) {
            val (after, afterChance, reader) = resolve(legacy + appOpen)
            assertEquals(before, after, "format switches and banner policy with $appOpen")
            assertEquals(beforeChance, afterChance)
            assertEquals(45, afterChance)
            assertFalse(after.nativeEnabled)
            assertTrue(after.interstitialEnabled)
            assertTrue(after.appBannerEnabled)
            assertEquals(BannerPolicy(true, 0), after.policy)
            assertEquals(AppOpenPolicy.parse(appOpen), reader.current.settings)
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
