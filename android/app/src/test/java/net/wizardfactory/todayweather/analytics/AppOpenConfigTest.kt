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
        assertEquals(AppOpenSettings(false, 30, 1), config.appOpen.value)
    }

    @Test fun RC_10_withoutFirebaseTheDefaultsApply() = runTest {
        val config = RemoteBannerConfig(null, backgroundScope)
        config.load()
        assertEquals(AppOpenSettings.DEFAULT, config.appOpenSettings())
        assertEquals(AppOpenSettings.DEFAULT, config.appOpen.value)
    }

    @Test fun RC_9_aFailedFetchKeepsTheEarlierActivatedValues() = runTest {
        val source = Source(on, null)
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        source.fetch!!(false)
        assertEquals(AppOpenSettings(true, 100, 3), config.appOpenSettings())
        assertEquals(AppOpenSettings(true, 100, 3), config.appOpen.value)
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
        assertEquals(AppOpenSettings(true, 100, 2), config.appOpen.value, "the switch flow follows a late activation")
    }

    @Test fun RC_15_aSwitchTurnedOffByAnActivationReachesTheFlow() = runTest {
        val source = Source(on, mapOf(AppOpenPolicy.ENABLED to "false"))
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertTrue(config.appOpen.value.enabled)
        source.fetch!!(true)
        assertFalse(config.appOpen.value.enabled)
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

    @Test fun anUnreadableSourceKeepsTheLastValues() = runTest {
        var broken = false
        val source = object : RemoteConfigSource by Source(on, null) {
            override fun values(): Map<String, String> = if (broken) throw IllegalStateException("bridge") else on
        }
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertEquals(AppOpenSettings(true, 100, 3), config.appOpenSettings())
        broken = true
        assertEquals(AppOpenSettings(true, 100, 3), config.appOpenSettings())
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
