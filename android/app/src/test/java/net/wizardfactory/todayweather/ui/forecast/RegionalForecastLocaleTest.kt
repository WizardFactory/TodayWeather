package net.wizardfactory.todayweather.ui.forecast

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.LocaleList
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetworkCapabilities

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RegionalForecastLocaleTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun wrappedUiKeepsTheRawDeviceRegionInAllThreeCoordinateRequests() {
        val original = LocaleList.getDefault()
        try {
            val tags = mutableStateOf("fr-CA")
            LocaleList.setDefault(LocaleList.forLanguageTags(tags.value))
            val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
            val capabilities = ShadowNetworkCapabilities.newInstance()
            shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
            val place = Place(false, false, "Paris", country = "FR", location = Location(48.86, 2.35))
            val weather = JsonObject(emptyMap())
            val entry = WeatherEntry(weather, System.currentTimeMillis(), coordinateAirForecastAvailable = true,
                coordinatePollenForecastAvailable = true, liveWeather = weather)
            val sent = mutableMapOf<String, String>()
            val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { url, headers ->
                sent[url.substringBefore('?').substringAfterLast('/')] = headers.getValue("Accept-Language")
                "{}"
            }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
            rule.setContent {
                val localized = AppLocale.wrap(rule.activity, listOf(tags.value))
                CompositionLocalProvider(LocalContext provides localized, LocalConfiguration provides localized.resources.configuration) {
                    rememberRegionalForecast(repository, place, entry, "FR", active = true,
                        weatherFailed = false, units = UnitSettings.defaults("CA"))
                }
            }
            val feeds = listOf("warnings", "air-forecast", "pollen-forecast")
            assertEquals(feeds.associateWith { "fr-CA" }, rule.runOnIdle { sent.toMap() })
            rule.runOnIdle {
                sent.clear()
                LocaleList.setDefault(LocaleList.forLanguageTags("it-CH"))
                tags.value = "it-CH"
            }
            assertEquals(feeds.associateWith { "en-CH" }, rule.runOnIdle { sent.toMap() })
        } finally {
            LocaleList.setDefault(original)
        }
    }
}
