package net.wizardfactory.todayweather

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.LocaleList
import androidx.test.runner.AndroidJUnitRunner
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.test.core.app.ApplicationProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import net.wizardfactory.todayweather.core.domain.start.StartGate
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.PushRequest
import net.wizardfactory.todayweather.ui.start.LocationPopupTags
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement

/**
 * Runs device tests with [TestTodayWeatherApp]: the push token comes from the `token` argument and push
 * requests are recorded instead of sent, so no test reaches the production push server. With `weather`
 * `production`, weather requests go to the build's server (TW_SERVER_URL). With `transport`
 * `hold`, a recorded request never gets an answer (it stays in flight). With `migration` `hold`, the data
 * migration of the process waits until a test releases it. With `ads` `off`, the app gets [NoAdsPlatform]: it shows
 * no ads (ad-free manual and store captures). `analyticsRegion` replaces the device region of the usage analytics
 * default (analytics default-on, 2026-11-24), so a check written for the opt-in (`DE`) holds on any emulator. With
 * `manual` `true` the app gets [SilentAnalyticsSdk]: it decides and shows its usage analytics state, and sends nothing.
 */
class TestRunner : AndroidJUnitRunner() {
    override fun onCreate(arguments: Bundle?) {
        args = arguments ?: Bundle()
        // The content providers (EarlyStartProvider, Firebase) ran before this; the guard kept collection off and the
        // usage analytics decision waits for the arguments it reads.
        (targetContext.applicationContext as TestTodayWeatherApp).startAnalyticsWithArguments()
        super.onCreate(arguments)
    }

    override fun callActivityOnCreate(activity: Activity, savedInstanceState: Bundle?) {
        if (activity is MainActivity && args.getString("weather") == "locale-reopen") {
            LocaleWeatherFixture.launchLocale?.let { LocaleList.setDefault(LocaleList.forLanguageTags(it)) }
        }
        super.callActivityOnCreate(activity, savedInstanceState)
    }

    override fun newApplication(cl: ClassLoader, className: String, context: Context): Application =
        super.newApplication(cl, TestTodayWeatherApp::class.java.name, context)

    companion object {
        @Volatile var args: Bundle = Bundle()
    }
}

class TestTodayWeatherApp : TodayWeatherApp() {
    val sent = java.util.Collections.synchronizedList(mutableListOf<PushRequest>())

    private val migrationGate = CompletableDeferred<Unit>()

    fun releaseMigration() {
        migrationGate.complete(Unit)
    }

    override suspend fun migrate(): AppState {
        if (TestRunner.args.getString("migration") == "hold") migrationGate.await()
        return super.migrate()
    }

    /** Entry intents in the order they were handled, each with whether the migration had finished by then. */
    val handled = java.util.Collections.synchronizedList(mutableListOf<Pair<Intent, Boolean>>())

    override fun onEntryIntent(intent: Intent) {
        handled += intent to migration.isCompleted
        super.onEntryIntent(intent)
    }

    /**
     * The production server only for a test that asks (`weather` `production`: the AN-08 render check, read-only weather
     * requests); push requests are recorded either way.
     */
    override fun serverUrl() = if (TestRunner.args.getString("weather") == "production") BuildConfig.SERVER_URL else "https://push.test.invalid"
    // Exercise five Google-style predictions offline during the window traversal.
    override fun placeSearch(): net.wizardfactory.todayweather.search.PlaceSearch? =
        if (argsForScreenWalk()) net.wizardfactory.todayweather.search.PlaceSearch {
            (1..5).map { net.wizardfactory.todayweather.search.Prediction("Search result $it", 0) }
        } else super.placeSearch()

    private fun argsForScreenWalk() = TestRunner.args.getString("screens") == "true"

    // A manual capture may read the production photo feed; ordinary device checks stay offline.
    override fun weatherPhotosUrl() = if (TestRunner.args.getString("manual") == "true" &&
        TestRunner.args.getString("weather") == "production" && TestRunner.args.getString("photos") == "feed")
        BuildConfig.WEATHER_PHOTOS_URL else ""
    override fun deviceRegion() = TestRunner.args.getString("analyticsRegion") ?: super.deviceRegion()

    /**
     * `adFormats` `banner`, `appopen` or `off` (#3211, #3258): fixed Remote Config values instead of Firebase's;
     * `appOpen` `fixture` uses the `appopen` values.
     */
    override fun remoteConfigSource() = (TestRunner.args.getString("adFormats") ?: "appopen".takeIf { appOpenFixture() })
        ?.let(::FixedRemoteConfig) ?: if (rankedForecastFixture()) FixedRemoteConfig("off") else super.remoteConfigSource()

    /** `appOpen` `fixture` (#3258): App Open ads come from [FixtureAppOpen]; otherwise Google's, recorded by [AppOpenRecorder]. */
    override fun appOpenRequest(): net.wizardfactory.todayweather.ads.AppOpenRequest =
        if (appOpenFixture()) FixtureAppOpen.request else AppOpenRecorder.wrap(super.appOpenRequest())
    // Manual and store captures read live data but never send analytics.
    override fun analyticsSdk() = (if (TestRunner.args.getString("manual") == "true" || rankedForecastFixture() || RegionalNavigationFixture.enabled() || WarningRetryFixture.enabled()) SilentAnalyticsSdk else super.analyticsSdk())
        .also { analyticsSdkInUse = it }

    /** The SDK the usage analytics of this process uses (set when it is created at the start). */
    @Volatile var analyticsSdkInUse: net.wizardfactory.todayweather.analytics.AnalyticsSdk? = null
        private set

    // EarlyStartProvider runs before TestRunner.onCreate has the arguments: the decision waits for them.
    override fun startAnalytics() {}
    fun startAnalyticsWithArguments() = analytics.start()
    // An ad-free capture (manual and store screenshots, #3122): no consent request, no SDK start, no ads.
    override fun adsPlatform() = if (adsOff() || rankedForecastFixture() || RegionalNavigationFixture.enabled() || WarningRetryFixture.enabled()) NoAdsPlatform else if (appOpenFixture()) GrantedAdsPlatform else super.adsPlatform()
    // Never trigger Google Play's in-app review dialog during device tests or manual/store captures (#3412).
    override fun inAppReviewPlatform(): net.wizardfactory.todayweather.review.InAppReviewPlatform =
        net.wizardfactory.todayweather.review.NoOpInAppReviewPlatform
    /** `appOpen` `fixture`: weather answers wait for [HeldWeather], so the loading surface stays up (PR-1). */
    override fun weatherHttp() = when {
        TestRunner.args.getString("weather") == "locale-reopen" -> LocaleWeatherFixture
        TestRunner.args.getString("weather") == "store-fixture" -> net.wizardfactory.todayweather.core.data.HttpGet { url, headers ->
            check(android.net.Uri.parse(url).path.orEmpty().startsWith("/weather/v000903/coord/")) { url }
            val language = headers.entries.single { it.key.equals("Accept-Language", ignoreCase = true) }.value
                .substringBefore(',').substringBefore('-')
            check(language == TestRunner.args.getString("storeLocale")?.substringBefore('-')) { "Weather language: $language" }
            java.io.File(filesDir, "store-fixture.json").readText()
        }
        WarningRetryFixture.enabled() -> WarningRetryFixture.http
        RegionalNavigationFixture.enabled() -> RegionalNavigationFixture.weather
        rankedForecastFixture() -> RankedForecastFixture.weather
        appOpenFixture() -> HeldWeather
        else -> super.weatherHttp()
    }

    override fun forecastNow() = when {
        WarningRetryFixture.enabled() -> WarningRetryFixture.now
        RegionalNavigationFixture.enabled() -> RegionalNavigationFixture.now
        rankedForecastFixture() -> RankedForecastFixture.start * 1000
        else -> super.forecastNow()
    }

    override fun nationSource() = if (RegionalNavigationFixture.enabled()) RegionalNavigationFixture.nation()
    else if (rankedForecastFixture()) {
        net.wizardfactory.todayweather.core.data.NationSource("https://weather.test.invalid",
            nationHttp = RankedForecastFixture.warnings, specialHttp = RankedForecastFixture.warnings)
    } else super.nationSource()
    override fun tokenSource() = TokenSource { TestRunner.args.getString("token") }
    override fun pushTransport() = net.wizardfactory.todayweather.core.data.PushTransport {
        sent += it
        if (TestRunner.args.getString("transport") == "hold") kotlinx.coroutines.awaitCancellation()
        200
    }
}

/** An analytics SDK that sends nothing: Firebase's collection is never enabled, so the manual walk reports no usage. */
object SilentAnalyticsSdk : net.wizardfactory.todayweather.analytics.AnalyticsSdk {
    override fun setCollectionEnabled(enabled: Boolean) {}
    override fun setConsent(analytics: Boolean) {}
    override fun logEvent(name: String, params: Map<String, Any>) {}
}

/** Past the start page (AN-10): `startVersion` stored, as on an install that has added a place. */
fun AppState.afterStart(): AppState = copy(cordovaExtras = cordovaExtras + ("startVersion" to StartGate.CLOSED))

/**
 * The saved state a device test of the tabs starts with, written before its activity opens: past the start page, with
 * [seed] applied (a new install shows S01 instead). Put it outside the compose rule (`RuleChain`).
 */
class StateRule(private val seed: (AppState) -> AppState = { it }) : TestRule {
    override fun apply(base: Statement, description: Description) = object : Statement() {
        override fun evaluate() {
            val app = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
            runBlocking {
                app.migration.await()
                app.appState.dataStore.updateData { seed(it.afterStart()) }
            }
            base.evaluate()
        }
    }
}

/**
 * Without an enabled place the weather pages ask how to start (O02, AN-10): waits for it, then Android back answers
 * "search" and the Locations tab shows, so a test of the shell goes on without a place. S02 then focuses its search
 * field (AN-11); the keyboard is closed.
 *
 * Back goes to this test's activity through its back dispatcher, where the popup's BackHandler is registered.
 * Espresso.pressBack() sends a key to whichever window has the focus, and in the second test of a process that was
 * not always this activity: the popup stayed open and covered the menu (SettingsHandoffTest failed every other test).
 */
fun AndroidComposeTestRule<*, *>.closeStartChoice() {
    waitUntil(30_000) { onAllNodes(hasTestTag(LocationPopupTags.START_CHOICE)).fetchSemanticsNodes().isNotEmpty() }
    runOnIdle { activity.onBackPressedDispatcher.onBackPressed() }
    waitUntil(10_000) { onAllNodes(hasTestTag(LocationPopupTags.START_CHOICE)).fetchSemanticsNodes().isEmpty() }
    // Hide the IME on this activity's window even if the foldable is still restoring window focus.
    runOnIdle {
        val window = activity.window
        WindowCompat.getInsetsController(window, window.decorView).hide(WindowInsetsCompat.Type.ime())
    }
    waitUntil(10_000) {
        ViewCompat.getRootWindowInsets(activity.window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) == false
    }
    waitForIdle()
}

/** Body helper for assertions. */
fun PushRequest.records(): List<JsonElement> = (body as kotlinx.serialization.json.JsonArray).toList()

/**
 * Remote Config answering with fixed format switches (#3211), so a device run can show each format without changing
 * the Firebase console: `banner` (anchored banner only), `appopen` (App Open at chance 100 and the anchored banner,
 * #3258), `off` (`tw_banner_enabled` false, every format off). Every mode also serves the keys older builds read for
 * their native card and interstitial, turned on (chance 100), as the published template may: this build ignores them
 * (#3262).
 */
class FixedRemoteConfig(mode: String) : net.wizardfactory.todayweather.analytics.RemoteConfigSource {
    private val values = mapOf(
        "tw_banner_enabled" to (mode != "off").toString(),
        "tw_banner_delay_seconds" to "0",
        // All off: every format switch stays on, so only tw_banner_enabled can stop them.
        "tw_app_banner_enabled" to "true",
        // Retired by #3262: older builds' native card and interstitial, on at every opportunity; never read here.
        "tw_native_enabled" to "true",
        "tw_interstitial_enabled" to "true",
        "tw_interstitial_chance" to "100",
        // `appopen` (#3258): App Open on every eligible entry, with a cap no test run reaches, and the anchored banner.
        "tw_app_open_enabled" to (mode in setOf("appopen", "off")).toString(),
        "tw_app_open_chance" to "100",
        "tw_app_open_daily_cap" to "99999999999",
    )

    override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
    override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
    override fun loadActivated(done: (Boolean) -> Unit) = done(true)
    override fun fetchAndActivate(done: (Boolean) -> Unit) = done(true)
    override fun values() = values
}

/** `appOpen` `fixture` (#3258): the offline App Open device test. */
fun appOpenFixture(): Boolean = TestRunner.args.getString("appOpen") == "fixture"

/**
 * The ads platform of the offline App Open test: consent is not required and the Ads SDK counts as started without
 * contacting Google, so App Open's gates open on an offline emulator. Only the test APK has it.
 */
object GrantedAdsPlatform : net.wizardfactory.todayweather.ads.AdsPlatform {
    override fun canRequestAds() = true
    override fun requestConsentUpdate(activity: android.app.Activity, onUpdated: () -> Unit, onFailed: (String) -> Unit) = onUpdated()
    override fun consentFormRequired() = false
    override fun loadConsentForm(onLoaded: (net.wizardfactory.todayweather.ads.ConsentFormHandle) -> Unit, onFailed: () -> Unit) = onFailed()
    override fun startSdk(onReady: () -> Unit) = onReady()
    override fun privacyOptionsRequired() = false
    override fun showPrivacyOptionsForm(activity: android.app.Activity, onDone: (Boolean) -> Unit) = onDone(false)
}

/**
 * App Open's SDK boundary in the offline device test: every load answers at once, and a presentation starts a plain
 * full-screen activity of this process (`ComponentActivity`, declared for debug builds by the Compose test manifest)
 * over the app, as the SDK starts its `AdActivity`, then reports the SDK's show and impression callbacks. The test closes
 * it ([dismiss]), as the user closes an ad.
 */
object FixtureAppOpen {
    @Volatile var loads = 0
    @Volatile var presentations = 0
    @Volatile private var events: net.wizardfactory.todayweather.ads.AppOpenEvents? = null

    /** The activity the last presentation started from, and when (`SystemClock.uptimeMillis`). */
    @Volatile var presentedFrom: android.app.Activity? = null
    @Volatile var presentedAt = 0L

    /** Runs at the present call, on the main thread, before the ad's activity covers the app: what the app shows then. */
    @Volatile var onPresent: (() -> Unit)? = null

    val request = net.wizardfactory.todayweather.ads.AppOpenRequest { onLoaded, _ ->
        loads++
        onLoaded(net.wizardfactory.todayweather.ads.ReadyAppOpenAd { activity, shown ->
            presentations++
            presentedFrom = activity
            presentedAt = android.os.SystemClock.uptimeMillis()
            onPresent?.invoke()
            events = shown
            activity.startActivity(Intent(activity, androidx.activity.ComponentActivity::class.java))
            shown.showed()
            shown.impression()
        })
    }

    /** Closes the presented ad (on the main thread): its activity finishes and the SDK reports the dismissal. */
    fun dismiss(adActivity: android.app.Activity) {
        adActivity.finish()
        events?.dismissed()
        events = null
    }
}

/**
 * The offline App Open test's weather server: every request waits until the test [release]s it, then answers with the
 * AN-02 corpus's Seoul body, so the app shows its loading surface (no weather, no retry dialog) for as long as needed.
 */
object HeldWeather : net.wizardfactory.todayweather.core.data.HttpGet {
    @Volatile private var gate = CompletableDeferred<Unit>()

    fun hold() {
        gate = CompletableDeferred()
    }

    fun release() {
        gate.complete(Unit)
    }

    override suspend fun get(url: String, headers: Map<String, String>): String {
        gate.await()
        return androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().context.assets.open("corpus/inputs/kma-seoul.json")
            .bufferedReader().use { it.readText() }
    }
}

/** The SDK callbacks of Google's App Open ads in an online device run, in order (#3258). */
object AppOpenRecorder {
    val callbacks: MutableList<String> = java.util.Collections.synchronizedList(mutableListOf())

    fun wrap(request: net.wizardfactory.todayweather.ads.AppOpenRequest) = net.wizardfactory.todayweather.ads.AppOpenRequest { onLoaded, onFailed ->
        callbacks += "request"
        request.load(onLoaded = { ad ->
            callbacks += "loaded"
            onLoaded(net.wizardfactory.todayweather.ads.ReadyAppOpenAd { activity, events ->
                ad.show(activity, object : net.wizardfactory.todayweather.ads.AppOpenEvents {
                    override fun showed() { callbacks += "showed"; events.showed() }
                    override fun impression() { callbacks += "impression"; events.impression() }
                    override fun clicked() { callbacks += "clicked"; events.clicked() }
                    override fun dismissed() { callbacks += "dismissed"; events.dismissed() }
                    override fun failedToShow() { callbacks += "failedToShow"; events.failedToShow() }
                })
            })
        }, onFailed = { code ->
            callbacks += "failed $code"
            onFailed(code)
        })
    }
}
