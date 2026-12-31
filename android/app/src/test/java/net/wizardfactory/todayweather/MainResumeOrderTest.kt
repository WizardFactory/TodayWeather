package net.wizardfactory.todayweather

import android.app.Activity
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.ads.AppEntries
import net.wizardfactory.todayweather.ads.AppOpenEvents
import net.wizardfactory.todayweather.ads.AppOpenPresenter
import net.wizardfactory.todayweather.ads.AppOpenResume
import net.wizardfactory.todayweather.ads.AppOpenService
import net.wizardfactory.todayweather.ads.BannerAdapter
import net.wizardfactory.todayweather.ads.BannerLoadFailure
import net.wizardfactory.todayweather.ads.ReadyAppOpenAd
import net.wizardfactory.todayweather.ads.TwAds
import net.wizardfactory.todayweather.ads.onActivityResumed
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import net.wizardfactory.todayweather.core.domain.shell.Strip
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Verifies [MainActivity.onResume]'s ordering via [resumeMainOrder]:
 * - PR-2: App Open entry runs before `AdView.resume()` and `WidgetAccess.mainAppOpened()` main-thread IPC.
 * - CODEX-3375-1: `banner.resume()` runs before `TwAds.setResumed(true)` can request a new banner.
 * - CODEX-3375-5: an App Open ad presented in the resume holds the banner before `TwAds.setResumed(true)` evaluates.
 * - PR-3 / #3408 / #3416 / #3406: resume reload runs before App Open marks `afterAd`, review attaches after App Open
 *   starts presenting, and the widget visit is always recorded on resume.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MainResumeOrderTest {
    @Test
    fun appOpenEntryPrecedesBannerViewAndWidgetIpcWhilePreservingBannerAndReviewInvariants() = runTest {
        val log = mutableListOf<String>()
        var reloadArgs: Pair<Boolean, Boolean>? = null

        resumeMainOrder(
            refreshAdEligibility = { log += "refreshAdEligibility" },
            resumeBannerAdsAfter = { block ->
                block()
                log += "ads.setResumed(true)"
            },
            applyDeviceLocale = {
                log += "applyDeviceLocale"
                true
            },
            resumeAppOpenReload = {
                log += "appOpenResume.onActivityResumed"
                true
            },
            reloadOnResume = { reload, localeChanged ->
                reloadArgs = reload to localeChanged
                log += "reloadOnResume"
            },
            markResumed = { log += "markResumed" },
            enterAppOpen = { log += "enterAppOpen" },
            attachInAppReview = { log += "inAppReview.attach" },
            resumeBannerView = { log += "banner.resume" },
            recordWidgetVisit = { log += "widgetAccess.mainAppOpened" },
        )

        assertEquals(
            listOf(
                "refreshAdEligibility",
                "applyDeviceLocale",
                "appOpenResume.onActivityResumed",
                "reloadOnResume",
                "markResumed",
                "enterAppOpen",
                "inAppReview.attach",
                "banner.resume",
                "ads.setResumed(true)",
                "widgetAccess.mainAppOpened",
            ),
            log,
        )
        assertEquals(true to true, reloadArgs)
    }

    @Test
    fun presentingAppOpenHoldsBannerBeforeSetResumedAndBeforeBannerViewResume() = runTest {
        val events = mutableListOf<String>()
        val harness = adHarness(events, this)

        resumeMainOrder(
            refreshAdEligibility = { harness.appOpen.refresh() },
            resumeBannerAdsAfter = harness.ads::resumeAfter,
            applyDeviceLocale = { false },
            resumeAppOpenReload = { harness.resume.onActivityResumed(harness.appOpen, harness.presenter, resumedBefore = true) },
            reloadOnResume = { reload, _ -> if (reload) events += "reload" },
            markResumed = {},
            enterAppOpen = { harness.appOpen.entry(harness.presenter, opportunity = true, cold = false) },
            attachInAppReview = { events += "review(presenting=${harness.appOpen.presenting})" },
            resumeBannerView = { events += "banner.resume" },
            recordWidgetVisit = { events += "widget.visit" },
        )

        assertTrue(harness.appOpen.presenting)
        assertEquals(
            listOf(
                "reload",
                "appOpen.present",
                "review(presenting=true)",
                "banner.resume",
                "widget.visit",
            ),
            events,
        )
        assertEquals(0, harness.bannerRequests, "CODEX-3375-5: held banner must not request during App Open presentation")

        // PR-3: dismissing the ad and resuming again returns to the same entry without reloading a second time,
        // and resumes the banner view before requesting the held-back banner.
        harness.appOpen.detach(harness.presenter)
        harness.ads.setResumed(false)
        harness.dismissPresented()
        events.clear()

        resumeMainOrder(
            refreshAdEligibility = { harness.appOpen.refresh() },
            resumeBannerAdsAfter = harness.ads::resumeAfter,
            applyDeviceLocale = { false },
            resumeAppOpenReload = { harness.resume.onActivityResumed(harness.appOpen, harness.presenter, resumedBefore = true) },
            reloadOnResume = { reload, _ -> if (reload) events += "reload" },
            markResumed = {},
            enterAppOpen = {},
            attachInAppReview = { events += "review(presenting=${harness.appOpen.presenting})" },
            resumeBannerView = { events += "banner.resume" },
            recordWidgetVisit = { events += "widget.visit" },
        )

        assertEquals(
            listOf(
                "review(presenting=false)",
                "banner.resume",
                "banner.create(360)",
                "widget.visit",
            ),
            events,
        )
        assertEquals(1, harness.bannerRequests)
    }

    @Test
    fun nonPresentingResumeResumesBannerViewBeforeHeldBackBannerRequest() = runTest {
        val events = mutableListOf<String>()
        val harness = adHarness(events, this)

        resumeMainOrder(
            refreshAdEligibility = { harness.appOpen.refresh() },
            resumeBannerAdsAfter = harness.ads::resumeAfter,
            applyDeviceLocale = { false },
            resumeAppOpenReload = { harness.resume.onActivityResumed(harness.appOpen, harness.presenter, resumedBefore = true) },
            reloadOnResume = { reload, _ -> if (reload) events += "reload" },
            markResumed = {},
            enterAppOpen = { harness.appOpen.entry(harness.presenter, opportunity = false, cold = false) },
            attachInAppReview = { events += "review(presenting=${harness.appOpen.presenting})" },
            resumeBannerView = { events += "banner.resume" },
            recordWidgetVisit = { events += "widget.visit" },
        )

        assertFalse(harness.appOpen.presenting)
        assertEquals(
            listOf(
                "reload",
                "review(presenting=false)",
                "banner.resume",
                "banner.create(360)",
                "widget.visit",
            ),
            events,
        )
        assertEquals(1, harness.bannerRequests, "CODEX-3375-1: held-back banner requests once after banner.resume()")
    }

    private class AdHarness(
        val ads: TwAds,
        val appOpen: AppOpenService,
        val resume: AppOpenResume,
        val presenter: AppOpenPresenter,
        val requests: () -> Int,
        val dismissPresented: () -> Unit,
    ) {
        val bannerRequests: Int get() = requests()
    }

    private fun adHarness(log: MutableList<String>, scope: kotlinx.coroutines.test.TestScope): AdHarness {
        val configSource = object : RemoteConfigSource {
            private val values = mapOf(
                "tw_banner_enabled" to "true",
                "tw_banner_delay_seconds" to "0",
                "tw_app_banner_enabled" to "true",
                "tw_app_open_enabled" to "true",
                "tw_app_open_chance" to "100",
                "tw_app_open_daily_cap" to "99",
            )
            override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
            override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
            override fun loadActivated(done: (Boolean) -> Unit) = done(true)
            override fun fetchAndActivate(done: (Boolean) -> Unit) = done(true)
            override fun values() = values
        }
        val appOpenConfig = AppOpenRemoteConfig(null)
        val bannerConfig = RemoteBannerConfig(configSource, scope.backgroundScope, appOpenConfig::activated).apply { load() }
        val appOpen = AppOpenService(
            request = { loaded, _ ->
                loaded(ReadyAppOpenAd { _: Activity, _: AppOpenEvents -> error("presenter presents") })
            },
            allowance = DailyAllowance({ null as AllowanceDay? }, { true }),
            entries = AppEntries({ 0L }),
            config = appOpenConfig,
            canRequestAds = { true },
            unitUsable = true,
            today = { 1L },
            clock = { 0L },
            draw = { 0 },
            track = { _, _ -> true },
            setupDone = { true },
        ).apply { sdkReady() }
        val token = Any()
        var bannerRequests = 0
        var activeEvents: AppOpenEvents? = null
        val adapter = object : BannerAdapter {
            override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
                bannerRequests++
                log += "banner.create($widthDp)"
            }
            override fun destroy() {}
        }
        val ads = TwAds(scope.backgroundScope, bannerConfig, { _, _ -> true }, { 0L }).apply {
            follow(appOpen.presentation(token))
            attach(adapter)
            onSdkReady()
            setShowAds(true)
            place(Strip(360, 50), Strip(360, 50), covered = false)
        }
        assertEquals(0, bannerRequests, "paused activity holds back banner request before resume")
        val resume = AppOpenResume()
        val presenter = object : AppOpenPresenter {
            override val token: Any = token
            override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) {
                activeEvents = events
                log += "appOpen.present"
            }
            override fun weatherSettled() = true
            override fun presenting() = resume.presenting()
            override fun ended(failed: Boolean) = resume.ended(failed)
        }
        return AdHarness(ads, appOpen, resume, presenter, { bannerRequests }) {
            checkNotNull(activeEvents).dismissed()
            activeEvents = null
        }
    }
}
