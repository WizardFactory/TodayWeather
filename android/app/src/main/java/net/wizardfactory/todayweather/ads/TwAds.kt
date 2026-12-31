package net.wizardfactory.todayweather.ads

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.core.domain.ads.BannerGate
import net.wizardfactory.todayweather.core.domain.ads.BannerInputs
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision
import net.wizardfactory.todayweather.core.domain.shell.BannerDecision.WidthState
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
import net.wizardfactory.todayweather.core.domain.shell.Strip

enum class BannerLoadFailure { NETWORK, NO_FILL, OTHER }

/** One banner of the current activity (the AdMob plugin's banner view). */
interface BannerAdapter {
    /**
     * Loads a banner [widthDp] wide without showing it: [onLoaded] or [onFailed], once, unless [destroy] runs first. Either
     * may come inside this call or later.
     */
    fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit)

    fun destroy()

    /** Shows or hides the platform view immediately when the banner becomes shown or hidden (CODEX-3396-11). */
    fun setVisible(visible: Boolean) {}
}

/**
 * The anchored banner of an app open (TwAds with the emi adapter, wired back by #3211), in the strip the shell reserves
 * for it directly above the tab bar (#3259, #3270, #3392, specs/issue-3246.md BA-1 to BA-12). It holds the banner's inputs and executes what
 * [BannerDecision] decides from all of them, evaluated on every change (plans/issue-3246.md "Banner decision"):
 * - eligible: the Ads SDK has started and consent permits requests ([setPermitted]; [onSdkReady] is the first permit),
 *   the Remote Config policy is final, and both `tw_banner_enabled` (every format) and `tw_app_banner_enabled` (this
 *   format) are on;
 * - wanted: [BannerGate] allows it (after `tw_banner_delay_seconds`) and no page hides it ([setShowAds]); App Open's hold
 *   (while the presentation it [follow]s is presenting; App Open is the build's only full-screen format since #3262) hides
 *   the view and keeps the strip's plan;
 * - the shell's strip ([place]): the reserved width, whether the window has a slot of that width now, and whether
 *   something covers it (BA-6);
 * - this activity's first-load history by width, the load (none, loading or loaded at a width) and the 5 s spacing;
 * - whether the banner's activity is resumed ([setResumed], CODEX-3375-1): a new SDK request, and the wait for the spacing,
 *   only then; a loaded banner shows or hides whatever the activity's state, and the strip's plan does not depend on it.
 * It hides the shown banner before every request, so an answer inside the adapter's call decides the visibility; the
 * adapter's answers come back as inputs. [wanted] tells the shell whether to reserve a strip of the slot's width (BA-3,
 * BA-7); [shown] whether the banner shows in it. The banner belongs to the activity ([attach]), so a configuration change
 * destroys it and loads a new one at the new width. `ad_lifecycle` show and hide and the one `ad_policy_exposure` go to
 * [track].
 */
class TwAds(
    private val scope: CoroutineScope,
    private val config: RemoteBannerConfig,
    private val track: (String, Map<String, Any?>) -> Boolean,
    private val clock: () -> Long,
) {
    private val sessionStart = clock()
    private var ready = false
    private var enableAds: Boolean? = null
    private var requestShow: Boolean? = null
    private var exposed = false
    private var showAds: Boolean? = null
    private var permitted = false
    private var adapter: BannerAdapter? = null
    /** Answers of an earlier request or adapter count for nothing. */
    private var revision = 0
    private var load: BannerDecision.Load = BannerDecision.Load.None
    /**
     * The adapter holds a view from a request (loading, loaded or failed) that [release] destroys; a failed load keeps its
     * view until then (CODEX-3266-23), whatever [load] says.
     */
    private var adapterHolds = false
    private val widthStates = mutableMapOf<Int, WidthState>()
    private var lastRequestAt: Long? = null
    private var waitTimer: Job? = null
    private var delayTimer: Job? = null
    /** The adapter's activity is resumed ([setResumed]); a new adapter's activity is not, until its onResume. */
    private var resumed = false
    /** The strip width the layout can host (BA-7; null: omitted), the reserved strip's width and whether something covers it. */
    private var slot: Strip? = null
    private var reserved: Strip? = null
    private var covered = false
    private val shownFlow = MutableStateFlow(false)
    private val wantedFlow = MutableStateFlow(false)

    /** The banner shows in its reserved strip (the plugin's `showBannerAd`). */
    val shown: StateFlow<Boolean> = shownFlow.asStateFlow()

    /** The banner wants a strip: the shell reserves one at the next stable transition when the layout fits it (BA-3, BA-7). */
    val wanted: StateFlow<Boolean> = wantedFlow.asStateFlow()

    /** App Open's presentation over this view model's activity ([follow]); none: never held. */
    private var presentation: FullScreenPresentation? = null

    /** Its start and end, as App Open's owner reports them at the SDK's moments, decide again at once. */
    private val presentationListener = object : FullScreenPresentation.Listener {
        override fun presentationStarted() = evaluate()
        override fun presentationEnded() = evaluate()
    }

    /** Hidden for a full-screen App Open ad while it is presented over this activity (PR-4). */
    private val held: Boolean get() = presentation?.presenting == true

    init {
        config.load()
        scope.launch { config.policy.collect { evaluate() } }
    }

    /** The Ads SDK started and consent allows requests (`onAdapterReady`). */
    fun onSdkReady() = setPermitted(true)

    /**
     * Consent permits requests now ([AdsConsent.allowed] while no privacy options form is open). False hides and
     * destroys the banner; true after the SDK start loads one when the switches allow.
     */
    fun setPermitted(allowed: Boolean) {
        if (allowed) {
            ready = true
            enableAds = true
        }
        if (permitted == allowed) return
        permitted = allowed
        evaluate()
    }

    /**
     * The shell's bottom stack now: [slot] is the strip the layout can host (its width and the adaptive height for it;
     * null: the banner is omitted, BA-7), [reserved] the strip it has reserved and laid out on screen with the pages'
     * padding (null: none; a request waits for it, BA-3, CODEX-3271-2) and [covered] whether a keyboard, a dialog, a
     * sheet, the menu or a page's editing hides the banner (BA-6).
     */
    fun place(slot: Strip?, reserved: Strip?, covered: Boolean) {
        val cooldown = slot?.let { widthStates[it.widthDp] } as? WidthState.CoolingDown
        if (this.slot == slot && this.reserved == reserved && this.covered == covered &&
            (cooldown == null || clock() < cooldown.until)
        ) return
        this.slot = slot
        this.reserved = reserved
        this.covered = covered
        evaluate(recoveryOpportunity = true)
    }

    /**
     * The banner of a new activity, or null when the activity is gone; the old banner is destroyed. The new layout reports
     * its own strip, and the new activity its resume ([setResumed]).
     */
    fun attach(banner: BannerAdapter?) {
        if (banner === adapter) return
        revision++
        waitTimer?.cancel()
        adapter?.destroy()
        adapter = banner
        adapterHolds = false
        load = BannerDecision.Load.None
        widthStates.clear()
        slot = null
        reserved = null
        covered = false
        resumed = false
        evaluate()
    }

    /**
     * The attached banner's activity is resumed (MainActivity's onResume, after the banner view's `resume()`) or paused
     * (its onPause, before the view's `pause()`) (CODEX-3375-1). A paused activity requests no new banner and keeps no
     * spacing timer: the Ads SDK would load and refresh a new view that never got the activity's pause. Its resume decides
     * again, so a request held back, or a spacing wait that fell due meanwhile, is made once then. A loaded banner that
     * fits still shows or hides at once (App Open's end arrives just before the resume), and the strip's plan is the same
     * either way, so neither a pause nor a resume reserves or releases the strip.
     */
    fun setResumed(resumed: Boolean) {
        if (this.resumed == resumed) return
        this.resumed = resumed
        evaluate(recoveryOpportunity = resumed)
    }

    /**
     * The activity's resume in its order (MainActivity's onResume; CODEX-3375-1, -5): [entry] runs App Open's
     * registration and entry first (so a presentation it starts synchronously, PR-2, starts before AdView/widget IPC
     * and holds the banner first) and resumes the banner view before this marks the activity resumed; a request held
     * back while paused then waits for the ad's end, and an entry without a presentation requests after the view
     * resumed in this same resume.
     */
    fun resumeAfter(entry: () -> Unit) {
        entry()
        setResumed(true)
    }

    /** The activity of [banner] is gone. */
    fun detach(banner: BannerAdapter) {
        if (adapter === banner) attach(null)
    }

    /** A page asks to show or hide the banner (`setShowAds`). */
    fun setShowAds(show: Boolean) {
        requestShow = show
        if (!ready || (enableAds == false && show)) return
        evaluate()
    }

    /**
     * App Open's presentation as this view model's activity sees it (#3258, spec PR-4, #3372; `AppOpenService.presentation`
     * of its token): while it is presenting, from the SDK's show to its dismissal or failure, the banner is hidden and stays
     * loaded, and its strip stays planned (#3297). At its end, as the SDK reports it, the banner returns as the ordinary
     * rules decide, with no interaction and whether or not the activity has resumed (it may be visible beside another
     * window): a loaded banner that fits shows at once, while a new request waits for the resume ([setResumed]); a
     * presentation that fails to show ends the same way. The view model follows its presentation once and
     * stops in [unfollow] when it is cleared.
     */
    fun follow(presentation: FullScreenPresentation) {
        this.presentation?.removeListener(presentationListener)
        this.presentation = presentation
        presentation.addListener(presentationListener)
        evaluate()
    }

    /** The view model is cleared: the presentation's owner keeps no listener of it. */
    fun unfollow() {
        presentation?.removeListener(presentationListener)
        presentation = null
    }

    private fun eligible(): Boolean {
        val state = config.policy.value
        return adapter != null && enableAds == true && permitted && state.ready && state.policy.enabled && state.appBannerEnabled
    }

    /** [BannerGate]'s decision now, or as it would be with a loaded banner ([loaded]). */
    private fun gate(loaded: Boolean) = config.policy.value.let { policy ->
        // The banner's own switch narrows the all-ads policy: off counts as the kill switch for this format.
        val bannerPolicy = policy.policy.copy(enabled = policy.policy.enabled && policy.appBannerEnabled)
        BannerGate.decide(BannerInputs(ready, enableAds, requestShow, loaded, bannerPolicy, policy.ready, clock() - sessionStart))
    }

    /** Every input together, then the one decision, executed. */
    private fun evaluate(recoveryOpportunity: Boolean = false) {
        val now = clock()
        val gate = gate(loaded = load is BannerDecision.Load.Loaded)
        // The delay: decide again when it ends (the gate's recheck).
        delayTimer?.cancel()
        delayTimer = gate?.recheckInMs?.let { wait -> scope.launch { delay(wait); evaluate() } }
        if (gate?.eligible == true && !exposed) {
            exposed = true
            track("ad_policy_exposure", mapOf("delay_seconds" to config.policy.value.policy.delaySeconds))
        }
        // The hold is no input of the strip's plan: it only hides the view (Held), so the strip stays reserved (#3297).
        val inputs = BannerDecision.Inputs(
            reserved = reserved,
            slotMatches = reserved != null && reserved == slot,
            eligible = eligible(),
            wanted = gate(loaded = true)?.show == true,
            covered = covered,
            widthStates = widthStates,
            load = load,
            requestNotBefore = lastRequestAt?.let { it + SPACING_MS },
            now = now,
            resumed = resumed,
            held = held,
        )
        if (recoveryOpportunity) {
            BannerDecision.recoveryWidth(inputs, slot)?.let { widthStates[it] = WidthState.RetryAvailable }
        }
        wantedFlow.value = BannerDecision.wantsStrip(inputs.eligible && inputs.wanted, slot, widthStates)
        val action = BannerDecision.decide(inputs)
        if (action !is BannerDecision.Action.Wait) {
            waitTimer?.cancel()
            waitTimer = null
        }
        when (action) {
            is BannerDecision.Action.Show -> setShown(true)
            BannerDecision.Action.Hide -> if (gate != null) setShown(false)
            BannerDecision.Action.Held -> if (gate != null) setShown(false)
            is BannerDecision.Action.Wait -> {
                if (gate != null) setShown(false)
                waitTimer?.cancel()
                waitTimer = scope.launch {
                    delay(action.at - now)
                    waitTimer = null
                    evaluate()
                }
            }
            BannerDecision.Action.Discard -> {
                if (gate != null) setShown(false)
                revision++
                release()
                load = BannerDecision.Load.None
                widthStates.clear()
            }
            is BannerDecision.Action.Request -> request(action.strip, now)
        }
    }

    /**
     * Hides the shown banner, then `createBannerView` at [strip]'s width (the SDK sizes it, at the height the strip was
     * reserved at); the adapter's answer comes back as an input.
     */
    private fun request(strip: Strip, now: Long) {
        val banner = adapter ?: return
        // Before the call: an answer inside it decides the visibility (CODEX-3266-21).
        if (showAds == true) setShown(false)
        val run = ++revision
        release()
        load = BannerDecision.Load.Loading(strip)
        adapterHolds = true
        lastRequestAt = now
        val width = strip.widthDp
        if (widthStates[width] == WidthState.RetryAvailable) widthStates[width] = WidthState.RetryUsed
        banner.create(
            width,
            onLoaded = {
                if (run == revision && load == BannerDecision.Load.Loading(strip)) {
                    load = BannerDecision.Load.Loaded(strip)
                    evaluate()
                }
            },
            onFailed = { failure ->
                if (run == revision && load == BannerDecision.Load.Loading(strip)) {
                    load = BannerDecision.Load.None
                    widthStates[width] = when (failure) {
                        BannerLoadFailure.NO_FILL -> WidthState.NoFill
                        BannerLoadFailure.NETWORK -> if (widthStates[width] == WidthState.RetryUsed) {
                            WidthState.Suppressed
                        } else {
                            WidthState.CoolingDown(clock() + RECOVERY_COOLDOWN_MS)
                        }
                        BannerLoadFailure.OTHER -> WidthState.Suppressed
                    }
                    evaluate()
                }
            },
        )
    }

    /** Destroys the adapter's view, whenever it holds one: loading, loaded or failed. */
    private fun release() {
        if (adapterHolds) adapter?.destroy()
        adapterHolds = false
    }

    /** Tracks `ad_lifecycle` show and hide on a change (the first evaluation's hide too, as the plugin's first). */
    private fun setShown(show: Boolean) {
        if (showAds == show) return
        showAds = show
        adapter?.setVisible(show)
        shownFlow.value = show
        track("ad_lifecycle", mapOf("action" to if (show) "show" else "hide", "ad_format" to "banner"))
    }

    companion object {
        /** The plugin's minimum time between banner loads, kept in the adapter (`loadInterval` 0). */
        const val SPACING_MS = 5_000L
        private const val RECOVERY_COOLDOWN_MS = 120_000L
    }
}
