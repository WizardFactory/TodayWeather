package net.wizardfactory.todayweather.ads

import androidx.activity.ComponentActivity
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.FullScreenContentCallback
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.shell.ShellNavigation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The forecast interstitial reports when it covers the app (#3259, CODEX-3266-4, spec BA-6 "any full-screen ad"), so the
 * banner hides and its strip goes: true just before the SDK's show, false at the close, at a failure to show, when the
 * show call throws and when the activity goes with the ad up. Its own tab and allowance behaviour stays as it was.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ForecastInterstitialFullScreenTest {
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().windowFocusChanged(true).get()
    private val states = mutableListOf<Boolean>()
    private var presentation: FullScreenContentCallback? = null
    private var pendingLoad: ((ReadyForecastAd) -> Unit)? = null
    private var throwOnShow = false
    private val request = ForecastAdRequest { loaded, _ -> pendingLoad = loaded }
    private val creative = ReadyForecastAd {
        if (throwOnShow) throw IllegalStateException("no window")
        presentation = it
    }
    private val nav = ShellNavigation(Tab.HOURLY)

    private fun controller() = ForecastInterstitial(activity, "offline-fixture", { _, _ -> true }, request, { 0.0 },
        "test_forecast_interstitial_" + System.nanoTime(), chance = { 100 }, fullScreen = { states += it })

    /** Both forecast tabs seen, a creative loaded: the next switch shows it. */
    private fun ready(ads: ForecastInterstitial) {
        ads.recordVisible(Tab.HOURLY)
        ads.setEnabled(true)
        nav.selected = Tab.DAILY
        ads.recordVisible(Tab.DAILY)
        nav.selected = Tab.HOURLY
        ads.recordVisible(Tab.HOURLY)
        pendingLoad!!(creative)
    }

    private fun tap(ads: ForecastInterstitial, tab: Tab) {
        if (!nav.deferForecast(tab, ads::handleTap)) nav.selected = tab
        ads.recordVisible(nav.selected)
    }

    @Test
    fun BA_6_theShownInterstitialCoversTheBannerUntilItsClose() {
        val ads = controller()
        ready(ads)
        tap(ads, Tab.DAILY)
        assertNotNull("the interstitial shows", presentation)
        assertEquals(listOf(true), states)
        presentation!!.onAdShowedFullScreenContent()
        presentation!!.onAdDismissedFullScreenContent()
        assertEquals(listOf(true, false), states)
        assertEquals("its tab opens after the close, as before", Tab.DAILY, nav.selected)
    }

    @Test
    fun BA_6_aFailureToShowReleasesTheBanner() {
        val ads = controller()
        ready(ads)
        tap(ads, Tab.DAILY)
        presentation!!.onAdFailedToShowFullScreenContent(AdError(0, "fixture", "test"))
        assertEquals(listOf(true, false), states)
        assertEquals(Tab.DAILY, nav.selected)
    }

    @Test
    fun BA_6_aThrownShowAndAGoneActivityReleaseTheBanner() {
        val ads = controller()
        ready(ads)
        throwOnShow = true
        tap(ads, Tab.DAILY)
        assertEquals(listOf(true, false), states)

        val other = controller()
        throwOnShow = false
        presentation = null
        nav.selected = Tab.HOURLY
        ready(other)
        tap(other, Tab.DAILY)
        states.clear()
        other.destroy()
        assertEquals("the ad's activity went while it showed", listOf(false), states)
    }
}
