package net.wizardfactory.todayweather.ads

import android.app.Activity
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.BaseAdView
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowViewGroup

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [AdMobBannerTest.NoAdLoads::class])
class AdMobBannerTest {
    @Implements(BaseAdView::class)
    class NoAdLoads : ShadowViewGroup() {
        var requests = 0

        @Implementation
        fun loadAd(@Suppress("UNUSED_PARAMETER") request: AdRequest) {
            requests++
        }
    }

    @Test
    fun onlyGoogleNetworkErrorsAreRetryable() {
        val activity = Robolectric.buildActivity(Activity::class.java).get()
        val banner = AdMobBanner(activity, "banner-test", track = { _, _ -> true })
        val cases = listOf(
            Triple(MobileAds.ERROR_DOMAIN, AdRequest.ERROR_CODE_NETWORK_ERROR, BannerLoadFailure.NETWORK),
            Triple(MobileAds.ERROR_DOMAIN, AdRequest.ERROR_CODE_NO_FILL, BannerLoadFailure.NO_FILL),
            Triple(MobileAds.ERROR_DOMAIN, AdRequest.ERROR_CODE_INTERNAL_ERROR, BannerLoadFailure.OTHER),
            Triple(MobileAds.ERROR_DOMAIN, 999, BannerLoadFailure.OTHER),
            Triple("mediation", AdRequest.ERROR_CODE_NETWORK_ERROR, BannerLoadFailure.OTHER),
            Triple("mediation", AdRequest.ERROR_CODE_NO_FILL, BannerLoadFailure.OTHER),
        )
        for ((domain, code, expected) in cases) {
            val failures = mutableListOf<BannerLoadFailure>()
            banner.create(360, onLoaded = { error("unexpected load") }, onFailed = { failures += it })
            val view = checkNotNull(banner.view)
            assertEquals(1, Shadow.extract<NoAdLoads>(view).requests)
            val listener = checkNotNull(view.adListener)
            val error = LoadAdError(code, "test", domain, null, null)
            listener.onAdFailedToLoad(error)
            listener.onAdFailedToLoad(error)
            assertEquals(listOf(expected), failures)
        }
        banner.destroy()
    }

    @Test
    fun refreshAndDestroyedViewCallbacksDoNotReportAnInitialFailure() {
        val activity = Robolectric.buildActivity(Activity::class.java).get()
        val banner = AdMobBanner(activity, "banner-test", track = { _, _ -> true })
        var loaded = 0
        val noFailure: (BannerLoadFailure) -> Unit = { error("unexpected initial failure: $it") }
        banner.create(360, onLoaded = { loaded++ }, onFailed = noFailure)
        val listener = checkNotNull(banner.view?.adListener)
        val networkError = LoadAdError(AdRequest.ERROR_CODE_NETWORK_ERROR, "test", MobileAds.ERROR_DOMAIN, null, null)
        listener.onAdLoaded()
        listener.onAdFailedToLoad(networkError)
        assertEquals(1, loaded)

        banner.create(360, onLoaded = { error("destroyed view loaded") }, onFailed = noFailure)
        val destroyedListener = checkNotNull(banner.view?.adListener)
        banner.destroy()
        destroyedListener.onAdFailedToLoad(networkError)
        destroyedListener.onAdLoaded()
    }
}
