package net.wizardfactory.todayweather.ads

import android.app.Activity
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds

/**
 * The AdMob banner of an activity (the emi plugin's banner with `size: 'adaptive'`, `autoShow: false`): the anchored
 * adaptive size for the inner width of the strip the shell reserved for it directly above the menu (#3259, #3270, spec BA-2), the unit
 * [unitId]. It reports `ad_lifecycle` request, loaded, failed and impression and `ad_load_error` with the SDK's numeric
 * code only (the message can carry ad unit IDs) to [track]. [BannerSlot] shows it.
 */
class AdMobBanner(
    private val activity: Activity,
    private val unitId: String,
    private val track: (String, Map<String, Any?>) -> Boolean,
    /** A click leaves the app for the advertiser: the return is no App Open entry (#3258, E-10). */
    private val onClicked: () -> Unit = {},
) : BannerAdapter {
    /** The loaded or loading banner view. */
    var view: AdView? by mutableStateOf(null)
        private set

    override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
        destroy()
        var settled = false
        val banner = AdView(activity)
        banner.adUnitId = unitId
        banner.setAdSize(AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp))
        banner.adListener = object : AdListener() {
            override fun onAdLoaded() {
                if (view !== banner) return
                lifecycle("loaded")
                if (!settled) {
                    settled = true
                    onLoaded()
                }
            }

            override fun onAdFailedToLoad(error: LoadAdError) {
                if (view !== banner) return
                lifecycle("failed")
                val code = error.code.takeIf { it in 0..999 }
                Log.i(TAG, "banner_load load_failed error_code=${code ?: "unavailable"}")
                if (code != null) track("ad_load_error", mapOf("ad_format" to "banner", "error_code" to code))
                if (!settled) {
                    settled = true
                    onFailed(classifyBannerLoadFailure(error))
                }
            }

            override fun onAdImpression() {
                lifecycle("impression")
            }

            override fun onAdClicked() = onClicked()
        }
        view = banner
        banner.visibility = View.GONE
        lifecycle("request")
        banner.loadAd(AdRequest.Builder().build())
    }

    override fun destroy() {
        val banner = view
        view = null
        banner?.destroy()
    }

    override fun setVisible(visible: Boolean) {
        view?.visibility = if (visible) View.VISIBLE else View.GONE
    }

    fun pause() {
        view?.pause()
    }

    fun resume() {
        view?.resume()
    }

    private fun lifecycle(action: String) {
        track("ad_lifecycle", mapOf("action" to action, "ad_format" to "banner"))
    }

    /**
     * The anchored adaptive banner's height for a strip [widthDp] wide, as the Ads SDK sizes it for the current
     * orientation (spec BA-3: the strip is reserved at this height before the request).
     */
    fun heightDp(widthDp: Int): Int = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp).height
}

private fun classifyBannerLoadFailure(error: LoadAdError): BannerLoadFailure {
    if (error.domain != MobileAds.ERROR_DOMAIN) return BannerLoadFailure.OTHER
    return when (error.code) {
        AdRequest.ERROR_CODE_NETWORK_ERROR -> BannerLoadFailure.NETWORK
        AdRequest.ERROR_CODE_NO_FILL -> BannerLoadFailure.NO_FILL
        // The SDK's internal error does not establish a retryable network failure.
        AdRequest.ERROR_CODE_INTERNAL_ERROR -> BannerLoadFailure.OTHER
        else -> BannerLoadFailure.OTHER
    }
}

/** The banner view in its reserved strip, centered, the strip's size (the shell gives it the strip's width and height). */
@Composable
fun BannerSlot(banner: AdMobBanner, modifier: Modifier = Modifier) {
    val view = banner.view ?: return
    key(view) {
        AndroidView(factory = { view.also { (it.parent as? ViewGroup)?.removeView(it) } }, modifier = modifier.fillMaxSize())
    }
}

private const val TAG = "TwAds"
