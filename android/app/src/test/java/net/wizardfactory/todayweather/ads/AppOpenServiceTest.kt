package net.wizardfactory.todayweather.ads

import android.app.Activity
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * App Open's process-level owner (#3258, plan "State ownership") with its real Remote Config reader, entries and
 * allowance: activities only register as presenters, and every decision reads the gates now.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppOpenServiceTest {
    private class Ad : ReadyAppOpenAd {
        override fun show(activity: Activity, events: AppOpenEvents) = error("the presenter presents")
    }

    private class Presenter : AppOpenPresenter {
        val shown = mutableListOf<AppOpenEvents>()
        val calls = mutableListOf<String>()
        override var privacyFormOpen = false
        var settled = false
        override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) {
            shown += events
        }
        override fun weatherSettled() = settled
        override fun presenting() {
            calls += "presenting"
        }
        override fun ended(failed: Boolean) {
            calls += "ended failed=$failed"
        }
    }

    private val pair = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0")
    private val off = mapOf("tw_banner_enabled" to "false", "tw_banner_delay_seconds" to "0")
    private val appOpenOn = mapOf("tw_app_open_enabled" to "true", "tw_app_open_chance" to "100", "tw_app_open_daily_cap" to "99")

    private inner class Owner(
        val reader: AppOpenRemoteConfig = AppOpenRemoteConfig(null),
        var consent: Boolean = true,
        unitUsable: Boolean = true,
        answerLoads: Boolean = false,
    ) {
        val pending = mutableListOf<(ReadyAppOpenAd) -> Unit>()
        var requests = 0
        var disk: AllowanceDay? = null
        var consentReads = 0
        val entries = AppEntries({ 0L })
        val service = AppOpenService(
            request = { loaded, _ -> requests++; if (answerLoads) loaded(Ad()) else pending += loaded },
            allowance = DailyAllowance({ disk }, { disk = it; true }),
            entries = entries,
            config = reader,
            canRequestAds = { consentReads++; consent },
            unitUsable = unitUsable,
            today = { 1L },
            clock = { 0L },
            draw = { 0 },
            track = { _, _ -> true },
            setupDone = { true },
        )
        val presenter = Presenter().also { service.attach(it) }

        /** The process's first entry (cold) has passed with its weather ready. */
        fun warm(): Owner {
            presenter.settled = true
            service.entry(opportunity = true, cold = true)
            service.weatherSettled()
            assertTrue(presenter.shown.isEmpty(), "the cold launch had its weather first")
            return this
        }
    }

    @Test fun RC_14_closedGatesMakeNoRequest() {
        // Before the Ads SDK has started in the process.
        val early = Owner().apply { reader.activated(pair + appOpenOn) }
        early.service.refresh()
        assertEquals(0, early.requests)
        // No usable unit: consent is not even asked.
        val unusable = Owner(unitUsable = false).apply { reader.activated(pair + appOpenOn) }
        unusable.service.sdkReady()
        assertEquals(0, unusable.requests)
        assertEquals(0, unusable.consentReads)
        // Consent does not permit requests.
        val noConsent = Owner(consent = false).apply { reader.activated(pair + appOpenOn) }
        noConsent.service.sdkReady()
        assertEquals(0, noConsent.requests)
        // The switch is off by default.
        val defaults = Owner()
        defaults.service.sdkReady()
        assertEquals(0, defaults.requests)
    }

    /** RC-8 (CODEX-3265-13): one activation that turns every format off and App Open on requests nothing. */
    @Test fun RC_8_oneActivationTurningAllAdsOffAndAppOpenOnRequestsNothing() {
        val owner = Owner()
        owner.reader.activated(pair + ("tw_app_open_enabled" to "false"))
        owner.service.sdkReady()
        owner.reader.activated(off + appOpenOn)
        assertEquals(0, owner.requests)
    }

    /**
     * RC-11, RC-15 (CODEX-3265-20): two screens of the process feed the one reader; the second's late fetch turning every
     * format off closes the owner's gate for the first screen too, and the loaded ad is dropped.
     */
    @Test fun RC_15_anyScreensActivationClosesTheOneOwnersGate() = runTest {
        val firebase = object {
            var activated = pair + appOpenOn
        }
        class Source(val fetched: Map<String, String>?) : RemoteConfigSource {
            var fetch: (() -> Unit)? = null
            override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
            override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
            override fun loadActivated(done: (Boolean) -> Unit) = done(true)
            override fun fetchAndActivate(done: (Boolean) -> Unit) {
                fetch = { fetched?.let { firebase.activated = it }; done(true) }
            }
            override fun values() = firebase.activated
        }
        val owner = Owner(answerLoads = true)
        val first = Source(null)
        val second = Source(off + appOpenOn)
        RemoteBannerConfig(first, backgroundScope, owner.reader::activated).load()
        owner.service.sdkReady()
        owner.warm()
        assertEquals(1, owner.requests, "the first screen's activation opened the gate: one ad loaded")
        RemoteBannerConfig(second, backgroundScope, owner.reader::activated).load()
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        second.fetch!!()
        assertNull(owner.service.gate())
        owner.service.entry(opportunity = true, cold = false)
        assertTrue(owner.presenter.shown.isEmpty(), "the loaded ad was dropped and nothing shows")
    }

    /** AO-7: the presenter's privacy form closes the gate; a pending load's answer is dropped. */
    @Test fun AO_7_thePresentersPrivacyFormDropsThePendingLoad() {
        val owner = Owner()
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        val answer = owner.pending.single()
        owner.presenter.privacyFormOpen = true
        owner.service.refresh()
        answer(Ad())
        owner.presenter.privacyFormOpen = false
        owner.service.entry(opportunity = true, cold = false)
        assertTrue(owner.presenter.shown.isEmpty())
        assertEquals(2, owner.requests, "the form closed: a new load, the old answer never used")
    }

    /** AO-6b (CODEX-3265-21): the presenter's session shows the retry prompt: the cold window has closed. */
    @Test fun AO_6b_theRetryPromptClosesTheColdWindowAtTheLoad() {
        val owner = Owner()
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.service.entry(opportunity = true, cold = true)
        owner.presenter.settled = true
        owner.pending.single()(Ad())
        assertTrue(owner.presenter.shown.isEmpty())
        owner.service.entry(opportunity = true, cold = false)
        assertEquals(1, owner.presenter.shown.size, "the ad was kept")
    }

    /** The presenter that presented hears the end, also after it paused under the ad; a detached presenter presents nothing. */
    @Test fun PR_3_PR_4_thePresentingActivityHearsTheEndAfterItPaused() {
        val owner = Owner(answerLoads = true)
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        owner.service.entry(opportunity = true, cold = false)
        val events = owner.presenter.shown.single()
        owner.service.detach(owner.presenter)
        events.dismissed()
        assertEquals(listOf("presenting", "ended failed=false"), owner.presenter.calls)
        owner.service.entry(opportunity = true, cold = false)
        assertEquals(1, owner.presenter.shown.size, "no presenter: nothing presents")
        assertFalse(owner.service.presenting)
    }

    /** E-10: a click-through from the ad marks the return. */
    @Test fun E_10_aClickThroughMarksTheReturn() {
        val owner = Owner(answerLoads = true)
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        owner.service.entry(opportunity = true, cold = false)
        owner.presenter.shown.single().clicked()
        owner.entries.activityStarted(main = true)
        assertEquals(true, owner.entries.take()?.handoff)
    }

    /** RC-12: a 60 s banner delay of the screen does not delay App Open, which the screen's banner waits for. */
    @Test fun RC_12_aSixtySecondBannerDelayDoesNotDelayAppOpen() = runTest {
        val values = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "60", RemoteBannerConfig.APP_BANNER_ENABLED to "true") +
            appOpenOn
        val source = object : RemoteConfigSource {
            override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
            override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
            override fun loadActivated(done: (Boolean) -> Unit) = done(true)
            override fun fetchAndActivate(done: (Boolean) -> Unit) = done(true)
            override fun values() = values
        }
        val owner = Owner(answerLoads = true)
        val config = RemoteBannerConfig(source, backgroundScope, owner.reader::activated)
        val banner = object : BannerAdapter {
            val created = mutableListOf<() -> Unit>()
            override fun create(onLoaded: () -> Unit, onFailed: () -> Unit) {
                created += onLoaded
            }
            override fun destroy() {}
        }
        val twAds = TwAds(backgroundScope, config, { _, _ -> true }) { testScheduler.currentTime }
        twAds.attach(banner)
        runCurrent()
        twAds.onSdkReady()
        banner.created.last()()
        owner.service.sdkReady()
        owner.warm()
        owner.service.entry(opportunity = true, cold = false)
        assertEquals(1, owner.presenter.shown.size, "App Open shows at the first return, at once")
        assertFalse(twAds.shown.value, "the banner waits its 60 s")
        advanceTimeBy(60_001)
        assertTrue(twAds.shown.value)
    }
}
