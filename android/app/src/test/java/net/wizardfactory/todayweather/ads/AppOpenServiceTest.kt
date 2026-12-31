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
import net.wizardfactory.todayweather.core.domain.shell.Strip
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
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

    /** A main activity as presenter; [token] stands for its view model, which outlives the activity. */
    private class Presenter(override val token: Any = Any()) : AppOpenPresenter {
        val shown = mutableListOf<AppOpenEvents>()
        val calls = mutableListOf<String>()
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
            service.entry(presenter, opportunity = true, cold = true)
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
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertTrue(owner.presenter.shown.isEmpty(), "the loaded ad was dropped and nothing shows")
    }

    /** AO-7: the presenter's privacy form closes the gate; a pending load's answer is dropped. */
    /**
     * AO-9 (#3349) with the reader's start: the stored activation (chance 30) starts a load; the fetched one sets the
     * chance to 0 before it answers, so its late answer is dropped and nothing is requested again or shown; a later
     * activation of 100 loads, and the next opportunity shows.
     */
    @Test fun AO_9_aFetchedChanceOfZeroAfterTheStoredValuesDropsTheLoadAndALaterPositiveOneLoads() {
        val owner = Owner()
        owner.reader.activated(pair + appOpenOn + ("tw_app_open_chance" to "30"))
        owner.service.sdkReady()
        owner.warm()
        assertEquals(1, owner.requests)
        owner.reader.activated(pair + appOpenOn + ("tw_app_open_chance" to "0"))
        owner.pending.single()(Ad())
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertTrue(owner.presenter.shown.isEmpty())
        assertEquals(1, owner.requests)
        owner.reader.activated(pair + appOpenOn)
        assertEquals(2, owner.requests)
        owner.pending.last()(Ad())
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertEquals(1, owner.presenter.shown.size)
    }

    @Test fun AO_7_thePresentersPrivacyFormDropsThePendingLoad() {
        val owner = Owner()
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        val answer = owner.pending.single()
        owner.service.privacyFormChanged(open = true)
        answer(Ad())
        owner.service.privacyFormChanged(open = false)
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertTrue(owner.presenter.shown.isEmpty())
        assertEquals(2, owner.requests, "the form closed: a new load, the old answer never used")
    }

    /** AO-6b (CODEX-3265-21): the presenter's session shows the retry prompt: the cold window has closed. */
    @Test fun AO_6b_theRetryPromptClosesTheColdWindowAtTheLoad() {
        val owner = Owner()
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.service.entry(owner.presenter, opportunity = true, cold = true)
        owner.presenter.settled = true
        owner.pending.single()(Ad())
        assertTrue(owner.presenter.shown.isEmpty())
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertEquals(1, owner.presenter.shown.size, "the ad was kept")
    }

    /**
     * The presenter that presented hears the end when it registers again after its pause under the ad (the activity
     * resumes after the close); an attached presenter hears it at once.
     */
    @Test fun PR_3_PR_4_thePresentingActivityHearsTheEndAfterItPaused() {
        val owner = Owner(answerLoads = true)
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        val events = owner.presenter.shown.single()
        owner.service.detach(owner.presenter)
        events.dismissed()
        assertEquals(listOf("presenting"), owner.presenter.calls, "not while it is paused")
        assertFalse(owner.service.presenting)
        owner.service.attach(owner.presenter)
        assertEquals(listOf("presenting", "ended failed=false"), owner.presenter.calls)
        // A failure while attached is heard at once.
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        owner.presenter.shown.last().failedToShow()
        assertEquals(listOf("presenting", "ended failed=false", "presenting", "ended failed=true"), owner.presenter.calls)
    }

    /** E-10: a click-through from the ad marks the return. */
    @Test fun E_10_aClickThroughMarksTheReturn() {
        val owner = Owner(answerLoads = true)
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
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
            override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
                created += onLoaded
            }
            override fun destroy() {}
        }
        val twAds = TwAds(backgroundScope, config, { _, _ -> true }) { testScheduler.currentTime }
        twAds.attach(banner)
        twAds.setResumed(true)
        // The shell's reserved strip directly above the menu (#3259, #3270).
        twAds.place(Strip(328, 51), Strip(328, 51), covered = false)
        runCurrent()
        twAds.onSdkReady()
        owner.service.sdkReady()
        owner.warm()
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertEquals(1, owner.presenter.shown.size, "App Open shows at the first return, at once")
        assertFalse(twAds.shown.value, "the banner waits its 60 s")
        assertTrue(banner.created.isEmpty(), "and is requested only into its strip after them (#3259)")
        advanceTimeBy(60_001)
        banner.created.last()()
        assertTrue(twAds.shown.value)
    }

    /**
     * AO-7 (CODEX-3265-24): the privacy form is process state, set when it opens and cleared only when it closes: the
     * activity's pause, a refresh before it registers again and its return change nothing.
     */
    @Test fun AO_7_anOpenPrivacyFormKeepsRequestsOffAcrossPauseAndResume() {
        val owner = Owner()
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        assertEquals(1, owner.requests)
        val answer = owner.pending.single()
        owner.service.privacyFormChanged(open = true)
        // onPause, then onResume's refresh before the presenter registers again.
        owner.service.detach(owner.presenter)
        owner.service.refresh()
        answer(Ad())
        owner.service.attach(owner.presenter)
        owner.service.refresh()
        assertEquals(1, owner.requests, "no request while the form is open")
        owner.service.privacyFormChanged(open = false)
        assertEquals(2, owner.requests, "the form closed: requests resume")
        owner.service.entry(owner.presenter, opportunity = true, cold = false)
        assertTrue(owner.presenter.shown.isEmpty(), "the answer received while the form was open was dropped")
    }

    /**
     * CODEX-3265-25: the cold opportunity belongs to the presenter that took the entry. Another main activity that
     * registers without that entry (opened over it, or by a widget or a link) ends it; the ad waits for a later entry.
     */
    @Test fun E_11_aPresenterWithoutTheEntryNeverReceivesAnotherOnesColdOpportunity() {
        for (route in listOf("no entry", "widget entry")) {
            val owner = Owner()
            owner.reader.activated(pair + appOpenOn)
            owner.service.sdkReady()
            owner.service.entry(owner.presenter, opportunity = true, cold = true)
            val answer = owner.pending.single()
            val other = Presenter()
            owner.service.attach(other)
            if (route == "widget entry") owner.service.entry(other, opportunity = false, cold = false)
            answer(Ad())
            assertTrue(owner.presenter.shown.isEmpty(), route)
            assertTrue(other.shown.isEmpty(), route)
            assertNull(owner.disk, "$route: nothing charged")
            owner.service.entry(other, opportunity = true, cold = false)
            assertEquals(1, other.shown.size, "$route: the ad was kept for the next entry")
            assertEquals(1, owner.requests)
        }
    }

    /**
     * CODEX-3265-26: the owner keeps no presenter after it detached, also while its ad is presented; the end of that
     * presentation reaches the view model's next presenter (same token) when it registers.
     */
    @Test fun PR_3_PR_4_theOwnerKeepsNoDetachedPresenterAndDeliversTheEndByToken() {
        val owner = Owner(answerLoads = true)
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        val token = Any()
        var events: AppOpenEvents? = null
        val calls = mutableListOf<String>()
        presentAndDetach(owner, token, calls) { events = it }
        // CODEX-3265-30: deterministic: after detach the owner and its coordinator hold no presenter or host.
        assertNull(owner.service.heldPresenter, "the detached activity's presenter is not kept while its ad is presented")
        assertFalse(owner.service.ads.hasHost)
        events!!.dismissed()
        assertEquals(setOf<Any>(token), owner.service.pendingEndTokens, "only the view model's token waits for the end")
        val stranger = Presenter()
        owner.service.attach(stranger)
        assertTrue(stranger.calls.isEmpty(), "another view model's presenter hears nothing")
        owner.service.detach(stranger)
        val recreated = Presenter(token)
        owner.service.attach(recreated)
        assertEquals(listOf("ended failed=false"), recreated.calls, "the same view model's new activity hears the end")
        owner.service.detach(recreated)
        owner.service.attach(recreated)
        assertEquals(listOf("ended failed=false"), recreated.calls, "once")
        assertEquals(listOf("presenting"), calls)
    }

    /** A shell's strip as a listener of one token's presentation: what it hears, with that presentation's state then. */
    private class Heard(val name: String, val log: MutableList<String>, val presentation: () -> FullScreenPresentation) :
        FullScreenPresentation.Listener {
        override fun presentationStarted() {
            log += "$name started presenting=${presentation().presenting}"
        }
        override fun presentationEnded() {
            log += "$name ended presenting=${presentation().presenting}"
        }
    }

    private fun ready(): Owner = Owner(answerLoads = true).apply {
        reader.activated(pair + appOpenOn)
        service.sdkReady()
        warm()
        service.detach(presenter)
    }

    /**
     * CODEX-3348-21 (cases 1, 7, 8): an ad covers only the activity that presents it. Its token's presentation is
     * presenting from the SDK's start to its end, and only its listeners hear them, at once; the next presentation, by
     * another token, reaches only that token's listeners.
     */
    @Test fun PR_4_aPresentationReachesOnlyItsPresentersToken() {
        val owner = ready()
        val a = Presenter()
        val b = Presenter()
        val log = mutableListOf<String>()
        val pa = owner.service.presentation(a.token)
        val pb = owner.service.presentation(b.token)
        pa.addListener(Heard("A", log) { pa })
        pb.addListener(Heard("B", log) { pb })
        assertFalse(pa.presenting)
        assertFalse(pb.presenting)
        owner.service.entry(a, opportunity = true, cold = false)
        assertEquals(listOf("A started presenting=true"), log)
        assertTrue(pa.presenting)
        assertFalse(pb.presenting, "another token's activity is not covered")
        a.shown.single().dismissed()
        assertEquals(listOf("A started presenting=true", "A ended presenting=false"), log)
        assertFalse(pa.presenting)
        assertEquals(listOf("presenting", "ended failed=false"), a.calls)

        owner.service.entry(b, opportunity = true, cold = false)
        assertEquals(listOf("B started presenting=true"), log.drop(2), "the next presentation, by B, reaches only B")
        assertTrue(pb.presenting)
        assertFalse(pa.presenting)
        b.shown.single().failedToShow()
        assertEquals(listOf("B started presenting=true", "B ended presenting=false"), log.drop(2))
        assertFalse(pb.presenting)
    }

    /**
     * CODEX-3348-19, -21 (case 2): A presents and pauses, B registers; at the SDK's end A's listeners hear it at once, B's
     * nothing; A's presenter hears its end only when A registers again (PR-3), and its listeners not twice.
     */
    @Test fun PR_3_PR_4_theEndReachesThePresentingTokensListenersWhileItIsPaused() {
        val owner = ready()
        val a = Presenter()
        val b = Presenter()
        val log = mutableListOf<String>()
        val pa = owner.service.presentation(a.token)
        val pb = owner.service.presentation(b.token)
        pa.addListener(Heard("A", log) { pa })
        pb.addListener(Heard("B", log) { pb })
        owner.service.attach(a)
        owner.service.entry(a, opportunity = true, cold = false)
        owner.service.detach(a)
        owner.service.attach(b)
        assertTrue(pa.presenting, "A is still covered while paused")
        assertFalse(pb.presenting)
        a.shown.single().dismissed()
        assertEquals(listOf("A started presenting=true", "A ended presenting=false"), log)
        assertEquals(listOf("presenting"), a.calls, "A's presenter waits for A's resume")
        owner.service.detach(b)
        owner.service.attach(a)
        assertEquals(listOf("presenting", "ended failed=false"), a.calls)
        assertEquals(2, log.size, "the listeners heard the end once")
        assertTrue(b.calls.isEmpty())
    }

    /**
     * CODEX-3348-21 (case 5): a shell created during the ad reads its own token's state: the presenting token's (a
     * recreation, through a view of the same token) is presenting, another token's is not.
     */
    @Test fun PR_4_aShellCreatedDuringTheAdReadsItsOwnTokensState() {
        val owner = ready()
        val a = Presenter()
        val b = Presenter()
        owner.service.entry(a, opportunity = true, cold = false)
        owner.service.detach(a)
        assertTrue(owner.service.presentation(a.token).presenting, "A recreated under its ad")
        assertFalse(owner.service.presentation(b.token).presenting, "B was not covered")
        assertTrue(owner.service.presenting, "the process has an ad presented")
        a.shown.single().dismissed()
        assertFalse(owner.service.presentation(a.token).presenting)
    }

    /**
     * CODEX-3348-21 (case 6): a listener removed before the end hears nothing, and the owner keeps nothing for its token;
     * tokens are told apart by identity, so an equal token of another view model hears nothing either.
     */
    @Test fun PR_4_aRemovedListenerHearsNothingAndLeavesNothingBehind() {
        data class Token(val n: Int)
        val owner = ready()
        val a = Presenter(Token(1))
        val log = mutableListOf<String>()
        val pa = owner.service.presentation(a.token)
        val equal = owner.service.presentation(Token(1))
        val gone = Heard("A", log) { pa }
        pa.addListener(gone)
        equal.addListener(Heard("equal", log) { equal })
        assertEquals(2, owner.service.listenedTokens)
        owner.service.entry(a, opportunity = true, cold = false)
        assertEquals(listOf("A started presenting=true"), log)
        assertFalse(equal.presenting)
        pa.removeListener(gone)
        assertEquals(1, owner.service.listenedTokens, "nothing kept for A's token")
        a.shown.single().dismissed()
        assertEquals(listOf("A started presenting=true"), log, "removed before the end: nothing heard")
    }

    /** CODEX-3348-21 (case 8): a start the coordinator reports with no presenter registered reaches no listener. */
    @Test fun PR_4_aStartWithNoPresenterReachesNobody() {
        val owner = ready()
        val log = mutableListOf<String>()
        val p = owner.service.presentation(owner.presenter.token)
        p.addListener(Heard("A", log) { p })
        owner.service.ads.listener!!.presenting()
        owner.service.ads.listener!!.ended(false)
        assertTrue(log.isEmpty())
        assertFalse(p.presenting)
    }

    /** Presents from a presenter of [token] and detaches it. */
    private fun presentAndDetach(owner: Owner, token: Any, calls: MutableList<String>, events: (AppOpenEvents) -> Unit) {
        val activity = object : AppOpenPresenter {
            override val token = token
            override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) = events(events)
            override fun weatherSettled() = true
            override fun presenting() {
                calls += "presenting"
            }
            override fun ended(failed: Boolean) {
                calls += "ended failed=$failed"
            }
        }
        owner.service.detach(owner.presenter)
        owner.service.attach(activity)
        owner.service.entry(activity, opportunity = true, cold = false)
        owner.service.detach(activity)
    }

    /**
     * CODEX-3265-28: each view model's missed end waits under its own token: A's failure while it was paused and B's
     * dismissal while B was paused both arrive, once each, when they register again; A's banner hold is released.
     */
    @Test fun PR_3_PR_4_twoMissedEndsAreKeptPerToken() {
        val owner = Owner(answerLoads = true)
        owner.reader.activated(pair + appOpenOn)
        owner.service.sdkReady()
        owner.warm()
        owner.service.detach(owner.presenter)
        val a = Presenter()
        val b = Presenter()
        owner.service.attach(a)
        owner.service.entry(a, opportunity = true, cold = false)
        owner.service.detach(a)
        a.shown.single().failedToShow()
        owner.service.attach(b)
        owner.service.entry(b, opportunity = true, cold = false)
        owner.service.detach(b)
        b.shown.single().dismissed()
        assertEquals(setOf(a.token, b.token), owner.service.pendingEndTokens)
        owner.service.attach(b)
        owner.service.detach(b)
        owner.service.attach(a)
        owner.service.detach(a)
        owner.service.attach(b)
        owner.service.attach(a)
        assertEquals(listOf("presenting", "ended failed=true"), a.calls, "A's failure: its banner hold is released")
        assertEquals(listOf("presenting", "ended failed=false"), b.calls)
        assertTrue(owner.service.pendingEndTokens.isEmpty())
    }

    /**
     * PR-3 (CODEX-3265-29): a presentation that fails while the activity is in the background was no ad covering it: its
     * next resume reloads, because the activity registers (and hears the failure) before it decides.
     */
    @Test fun PR_3_aFailureConfirmedInTheBackgroundKeepsTheNextResumeReload() {
        for (end in listOf("failed", "dismissed")) {
            val owner = Owner(answerLoads = true)
            owner.reader.activated(pair + appOpenOn)
            owner.service.sdkReady()
            owner.warm()
            owner.service.detach(owner.presenter)
            val resume = AppOpenResume()
            val activity = object : AppOpenPresenter {
                val shown = mutableListOf<AppOpenEvents>()
                override val token = Any()
                override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) {
                    shown += events
                }
                override fun weatherSettled() = true
                override fun presenting() = resume.presenting()
                override fun ended(failed: Boolean) = resume.ended(failed)
            }
            assertFalse(resume.onActivityResumed(owner.service, activity, resumedBefore = false))
            owner.service.entry(activity, opportunity = true, cold = false)
            // Home before the ad shows; the SDK answers while the activity is in the background.
            owner.service.detach(activity)
            if (end == "failed") activity.shown.single().failedToShow() else activity.shown.single().dismissed()
            val reloads = resume.onActivityResumed(owner.service, activity, resumedBefore = true)
            assertEquals(end == "failed", reloads, end)
        }
    }
}
