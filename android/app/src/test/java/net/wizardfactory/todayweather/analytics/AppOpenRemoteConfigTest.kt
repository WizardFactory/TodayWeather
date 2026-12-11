package net.wizardfactory.todayweather.analytics

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * App Open's process-level Remote Config reader (#3258, plan "State ownership"): it takes every activation of the
 * process, from its own stored-value load and from every screen's fetch, at any time; the screens' banner
 * configuration keeps its pre-#3258 timing.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppOpenRemoteConfigTest {
    /** Firebase's activated values, shared by every reader of the process; each call answers when the test says. */
    private class Firebase(var activated: Map<String, String>) {
        var defaults: Map<String, Any> = emptyMap()
        var reads = 0
        fun source(onFetch: () -> Map<String, String>? = { null }) = Source(onFetch)

        inner class Source(private val onFetch: () -> Map<String, String>?) : RemoteConfigSource {
            private var activation: (() -> Unit)? = null
            private var fetching: (() -> Unit)? = null
            val fetchRequested get() = fetching != null
            fun activate() = activation!!()
            fun fetch() = fetching!!()
            override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) {
                this@Firebase.defaults = defaults
                done(true)
            }
            override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
            override fun loadActivated(done: (Boolean) -> Unit) {
                activation = { done(true) }
            }
            override fun fetchAndActivate(done: (Boolean) -> Unit) {
                fetching = { onFetch()?.let { activated = it }; done(true) }
            }
            override fun values(): Map<String, String> {
                reads++
                return defaults.mapValues { it.value.toString() } + activated
            }
        }
    }

    private val pair = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0")
    private val on = mapOf(AppOpenPolicy.ENABLED to "true", AppOpenPolicy.CHANCE to "100", AppOpenPolicy.DAILY_CAP to "3")

    @Test fun RC_10_beforeAnyActivationAndWithoutFirebaseTheDefaultsApply() {
        assertEquals(AppOpenRemoteConfig.Values.DEFAULT, AppOpenRemoteConfig(null).also { it.start() }.current)
        assertEquals(AppOpenRemoteConfig.Values(allAds = true, settings = AppOpenSettings(false, 30, 1)), AppOpenRemoteConfig.Values.DEFAULT)
        val firebase = Firebase(pair + on)
        val reader = AppOpenRemoteConfig(firebase.source())
        reader.start()
        assertEquals(AppOpenRemoteConfig.Values.DEFAULT, reader.current, "the stored values have not loaded")
    }

    /** CODEX-3265-14: the stored activation reaches App Open whenever it answers; there is no deadline for App Open. */
    @Test fun RC_9_theStoredActivationAppliesWheneverItAnswers() {
        val firebase = Firebase(pair + on)
        val source = firebase.source()
        val reader = AppOpenRemoteConfig(source)
        var changes = 0
        reader.onChange = { changes++ }
        reader.start()
        source.activate()
        assertEquals(AppOpenRemoteConfig.Values(true, AppOpenSettings(true, 100, 3)), reader.current)
        assertEquals(1, changes)
    }

    /** CODEX-3265-20: every screen's activation reaches the process's one reader, also a fetch after the deadline. */
    @Test fun RC_11_RC_15_anActivationOfAnyScreenReachesTheOneReader() = runTest {
        val firebase = Firebase(pair + on)
        val reader = AppOpenRemoteConfig(firebase.source()).also { it.start() }
        val first = firebase.source()
        val second = firebase.source(onFetch = { pair + on + ("tw_banner_enabled" to "false") })
        RemoteBannerConfig(first, backgroundScope, reader::activated).load()
        RemoteBannerConfig(second, backgroundScope, reader::activated).load()
        first.activate()
        second.activate()
        assertTrue(reader.current.allAds)
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        second.fetch()
        assertFalse(reader.current.allAds, "the second screen's late fetch turned every format off for App Open")
        assertEquals(AppOpenSettings(true, 100, 3), reader.current.settings)
    }

    @Test fun RC_7_RC_13_eachKeyFallsBackAndAnInvalidPairKeepsTheLastValidAllAds() {
        val reader = AppOpenRemoteConfig(null)
        reader.activated(mapOf("tw_banner_enabled" to "false", "tw_banner_delay_seconds" to "0") + on + (AppOpenPolicy.CHANCE to "30%"))
        assertEquals(AppOpenRemoteConfig.Values(false, AppOpenSettings(true, 30, 3)), reader.current)
        reader.activated(mapOf("tw_banner_enabled" to "maybe", "tw_banner_delay_seconds" to "0") + on)
        assertFalse(reader.current.allAds, "RC-13: the invalid pair keeps the last valid off")
        assertEquals(AppOpenSettings(true, 100, 3), reader.current.settings)
    }

    /** RC-8 (CODEX-3265-13): one activation that changes both is one change: no reader ever holds one without the other. */
    @Test fun RC_8_oneActivationIsOneChange() {
        val reader = AppOpenRemoteConfig(null)
        reader.activated(pair + (AppOpenPolicy.ENABLED to "false"))
        val seen = mutableListOf<AppOpenRemoteConfig.Values>()
        reader.onChange = { seen += reader.current }
        reader.activated(mapOf("tw_banner_enabled" to "false", "tw_banner_delay_seconds" to "0") + on)
        assertEquals(listOf(AppOpenRemoteConfig.Values(false, AppOpenSettings(true, 100, 3))), seen)
    }

    /** CODEX-3265-3: a decision reads the reader's value; Firebase's cache is read only in activation callbacks. */
    @Test fun RC_11_decisionsReadNoCache() {
        val firebase = Firebase(pair + on)
        val source = firebase.source()
        val reader = AppOpenRemoteConfig(source).also { it.start() }
        assertEquals(0, firebase.reads, "nothing read before the stored values loaded")
        source.activate()
        val afterLoad = firebase.reads
        repeat(10) { reader.current }
        assertEquals(afterLoad, firebase.reads)
    }

    /**
     * CODEX-3265-18: the screen's configuration keeps its pre-#3258 timing: when the stored values load after the 12 s
     * deadline, no fetch starts; a fetch started before the deadline and answering after it leaves the finished banner
     * policy as it was and reaches App Open's reader only. (Until #3262 the late fetch also set `tw_interstitial_chance`.)
     */
    @Test fun aFetchIsNotStartedAfterTheDeadlineAndALateAnswerOnlyReachesAppOpen() = runTest {
        val firebase = Firebase(pair)
        val late = firebase.source(onFetch = { pair + on })
        val lateActivations = mutableListOf<Map<String, String>>()
        val config = RemoteBannerConfig(late, backgroundScope) { lateActivations += it }
        config.load()
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        val finished = config.policy.value
        late.activate()
        assertFalse(late.fetchRequested, "no fetch starts after the deadline")
        assertEquals(finished, config.policy.value)
        assertEquals(emptyList(), lateActivations, "the screen ignores it; App Open's reader loads the stored values itself")

        val early = firebase.source(onFetch = { mapOf("tw_banner_enabled" to "false", "tw_banner_delay_seconds" to "0") + on })
        val reader = AppOpenRemoteConfig(null)
        val other = RemoteBannerConfig(early, backgroundScope, reader::activated)
        other.load()
        early.activate()
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        val before = other.policy.value
        early.fetch()
        assertEquals(before, other.policy.value, "the finished banner policy stays")
        assertFalse(reader.current.allAds, "a fetch started before the deadline still reaches App Open")
        assertTrue(reader.current.settings.enabled)
    }

    @Test fun RC_10_theScreensRegisterTheAppOpenDefaults() = runTest {
        val firebase = Firebase(emptyMap())
        RemoteBannerConfig(firebase.source(), backgroundScope).load()
        assertEquals(false, firebase.defaults[AppOpenPolicy.ENABLED])
        assertEquals(30L, firebase.defaults[AppOpenPolicy.CHANCE])
        assertEquals(1L, firebase.defaults[AppOpenPolicy.DAILY_CAP])
        assertNull(firebase.defaults["unrelated"])
    }
}
