import Foundation
import Observation
import os
import SwiftUI
import TWData
import TWDomain
import TWModel
import TWStorage

/// A page of the nationwide pages over the tabs; the raw value is its Cordova state (`screen_view`).
enum NationPage: String, Equatable {
    /// S10, nation.html (NationCtrl).
    case nation
    /// S11, nation-air.html (NationAirCtrl).
    case nationAir = "nation-air"
    /// S12, kma-special.html (KmaSpecialCtrl).
    case warnings = "kma-special"
}

/// The nationwide weather S10, the nationwide air S11 and the warnings S12 (IN-13, #2962), connected to the shell's menu
/// rows (`ShellModel.onMenuRow`): 전국날씨, 전국미세먼지 and 기상특보 close the menu (the row's `closesMenu`) and open their
/// page over the tab page and the tab bar (the Cordova `nation`, `nation-air` and `kma-special` states are outside the
/// tabs). The rows show for region KR only, and 전국날씨 also needs the TodayWeather product, which this app is
/// (`MenuRow.rows`). Each opening is a new controller (the states have `cache: false`): it starts on the first mode or
/// tab and sends its request (`NationSource`). While S10 or S11 loads, `$ionicLoading`'s backdrop covers the page, the
/// back button included; a failed answer leaves the labels with their names (S10, S11) or no card (S12). Port of the
/// Android `NationScreen` and `NationLoads` (AN-13), with the Cordova iOS template.
@MainActor
@Observable
final class NationScreens {
    private struct WarningPreferences: Equatable {
        let language: String
        let units: UnitSettings
        let formattingLocale: NativeLocale
    }

    /// The page shown; nil: the tabs.
    private(set) var page: NationPage?
    /// S10 and S11's answer; nil while loading and after a failure.
    private(set) var response: NationResponse?
    /// S12's cards.
    private(set) var cards: [WarningCard] = []
    /// `$ionicLoading` of S10 and S11 is shown.
    private(set) var loading = false
    /// S10's mode (`changeWeatherType`).
    private(set) var mode: Nationwide.Mode = .skyTemperature
    /// S11's pollutant (`changeAirType`).
    private(set) var airType = Nationwide.airTypes[0]

    var tomorrow = false
    @ObservationIgnored var now: () -> Date = Date.init
    /// The warning detail shown over the list (issue 2613, A1). What a new answer does to it depends on where it came
    /// from (`WarningSelection.Origin`): a line the reader chose follows its notice by its raw key, a summary's area is
    /// looked up again, and a delivered notification stays the snapshot that was delivered.
    private(set) var warningSelection: WarningSelection?
    /// The reader's choice waits for the answer in the new language or units; nothing of the earlier answer shows.
    private(set) var warningAwaited = false
    /// The reader's choice was not found in the answer that replaced its own; the list says so.
    private(set) var warningSelectionLost = false
    /// The area whose warning the page opened on; a new language or unit loads it again.
    @ObservationIgnored private var warningArea: String?
    /// The reader's choice and the answer it was made in, while the page loads the next one.
    @ObservationIgnored private var carried: (selection: WarningSelection, answer: [WarningCard])?
    /// The answer the detail shown was chosen or found in.
    @ObservationIgnored private var selectionAnswer: [WarningCard] = []
    @ObservationIgnored var onRegionalEntry: (RegionalEntry) -> Void = { _ in }

    func selectRegion(_ region: String) {
        switch page {
        case .nation:
            onRegionalEntry(.forecast(region: region, date: tomorrow ? RegionalNavigation.tomorrow(at: now()) : nil))
        case .nationAir:
            onRegionalEntry(.air(region: region, metric: airType,
                                 reading: RegionalNavigation.reading(region: region, code: airType, nation: response)))
        default: break
        }
    }

    /// A line the reader chose in the list, or a delivered notification. It replaces a summary's hint, an earlier choice
    /// and its message; the list keeps the answer it has.
    func showWarning(_ notice: WarningSelection) {
        if page != .warnings { open(.warnings) }
        warningArea = nil
        carried = nil
        warningAwaited = false
        warningSelectionLost = false
        selectionAnswer = cards
        warningSelection = notice.at(now())
    }

    /// The app returned to the foreground: a delivered notice whose known end has come is ended.
    func resumed() {
        guard let shown = warningSelection else { return }
        let current = shown.at(now())
        if current != shown { warningSelection = current }
    }

    @ObservationIgnored let shell: ShellModel
    @ObservationIgnored let source: NationSource
    var warningUnits: UnitSettings { shell.holder.state?.units ?? .defaults(region: shell.locale.unitRegion) }
    private var warningPreferences: WarningPreferences {
        WarningPreferences(language: shell.locale.acceptLanguage, units: warningUnits, formattingLocale: shell.locale.resolved)
    }
    var catalog: Catalog { Catalog(locale: shell.locale) }
    /// The rows this does not handle: the shell's hook as it was before.
    @ObservationIgnored private let otherRows: (MenuRow) -> Void
    /// Counts the openings: an answer counts only for the opening that sent it.
    @ObservationIgnored private var visit = 0
    /// The open page's request; cancelled when the page closes or another opens (the Android `NationLoads` cancels its
    /// job, CODEX-IN13-1).
    @ObservationIgnored private var request: Task<Void, Never>?
    @ObservationIgnored private var requestedWarningPreferences: WarningPreferences?
    @ObservationIgnored private let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "nation")

    init(shell: ShellModel, source: NationSource) {
        self.shell = shell
        self.source = source
        otherRows = shell.onMenuRow
        shell.onMenuRow = { [weak self] row in self?.menuRow(row) }
    }

    /// The Cordova state of the page shown (`screen_view`), nil while the tabs show.
    var screenName: String? { page?.rawValue }

    /// The shell's page slot: the page in the shell's insets, nil while none shows.
    var pageView: (ShellInsets) -> AnyView? {
        { [weak self] insets in
            guard let self, page != nil else { return nil }
            return AnyView(NationPageView(screens: self, insets: insets))
        }
    }

    /// A menu row was chosen (after the menu closed).
    func menuRow(_ row: MenuRow) {
        switch row {
        case .nationalWeather: open(.nation)
        case .nationalAir: open(.nationAir)
        case .specialWeather: open(.warnings)
        default: otherRows(row)
        }
    }

    /// Opens `page` (`$location.path('/' + menu)`): a new controller, which requests its answer.
    func open(_ page: NationPage, warningArea: String? = nil, refresh: Bool = false) {
        request?.cancel()
        visit += 1
        let visit = self.visit
        self.page = page
        response = nil
        cards = []
        warningSelection = nil
        warningAwaited = false
        warningSelectionLost = false
        carried = nil
        selectionAnswer = []
        self.warningArea = warningArea
        tomorrow = false
        mode = .skyTemperature
        airType = Nationwide.airTypes[0]
        loading = page != .warnings
        let locale = shell.locale
        let source = self.source
        switch page {
        case .nation, .nationAir:
            let units = shell.holder.state?.units ?? .defaults(region: locale.unitRegion)
            request = Task { [weak self] in
                let load = await source.nation(region: locale.deviceRegion, units: units, acceptLanguage: locale.acceptLanguage)
                guard let self, self.visit == visit else { return }
                if case .loaded(let response) = load { self.response = response }
                loading = false
            }
        case .warnings:
            let preferences = warningPreferences
            requestedWarningPreferences = preferences
            request = Task { [weak self] in
                let load = await source.special(acceptLanguage: preferences.language, refresh: refresh, units: preferences.units)
                guard let self, self.visit == visit, !Task.isCancelled, self.warningPreferences == preferences else { return }
                if case .loaded(let list) = load {
                    // The identity of a notice comes from the answer as sent; the parsed list holds display text.
                    received(WarningCards.cards(Warnings.parse(list, languageTag: preferences.language, timeZoneId: "Asia/Seoul",
                                                               localization: preferences.formattingLocale), source: list))
                } else {
                    // The page's failed state is no card. A failure is not a newer list: nothing is reported gone.
                    carried = nil
                    warningAwaited = false
                }
                resumed()
            }
        }
    }

    /// The page's answer arrived.
    private func received(_ answer: [WarningCard]) {
        cards = answer
        if let carried {
            self.carried = nil
            warningAwaited = false
            // The same answer again is the choice's own answer. In any other, only its raw key finds it: exactly one
            // section and, for a line, exactly one line. Words, position and time prove nothing.
            var found: WarningSelection?
            if answer == carried.answer {
                found = carried.selection
            } else if case .list(let key?) = carried.selection.origin {
                found = RegionalNavigation.warningForKey(key, cards: answer)
            }
            warningSelection = found
            selectionAnswer = answer
            warningSelectionLost = found == nil
        } else if let warningArea, warningSelection == nil {
            warningSelection = RegionalNavigation.warningForSummary(warningArea, cards: answer)
            selectionAnswer = answer
        }
    }

    func localizationChanged() {
        guard let page else { return }
        if shell.locale.deviceRegion != "KR" {
            closePage()
        } else if page == .warnings {
            warningPreferencesChanged()
        } else {
            open(page, refresh: true)
        }
    }

    /// A locale update can arrive here through both the shell and the mounted page's unit observer.
    func warningPreferencesChanged() {
        guard page == .warnings, requestedWarningPreferences != warningPreferences else { return }
        let shown = warningSelection, waiting = carried, answer = selectionAnswer, lost = warningSelectionLost
        open(.warnings, warningArea: warningArea, refresh: true)
        warningSelectionLost = lost
        switch shown?.origin {
        case .notification?:
            // The delivered snapshot stays; only the labels around it follow the language.
            warningSelection = shown?.at(now())
        case .list?:
            carried = shown.map { ($0, answer) }
        case .summary?, nil:
            // A summary's area is looked up again in the new answer; a choice already waiting keeps waiting.
            carried = waiting
        }
        warningAwaited = carried != nil
    }

    /// The page's back button (`onClose`, `$ionicHistory.goBack()`): the tabs as they were, and the page's request is
    /// cancelled. Nothing while `$ionicLoading` covers the page.
    func back() {
        guard !loading else { return }
        if warningSelection != nil || warningAwaited {
            // Back leaves the detail, shown or still loading, for the list; a late answer does not reopen it.
            warningSelection = nil
            carried = nil
            warningAwaited = false
            warningArea = nil
            return
        }
        closePage()
    }

    /// Leave the page and cancel its request, including when a widget link arrives during a load. None of the page's
    /// warning state outlives it: a choice, a summary's area, a delivered notice, the note of a lost choice and the
    /// answer a choice was made in all go with the page, so a late answer or a return to the app finds nothing to act on.
    func closePage() {
        loading = false
        request?.cancel()
        request = nil
        requestedWarningPreferences = nil
        warningSelection = nil
        warningSelectionLost = false
        warningArea = nil
        carried = nil
        selectionAnswer = []
        warningAwaited = false
        visit += 1
        page = nil
    }

    /// S10's mode buttons.
    func choose(_ mode: Nationwide.Mode) { self.mode = mode }

    /// S11's pollutant tabs.
    func choose(airType: String) { self.airType = airType }

    /// What the page shows now.
    var content: NationContent {
        let units = shell.holder.state?.units ?? .defaults(region: shell.locale.unitRegion)
        switch page {
        case .nation?, nil:
            return .weather(response, mode: mode, units: units, region: shell.locale.deviceRegion, catalog: catalog)
        case .nationAir?:
            return .air(response, type: airType, units: units, region: shell.locale.deviceRegion, catalog: catalog)
        case .warnings?:
            return .warnings(cards, catalog: catalog)
        }
    }
}

/// What a nationwide page shows: the title and, by page, the mode buttons (S10), the pollutant tabs (S11), the map's
/// labels or the warning cards (S12).
struct NationContent: Equatable {
    var title: String
    var modes: [String] = []
    var mode: Nationwide.Mode = .skyTemperature
    var airType: String? = nil
    var labels: [NationLabel] = []
    var cards: [WarningCard] = []
    var note: String = ""

    /// S10 (nation.html): `getNationName`, the mode buttons, the labels in `mode` with the stored units.
    static func weather(_ response: NationResponse?, mode: Nationwide.Mode, units: UnitSettings, region: String?,
                        catalog: Catalog) -> NationContent {
        NationContent(title: NationPages.title(region).map { catalog($0) } ?? "",
                      modes: NationPages.modeKeys.map { $0.map { catalog($0) }.joined(separator: "/") },
                      mode: mode, labels: NationPages.weather(response, mode: mode) { units.value($0) })
    }

    /// S11 (nation-air.html): `getNationName`, the labels of `type` in the stored air standard.
    static func air(_ response: NationResponse?, type: String, units: UnitSettings, region: String?,
                    catalog: Catalog) -> NationContent {
        NationContent(title: NationPages.title(region).map { catalog($0) } ?? "", airType: type,
                      labels: NationPages.air(response, type: type, airUnit: units.airUnit))
    }

    /// S12 (kma-special.html): the cards and the note heading's text.
    static func warnings(_ cards: [WarningCard], catalog: Catalog) -> NationContent {
        NationContent(title: catalog("LOC_TYPE_SPECIAL_WEATHER"), cards: cards, note: catalog("LOC_SPECIAL_WEATHER_NOTE"))
    }
}
