import CoreLocation
import Foundation
import SwiftUI
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit

/// The weather pages S03 (Hourly) and S04 (Daily) in the shell (IN-08, #2957) and the air page S05 (IN-09, #2958):
/// TabCtrl's loading (`WeatherSession`), ForecastCtrl's scope for the shown weather page (`ForecastScope`) and AirCtrl's
/// for the air page (`AirScope`), connected to the shell's hooks: the opening and a return to the foreground reload
/// (`reloadEvent` `init` and `resume`), pulling down on a forecast or air page refreshes its place, and a failure shows the
/// retry confirmation O03. State writes go through the `AppStateHolder`.
@MainActor
@Observable
final class WeatherScreens {
    let session: WeatherSession
    let shell: ShellModel
    let regional: RegionalWeatherState
    @ObservationIgnored private var catalog: Catalog
    @ObservationIgnored private(set) var texts: ChartTexts
    /// The scope of the weather page shown now (ForecastCtrl, not cached: a new visit each time the tab opens).
    private(set) var scope: ForecastScope?
    /// The tab whose visit `scope` or `airScope` is.
    @ObservationIgnored private var visitTab: ShellTab?
    /// The scope of the air page shown now (AirCtrl, not cached: a new visit each time the Air tab opens).
    private(set) var airScope: AirScope?
    /// The `applyEvent`s the air visit has seen (`session.applies` when it last applied).
    @ObservationIgnored private var airApplies = 0
    /// The pollutant in the URL (`/tab/air?code=`): set by `goAirInfoPage(code)`, kept while the weather tabs change the
    /// path (`$location.path`), cleared by the Locations tab (`href="#/tab/search"`). The Air tab opens on it.
    private(set) var airLink: String?
    private var retainedAirLink = false
    struct ForecastReturn {
        let id = UUID()
        let place: String
        let location: Location?
        let origin: ShellTab
        let visit: Int
        let targetDate: String?
        let position: ForecastReturnPosition
    }

    private(set) var forecastReturn: ForecastReturn?
    private var returnVisit: Int?
    private var forecastDate: String?
    private var regionalVisitSequence = 0
    var regionalReading: RegionalReading? { regional.linkedReading }
    @ObservationIgnored private var regionalPlace: Location?
    @ObservationIgnored private var regionalTab: ShellTab?
    var onWarningSummary: ((String?) -> Void)?
    /// The session's `applyEvent` count the visit last applied (CODEX-IN08-1): only a new one applies the weather again.
    @ObservationIgnored private var appliedEvents = -1
    @ObservationIgnored private var appliedWeather: JSONObject?
    @ObservationIgnored private var appliedUnits: UnitSettings?
    @ObservationIgnored private var canRefreshSummary = false
    /// Page visits opened so far: each is a new chart identity (CODEX-IN08-3).
    private(set) var visits = 0
    @ObservationIgnored private var retryShown = false
    @ObservationIgnored private var retryPopupID: UUID?
    /// The window's size in points, for the chart and header sizes (`initSize`'s `bodyWidth` and `bodyHeight`; CODEX-IN08-2):
    /// the screen until the page reports its window, then the window as it is resized.
    @ObservationIgnored private(set) var screenSize: CGSize
    @ObservationIgnored private var attachedWindows: [UUID: CGSize] = [:]

    init(session: WeatherSession, shell: ShellModel, screenSize: CGSize) {
        self.session = session
        self.shell = shell
        self.screenSize = screenSize
        regional = RegionalWeatherState(session: session, shell: shell)
        shell.resolvedCountry = { [weak session] place in
            session?.repository.regionalEntry(place)?.viewedCountry ?? place.country
        }
        catalog = Catalog(locale: shell.locale)
        texts = Self.texts(catalog, localization: shell.locale.resolved)
        observe()
    }

    /// The strings of ForecastPage and the charts from the shell's catalog, with English and then the key as fallbacks.
    static func texts(_ catalog: Catalog, localization: NativeLocale? = nil) -> ChartTexts {
        var strings: [String: String] = [:]
        for key in Set(ForecastPage.keys + AirPage.keys + ChartTexts.keys + ["LOC_ERROR", "LOC_FAIL_TO_GET_WEATHER_INFO", "LOC_OK"]) {
            strings[key] = catalog(key)
        }
        return ChartTexts(strings, localization: localization)
    }

    func localizationChanged() {
        catalog = Catalog(locale: shell.locale)
        texts = Self.texts(catalog, localization: shell.locale.resolved)
        reopen()
    }

    /// An entry event after the migration: the launch is TabCtrl's `init` (`reloadEvent 'init'`), a return from the
    /// background Cordova's `resume` (gated).
    func handle(_ event: EntryEvent) {
        // While S01 shows TabCtrl does not exist yet: its `init` runs when S01 closes (IN-10, `AppLaunch.startClosed`).
        if case .start = shell.screen { return }
        switch event {
        case .launch: session.reload(.initial)
        case .resume:
            regional.synchronize(active: shell.selected != .search, refresh: true)
            update()
            refreshSummary()
            session.reload(.resume)
        case .push, .link: break
        }
    }

    // MARK: - The page's scope

    /// Keeps the shown page's scope current: a new visit when a weather tab opens, an apply at each `applyEvent`, the
    /// selected place's photo when the feed gives it one (`loadWeatherPhotosEvent`), the retry confirmation while the
    /// session asks for it. The holder replaces the whole state on every save, so a change is told apart here: the
    /// expander and the settings apply nothing (CODEX-IN08-1).
    private func observe() {
        withObservationTracking {
            _ = shell.selected
            _ = shell.screen
            _ = session.applies
            _ = session.retry
            _ = session.positionRetry
            _ = session.locating
            _ = session.hasPendingWeatherOperation
            _ = session.hasPendingPositionOperation
            _ = session.selected?.photo
            _ = session.selected
            _ = session.repository.weather
            if let place = session.selected, let units = session.state?.units {
                _ = session.repository.presentationLoad(place, units: units, language: shell.locale.acceptLanguage)
            }
            _ = selectedRecord()
            _ = shell.holder.state?.units
            // The units page's air standard goes to the air visit as it is (`changeAirUnitEvent`).
            _ = shell.holder.state?.units
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                self?.update()
                self?.observe()
            }
        }
        update()
    }

    /// Back from S09 (IN-14): the shown page starts anew (`cache: false`), so the bell is read again.
    func reopen() {
        discardForecastReturn()
        visitTab = nil
        update()
    }

    private func update() {
        let tab = shell.selected
        if let token = forecastReturn {
            if !matchesForecastReturn(token) || (tab != token.origin && tab != .air) || shell.screen == .start {
                discardForecastReturn()
            } else if tab == token.origin, visitTab == .air, returnVisit == nil {
                forecastDate = token.targetDate
                if let selected = token.position.reading {
                    regional.reading = selected.instant
                    regional.isDailyReading = selected.daily
                }
            }
        }
        if let regionalTab, tab != regionalTab || regionalPlace != session.selected?.location {
            forecastDate = nil
            if regionalTab == .air { airScope?.endRegionalVisit() }
            regional.linkedReading = nil
            self.regionalTab = nil
        }
        if retainedAirLink && (tab != .air || !regional.hasExplicitAir) {
            airScope?.endRegionalVisit()
            airLink = nil
            retainedAirLink = false
        }
        if tab == .search { airLink = nil }
        if case .start = shell.screen {
            scope = nil
            airScope = nil
            visitTab = nil
        } else if tab == .forecast || tab == .dailyforecast {
            airScope = nil
            if visitTab != tab || scope == nil {
                openVisit(tab)
            } else {
                let record = selectedRecord()
                if session.applies != appliedEvents || record?.removing("photo") != appliedWeather
                    || session.state?.units != appliedUnits {
                    applySelected(record)
                } else {
                    photoLoaded()
                }
            }
        } else if tab == .air {
            scope = nil
            if visitTab != tab || airScope == nil { openAirVisit() } else { applyAir() }
        } else {
            scope = nil
            airScope = nil
            visitTab = nil
        }
        let started: Bool = if case .start = shell.screen { false } else { true }
        regional.synchronize(active: started && tab != .search)
        if session.retry && !retryShown { showRetry() }
        // A position confirmation replaced it (`showRetryConfirm` closes the open one; IN-10).
        if !session.retry && retryShown, let id = retryPopupID {
            shell.dismiss(id)
            retryShown = false
            retryPopupID = nil
        }
    }

    /// AirCtrl's `init`: the sizes, the pollutant of the link (`?code=`, else the overall index), the enabled places, then
    /// `_applyWeatherData`.
    private func openAirVisit() {
        guard let state = session.state else { return }
        visitTab = .air
        var visit = AirScope(metrics: ChartMetrics(bodyWidth: screenSize.width, bodyHeight: screenSize.height),
                             airUnit: state.units.airUnit)
        let enabled = PlaceIndex.enabledCount(state.places.map(\.disable))
        // No enabled place: AirCtrl only stops (the Air tab's tap opened O02 before, IN-10).
        visit.open(selectedRecord(), code: airLink, enabledCount: enabled, hasPush: hasPush(state),
                   retainMetric: regionalTab == .air || retainedAirLink)
        airApplies = session.applies
        airScope = visit
    }

    /// The air visit follows the session: each `applyEvent` returns to the first station and applies the selected place;
    /// a new standard from the units page goes to the visit as it is (`changeAirUnitEvent`).
    private func applyAir() {
        guard var visit = airScope, let state = session.state else { return }
        if visit.airUnit != state.units.airUnit { visit.airUnit = state.units.airUnit }
        if airApplies != session.applies {
            airApplies = session.applies
            let enabled = PlaceIndex.enabledCount(state.places.map(\.disable))
            visit.applyEvent(selectedRecord(), enabledCount: enabled, hasPush: hasPush(state))
        }
        airScope = visit
    }

    /// A detail cell (`setMainAqiCode`): its pollutant on the place last applied; the page goes to the top.
    func selectAirCode(_ code: String) {
        guard var visit = airScope else { return }
        visit.setCode(code)
        airScope = visit
    }

    /// A link's tab (#3097): Hourly, Daily, or Air on its pollutant as a new visit (`goAirInfoPage(code)`).
    /// Without the Air tab (#2613) an Air link opens Hourly and its air detail.
    func openLinkTab(_ tab: ShellTab, pollutant: String?, focusDate: String? = nil,
                     regionalReading: RegionalReading? = nil, regional isRegional: Bool = false) {
        discardForecastReturn()
        regional.closeForLink()
        let inlineAir = tab == .air && !shell.capabilities.hasAirTab
        if tab == .air { regional.openAir(pollutant: pollutant, fromLink: true) }
        forecastDate = focusDate
        if focusDate != nil {
            regionalVisitSequence += 1
            // The date is shown on the weather chart, not on another metric chosen before.
        }
        regional.linkedReading = regionalReading
        regionalTab = isRegional ? (inlineAir ? .forecast : tab) : nil
        regionalPlace = isRegional ? session.selected?.location : nil
        if inlineAir {
            if shell.selected != .forecast { shell.select(.forecast) }
            update()
            return
        }
        if tab == .air {
            airLink = pollutant ?? "aqi"
            retainedAirLink = regional.hasExplicitAir
        }
        if tab == .air || isRegional { visitTab = nil }
        shell.select(tab)
        update()
    }

    /// The main box's current weather (`goWeather()`): S03 (`$location.path('/tab/forecast')`; the link's pollutant stays
    /// in the URL).
    func airWeatherTapped() {
        shell.select(forecastReturn.flatMap { matchesForecastReturn($0) ? $0.origin : nil } ?? .forecast)
        update()
    }

    private func matchesForecastReturn(_ token: ForecastReturn) -> Bool {
        guard let place = session.selected else { return false }
        return WeatherRepository.key(place) == token.place && place.location == token.location
    }

    func openForecastAir(_ code: String, from tab: ShellTab, position: ForecastReturnPosition) {
        if shell.capabilities.hasAirTab, let place = session.selected, tab == shell.selected, tab == visitTab {
            forecastReturn = ForecastReturn(place: WeatherRepository.key(place), location: place.location,
                                            origin: tab, visit: visits, targetDate: forecastDate, position: position)
            returnVisit = nil
        }
        perform(.airInfo(code))
    }

    func returnPosition(for tab: ShellTab) -> ForecastReturn? {
        guard let token = forecastReturn, token.origin == tab, tab == shell.selected,
              returnVisit == visits, matchesForecastReturn(token) else { return nil }
        return token
    }

    func finishForecastReturn(_ id: UUID) {
        if forecastReturn?.id == id { discardForecastReturn() }
    }

    private func discardForecastReturn() {
        forecastReturn = nil
        returnVisit = nil
    }

    /// A station cell (`setStation`): its values; the page goes to the top.
    func selectAirStation(_ index: Int) {
        guard var visit = airScope else { return }
        visit.setStation(index)
        airScope = visit
    }

    /// ForecastCtrl's `init`: the sizes, `expandShortChart`, the enabled places, then `applyWeatherData`.
    private func openVisit(_ tab: ShellTab) {
        guard let state = session.state else { return }
        visitTab = tab
        var visit = ForecastScope(
            type: tab == .forecast ? .short : .mid,
            metrics: ChartMetrics(bodyWidth: screenSize.width, bodyHeight: screenSize.height),
            fahrenheit: state.units.temperatureUnit == "F", photoTheme: state.settings.theme == "photo",
            yesterday: YesterdayText(same: texts["LOC_SAME_AS_YESTERDAY"], than: texts["LOC_THAN_YESTERDAY"],
                                     localization: texts.localization),
            expandShortChart: state.expandShortChart)
        let enabled = PlaceIndex.enabledCount(state.places.map(\.disable))
        // No enabled place: the start choice O02 instead (IN-10, `CurrentPositionPopups`).
        let record = selectedRecord()
        if !visit.open(record, enabledCount: enabled, hasPush: hasPush(state), now: session.now) {
            session.openStartPopup()
        }
        rememberApply(record, units: state.units, complete: visit.scrolls > 0)
        visits += 1
        if let token = forecastReturn, token.origin == tab, returnVisit == nil, token.visit < visits {
            visit.expand = token.position.expanded
            forecastDate = token.targetDate
            if token.targetDate != nil {
                regionalTab = tab
                regionalPlace = token.location
            }
            returnVisit = visits
        }
        scope = visit
    }

    /// `applyEvent`: the selected place again, with the units and theme as they are now.
    private func applySelected(_ record: JSONObject?) {
        guard var visit = scope, let state = session.state else { return }
        visit.fahrenheit = state.units.temperatureUnit == "F"
        visit.photoTheme = state.settings.theme == "photo"
        let previous = visit.scrolls
        visit.apply(record, hasPush: hasPush(state), now: session.now)
        rememberApply(record, units: state.units, complete: visit.scrolls != previous)
        scope = visit
    }

    private func rememberApply(_ record: JSONObject?, units: UnitSettings, complete: Bool) {
        appliedWeather = record?.removing("photo")
        appliedUnits = units
        appliedEvents = session.applies
        canRefreshSummary = complete
    }

    fileprivate func refreshSummary() {
        guard canRefreshSummary, let current = scope, let record = selectedRecord(),
              record.removing("photo") == appliedWeather else { return }
        var visit = current
        visit.refreshSummary(record, now: session.now)
        if visit.rankedRows != current.rankedRows || visit.summary != current.summary || visit.summaryAir != current.summaryAir
            || visit.summaryChangesAt != current.summaryChangesAt || visit.summaryExpiresAt != current.summaryExpiresAt {
            scope = visit
        }
    }

    /// The page's window has a new size (it opened, rotated or was resized). Recomputes only layout-metric fields in O(1)
    /// while preserving all resolved weather and visit state, and bumps `visits` so charts reopen at today's position.
    func windowChanged(_ size: CGSize) {
        guard size.width > 0, size.height > 0, size != screenSize else { return }
        screenSize = size
        guard let tab = visitTab else { return }
        let metrics = ChartMetrics(bodyWidth: size.width, bodyHeight: size.height)
        if tab == .air {
            if let airScope { self.airScope = airScope.resized(to: metrics) }
        } else if let scope {
            let returning = returnVisit == visits
            visits += 1
            if returning { returnVisit = visits }
            self.scope = scope.resized(to: metrics)
        }
    }

    func windowChanged(_ size: CGSize, for id: UUID) {
        guard size.width > 0, size.height > 0 else { return }
        attachedWindows[id] = size
        if attachedWindows.count <= 1 {
            windowChanged(size)
        }
    }

    func windowClosed(_ id: UUID) {
        attachedWindows.removeValue(forKey: id)
    }

    /// `loadWeatherPhotosEvent`: in the photo theme the page takes the selected place's new photo, without an apply (the
    /// charts stay where they are).
    private func photoLoaded() {
        guard var visit = scope, let state = session.state else { return }
        visit.photoTheme = state.settings.theme == "photo"
        let before = visit.photo
        visit.photoLoaded(selectedRecord())
        if visit.photo != before { scope = visit }
    }

    private func selectedRecord() -> JSONObject? {
        guard let place = session.selected else { return nil }
        return session.record(place)
    }

    /// `Push.hasPushInfo(cityIndex)`: an enabled alert or alarm record of the selected place.
    private func hasPush(_ state: AppState) -> Bool {
        guard let slot = state.pushSlot(for: state.placeIndex) else { return false }
        return state.push.records.contains { record in
            record["cityIndex"]?.numberValue?.double == Double(slot) && Js.truthy(record["enable"])
        }
    }

    // MARK: - The page

    /// The bell (`goPushPage`, IN-14) and share (`doTabShare`, IN-16) buttons.
    @ObservationIgnored var onBell: () -> Void = {}
    @ObservationIgnored var onShare: () -> Void = {}
    /// The search button beside the place name (#3180): S02's search from this tab.
    @ObservationIgnored var onSearch: (ShellTab) -> Void = { _ in }
    /// The star of an unsaved place (#3180): saves it.
    @ObservationIgnored var onStar: () -> Void = {}
    /// Whether the selected place of the shown state is the unsaved one (`UnsavedPlaces.isSelected`).
    @ObservationIgnored var isUnsaved: (AppState) -> Bool = { _ in false }
    /// The header's texts that the Cordova catalogs lack (#3180).
    var linkTexts: LinkTexts { LinkTexts.of(shell.locale.catalog) }

    /// The room the weather pages' title leaves on each side: the widest right side, the star's 44 pt area, share (34 pt)
    /// with its 4 pt margin and the bar's 5 pt padding, plus 1 pt (#3180, CODEX-3195-6).
    static let titleClearance: CGFloat = 88

    /// The units the pages show (`Units.getUnit`).
    static func units(_ u: UnitSettings) -> PageUnits {
        PageUnits(temperature: u.temperatureUnit, windSpeed: u.windSpeedUnit, pressure: u.pressureUnit, distance: u.distanceUnit,
                  precipitation: u.precipitationUnit, air: u.airUnit)
    }

    /// The page model of the shown visit.
    var pageContent: WeatherPageContent? {
        guard let scope, let state = session.state else { return nil }
        let photo = scope.photo?.stringValue.flatMap { URL(string: $0) }
        var content = WeatherPageContent(scope: scope, units: Self.units(state.units), texts: texts, photo: photo)
        content.visit = visits
        content.targetDate = forecastDate
        content.regionalForecastVisit = forecastDate.map { _ in regionalVisitSequence }
        content.regionalTexts = .of(shell.locale.catalog)
        content.regionalColumn = content.targetColumn(scope)
        content.regionalLoaded = scope.chartPlace != nil
        return content
    }

    /// Window-scoped page model so simultaneous windows keep independent chart widths, headers, detail wrapping and visit state.
    func pageContent(for tab: ShellTab, size: CGSize?, windowResize: Int = 0) -> WeatherPageContent? {
        guard let scope, tab == visitTab, let state = session.state else { return nil }
        let units = Self.units(state.units)
        let target: ForecastScope
        if let size,
           Double(size.width) != scope.metrics.bodyWidth || Double(size.height) != scope.metrics.bodyHeight {
            target = scope.resized(to: ChartMetrics(bodyWidth: size.width, bodyHeight: size.height))
        } else {
            target = scope
        }
        let photo = target.photo?.stringValue.flatMap { URL(string: $0) }
        var content = WeatherPageContent(scope: target, units: units, texts: texts, photo: photo)
        content.visit = visits
        content.targetDate = forecastDate
        content.regionalForecastVisit = forecastDate.map { _ in regionalVisitSequence }
        content.regionalTexts = .of(shell.locale.catalog)
        content.regionalColumn = content.targetColumn(target)
        content.regionalLoaded = target.chartPlace != nil
        content.windowResize = windowResize
        return content
    }

    /// The air page model of the shown visit.
    var airContent: AirPageContent? {
        airScope.map { AirPageContent(scope: $0, texts: texts) }
    }

    /// Window-scoped air page model so simultaneous windows keep independent header/detail wrapping widths and visit state.
    func airContent(size: CGSize?) -> AirPageContent? {
        guard let airScope, visitTab == .air else { return nil }
        if let size,
           Double(size.width) != airScope.metrics.bodyWidth || Double(size.height) != airScope.metrics.bodyHeight {
            return AirPageContent(scope: airScope.resized(to: ChartMetrics(bodyWidth: size.width, bodyHeight: size.height)),
                                  texts: texts)
        }
        return AirPageContent(scope: airScope, texts: texts)
    }

    /// What the shell shows on a weather or the air tab: the place's title with the location glyph or the spinner, the
    /// bell and share buttons, and the page. Nil on other tabs and before the visit applied (the shell's default).
    func content(_ tab: ShellTab) -> TabContent? {
        if tab == .air { return shell.capabilities.hasAirTab ? airTabContent() : nil }
        // The scope is read first, so a shell drawn before the visit opened (S01 just closed, IN-10) is drawn again
        // when it does.
        guard let content = pageContent, tab == visitTab, let state = session.state else { return nil }
        let theme = Theme.of(state.settings.theme)
        let colors = ShellColors.of(theme, tab: tab)
        let actions = WeatherPageActions(
            toggleExpanded: { [weak self] in self?.toggleExpanded() },
            refresh: session.refresh,
            previous: { [weak self] in self?.session.previous() },
            next: { [weak self] in self?.session.next() },
            perform: { [weak self] in self?.perform($0) })
        return TabContent(
            title: content.page.title,
            titleLeading: titleLeading(content.page.currentPosition, colors: colors, tappable: true),
            titleAccessory: titleAccessory(tab, colors: colors),
            titleClearance: Self.titleClearance,
            actions: barActions(content.page.hasPush, state: state, colors: colors),
            page: AnyView(WeatherTabHostView(screens: self, tab: tab, actions: actions)), hidesBanner: regional.sheet != nil)
    }

    /// S05 in the shell: the title, the location glyph (inert on S05: `switchToLocationSettings` is ForecastCtrl's, A10)
    /// or the spinner, the bell and share buttons, and the page with its taps.
    private func airTabContent() -> TabContent? {
        guard let content = airContent, visitTab == .air, let state = session.state else { return nil }
        let theme = Theme.of(state.settings.theme)
        let colors = ShellColors.of(theme, tab: .air)
        let actions = AirPageActions(
            refresh: session.refresh,
            previous: { [weak self] in self?.session.previous() },
            next: { [weak self] in self?.session.next() },
            code: { [weak self] in self?.selectAirCode($0) },
            station: { [weak self] in self?.selectAirStation($0) },
            weather: { [weak self] in self?.airWeatherTapped() },
            perform: { [weak self] in self?.perform($0) })
        return TabContent(
            title: content.page.title,
            titleLeading: titleLeading(content.page.currentPosition, colors: colors, tappable: false),
            titleAccessory: titleAccessory(.air, colors: colors),
            titleClearance: Self.titleClearance,
            actions: barActions(content.page.hasPush, state: state, colors: colors),
            page: AnyView(AirTabHostView(screens: self, actions: actions)))
    }

    fileprivate func trackingNotice(colors: WeatherColors) -> TrackingNotice? {
        guard shell.trackingStatus == .denied else { return nil }
        return TrackingNotice(catalog: catalog, colors: colors) { [weak shell] in shell?.chooseMenuRow(.trackingPermission) }
    }

    /// Before the title (#3180: moved from after it): the current position's location glyph (`location_on` while location
    /// is allowed, else `location_off`) unless the place loads. On S03 and S04 a tap opens the settings; on S05 it is inert
    /// (`switchToLocationSettings` is ForecastCtrl's, A10).
    private func titleLeading(_ currentPosition: Bool, colors: ShellColors, tappable: Bool) -> AnyView? {
        guard currentPosition, !session.loadingSelected else { return nil }
        let glyph = Text(Self.locationEnabled ? Glyphs.locationOn : Glyphs.locationOff)
            .font(Glyphs.material(24)).foregroundStyle(colors.headerText.color)
            .padding(.trailing, 2)
        guard tappable else { return AnyView(glyph.accessibilityIdentifier("air-location")) }
        return AnyView(Button { [weak self] in self?.locationGlyphTapped() } label: { glyph }
            .buttonStyle(.plain)
            .accessibilityLabel(catalog("LOC_NATIVE_CURRENT_LOCATION"))
            .accessibilityIdentifier("forecast-location"))
    }

    /// After the title: the spinner (O17) while the place loads, then the search button (#3180), which opens S02's
    /// search from `tab`. The button keeps a 44 × 44 pt touch area (CODEX-3195-6).
    private func titleAccessory(_ tab: ShellTab, colors: ShellColors) -> AnyView {
        let spinner = session.loadingSelected
        let search = linkTexts.search
        return AnyView(HStack(spacing: 0) {
            if spinner {
                BubblesSpinner(label: catalog("LOC_NATIVE_LOADING")).padding(.leading, 4)
                    .accessibilityIdentifier(tab == .air ? "air-spinner" : "forecast-spinner")
            }
            Button { [weak self] in self?.onSearch(tab) } label: {
                Text(Glyphs.iosSearch)
                    .font(Glyphs.ionicons(22)).foregroundStyle(colors.headerText.color)
                    .outlined(colors.headerOutline)
                    .frame(width: 44, height: ShellMetrics.headerHeight)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(search)
            .accessibilityIdentifier("forecast-search")
        })
    }

    /// The bell, or the star of an unsaved place (#3180), and share.
    private func barActions(_ hasPush: Bool, state: AppState, colors: ShellColors) -> AnyView {
        AnyView(WeatherBarActions(hasPush: hasPush, colors: colors, unsaved: isUnsaved(state), starLabel: linkTexts.addFavorite,
                                  notificationLabel: catalog("LOC_WEATHER_ALARM"), shareLabel: catalog("LOC_SHARE_WEATHER"),
                                  onBell: { [weak self] in self?.onBell() }, onShare: { [weak self] in self?.onShare() },
                                  onStar: { [weak self] in self?.onStar() }))
    }

    // MARK: - Actions

    /// `clickExpander`: the hourly chart's detail rows, stored as `expandShortChart`.
    func toggleExpanded() {
        guard var visit = scope else { return }
        visit.expand.toggle()
        scope = visit
        let expand = visit.expand
        shell.holder.change { $0.expandShortChart = expand }
    }

    /// What a tap on a part of the page opens.
    func perform(_ action: PageAction) {
        switch action {
        case .airInfo(let code):
            guard shell.capabilities.hasAirTab else {
                regional.openAir(pollutant: code)
                return
            }
            // `goAirInfoPage(code)`: `/tab/air?code=…`, a new visit of the Air tab on the pollutant.
            regional.closeForLink()
            retainedAirLink = false
            airLink = code.isEmpty ? nil : code
            if shell.selected == .air { visitTab = nil }
            shell.select(.air)
            update()
        case .warnings:
            if let onWarningSummary { onWarningSummary(scope?.chartPlace?["cityName"]?.stringValue ?? scope?.chartPlace?["name"]?.stringValue) }
            else { shell.onMenuRow(.specialWeather) }
        case .units:
            // `goUnitsPage()`: the units page (IN-12).
            shell.onMenuRow(.units)
        case .airForecastInfo(let source):
            // `popUpAirForecastInfo`: the source's description for kaq and airkorea; nothing for others.
            let key = source == "kaq" ? "LOC_KAQ_DESCRIPTION" : source == "airkorea" ? "LOC_AIRKOREA_DESCRIPTION" : nil
            guard let key else { return }
            shell.show(Popup(title: "", lines: [texts[key]], buttons: [Popup.Button(text: texts["LOC_CLOSE"])]))
        case .pollen(let rows):
            shell.show(pollenPopup(rows))
        case .url(let url):
            // `openUrl`: the system browser (`window.open(src, '_system')` on the device).
            if let url = URL(string: url) { openURL(url) }
        }
    }

    /// Opens a page's link in the system browser (`HandOff`); hosted tests record it instead (#3261).
    @ObservationIgnored var openURL: @MainActor (URL) -> Void = { HandOff.open($0) }

    /// `showPollenInfo`: per pollen type its label and grade, the information and the advice, then the source.
    func pollenPopup(_ rows: [PollenRow]) -> Popup {
        var lines: [String] = []
        for row in rows {
            lines.append("\(texts[row.labelKey]): \(row.gradeLabel)")
            lines.append(texts[row.infoKey])
            lines.append(texts[row.adviceKey])
        }
        lines.append(texts["LOC_POLLEN_SOURCE"])
        return Popup(title: texts["LOC_POLLEN_RISK"], lines: lines, buttons: [Popup.Button(text: texts["LOC_CLOSE"])])
    }

    /// O03 `weather`: `LOC_ERROR`, `LOC_FAIL_TO_GET_WEATHER_INFO`, Close and OK (positive); OK reloads.
    private func showRetry() {
        retryShown = true
        let popup = Popup(title: texts["LOC_ERROR"], lines: [texts["LOC_FAIL_TO_GET_WEATHER_INFO"]], buttons: [
            Popup.Button(text: texts["LOC_CLOSE"]) { [weak self] in
                self?.retryShown = false
                self?.regional.airRetryDismissed()
                self?.session.closeRetry()
            },
            Popup.Button(text: texts["LOC_OK"], style: .positive) { [weak self] in
                self?.retryShown = false
                self?.session.confirmRetry()
            },
        ], retryOwner: .weather)
        retryPopupID = popup.id
        shell.show(popup)
    }

    /// The header's location glyph (`switchToLocationSettings`): while location is not allowed it opens the app's
    /// settings; the selected place may load again (`reloadCity`).
    func locationGlyphTapped() {
        if !Self.locationEnabled, let url = URL(string: UIApplication.openSettingsURLString) {
            HandOff.open(url)
        }
        if let place = session.selected { session.repository.invalidate(place) }
    }

    /// `Util.isLocationEnabled()` on iOS: when-in-use or always authorization.
    static var locationEnabled: Bool {
        let status = CLLocationManager().authorizationStatus
        return status == .authorizedWhenInUse || status == .authorizedAlways
    }
}

private struct WeatherTabHostView: View {
    let screens: WeatherScreens
    let tab: ShellTab
    let actions: WeatherPageActions
    @State private var windowID = UUID()
    @State private var contentSize: CGSize?
    @State private var localResize = 0

    var body: some View {
        let screens = self.screens
        let theme = Theme.of(screens.session.state?.settings.theme ?? "light")
        Group {
            if let content = screens.pageContent(for: tab, size: contentSize, windowResize: localResize) {
                WeatherPageView(content: content, theme: theme, actions: actions,
                                trackingNotice: screens.trackingNotice(colors: WeatherColors.of(theme, daily: tab == .dailyforecast)),
                                regional: RegionalWeatherPresentation(state: screens.regional, catalog: Catalog(locale: screens.shell.locale),
                                    openAir: { screens.perform(.airInfo("aqi")) }, openURL: screens.openURL),
                                airReturn: screens.returnPosition(for: tab),
                                layoutMeasured: contentSize != nil,
                                openForecastAir: { screens.openForecastAir($0, from: tab, position: $1) },
                                completeReturn: screens.finishForecastReturn)
                    .task(id: screens.scope?.summaryChangesAt) { [weak screens] in
                        guard let boundary = screens?.scope?.summaryChangesAt else { return }
                        while let now = screens?.session.now, now < boundary {
                            do {
                                try await Task.sleep(for: .seconds(boundary.timeIntervalSince(now)))
                            } catch { return }
                        }
                        guard !Task.isCancelled else { return }
                        screens?.refreshSummary()
                    }
                    .background(ContentSizeReader { size in
                        guard size != contentSize else { return }
                        let previous = contentSize ?? screens.screenSize
                        contentSize = size
                        if abs(size.width - previous.width) >= 0.5 || abs(size.height - previous.height) >= 0.5 {
                            localResize += 1
                        }
                        screens.windowChanged(size, for: windowID)
                    })
                    .accessibilityIdentifier("forecast-page-\(tab.rawValue)")
            }
        }
        .onDisappear { screens.windowClosed(windowID) }
    }
}

private struct AirTabHostView: View {
    let screens: WeatherScreens
    let actions: AirPageActions
    @State private var windowID = UUID()
    @State private var contentSize: CGSize?

    var body: some View {
        let screens = self.screens
        let theme = Theme.of(screens.session.state?.settings.theme ?? "light")
        Group {
            if let content = screens.airContent(size: contentSize) {
                AirPageView(content: content, theme: theme, actions: actions,
                            trackingNotice: screens.trackingNotice(colors: AirColors.of(theme).page),
                            regional: screens.regional.forecast, regionalCatalog: Catalog(locale: screens.shell.locale),
                            regionalReading: screens.regionalReading, regionalTexts: .of(screens.shell.locale.catalog),
                            linkedPollutant: screens.regional.hasExplicitAir ? screens.airScope?.aqiCode : nil,
                            linkWeatherReady: screens.regional.hasUsableWeather && !screens.session.retry &&
                                screens.session.positionRetry == nil,
                            linkPending: screens.regional.airLinkLoading)
                    .background(ContentSizeReader { size in
                        guard size != contentSize else { return }
                        contentSize = size
                        screens.windowChanged(size, for: windowID)
                    })
                    .accessibilityIdentifier("air-page")
            }
        }
        .onDisappear { screens.windowClosed(windowID) }
    }
}
