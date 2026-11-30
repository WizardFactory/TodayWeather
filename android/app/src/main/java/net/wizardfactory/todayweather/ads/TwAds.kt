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
import net.wizardfactory.todayweather.core.domain.shell.BannerLoads

/** One banner of the current activity (the AdMob plugin's banner view). */
interface BannerAdapter {
    /** Loads a banner [widthDp] wide without showing it: [onLoaded] or [onFailed], once, unless [destroy] runs first. */
    fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: () -> Unit)

    fun destroy()
}

/**
 * The anchored banner of an app open (TwAds with the emi adapter, wired back by #3211), in the strip the shell reserves
 * for it below the menu (#3259, specs/issue-3246.md BA-1 to BA-12). It is eligible while the Ads SDK has started and
 * consent permits requests ([setPermitted]; [onSdkReady] is the first permit), the Remote Config policy is final, and
 * both `tw_banner_enabled` (every format) and `tw_app_banner_enabled` (this format) are on. It [wanted]s its strip once
 * [BannerGate] allows it (after `tw_banner_delay_seconds`), no page hides it ([setShowAds]), no full-screen ad covers the
 * app (App Open's hold, [holdForFullScreen], or a forecast interstitial, [setInterstitialShowing]) and its load has not
 * failed at the slot's width; the shell reserves the strip at a stable transition and reports it with [place].
 * [BannerLoads] decides the requests: only into a reserved strip the banner wants, at that strip's width, 5 s apart, a
 * waiting request dropped when the strip goes, no retry at a width whose load failed, a new width requesting again
 * (BA-3, BA-4, BA-7, BA-9). The banner [shown]s only in a reserved strip of its width that nothing covers (BA-6); a fill
 * or a failure never reserves or releases a strip itself (BA-5). When it stops being eligible the banner is hidden and
 * destroyed, and a later eligibility loads a new one. The banner belongs to the activity ([attach]), so a configuration
 * change destroys it and loads a new one at the new width. `ad_lifecycle` show and hide and the one
 * `ad_policy_exposure` go to [track].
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
    private val loads = BannerLoads(SPACING_MS)
    /** Answers of an earlier request or adapter count for nothing. */
    private var revision = 0
    private var adapter: BannerAdapter? = null
    /** The adapter holds a requested banner (loading or loaded) that [drop] destroys. */
    private var hasBanner = false
    private var pendingLoad: Job? = null
    private var delayTimer: Job? = null
    /** Hidden for a full-screen App Open ad until the next interaction ([holdForFullScreen]). */
    private var held = false
    /** A forecast interstitial covers the app ([setInterstitialShowing]). */
    private var interstitial = false
    /** The strip width the layout can host (BA-7; null: omitted), the reserved strip's width and whether something covers it. */
    private var slotWidth: Int? = null
    private var reservedWidth: Int? = null
    private var covered = false
    private val shownFlow = MutableStateFlow(false)
    private val wantedFlow = MutableStateFlow(false)

    /** The banner shows in its reserved strip (the plugin's `showBannerAd`). */
    val shown: StateFlow<Boolean> = shownFlow.asStateFlow()

    /** The banner wants a strip: the shell reserves one at the next stable transition when the layout fits it (BA-3, BA-7). */
    val wanted: StateFlow<Boolean> = wantedFlow.asStateFlow()

    init {
        config.load()
        scope.launch { config.policy.collect { update() } }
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
        update()
    }

    private fun eligible(): Boolean {
        val state = config.policy.value
        return enableAds == true && permitted && state.ready && state.policy.enabled && state.appBannerEnabled
    }

    /**
     * The shell's bottom area now: [slotWidthDp] is the strip width the layout can host (null: the banner is omitted,
     * BA-7), [reservedWidthDp] the width of the strip it has reserved (null: none) and [covered] whether a keyboard, a
     * dialog, the menu or a page's editing hides the banner (BA-6).
     */
    fun place(slotWidthDp: Int?, reservedWidthDp: Int?, covered: Boolean) {
        if (slotWidth == slotWidthDp && reservedWidth == reservedWidthDp && this.covered == covered) return
        slotWidth = slotWidthDp
        reservedWidth = reservedWidthDp
        this.covered = covered
        update()
    }

    /** The banner of a new activity, or null when the activity is gone; the old banner is destroyed. The new layout reports its own strip. */
    fun attach(banner: BannerAdapter?) {
        if (banner === adapter) return
        revision++
        pendingLoad?.cancel()
        pendingLoad = null
        adapter?.destroy()
        adapter = banner
        hasBanner = false
        loads.reset()
        slotWidth = null
        reservedWidth = null
        covered = false
        update()
    }

    /** The activity of [banner] is gone. */
    fun detach(banner: BannerAdapter) {
        if (adapter === banner) attach(null)
    }

    /** A page asks to show or hide the banner (`setShowAds`). */
    fun setShowAds(show: Boolean) {
        requestShow = show
        if (!ready || (enableAds == false && show)) return
        update()
    }

    /**
     * A full-screen App Open ad is presented (#3258, spec PR-4): the banner is hidden, and stays loaded, until
     * [releaseFullScreenHold].
     */
    fun holdForFullScreen() {
        if (held) return
        held = true
        update()
    }

    /** The next deliberate weather interaction (a tap, a scroll, a tab switch) after a hold shows the banner again. */
    fun releaseFullScreenHold() {
        if (!held) return
        held = false
        update()
    }

    /**
     * A forecast interstitial covers the app from its show until its close or a failure to show (BA-6, any full-screen
     * ad): the banner is hidden, stays loaded, and wants its strip again when the interstitial is gone.
     */
    fun setInterstitialShowing(showing: Boolean) {
        if (interstitial == showing) return
        interstitial = showing
        update()
    }

    /** [BannerGate]'s decision now, or as it would be with a loaded banner ([loaded]). */
    private fun gate(loaded: Boolean) = config.policy.value.let { policy ->
        // The banner's own switch narrows the all-ads policy: off counts as the kill switch for this format.
        val bannerPolicy = policy.policy.copy(enabled = policy.policy.enabled && policy.appBannerEnabled)
        BannerGate.decide(BannerInputs(ready, enableAds, requestShow, loaded, bannerPolicy, policy.ready, clock() - sessionStart))
    }

    /** The gate allows the banner now apart from its load (the delay over, no page hiding it) and nothing covers the app. */
    private fun allowed() = gate(loaded = true)?.show == true && eligible() && !held && !interstitial

    /** Requests, waits or discards as [BannerLoads] decides for the reserved strip, then the visibility. */
    private fun update() {
        val reserved = usableStrip().takeIf { adapter != null && allowed() }
        when (val action = loads.next(reserved, eligible() && adapter != null, clock())) {
            BannerLoads.Action.None -> {}
            is BannerLoads.Action.Request -> {
                request(action.widthDp)
                // As `onAdapterReady`: the load's answer decides the visibility; the old banner shows no more (BA-3).
                wantedFlow.value = allowed() && loads.wantsStrip(slotWidth)
                if (showAds == true) setShown(false)
                return
            }
            is BannerLoads.Action.Wait -> {
                drop()
                pendingLoad = scope.launch {
                    delay(action.ms)
                    pendingLoad = null
                    update()
                }
            }
            BannerLoads.Action.Cancel -> {
                pendingLoad?.cancel()
                pendingLoad = null
            }
            BannerLoads.Action.Discard -> drop()
        }
        applyVisibility()
    }

    /** Destroys the banner and any waiting request; their answers count for nothing. */
    private fun drop() {
        revision++
        pendingLoad?.cancel()
        pendingLoad = null
        if (hasBanner) adapter?.destroy()
        hasBanner = false
    }

    /** `createBannerView` at [width] into the reserved strip. */
    private fun request(width: Int) {
        val banner = adapter ?: return
        drop()
        val run = revision
        hasBanner = true
        banner.create(
            width,
            onLoaded = {
                if (run == revision) {
                    loads.loaded(width)
                    applyVisibility()
                }
            },
            onFailed = {
                if (run == revision) {
                    loads.failed(width)
                    applyVisibility()
                }
            },
        )
    }

    /** `applyVisibility`, with the strip: what is wanted, and what shows inside the reserved strip. */
    private fun applyVisibility() {
        delayTimer?.cancel()
        delayTimer = null
        val policy = config.policy.value
        val loadedHere = usableStrip()?.let { loads.state == BannerLoads.State.Loaded(it) } == true
        val loadedAny = loads.state is BannerLoads.State.Loaded
        val decision = gate(loaded = loadedAny)
        wantedFlow.value = allowed() && loads.wantsStrip(slotWidth)
        if (decision == null) return
        decision.recheckInMs?.let { wait ->
            // The delay ends: the strip is wanted, and its reservation brings the request.
            delayTimer = scope.launch {
                delay(wait)
                update()
            }
        }
        if (decision.eligible && !exposed) {
            exposed = true
            track("ad_policy_exposure", mapOf("delay_seconds" to policy.policy.delaySeconds))
        }
        val show = decision.show && loadedHere && !held && !interstitial && !covered
        if (showAds != show) setShown(show)
    }

    private fun setShown(show: Boolean) {
        showAds = show
        shownFlow.value = show
        track("ad_lifecycle", mapOf("action" to if (show) "show" else "hide", "ad_format" to "banner"))
    }

    /**
     * The one strip requests and the display may use: the reserved strip while the window still has a slot of its width
     * (CODEX-3266-14). During a fling BA-5 keeps a strip whose slot went (the window got too short or narrower); the
     * menu stays, but nothing is requested into it and nothing shows in it.
     */
    private fun usableStrip(): Int? = reservedWidth?.takeIf { it == slotWidth }

    companion object {
        /** The plugin's minimum time between banner loads, kept in the adapter (`loadInterval` 0). */
        const val SPACING_MS = 5_000L
    }
}
