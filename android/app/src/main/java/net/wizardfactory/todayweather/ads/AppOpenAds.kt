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
 * App Open's coordinator (#3258, specs/issue-3246.md "App Open"), one per process inside [AppOpenService], on the main
 * thread. One ad is preloaded while [gate] answers values (the owner's gates read now: a usable unit, the Ads SDK
 * started, consent, no privacy form open, the latest activation's `tw_banner_enabled` and `tw_app_open_enabled`; no
 * Remote Config deadline applies), the chance is above 0 (AO-9, #3349) and the allowance has room; it is discarded
 * after four hours. A [refresh] after any gate change drops the loaded ad and any pending load when the gate is closed
 * or the chance is 0, and a load's answer is accepted only if both still allow it when it arrives, so a late callback
 * shows nothing.
 *
 * Each [entry] is one opportunity, evaluated once in the spec's order ([AppOpenPolicy.evaluate]). A return from the
 * background is evaluated at the entry. The process's first entry is the cold launch ([AppEntries.Entry.cold]): its
 * window lasts until the selected place's first weather load settles, ready or failed ([weatherSettled], read again
 * from [weatherSettledNow] at each decision), or [endColdWindow] once the user can interact; it is evaluated at the
 * first of an ad loading inside it and its end, so ready weather is never delayed (AO-6..AO-6c).
 *
 * Every decision (starting a load, accepting its result, reserving a presentation) reads the gates now ([gate]): no
 * decision uses a value captured from an earlier change. A shown ad is charged durably before the present call
 * ([DailyAllowance.reserve]); a presentation error before an impression refunds it; the first impression callback
 * charges a later date. After the presentation the next ad is preloaded.
 */
@MainThread
class AppOpenAds(
    private val request: AppOpenRequest,
    /**
     * The App Open values while every gate is open now (consent, no privacy form, the Ads SDK started, the latest
     * all-ads value, the App Open switch, a usable unit), else null; read at every decision.
     */
    private val gate: () -> AppOpenSettings?,
    private val allowance: DailyAllowance,
    /** The local calendar date, read once per evaluation and again at the impression callback. */
    private val today: () -> Long,
    /** Elapsed milliseconds for the ad's age and the retry spacing. */
    private val clock: () -> Long,
    /** An integer from 0 to 99. */
    private val draw: () -> Int,
    private val track: (String, Map<String, Any?>) -> Boolean,
    /** First-use setup has finished (E-7); checked when a cold launch is evaluated. */
    private val setupDone: () -> Boolean,
    /**
     * The selected place's first weather load has settled now, ready or failed with its retry prompt, read from the
     * repository and the session: the cold launch's window has closed, whether or not [weatherSettled] has run yet.
     */
    private val weatherSettledNow: () -> Boolean,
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
    private var host: AppOpenHost? = null
    private var pendingLoad: Any? = null
    private var loaded: ReadyAppOpenAd? = null
    private var loadedAt = 0L
    private var retryAt: Long? = null
    private var presentation: Presentation? = null
    private var windowOpen = false
    private var weatherShown = false

    /** An activity is attached to present ([attach]). */
    internal val hasHost: Boolean get() = host != null

    /** A presentation is in progress (AL-8a: a second opportunity cannot present over it). */
    val presenting: Boolean get() = presentation != null

    /**
     * A gate or the chance may have changed: preload, or drop the loaded and pending ads, by the gates read now. A chance
     * of 0 can never pass the draw, so it holds no ad either (AO-9, #3349).
     */
    fun refresh() {
        if (loadable() != null) preload() else discard()
    }

    /** The gates' values while an ad may be loaded or kept: every gate open and a chance above 0 (AO-9). */
    private fun loadable(): AppOpenSettings? = gate()?.takeIf { it.chance > 0 }

    /** The activity that may present now (resumed), or null. */
    fun attach(host: AppOpenHost?) {
        this.host = host
    }

    /**
     * An app entry, [opportunity] after classification ([net.wizardfactory.todayweather.core.domain.ads.AppOpenEntries]);
     * [cold] for the process's first entry.
     */
    fun entry(opportunity: Boolean, cold: Boolean = false) {
        if (presentation != null) return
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

    /** The selected place's first weather load settled (held, or failed with its retry prompt): the cold window closes. */
    fun weatherSettled() {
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
     * The cold launch's window has closed: the first weather load settled, read from the source of truth
     * ([weatherSettledNow]) at this moment rather than only from the activity's signal, which may not have run yet.
     */
    private fun coldWindowClosed(): Boolean {
        if (!weatherShown && weatherSettledNow()) weatherShown = true
        if (weatherShown) windowOpen = false
        return weatherShown
    }

    private fun evaluate(cold: Boolean) {
        if (presentation != null) return
        if (cold && (coldWindowClosed() || !setupDone())) return preload()
        val values = gate() ?: return discard()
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
        val values = gate() ?: return
        // AO-9: a chance of 0 requests nothing and keeps nothing loaded.
        if (values.chance <= 0) return discard()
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
                    // A switch turned off or a chance of 0 without a refresh still drops the result (AO-7, AO-9).
                    if (loadable() != null) {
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
 * App Open's allowance record (spec "Allowance"): a (date, count) pair in its own preferences file. The forecast
 * interstitial's `forecast_interstitial` record, which an older build may have left (retired by #3262), is never read
 * or written, so the formats never share an allowance (AL-13).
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
