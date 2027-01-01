package net.wizardfactory.todayweather.ui.forecast

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.LocaleList
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.produceIn
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.core.data.ForecastPresentation
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.LoadResult
import net.wizardfactory.todayweather.core.data.SelectionProduct
import net.wizardfactory.todayweather.core.data.SelectionTarget
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherRequests
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowConnectivityManager
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RegionalForecastLocaleTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun originalWarningCompletesAfterWeatherFailureWithoutADismissalDispatch() {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
        val city = Place(false, false, "Madrid", country = "ES", location = Location(40.42, -3.7))
        val now = Instant.parse("2026-12-14T00:00:00Z").toEpochMilli()
        val units = UnitSettings.defaults("ES")
        val preview = WeatherEntry(JsonObject(emptyMap()), now - 900_000, responseCountry = "ES", responseLocation = city.location)
        val starts = CopyOnWriteArrayList<String>()
        val cancellations = CopyOnWriteArrayList<String>()
        val weather = CompletableDeferred<Unit>()
        val warning = CompletableDeferred<Unit>()
        val body = """
            {"location":{"lat":40.42,"lon":-3.7,"country":"ES"},"checkedAt":"2026-12-14T00:00:00.000Z",
             "sources":[{"issuer":"AEMET","state":"current","asOf":"2026-12-13T23:00:00.000Z","freshUntil":"2026-12-14T00:02:00.000Z"}],
             "warnings":[{"id":"original","issuer":"AEMET","issuerLabel":"AEMET","event":"Strong wind","level":"naranja",
              "effectiveAt":"2026-12-13T23:00:00.000Z","expiresAt":"2026-12-14T00:02:00.000Z"}]}
        """.trimIndent()
        val language = WeatherRequests.acceptLanguage(AppLocale.systemTags())
        val selection = ForecastSelectionScope(WeatherRepository.key(city), "ES", "", language, units.airUnit,
            WeatherRequests.VERSION, "live")
        val target = SelectionTarget(SelectionProduct.WARNINGS, 40.42, -3.7, language,
            WeatherRequests.warningUnitsQuery(units), "warnings")
        assertTrue("Fixture has B warning facts", ForecastPresentation.canReplace(Json.parseToJsonElement(body).jsonObject, target, selection, now))
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { url, _ ->
            val endpoint = if (url.substringBefore('?').endsWith("/warnings")) "warnings" else "weather"
            starts.add(endpoint)
            try {
                if (endpoint == "weather") {
                    weather.await()
                    throw HttpStatusException(503)
                }
                warning.await()
                body
            } catch (error: CancellationException) {
                cancellations.add(endpoint)
                throw error
            }
        }, clock = { now }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val retry = mutableStateOf(false)
        val open = mutableStateOf(false)
        val colors = ForecastColors.of(Theme.LIGHT, false)
        val loader = CoroutineScope(Dispatchers.Unconfined)
        val rendered = AtomicReference<RegionalForecast>()
        try {
            rule.setContent {
                val forecast = rememberRegionalForecast(repository, city, preview, "ES", active = true,
                    retryShown = retry.value, units = units, now = { now })
                androidx.compose.runtime.SideEffect { rendered.set(forecast) }
                Column(Modifier.fillMaxSize()) {
                    ForecastMessages(forecast.presentation?.messages.orEmpty(), colors, {}, { open.value = true })
                    if (open.value && forecast.hasWarning) RegionalWarningDetails(forecast, { open.value = false }, {})
                }
            }
            rule.waitUntil { starts == listOf("warnings") }
            val languages = AppLocale.systemTags()
            val attempt = loader.async { repository.load(city, units, languages, force = true) }
            rule.waitUntil { starts == listOf("warnings", "weather") }
            weather.complete(Unit)
            rule.waitUntil { attempt.isCompleted }
            rule.runOnIdle { retry.value = true }
            rule.waitForIdle()
            assertEquals(WeatherRepository.PresentationLoad.FAILED,
                repository.presentationLoad(city, units, WeatherRequests.acceptLanguage(languages)))
            assertEquals(emptyList<String>(), cancellations.toList())
            rule.runOnIdle { retry.value = false }
            warning.complete(Unit)
            try {
                rule.waitUntil(5_000) { rule.onAllNodesWithTag("regional-warning").fetchSemanticsNodes().size == 1 }
            } finally {
                println("Madrid Android startup starts=$starts cancelled=$cancellations detail=${rendered.get()?.warnings} header=${rendered.get()?.presentation}")
            }
            rule.onNodeWithTag("regional-warning").assertIsDisplayed().performClick()
            rule.onNodeWithTag("regional-warning-details").assertIsDisplayed()
            rule.waitForIdle()
            assertEquals(listOf("warnings", "weather"), starts.toList())
            assertFalse(cancellations.contains("warnings"))
            println("Madrid Android startup starts=$starts cancelled=$cancellations with disk, 503 and retry dismissal")
        } finally {
            loader.cancel()
        }
    }

    @Test
    fun restoresOneWarningAfterFailureBeforeDismissal() = warningAfterDismissal("before")

    @Test
    fun restoresOneWarningAfterFailureAfterDismissal() = warningAfterDismissal("after")

    @Test
    fun startsSkippedWarningWhenTheDismissalRestoresEligibility() = warningAfterDismissal("skipped")

    @Test
    fun anAuthoritativeEmptyWarningConsumesTheDismissal() = warningAfterDismissal("empty")

    @Test
    fun anActivePageChangeInvalidatesTheUnfulfilledDismissal() = warningAfterDismissal("inactive")

    @Test
    fun aNewDismissalRestoresEligibilityAfterAnEarlierReplacementFailed() = warningAfterDismissal("nextCycle")

    @Test
    fun aLaterDismissalRestoresEligibilityAfterAnAuthoritativeEmptyExpires() = warningAfterDismissal("expiry")

    @Test
    fun aCacheVisitDiscardsItsOldEdgeButKeepsObservingLaterDismissals() {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
        val city = Place(false, false, "Madrid", country = "ES", location = Location(40.42, -3.7))
        val units = UnitSettings.defaults("ES")
        val now = Instant.parse("2026-12-14T00:00:00Z").toEpochMilli()
        val languages = AppLocale.systemTags()
        val starts = CopyOnWriteArrayList<Int>()
        val pending = CompletableDeferred<String>()
        val weather = """{"name":"Madrid","country":"ES","location":{"lat":40.42,"long":-3.7},"thisTime":[{},{}],"daily":[],"hourly":[]}"""
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { url, _ ->
            if (url.substringBefore('?').endsWith("/warnings")) {
                val index = starts.size
                starts.add(index)
                if (index == 0) pending.await() else throw HttpStatusException(503)
            } else weather
        }, clock = { now }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val publication = runBlocking { repository.loadFromWidget(city, units, languages) { true } } as LoadResult.Loaded
        val entry = mutableStateOf<WeatherEntry?>(null)
        val retry = mutableStateOf(false)
        val warnings = AtomicReference<List<String>?>()
        val close = rule.onNodeWithText(rule.activity.getString(net.wizardfactory.todayweather.R.string.LOC_CLOSE))
        try {
            rule.setContent {
                val forecast = rememberRegionalForecast(repository, city, entry.value, "ES",
                    active = true, retryShown = retry.value, units = units, now = { now })
                androidx.compose.runtime.SideEffect { warnings.set(forecast.warnings.map { it.event }) }
                if (retry.value) RetryDialog(onClose = { retry.value = false }, onRetry = { retry.value = false })
            }
            rule.waitUntil(5_000) { starts == listOf(0) }
            rule.runOnIdle { retry.value = true }
            rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
            assertEquals(LoadResult.Skipped, runBlocking { repository.load(city, units, languages, force = false) })
            assertEquals(WeatherRepository.PresentationLoad.NO_ATTEMPT,
                repository.presentationLoad(city, units, WeatherRequests.acceptLanguage(languages)))
            close.performClick()
            rule.onNodeWithTag(RETRY_DIALOG).assertDoesNotExist()
            pending.complete("""
                {"location":{"lat":40.42,"lon":-3.7,"country":"ES"},"checkedAt":"2026-12-14T00:00:00.000Z",
                 "sources":[{"issuer":"AEMET","state":"current","asOf":"2026-12-13T23:00:00.000Z","freshUntil":"2026-12-14T00:02:00.000Z"}],
                 "warnings":[{"id":"late","issuer":"AEMET","event":"Old visit","effectiveAt":"2026-12-13T23:00:00.000Z",
                              "expiresAt":"2026-12-14T00:02:00.000Z"}]}
            """.trimIndent())
            rule.waitForIdle()
            assertEquals(listOf(0), starts.toList())
            assertEquals(emptyList<String>(), warnings.get())
            rule.runOnIdle { entry.value = publication.entry }
            rule.waitForIdle()
            assertEquals(listOf(0), starts.toList())
            rule.runOnIdle { retry.value = true }
            rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
            close.performClick()
            rule.onNodeWithTag(RETRY_DIALOG).assertDoesNotExist()
            rule.waitUntil(5_000) { starts == listOf(0, 1) }
            rule.waitForIdle()
            assertEquals(emptyList<String>(), warnings.get())
        } finally {
            pending.completeExceptionally(HttpStatusException(503))
            println("Cache visit stages ended with warning starts=$starts")
        }
    }

    @Test
    fun lostDefaultCancelsEvenWhenTheSynchronousNetworkSnapshotHasNotCaughtUp() {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val original = checkNotNull(manager.activeNetwork)
        val next = ShadowNetwork.newInstance(88)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(manager).setNetworkCapabilities(original, capabilities)
        val city = Place(false, false, "Madrid", country = "ES", location = Location(40.42, -3.7))
        val retry = mutableStateOf(false)
        val pending = CompletableDeferred<String>()
        val starts = CopyOnWriteArrayList<Int>()
        val cancellations = CopyOnWriteArrayList<Int>()
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ ->
            val index = starts.size
            starts.add(index)
            try {
                pending.await()
            } catch (cancelled: CancellationException) {
                cancellations.add(index)
                throw cancelled
            }
        }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        try {
            rule.setContent {
                rememberRegionalForecast(repository, city, null, "ES", active = true, retryShown = retry.value,
                    units = UnitSettings.defaults("ES"))
                if (retry.value) RetryDialog(onClose = { retry.value = false }, onRetry = { retry.value = false })
            }
            rule.waitUntil(5_000) { starts == listOf(0) }
            val callback = shadowOf(manager).networkCallbacks.single()
            rule.runOnIdle {
                callback.onAvailable(original)
                callback.onCapabilitiesChanged(original, capabilities)
                callback.onAvailable(next)
                callback.onCapabilitiesChanged(next, capabilities)
                callback.onLost(original)
                retry.value = true
            }
            rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
            assertEquals(emptyList<Int>(), cancellations.toList())
            assertEquals(listOf(0), starts.toList())
            rule.runOnIdle {
                assertEquals(original, manager.activeNetwork)
                callback.onLost(next)
            }
            rule.waitUntil(4_000) { cancellations == listOf(0) }
            rule.runOnIdle {
                callback.onAvailable(original)
                callback.onCapabilitiesChanged(original, capabilities)
            }
            rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
            assertEquals(listOf(0), starts.toList())
            rule.onNodeWithText(rule.activity.getString(net.wizardfactory.todayweather.R.string.LOC_CLOSE)).performClick()
            rule.onNodeWithTag(RETRY_DIALOG).assertDoesNotExist()
            rule.waitUntil(5_000) { starts == listOf(0, 1) }
        } finally {
            pending.completeExceptionally(HttpStatusException(503))
            println("Default network callbacks: starts=$starts cancelled=$cancellations")
        }
    }

    @Test
    @Config(shadows = [DefaultNetworkRegistrationShadow::class])
    fun registrationObservesLossThatHappensBeforeTheFirstCallback() = runBlocking {
        val (manager, shadow) = defaultNetworkRegistration()
        shadow.afterRegister = { shadow.offline = true }

        assertFalse(withTimeout(4_000) { manager.onlineStates().first() })
    }

    @Test
    @Config(shadows = [DefaultNetworkRegistrationShadow::class])
    fun aDeliveredLossTakesPrecedenceOverAStaleRegistrationSnapshot() = runBlocking {
        val (manager, shadow) = defaultNetworkRegistration()
        val active = checkNotNull(manager.activeNetwork)
        shadow.afterRegister = { callback -> callback.onLost(active) }

        val online = manager.onlineStates().produceIn(this)
        try {
            assertFalse(withTimeout(4_000) { online.receive() })
            assertEquals(active, manager.activeNetwork)
            val callback = shadow.networkCallbacks.single()
            callback.onAvailable(active)
            callback.onCapabilitiesChanged(active, checkNotNull(manager.getNetworkCapabilities(active)))
            assertTrue(withTimeout(4_000) { online.receive() })
            callback.onLost(active)
            assertFalse(withTimeout(4_000) { online.receive() })
        } finally {
            online.cancel()
        }
    }

    @Test
    @Config(sdk = [24], shadows = [DefaultNetworkRegistrationShadow::class])
    fun aNougatDefaultIsAvailableWithoutAnImmediateCapabilitiesCallback() = runBlocking {
        val (manager, shadow) = defaultNetworkRegistration()
        val active = checkNotNull(manager.activeNetwork)
        val capabilities = checkNotNull(manager.getNetworkCapabilities(active))
        shadow.offline = true
        val online = manager.onlineStates().produceIn(this)
        try {
            assertFalse(withTimeout(4_000) { online.receive() })
            val callback = shadow.networkCallbacks.single()
            callback.onAvailable(active)
            assertTrue(withTimeout(4_000) { online.receive() })
            callback.onCapabilitiesChanged(active, capabilities)
            callback.onLost(active)
            assertFalse(withTimeout(4_000) { online.receive() })
        } finally {
            online.cancel()
        }
    }

    private fun defaultNetworkRegistration(): Pair<ConnectivityManager, DefaultNetworkRegistrationShadow> {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val shadow = Shadow.extract<DefaultNetworkRegistrationShadow>(manager)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadow.setNetworkCapabilities(checkNotNull(manager.activeNetwork), capabilities)
        return manager to shadow
    }

    private fun warningAfterDismissal(order: String) {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
        val city = Place(false, false, "Madrid", country = "ES", location = Location(40.42, -3.7))
        val now = AtomicLong(Instant.parse("2026-12-14T00:00:00Z").toEpochMilli())
        val units = UnitSettings.defaults("ES")
        val retry = mutableStateOf(order == "skipped")
        val active = mutableStateOf(true)
        val starts = CopyOnWriteArrayList<Int>()
        val cancellations = CopyOnWriteArrayList<Int>()
        val failures = CopyOnWriteArrayList<Int>()
        val replies = List(3) { CompletableDeferred<String>() }
        val empty = """
            {"location":{"lat":40.42,"lon":-3.7,"country":"ES"},"checkedAt":"2026-12-14T00:00:00.000Z",
             "sources":[{"issuer":"AEMET","state":"current","asOf":"2026-12-13T23:00:00.000Z",
                         "freshUntil":"2026-12-14T00:02:00.000Z"}],"warnings":[]}
        """.trimIndent()
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { url, _ ->
            check(url.substringBefore('?').endsWith("/warnings"))
            val index = starts.size
            starts.add(index)
            try {
                replies[index].await()
            } catch (error: CancellationException) {
                cancellations.add(index)
                throw error
            } catch (error: HttpStatusException) {
                failures.add(index)
                throw error
            }
        }, clock = now::get, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val renderedWarnings = AtomicReference<List<String>?>()
        try {
            rule.setContent {
                val forecast = rememberRegionalForecast(repository, city, null, "ES",
                    active = active.value, retryShown = retry.value, units = units, now = now::get)
                androidx.compose.runtime.SideEffect { renderedWarnings.set(forecast.warnings.map { it.event }) }
                if (retry.value) RetryDialog(onClose = { retry.value = false }, onRetry = { retry.value = false })
            }
            rule.waitForIdle()
            assertEquals(if (order == "skipped") 0 else 1, starts.size)
            if (order == "before") {
                replies[0].completeExceptionally(HttpStatusException(503))
                rule.waitUntil { failures == listOf(0) }
            }
            if (order != "skipped") rule.runOnIdle { retry.value = true }
            rule.waitForIdle()
            assertEquals(emptyList<Int>(), cancellations.toList())
            rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
            if (order == "inactive") rule.runOnIdle { active.value = false }
            val close = rule.onNodeWithText(rule.activity.getString(net.wizardfactory.todayweather.R.string.LOC_CLOSE))
            fun dismiss() {
                close.performClick()
                rule.onNodeWithTag(RETRY_DIALOG).assertDoesNotExist()
            }
            dismiss()
            if (order in listOf("after", "empty", "nextCycle", "expiry")) assertEquals(listOf(0), starts.toList())
            when (order) {
                "after", "nextCycle" -> replies[0].completeExceptionally(HttpStatusException(503))
                "empty", "expiry" -> replies[0].complete(empty)
            }
            var expected = if (order in listOf("before", "after", "nextCycle")) 2 else 1
            rule.waitUntil(5_000) { starts.size == expected }
            if (order in listOf("before", "after", "skipped", "nextCycle")) {
                replies[expected - 1].completeExceptionally(HttpStatusException(503))
                rule.waitUntil { expected - 1 in failures }
            }
            rule.waitForIdle()
            assertEquals(expected, starts.size)
            if (order == "nextCycle" || order == "expiry") {
                if (order == "expiry") now.addAndGet(120_000)
                rule.runOnIdle { retry.value = true }
                rule.onNodeWithTag(RETRY_DIALOG).assertIsDisplayed()
                assertEquals(expected, starts.size)
                dismiss()
                expected += 1
                rule.waitUntil(5_000) { starts.size == expected }
                replies[expected - 1].completeExceptionally(HttpStatusException(503))
                rule.waitUntil { expected - 1 in failures }
                rule.waitForIdle()
            }
            assertEquals(emptyList<String>(), renderedWarnings.get())
            assertEquals(expected, starts.size)
            assertEquals(if (order == "inactive") listOf(0) else emptyList<Int>(), cancellations.toList())
        } finally {
            println("Warning dismissal order=$order starts=$starts cancellations=$cancellations failures=$failures")
            replies.forEach { it.complete(empty) }
        }
    }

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
                        retryShown = false, units = UnitSettings.defaults("CA"))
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

@Implements(ConnectivityManager::class)
class DefaultNetworkRegistrationShadow : ShadowConnectivityManager() {
    var offline = false
    var afterRegister: (ConnectivityManager.NetworkCallback) -> Unit = {}

    @Implementation
    override fun getActiveNetwork(): Network? = if (offline) null else super.getActiveNetwork()

    @Implementation
    override fun registerDefaultNetworkCallback(callback: ConnectivityManager.NetworkCallback) {
        super.registerDefaultNetworkCallback(callback)
        afterRegister(callback)
    }
}
