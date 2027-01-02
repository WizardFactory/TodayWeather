import Foundation
import Network
import os
import SwiftUI
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
import WidgetKit

/// An event that opens the app or brings it forward (IN-07, #2956). Each waits in `AppLaunch.entries` until the
/// Cordova migration has finished, then is handled in arrival order.
enum EntryEvent: Equatable, Sendable {
    /// The process started (a cold start).
    case launch
    /// The app came back to the foreground (a warm start, Cordova's `resume`).
    case resume
    /// An explicit OS notification open.
    case push(PushEntry)
    /// A URL that opened the app, including the configured weather widget's saved place.
    case link(URL)
}

/// The app's state and launch for the UI (IN-07): the single `AppStateHolder` (from the end of the migration on), the
/// queue of entry events, the shell's language and region, and the weather photo feed. `AppStartup` (IN-03) runs the
/// migration and calls `migrationFinished`; until then the launch screen stays and every entry event waits.
@MainActor
@Observable
final class AppLaunch {
    static let shared = AppLaunch(store: AppLaunch.standardStore(), environment: .system, handBack: AppHandBack.writer, sharesWidgets: true,
                                  watchSync: WatchPhoneSync.live())

    /// The single owner of the app state for the UI; its `state` is nil until the migration has finished.
    let holder: AppStateHolder
    @ObservationIgnored let entries = EntryQueue<EntryEvent>()
    /// The language and region of the shell, from the system languages as the Cordova app chose them.
    private(set) var locale: ShellLocale
    /// The photo theme's feed (IN-08 shows the photos).
    @ObservationIgnored let photos: WeatherPhotoFeed
    /// The feed once loaded, for the weather pages (`window.weatherPhotos`).
    @ObservationIgnored private(set) var loadedPhotos: WeatherPhotos?
    /// The weather of the places (IN-08): requests to the legacy server (Info.plist `TWServerURL`, the private build
    /// input `TW_SERVER_URL`; without it nothing is requested), cached in `Library/Caches/weather`.
    @ObservationIgnored let repository: WeatherRepository
    /// The weather pages S03 and S04 (IN-08), created with the shell.
    private(set) var weather: WeatherScreens?
    /// The settings pages S07 and S08 and the menu's hand-offs (IN-12), created with the shell.
    private(set) var settings: SettingsScreens?
    /// The saved places S02 (IN-11), created with the shell.
    private(set) var places: PlacesScreens?
    /// The nationwide pages S10 and S11 and the warnings S12 (IN-13), created with the shell.
    private(set) var nation: NationScreens?
    /// S09, O06 and the notification taps (IN-14), created with the shell.
    private(set) var alarms: AlarmsScreens?
    /// S01 while the start gate holds (IN-10), created with the shell; nil once it closed.
    private(set) var startPage: StartPage?
    @ObservationIgnored private let towns = BundledTownLoader()
    /// The device's location (IN-10), created with the shell.
    @ObservationIgnored private(set) var location: (any AppLocation)?
    /// O02 and O03's position variants over the weather pages (IN-10).
    @ObservationIgnored private var positionPopups: CurrentPositionPopups?
    /// Creates the device's location: CoreLocation in the app, a double in tests.
    @ObservationIgnored private let makeLocation: @MainActor () -> any AppLocation
    /// Google's place predictions for S01 (the private `TW_PLACES_API_KEY_IOS`); nil without the key.
    @ObservationIgnored private let makePlaceSearch: @MainActor () -> (any PlaceSearch)?
    /// The shell, created with the state; nil until the migration has finished.
    private(set) var shell: ShellModel?
    /// The place shown without being saved (#3180, #3097): the weather pages read the state through it; S02, push, the
    /// widgets and the store read the holder. Created with the shell.
    private(set) var unsaved: UnsavedPlaces?
    /// `link.todayweather.ai` links and S02's chosen results over `unsaved` (#3097), created with the shell.
    @ObservationIgnored private(set) var linkOpener: LinkOpener?
    /// A place link showed the tabs over S01 without closing it; the star closes it (specs/deeplink.md §6.2.3).
    @ObservationIgnored private var pendingRegionalEntry: RegionalEntry?
    /// The newest widget tap while S01 shows (#3487); after S01 it opens only its own place.
    @ObservationIgnored private var pendingWidgetLink: WidgetSharing.Link?
    @ObservationIgnored private var pendingPush: PushEntry?
    @ObservationIgnored private var consumedPush: [String] = []
    @ObservationIgnored private var pushPrompt: UUID?
    @ObservationIgnored private var acceptingRestoredEntries = false
    @ObservationIgnored private var restoredEntry: EntryEvent?
    /// The popup owned by a stale widget tap (#3487). A place choice also carries the requested forecast tab.
    @ObservationIgnored private var widgetPrompt: (id: UUID, choiceTab: ShellTab?)?
    @ObservationIgnored private(set) var widgetChoiceRows: [WidgetPlaceChoice.Row] = []
    @ObservationIgnored private var startBypassed = false
    @ObservationIgnored private let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "launch")
    @ObservationIgnored private var network: NWPathMonitor?
    @ObservationIgnored private var online = true
    /// Connects the screens to a new shell (its hooks: refresh, menu rows, entry events) before the held entry events
    /// are handled. IN-08 and later set it.
    @ObservationIgnored var onShell: (ShellModel) -> Void = { _ in }
    /// At cold start the queued widget or notification can replace the configured default before a tab is visible.
    @ObservationIgnored var onInitialScreen: (ShellModel) -> Void = { _ in }

    /// What the process reads from the system: the preferred languages and the photo feed's URL (Info.plist
    /// `TWWeatherPhotosURL`, the private build input `TW_WEATHER_PHOTOS_URL`).
    struct Environment {
        var preferredLanguages: [String]
        var photosURL: URL?
        var version: String
        /// The legacy server (Cordova `clientConfig.serverUrl`); nil without the private input.
        var serverURL: String? = nil
        /// The feedback address (Cordova `clientConfig.mailTo`, Info.plist `TWMailTo`); empty without the private input.
        var mailTo: String = ""
        var deviceRegion: String? = nil
        var followsSystemLocale = false

        static var system: Environment {
            let info = Bundle.main.infoDictionary ?? [:]
            let photos = (info["TWWeatherPhotosURL"] as? String).flatMap { $0.isEmpty ? nil : URL(string: $0) }
            let server = (info["TWServerURL"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            return Environment(preferredLanguages: Locale.preferredLanguages, photosURL: photos,
                               version: info["CFBundleShortVersionString"] as? String ?? "", serverURL: server,
                               mailTo: info["TWMailTo"] as? String ?? "",
                               deviceRegion: Locale.autoupdatingCurrent.region?.identifier, followsSystemLocale: true)
        }
    }

    @ObservationIgnored let environment: Environment
    @ObservationIgnored private let weatherHTTP: any WeatherHTTP
    /// The optional Watch catalog sender (#3339); nil unless the app shares widgets, so tests and UI tests
    /// run without WatchConnectivity.
    @ObservationIgnored private let watchSync: WatchPhoneSync?

    /// The page over the tabs in the shell's page slot: S09 (IN-14), a nationwide page (IN-13) or a settings page (IN-12);
    /// nil while none shows. The nationwide and settings pages open from the menu, which the page then covers, and S09
    /// from the tabs' bells, so one shows at a time.
    var pageView: ((ShellInsets) -> AnyView?)? {
        guard alarms != nil || nation != nil || settings != nil else { return nil }
        return { [weak self] insets in
            guard let self else { return nil }
            return alarms?.pageView(insets) ?? nation?.pageView(insets) ?? settings?.pageView(insets)
        }
    }

    /// App Open (#3260, E-7): first-use setup has finished, as the start gate reads it from the saved state
    /// (`startVersion`); nil before the migration. A place link that shows the tabs over S01 without saving
    /// (`startBypassed`) has not finished it (CODEX-3267-5).
    var setupDone: Bool? {
        guard let state = holder.state else { return nil }
        return !StartGate.shows(state.cordovaExtras["startVersion"])
    }

    /// App Open's cold-launch window (#3260, AO-6 … AO-6b): the selected place's first weather load has settled, its
    /// weather held (cached or fetched, read by the pages before they draw it) or its retry prompt open.
    var weatherSettled: Bool {
        guard let session = weather?.session else { return false }
        if session.retry || session.positionRetry != nil { return true }
        guard let place = session.selected else { return false }
        return session.repository.weather[WeatherRepository.key(place)] != nil
    }

    /// The Cordova state of the page over the tabs (`screen_view`): `setting-push`, `nation`, `nation-air`, `kma-special`,
    /// `units` or `setting-radio`; nil while the tabs show.
    var pageScreen: String? {
        // S09 (IN-14) is the Cordova state `setting-push`.
        if alarms?.page != nil { return "setting-push" }
        return nation?.screenName ?? settings?.top.map(SettingsScreens.screenName)
    }

    /// `handBack` (IN-17) gets the state the migration produced and every state saved after it; nil writes no hand-back.
    /// `watchSync` sends the saved places and units to a paired Watch, only while `sharesWidgets` is set.
    init(store: any AppStateSaving, environment: Environment, handBack: HandBackWriter? = nil, sharesWidgets: Bool = false,
         watchSync: WatchPhoneSync? = nil, http: any HTTPGetting = URLSessionGet(),
         weatherHTTP: any WeatherHTTP = URLSessionGet(), weatherCache: URL? = AppLaunch.weatherCache(),
         location: @escaping @MainActor () -> any AppLocation = { CoreLocationAccess() },
         placeSearch: @escaping @MainActor () -> (any PlaceSearch)? = { GooglePlaceSearch(key: GooglePlaceSearch.bundleKey) }) {
        let base = environment.serverURL
        let watchSync = sharesWidgets ? watchSync : nil
        var onSaved: (@Sendable (AppState) -> Void)?
        if handBack != nil || sharesWidgets {
            onSaved = { state in
                handBack?.write(state)
                if sharesWidgets {
                    WidgetSharing.publish(state, base: base)
                    watchSync?.publish(state)
                }
            }
        }
        holder = AppStateHolder(store: store, onSaved: onSaved)
        self.environment = environment
        self.weatherHTTP = weatherHTTP
        self.watchSync = watchSync
        makeLocation = location
        makePlaceSearch = placeSearch
        locale = ShellLocale(preferredLanguages: environment.preferredLanguages, region: environment.deviceRegion)
        photos = WeatherPhotoFeed(url: environment.photosURL, http: http)
        // `weather_fetch` and `weather_load` go to the usage analytics (IN-15; sent only while the user opted in).
        repository = WeatherRepository(baseURL: environment.serverURL, cacheDirectory: weatherCache, http: weatherHTTP,
                                       telemetry: AppLaunch.weatherTelemetry)
        if sharesWidgets { repository.onLoaded = WidgetSharing.received }
        // The process started: the first entry event, before any notification tap or link of this launch.
        entries.submit(.launch)
    }

    /// The weather path's analytics events, through `Monetization.track` (its schema and the opt-in decide what is sent).
    static let weatherTelemetry: WeatherTelemetry = { name, params in Monetization.shared.track(name, params) }

    /// The state file of the app (`AppStateStore.standard()`, the file the migration wrote).
    private static func standardStore() -> AppStateStore {
        if let store = try? AppStateStore.standard() { return store }
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return AppStateStore(url: support.appendingPathComponent("TodayWeather/app_state.json"))
    }

    /// The migration has finished with `state`: the holder takes it over, the shell opens (S01 or the startup page's
    /// tab) and the entry events held so far are handled in order. Later calls change nothing.
    func migrationFinished(_ migrated: AppState) {
        guard shell == nil else { return }
        var state = migrated
        state.restorePushPlaces()
        holder.load(state)
        var current = state
        current.updateAutomaticUnits(region: locale.unitRegion)
        if current != migrated { holder.change { $0.units = current.units } }
        // The Watch catalog of the migrated state (the holder's `onSaved` sends later saves).
        watchSync?.publish(current)
        let shell = ShellModel(holder: holder, locale: locale, version: environment.version)
        self.shell = shell
        // IN-10: the current position's lookup on the weather pages, `locationOn` reloading it.
        let location = makeLocation()
        self.location = location
        let unsaved = UnsavedPlaces(holder: holder)
        self.unsaved = unsaved
        shell.shownState = { [weak unsaved] in unsaved?.state }
        let session = WeatherSession(repository: repository, holder: unsaved, acceptLanguage: { [weak self] in self?.locale.acceptLanguage ?? NativeLocale.system.acceptLanguage },
                                     photos: { [weak self] in self?.loadedPhotos }, loadPhotos: { [weak self] in self?.loadPhotos() },
                                     telemetry: AppLaunch.weatherTelemetry, location: location)
        location.onLocationOn = { [weak session] in session?.reload(.locationOn) }
        let weather = WeatherScreens(session: session, shell: shell, screenSize: Self.screenSize())
        self.weather = weather
        let opener = LinkOpener(unsaved: unsaved, openPlace: { [weak session] in session?.openPlace($0, sender: .deeplink) },
                                reload: { [weak session] in session?.reload(.deeplink) },
                                unblock: { [weak session] in
                                    // An open O03 (weather or position) stops every reload (CODEX-3195-3).
                                    session?.closeRetry()
                                    session?.closePositionRetry()
                                })
        linkOpener = opener
        weather.isUnsaved = { [weak unsaved] in unsaved?.isSelected($0) ?? false }
        weather.onStar = { [weak self] in self?.star() }
        weather.onSearch = { [weak self] tab in self?.places?.openSearch(from: tab) }
        positionPopups = CurrentPositionPopups(session: session, shell: shell)
        positionPopups?.onCancelRetry = { [weak weather] in weather?.regional.airRetryDismissed() }
        places = makePlaces(shell, session: session, location: location, unsaved: unsaved)
        places?.onOpenPlace = { [weak opener] in opener?.show($0) }
        if case .start = shell.screen { startPage = makeStartPage(shell, location: location) }
        // A unit change posts the push list again through IN-04's registration (`AppPushUnits`).
        let mail = FeedbackMail(to: environment.mailTo, version: environment.version,
                                deviceId: { ((try? DeviceIdentity.deviceId()) ?? nil) ?? "undefined" }, userAgent: WebViewUserAgent())
        settings = SettingsScreens(shell: shell, actions: SettingsActions(holder: holder, session: session, push: AppPushUnits()),
                                   opener: SystemURLOpener(), mail: mail)
        // IN-13: the nationwide pages' rows; the rows it does not handle go on to the settings' hook.
        nation = NationScreens(shell: shell, source: NationSource(baseURL: environment.serverURL, http: weatherHTTP))
        nation?.now = { [weak weather] in weather?.session.now ?? Date() }
        nation?.onRegionalEntry = { [weak self] in self?.openRegional($0) }
        weather.onWarningSummary = { [weak self] area in self?.nation?.open(.warnings, warningArea: area) }
        let alarms = makeAlarms(shell, weather: weather)
        self.alarms = alarms
        shell.onEntry = { [weak weather] event in weather?.handle(event) }
        onShell(shell)
        entries.open { [weak self] event in self?.handle(event) }
        acceptingRestoredEntries = true
        if let entry = restoredEntry {
            restoredEntry = nil
            handle(entry)
        } else {
            resumeRegionalEntry()
        }
        onInitialScreen(shell)
        // O06, 500 ms after the app opened over the tabs (`showAlertInfoEvent`); after S01 when it opened there.
        alarms.scheduleIntro()
    }

    /// S09 for a new shell (IN-14): the bells of the weather pages (the selected place) and of S02 (the row's place) open a
    /// visit; a save posts through IN-04's push service; the return starts the tabs' pages anew (`cache: false`).
    private func makeAlarms(_ shell: ShellModel, weather: WeatherScreens) -> AlarmsScreens {
        let holder = self.holder
        // S09 opened for a saved place selects it, the user's choice: an unsaved place gives way (CODEX-3190-15).
        let unsaved = self.unsaved
        let alarms = AlarmsScreens(shell: shell, makePage: {
            AlarmPage(holder: holder, notifications: UserNotificationAccess(available: FirebasePush.configured),
                      post: { index in AppStartup.shared.push?.postPlace(index) },
                      openSettings: { if let url = URL(string: UIApplication.openSettingsURLString) { HandOff.open(url) } },
                      retryRemoval: { slot in AppStartup.shared.push?.removeCity(slot) },
                      chosen: { [weak unsaved] in unsaved?.savedChosen() })
        }, postList: { AppStartup.shared.push?.postList() })
        weather.onBell = { [weak alarms, weak holder] in alarms?.open(fav: holder?.state?.placeIndex) }
        places?.onBell = { [weak alarms] index in alarms?.open(fav: index) }
        alarms.onClosed = { [weak self] in
            self?.places?.reopen()
            self?.weather?.reopen()
        }
        return alarms
    }

    /// The process's UI started: the photo feed loads when the app opens and when a network comes back
    /// (`loadCities` and the `online` listener of app.js). A second call does nothing.
    func start() {
        guard network == nil else { return }
        loadPhotos()
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { path in
            let satisfied = path.status == .satisfied
            Task { @MainActor [weak self] in self?.networkChanged(satisfied: satisfied) }
        }
        monitor.start(queue: DispatchQueue(label: "net.wizardfactory.todayweather.network"))
        network = monitor
    }

    private func networkChanged(satisfied: Bool) {
        if satisfied && !online { loadPhotos() }
        online = satisfied
        weather?.regional.connectionChanged(online: satisfied)
    }

    func loadPhotos() {
        let feed = photos
        Task { [weak self] in
            guard let loaded = await feed.load(), let self, loadedPhotos == nil else { return }
            loadedPhotos = loaded
            // `loadWeatherPhotos`: places without a photo get one; the photo theme's page takes the selected one's.
            weather?.session.photosLoaded()
        }
    }

    /// The weather cache, `Library/Caches/weather` (the Cordova app kept the weather with the city).
    nonisolated static func weatherCache() -> URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("weather")
    }

    /// `screen.width` and `screen.height` of the WebView: the screen in points, portrait.
    static func screenSize() -> CGSize {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let size = scene?.screen.bounds.size ?? CGSize(width: 393, height: 852)
        return CGSize(width: min(size.width, size.height), height: max(size.width, size.height))
    }

    private func handle(_ event: EntryEvent) {
        switch event {
        case .push(let entry):
            if !acceptingRestoredEntries { restoredEntry = event; return }
            guard !consumedPush.contains(entry.receipt) else { return }
            consumedPush.append(entry.receipt)
            if consumedPush.count > 128 { consumedPush.removeFirst() }
            pendingRegionalEntry = nil
            pendingWidgetLink = nil
            openPush(entry)
        case .link(let url):
            if let link = WidgetSharing.Link(url) {
                if !acceptingRestoredEntries {
                    if link.placeID == nil {
                        if case .push = restoredEntry { return }
                        if case .link(let previous) = restoredEntry, WidgetSharing.Link(previous)?.placeID != nil { return }
                    }
                    restoredEntry = event
                    return
                }
                if link.placeID == nil, pendingPush != nil { return }
                pendingRegionalEntry = nil
                pendingPush = nil
                alarms?.afterLeavingForEntry { [weak self] in self?.openWidget(link) }
            } else if url.scheme?.lowercased() == "https", let target = DeepLink.parse(url.absoluteString) {
                guard canOpenPublicLink(target) else { return }
                if !acceptingRestoredEntries { restoredEntry = event; return }
                alarms?.afterLeavingForEntry { [weak self] in self?.openLink(target) }
            } else {
                shell?.handle(event)
            }
        case .launch, .resume:
            // `checkLocationMode` on each return to the foreground (app.js `resume`), IN-10.
            if event == .resume {
                refreshSystemLocale()
                location?.check()
                nation?.resumed()
            }
            shell?.handle(event)
        }
    }

    private func openPush(_ entry: PushEntry) {
        guard let state = holder.state, shell != nil else { return }
        if StartGate.shows(state.cordovaExtras["startVersion"]) {
            pendingPush = entry
            return
        }
        alarms?.afterLeavingForEntry { [weak self] in
            guard let self, let newest = holder.state else { return }
            closeForLink()
            weather?.session.beginWidgetEntry()
            if let index = entry.index(in: newest) {
                showPushedPlace(index, kind: entry.kind)
            } else {
                showPushChoice(newest)
            }
        }
    }

    private func showPushedPlace(_ index: Int, kind: PushEntry.Kind?) {
        guard let weather, let shell, let state = holder.state else { return }
        let ordinary = StartupPage.tab(state.settings.startupPage) == .dailyforecast ? ShellTab.dailyforecast : .forecast
        weather.session.openPlace(index, sender: .push)
        switch kind {
        case .air(let metric):
            weather.openLinkTab(.air, pollutant: metric, regional: true)
        case .warning(let notice):
            weather.openLinkTab(ordinary, pollutant: nil)
            nation?.showWarning(notice.selection(now: weather.session.now))
        default:
            weather.openLinkTab(ordinary, pollutant: nil)
        }
        shell.closeMenu()
    }

    private func showPushChoice(_ state: AppState) {
        guard let shell, let identities = state.pushPlaces else { return }
        let catalog = Catalog(code: locale.catalog)
        let texts = PushEntryTexts.of(locale.catalog)
        let title = LinkTexts.of(locale.catalog).widgetTitle
        let note = texts.placeGone
        let labels = PlaceRows.Texts(current: catalog("LOC_CURRENT"), location: catalog("LOC_LOCATION"))
        let rows = state.places.indices.filter { !state.places[$0].disable && identities.indices.contains($0) }.map { index in
            let place = state.places[index]
            return WidgetPlaceChoice.Row(id: identities[index].key, label: PlaceRows.label(
                name: place.name, address: place.address, currentPosition: place.currentPosition,
                language: locale.webLanguage, texts: labels).joined(separator: ","))
        }
        var popup: Popup
        if rows.isEmpty {
            shell.select(.search)
            let guidance = texts.noPlace
            popup = Popup(title: title, lines: [guidance], buttons: [.init(text: catalog("LOC_OK")) { [weak self] in
                self?.pushPrompt = nil
            }])
        } else {
            popup = Popup(title: title, lines: [note], buttons: [])
            popup.custom = AnyView(WidgetPlaceChoice(title: title, note: note, rows: rows, close: catalog("LOC_CLOSE")) { [weak self] key in
                guard let self, pushPrompt != nil else { return }
                closeEntryPrompts()
                guard let key, let current = holder.state,
                      let index = current.pushPlaces?.firstIndex(where: { $0.key == key }),
                      current.places.indices.contains(index), !current.places[index].disable else { return }
                showPushedPlace(index, kind: nil)
            })
        }
        pushPrompt = popup.id
        shell.showFirst(popup)
    }

    private func resumePush() {
        guard let entry = pendingPush else { return }
        pendingPush = nil
        openPush(entry)
    }

    /// A widget's tap (IN-16, #3487): the place is named by its id now, so a reorder, delete or add since the widget
    /// drew cannot open another place. It opens on the forecast its link asks for, else Hourly. A gone place offers the
    /// enabled saved places to choose from; with none enabled Locations opens with a note. While S01 shows the newest
    /// tap waits, and after S01 it opens only its own place.
    private func openWidget(_ link: WidgetSharing.Link, heldThroughStart: Bool = false) {
        guard let shell, let weather, let state = holder.state else { return }
        // S01, also behind the tabs a place link showed over it, holds the newest tap; one without a place does not replace
        // one with a place (as on Android).
        guard case .tab = shell.screen, !StartGate.shows(state.cordovaExtras["startVersion"]) else {
            if link.placeID != nil || pendingWidgetLink == nil { pendingWidgetLink = link }
            return
        }
        closeEntryPrompts()
        let tab: ShellTab = link.view == .daily ? .dailyforecast : .forecast
        guard let id = link.placeID else {
            // A widget without a place: the tabs on Hourly with a load, as before (IN-16).
            guard !heldThroughStart else { return }
            closeForLink()
            shell.select(.forecast)
            weather.session.reload(.deeplink)
            return
        }
        if let index = WidgetSharing.index(of: id, in: state) {
            openWidgetPlace(index, tab: tab)
            return
        }
        guard !heldThroughStart else { return }
        let choices = state.places.indices.filter { WidgetSharing.index(of: WidgetSharing.id(state.places[$0]), in: state) == $0 }
        let catalog = Catalog(code: locale.catalog)
        let texts = LinkTexts.of(locale.catalog)
        // The prompt owns the screen: the retry confirmations close and earlier loads stay silent.
        weather.session.beginWidgetEntry()
        guard !choices.isEmpty else {
            closeForLink()
            shell.select(.search)
            let popup = Popup(title: "TodayWeather", lines: [texts.widgetNoPlace(catalog(ShellTab.search.textKey))],
                              buttons: [Popup.Button(text: catalog("LOC_OK"), style: .positive) { [weak self] in
                                  self?.widgetPrompt = nil
                              }])
            showWidgetPrompt(popup)
            return
        }
        let labels = PlaceRows.Texts(current: catalog("LOC_CURRENT"), location: catalog("LOC_LOCATION"))
        let rows = choices.map { index in
            let place = state.places[index]
            return WidgetPlaceChoice.Row(id: WidgetSharing.id(place), label: PlaceRows.label(
                name: place.name, address: place.address, currentPosition: place.currentPosition,
                language: locale.webLanguage, texts: labels).joined(separator: ","))
        }
        var popup = Popup(title: texts.widgetTitle, lines: [texts.widgetPlaceGone], buttons: [])
        popup.custom = AnyView(WidgetPlaceChoice(title: texts.widgetTitle, note: texts.widgetPlaceGone, rows: rows,
                                                 close: catalog("LOC_CLOSE")) { [weak self] in self?.chooseWidgetPlace($0) })
        widgetChoiceRows = rows
        showWidgetPrompt(popup, choiceTab: tab)
    }

    /// The place chosen for a widget tap whose place is gone, by its id at the choice (one deleted while the choice
    /// showed opens nothing); nil closes the choice. Nothing is saved or turned on.
    func chooseWidgetPlace(_ id: String?) {
        guard let tab = widgetPrompt?.choiceTab else { return }
        closeWidgetPrompt()
        guard let id, let state = holder.state, let index = WidgetSharing.index(of: id, in: state) else { return }
        openWidgetPlace(index, tab: tab)
    }

    private func showWidgetPrompt(_ popup: Popup, choiceTab: ShellTab? = nil) {
        widgetPrompt = (popup.id, choiceTab)
        shell?.showFirst(popup)
    }

    private func closeWidgetPrompt() {
        if let widgetPrompt { shell?.dismiss(widgetPrompt.id) }
        widgetPrompt = nil
        widgetChoiceRows = []
    }

    /// A widget's saved place opens on `tab` as a saved place's link does: what covers the tabs closes and an open
    /// retry confirmation no longer stops its load.
    private func openWidgetPlace(_ index: Int, tab: ShellTab) {
        guard let weather else { return }
        closeForLink()
        weather.session.beginWidgetEntry()
        weather.openLinkTab(tab, pollutant: nil)
        weather.session.openPlace(index)
    }

    private func resumeWidgetLink() {
        guard let link = pendingWidgetLink else { return }
        pendingWidgetLink = nil
        openWidget(link, heldThroughStart: true)
    }

    func refreshSystemLocale() {
        guard environment.followsSystemLocale else { return }
        setDeviceLocale(ShellLocale(preferredLanguages: Locale.preferredLanguages,
                                    region: Locale.autoupdatingCurrent.region?.identifier))
    }

    func setDeviceLocale(_ updated: ShellLocale) {
        guard updated.resolved != locale.resolved || updated.deviceRegion != locale.deviceRegion else { return }
        locale = updated
        shell?.updateLocale(updated)
        if let state = holder.state {
            var current = state
            current.updateAutomaticUnits(region: updated.unitRegion)
            if current.units != state.units { holder.change { $0.units = current.units } }
            nation?.localizationChanged()
            // Reopening the weather screen also synchronizes its regional requests with the new preferences.
            weather?.localizationChanged()
            weather?.session.settingChanged()
            if environment.followsSystemLocale { AppPushUnits().updateUnits(current) }
            if environment.followsSystemLocale {
                WidgetSharing.publish(current, base: environment.serverURL)
                WidgetCenter.shared.reloadAllTimelines()
            }
        }
    }

    /// A link closes the menu, the settings stack, a nationwide or warning page and the alarm page (an edited alarm keeps
    /// its normal save/discard confirmation), as the widget link does (specs/deeplink.md §6.2.1).
    private func closeEntryPrompts() {
        closeWidgetPrompt()
        if let pushPrompt { shell?.dismiss(pushPrompt) }
        pushPrompt = nil
    }

    private func closeForLink() {
        closeEntryPrompts()
        shell?.closeMenu()
        while settings?.top != nil { settings?.back() }
        if nation?.page != nil { nation?.closePage() }
        weather?.regional.closeForLink()
        alarms?.page?.cancel()
    }

    /// The latest local action waits for restore and the start screen to finish.
    func openRegional(_ entry: RegionalEntry) {
        guard RegionalNavigation.isValid(entry) else { return }
        pendingPush = nil
        pendingWidgetLink = nil
        guard let state = holder.state, let shell, let weather,
              !StartGate.shows(state.cordovaExtras["startVersion"]) else {
            pendingRegionalEntry = entry
            return
        }
        let target: DeepLinkTarget?
        let focusDate: String?
        let reading: RegionalReading?
        switch entry {
        case .forecast(let region, let view, let date):
            target = RegionalNavigation.weatherTarget(region: region, view: view ??
                (StartupPage.tab(state.settings.startupPage) == .dailyforecast ? .daily : .hourly))
            focusDate = date
            reading = nil
        case .air(let region, let metric, let regionalReading):
            target = RegionalNavigation.airTarget(region: region, code: metric)
            focusDate = nil
            reading = regionalReading
        case .warning(let notice):
            // A line chosen in the open list stays in the answer it was chosen in, as on Android: the page is not
            // closed and opened again, so the choice sends no request of its own.
            if nation?.page != .warnings { closeForLink() }
            nation?.showWarning(notice)
            return
        }
        guard let target, case .weather(let view, let pollutant, _, _) = linkOpener?.open(target) else { return }
        closeForLink()
        let tab: ShellTab = view == .daily ? .dailyforecast : view == .air ? .air : .forecast
        weather.openLinkTab(tab, pollutant: pollutant, focusDate: focusDate, regionalReading: reading, regional: true)
    }

    private func resumeRegionalEntry() {
        guard let entry = pendingRegionalEntry else { return }
        pendingRegionalEntry = nil
        openRegional(entry)
    }

    /// A `link.todayweather.ai` link (specs/deeplink.md §6.2): `LinkOpener` selects the saved place or shows the place
    /// unsaved and loads it; then what covers the tabs closes and the route's tab (Air with its pollutant) or page opens.
    /// A place link over S01 shows the tabs without closing S01 (no `startVersion`); the star closes it. Links that change
    /// nothing (an unknown city, a page or `/open` over S01) leave the screens as they are.
    private func canOpenPublicLink(_ target: DeepLinkTarget) -> Bool {
        guard let state = holder.state else { return false }
        let start = StartGate.shows(state.cordovaExtras["startVersion"])
        guard let route = LinkRoutes.route(target, state, matchSaved: !start) else { return false }
        if case .weather = route { return true }
        return !start
    }

    private func openLink(_ target: DeepLinkTarget) {
        guard let shell, let weather, canOpenPublicLink(target) else { return }
        weather.session.beginWidgetEntry()
        guard let route = linkOpener?.open(target) else { return }
        pendingPush = nil
        pendingWidgetLink = nil
        pendingRegionalEntry = nil
        closeForLink()
        switch route {
        case .app:
            break
        case .page(let page):
            nation?.open(page == .nationWeather ? .nation : page == .nationAir ? .nationAir : .warnings)
        case .weather(let view, let pollutant, _, _):
            let tab: ShellTab = view == .daily ? .dailyforecast : view == .air ? .air : .forecast
            weather.openLinkTab(tab, pollutant: pollutant)
            if case .start = shell.screen {
                // S01 stays alive behind the tabs: an add it started still finishes and closes it (CODEX-3195-5).
                startBypassed = true
                shell.closeStart()
            }
        }
    }

    /// The star of the unsaved place (#3180): saved at once where it stands, with a short notice; over a bypassed S01 the
    /// add closes it as a first place does (O06 and held taps follow, as after S01).
    private func star() {
        guard let shell, unsaved?.add() != nil else { return }
        AppLaunch.weatherTelemetry("favorite_change", ["action": .text("add")])
        shell.showNotice(LinkTexts.of(locale.catalog).addedFavorite)
        if startBypassed {
            // The star closed S01: an add it started saves nothing more and switches no tab (CODEX-3195-11).
            startBypassed = false
            startPage?.abandon()
            startPage = nil
            alarms?.scheduleIntro()
            resumePush()
            resumeWidgetLink()
        }
    }

    /// S01 for a new shell (IN-10): its adds through `StartFlow`, the Places search with the private key (else the
    /// bundled towns), and its close.
    private func makeStartPage(_ shell: ShellModel, location: any AppLocation) -> StartPage {
        let flow = StartFlow(holder: holder, repository: repository,
                             geocode: GeocodeClient(baseURL: environment.serverURL, http: weatherHTTP),
                             location: location, acceptLanguage: { [weak self] in self?.locale.acceptLanguage ?? NativeLocale.system.acceptLanguage }, telemetry: AppLaunch.weatherTelemetry)
        return StartPage(shell: shell, flow: flow, search: makePlaceSearch(), towns: towns, closed: { [weak self] in self?.startClosed() })
    }

    /// The Locations tab S02 (IN-11): a visit's page over the session, with bundled towns, optional Places predictions
    /// and the alarms' removal through IN-04's push service.
    private func makePlaces(_ shell: ShellModel, session: WeatherSession, location: any AppLocation,
                            unsaved: UnsavedPlaces) -> PlacesScreens {
        let repository = self.repository
        let geocode = GeocodeClient(baseURL: environment.serverURL, http: weatherHTTP)
        // S02 changes the saved places through the saved view, which keeps the place to return to while an unsaved place
        // is selected (CODEX-3190-2).
        let saved = unsaved.savedAccess
        return PlacesScreens(shell: shell, session: session, makePage: { [weak self] in
            PlacesPage(holder: saved, repository: repository, session: session, geocode: geocode, location: location,
                       acceptLanguage: { [weak self] in self?.locale.acceptLanguage ?? NativeLocale.system.acceptLanguage }, telemetry: AppLaunch.weatherTelemetry,
                       removeAlarms: { AppPushRemoval().removeCity($0) })
        }, search: makePlaceSearch(), towns: towns)
    }

    /// What the shell shows on a tab: S02 on the Locations tab (IN-11), the weather and air pages on the others.
    func tabContent(_ tab: ShellTab) -> TabContent? {
        tab == .search ? places?.content(tab) : weather?.content(tab)
    }

    /// StartCtrl's `close()` after an add (the flow stored `startVersion` and selected the new place): the shell opens Hourly whatever the startup page, and TabCtrl's `init` loads it (`reloadEvent
    /// 'init'`).
    private func startClosed() {
        guard let shell else { return }
        // S01 saved a place, the user's choice: an unsaved place a link showed over S01 gives way (CODEX-3190-19).
        unsaved?.savedChosen()
        shell.select(.forecast)
        shell.closeStart()
        startPage = nil
        weather?.session.reload(.initial)
        // A notification tap held while S01 showed, then O06's 500 ms (IN-14).
        alarms?.scheduleIntro()
        resumePush()
        resumeRegionalEntry()
        resumeWidgetLink()
    }
}

/// Native language and regional preferences with the historical web tag kept for compatibility tests.
struct ShellLocale: Equatable {
    let preferredLanguages: [String]
    let webLanguage: String
    let resolved: NativeLocale

    /// RX feature availability follows raw preferred-language tags. Units and formatting
    /// follow the system country when iOS supplies one.
    let deviceRegion: String?
    var unitRegion: String? { resolved.region }
    var catalog: String { resolved.language }
    var acceptLanguage: String { resolved.acceptLanguage }

    init(preferredLanguages: [String], region: String? = nil) {
        self.preferredLanguages = preferredLanguages
        deviceRegion = AppLanguage.detectRegion(preferredLanguages)
        webLanguage = AppLanguage.webLanguage(preferredLanguages)
        resolved = NativeLocale(preferredLanguages: preferredLanguages, region: region)
    }
}

/// The push re-post of a unit change (IN-12) for the app's push service (IN-04), which `AppStartup` creates after the
/// shell; nothing is sent while it does not exist (no server URL, or the `Device-Id` not read yet).
struct AppPushUnits: PushUnitsUpdating {
    func updateUnits(_ state: AppState) {
        MainActor.assumeIsolated { AppStartup.shared.push }?.updateUnits(state)
    }
}
