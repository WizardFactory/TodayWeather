package net.wizardfactory.todayweather.analytics

import androidx.annotation.MainThread
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.BannerPolicy
import net.wizardfactory.todayweather.core.domain.ads.RemoteBannerPolicy

/**
 * App Open's Remote Config, one per process (#3258, plan "State ownership"): `tw_banner_enabled` of the latest valid
 * pair and the App Open keys, from every activation of the process at any time: its own load of the stored values
 * ([start]) and each screen's fetch ([activated], wired into every [RemoteBannerConfig]). Unlike the screens' banner and
 * interstitial policy it has no deadline. Decisions read [current]; Firebase's cache is read only in the activation
 * callbacks, never on a decision's path (its `getAll` can wait on the main thread before Firebase has initialized).
 */
@MainThread
class AppOpenRemoteConfig(private val source: RemoteConfigSource?) {
    /** What App Open reads, as one value, so one activation that changes both is one change (RC-8). */
    data class Values(val allAds: Boolean, val settings: AppOpenSettings) {
        companion object {
            /** Before any activation and without Firebase (RC-10). */
            val DEFAULT = Values(BannerPolicy.DEFAULT.enabled, AppOpenSettings.DEFAULT)
        }
    }

    private var started = false

    /** The latest activation's values. */
    var current: Values = Values.DEFAULT
        private set

    /** Runs after each change of [current], so the owner can drop or request an ad by reading the gates again. */
    var onChange: (() -> Unit)? = null

    /** Loads the stored activated values once per process; they apply whenever they answer. */
    fun start() {
        if (started) return
        started = true
        val source = source ?: return
        try {
            source.loadActivated { loaded -> if (loaded) activated(source.values()) }
        } catch (_: Exception) {
        }
    }

    /**
     * An activation's [values]: each App Open key falls back on its own (RC-7); a valid pair sets the all-ads value, an
     * invalid one keeps the last valid one (RC-13).
     */
    fun activated(values: Map<String, String>) {
        val next = Values(RemoteBannerPolicy.parse(values)?.enabled ?: current.allAds, AppOpenPolicy.parse(values))
        if (next == current) return
        current = next
        onChange?.invoke()
    }
}
