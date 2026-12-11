package net.wizardfactory.todayweather

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.test.core.app.ApplicationProvider
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetworkCapabilities

/** #3405: TodayWeatherApp.isOnline checks activeNetwork + NET_CAPABILITY_INTERNET across API 24+. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 34])
class TodayWeatherAppOnlineTest {
    @Test
    fun reportsOnlineOnlyWhenActiveNetworkHasInternetCapability() {
        val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
        val connectivity = app.getSystemService(ConnectivityManager::class.java)!!
        val shadowConnectivity = shadowOf(connectivity)
        val network = connectivity.activeNetwork!!

        val withInternet = ShadowNetworkCapabilities.newInstance()
        shadowOf(withInternet).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowConnectivity.setNetworkCapabilities(network, withInternet)
        assertTrue(app.isOnline())

        val withoutInternet = ShadowNetworkCapabilities.newInstance()
        shadowConnectivity.setNetworkCapabilities(network, withoutInternet)
        assertFalse(app.isOnline())

        shadowConnectivity.setDefaultNetworkActive(false)
        shadowConnectivity.setActiveNetworkInfo(null)
        shadowConnectivity.setNetworkCapabilities(network, null)
        assertFalse(app.isOnline())
    }
}
