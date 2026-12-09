package net.wizardfactory.todayweather.ads

import androidx.annotation.MainThread
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation

/**
 * The main activity while it is resumed, as App Open's presenter: it shows the ad over itself and answers what only it
 * knows now. The owner holds it only while it is registered.
 */
interface AppOpenPresenter {
    /**
     * Its view model's identity, which outlives the activity (a configuration change, an activity under the ad): the end
     * of a presentation goes to the presenter with this token. It must not reference the activity.
     */
    val token: Any

    fun present(ad: ReadyAppOpenAd, events: AppOpenEvents)

    /** The selected place's first weather load has settled: its weather is held, or the load failed with a retry prompt. */
    fun weatherSettled(): Boolean

    /** A presentation from this presenter is about to cover it (the resume reload, PR-3; the banner follows [AppOpenService.presentation]). */
    fun presenting()

    /** That presentation ended; [failed] before an impression. */
    fun ended(failed: Boolean)
}

/**
 * App Open's one owner per process (#3258, plan "State ownership"), held by the `Application`: the coordinator with its
 * loaded ad and cold-launch window, the installation's allowance, the process's entries ([entries]) and its Remote Config
 * reader ([config]). Main activities only register as the presenter while resumed ([attach], [detach]); the owner keeps
 * no reference to an activity after it detached, only its view model's token for the end of a presentation.
 *
 * Every decision reads its gates now ([gate]): the unit, the Ads SDK started in this process ([sdkReady]), consent from
 * the consent SDK ([canRequestAds]), whether an ad privacy options form is open in the process ([privacyFormChanged]),
 * and the latest activation's all-ads value and App Open values. A change of any of them only asks the coordinator to
 * read them again ([refresh]).
 *
 * An opportunity belongs to the presenter that took its entry ([entry]). Another presenter that registers before it
 * was evaluated (a second main activity, one opened by a widget or a link) ends it; the ad stays for a later entry.
 */
@MainThread
class AppOpenService(
    request: AppOpenRequest,
    allowance: DailyAllowance,
    val entries: AppEntries,
    val config: AppOpenRemoteConfig,
    /** The consent SDK's answer now (`ConsentInformation.canRequestAds`). */
    private val canRequestAds: () -> Boolean,
    private val unitUsable: Boolean,
    today: () -> Long,
    clock: () -> Long,
    draw: () -> Int,
    track: (String, Map<String, Any?>) -> Boolean,
    setupDone: () -> Boolean,
) {
    private var sdkStarted = false
    private var privacyForms = 0
    private var presenter: AppOpenPresenter? = null
    /** The token of the presenter whose entry opened the pending (cold) opportunity. */
    private var opportunityToken: Any? = null
    /** The token of the presenter a presentation started from, until its end is delivered. */
    private var presentedToken: Any? = null
    /**
     * Presentation ends not yet delivered, per token (CODEX-3265-28): whether each failed. A token's presenter detached
     * before its presentation ended; it hears the end once when a presenter with that token registers. Weak keys, so a
     * view model that is gone leaves nothing behind.
     */
    private val undeliveredEnds = java.util.WeakHashMap<Any, Boolean>()

    /**
     * The shells' strips listening to their own token's presentation (CODEX-3348-19, -21), by token identity. A token's
     * entry goes with its last listener, so nothing is kept for a view model whose shell is gone.
     */
    private val presentationListeners = java.util.IdentityHashMap<Any, LinkedHashSet<FullScreenPresentation.Listener>>()

    val ads = AppOpenAds(request, ::gate, allowance, today, clock, draw, track, setupDone,
        weatherSettledNow = { presenter?.weatherSettled() == true })

    init {
        config.onChange = ::refresh
        ads.listener = object : AppOpenAds.Listener {
            override fun presenting() {
                val current = presenter ?: return
                presentedToken = current.token
                // The ad covers only this presenter's activity: its token's shells hear it at once (CODEX-3348-21).
                listenersOf(current.token).forEach { it.presentationStarted() }
                current.presenting()
            }

            override fun ended(failed: Boolean) {
                val token = presentedToken ?: return
                presentedToken = null
                // At the SDK's end, whether or not that activity has resumed (CODEX-3348-19; PR-3 waits for that, not this).
                listenersOf(token).forEach { it.presentationEnded() }
                val current = presenter
                if (current != null && current.token === token) current.ended(failed) else undeliveredEnds[token] = failed
            }

            // E-10: the return from the advertiser is no entry.
            override fun clickedThrough() = entries.expectReturn(leaving = true)
        }
    }

    /** The registered presenter (none after [detach]). */
    internal val heldPresenter: AppOpenPresenter? get() = presenter

    /** The tokens whose presentation end waits for their next presenter. */
    internal val pendingEndTokens: Set<Any> get() = undeliveredEnds.keys.toSet()

    /** The gates now, in order; null when one is closed. */
    fun gate(): AppOpenSettings? {
        if (!unitUsable || !sdkStarted || privacyForms > 0) return null
        val consent = try {
            canRequestAds()
        } catch (_: RuntimeException) {
            false
        }
        if (!consent) return null
        val values = config.current
        if (!values.allAds || !values.settings.enabled) return null
        return values.settings
    }

    /** The Ads SDK has started in this process (`MobileAds.initialize`); it stays started. */
    fun sdkReady() {
        sdkStarted = true
        refresh()
    }

    /**
     * An ad privacy options form opened ([open]) or closed (AO-7): process state, independent of which presenter is
     * registered, so a pause, a resume or another activity cannot reopen requests while a form is open.
     */
    fun privacyFormChanged(open: Boolean) {
        privacyForms = if (open) privacyForms + 1 else (privacyForms - 1).coerceAtLeast(0)
        refresh()
    }

    /** Consent or another gate may have changed. */
    fun refresh() = ads.refresh()

    /**
     * [presenter] is resumed: it presents from now on. A pending opportunity another presenter took ends here; an end
     * of a presentation from this presenter's view model that it missed reaches it now.
     */
    fun attach(presenter: AppOpenPresenter) {
        this.presenter = presenter
        ads.attach(presenter::present)
        if (opportunityToken != null && opportunityToken !== presenter.token) {
            opportunityToken = null
            ads.endColdWindow()
        }
        undeliveredEnds.remove(presenter.token)?.let(presenter::ended)
    }

    /** [presenter] paused: it presents no more, and the owner no longer holds it. */
    fun detach(presenter: AppOpenPresenter) {
        if (this.presenter !== presenter) return
        this.presenter = null
        ads.attach(null)
    }

    /** [presenter] took an entry: [opportunity] after classification, [cold] for the process's first. */
    fun entry(presenter: AppOpenPresenter, opportunity: Boolean, cold: Boolean) {
        if (this.presenter !== presenter) attach(presenter)
        opportunityToken = if (opportunity) presenter.token else null
        ads.entry(opportunity, cold)
    }

    fun weatherSettled() = ads.weatherSettled()

    /** A presentation is in progress in the process, over whichever activity presented it. */
    val presenting: Boolean get() = ads.presenting

    /**
     * The presentation as the shell and the banner of [token]'s view model see it (CODEX-3348-21, #3372): an App Open ad covers exactly the
     * activity that presented it, so [FullScreenPresentation.presenting] is true from the SDK's start to its end of a
     * presentation started by [token]'s presenter, and its listeners hear that start and end at once, whether or not the
     * presenter is resumed. For every other token no presentation exists. The view model creates it once, so the shell's
     * registration stays put across recompositions.
     */
    fun presentation(token: Any): FullScreenPresentation = object : FullScreenPresentation {
        override val presenting: Boolean get() = presentedToken === token

        override fun addListener(listener: FullScreenPresentation.Listener) {
            presentationListeners.getOrPut(token) { LinkedHashSet() } += listener
        }

        override fun removeListener(listener: FullScreenPresentation.Listener) {
            val listeners = presentationListeners[token] ?: return
            listeners -= listener
            if (listeners.isEmpty()) presentationListeners.remove(token)
        }
    }

    private fun listenersOf(token: Any): List<FullScreenPresentation.Listener> = presentationListeners[token]?.toList().orEmpty()

    /** How many tokens have listeners now. */
    internal val listenedTokens: Int get() = presentationListeners.size

    fun endColdWindow() {
        opportunityToken = null
        ads.endColdWindow()
    }
}
