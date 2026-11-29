package net.wizardfactory.todayweather.ads

import androidx.annotation.MainThread
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance

/**
 * The main activity while it is resumed, as App Open's presenter: it shows the ad over itself and answers what only it
 * knows now.
 */
interface AppOpenPresenter {
    fun present(ad: ReadyAppOpenAd, events: AppOpenEvents)

    /** Its ad privacy options form is open (AO-7). */
    val privacyFormOpen: Boolean

    /** The selected place's first weather load has settled: its weather is held, or the load failed with a retry prompt. */
    fun weatherSettled(): Boolean

    /** A presentation from this presenter is about to cover it (the banner hides, PR-4; the resume reload, PR-3). */
    fun presenting()

    /** That presentation ended; [failed] before an impression. */
    fun ended(failed: Boolean)
}

/**
 * App Open's one owner per process (#3258, plan "State ownership"), held by the `Application`: the coordinator with its
 * loaded ad and cold-launch window, the installation's allowance, the process's entries ([entries]) and its Remote Config
 * reader ([config]). Main activities only register as the presenter while resumed ([attach], [detach]); no App Open state
 * lives in an activity or its view model.
 *
 * Every decision reads its gates now ([gate]): the unit, the Ads SDK started in this process ([sdkReady]), consent from
 * the consent SDK ([canRequestAds]), the presenter's privacy form, and the latest activation's all-ads value and App
 * Open values. A change of any of them only asks the coordinator to read them again ([refresh]).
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
    private var presenter: AppOpenPresenter? = null
    private var presentedBy: AppOpenPresenter? = null

    val ads = AppOpenAds(request, ::gate, allowance, today, clock, draw, track, setupDone,
        weatherSettledNow = { presenter?.weatherSettled() == true })

    init {
        config.onChange = ::refresh
        ads.listener = object : AppOpenAds.Listener {
            override fun presenting() {
                presentedBy = presenter
                presenter?.presenting()
            }

            override fun ended(failed: Boolean) {
                presentedBy?.ended(failed)
                presentedBy = null
            }

            // E-10: the return from the advertiser is no entry.
            override fun clickedThrough() = entries.expectReturn(leaving = true)
        }
    }

    /** A presentation is in progress. */
    val presenting: Boolean get() = ads.presenting

    /** The gates now, in order; null when one is closed. */
    fun gate(): AppOpenSettings? {
        if (!unitUsable || !sdkStarted) return null
        if (presenter?.privacyFormOpen == true) return null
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

    /** Consent, the privacy form or another gate may have changed. */
    fun refresh() = ads.refresh()

    /** [presenter] is resumed: it presents from now on. */
    fun attach(presenter: AppOpenPresenter) {
        this.presenter = presenter
        ads.attach(presenter::present)
    }

    /** [presenter] paused: it presents no more. */
    fun detach(presenter: AppOpenPresenter) {
        if (this.presenter !== presenter) return
        this.presenter = null
        ads.attach(null)
    }

    fun entry(opportunity: Boolean, cold: Boolean) = ads.entry(opportunity, cold)

    fun weatherSettled() = ads.weatherSettled()

    fun endColdWindow() = ads.endColdWindow()
}
