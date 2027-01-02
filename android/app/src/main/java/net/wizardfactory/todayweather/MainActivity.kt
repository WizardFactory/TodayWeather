package net.wizardfactory.todayweather

import net.wizardfactory.todayweather.core.domain.nation.RegionalEntry
import net.wizardfactory.todayweather.core.domain.nation.WarningCard
import net.wizardfactory.todayweather.core.domain.nation.WarningKey
import net.wizardfactory.todayweather.core.domain.nation.WarningLocation
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection
import net.wizardfactory.todayweather.core.domain.nation.WarningSituation
import net.wizardfactory.todayweather.core.domain.nation.WarningSource
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.Modifier
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.key
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.drop
import androidx.compose.runtime.snapshotFlow
import net.wizardfactory.todayweather.core.data.PushEntry
import net.wizardfactory.todayweather.core.data.LinkRoutes
import net.wizardfactory.todayweather.core.domain.nation.RegionalReading
import androidx.compose.runtime.saveable.listSaver
import java.security.MessageDigest
import net.wizardfactory.todayweather.core.data.AlarmPage
import net.wizardfactory.todayweather.core.data.LinkOpener
import net.wizardfactory.todayweather.core.data.LinkPage
import net.wizardfactory.todayweather.core.data.LinkPreview
import net.wizardfactory.todayweather.core.data.LinkRequest
import net.wizardfactory.todayweather.core.data.LinkRoute
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.data.answerAlertIntro
import net.wizardfactory.todayweather.ui.alarms.AlarmsScreen
import net.wizardfactory.todayweather.ui.alarms.AlarmsHost
import net.wizardfactory.todayweather.ui.alarms.AlarmRoutes
import android.app.Application
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.os.Bundle
import kotlinx.serialization.json.JsonObject
import android.os.SystemClock
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import net.wizardfactory.todayweather.ui.shell.CoverBanner
import net.wizardfactory.todayweather.ui.shell.LocalOverlayFocus
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.widget.WidgetAccess
import net.wizardfactory.todayweather.widget.WidgetOutcome
import net.wizardfactory.todayweather.widget.WidgetTarget
import net.wizardfactory.todayweather.ui.shell.WidgetPrompt
import net.wizardfactory.todayweather.ui.shell.WidgetPromptPopup
import net.wizardfactory.todayweather.widget.WidgetRefresh
import net.wizardfactory.todayweather.ads.AdsConsent
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.ads.AdMobBanner
import net.wizardfactory.todayweather.ads.BannerSlot
import net.wizardfactory.todayweather.ads.TwAds
import android.content.IntentSender
import android.view.KeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import android.view.MotionEvent
import java.util.Calendar
import java.util.GregorianCalendar
import kotlin.random.Random
import net.wizardfactory.todayweather.ads.AppOpenEvents
import net.wizardfactory.todayweather.ads.AppOpenPresenter
import net.wizardfactory.todayweather.ads.AppOpenResume
import net.wizardfactory.todayweather.ads.onActivityResumed
import net.wizardfactory.todayweather.ads.ReadyAppOpenAd
import net.wizardfactory.todayweather.core.domain.ads.AppOpenEntries
import net.wizardfactory.todayweather.core.domain.ads.EntrySignal
import net.wizardfactory.todayweather.core.data.PlacesPage
import net.wizardfactory.todayweather.core.data.SettingsActions
import net.wizardfactory.todayweather.core.data.StartFlow
import net.wizardfactory.todayweather.core.data.Telemetry
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.forecast.PlaceIndex
import net.wizardfactory.todayweather.core.domain.places.PlaceRows
import net.wizardfactory.todayweather.core.domain.settings.About
import net.wizardfactory.todayweather.core.domain.settings.Handoffs
import net.wizardfactory.todayweather.core.domain.settings.SettingLists
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage
import net.wizardfactory.todayweather.core.domain.RegionalPolicy
import net.wizardfactory.todayweather.core.domain.shell.ShellCapabilities
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.domain.start.RetryButton
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.startShows
import net.wizardfactory.todayweather.location.AndroidLocationAccess
import net.wizardfactory.todayweather.location.LocationGlyph
import net.wizardfactory.todayweather.location.LocationSwitch
import net.wizardfactory.todayweather.review.InAppReviewHost
import net.wizardfactory.todayweather.review.InAppReviewLaunchResult
import net.wizardfactory.todayweather.ui.air.rememberAirTab
import net.wizardfactory.todayweather.ui.forecast.ForecastTabReturn
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.RetryDialog
import net.wizardfactory.todayweather.ui.forecast.regionalAirAvailable
import net.wizardfactory.todayweather.ui.forecast.RegionalAirDetails
import net.wizardfactory.todayweather.ui.forecast.regionalEntry
import net.wizardfactory.todayweather.ui.forecast.regionalAirTimestamp
import net.wizardfactory.todayweather.ui.forecast.rememberRegionalForecast
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.chart.ForecastChartImages
import net.wizardfactory.todayweather.ui.chart.LocalForecastChartImages
import net.wizardfactory.todayweather.ui.shell.LocalLineMeasurer
import net.wizardfactory.todayweather.ui.chart.LocalPreparedCharts
import net.wizardfactory.todayweather.ui.chart.PreparedChartCache
import net.wizardfactory.todayweather.ui.forecast.ForecastCharts
import net.wizardfactory.todayweather.ui.forecast.rememberWeatherTab
import net.wizardfactory.todayweather.ui.nation.IonicLoading
import net.wizardfactory.todayweather.ui.nation.NationLoads
import net.wizardfactory.todayweather.ui.nation.NationRoutes
import net.wizardfactory.todayweather.ui.nation.NationScreen
import net.wizardfactory.todayweather.ui.settings.SettingsRoutes
import net.wizardfactory.todayweather.ui.settings.SettingsScreen
import net.wizardfactory.todayweather.ui.shell.AnalyticsPopup
import net.wizardfactory.todayweather.ui.shell.AnalyticsWithdrawalProgress
import net.wizardfactory.todayweather.ui.shell.IonicAlert
import net.wizardfactory.todayweather.ui.shell.IonicPopup
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.PopupButton
import net.wizardfactory.todayweather.ui.shell.ShellState
import net.wizardfactory.todayweather.ui.shell.TabContent
import net.wizardfactory.todayweather.ui.shell.ShellBanner
import net.wizardfactory.todayweather.ui.shell.TodayWeatherShell
import net.wizardfactory.todayweather.ui.shell.enableShellSystemBars
import net.wizardfactory.todayweather.ui.shell.rememberShellNavigation
import net.wizardfactory.todayweather.ui.places.PlacesHost
import net.wizardfactory.todayweather.ui.places.rememberPlacesTab
import net.wizardfactory.todayweather.ui.start.LocationRetryPopup
import net.wizardfactory.todayweather.ui.start.locationText
import net.wizardfactory.todayweather.ui.start.StartChoicePopup
import net.wizardfactory.todayweather.ui.start.StartPage
import net.wizardfactory.todayweather.ui.start.StartScreen

/**
 * The launcher activity. It keeps the Cordova component name (`net.wizardfactory.todayweather/.MainActivity`),
 * so home-screen shortcuts of the Cordova app open it. The splash screen stays until the Cordova data migration
 * has finished, and entry intents wait for it too. While the startup gate holds, the start page S01 shows instead of
 * the tabs (#2889); the tabs then open on Hourly. A linked place shown without being saved covers S01 until it is added
 * or left (#3096).
 */
class MainActivity : ComponentActivity() {
    private val app get() = application as TodayWeatherApp

    /** The weather pages' location glyph: with location off, a tap clears the selected place's gate so it loads on return. */
    private val locationGlyph by lazy {
        LocationGlyph(this) { opened.preview.current()?.let { s -> s.places.getOrNull(s.placeIndex)?.let(app.weather::invalidate) } }
    }
    private lateinit var opened: OpenedModel
    private lateinit var banner: AdMobBanner
    private var resumedBefore = false
    private var activityResumed = false
    private var reviewOverlayBlocked = false
    private var reviewLaunchPending = false
    private var reviewLaunchPaused = false
    /** The dark theme shows: the navigation bar's style reads it whenever it is applied (#3270, CODEX-3271-6). */
    private var darkPage = false

    /** Resumed host surface for Google Play In-App Review (#3412); detached in [onPause]. */
    private val inAppReviewHost = object : InAppReviewHost {
        override val activity: android.app.Activity get() = this@MainActivity
        override fun isResumedAndUsable(): Boolean = activityResumed && !isFinishing && !isDestroyed
        override fun inErrorState(): Boolean {
            val state = app.appState.current()
            if (state == null || state.startShows) return true
            if (opened.session.retry.value || opened.session.positionRetry.value != null) return true
            if (app.analyticsChoices.saveFailure.value != null) return true
            return false
        }
        override fun isOverlayActive(): Boolean =
            reviewOverlayBlocked ||
                app.appOpen.presenting ||
                opened.consent.isOverlayActive ||
                opened.session.startPopup.value ||
                app.analyticsChoices.savingWithdrawal.value
        override fun hasHealthyWeather(): Boolean {
            if (app.weather.loading.value.isNotEmpty()) return false
            val shown = opened.preview.current() ?: return false
            val place = shown.places.getOrNull(shown.placeIndex) ?: return false
            if (place.disable) return false
            return app.weather.weather.value.containsKey(WeatherRepository.key(place))
        }
        override fun onBeforeLaunch() {
            // Returning from Google Play's review sheet is not a new App Open entry.
            reviewLaunchPending = true
            reviewLaunchPaused = false
            app.appEntries.expectReturn()
        }
        override fun onAfterLaunch(result: InAppReviewLaunchResult) {
            val paused = reviewLaunchPaused
            reviewLaunchPending = false
            reviewLaunchPaused = false
            // If Play suppressed the dialog without pausing MainActivity or failed, cancel the armed hand-off.
            if (!paused || result != InAppReviewLaunchResult.LAUNCHED) {
                app.appEntries.cancelReturn()
            }
        }
    }
    /** This activity as App Open's presenter while resumed (#3258); the owner is the application's. */
    private val appOpenPresenter = object : AppOpenPresenter {
        // The view model's token, not the activity: the owner keeps it after this activity is gone (CODEX-3265-26).
        override val token: Any get() = opened.appOpenToken
        override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) = ad.show(this@MainActivity, events)
        override fun weatherSettled() = opened.weatherSettled()

        // PR-3: one reload at the return. The banner follows the presentation itself (PR-4, TwAds.follow).
        override fun presenting() = opened.appOpenResume.presenting()

        override fun ended(failed: Boolean) = opened.appOpenResume.ended(failed)
    }

    /** The intent of this entry for App Open's routing (E-8): the launch intent or the latest new one, until resumed. */
    private var entryIntent: Intent? = null
    /** This activity was restored from saved state, as Android restores a task after its process ended (E-9). */
    private var restoredFromState = false

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(AppLocale.wrap(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        enableShellSystemBars { darkPage }
        splash.setKeepOnScreenCondition { !app.migration.isCompleted }
        opened = ViewModelProvider(this)[OpenedModel::class.java]
        app.location.attach(this)
        app.notifications.attach(this)
        if (savedInstanceState == null) {
            app.entryIntents.submit(intent)
            entryIntent = intent
        }
        restoredFromState = savedInstanceState != null
        val session = opened.session
        // The anchored banner (#3211) belongs to this activity: a configuration change loads a new one at the new width.
        banner = AdMobBanner(this, BuildConfig.BANNER_AD_UNIT, app.analytics::track, onClicked = { app.appEntries.expectReturn() })
        opened.ads.attach(banner)
        // Consent and the Remote Config policy reach the banner and App Open (#3262: no native card or interstitial).
        lifecycleScope.launch {
            combine(opened.consent.allowed, opened.adConfig.policy) { _, _ -> }.collect { refreshAdEligibility() }
        }
        // App Open's cold launch ends when the selected place's first weather load settles, held or failed (AO-6..AO-6b);
        // the owner also reads it at each decision, so this signal may come late.
        lifecycleScope.launch {
            combine(app.appState.state, opened.preview.unsaved, app.weather.weather, opened.session.retry, opened.session.positionRetry) { _ -> }
                .collect { if (opened.weatherSettled()) app.appOpen.weatherSettled() }
        }
        // UMP and the Ads SDK start with the tabs, after the start page (TabCtrl's `TwAds.init`).
        lifecycleScope.launch {
            app.appState.state.first { it != null && !it.startShows }
            opened.consent.start(this@MainActivity)
        }
        val privacy = PrivacyActions(
            choice = app.analytics.choice,
            setAnalytics = app.analyticsChoices::submit,
            optIn = app.analytics.optInRegion,
            saveFailure = app.analyticsChoices.saveFailure,
            consumeFailure = app.analyticsChoices::consumeFailure,
            onPopupOpened = app.analyticsChoices::onPopupOpened,
            savingWithdrawal = app.analyticsChoices.savingWithdrawal,
        ) { onUnavailable ->
            opened.consent.openPrivacyOptions(this, ::refreshAdEligibility, onUnavailable)
        }
        setContent {
            val saved by app.appState.state.collectAsState()
            // The screens see a place shown without being saved as the last place of the list (LinkPreview).
            val unsaved by opened.preview.unsaved.collectAsState()
            val previewPlace = unsaved?.place
            val state = saved?.let { LinkPreview.overlay(it, unsaved) }
            val link by opened.links.requests.collectAsState()
            val widgetPrompt by opened.widgetPrompt.collectAsState()
            // The start page closed in this app open: the tabs open on Hourly (`close()`).
            var afterStart by rememberSaveable { mutableStateOf(false) }
            val s = state ?: return@setContent
            // The pages run under the navigation bar (#3270): its scrim follows the dark theme.
            val dark = Theme.of(s.settings.theme) == Theme.DARK
            LaunchedEffect(dark) {
                darkPage = dark
                enableShellSystemBars { darkPage }
            }
            CompositionLocalProvider(LocalLineMeasurer provides rememberTextMeasurer(cacheSize = 64)) {
                if (s.startShows && previewPlace == null) {
                    LaunchedEffect(Unit) {
                        afterStart = true
                        app.analytics.screen("start")
                    }
                    StartScreen(opened.start, app.places, { app.towns.await() }, onExit = ::finish,
                        openAppSettings = { AndroidLocationAccess.openAppSettings(this) },
                        openLocationSettings = { AndroidLocationAccess.openLocationSettings(this) })
                    return@CompositionLocalProvider
                }
                val entries by app.weather.weather.collectAsState()
                val loading by app.weather.loading.collectAsState()
                val retry by session.retry.collectAsState()
                val context = LocalContext.current
                val host = remember(context) {
                    WeatherTabHost(
                        texts = forecastTexts(context),
                        photos = opened.photoLoader,
                        readCache = { app.weather.cached(it) },
                        onPrevious = session::previous,
                        onNext = session::next,
                        onExpand = { expand -> app.appState.change { it.copy(expandShortChart = expand) } },
                        onLocationGlyph = locationGlyph::tap,
                        locationEnabled = locationGlyph::enabled,
                    )
                }
                val weatherShare = remember(context) {
                    WeatherShare(this, opened.preview::current, { app.weather.weather.value }, session::openStartPopup, now = app::forecastNow)
                }
                val handoffs = remember(context) {
                    // The user agent may load the WebView the first time: the mail is built off the main thread.
                    MenuHandoffs(openSystem = { url -> Handoff.openSystem(this, url) }, sendFeedback = {
                        lifecycleScope.launch { Handoff.openLink(this@MainActivity, withContext(Dispatchers.Default) { Handoff.feedbackMail(this@MainActivity) }) }
                    })
                }
                val bannerWanted by opened.ads.wanted.collectAsState()
                val bannerShown by opened.ads.shown.collectAsState()
                // #3259, #3270: the shell reserves the banner's strip directly above the menu and tells TwAds what it reserved;
                // App Open's presentation by this activity reaches the shell's strip from its owner as it starts and ends, at
                // once: while that ad covers the window no strip is reserved or released; another activity's ad changes
                // nothing here (#3297, CODEX-3348-21).
                val shellBanner = ShellBanner(bannerWanted, bannerShown, heightDp = banner::heightDp, place = opened.ads::place,
                    presentation = opened.appOpenPresentation) { BannerSlot(banner) }
                AppContent(s, entries, loading, retry, session, host, BuildConfig.VERSION_NAME, onExit = ::finish, settings = opened.settings,
                    handoffs = handoffs, nation = opened.nation, privacy = privacy, banner = shellBanner,
                    onScreen = app.analytics::screen, startTab = if (afterStart) Tab.HOURLY else null,
                    openAppSettings = { AndroidLocationAccess.openAppSettings(this) },
                    openLocationSettings = { AndroidLocationAccess.openLocationSettings(this) }, places = opened.places,
                    alarms = opened.alarms, alertIntro = opened.alertIntro,
                    link = link, onLinkHandled = opened.links::handled, preview = previewPlace != null,
                    onRegional = { entry -> lifecycleScope.launch { opened.links.openRegional(entry) } },
                    widgetPrompt = widgetPrompt, onWidgetChoice = opened::chooseWidgetPlace,
                    onAddPreview = {
                        // No confirmation: the star saves at once and says so (#3180).
                        if (opened.addPreview()) Toast.makeText(this, R.string.link_added_favorite, Toast.LENGTH_SHORT).show()
                    },
                    share = weatherShare::share, shareForecast = weatherShare::shareForecast, forecastNow = app::forecastNow, onInteraction = ::interacted, regionalWeather = app.weather,
                    onReviewOverlayChanged = { reviewOverlayBlocked = it })
            }
        }
        // An accessibility service's action makes no touch and no key event here (PR-1, E-8, CODEX-3348-5).
        observeAccessibilityActions(findViewById(android.R.id.content), ::interacted)
    }

    /** The banner (its own switch and delay in TwAds) and App Open read the consent and privacy-form gate again. */
    private fun refreshAdEligibility() {
        opened.ads.setPermitted(!isFinishing && !isDestroyed && opened.consent.requestsAllowed)
        app.appOpen.refresh()
    }

    override fun onStart() {
        super.onStart()
        opened.setForeground(true)
    }

    override fun onResume() {
        super.onResume()
        activityResumed = true
        resumeMainOrder(
            refreshAdEligibility = ::refreshAdEligibility,
            resumeBannerAdsAfter = opened.ads::resumeAfter,
            applyDeviceLocale = opened::applyDeviceLocale,
            resumeAppOpenReload = { opened.appOpenResume.onActivityResumed(app.appOpen, appOpenPresenter, resumedBefore) },
            reloadOnResume = { reload, localeChanged -> opened.reloadOnResume(reload, localeChanged = localeChanged) },
            markResumed = { resumedBefore = true },
            enterAppOpen = ::enterAppOpen,
            attachInAppReview = { app.inAppReview.attach(inAppReviewHost) },
            resumeBannerView = banner::resume,
            recordWidgetVisit = { WidgetAccess.mainAppOpened(this) },
        )
    }

    /**
     * One App Open opportunity per process-level entry (#3258, E-1..E-11), from this activity, before the user can
     * interact: the entry's hand-off and ad marks, its intent's route and first-use setup decide whether it is one.
     */
    private fun enterAppOpen() {
        val entry = app.appEntries.take(restoredActivity = restoredFromState)
        restoredFromState = false
        val route = appOpenRoute(entryIntent)
        entryIntent = null
        app.appEntries.mainResumed()
        if (entry == null) return
        if (!entry.handoff && !entry.fromOtherActivity && !app.appOpen.presenting) {
            app.inAppReview.onAppLaunch()
        }
        val signal = EntrySignal(transition = true, fromAd = entry.fromOtherActivity || app.appOpen.presenting, handoff = entry.handoff,
            route = route, setupDone = app.appState.current()?.let { !it.startShows })
        app.appOpen.entry(appOpenPresenter, AppOpenEntries.isOpportunity(signal), cold = entry.cold)
    }

    /** A touch is the user's, as is a tab selected or a scroll by any input ([AppContent]'s `onInteraction`). */
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) interacted()
        return super.dispatchTouchEvent(ev)
    }

    /**
     * A deliberate interaction, the one point every user action reaches (CODEX-3348-5): a touch or mouse button,
     * an accessibility service's click ([observeAccessibilityActions]), and a content key, a tab selected and a scroll by
     * any input ([AppContent]'s `onInteraction`, [DeliberateInteractions]). Every action of the shell (share, menu, place
     * switch, the pages and popups the user opens) comes by one of these. A cover the app opens itself (a retry prompt, a
     * message, S02's own focus) is none, nor is a long click on a text field (text selection).
     * A cold launch's App Open window and a pending entry opportunity end (PR-1, E-8). A banner held for App Open returns
     * at the end of its presentation, not here (PR-4, #3372, TwAds.follow).
     */
    private fun interacted() {
        app.appOpen.endColdWindow()
    }

    /** Every activity this one starts (hand-offs, shares, settings, ads) marks its return as no App Open entry (E-9). */
    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        // A start that fails (no app for the intent) clears the mark, so the next real return still counts (E-2).
        app.appEntries.handOff { super.startActivityForResult(intent, requestCode, options) }
    }

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun startIntentSenderForResult(intent: IntentSender, requestCode: Int, fillInIntent: Intent?, flagsMask: Int, flagsValues: Int,
        extraFlags: Int, options: Bundle?) {
        try {
            app.appEntries.handOff { super.startIntentSenderForResult(intent, requestCode, fillInIntent, flagsMask, flagsValues, extraFlags, options) }
        } catch (e: IntentSender.SendIntentException) {
            app.appEntries.cancelReturn()
            throw e
        }
    }

    override fun onPause() {
        activityResumed = false
        if (reviewLaunchPending) reviewLaunchPaused = true
        app.inAppReview.detach(inAppReviewHost)
        app.appEntries.mainPaused()
        app.appOpen.detach(appOpenPresenter)
        app.appOpen.endColdWindow()
        opened.ads.setResumed(false)
        banner.pause()
        super.onPause()
    }

    override fun onStop() {
        if (!isChangingConfigurations) opened.setForeground(false)
        super.onStop()
    }

    override fun onDestroy() {
        app.location.detach(this)
        app.notifications.detach()
        opened.consent.stop(this)
        opened.ads.detach(banner)
        banner.destroy()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        app.entryIntents.submit(intent)
        entryIntent = intent
    }

}

/**
 * The app's screens over the saved [state]:
 * - the shell with the weather tabs (#2887) and the Air tab (#2888);
 * - over the tabs, the settings pages, the menu's hand-offs and About popup (#2891), and the nationwide and warning
 *   pages (#2892);
 * - the menu's privacy rows, the banner in its strip directly above the menu (#3259, #3270) and the routes reported to analytics (#2894);
 * - the retry confirmation, the current position's confirmation (O03 `forecast`) and, with no enabled place, the start
 *   choice O02 that a weather page, a weather or Air tab tapped or a share opens (#2889).
 * - the saved places S02 in the Locations tab (#2890);
 * - S09 from the bells and the weather-alert introduction O06 (#2893);
 * - `link.todayweather.ai` links (#3096): [link] closes the menu and the pages over the tabs, then opens its tab or
 *   page;
 * - the weather header's search button and star (#3180): the button opens S02's search and returns to its tab; a
 *   chosen result or a linked place shows without being saved ([preview]: the last place of [state]), with a star in
 *   the bell's position that saves it ([onAddPreview]). It stays in the list while the user moves to saved places and
 *   back.
 */
@Composable
fun AppContent(
    state: AppState,
    entries: Map<String, WeatherEntry>,
    loading: Set<String>,
    retry: Boolean,
    session: WeatherSession,
    host: WeatherTabHost,
    version: String,
    onExit: () -> Unit,
    settings: SettingsActions? = null,
    handoffs: MenuHandoffs = MenuHandoffs(),
    nation: NationLoads? = null,
    privacy: PrivacyActions? = null,
    /** The anchored banner in its strip directly above the menu (AN-15, #3259, #3270); null: none. */
    banner: ShellBanner? = null,
    /** The route shown, as the Cordova state names it (`$stateChangeSuccess`, `screen_view`). */
    onScreen: (String) -> Unit = {},
    /** The tab to open on instead of the startup page: Hourly after the start page (`close()`). */
    startTab: Tab? = null,
    /** `switchToSettings()` and `switchToLocationSettings()` of the current position's confirmation. */
    openAppSettings: () -> Unit = {},
    openLocationSettings: () -> Unit = {},
    /** The saved places S02 (#2890): its search and a visit's page; none, an empty Locations tab. */
    places: PlacesHost? = null,
    /** S09's visits from the bells (#2893); none, bells that do nothing. */
    alarms: AlarmsHost? = null,
    /** O06 for alarms of the legacy `pushData` (#2893). */
    alertIntro: AlertIntro? = null,
    /** A link to apply once, then reported with [onLinkHandled]. */
    link: LinkRequest? = null,
    onLinkHandled: (Long) -> Unit = {},
    onRegional: ((RegionalEntry) -> Unit)? = null,
    /** A widget tap whose place is gone (#3487): the choice of an enabled saved place, or the note that none is enabled. */
    widgetPrompt: WidgetPrompt? = null,
    /** The place key chosen in [widgetPrompt]; null: closed without a choice. */
    onWidgetChoice: (String?) -> Unit = {},
    /**
     * The last place of [state] is shown without being saved. While it is selected a star stands in the bell's position
     * and saves it ([onAddPreview]); S02 does not list it.
     */
    preview: Boolean = false,
    onAddPreview: () -> Unit = {},
    /**
     * The share button with the tab shared from and its pollutant; null: [host]'s. True when the system's chooser opened
     * over the app: the banner hides under it until the app is back in front (BA-6, CODEX-3271-4).
     */
    share: ((WeatherView, String?) -> Boolean)? = null,
    shareForecast: ((WeatherView, String?, List<String>?) -> Boolean)? = null,
    forecastNow: () -> Long = System::currentTimeMillis,
    /** A deliberate weather interaction: a tab selected or a scroll, by any input (App Open's PR-1 and E-8, #3258). */
    onInteraction: () -> Unit = {},
    regionalWeather: WeatherRepository? = null,
    deviceRegion: String? = AppLocale.deviceRegion(),
    /** Reports whether an in-app Compose overlay, drawer, popup, or non-weather modal blocks in-app review (#3412). */
    onReviewOverlayChanged: (Boolean) -> Unit = {},
) {
    val capabilities = remember(deviceRegion) { ShellCapabilities(deviceRegion) }
    val deviceTags = AppLocale.systemTags()
    val startup = capabilities.resolveStartupTab(state.settings.startupPage)
    val theme = Theme.of(state.settings.theme)
    val forecastCharts = remember { ForecastCharts() }
    val context = LocalContext.current.applicationContext
    // The activity's decoded asset images (#3224), provided around the shell so every tab, page and popup reads through them.
    val forecastImages = remember(context) { ForecastChartImages(context) }
    // The activity's draw-ready chart layouts and paths (#3232), kept across tab visits and rebuilt on activity recreation.
    val preparedCharts = remember { PreparedChartCache() }
    val navigation = rememberShellNavigation(startTab?.takeIf { it in capabilities.visibleTabs } ?: startup)
    val selectedPlace = state.places.getOrNull(state.placeIndex)?.takeUnless { it.disable }
    val selectedEntry = regionalEntry(selectedPlace, entries)
    val viewedCountry = if (selectedPlace?.currentPosition == true) {
        selectedEntry?.responseCountry ?: selectedPlace.country.takeIf { selectedEntry != null && selectedEntry.liveWeather == null }
    } else selectedEntry?.responseCountry ?: selectedPlace?.country
    val viewedKey = selectedPlace?.let { WeatherRepository.locationKey(it) }
    var inlineAir by rememberSaveable(viewedKey) { mutableStateOf<String?>(null) }
    var airLinkTarget by rememberSaveable { mutableStateOf<String?>(null) }
    var reachedAirTarget by rememberSaveable { mutableStateOf(false) }
    var airLinkOpened by rememberSaveable { mutableStateOf(false) }
    val matchingAirLink = airLinkTarget != null && airLinkTarget == selectedPlace?.let(::airPlaceKey)
    val applies by session.applies.collectAsState()
    val weatherOperation by session.weatherOperation.collectAsState()
    val airWeatherPending = selectedPlace?.let { session.matchesWeatherOperation(weatherOperation, it, state.units) } == true
    val positionOperation by session.positionOperation.collectAsState()
    val airPositionPending = selectedPlace?.let { session.matchesPositionOperation(positionOperation, weatherOperation, it, state.units) } == true
    val airDestination = if (capabilities.hasAirTab) Tab.AIR else Tab.HOURLY
    // PR-1, E-8 (#3258): every change of the selected tab is the user's deliberate interaction, from the tab bar or a page's
    // own link (S03's air cells, S05's current weather), by any input; the tab the composition opens on is not.
    val interaction by rememberUpdatedState(onInteraction)
    LaunchedEffect(navigation) { snapshotFlow { navigation.selected }.drop(1).collect { interaction() } }
    // `?code=` of /tab/air: the pollutant S03 or S04 opened S05 on. The weather tabs keep it in the URL (`$location.path`),
    // so S05 opens on it again; the Locations tab replaces the URL (`href="#/tab/search"`) and clears it.
    var airCode by rememberSaveable { mutableStateOf<String?>(null) }
    // The pollutant S05 shows, which a share from it sends; an Air link opens S05 anew on its pollutant (`airLinks`).
    var airShown by remember { mutableStateOf<String?>(null) }
    var airLinks by rememberSaveable { mutableIntStateOf(0) }
    var focusDate by rememberSaveable { mutableStateOf<String?>(null) }
    var regionalAir by rememberSaveable(stateSaver = regionalAirSaver) { mutableStateOf<RegionalEntry.Air?>(null) }
    var regionalTab by rememberSaveable { mutableStateOf<Tab?>(null) }
    var regionalPlace by rememberSaveable { mutableStateOf<String?>(null) }
    var regionalVisit by rememberSaveable { mutableIntStateOf(0) }
    var reachedRegionalPlace by rememberSaveable { mutableStateOf(false) }
    var forecastReturn by rememberSaveable(stateSaver = ForecastTabReturn.Saver) { mutableStateOf<ForecastTabReturn?>(null) }
    val matchingForecastReturn = forecastReturn?.takeIf { it.place == viewedKey && it.visit == regionalVisit }
    val airBack = matchingForecastReturn?.takeIf { navigation.selected == Tab.AIR }
    LaunchedEffect(forecastReturn, viewedKey, regionalVisit, navigation.selected, capabilities.hasAirTab) {
        val token = forecastReturn ?: return@LaunchedEffect
        if (!capabilities.hasAirTab || token.place != viewedKey || token.visit != regionalVisit ||
            navigation.selected !in setOf(Tab.AIR, token.origin)) forecastReturn = null
    }

    val activePlace = state.places.getOrNull(state.placeIndex)?.let { regionalPlaceID(WeatherRepository.key(it)) }
    val linkedAirReading = regionalAir?.reading?.takeIf {
        matchingAirLink && regionalTab == navigation.selected && regionalPlace == activePlace
    }
    val regional = if (regionalWeather != null) {
        rememberRegionalForecast(regionalWeather, selectedPlace, selectedEntry, viewedCountry,
            active = navigation.selected != Tab.LOCATIONS, retryShown = retry, units = state.units, now = forecastNow,
            linkedAirAt = linkedAirReading?.observedAt?.let(::regionalAirTimestamp))
    } else null
    LaunchedEffect(navigation.selected, activePlace, regionalVisit) {
        if (regionalTab != null) {
            if (regionalPlace == activePlace) reachedRegionalPlace = true
            if (regionalTab != navigation.selected || reachedRegionalPlace && regionalPlace != activePlace) {
                regionalTab = null
                focusDate = null
                regionalAir = null
            }
        }
    }
    // The warnings page's place in its list (issue 2613, A1): the reader's choice or a delivered notification, the area
    // of the weather summary it was opened from, and whether its list says that a choice was not found in it.
    var warning by rememberSaveable(stateSaver = regionalWarningSaver) { mutableStateOf<WarningSelection?>(null) }
    var warningArea by rememberSaveable { mutableStateOf<String?>(null) }
    var warningLost by rememberSaveable { mutableStateOf(false) }
    // The settings pages (SettingsRoutes) and the nationwide and warning pages (NationRoutes) open over the tabs, last on
    // top; a saved route this version does not have is dropped. About is a popup over the menu (O10).
    val known = { route: String -> SettingsRoutes.known(route) || NationRoutes.known(route) || (alarms != null && AlarmRoutes.known(route)) }
    var saved by rememberSaveable { mutableStateOf(listOf<String>()) }
    var returnFocus by rememberSaveable { mutableStateOf<Map<String, String>>(emptyMap()) }
    // The device's region these pages were last shown under (issue 2613, S17). When the device leaves Korea, the pages of
    // Korea open then are not composed again, so that none of them draws or asks under the new region, and what they
    // had ends once (below). State saved before this record existed restores as the device's region: no departure. The
    // record has its own key: the states around it share one and restore by their order, which a new one would shift.
    var shownRegion by rememberSaveable(key = "AppContent.shownRegion") { mutableStateOf(deviceRegion) }
    val leftKorea = NationRoutes.leftKorea(shownRegion, deviceRegion)
    val pages = saved.filter(known).let { if (leftKorea) it.filterNot(NationRoutes::known) else it }
    fun open(route: String, openerKey: String? = null) {
        forecastReturn = null
        val current = saved.filter(known)
        if (openerKey != null && current.isNotEmpty()) {
            returnFocus = returnFocus + (current.last() to openerKey)
        }
        saved = current + route
    }
    // Each return from the pages over the tabs starts the tabs' views anew (`cache: false`): S02 reads its bells again.
    var returns by rememberSaveable { mutableIntStateOf(0) }
    fun back() {
        pages.lastOrNull()?.takeIf(NationRoutes::known)?.let {
            nation?.close(it)
            if (it == NationRoutes.WARNINGS) {
                warning = null
                warningArea = null
                warningLost = false
            }
        }
        val remaining = saved.filter(known).dropLast(1)
        saved = remaining
        if (remaining.isEmpty()) {
            returnFocus = emptyMap()
            returns++
        }
    }
    // A nationwide or warning page sends its request when it opens (`clickMenu`: close the menu, then the page).
    fun openNation(route: String, area: String? = null) {
        if (route == NationRoutes.WARNINGS) {
            warning = null
            warningArea = area
            warningLost = false
        }
        navigation.menuOpen = false
        nation?.open(route)
        open(route)
    }
    val nationPages by (nation?.pages ?: remember { MutableStateFlow(emptyMap()) }).collectAsState()
    if (shownRegion != deviceRegion) {
        SideEffect {
            if (leftKorea) {
                // Their requests, their answers and the answer a choice was made in; the choice, the summary's hint and
                // the list's note. The other pages over the tabs stay, with the focus their return restores.
                listOf(NationRoutes.WARNINGS, NationRoutes.NATION, NationRoutes.NATION_AIR).forEach { nation?.close(it) }
                warning = null
                warningArea = null
                warningLost = false
                val over = saved.filter(known)
                val remaining = over.filterNot(NationRoutes::known)
                if (remaining != over) {
                    saved = remaining
                    returnFocus = returnFocus.filterKeys { it in remaining }
                    if (remaining.isEmpty()) returns++
                }
            }
            shownRegion = deviceRegion
        }
    }
    var about by rememberSaveable { mutableStateOf(false) }
    // A link closes the menu, About and every page over the tabs at once (an open nationwide page's request ends).
    fun closeForLink() {
        forecastReturn = null
        navigation.menuOpen = false
        about = false
        warning = null
        warningArea = null
        warningLost = false
        focusDate = null
        regionalAir = null
        regionalTab = null
        regionalPlace = null
        airLinkTarget = null
        reachedAirTarget = false
        airLinkOpened = false
        inlineAir = null
        val over = saved.filter(known)
        if (over.isEmpty()) return
        over.filter(NationRoutes::known).forEach { nation?.close(it) }
        saved = emptyList()
        returnFocus = emptyMap()
        returns++
    }
    // 이용 통계's popup and the privacy alerts (`showAlert('TodayWeather', …)`), by their message.
    var analyticsPopup by rememberSaveable { mutableStateOf(false) }
    var privacyAlert by rememberSaveable { mutableStateOf<Int?>(null) }
    val saveFailure by (privacy?.saveFailure ?: remember { MutableStateFlow(null) }).collectAsState()
    val savingWithdrawal by (privacy?.savingWithdrawal ?: remember { MutableStateFlow(false) }).collectAsState()
    val activeSaveFailure = if (analyticsPopup || savingWithdrawal) null else saveFailure
    val analyticsChoice by (privacy?.choice ?: remember { MutableStateFlow(false) }).collectAsState()
    val locating by session.locating.collectAsState()
    val startPopup by session.startPopup.collectAsState()
    val autoSearch by session.autoSearch.collectAsState()
    val positionRetry by session.positionRetry.collectAsState()
    // The tab the header's search button was pressed on (#3180): S02 opens in search mode and returns there.
    var searchFrom by rememberSaveable { mutableStateOf<String?>(null) }
    fun openLocations() {
        airCode = null
        searchFrom = null
        navigation.selected = Tab.LOCATIONS
    }
    fun openSearch() {
        searchFrom = navigation.selected.name
        navigation.selected = Tab.LOCATIONS
    }
    fun closeSearch() {
        searchFrom?.let { navigation.selected = Tab.valueOf(it) }
        searchFrom = null
    }
    // O02's answer: the current position on Hourly, or the Locations tab.
    fun started(currentPosition: Boolean) = if (currentPosition) navigation.selected = Tab.HOURLY else openLocations()
    // A visit of S02 while the Locations tab shows (`cache: false`): new each time it opens.
    val placesPage = if (navigation.selected == Tab.LOCATIONS && places != null) {
        key(returns) {
            val scope = rememberCoroutineScope()
            remember { places.newPage(scope) }
        }
    } else {
        null
    }
    // The bells open S09: the weather header's for the selected place (`goPushPage`), S02's for its row.
    // A place not saved has a star, which saves it, where a saved one has its bell; a share carries the tab shared from.
    val selectedIndex by rememberUpdatedState(state.placeIndex)
    val previewShown by rememberUpdatedState(preview && state.placeIndex == state.places.lastIndex)
    val addPreview by rememberUpdatedState(onAddPreview)
    val shareTab by rememberUpdatedState(navigation.selected)
    val sharePollutant by rememberUpdatedState(airShown ?: airCode)
    val sharePresentation by rememberUpdatedState(regional?.presentAt)
    val shareCompatibility by rememberUpdatedState(regional?.allowsCompatibility != false)
    // The system's share sheet covers the app from the tap until the app is resumed again (BA-6, CODEX-3271-4); then the
    // other cover conditions decide on their own. Saved with the screens' state: an activity recreated under the sheet keeps
    // it (it is never resumed in between), and only an actual return (ON_RESUME) ends it.
    val shareSheet = rememberSaveable { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) shareSheet.value = false }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    val bellHost = remember(host, alarms, share, shareForecast) {
        WeatherTabHost(host.texts, host.photos, host.readCache, host.onPrevious, host.onNext, host.onExpand,
            onBell = if (alarms == null) host.onBell else ({ open(AlarmRoutes.of(selectedIndex)) }),
            onShare = if (share == null) host.onShare else ({
                val view = when (shareTab) { Tab.DAILY -> WeatherView.DAILY; Tab.AIR -> WeatherView.AIR; else -> WeatherView.HOURLY }
                val code = if (view == WeatherView.AIR) sharePollutant else null
                val messages = if (code != null || view == WeatherView.AIR) null else sharePresentation?.invoke(forecastNow())
                    ?.takeUnless { it.owner == "compatibility" && shareCompatibility }?.messages?.map { it.text }
                val opened = shareForecast?.invoke(view, code, messages) ?: share(view, code)
                if (opened) shareSheet.value = true
            }),
            onLocationGlyph = host.onLocationGlyph, locationEnabled = host.locationEnabled,
            onSearch = ::openSearch, unsaved = { previewShown }, onStar = { addPreview() })
    }
    // O06: 500 ms after the open, over the tabs, once per app open while the introduction is due.
    var intro by remember { mutableStateOf(false) }
    if (alertIntro != null && state.push.needsAlertIntro) {
        LaunchedEffect(Unit) {
            if (alertIntro.due()) {
                delay(500)
                intro = true
            }
        }
    }
    // `goPage()`: the startup page's tab with `reloadEvent 'search'`; a result of a search opened from a weather
    // header goes back to that tab (#3180).
    fun openFromPlaces(index: Int?) {
        navigation.selected = searchFrom?.let(Tab::valueOf)?.takeIf { it in capabilities.visibleTabs } ?: PlaceRows.startTab(state.settings.startupPage, capabilities)
        searchFrom = null
        session.openFromSearch(index)
    }
    // A link (specs/deeplink.md §6.2): the menu, About and the pages over the tabs close, then its tab or page opens. One
    // that arrives as the device leaves Korea is applied after the pages of Korea have ended, once.
    if (link != null && !leftKorea) {
        LaunchedEffect(link.id) {
            when (val route = link.route) {
                is LinkRoute.Weather -> {
                    val hadRegional = regionalTab != null
                    closeForLink()
                    airCode = if (route.view == WeatherView.AIR) route.pollutant else null
                    inlineAir = null
                    airLinkTarget = if (route.view == WeatherView.AIR) {
                        (route.preview ?: route.index?.let(state.places::getOrNull))?.let(::airPlaceKey)
                    } else null
                    reachedAirTarget = false
                    if (route.view == WeatherView.AIR) airLinks++
                    val tab = when (route.view) {
                        WeatherView.HOURLY -> Tab.HOURLY
                        WeatherView.DAILY -> Tab.DAILY
                        WeatherView.AIR -> if (capabilities.hasAirTab) Tab.AIR else Tab.HOURLY
                    }
                    focusDate = (link.regional as? RegionalEntry.Forecast)?.date
                    // The date is shown on the weather chart, not on another metric chosen before.
                    regionalAir = link.regional as? RegionalEntry.Air
                    if (link.regional != null || hadRegional) regionalVisit++
                    regionalTab = tab.takeIf { link.regional != null }
                    val destination = route.preview ?: route.index?.let { state.places.getOrNull(it) }
                    regionalPlace = destination?.let { regionalPlaceID(WeatherRepository.key(it)) }
                    reachedRegionalPlace = regionalPlace == activePlace
                    navigation.selected = tab
                }
                is LinkRoute.Page -> {
                    val exact = link.regional as? RegionalEntry.Warning
                    val open = pages.lastOrNull() == NationRoutes.WARNINGS
                    // A choice made in the list is its own page's (DR-12): that page holds the answer it was made in
                    // until it closes. Once it has closed, by Back, a link or the device leaving Korea, the choice is
                    // taken from the queue and opens nothing, also on a page opened since.
                    val listed = exact?.notice?.origin is WarningSelection.Origin.List
                    if (listed && !(open && nation?.chosenIn != null)) {
                        // Nothing opens.
                    } else if (exact != null && open) {
                        // The reader's own choice or a delivered notification: the summary's hint ends with it, so that it
                        // cannot stand in for a choice a later answer does not name.
                        warning = exact.notice
                        warningArea = null
                        warningLost = false
                    } else {
                        closeForLink()
                        openNation(when (route.page) {
                            LinkPage.NATION_WEATHER -> NationRoutes.NATION
                            LinkPage.NATION_AIR -> NationRoutes.NATION_AIR
                            LinkPage.WARNINGS -> NationRoutes.WARNINGS
                        })
                        warning = exact?.notice
                    }
                }
                LinkRoute.App -> closeForLink()
            }
            onLinkHandled(link.id)
        }
    }
    val showLinkedAir = matchingAirLink && navigation.selected == airDestination && pages.isEmpty()
    LaunchedEffect(viewedKey, airLinkTarget, navigation.selected, pages.isEmpty(), airLinks, link?.id) {
        if (airLinkTarget == null) return@LaunchedEffect
        if (link != null) return@LaunchedEffect
        if (navigation.selected != airDestination || pages.isNotEmpty() || reachedAirTarget && !matchingAirLink) {
            airLinkTarget = null
            inlineAir = null
            airCode = null
            airLinkOpened = false
        } else if (matchingAirLink) {
            reachedAirTarget = true
        }
    }
    val airPrompt = retry || positionRetry != null
    val canOfferLinkedAir = !airPrompt && !airPositionPending
    val hasUsableAirWeather = selectedEntry?.weather?.get("currentWeather") is JsonObject
    val offeredAirTab = showLinkedAir && capabilities.hasAirTab && hasUsableAirWeather
    val linkedAirPending = airPositionPending || airWeatherPending || regional?.airLoading == true
    val savedAirAvailable = regional?.let {
        regionalAirAvailable(it, airCode ?: "aqi", regionalAir?.reading, allowCoordinate = false)
    } == true
    val linkedSheet = showLinkedAir && !capabilities.hasAirTab &&
        (airLinkOpened || hasUsableAirWeather && canOfferLinkedAir &&
            (!airWeatherPending || selectedEntry?.liveWeather != null || savedAirAvailable))
    if (linkedSheet || offeredAirTab) {
        SideEffect { airLinkOpened = true }
    }
    val inlineAirCode = if (linkedSheet) airCode ?: "aqi" else inlineAir
    val airSheetVisible = inlineAirCode != null && (navigation.selected == Tab.HOURLY || navigation.selected == Tab.DAILY) &&
        (linkedSheet || airLinkTarget == null && regional?.hasAir == true)
    fun dismissAir() {
        inlineAir = null
        airLinkTarget = null
        airLinkOpened = false
    }
    // A widget tap with no enabled place (#3487): what covers the tabs closes and Locations opens under the note.
    if (widgetPrompt == WidgetPrompt.NoPlace || widgetPrompt == WidgetPrompt.PushNoPlace) {
        LaunchedEffect(widgetPrompt) {
            closeForLink()
            openLocations()
        }
    }
    val screen = pages.lastOrNull()?.let(::screenName) ?: "tab.${navigation.selected.state}"
    LaunchedEffect(screen) { onScreen(screen) }
    val emptyPlacesLoading = remember { MutableStateFlow(false) }
    val emptyPlacesPopup = remember { MutableStateFlow<StartFlow.Outcome?>(null) }
    val placesLoading by (placesPage?.loading ?: emptyPlacesLoading).collectAsState()
    val placesPopup by (placesPage?.popup ?: emptyPlacesPopup).collectAsState()
    val reviewOverlayBlocked = navigation.menuOpen ||
        airSheetVisible ||
        about ||
        analyticsPopup ||
        privacyAlert != null ||
        activeSaveFailure != null ||
        savingWithdrawal ||
        intro ||
        pages.isNotEmpty() ||
        startPopup ||
        retry ||
        positionRetry != null ||
        shareSheet.value ||
        placesLoading ||
        placesPopup != null
    LaunchedEffect(reviewOverlayBlocked) { onReviewOverlayChanged(reviewOverlayBlocked) }
    val texts = host.texts
    val openUnits = { open(SettingsRoutes.UNITS) }
    CompositionLocalProvider(
        LocalForecastChartImages provides forecastImages,
        LocalPreparedCharts provides preparedCharts,
    ) {
        DeliberateInteractions(onInteraction) {
        TodayWeatherShell(
            ShellState(
                theme = theme,
                region = deviceRegion,
                startupTab = startup,
                viewedCountry = viewedCountry,
                version = version,
                menuValues = mapOf(
                    MenuRow.STARTUP_PAGE to texts[SettingLists.startupPageLabel(if (state.settings.startupPage == "3" && !capabilities.hasAirTab) "0" else state.settings.startupPage)],
                    MenuRow.REFRESH_INTERVAL to texts[SettingLists.refreshIntervalLabel(state.settings.refreshInterval)],
                    MenuRow.THEME to texts[SettingLists.themeLabel(state.settings.theme)],
                    MenuRow.ANALYTICS to stringResource(if (analyticsChoice) R.string.analytics_on else R.string.analytics_off),
                ),
            ),
            // A pull bypasses the freshness gate for the selected place.
            onRefresh = { session.reload(WeatherSession.Sender.TAB) },
            onTabBack = airBack?.takeIf { pages.isEmpty() }?.let { token -> { navigation.selected = token.origin } },
            // SettingCtrl's `clickMenu` and `settingRadio`: the rows that leave the menu close it first (`toggleLeft`).
            onMenuRow = { row ->
                when (row) {
                    MenuRow.UNITS -> {
                        navigation.menuOpen = false
                        openUnits()
                    }
                    MenuRow.STARTUP_PAGE, MenuRow.REFRESH_INTERVAL, MenuRow.THEME -> {
                        val name = when (row) {
                            MenuRow.STARTUP_PAGE -> "startupPage"
                            MenuRow.REFRESH_INTERVAL -> "refreshInterval"
                            else -> "theme"
                        }
                        navigation.menuOpen = false
                        settings?.opened(name)
                        open(SettingsRoutes.list(name))
                    }
                    MenuRow.NULLSCHOOL_WIND -> handoffs.openSystem(RegionalPolicy.nullschoolUrl(selectedPlace?.location?.lat, selectedPlace?.location?.long))
                    MenuRow.OFFICIAL_WARNINGS -> capabilities.officialWarningLinks(viewedCountry, activeWarning = false).side?.let(handoffs.openSystem)
                    MenuRow.SEND_FEEDBACK -> {
                        navigation.menuOpen = false
                        handoffs.sendFeedback()
                    }
                    MenuRow.RATE -> {
                        navigation.menuOpen = false
                        handoffs.openSystem(Handoffs.STORE)
                    }
                    MenuRow.ABOUT -> about = true
                    MenuRow.SPECIAL_WEATHER -> openNation(NationRoutes.WARNINGS)
                    MenuRow.NATIONAL_WEATHER -> openNation(NationRoutes.NATION)
                    MenuRow.NATIONAL_AIR -> openNation(NationRoutes.NATION_AIR)
                    // The privacy rows leave the menu open.
                    MenuRow.ANALYTICS -> {
                        privacy?.onPopupOpened?.invoke()
                        analyticsPopup = true
                    }
                    MenuRow.AD_PRIVACY -> privacy?.openAdPrivacy?.invoke { privacyAlert = R.string.LOC_AD_PRIVACY_UNAVAILABLE }
                    MenuRow.PRIVACY_POLICY, MenuRow.TERMS ->
                        handoffs.openSystem(Handoffs.policyPage(if (row == MenuRow.TERMS) "terms" else "privacy", AppLanguage.catalog(AppLocale.systemTags().firstOrNull())))
                    MenuRow.VERSION -> {}
                }
            },
            banner = banner,
            onExit = onExit,
            navigation = navigation,
            onSelect = { tab ->
                searchFrom = null
                if (tab != airDestination) {
                    if (airLinkTarget != null || tab == Tab.LOCATIONS) airCode = null
                    dismissAir()
                }
            },
            // `doTabForecast`: with no enabled place a weather or Air tab asks how to start instead.
            onTabTap = { tab ->
                // Any selection of a tab, by touch, keyboard or accessibility, is the user's (PR-1, E-8).
                onInteraction()
                val none = tab != Tab.LOCATIONS && PlaceIndex.enabledCount(state.places.map { it.disable }) == 0
                if (none) session.openStartPopup()
                none
            },
            // The page over the tabs on top, from the routes that open it: the shell knows of it as it is composed (#3383).
            overlay = pages.lastOrNull()?.let { route ->
                val page: @Composable BoxScope.() -> Unit = {
                    key(route) {
                        val focusOverlay = LocalOverlayFocus.current
                        val restoreKey = returnFocus[route]
                        LaunchedEffect(route) { if (restoreKey == null) focusOverlay() }
                        if (AlarmRoutes.known(route)) {
                            AlarmsScreen(route, returns, theme, alarms!!, onBack = ::back, openAppSettings = openAppSettings)
                        } else if (NationRoutes.known(route)) {
                            // A page restored after the process ended has not sent its request in this one.
                            LaunchedEffect(route, deviceTags, state.units) { nation?.ensure(route) }
                            NationScreen(route, nationPages[route], theme, deviceRegion, state.units, texts, onBack = ::back,
                                onRegional = onRegional, warning = warning, warningArea = warningArea, now = forecastNow,
                                onCloseWarning = { warning = null; warningArea = null },
                                warningAnswer = nation?.chosenIn, warningLost = warningLost,
                                onWarningAnswer = { nation?.chosenIn = it },
                                onWarning = { selection, lost -> warning = selection; warningLost = lost })
                        } else {
                            SettingsScreen(route, state, theme, texts, onBack = ::back,
                                onUnit = { name -> open(SettingsRoutes.list(name), openerKey = name) },
                                onChoose = { name, value -> settings?.choose(name, value) },
                                restoreUnit = restoreKey,
                                onRestoreUnitConsumed = { returnFocus = returnFocus - route }, capabilities = capabilities)
                        }
                    }
                }
                page
            },
            popups = {
                if (shareSheet.value) CoverBanner()
                inlineAirCode?.let { code ->
                    if (regional != null && airSheetVisible && !retry) {
                        // Without an Air tab the reading a region was opened with stands here (#2613, #3486).
                        RegionalAirDetails(regional, code, regionalAir?.reading?.takeIf { regionalTab == navigation.selected },
                            explicit = showLinkedAir, pending = linkedAirPending, covered = showLinkedAir && airPrompt, onClose = ::dismissAir)
                    }
                }
                if (about) About { texts[it] }.let { a -> IonicAlert(a.title, a.lines, a.ok, onClose = { about = false }) }
                if (intro && alertIntro != null) {
                    // `showAlertInfoEvent`: Close keeps the migrated alerts off, OK turns them on; back answers nothing (A22).
                    fun answer(enable: Boolean?) {
                        intro = false
                        if (enable != null) alertIntro.answer(enable)
                    }
                    IonicPopup(stringResource(R.string.LOC_WEATHER_ALERT), stringResource(R.string.LOC_ADDED_BAD_WEATHER_ALERT_FUNCTION).split('\n', limit = 2),
                        listOf(PopupButton(stringResource(R.string.LOC_CLOSE)) { answer(false) }, PopupButton(stringResource(R.string.LOC_OK), dark = true) { answer(true) }),
                        onBack = { answer(null) })
                }
                if (savingWithdrawal) {
                    AnalyticsWithdrawalProgress()
                } else if (analyticsPopup) {
                    // `chooseAnalytics`: back closes it without a choice.
                    fun choose(value: Boolean) {
                        analyticsPopup = false
                        privacy?.setAnalytics?.invoke(value)
                    }
                    AnalyticsPopup(privacy?.optIn ?: true, ::choose, onBack = { analyticsPopup = false })
                }
                activeSaveFailure?.let { failure ->
                    IonicAlert("TodayWeather", listOf(stringResource(failure.messageRes)), stringResource(R.string.LOC_OK),
                        onClose = { privacy?.consumeFailure?.invoke(failure.requestId) })
                }
                privacyAlert?.let { message -> IonicAlert("TodayWeather", listOf(stringResource(message)), stringResource(R.string.LOC_OK), onClose = { privacyAlert = null }) }
                if (startPopup) {
                    StartChoicePopup(autoSearch, onChoose = session::chooseAutoSearch, onOk = { started(session.startChoice(ok = true)) },
                        onBack = { started(session.startChoice(ok = false)) })
                }
                placesPage?.let { page ->
                    val loadingPlaces by page.loading.collectAsState()
                    val placesPopup by page.popup.collectAsState()
                    if (loadingPlaces) IonicLoading()
                    when (val shown = placesPopup) {
                        is StartFlow.Outcome.Alert -> IonicAlert(stringResource(R.string.LOC_ERROR), listOf(locationText(shown.message)),
                            stringResource(R.string.LOC_OK), onClose = page::closePopup)
                        is StartFlow.Outcome.Confirm -> LocationRetryPopup(shown.confirm, onBack = page::closePopup) { button ->
                            page.retryButton(button, openAppSettings, openLocationSettings)
                        }
                        else -> {}
                    }
                }
                fun dismissPositionRetry() {
                    if (!airLinkOpened && !offeredAirTab && showLinkedAir) dismissAir()
                    session.closePositionRetry()
                }
                positionRetry?.let { confirm ->
                    LocationRetryPopup(confirm, onBack = ::dismissPositionRetry) { button ->
                        when (button) {
                            RetryButton.CLOSE -> dismissPositionRetry()
                            RetryButton.SEARCH -> {
                                session.searchInsteadOfPosition()
                                openLocations()
                            }
                            RetryButton.APP_SETTINGS -> {
                                dismissPositionRetry()
                                openAppSettings()
                            }
                            RetryButton.LOCATION_SETTINGS -> {
                                dismissPositionRetry()
                                openLocationSettings()
                            }
                            RetryButton.RETRY -> session.confirmPositionRetry()
                        }
                    }
                }
                if (retry && positionRetry == null) RetryDialog(onClose = {
                    if (!airLinkOpened && !offeredAirTab && showLinkedAir) dismissAir()
                    session.closeRetry()
                }, onRetry = session::confirmRetry)
                // Last, so no popup the session opened covers a widget's prompt (#3487).
                widgetPrompt?.let { WidgetPromptPopup(it, state, onWidgetChoice) }
            },
        ) { tab ->
            when (tab) {
                Tab.HOURLY, Tab.DAILY -> key(regionalVisit) { rememberWeatherTab(tab, state, entries, loading, theme, bellHost, forecastCharts, forecastImages, onAirInfo = { code ->
                    // `goAirInfoPage(code)`: /tab/air?code=.
                    airLinkTarget = null
                    if (capabilities.hasAirTab) {
                        airCode = code
                        navigation.selected = Tab.AIR
                    } else if (regional?.hasAir == true) {
                        inlineAir = code
                    }
                }, onUnits = openUnits, applies = applies, locating = locating, onNoPlace = session::openStartPopup,
                    onWarnings = { openNation(NationRoutes.WARNINGS) }, now = forecastNow,
                    regionalDate = matchingForecastReturn?.takeIf { it.origin == tab }?.date ?: focusDate.takeIf { regionalTab == tab },
                    tabReturn = matchingForecastReturn?.takeIf { it.origin == tab },
                    airSheetOpen = airSheetVisible, hasAirTab = capabilities.hasAirTab,
                    finishReturn = { token ->
                        if (forecastReturn == token) {
                            if (token.date != null) {
                                focusDate = token.date
                                regionalTab = token.origin
                                regionalPlace = activePlace
                            }
                            forecastReturn = null
                        }
                    },
                    captureAir = { position ->
                        if (capabilities.hasAirTab && viewedKey != null) {
                            forecastReturn = ForecastTabReturn(tab, viewedKey, regionalVisit,
                                focusDate.takeIf { regionalTab == tab }, position)
                        }
                    },
                    onRegionalWarning = { area -> openNation(NationRoutes.WARNINGS, area) },
                    regional = regional, footerLink = capabilities.officialWarningLinks(viewedCountry, regional?.hasWarning == true).footer,
                    onExternal = handoffs.openSystem) }
                Tab.AIR -> key(airLinks) {
                    rememberAirTab(state, entries, loading, theme, bellHost, airCode.takeUnless { airLinkTarget != null && reachedAirTarget && !matchingAirLink }, applies, onWeather = { navigation.selected = airBack?.origin ?: Tab.HOURLY },
                        onUnits = openUnits, locating = locating, onShown = { airShown = it }, regional = regional,
                        regionalAir = regionalAir.takeIf { regionalTab == tab }, retainMetric = showLinkedAir,
                        explicitReady = hasUsableAirWeather && !airPrompt, explicitPending = linkedAirPending)
                }
                else -> placesPage?.let { page ->
                    // A new visit gets a new tab: its state and its opening run again.
                    key(page) {
                        // S02 lists the saved places: the unsaved place is not among them.
                        val savedOnly = if (preview) state.copy(places = state.places.dropLast(1)) else state
                        rememberPlacesTab(savedOnly, entries, theme, page, places!!, onSelect = ::openFromPlaces, onOpened = { openFromPlaces(null) },
                            onAlarm = { i -> if (alarms != null) open(AlarmRoutes.of(i)) },
                            fromHeader = searchFrom != null, onBack = ::closeSearch, menuOpen = navigation.menuOpen)
                    }
                } ?: TabContent()
            }
        }
        }
    }
}

/**
 * Created once per app open, like the Cordova app's web page: kept across configuration changes, new after the
 * activity finished or the process ended. While the app is open the photo feed loads, as `loadCities` loads it at
 * the start, and again when a network comes back (the `online` event) until a load succeeds; the weather pages'
 * loading (TabCtrl) starts with a load of the selected place (`reloadEvent` "init").
 */
class OpenedModel(app: Application) : AndroidViewModel(app) {
    private val twApp = app as TodayWeatherApp
    private val connectivity = app.getSystemService(ConnectivityManager::class.java)
    private val online = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            loadPhotos()
        }
    }

    val photoLoader = PhotoLoader(app)
    private val telemetry = Telemetry { name, params -> twApp.analytics.track(name, params) }

    /**
     * A place a `link.todayweather.ai` link shows without saving it (#3096): the weather pages read and change the saved
     * state through it. Push, widgets and S02 keep the saved state.
     */
    val preview = LinkPreview(twApp.appState)

    /**
     * Refresh alarms and publish the newly cached weather to home-screen widgets after a place update; a linked place
     * not saved has neither.
     */
    private val cityUpdated: (Int) -> Unit = { index ->
        if (index < (twApp.appState.current()?.places?.size ?: 0)) {
            twApp.appScope.launch(Dispatchers.IO) { twApp.push.updateCity(index) }
            twApp.appScope.launch { WidgetRefresh.refresh(twApp, displayOnly = true) }
        }
    }

    val session = WeatherSession(twApp.weather, viewModelScope, preview, ::languages, { twApp.photos.photos }, ::loadPhotos,
        telemetry = telemetry, location = twApp.location, cityUpdated = cityUpdated,
        onWeatherLoadSettled = { succeeded ->
            if (succeeded) twApp.inAppReview.onWeatherLoaded() else twApp.inAppReview.onWeatherLoadFailed()
        })

    /** `link.todayweather.ai` links of this app open, applied in order (specs/deeplink.md §6.2). */
    val links = LinkOpener(twApp.appState.state, preview, openPlace = { session.openPlace(it.toDouble()) },
        reload = { session.reload(WeatherSession.Sender.DEEPLINK) },
        unblock = { session.closeRetry(); session.closePositionRetry() },
        openPushedPlace = { session.openPlace(it.toDouble(), WeatherSession.Sender.PUSH) })

    /**
     * The star of a place shown without being saved: it is saved and selected (on S01, as its first place). True when
     * a place was saved.
     */
    fun addPreview(): Boolean {
        val index = preview.add() ?: return false
        telemetry.track("favorite_change", mapOf("action" to "add"))
        cityUpdated(index)
        return true
    }

    /**
     * S02's search and its visits (#2890); a deleted place's alarms go in the app's scope. S02 changes the saved places
     * through the preview's saved view, which keeps the place to return to while an unsaved place is selected.
     */
    val places = PlacesHost(twApp.places, { twApp.towns.await() }) { scope ->
        PlacesPage(preview.savedAccess, twApp.weather, session,
            StartFlow(preview.savedAccess, twApp.weather, twApp.geocode, twApp.location, ::languages, telemetry, cityUpdated), twApp.location, scope,
            removeAlarms = { index -> twApp.appScope.launch(Dispatchers.IO) { twApp.push.removeCity(index) } }, cityUpdated = cityUpdated, telemetry = telemetry,
            openPlace = { place -> links.show(place) })
    }

    /** S09's visits (#2893); a save changes the state at once and posts in the app's scope (`_postPushList` was not awaited). */
    val alarms = AlarmsHost { scope, openSettings ->
        // S09 opened for a saved place selects it, the user's choice: an unsaved place gives way (CODEX-3190-15).
        AlarmPage(twApp.appState, twApp.notifications, post = { index -> twApp.appScope.launch(Dispatchers.IO) { twApp.push.postPlace(index) } },
            openSettings = openSettings, scope = scope,
            retryRemoval = { slot -> twApp.appScope.launch(Dispatchers.IO) { twApp.push.removeCity(slot) } }, chosen = preview::savedChosen)
    }

    /** O06 of this app open: shown once (`showAlertInfoEvent` after the start); OK's post goes in the app's scope. */
    val alertIntro = object : AlertIntro {
        private var shown = false
        override fun due(): Boolean = !shown.also { shown = true }
        override fun answer(enable: Boolean) {
            answerAlertIntro(twApp.appState, enable) { twApp.appScope.launch(Dispatchers.IO) { twApp.push.postList() } }
        }
    }

    /** The start page's visit of this app open (S01, #2889). */
    val start: StartPage by lazy {
        // S01's add selects the place it saves, the user's choice: an unsaved place shown over S01 by a link gives way
        // (CODEX-3190-19).
        StartPage(StartFlow(twApp.appState, twApp.weather, twApp.geocode, twApp.location, ::languages, telemetry, cityUpdated,
            chosen = preview::savedChosen), viewModelScope)
    }

    /** `locationOn`: location services turned on while the app is open reload a selected current position. */
    private val locationSwitch = LocationSwitch(app) { session.reload(WeatherSession.Sender.LOCATION_ON) }
    private var locationTurnedOnWhileStopped = false

    /**
     * Foreground lifecycle (#3403): pauses the session refresh timer and unregisters [locationSwitch] while the activity
     * is stopped so background/Doze restrictions cannot trigger loads and trip `retry`. Returning to the foreground
     * re-arms the timer, re-registers [locationSwitch], and remembers if location turned on while stopped so
     * [reloadOnResume] reloads a selected current position once without duplicating `Sender.RESUME`.
     */
    fun setForeground(foreground: Boolean) {
        if (foreground) {
            session.setForeground(true)
            if (locationSwitch.register()) locationTurnedOnWhileStopped = true
            else if (!twApp.location.enabled()) locationTurnedOnWhileStopped = false
        } else {
            locationSwitch.unregister()
            session.setForeground(false)
        }
    }

    /** Runs the single resume reload: `LOCATION_ON` if location turned on while stopped on the current position, else gated `RESUME`. */
    fun reloadOnResume(resumeReload: Boolean, localeChanged: Boolean = false) {
        val locationTurnedOn = locationTurnedOnWhileStopped
        locationTurnedOnWhileStopped = false
        if (localeChanged) return
        if (locationTurnedOn && preview.current()?.let { s -> s.places.getOrNull(s.placeIndex)?.currentPosition } == true) {
            session.reload(WeatherSession.Sender.LOCATION_ON)
        } else if (resumeReload) {
            session.reload(WeatherSession.Sender.RESUME)
        }
    }

    // Every activation this screen's configuration sees also reaches App Open's process-level reader (#3258).
    val adConfig = RemoteBannerConfig(twApp.remoteConfigSource(), viewModelScope, twApp.appOpen.config::activated).apply { load() }

    /** The anchored banner of this app open (#3211): `tw_app_banner_enabled`, under the all-ads policy and its delay. */
    val ads = TwAds(viewModelScope, adConfig, twApp.analytics::track, SystemClock::elapsedRealtime)
    // The Ads SDK start is process-wide: App Open's owner learns it here.
    val consent = AdsConsent(twApp.adsPlatform(), BuildConfig.RELEASE_ADS, twApp.analytics::track, onReady = twApp.appOpen::sdkReady,
        onPrivacyFormChanged = twApp.appOpen::privacyFormChanged)

    /** This app open's identity for App Open's owner: the end of a presentation reaches its next activity (PR-3, PR-4). */
    val appOpenToken = Any()

    /**
     * App Open's presentation as this app open's shell sees it (#3297, CODEX-3348-21): only an ad its own activity
     * presented covers it. Created once, so the shell's registration is stable across recompositions and recreations.
     */
    val appOpenPresentation = twApp.appOpen.presentation(appOpenToken).also(ads::follow)

    /** The activity's resume reload around App Open: the weather resumes once per entry (PR-3). */
    val appOpenResume = AppOpenResume()

    /**
     * The selected place's first weather load has settled (App Open's cold window, AO-6..AO-6b): its weather is held, or
     * the load failed and its retry prompt shows; read from the repository and the session now.
     */
    fun weatherSettled(): Boolean {
        if (session.retry.value || session.positionRetry.value != null) return true
        val shown = preview.current() ?: return false
        val place = shown.places.getOrNull(shown.placeIndex) ?: return false
        return twApp.weather.weather.value.containsKey(WeatherRepository.key(place))
    }

    /** The settings pages' changes; a unit change posts the push list again in the app's scope (`Push.updateUnits`). */
    val settings = SettingsActions(twApp.appState, session) { twApp.appScope.launch(Dispatchers.IO) { twApp.push.updateUnits() } }

    private var requestLocale = AppLanguage.requestTag(languages())
    private val openLocale = twApp.applyDeviceLocale()

    /** A configuration change may recreate the Activity without reopening its retained ViewModel. */
    fun applyDeviceLocale(): Boolean {
        val tags = languages()
        val locale = AppLanguage.requestTag(tags)
        if (locale == requestLocale) return false
        requestLocale = locale
        viewModelScope.launch {
            if (!twApp.applyDeviceLocale().await()) return@launch
            if (requestLocale != locale) return@launch
            session.settingChanged()
            twApp.appScope.launch(Dispatchers.IO) { twApp.push.updateUnits() }
        }
        return true
    }

    /** The open nationwide and warning pages' requests, kept across configuration changes while a page is open. */
    val nation = NationLoads(twApp.nation, viewModelScope, { twApp.appState.current()?.units }, ::languages)

    private val entryPrompt = MutableStateFlow<WidgetPrompt?>(null)
    val widgetPrompt: StateFlow<WidgetPrompt?> = entryPrompt
    private var widgetChoice: WidgetTarget? = null

    private fun openWidget(index: Int, target: WidgetTarget) {
        session.beginWidgetEntry()
        links.openSaved(index, target.view, target.metric, replacePending = true)
    }

    fun chooseWidgetPlace(key: String?) {
        val prompt = entryPrompt.value as? WidgetPrompt.Choose
        val widget = widgetChoice
        entryPrompt.value = null
        widgetChoice = null
        val state = twApp.appState.current() ?: return
        if (key == null || prompt == null || key !in prompt.keys) return
        if (prompt.fromNotification) {
            val index = state.pushPlaces?.indexOfFirst { it.key == key } ?: return
            if (state.places.getOrNull(index)?.disable == false) openPush(index, state, null)
        } else if (widget != null) {
            WidgetTarget.uniqueIndex(state, key)?.let { openWidget(it, widget) }
        }
    }

    private fun openPush(index: Int, state: AppState, kind: PushEntry.Kind?) {
        session.beginWidgetEntry()
        val ordinary = if (state.settings.startupPage == "1") WeatherView.DAILY else WeatherView.HOURLY
        val metric = (kind as? PushEntry.Kind.Air)?.metric
        val warning = (kind as? PushEntry.Kind.Notice)?.selection(System.currentTimeMillis())?.let(RegionalEntry::Warning)
        links.openPush(index, if (metric != null) WeatherView.AIR else ordinary, metric, warning)
    }

    private suspend fun takeExternal(action: ExternalEntries.Action) {
        val target = action.target
        val initial = twApp.appState.state.first { it != null }!!
        val held = initial.startShows
        if (target is ExternalTarget.Public) {
            val route = LinkRoutes.of(target.target, initial, matchSaved = !held)
            if (route == null || held && route !is LinkRoute.Weather) {
                twApp.externalEntries.consume(action)
                return
            }
        } else {
            twApp.appState.state.first { it != null && !it.startShows }
        }
        val leave = alarms.leave()
        if (!twApp.externalEntries.consume(action) || !leave) return
        val state = twApp.appState.current() ?: return
        entryPrompt.value = null
        widgetChoice = null
        when (target) {
            is ExternalTarget.Public -> {
                session.beginWidgetEntry()
                links.open(target.target, replacePending = true)
            }
            is ExternalTarget.Push -> {
                val index = target.entry.index(state)
                if (index != null) openPush(index, state, target.entry.kind)
                else {
                    session.beginWidgetEntry()
                    val keys = state.pushPlaces.orEmpty().mapIndexedNotNull { i, row ->
                        row.key.takeIf { state.places.getOrNull(i)?.disable == false }
                    }
                    entryPrompt.value = if (keys.isEmpty()) WidgetPrompt.PushNoPlace
                        else WidgetPrompt.Choose(keys, fromNotification = true)
                }
            }
            is ExternalTarget.Widget -> when (val outcome = target.target.outcome(state, held)) {
                is WidgetOutcome.Open -> openWidget(outcome.index, target.target)
                is WidgetOutcome.Choose -> {
                    session.beginWidgetEntry()
                    widgetChoice = outcome.target
                    entryPrompt.value = WidgetPrompt.Choose(outcome.choices)
                }
                WidgetOutcome.NoPlace -> {
                    session.beginWidgetEntry()
                    entryPrompt.value = WidgetPrompt.NoPlace
                }
                WidgetOutcome.Stay -> {}
            }
        }
    }

    init {
        twApp.onOpened(openLocale)
        twApp.analytics.onOpened()
        // A consent change asks App Open's owner to read its gates again.
        viewModelScope.launch { consent.allowed.collect { twApp.appOpen.refresh() } }
        // `todayweather://N`: the place is selected and loads (`branchInit`, `reloadEvent 'deeplink'`), once the start page has closed.
        // An index from outside names saved places only: one past them is no place, never the unsaved one (CODEX-3190-3).
        viewModelScope.launch { twApp.entryLinks.deliver(twApp.appState.state, ready = { !it.startShows }) { session.openPlace(savedOnly(it)) } }
        viewModelScope.launch { twApp.externalEntries.entries.filterNotNull().collectLatest(::takeExternal) }
        loadPhotos()
        connectivity.registerDefaultNetworkCallback(online)
        viewModelScope.launch {
            openLocale.await()
            val state = twApp.appState.state.first { it != null && !it.startShows }!!
            // The cached weather first, as Cordova showed the saved cities while it loaded.
            state.places.getOrNull(state.placeIndex)?.let { twApp.weather.cached(it) }
            session.reload(WeatherSession.Sender.INIT)
        }
    }

    /** [index] when it names a saved place, else -1, which selects nothing and only loads (as an index past the list did). */
    private fun savedOnly(index: Double): Double = if (preview.isSaved(index)) index else -1.0

    private fun loadPhotos() {
        // The feed loads off the main thread; the places take their photos on it, where every other change of the
        // screens' state happens (CODEX-3190-1, -9).
        twApp.appScope.launch { if (twApp.photos.load() != null) withContext(Dispatchers.Main) { session.photosLoaded() } }
    }

    override fun onCleared() {
        connectivity.unregisterNetworkCallback(online)
        locationSwitch.unregister()
        ads.unfollow()
    }
}

private fun airPlaceKey(place: Place): String {
    val point = WeatherRepository.locationKey(place)
    return if (place.currentPosition) "current:$point" else point
}

private fun regionalPlaceID(key: String): String =
    MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }

private val regionalAirSaver = listSaver<RegionalEntry.Air?, String>(
    save = { air ->
        if (air == null) emptyList() else listOf(air.region.take(80), air.metric.take(16)) +
            (air.reading?.let { listOf(it.region.take(80), it.metric.take(16), it.value.take(80),
                it.observedAt.orEmpty().take(40), it.scope.orEmpty().take(40), it.city.take(80)) } ?: emptyList())
    },
    restore = { values ->
        if (values.size < 2) null else RegionalEntry.Air(values[0], values[1],
            if (values.size != 8) null else RegionalReading(values[2], values[3], values[4],
                values[5].ifEmpty { null }, values[6].ifEmpty { null }, values[7]))
    },
)

/**
 * What a recreated activity keeps of the warning selection (issue 2613, DR-11): the words it showed, cut to a bound as
 * before, and where it came from.
 * - A choice from the list keeps its key whole or not at all: a cut key could name another notice. The key is saved as
 *   `proven`: this build carries a key only when the whole answer proved which notice it is (S15). The build before saved
 *   the tapped section's key as `list` whether or not its answer had a twin of it, so that form restores without a key.
 * - A delivered notification keeps its reference and its known end, which is judged again after the restoration.
 * - The eight values of the build before this one, or an origin that cannot be read, restore as a choice without a key,
 *   which the page reads only until its next answer. Nothing is guessed from the words.
 */
internal val regionalWarningSaver = listSaver<WarningSelection?, String>(
    save = { notice ->
        if (notice == null) emptyList() else listOf(notice.card.heading.take(500), notice.section.title.take(500),
            notice.area.orEmpty().take(500), notice.status.name, notice.issuedAt.orEmpty().take(40),
            notice.card.note.toString(), notice.section.lines.take(12).joinToString("\u0001") { it.take(256) },
            notice.card.comment.take(12).joinToString("\u0001") { it.take(256) }) + savedOrigin(notice.origin)
    },
    restore = { values ->
        val status = WarningSelection.Status.entries.firstOrNull { it.name == values.getOrNull(3) }
        if (values.size < 8 || status == null) null else {
            val section = WarningSituation(values[1], values[6].split('\u0001').filter { it.isNotEmpty() })
            val card = WarningCard(values[0], null, listOf(section), values[5].toBoolean(), values[7].split('\u0001').filter { it.isNotEmpty() })
            WarningSelection(card, section, values[2].ifEmpty { null }, status, values[4].ifEmpty { null }, restoredOrigin(values.drop(8)))
        }
    },
)

/** The longest announcement, list of names and reference kept: the server's are far shorter. */
private const val SAVED_INSTANT = 64
private const val SAVED_NAMES = 16
private const val SAVED_NAME_CHARACTERS = 512
private const val SAVED_REFERENCE = 64

private fun savedOrigin(origin: WarningSelection.Origin): List<String> = when (origin) {
    WarningSelection.Origin.Summary -> listOf("summary")
    is WarningSelection.Origin.Notification ->
        if (origin.reference.isEmpty() || origin.reference.length > SAVED_REFERENCE) listOf("list")
        else listOf("notification", origin.reference, origin.end?.toString().orEmpty())
    is WarningSelection.Origin.List -> {
        val key = origin.key
        val names = when (val location = key?.location) {
            null -> emptyList()
            is WarningLocation.Name -> listOf(location.value)
            is WarningLocation.Names -> location.values
        }
        if (key == null || key.source.announcement.length > SAVED_INSTANT || names.size > SAVED_NAMES ||
            names.sumOf { it.length } > SAVED_NAME_CHARACTERS) listOf("list")
        else with(key.source) { listOf("proven", type.toString(), announcement, weather.toString(), level.toString()) } +
            when (key.location) { null -> ""; is WarningLocation.Name -> "name"; is WarningLocation.Names -> "names" } + names
    }
}

private fun restoredOrigin(values: List<String>): WarningSelection.Origin {
    val none = WarningSelection.Origin.List(null)
    return when (values.firstOrNull()) {
        "summary" -> if (values.size == 1) WarningSelection.Origin.Summary else none
        "notification" -> {
            if (values.size != 3 || values[1].isEmpty()) return none
            val end = if (values[2].isEmpty()) null else values[2].toLongOrNull() ?: return none
            WarningSelection.Origin.Notification(values[1], end)
        }
        "proven" -> {
            if (values.size < 6) return none
            val type = values[1].toIntOrNull() ?: return none
            val weather = values[3].toIntOrNull() ?: return none
            val level = values[4].toIntOrNull() ?: return none
            val names = values.drop(6)
            val location = when (values[5]) {
                "" -> if (names.isEmpty()) null else return none
                "name" -> WarningLocation.Name(names.singleOrNull() ?: return none)
                "names" -> if (names.isEmpty()) return none else WarningLocation.Names(names)
                else -> return none
            }
            WarningSelection.Origin.List(WarningKey(WarningSource(type, values[2], weather, level), location))
        }
        else -> none
    }
}

/** The Cordova state name of a page over the tabs (`screen_view`). */
private fun screenName(route: String): String = when {
    AlarmRoutes.known(route) -> AlarmRoutes.SCREEN
    route == SettingsRoutes.UNITS -> "units"
    SettingsRoutes.known(route) -> "setting-radio"
    else -> route // the nationwide and warning pages are named as their states
}

/** The device's local calendar date as a number in date order, as App Open's allowance keys it. */
internal fun localDate(): Long {
    val calendar = GregorianCalendar()
    return calendar.get(Calendar.YEAR) * 1000L + calendar.get(Calendar.DAY_OF_YEAR)
}

/**
 * Runs [MainActivity.onResume]'s steps in invariant order:
 * 1. [refreshAdEligibility] updates consent/policy gates before any App Open decision.
 * 2. Inside [resumeBannerAdsAfter] (`TwAds.resumeAfter`, CODEX-3375-1, -5):
 *    - [applyDeviceLocale], [resumeAppOpenReload] (attaching the presenter and applying any missed presentation end,
 *      PR-3), [reloadOnResume] and [markResumed] run before [enterAppOpen].
 *    - [enterAppOpen] presents a ready App Open ad synchronously (PR-2) BEFORE [resumeBannerView] (`AdView.resume()`
 *      WebView/GMS IPC) and BEFORE [recordWidgetVisit] (`WidgetAccess.mainAppOpened` SharedPreferences + 4×
 *      `AppWidgetManager` Binder IPCs), while holding the banner before `TwAds.setResumed(true)` evaluates.
 *    - [attachInAppReview] runs after [enterAppOpen] so an active App Open presentation suppresses review (#3416).
 *    - [resumeBannerView] runs before `TwAds.setResumed(true)` so any new banner request in this resume occurs only
 *      after the view resumed (CODEX-3375-1).
 * 3. [recordWidgetVisit] records the foreground visit and schedules widget refresh after App Open and banner resume.
 */
internal fun resumeMainOrder(
    refreshAdEligibility: () -> Unit,
    resumeBannerAdsAfter: (() -> Unit) -> Unit,
    applyDeviceLocale: () -> Boolean,
    resumeAppOpenReload: () -> Boolean,
    reloadOnResume: (Boolean, Boolean) -> Unit,
    markResumed: () -> Unit,
    enterAppOpen: () -> Unit,
    attachInAppReview: () -> Unit,
    resumeBannerView: () -> Unit,
    recordWidgetVisit: () -> Unit,
) {
    refreshAdEligibility()
    resumeBannerAdsAfter {
        val localeChanged = applyDeviceLocale()
        val resumeReload = resumeAppOpenReload()
        reloadOnResume(resumeReload, localeChanged)
        markResumed()
        enterAppOpen()
        attachInAppReview()
        resumeBannerView()
    }
    recordWidgetVisit()
}

/** Raw device locales for weather and geocode requests. */
internal fun languages(): List<String> = AppLocale.systemTags()

/** O06 of an app open: [due] once, then its answer (OK enables the migrated alerts). */
interface AlertIntro {
    fun due(): Boolean
    fun answer(enable: Boolean)
}

/**
 * Reports the user's scrolls inside [content] to [onInteraction] (PR-1, E-8, #3258): touch, mouse, keyboard and accessibility
 * scrolls all reach the scrollables' nested scroll as user input, while no touch need reach the activity.
 */
@Composable
fun DeliberateInteractions(onInteraction: () -> Unit, content: @Composable () -> Unit) {
    val report by rememberUpdatedState(onInteraction)
    val connection = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available != Offset.Zero) report()
                return Offset.Zero
            }
        }
    }
    // A key the user presses on a keyboard or a remote, seen before any element handles it (CODEX-3348-5, -10).
    Box(Modifier.nestedScroll(connection).onPreviewKeyEvent { event ->
        val key = event.nativeKeyEvent
        if (key.action == KeyEvent.ACTION_DOWN && isContentKey(key.keyCode)) report()
        false
    }, propagateMinConstraints = true) { content() }
}

/**
 * Whether [keyCode] is a key of the app's content (CODEX-3348-10): every key but those that act outside it, by an
 * explicit list that does not rely on `KeyEvent.isSystem` (false for some media keys): media and headset keys, volume,
 * mute, the device's and a set-top box's or receiver's power, sleep and wake, brightness, camera and focus, calls,
 * assistants, notifications, home, recent apps and app switch.
 */
internal fun isContentKey(keyCode: Int): Boolean = keyCode !in NON_CONTENT_KEYS

private val NON_CONTENT_KEYS = setOf(
    KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP,
    KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_PREVIOUS, KeyEvent.KEYCODE_MEDIA_REWIND,
    KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_RECORD, KeyEvent.KEYCODE_MEDIA_EJECT,
    KeyEvent.KEYCODE_MEDIA_CLOSE, KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK, KeyEvent.KEYCODE_MEDIA_TOP_MENU,
    KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD, KeyEvent.KEYCODE_MEDIA_STEP_FORWARD,
    KeyEvent.KEYCODE_MEDIA_STEP_BACKWARD, KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MUTE, KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN,
    KeyEvent.KEYCODE_VOLUME_MUTE, KeyEvent.KEYCODE_POWER, KeyEvent.KEYCODE_SLEEP, KeyEvent.KEYCODE_WAKEUP,
    KeyEvent.KEYCODE_SOFT_SLEEP, KeyEvent.KEYCODE_BRIGHTNESS_UP, KeyEvent.KEYCODE_BRIGHTNESS_DOWN, KeyEvent.KEYCODE_CAMERA,
    KeyEvent.KEYCODE_FOCUS, KeyEvent.KEYCODE_CALL, KeyEvent.KEYCODE_ENDCALL, KeyEvent.KEYCODE_ASSIST,
    KeyEvent.KEYCODE_VOICE_ASSIST, KeyEvent.KEYCODE_NOTIFICATION, KeyEvent.KEYCODE_HOME, KeyEvent.KEYCODE_APP_SWITCH,
    KeyEvent.KEYCODE_MUSIC, KeyEvent.KEYCODE_TV_POWER, KeyEvent.KEYCODE_STB_POWER, KeyEvent.KEYCODE_AVR_POWER,
    KeyEvent.KEYCODE_RECENT_APPS, KeyEvent.KEYCODE_ALL_APPS, KeyEvent.KEYCODE_SYSRQ,
    KeyEvent.KEYCODE_SYSTEM_NAVIGATION_UP, KeyEvent.KEYCODE_SYSTEM_NAVIGATION_DOWN,
    KeyEvent.KEYCODE_SYSTEM_NAVIGATION_LEFT, KeyEvent.KEYCODE_SYSTEM_NAVIGATION_RIGHT,
)

/**
 * Reports every click an accessibility service performs in the views under [root] to [onAction] (PR-1, E-8, CODEX-3348-5):
 * the view (Compose's node provider for its nodes) reports the click it performed as a clicked event, which passes
 * [root] on its way to the window. Such an action makes no touch and no key event in the activity.
 */
fun observeAccessibilityActions(root: android.view.ViewGroup, onAction: () -> Unit) {
    root.accessibilityDelegate = object : android.view.View.AccessibilityDelegate() {
        override fun onRequestSendAccessibilityEvent(host: android.view.ViewGroup, child: android.view.View,
            event: android.view.accessibility.AccessibilityEvent): Boolean {
            when (event.eventType) {
                android.view.accessibility.AccessibilityEvent.TYPE_VIEW_CLICKED -> onAction()
            }
            return super.onRequestSendAccessibilityEvent(host, child, event)
        }
    }
}
