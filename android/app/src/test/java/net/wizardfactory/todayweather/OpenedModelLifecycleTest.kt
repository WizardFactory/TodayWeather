package net.wizardfactory.todayweather

import android.app.Activity
import android.content.Intent
import android.location.LocationManager
import android.os.Looper
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import net.wizardfactory.todayweather.ads.AdsPlatform
import net.wizardfactory.todayweather.ads.ConsentFormHandle
import net.wizardfactory.todayweather.analytics.AnalyticsSdk
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.PushTransport
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.core.storage.closeStart
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Foreground/background lifecycle of [OpenedModel] (#3403): backgrounding stops `LocationSwitch` and the session's
 * refresh timer so Doze/background broadcasts cannot fire loads or trip `retry`, while returning after turning
 * location on in System Settings reloads a selected current position once without duplicating `Sender.RESUME`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class OpenedModelLifecycleTest {
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val inputs = File(project, "../core-domain/src/test/resources/corpus/inputs")
    private val seoulBody = File(inputs, "kma-seoul.json").readText()
    private val londonBody = File(inputs, "vc-london.json").readText()
    private val current = Place(currentPosition = true, disable = false, name = "이전", address = "대한민국 서울특별시", location = Location(37.56, 126.98))
    private val london = Place(currentPosition = false, disable = false, name = "런던", address = "영국 런던", location = Location(51.51, -0.13))

    private class Harness(
        val app: TodayWeatherApp,
        val model: OpenedModel,
        val store: ViewModelStore,
        val requests: CopyOnWriteArrayList<String>,
        val fail: AtomicBoolean,
    ) {
        val locationManager: LocationManager get() = app.getSystemService(LocationManager::class.java)

        fun waitForApplies(expected: Int) {
            val deadline = System.currentTimeMillis() + 10_000
            while (model.session.applies.value < expected && System.currentTimeMillis() < deadline) {
                shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(10)
            }
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals("expected applies count", expected, model.session.applies.value)
        }

        fun close() {
            store.clear()
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun startHarness(placeIndex: Int): Harness {
        val base = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
        val requests = CopyOnWriteArrayList<String>()
        val fail = AtomicBoolean(false)
        val app = object : TodayWeatherApp() {
            init {
                attachBaseContext(base)
            }

            override fun serverUrl() = "https://server.test.invalid"
            override fun weatherPhotosUrl() = ""
            override fun remoteConfigSource(): RemoteConfigSource? = null
            override fun tokenSource() = TokenSource { null }
            override fun pushTransport() = PushTransport { 200 }
            override fun analyticsSdk() = object : AnalyticsSdk {
                override fun setCollectionEnabled(enabled: Boolean) {}
                override fun setConsent(analytics: Boolean) {}
                override fun logEvent(name: String, params: Map<String, Any>) {}
            }
            override fun adsPlatform() = object : AdsPlatform {
                override fun canRequestAds() = false
                override fun requestConsentUpdate(activity: Activity, onUpdated: () -> Unit, onFailed: (String) -> Unit) {}
                override fun consentFormRequired() = false
                override fun loadConsentForm(onLoaded: (ConsentFormHandle) -> Unit, onFailed: () -> Unit) {}
                override fun startSdk(onReady: () -> Unit) {}
                override fun privacyOptionsRequired() = false
                override fun showPrivacyOptionsForm(activity: Activity, onDone: (Boolean) -> Unit) {}
            }
            override fun weatherHttp() = HttpGet { url, _ ->
                requests += url
                if (fail.get()) throw HttpStatusException(500)
                if ("51.51" in url) londonBody else seoulBody
            }
            override suspend fun migrate(): AppState = AppState(
                places = listOf(current, london),
                units = UnitSettings.defaults("KR"),
                settings = Settings(refreshInterval = "30"),
            ).closeStart().copy(placeIndex = placeIndex)
        }
        val locationManager = app.getSystemService(LocationManager::class.java)
        shadowOf(locationManager).setLocationEnabled(false)
        runBlocking {
            withTimeout(10_000) {
                app.migration.await()
                app.appState.state.filterNotNull().first()
                app.appState.change {
                    it.copy(
                        places = listOf(current, london),
                        units = UnitSettings.defaults("KR"),
                        settings = Settings(refreshInterval = "30"),
                    ).closeStart().copy(placeIndex = placeIndex)
                }
            }
        }
        val store = ViewModelStore()
        val model = ViewModelProvider(store, ViewModelProvider.AndroidViewModelFactory(app))[OpenedModel::class.java]
        val harness = Harness(app, model, store, requests, fail)
        // Initial activity start + resume; OpenedModel.init loads Sender.INIT.
        model.setForeground(true)
        model.reloadOnResume(resumeReload = false)
        harness.waitForApplies(2)
        assertEquals(1, requests.size)
        return harness
    }

    @Test
    fun backgroundLocationBroadcastDoesNotLoadAndReturnFromSettingsReloadsOnce() {
        val h = startHarness(placeIndex = 0)
        try {
            // Activity stops (user opened System Location Settings); network fails as under Doze.
            h.fail.set(true)
            h.model.setForeground(false)
            shadowOf(h.locationManager).setLocationEnabled(true)
            h.app.sendBroadcast(Intent(LocationManager.PROVIDERS_CHANGED_ACTION).setPackage(h.app.packageName))
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals("no background reload while stopped", 1, h.requests.size)
            assertFalse("retry must stay false in background", h.model.session.retry.value)

            // User returns to foreground: LOCATION_ON reloads once without duplicating RESUME.
            h.fail.set(false)
            h.model.setForeground(true)
            h.model.reloadOnResume(resumeReload = true)
            h.waitForApplies(4)
            assertEquals("single reload on return from Location Settings", 2, h.requests.size)
            assertFalse(h.model.session.retry.value)
        } finally {
            h.close()
        }
    }

    @Test
    fun locationTurnedOnInSettingsStillReloadsWhenActivityWasRecreated() {
        val h = startHarness(placeIndex = 0)
        try {
            h.model.setForeground(false)
            shadowOf(h.locationManager).setLocationEnabled(true)
            // Activity recreated during settings (resumedBefore = false -> resumeReload = false).
            h.model.setForeground(true)
            h.model.reloadOnResume(resumeReload = false)
            h.waitForApplies(4)
            assertEquals("LOCATION_ON still reloads even when resumeReload is false", 2, h.requests.size)
        } finally {
            h.close()
        }
    }

    @Test
    fun locationTurnedOnWhileStoppedOnNonCurrentPlaceRespectsTenMinuteGate() {
        val h = startHarness(placeIndex = 1)
        try {
            h.model.setForeground(false)
            shadowOf(h.locationManager).setLocationEnabled(true)
            h.model.setForeground(true)
            h.model.reloadOnResume(resumeReload = true)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals("non-current place stays gated within 10 minutes", 1, h.requests.size)
        } finally {
            h.close()
        }
    }

    @Test
    fun locationToggledBackOffBeforeResumeDoesNotBypassTenMinuteGate() {
        val h = startHarness(placeIndex = 0)
        try {
            h.model.setForeground(false)
            shadowOf(h.locationManager).setLocationEnabled(true)
            // Interrupted start/stop before onResume, then user turns location back off.
            h.model.setForeground(true)
            h.model.setForeground(false)
            shadowOf(h.locationManager).setLocationEnabled(false)
            h.model.setForeground(true)
            h.model.reloadOnResume(resumeReload = true)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals("toggling location back off clears pending reload", 1, h.requests.size)
        } finally {
            h.close()
        }
    }
}
