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
import net.wizardfactory.todayweather.core.domain.ads.RemoteBannerPolicy
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #3258: the App Open keys as a screen's configuration ([RemoteBannerConfig]) hands its activations to the process's
 * reader ([AppOpenRemoteConfig]). Since #3262 the build registers and reads none of the retired native and
 * interstitial keys; older builds' resolution of them was checked here before the retirement (#3258) and stays with
 * those builds (docs/operations/monetization.md).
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
            (RemoteBannerConfig.APP_BANNER_ENABLED to "true"), null)
        val reader = AppOpenRemoteConfig(null)
        val config = screen(source, reader)
        assertEquals(AppOpenSettings(true, 30, 4), reader.current.settings)
        assertTrue(config.policy.value.appBannerEnabled)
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
     * #3262 (plan A3): the redesigned build registers defaults only for the keys it reads, and the retired
     * `tw_native_enabled`, `tw_interstitial_enabled` and `tw_interstitial_chance` change neither the banner's state nor
     * App Open's values, whatever the template serves older builds.
     */
    @Test fun theRetiredNativeAndInterstitialKeysAreNeitherRegisteredNorRead() = runTest {
        val source = Source(emptyMap(), null)
        RemoteBannerConfig(source, backgroundScope).load()
        assertEquals(RemoteBannerPolicy.DEFAULTS.keys + RemoteBannerConfig.APP_BANNER_ENABLED + AppOpenPolicy.DEFAULTS.keys,
            source.defaults.keys)
        for (key in RETIRED) assertFalse(key in source.defaults, key)
        assertEquals(false, source.defaults[RemoteBannerConfig.APP_BANNER_ENABLED])

        fun resolve(values: Map<String, String>): Pair<RemoteBannerConfig.State, AppOpenRemoteConfig.Values> {
            val reader = AppOpenRemoteConfig(null)
            val config = RemoteBannerConfig(Source(values, null), backgroundScope, reader::activated)
            config.load()
            advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
            return config.policy.value to reader.current
        }
        val current = pair + on + (RemoteBannerConfig.APP_BANNER_ENABLED to "true")
        val alone = resolve(current)
        assertTrue(alone.first.appBannerEnabled)
        assertEquals(BannerPolicy(true, 0), alone.first.policy)
        assertEquals(AppOpenSettings(true, 100, 3), alone.second.settings)
        for (legacy in listOf(RETIRED.associateWith { "true" } + ("tw_interstitial_chance" to "100"),
            RETIRED.associateWith { "false" } + ("tw_interstitial_chance" to "0"), RETIRED.associateWith { "invalid" })) {
            assertEquals(alone, resolve(current + legacy), "with $legacy")
        }
    }

    private companion object {
        val RETIRED = listOf("tw_native_enabled", "tw_interstitial_enabled", "tw_interstitial_chance")
    }
}
