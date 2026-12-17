package net.wizardfactory.todayweather

import net.wizardfactory.todayweather.notify.AndroidNotificationAccess
import net.wizardfactory.todayweather.notify.ForegroundNotifications
import net.wizardfactory.todayweather.notify.NotificationChannels
import net.wizardfactory.todayweather.notify.NotificationPoster
import net.wizardfactory.todayweather.notify.NotificationTaps
import net.wizardfactory.todayweather.notify.PushMessage
import net.wizardfactory.todayweather.core.storage.startShows
import net.wizardfactory.todayweather.widget.WidgetOptions
import android.app.Application
import android.content.res.Resources
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.google.firebase.FirebaseApp
import com.google.firebase.remoteconfig.FirebaseRemoteConfig
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import android.os.SystemClock
import net.wizardfactory.todayweather.ads.AdsPlatform
import net.wizardfactory.todayweather.ads.AppEntries
import net.wizardfactory.todayweather.ads.AppOpenRequest
import net.wizardfactory.todayweather.ads.AppOpenService
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import kotlin.random.Random
import net.wizardfactory.todayweather.ads.AppOpenStore
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import net.wizardfactory.todayweather.ads.adMobAppOpenRequest
import net.wizardfactory.todayweather.ads.GoogleAdsPlatform
import net.wizardfactory.todayweather.analytics.Analytics
import net.wizardfactory.todayweather.analytics.AnalyticsSdk
import net.wizardfactory.todayweather.analytics.ConsentStore
import net.wizardfactory.todayweather.analytics.TrafficType
import net.wizardfactory.todayweather.analytics.FirebaseAnalyticsSdk
import net.wizardfactory.todayweather.analytics.FirebaseRemoteConfigSource
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.data.GeocodeClient
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.LinkRoute
import net.wizardfactory.todayweather.core.data.LinkRoutes
import net.wizardfactory.todayweather.core.domain.share.DeepLinkCatalog
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.core.data.HttpPushTransport
import net.wizardfactory.todayweather.core.data.OkHttpGet
import net.wizardfactory.todayweather.core.data.WeatherRequests
import net.wizardfactory.todayweather.core.data.NationSource
import net.wizardfactory.todayweather.core.data.PushSync
import net.wizardfactory.todayweather.core.data.PushTransport
import net.wizardfactory.todayweather.core.data.Telemetry
import net.wizardfactory.todayweather.core.data.WeatherPhotoFeed
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.AppStateStore
import net.wizardfactory.todayweather.core.domain.start.TownSearch
import net.wizardfactory.todayweather.core.storage.CordovaMigrator
import net.wizardfactory.todayweather.core.storage.restorePushPlaces
import net.wizardfactory.todayweather.location.AndroidLocationAccess
import net.wizardfactory.todayweather.review.InAppReviewCoordinator
import net.wizardfactory.todayweather.review.InAppReviewPlatform
import net.wizardfactory.todayweather.review.PlayInAppReviewPlatform
import net.wizardfactory.todayweather.review.SharedPreferencesInAppReviewStore
import net.wizardfactory.todayweather.search.BundledTowns
import net.wizardfactory.todayweather.search.GooglePlaceSearch
import net.wizardfactory.todayweather.search.PlaceSearch

/**
 * The application and its dependencies. Device tests replace dependencies in a subclass (androidTest).
 * Members are lazy because WorkManager can run a worker before [onCreate].
 */
open class TodayWeatherApp : Application() {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** Serializes usage analytics choice writes off the main thread so commits never block UI or reorder. */
    internal val analyticsWriter = Dispatchers.IO.limitedParallelism(1)

    /** Serializes installation-local in-app review preference reads and commits off the main thread (#3412). */
    private val reviewWriter = Dispatchers.IO.limitedParallelism(1)

    /** Single background thread for consent hand-back commits, preserving write order off the main looper. */
    private val handBackExecutor: ExecutorService by lazy {
        Executors.newSingleThreadExecutor { task -> Thread(task, "tw-handback").apply { isDaemon = true } }
    }

    open fun serverUrl(): String = BuildConfig.SERVER_URL
    /** The weather requests' transport; device tests may hold its answers. */
    open fun forecastNow(): Long = System.currentTimeMillis()

    open fun weatherHttp(): HttpGet = OkHttpGet(WeatherRequests.TIMEOUT_MS)
    /** Whether the active network reports internet capability (#3405); device tests may override it. */
    open fun isOnline(): Boolean = try {
        val connectivity = getSystemService(ConnectivityManager::class.java) ?: return false
        val network = connectivity.activeNetwork ?: return false
        connectivity.getNetworkCapabilities(network)
            ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    } catch (_: SecurityException) {
        // Android 11 platform bug (b/175055271): fall back to fail-fast rather than crashing.
        false
    }
    open fun weatherPhotosUrl(): String = BuildConfig.WEATHER_PHOTOS_URL
    open fun tokenSource(): TokenSource = FirebaseTokenSource(this)
    open fun pushTransport(): PushTransport = HttpPushTransport(serverUrl())
    open fun analyticsSdk(): AnalyticsSdk = FirebaseAnalyticsSdk(this)
    open fun adsPlatform(): AdsPlatform = GoogleAdsPlatform(this)

    /** Google Play In-App Review client (#3412); device tests substitute [net.wizardfactory.todayweather.review.NoOpInAppReviewPlatform]. */
    open fun inAppReviewPlatform(): InAppReviewPlatform = PlayInAppReviewPlatform(this)

    /** Installation-local Google Play in-app review coordinator (#3412). */
    val inAppReview: InAppReviewCoordinator by lazy {
        InAppReviewCoordinator(
            store = SharedPreferencesInAppReviewStore(this, reviewWriter),
            platform = inAppReviewPlatform(),
            scope = appScope,
        )
    }

    /** The App Open ad loads (#3258); device tests may replace the SDK boundary. */
    open fun appOpenRequest(): AppOpenRequest = adMobAppOpenRequest(this, BuildConfig.APP_OPEN_AD_UNIT)

    /** Process-level entries of App Open (#3258): every activity of the process reports to it from [onCreate]. */
    /**
     * App Open's daily allowance (#3258): the installation's one owner of its record, shared by every app open's
     * coordinator, so retries and reservations never pass each other (CODEX-3265-15).
     */
    val appOpenAllowance: DailyAllowance by lazy { AppOpenStore(getSharedPreferences(AppOpenStore.FILE, MODE_PRIVATE)).allowance() }

    val appEntries = AppEntries(SystemClock::elapsedRealtime, AppEntries.preferencesStore { getSharedPreferences(AppEntries.FILE, MODE_PRIVATE) })

    /**
     * App Open's one owner in the process (#3258, plan "State ownership"): the coordinator, its loaded ad and cold window,
     * [appOpenAllowance], [appEntries] and the process's App Open Remote Config reader. Main activities register as its
     * presenter while resumed. Debug builds use Google's test unit, release builds `TW_ADMOB_APP_OPEN_ANDROID`.
     */
    val appOpen: AppOpenService by lazy {
        val platform = adsPlatform()
        AppOpenService(
            request = appOpenRequest(),
            allowance = appOpenAllowance,
            entries = appEntries,
            config = AppOpenRemoteConfig(remoteConfigSource()).also { it.start() },
            canRequestAds = platform::canRequestAds,
            unitUsable = AppOpenPolicy.unitUsable(BuildConfig.APP_OPEN_AD_UNIT, BuildConfig.RELEASE_ADS),
            today = ::localDate,
            clock = SystemClock::elapsedRealtime,
            draw = { Random.nextInt(100) },
            track = analytics::track,
            setupDone = { appState.current()?.startShows == false },
        )
    }

    /** Remote Config of the banner policy; none without the Firebase configuration. */
    open fun remoteConfigSource(): RemoteConfigSource? =
        if (FirebaseApp.getApps(this).isEmpty()) null else FirebaseRemoteConfigSource(FirebaseRemoteConfig.getInstance())

    /**
     * The device region for the usage analytics default: the system locale's region, not the app's language (AppLocale
     * applies only a language; a per-app language does not change the system configuration). Empty when the system
     * locale has none.
     */
    open fun deviceRegion(): String? = Resources.getSystem().configuration.locales[0].country

    /**
     * Usage analytics (#2894), on by default outside the opt-in regions (AK 2026-11-24), started by EarlyStartProvider
     * before Firebase. Test-unit builds report `development` traffic; release builds `internal` when the team sideloaded
     * them and `production` otherwise (#3228, [TrafficType] lists the installers).
     */
    val analytics: Analytics by lazy {
        Analytics(
            analyticsSdk(),
            ConsentStore(this),
            TrafficType.of(BuildConfig.RELEASE_ADS) { TrafficType.installer(this) },
            ::deviceRegion,
            onChoiceWritten = { handBack.rewrite() },
        )
    }

    /** App-scoped controller serializing usage analytics choices off Main and preserving save failures across Activity recreations. */
    val analyticsChoices: AnalyticsChoiceController by lazy {
        AnalyticsChoiceController(analytics, appScope, analyticsWriter)
    }

    /**
     * Applies the usage analytics decision; EarlyStartProvider calls it before Firebase starts, after the guard. The
     * device tests' application starts it once their instrumentation arguments are known (they arrive after the
     * content providers); collection stays off until then.
     */
    open fun startAnalytics() = analytics.start()

    /** The Cordova data migration, started on every process start; it does nothing after the first one. */
    val migration: Deferred<AppState> by lazy { appScope.async(Dispatchers.IO) { migrate() } }

    protected open suspend fun migrate(): AppState {
        val state = CordovaMigrator(this).migrateIfNeeded()
        val restored = state.restorePushPlaces()
        return if (state == restored) state else AppStateStore.get(this).updateData { restored }
    }

    /** Entry intents (launcher, notification taps), handled in order once the migration has finished. */
    val entryIntents: EntryIntents by lazy { EntryIntents(appScope, migration, ::onEntryIntent) }

    /** External targets share a sequence. Older numeric widget links retain their established handling. */
    internal val externalEntries = ExternalEntries()
    val entryLinks = EntryLinks { target ->
        val state = appStateHolder?.current()
        val validCatalog = target !is DeepLinkTarget.Place || DeepLinkCatalog.find(target.slug) != null
        val allowedDuringStart = state == null || !state.startShows ||
            LinkRoutes.of(target, state, matchSaved = false) is LinkRoute.Weather
        if (validCatalog && allowedDuringStart) externalEntries.submit(ExternalTarget.Public(target))
    }
    val notificationTaps = NotificationTaps { externalEntries.submit(ExternalTarget.Push(it)) }

    /** Handles an entry intent after the migration: links and notification taps. */
    protected open fun onEntryIntent(intent: android.content.Intent) {
        if (intent.action == WidgetOptions.OPEN) {
            WidgetOptions.entry(intent)?.let { externalEntries.submit(ExternalTarget.Widget(it)) }
        } else if (!entryLinks.accept(intent)) notificationTaps.accept(intent)
    }

    /** The notification permission for S09 (AN-14); the shown activity lends it the system's prompt. */
    val notifications: AndroidNotificationAccess by lazy { AndroidNotificationAccess(this, appEntries::expectReturn) }

    /** Messages while the app shows (O07). */
    val foreground = ForegroundNotifications()

    /**
     * A message FCM handed over (`onMessageReceived`): the open tabs take it as O07; otherwise, or when it asks to show
     * in the foreground too, it is posted (firebasex's `showNotification`).
     */
    open fun receive(message: PushMessage) {
        if (message.entry?.let { externalEntries.wasAccepted(it.receipt) } == true) return
        val shown = foreground.offer(message)
        if (!shown || message.foreground) NotificationPoster.post(this, message)
    }

    /** The weather photo feed of the photo theme, loaded once per process (AN-08 chooses each place's photo). */
    val photos: WeatherPhotoFeed by lazy { WeatherPhotoFeed(weatherPhotosUrl(), appScope) }

    @Volatile private var appStateHolder: AppStateHolder? = null

    /**
     * The saved state as the screens see it, once the migration has finished; the only writer of the store after it.
     * Every saved state is handed back to the Cordova suite for a fallback build (AN-17).
     */
    val appState: AppStateHolder by lazy {
        AppStateHolder(AppStateStore.get(this), appScope, migration, onSaved = handBack::write).also { appStateHolder = it }
    }

    /** The rollback hand-back ([HandBackWriter]); each write of the analytics choice hands the last saved state back again. */
    val handBack: HandBackWriter by lazy { HandBackWriter.of(this) { appStateHolder?.savedState } }

    /** Each place's weather, cached in files so a cold start shows the last weather while it loads (#2887). */
    val weather: WeatherRepository by lazy {
        WeatherRepository(
            serverUrl(),
            File(filesDir, "weather"),
            weatherHttp(),
            telemetry = Telemetry { name, params -> analytics.track(name, params) },
            isOnline = ::isOnline,
        )
    }

    /** The geocoding of the start page (#2889). */
    val geocode: GeocodeClient by lazy { GeocodeClient(serverUrl()) }

    /** The device's location (#2889); the shown activity lends it the system's prompts. */
    val location: AndroidLocationAccess by lazy { AndroidLocationAccess(this, appEntries::expectReturn) }

    /** Google's place predictions with the build's Places key; none without one (#2889). */
    open fun placeSearch(): PlaceSearch? = BuildConfig.PLACES_API_KEY.takeIf { it.isNotBlank() }?.let { GooglePlaceSearch(this, it) }

    val places: PlaceSearch? by lazy { placeSearch() }

    /** The bundled towns, read once when a search needs them: S01 searches them in a build without a Places key. */
    val towns: Deferred<TownSearch> by lazy { appScope.async(Dispatchers.IO, CoroutineStart.LAZY) { TownSearch(BundledTowns.load(this@TodayWeatherApp)) } }

    /** The requests of the nationwide and warning pages (#2892). */
    val nation: NationSource by lazy { nationSource() }
    open fun nationSource(): NationSource = NationSource(serverUrl())

    /** Push registrations (gate G1, push part), one at a time; their token is saved in turn with the screens' changes. */
    val push: PushSync by lazy {
        PushSync(appState.dataStore, pushTransport()) { state -> pushContext(this, serverUrl(), state) }
    }

    /** The registration of the latest app open; null before the first. */
    @Volatile var opened: Deferred<PushSync.Outcome?>? = null
        private set

    /**
     * The app was opened ([MainActivity], not recreated for a configuration change): the Cordova `Push.init` of
     * every app start. A process started in the background (FCM, WorkManager) registers nothing.
     */
    fun onOpened(): Deferred<PushSync.Outcome?> = appScope.async(Dispatchers.IO) {
        migration.await()
        push.onStart { tokenSource().token() }
    }.also { opened = it }

    override fun onCreate() {
        super.onCreate()
        appEntries.register(this) { it is MainActivity }
        migration.start()
        NotificationChannels.ensure(this)
        // User choice saves commit the suite hand-back on analyticsWriter before returning success;
        // keep the listener on one background thread so any other writes to the choice file still hand
        // back off Main in order (HandBackConsent).
        handBack.watchConsent(getSharedPreferences(ConsentStore.CHOICE_FILE, MODE_PRIVATE)) { handBackExecutor.execute(it) }
    }
}
