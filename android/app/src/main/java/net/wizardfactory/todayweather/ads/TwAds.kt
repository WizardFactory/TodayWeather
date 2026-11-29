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
 * [BannerGate] allows it (the delay), no page hides it ([setShowAds]), no full-screen ad holds it and its load has not
 * failed; the shell reserves the strip at a stable transition and reports it with [place]. The banner is requested at
 * the strip's inner width once the strip is reserved (BA-3), or into the slot while the delay runs, as it preloaded
 * before; it [shown]s only inside a reserved strip of its width that nothing covers (BA-6). A fill or a failure never
 * reserves or releases a strip itself (BA-5): after a failure it stops wanting one, and the shell reclaims it (BA-4).
 * When it stops being eligible the banner is hidden and destroyed, and a later eligibility loads a new one. Loads are
 * at least 5 s apart. The banner belongs to the activity ([attach]), so a configuration change destroys it and loads a
 * new one at the new width; a new strip width within an activity does the same (BA-9). `ad_lifecycle` show and hide
 * and the one `ad_policy_exposure` go to [track].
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
    private var bannerLoaded = false
    /** The current request's load failed (no fill): no strip until a new request is due. */
    private var failed = false
    private var exposed = false
    private var showAds: Boolean? = null
    private var permitted = false
    /** The width a banner was requested at (or waits for the spacing at) for the current adapter and eligibility. */
    private var requestedWidth: Int? = null
    private var revision = 0
    private var adapter: BannerAdapter? = null
    private var lastLoadAt: Long? = null
    private var pendingLoad: Job? = null
    private var delayTimer: Job? = null
    /** Hidden for a full-screen App Open ad until the next interaction ([holdForFullScreen]). */
    private var held = false
    /** The strip width the layout can host (BA-7; null: omitted), the reserved strip's width and whether something covers it. */
    private var slotWidth: Int? = null
    private var reservedWidth: Int? = null
    private var covered = false
    /** The delay of `tw_banner_delay_seconds` still runs: the banner may preload into its slot. */
    private var delayRunning = false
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

    /** Requests a banner when eligible and its strip (or its slot during the delay) has a width; destroys it when no longer eligible. */
    private fun update() {
        if (eligible()) {
            refreshWanted()
            val width = reservedWidth ?: slotWidth?.takeIf { delayRunning }
            val requested = requestedWidth
            if (width != null && requested != null && width != requested) {
                // BA-9: a strip of another width gets a banner of its own.
                discard()
                failed = false
                applyVisibility()
            }
            if (width != null && requestedWidth == null && !failed) return createBanner(width)
        } else if (requestedWidth != null || failed) {
            discard()
            failed = false
        }
        applyVisibility()
    }

    private fun discard() {
        requestedWidth = null
        revision++
        pendingLoad?.cancel()
        pendingLoad = null
        bannerLoaded = false
        adapter?.destroy()
    }

    /** The banner of a new activity, or null when the activity is gone; the old banner is destroyed. The new layout reports its own strip. */
    fun attach(banner: BannerAdapter?) {
        if (banner === adapter) return
        revision++
        pendingLoad?.cancel()
        pendingLoad = null
        adapter?.destroy()
        adapter = banner
        bannerLoaded = false
        failed = false
        requestedWidth = null
        slotWidth = null
        reservedWidth = null
        covered = false
        applyVisibility()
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
        applyVisibility()
    }

    /**
     * A full-screen App Open ad is presented (#3258, spec PR-4): the banner is hidden, and stays loaded, until
     * [releaseFullScreenHold].
     */
    fun holdForFullScreen() {
        if (held) return
        held = true
        applyVisibility()
    }

    /** The next deliberate weather interaction (a tap, a scroll, a tab switch) after a hold shows the banner again. */
    fun releaseFullScreenHold() {
        if (!held) return
        held = false
        applyVisibility()
    }

    /** `createBannerView` at [width], at least 5 s after the previous load; a later attach or destroy cancels a waiting one. */
    private fun createBanner(width: Int) {
        val banner = adapter ?: return refreshWanted()
        val run = ++revision
        requestedWidth = width
        bannerLoaded = false
        failed = false
        val wait = lastLoadAt?.let { SPACING_MS - (clock() - it) } ?: 0
        val load = {
            pendingLoad = null
            lastLoadAt = clock()
            banner.create(
                width,
                onLoaded = {
                    if (run == revision && eligible()) {
                        bannerLoaded = true
                        applyVisibility()
                    }
                },
                onFailed = {
                    if (run == revision) {
                        failed = true
                        applyVisibility()
                    }
                },
            )
        }
        if (wait > 0) pendingLoad = scope.launch {
            delay(wait)
            load()
        } else load()
        // As `onAdapterReady`: the load's answer decides the visibility; only the strip's wish is refreshed now.
        refreshWanted()
    }

    /** Whether the strip is wanted and the delay still runs: what the gate would decide with a loaded banner (BA-3). */
    private fun refreshWanted() {
        val loadable = gate(loaded = true)
        delayRunning = loadable?.recheckInMs != null
        wantedFlow.value = loadable?.show == true && eligible() && !failed && !held
    }

    /** [BannerGate]'s decision now, or as it would be with a loaded banner ([loaded]). */
    private fun gate(loaded: Boolean = bannerLoaded) = config.policy.value.let { policy ->
        // The banner's own switch narrows the all-ads policy: off counts as the kill switch for this format.
        val bannerPolicy = policy.policy.copy(enabled = policy.policy.enabled && policy.appBannerEnabled)
        BannerGate.decide(BannerInputs(ready, enableAds, requestShow, loaded, bannerPolicy, policy.ready, clock() - sessionStart))
    }

    /** `applyVisibility`, with the strip: what is wanted, and what shows inside the reserved strip. */
    private fun applyVisibility() {
        delayTimer?.cancel()
        delayTimer = null
        val policy = config.policy.value
        val decision = gate()
        refreshWanted()
        if (decision == null) return
        decision.recheckInMs?.let { wait ->
            delayTimer = scope.launch {
                delay(wait)
                applyVisibility()
            }
        }
        if (decision.eligible && !exposed) {
            exposed = true
            track("ad_policy_exposure", mapOf("delay_seconds" to policy.policy.delaySeconds))
        }
        val show = decision.show && !held && !covered && reservedWidth != null && reservedWidth == requestedWidth
        if (showAds != show) {
            showAds = show
            shownFlow.value = show
            track("ad_lifecycle", mapOf("action" to if (show) "show" else "hide", "ad_format" to "banner"))
        }
    }

    companion object {
        /** The plugin's minimum time between banner loads, kept in the adapter (`loadInterval` 0). */
        const val SPACING_MS = 5_000L
    }
}
