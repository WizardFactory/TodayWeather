package net.wizardfactory.todayweather.analytics

import android.util.Log
import com.google.firebase.remoteconfig.FirebaseRemoteConfig
import com.google.firebase.remoteconfig.FirebaseRemoteConfigSettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.BannerPolicy
import net.wizardfactory.todayweather.core.domain.ads.RemoteBannerPolicy

/** The Remote Config calls of `Monetization.loadConfig` (the plugin's bridge); each answers once on the main thread. */
interface RemoteConfigSource {
    fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit)
    fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit)

    /** The stored activated values loaded (an offline start keeps the last fetched policy). */
    fun loadActivated(done: (Boolean) -> Unit)
    fun fetchAndActivate(done: (Boolean) -> Unit)

    /** The activated values and defaults as strings (`getAll`). */
    fun values(): Map<String, String>
}

class FirebaseRemoteConfigSource(private val config: FirebaseRemoteConfig) : RemoteConfigSource {
    override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) {
        config.setDefaultsAsync(defaults).addOnCompleteListener { done(it.isSuccessful) }
    }

    override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) {
        val settings = FirebaseRemoteConfigSettings.Builder().setFetchTimeoutInSeconds(fetchTimeoutSeconds)
            .setMinimumFetchIntervalInSeconds(minimumFetchIntervalSeconds).build()
        config.setConfigSettingsAsync(settings).addOnCompleteListener { done(it.isSuccessful) }
    }

    override fun loadActivated(done: (Boolean) -> Unit) {
        config.ensureInitialized().addOnCompleteListener { done(it.isSuccessful) }
    }

    override fun fetchAndActivate(done: (Boolean) -> Unit) {
        config.fetchAndActivate().addOnCompleteListener { done(it.isSuccessful) }
    }

    override fun values(): Map<String, String> = config.all.mapValues { it.value.asString() }
}

/**
 * The banner policy of an app open (`Monetization.loadConfig`): the defaults, then the activated values, then a fetch;
 * each valid pair applies. It is ready ([State.ready]) when the fetch has applied or failed, or after 12 s; answers
 * after that are ignored. Without Firebase ([source] null) the defaults apply at once.
 */
class RemoteBannerConfig(private val source: RemoteConfigSource?, private val scope: CoroutineScope) {
    data class State(val policy: BannerPolicy, val ready: Boolean, val nativeEnabled: Boolean = true, val interstitialEnabled: Boolean = true,
        val appBannerEnabled: Boolean = false)

    private val state = MutableStateFlow(State(BannerPolicy.DEFAULT, ready = false))
    private var started = false
    private var closed = false
    private var timeout: Job? = null

    val policy: StateFlow<State> = state.asStateFlow()

    /**
     * The interstitial chance for the next draw (`tw_interstitial_chance`), read on the main thread. It is not part of
     * [State], so a change never restarts ad eligibility, and a fetch activated after the timeout still applies it.
     */
    var interstitialChance: Int = DEFAULT_INTERSTITIAL_CHANCE
        private set

    /**
     * What App Open reads from Remote Config, published as one value: `tw_banner_enabled` of the latest valid pair
     * ([allAds], RC-8, RC-13) and the App Open values ([settings]). One activation that changes both is one change, so
     * no subscriber sees one without the other (CODEX-3265-13).
     */
    data class AppOpenConfig(val allAds: Boolean, val settings: AppOpenSettings) {
        companion object {
            val DEFAULT = AppOpenConfig(BannerPolicy.DEFAULT.enabled, AppOpenSettings.DEFAULT)
        }
    }

    private val appOpenState = MutableStateFlow(AppOpenConfig.DEFAULT)

    /**
     * App Open's Remote Config (#3258), from every activation callback: the stored activation and the fetch, also when
     * they answer after the 12 s deadline that finishes the other formats' policy. Like the interstitial chance it is
     * not part of [State], so a change never restarts the other formats; App Open's binding requests or discards with it.
     */
    val appOpen: StateFlow<AppOpenConfig> = appOpenState.asStateFlow()

    /**
     * The activated App Open values now (RC-11): the next opportunity reads what the callbacks applied, without
     * touching Firebase's cache (whose `getAll` can wait on the main thread before Firebase has initialized). Before
     * any activation, and without Firebase, the defaults.
     */
    fun appOpenSettings(): AppOpenSettings = appOpenState.value.settings

    /**
     * App Open's gate besides its own switch: consent permits requests ([consent], no privacy form open), the policy
     * is final and the all-ads switch is on. `tw_banner_delay_seconds` does not apply (RC-12).
     */
    fun appOpenAllowed(consent: Boolean): Boolean = consent && state.value.ready && appOpenState.value.allAds

    fun load() {
        if (started) return
        started = true
        if (source == null) {
            state.value = State(BannerPolicy.DEFAULT, ready = true)
            return
        }
        timeout = scope.launch {
            delay(TIMEOUT_MS)
            finish("timeout")
        }
        try {
            // After the deadline the chain goes on for App Open only (CODEX-3265-14): the other formats keep the policy
            // finished at the deadline, App Open takes every activation that arrives later.
            source.setDefaults(RemoteBannerPolicy.DEFAULTS + mapOf(NATIVE_ENABLED to true, INTERSTITIAL_ENABLED to true,
                APP_BANNER_ENABLED to false, INTERSTITIAL_CHANCE to DEFAULT_INTERSTITIAL_CHANCE) + AppOpenPolicy.DEFAULTS) { ok ->
                if (!ok) return@setDefaults fail()
                source.setSettings(FETCH_TIMEOUT_S, MINIMUM_INTERVAL_S) { set ->
                    if (!set) return@setSettings fail()
                    // The activated values first, so an offline start keeps the kill switch.
                    source.loadActivated { loaded ->
                        if (!loaded) return@loadActivated fail()
                        if (closed) applyAppOpen(source.values()) else apply(source.values())
                        source.fetchAndActivate { fetched ->
                            if (closed) {
                                // The finished policy and switches stay; only the next draws use the activated chance
                                // and App Open its activated values.
                                if (fetched) {
                                    val values = source.values()
                                    interstitialChance = interstitialChance(values[INTERSTITIAL_CHANCE])
                                    applyAppOpen(values)
                                }
                                return@fetchAndActivate
                            }
                            if (!fetched) return@fetchAndActivate fail()
                            apply(source.values())
                            finish("applied")
                        }
                    }
                }
            }
        } catch (e: Exception) {
            fail()
        }
    }

    /** A valid pair applies whole; an invalid one is ignored (`invalid_values`). */
    private fun apply(values: Map<String, String>) {
        // Apply format controls independently, including when an unrelated legacy parameter is malformed.
        state.value = state.value.copy(
            nativeEnabled = values.getOrDefault(NATIVE_ENABLED, "true") == "true",
            interstitialEnabled = values.getOrDefault(INTERSTITIAL_ENABLED, "true") == "true",
            // The anchored banner (#3211): only "true" turns it on, so an absent or invalid value keeps the default off.
            appBannerEnabled = values[APP_BANNER_ENABLED] == "true",
        )
        interstitialChance = interstitialChance(values[INTERSTITIAL_CHANCE])
        applyAppOpen(values)
        val policy = RemoteBannerPolicy.parse(values)
        if (policy == null) {
            Log.i(TAG, "remote_config invalid_values")
            return
        }
        state.value = state.value.copy(policy = policy)
    }

    /**
     * App Open's keys fall back one by one and never invalidate the banner pair (RC-7); a valid pair sets the all-ads
     * value, an invalid one keeps the last valid one (RC-13). Both are published together.
     */
    private fun applyAppOpen(values: Map<String, String>) {
        val allAds = RemoteBannerPolicy.parse(values)?.enabled ?: appOpenState.value.allAds
        appOpenState.value = AppOpenConfig(allAds, AppOpenPolicy.parse(values))
    }

    private fun fail() = finish("bridge_or_fetch_failed")

    private fun finish(result: String) {
        if (closed) return
        closed = true
        timeout?.cancel()
        Log.i(TAG, "remote_config $result")
        state.value = state.value.copy(ready = true)
    }

    companion object {
        const val NATIVE_ENABLED = "tw_native_enabled"
        const val INTERSTITIAL_ENABLED = "tw_interstitial_enabled"
        const val APP_BANNER_ENABLED = "tw_app_banner_enabled"
        /** The forecast interstitial's chance per eligible return, an integer percentage (#3213). */
        const val INTERSTITIAL_CHANCE = "tw_interstitial_chance"
        const val DEFAULT_INTERSTITIAL_CHANCE = 30
        const val TIMEOUT_MS = 12_000L
        const val FETCH_TIMEOUT_S = 10L
        const val MINIMUM_INTERVAL_S = 3600L
        private const val TAG = "TwAnalytics"

        /** Only ASCII digits from 0 to 100 are valid; anything else, including an absent key, gives the default. */
        fun interstitialChance(value: String?): Int {
            if (value.isNullOrEmpty() || !value.all { it in '0'..'9' }) return DEFAULT_INTERSTITIAL_CHANCE
            return value.toIntOrNull()?.takeIf { it <= 100 } ?: DEFAULT_INTERSTITIAL_CHANCE
        }
    }
}
