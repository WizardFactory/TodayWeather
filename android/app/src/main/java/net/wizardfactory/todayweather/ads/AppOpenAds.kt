package net.wizardfactory.todayweather.ads

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import androidx.annotation.MainThread
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.appopen.AppOpenAd
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.core.domain.ads.AllowanceCharge
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance

/** The SDK's callbacks of one presentation (`FullScreenContentCallback`). */
interface AppOpenEvents {
    fun showed()
    fun impression()
    fun clicked()
    fun dismissed()
    fun failedToShow()
}

/** A loaded App Open creative, shown once on [activity]. */
fun interface ReadyAppOpenAd {
    fun show(activity: Activity, events: AppOpenEvents)
}

/** One App Open load: [onLoaded] or [onFailed] with the SDK's code, once. */
fun interface AppOpenRequest {
    fun load(onLoaded: (ReadyAppOpenAd) -> Unit, onFailed: (Int) -> Unit)
}

/** The activity in the foreground, which presents an ad over itself. */
fun interface AppOpenHost {
    fun present(ad: ReadyAppOpenAd, events: AppOpenEvents)
}

/**
 * App Open ads of an app open (#3258, specs/issue-3246.md "App Open"), on the main thread. One ad is preloaded while
 * [setAllowed] (consent permits requests, no privacy form is open, the Remote Config policy is final and
 * `tw_banner_enabled` is on), the activated `tw_app_open_enabled` ([settings]) is on, the unit is usable and the
 * allowance has room; it is discarded after four hours. When eligibility drops, the loaded ad and any pending load are
 * dropped, so a late callback shows nothing.
 *
 * Each [entry] is one opportunity, evaluated once in the spec's order ([AppOpenPolicy.evaluate]). A return from the
 * background is evaluated at the entry. The first entry of an app open is the cold launch: its window lasts until
 * [weatherReady] (or [endColdWindow] once the user can interact), and it is evaluated at the first of an ad loading
 * inside it and its end, so ready weather is never delayed. A shown ad is charged durably before the present call
 * ([DailyAllowance.reserve]); a presentation error before an impression refunds it; the first impression callback
 * charges a later date. After the presentation the next ad is preloaded.
 */
@MainThread
class AppOpenAds(
    private val request: AppOpenRequest,
    /** The activated App Open values, read at every evaluation. */
    private val settings: () -> AppOpenSettings,
    private val allowance: DailyAllowance,
    /** The local calendar date, read once per evaluation and again at the impression callback. */
    private val today: () -> Long,
    /** Elapsed milliseconds for the ad's age and the retry spacing. */
    private val clock: () -> Long,
    /** An integer from 0 to 99. */
    private val draw: () -> Int,
    private val track: (String, Map<String, Any?>) -> Boolean,
    private val unitUsable: Boolean,
    /** First-use setup has finished (E-7); checked when a cold launch is evaluated. */
    private val setupDone: () -> Boolean,
    /**
     * The selected place's weather is held now (the repository's current value): the cold launch's window has closed,
     * whether or not [weatherReady] has been called yet.
     */
    private val weatherHeld: () -> Boolean,
) {
    /** The shell's side of a presentation: the banner and the activity's return. */
    interface Listener {
        /** A presentation was reserved and is about to be presented. */
        fun presenting()

        /** It ended: dismissed, or [failed] before an impression. */
        fun ended(failed: Boolean)

        /** The user followed the ad out of the app (E-10). */
        fun clickedThrough()
    }

    var listener: Listener? = null
    private var allowed = false
    private var host: AppOpenHost? = null
    private var pendingLoad: Any? = null
    private var loaded: ReadyAppOpenAd? = null
    private var loadedAt = 0L
    private var retryAt: Long? = null
    private var presentation: Presentation? = null
    private var entered = false
    private var windowOpen = false
    private var weatherShown = false

    /** A presentation is in progress (AL-8a: a second opportunity cannot present over it). */
    val presenting: Boolean get() = presentation != null

    /** Consent, the request policy and the all-ads switch allow App Open now. */
    fun setAllowed(allowed: Boolean) {
        this.allowed = allowed
        refresh()
    }

    /** The App Open switch may have changed: preload, or drop the loaded and pending ads. */
    fun refresh() {
        if (openSettings() != null) preload() else discard()
    }

    /** The activity that may present now (resumed), or null. */
    fun attach(host: AppOpenHost?) {
        this.host = host
    }

    /** An app entry, [opportunity] after classification ([net.wizardfactory.todayweather.core.domain.ads.AppOpenEntries]). */
    fun entry(opportunity: Boolean) {
        if (presentation != null) return
        val cold = !entered
        entered = true
        if (!opportunity) {
            windowOpen = false
            preload()
            return
        }
        if (!cold) return evaluate(cold = false)
        // The cold launch's window closed when weather became ready, with no ad loaded inside it (AO-6, AO-6a): this
        // opportunity is over, and an ad loaded since then serves a later entry.
        if (coldWindowClosed()) return preload()
        if (freshAd() != null) return evaluate(cold = true)
        windowOpen = true
        preload()
    }

    /** The selected place's weather is held and about to be drawn: the cold launch's window closes. */
    fun weatherReady() {
        weatherShown = true
        if (!windowOpen) return
        // Evaluated as "no loaded ad" (an ad loaded inside the window was evaluated at its load): the opportunity ends.
        windowOpen = false
        preload()
    }

    /** The user can interact, or the activity left the foreground: a cold launch's window ends without a presentation. */
    fun endColdWindow() {
        windowOpen = false
    }

    /**
     * The activated App Open values while every gate is open, or null: consent and the all-ads switch ([setAllowed]) and
     * the unit are checked first, so a closed gate never reads the values.
     */
    private fun openSettings(): AppOpenSettings? {
        if (!allowed || !unitUsable) return null
        return settings().takeIf { it.enabled }
    }

    /**
     * The cold launch's window has closed: weather became ready, read from the source of truth ([weatherHeld]) at this
     * moment rather than only from the activity's signal, which may not have run yet (CODEX-3265-1).
     */
    private fun coldWindowClosed(): Boolean {
        if (!weatherShown && weatherHeld()) weatherShown = true
        if (weatherShown) windowOpen = false
        return weatherShown
    }

    private fun evaluate(cold: Boolean) {
        if (presentation != null) return
        if (cold && (coldWindowClosed() || !setupDone())) return preload()
        val values = openSettings() ?: return discard()
        val host = host ?: return preload()
        val ad = freshAd()
        val age = if (ad != null) clock() - loadedAt else null
        val date = today()
        val outcome = AppOpenPolicy.evaluate(true, age, { allowance.permits(date, values.dailyCap) }, values.chance, draw)
        if (outcome != AppOpenPolicy.Outcome.SHOW) return preload()
        val charge = allowance.reserve(date, values.dailyCap) ?: return
        loaded = null
        val shown = Presentation(charge)
        presentation = shown
        listener?.presenting()
        try {
            host.present(ad!!, shown)
        } catch (_: RuntimeException) {
            shown.failedToShow()
        }
    }

    /** The loaded ad while it is younger than four hours; an older one is discarded (AO-5). */
    private fun freshAd(): ReadyAppOpenAd? {
        if (loaded != null && clock() - loadedAt >= AppOpenPolicy.MAX_AGE_MS) loaded = null
        return loaded
    }

    private fun discard() {
        pendingLoad = null
        loaded = null
    }

    private fun preload() {
        val values = openSettings() ?: return
        if (pendingLoad != null || presentation != null || freshAd() != null) return
        if (!allowance.permits(today(), values.dailyCap)) return
        if (retryAt?.let { clock() < it } == true) return
        val token = Any()
        pendingLoad = token
        lifecycle("request")
        try {
            request.load(onLoaded = { ad ->
                if (pendingLoad === token) {
                    pendingLoad = null
                    // A switch turned off without a refresh still drops the result (AO-7).
                    if (openSettings() != null) {
                        loaded = ad
                        loadedAt = clock()
                        lifecycle("loaded")
                        if (windowOpen) {
                            windowOpen = false
                            evaluate(cold = true)
                        }
                    }
                }
            }, onFailed = { code ->
                if (pendingLoad === token) {
                    pendingLoad = null
                    retryAt = clock() + RETRY_AFTER_FAILURE_MS
                    lifecycle("failed")
                    if (code in 0..999) track("ad_load_error", mapOf("ad_format" to FORMAT, "error_code" to code))
                }
            })
        } catch (_: RuntimeException) {
            pendingLoad = null
            retryAt = clock() + RETRY_AFTER_FAILURE_MS
            lifecycle("failed")
        }
    }

    private fun lifecycle(action: String) {
        track("ad_lifecycle", mapOf("action" to action, "ad_format" to FORMAT))
    }

    /** One presentation's callbacks; any after its end are ignored. */
    private inner class Presentation(private val charge: AllowanceCharge) : AppOpenEvents {
        private var impressed = false

        private fun current() = presentation === this

        override fun showed() {
            if (current()) lifecycle("show")
        }

        override fun impression() {
            if (!current() || impressed) return
            impressed = true
            allowance.impression(charge, today())
            lifecycle("impression")
        }

        override fun clicked() {
            if (current()) listener?.clickedThrough()
        }

        override fun dismissed() {
            if (!current()) return
            lifecycle("hide")
            end(failed = false)
        }

        override fun failedToShow() {
            if (!current()) return
            if (!impressed) allowance.refund(charge)
            lifecycle("show_failed")
            end(failed = true)
        }

        private fun end(failed: Boolean) {
            presentation = null
            listener?.ended(failed)
            preload()
        }
    }

    companion object {
        /** A failed load is retried at a later opportunity, at least this long after it. */
        const val RETRY_AFTER_FAILURE_MS = 60_000L
        private const val FORMAT = "app_open"
    }
}

/**
 * App Open's allowance record (spec "Allowance"): a (date, count) pair in its own preferences file, beside the forecast
 * interstitial's `forecast_interstitial` record, so neither consumes the other's allowance (AL-13).
 */
class AppOpenStore(private val prefs: SharedPreferences) {
    fun load(): AllowanceDay? {
        if (!prefs.contains(DAY) || !prefs.contains(COUNT)) return null
        return AllowanceDay(prefs.getLong(DAY, Long.MIN_VALUE), prefs.getLong(COUNT, 0))
    }

    /**
     * commit() is intentional: a charge must be on disk before the present call (AL-8), and survive the process. Like
     * every commit it updates memory before it reports the disk result, which [DailyAllowance] accounts for. None
     * removes the record. One per installation: `TodayWeatherApp.appOpenAllowance`.
     */
    fun save(day: AllowanceDay?): Boolean {
        val edit = prefs.edit()
        if (day == null) edit.remove(DAY).remove(COUNT) else edit.putLong(DAY, day.date).putLong(COUNT, day.count)
        return edit.commit()
    }

    fun allowance() = DailyAllowance(load = ::load, save = ::save)

    companion object {
        const val FILE = "app_open"
        private const val DAY = "day"
        private const val COUNT = "count"
    }
}

/** Google's App Open ad for [unitId], loaded with the application context and shown on the presenting activity. */
fun adMobAppOpenRequest(context: Context, unitId: String) = AppOpenRequest { onLoaded, onFailed ->
    AppOpenAd.load(context.applicationContext, unitId, AdRequest.Builder().build(), object : AppOpenAd.AppOpenAdLoadCallback() {
        override fun onAdLoaded(ad: AppOpenAd) = onLoaded(ReadyAppOpenAd { activity, events ->
            ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                override fun onAdShowedFullScreenContent() = events.showed()
                override fun onAdImpression() = events.impression()
                override fun onAdClicked() = events.clicked()
                override fun onAdDismissedFullScreenContent() = events.dismissed()
                override fun onAdFailedToShowFullScreenContent(error: AdError) = events.failedToShow()
            }
            ad.show(activity)
        })

        override fun onAdFailedToLoad(error: LoadAdError) = onFailed(error.code)
    })
}

/**
 * `OpenedModel`'s binding of App Open to its gate: every change of consent ([consent], read through [consentAllowed],
 * which also closes for an open privacy form), of the Remote Config policy or of the App Open values sets
 * [AppOpenAds.setAllowed] from [RemoteBannerConfig.appOpenAllowed].
 */
fun CoroutineScope.bindAppOpen(appOpen: AppOpenAds, config: RemoteBannerConfig, consent: Flow<Boolean>, consentAllowed: () -> Boolean): Job =
    launch {
        combine(consent, config.policy, config.appOpen) { _, _, _ -> }.collect { appOpen.setAllowed(config.appOpenAllowed(consentAllowed())) }
    }
