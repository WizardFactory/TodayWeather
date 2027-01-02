import CoreText
import SwiftUI
import TWData
import TWDomain
import TWModel
import TWResources

/// A weather page to draw: its model and the charts built for the same scope (IN-08, #2957).
struct WeatherPageContent {
    let type: ForecastType
    let page: ForecastPage
    let metrics: ChartMetrics
    let hourly: HourlyChart?
    let daily: DailyChart?
    let chartRows: [JSONValue]
    /// The visit's complete applies (`ForecastScope.scrolls`): each brings the charts back to today's position.
    var scrolls = 0
    /// The page visit (`WeatherScreens` counts them): a new visit, also after a resize, is a new chart that opens at
    /// today's position, whatever its apply count (CODEX-IN08-3).
    var visit = 0
    /// Per-window resize counter so simultaneous windows re-open at today's position independently on resize.
    var windowResize = 0
    var expanded = false
    let chartToggleLabel: String
    /// The photo theme's picture of the place (`[photo-url]`), nil without one.
    var photo: URL? = nil

    init(scope: ForecastScope, units: PageUnits, texts: ChartTexts, photo: URL? = nil) {
        type = scope.type
        page = ForecastPage(scope: scope, units: units, texts: texts)
        metrics = scope.metrics
        let place = scope.chartPlace ?? .init()
        hourly = scope.type == .short && page.showChart
            ? HourlyChart.build(place: place, metrics: scope.metrics, texts: texts, precipUnit: units.precipitation ?? "",
                                windUnit: units.windSpeed ?? "", hourLabelWidth: CssText.hourLabelWidth)
            : nil
        daily = scope.type == .mid
            ? DailyChart.build(place: place, metrics: scope.metrics, texts: texts, precipUnit: units.precipitation ?? "")
            : nil
        chartRows = (scope.type == .short ? place["timeTable"]?.arrayValue :
            place["dayChart"]?.arrayValue?.first?["values"]?.arrayValue) ?? []
        scrolls = scope.scrolls
        expanded = scope.expand
        chartToggleLabel = texts[scope.expand ? "LOC_NATIVE_COLLAPSE_HOURLY" : "LOC_NATIVE_EXPAND_HOURLY"]
        self.photo = scope.photoTheme ? photo : nil
    }

    var targetDate: String?
    var regionalForecastVisit: Int?
    var regionalTexts = RegionalNavigationTexts.of("en")

    func targetColumn(_ scope: ForecastScope) -> Int? {
        guard let targetDate else { return nil }
        let rows = type == .short ? scope.chartPlace?["timeTable"]?.arrayValue :
            scope.chartPlace?["dayChart"]?.arrayValue?.first?["values"]?.arrayValue
        return rows?.firstIndex { row in
            row.objectValue.flatMap(RegionalNavigation.forecastDate) == targetDate
        }
    }

    var regionalColumn: Int?
    var regionalLoaded = false

    /// The blocks as the references number them: 0 the header block, 1 the chart, then each card and the attribution.
    var blocks: [WeatherBlock] {
        var list: [WeatherBlock] = [.header, .chart]
        if page.hourlyAqi != nil { list.append(.hourlyAqi) }
        if page.currentAir != nil { list.append(.currentAir) }
        if page.detailWeather != nil { list.append(.detailWeather) }
        if page.detailAir != nil { list.append(.detailAir) }
        if page.dailyAqi != nil { list.append(.dailyAqi) }
        if page.dayDetails != nil { list.append(.dayDetails) }
        if page.attribution != nil { list.append(.attribution) }
        return list
    }
}

enum WeatherBlock: Hashable {
    case header, chart, hourlyAqi, currentAir, detailWeather, detailAir, dailyAqi, dayDetails, attribution
}

/// What the page's taps ask for.
struct WeatherPageActions {
    var toggleExpanded: () -> Void = {}
    var refresh: @MainActor () async -> Void = {}
    var previous: () -> Void = {}
    var next: () -> Void = {}
    var perform: (PageAction) -> Void = { _ in }
    var openFocusedAir: ((String, String) -> Void)?
    var semanticFocus: ForecastSemanticFocus?
}

/// S03 (Hourly) or S04 (Daily) as tab-forecast.html and tab-dailyforecast.html draw them (#2957): the first card with
/// the header block (photo, arrows, temperature, sky image, summary) and the chart, then the cards and the data-source
/// notice, on the theme's page color. The shell's header bar lies over the header block's top. Port of the Android
/// `WeatherPage` with the Cordova iOS measures.
struct WeatherPageView: View {
    let content: WeatherPageContent
    let theme: Theme
    var actions = WeatherPageActions()
    /// False: the blocks at the top without a scroll view (the screenshot tests render it, as `HourlyChartFrame`).
    var scrolls = true
    var trackingNotice: TrackingNotice?
    var regional: RegionalWeatherPresentation?
    var airReturn: WeatherScreens.ForecastReturn?
    var layoutMeasured = true
    var openForecastAir: ((String, ForecastReturnPosition) -> Void)?
    var completeReturn: ((UUID) -> Void)?
    @State private var viewport = ForecastViewport()
    @State private var detailReturn: ForecastReturnPosition?
    @State private var restore: ForecastReturnPosition?
    @State private var lostReturnAnchor = false
    @AccessibilityFocusState private var forecastFocus: String?
    @FocusState private var keyboardFocus: String?
    @Environment(\.shellInsets) private var shellInsets
    @Environment(\.sizeCategory) private var sizeCategory

    var body: some View {
        let colors = WeatherColors.of(theme, daily: content.type == .mid)
        let barHeight = ShellMetrics.headerHeight + shellInsets.top
        let controls = forecastActions()
        let keepingPosition = airReturn != nil || restore != nil || detailReturn != nil
        let stack = VStack(spacing: 0) {
            VStack(spacing: 0) {
                let decision = regional?.state.presentation
                let messages = decision.flatMap {
                    $0.owner == "compatibility" && regional?.state.allowsCompatibility == true ? nil : $0.messages
                }
                WeatherBlockView(block: .header, content: content, theme: theme, actions: controls,
                                 messages: messages, warningAction: regional.map { presentation in
                                     { openWarning("regional-warning", perform: presentation.state.openWarnings) }
                                 })
                Spacer().frame(height: WeatherMetrics.gap)
                if lostReturnAnchor, let regional {
                    Text(regional.catalog("LOC_FORECAST_UNAVAILABLE"))
                        .font(.footnote).padding(8)
                        .accessibilityIdentifier("forecast-return-unavailable")
                }
                WeatherBlockView(block: .chart, content: content, theme: theme, actions: controls,
                                 viewport: viewport, preservingPosition: keepingPosition,
                                 gusts: gustMarkers(regional),
                                 pickGust: regional.map { presentation in
                                     { openReading($0, daily: false, focus: "forecast-chart", presentation: presentation) }
                                 },
                                 pickColumn: regional.map { regional in
                                     { index in
                                         guard content.chartRows.indices.contains(index),
                                               let row = content.chartRows[index].objectValue,
                                               let forecast = regional.state.forecast else { return }
                                         let daily = content.type == .mid
                                         let point: any WeatherPointFields = daily ? DailyForecast(json: row) : WeatherPoint(json: row)
                                         guard let at = RegionalForecast.pointDate(point, zone: forecast.zone) else { return }
                                         openReading(at, daily: daily, focus: "forecast-chart", presentation: regional)
                                     }
                                 })
                    .accessibilityFocused($forecastFocus, equals: "forecast-chart")
                if let regional, let forecast = regional.state.forecast {
                    let hourly = content.type == .short
                    VStack(alignment: .leading, spacing: 8) {
                        if hourly {
                            readingList(forecast, presentation: regional, daily: false)
                        } else {
                            readingList(forecast, presentation: regional, daily: true)
                        }
                        if forecast.hasAir {
                            Button { activateAir("aqi", focus: "regional-inline-air") } label: {
                                Label(regional.catalog("LOC_AIR_INFORMATION"), systemImage: "aqi.medium").frame(minHeight: 44)
                            }
                            .accessibilityIdentifier("regional-inline-air")
                            .accessibilityFocused($forecastFocus, equals: "regional-inline-air")
                            .focused($keyboardFocus, equals: "regional-inline-air")
                            CompactForecastAir(forecast: forecast, catalog: regional.catalog)
                        }
                        if regional.state.hasWarningDetails || forecast.country == "KR" {
                            Button {
                                if regional.state.hasWarningDetails {
                                    openWarning("regional-warning-list", perform: regional.state.openWarningList)
                                }
                                else { actions.perform(.warnings) }
                            } label: {
                                Label(regional.catalog("LOC_FORECAST_WARNINGS"), systemImage: "exclamationmark.circle")
                                    .frame(minHeight: 44)
                            }
                            .accessibilityIdentifier("regional-warning-list")
                            .accessibilityFocused($forecastFocus, equals: "regional-warning-list")
                            .focused($keyboardFocus, equals: "regional-warning-list")
                        }
                    }
                    .modifier(RegionalContentColumn())
                    .padding(.horizontal, 12)
                    .foregroundStyle(colors.text.color)
                }
                Spacer().frame(height: WeatherMetrics.cardPadding)
            }
            .background(colors.card.color)
            .cardShadow()
            Spacer().frame(height: WeatherMetrics.gap)
            let hidesRepeatedAir = regional?.state.forecast?.hasAir == true
            let airBlocks: Set<WeatherBlock> = [.hourlyAqi, .currentAir, .detailAir, .dailyAqi]
            let hasDatedReadings = regional?.state.forecast?.weather.dayTable.isEmpty == false
            ForEach(content.blocks.dropFirst(2).filter {
                (!hidesRepeatedAir || !airBlocks.contains($0)) && (!hasDatedReadings || $0 != .dayDetails)
            }, id: \.self) { block in
                WeatherBlockView(block: block, content: content, theme: theme, actions: controls)
                if block != .attribution { Spacer().frame(height: WeatherMetrics.gap) }
            }
            if let regional, let url = regional.state.officialFooter {
                Button { regional.openURL(url) } label: {
                    Label(regional.catalog("LOC_REGIONAL_OFFICIAL_WARNINGS"), systemImage: "arrow.up.right")
                        .frame(minHeight: 44)
                        .padding(.horizontal, 12)
                }
                .foregroundStyle(colors.text.color)
                .accessibilityIdentifier("regional-warning-portal")
                .modifier(RegionalContentColumn())
            }
            trackingNotice
        }
        Group {
            if scrolls {
                ScrollView(.vertical, showsIndicators: false) {
                    stack.padding(.top, -barHeight)
                        .background(ForecastScrollProbe(viewport: viewport, axis: .vertical))
                }
                    // Keep the hero under the translucent bar and the pull indicator below it.
                    .scrollClipDisabled()
                    .padding(.top, barHeight)
                    .refreshable { await actions.refresh() }
            } else {
                stack.frame(maxHeight: .infinity, alignment: .top)
            }
        }
        // Not into the safe area: the shell lays the page out under its own status bar color.
        .background(colors.page.color, ignoresSafeAreaEdges: [])
        .onChange(of: regional?.state.sheetDismissals) {
            restore = detailReturn
            detailReturn = nil
        }
        .task(id: RestoreKey(token: airReturn?.id, position: restore ?? detailReturn,
                             returning: restore != nil, measured: layoutMeasured,
                             scrolls: content.scrolls, resize: content.windowResize)) {
            guard layoutMeasured, let position = airReturn?.position ?? restore ?? detailReturn else { return }
            let (columnWidth, dates) = chartDates()
            let index = position.chartInstant.flatMap { anchor in dates.firstIndex { $0 == anchor } }
            let x = index.map { CGFloat($0) * columnWidth + position.chartInset } ?? position.x
            for _ in 0..<20 {
                await Task.yield()
                guard !Task.isCancelled else { return }
                if viewport.restore(x: x, y: position.y, hasChart: columnWidth > 0 && !dates.isEmpty) {
                    if airReturn != nil || restore != nil {
                        let focus = returnFocus(position.focus)
                        lostReturnAnchor = focus != position.focus || position.chartInstant != nil && index == nil
                        forecastFocus = focus
                        keyboardFocus = focus
                        if let id = airReturn?.id { completeReturn?(id) }
                        restore = nil
                    }
                    return
                }
                try? await Task.sleep(for: .milliseconds(16))
            }
        }
    }

    private struct RestoreKey: Equatable {
        let token: UUID?
        let position: ForecastReturnPosition?
        let returning: Bool
        let measured: Bool
        let scrolls: Int
        let resize: Int
    }

    private func forecastActions() -> WeatherPageActions {
        var controls = actions
        controls.openFocusedAir = activateAir
        controls.semanticFocus = ForecastSemanticFocus(accessibility: $forecastFocus, keyboard: $keyboardFocus)
        controls.perform = { action in
            if case .airInfo(let code) = action { activateAir(code, focus: "regional-inline-air") }
            else { actions.perform(action) }
        }
        return controls
    }

    private func activateAir(_ code: String, focus: String) {
        lostReturnAnchor = false
        let position = capture(focus)
        if regional?.state.hasAirTab == true {
            if let openForecastAir { openForecastAir(code, position) }
            else { actions.perform(.airInfo(code)) }
        } else {
            detailReturn = position
            actions.perform(.airInfo(code))
            if regional?.state.sheet == nil { detailReturn = nil }
        }
    }

    private func openReading(_ instant: Date, daily: Bool, focus: String, presentation: RegionalWeatherPresentation) {
        lostReturnAnchor = false
        detailReturn = capture(focus)
        presentation.state.openReading(instant, daily: daily)
    }

    private func openWarning(_ focus: String, perform: () -> Void) {
        lostReturnAnchor = false
        detailReturn = capture(focus)
        perform()
    }

    private func readingList(_ forecast: RegionalForecast, presentation: RegionalWeatherPresentation, daily: Bool) -> some View {
        ForecastReadingList(forecast: forecast, presentation: presentation, daily: daily,
                            accessibilityFocus: $forecastFocus, keyboardFocus: $keyboardFocus,
                            open: { instant, focus in openReading(instant, daily: daily, focus: focus, presentation: presentation) })
    }

    private func returnFocus(_ key: String) -> String {
        if key == "regional-inline-air" { return regional?.state.forecast?.hasAir == true ? key : "forecast-chart" }
        if key == "regional-warning" || key == "regional-warning-list" {
            if key == "regional-warning",
               regional?.state.presentation?.messages.contains(where: { $0.action == "warnings" && !$0.isRanked }) == true {
                return key
            }
            return regional?.state.hasWarningDetails == true || regional?.state.forecast?.country == "KR"
                ? "regional-warning-list" : "forecast-chart"
        }
        guard key.hasPrefix("forecast-day-"), let value = Double(key.dropFirst("forecast-day-".count)),
              let forecast = regional?.state.forecast else { return key }
        let date = Date(timeIntervalSince1970: value)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = forecast.zone
        let today = calendar.startOfDay(for: forecast.now)
        if (-1...1).contains(where: { calendar.date(byAdding: .day, value: $0, to: today) == date }) { return key }
        return forecast.weather.dayTable.contains { RegionalForecast.pointDate($0, zone: forecast.zone) == date } ? key : "forecast-chart"
    }

    private func chartDates() -> (CGFloat, [Date?]) {
        guard let zone = regional?.state.forecast?.zone else { return (0, []) }
        let width = content.hourly?.columnWidth ?? content.daily?.columnWidth ?? 0
        let dates = content.chartRows.map { value -> Date? in
            guard let row = value.objectValue else { return nil }
            let point: any WeatherPointFields = content.type == .mid ? DailyForecast(json: row) : WeatherPoint(json: row)
            return RegionalForecast.pointDate(point, zone: zone)
        }
        return (width, dates)
    }

    private func capture(_ focus: String) -> ForecastReturnPosition {
        let x = viewport.offset(axis: .horizontal), y = viewport.offset(axis: .vertical)
        let (width, dates) = chartDates()
        let index = width > 0 ? Int(max(0, x / width)) : 0
        let date = dates.indices.contains(index) ? dates[index] : nil
        let reading = regional?.state.reading.map {
            ForecastReadingSelection(instant: $0, daily: regional?.state.isDailyReading == true)
        }
        return ForecastReturnPosition(x: x, y: y, chartInstant: date, chartInset: x - CGFloat(index) * width,
                                      focus: focus, expanded: content.expanded, reading: reading)
    }

    private func gustMarkers(_ presentation: RegionalWeatherPresentation?) -> [ForecastGustMarker] {
        guard content.type == .short, content.expanded, let presentation, let forecast = presentation.state.forecast else { return [] }
        let times = content.chartRows.map {
            $0.objectValue.flatMap { RegionalForecast.pointDate(WeatherPoint(json: $0), zone: forecast.zone) }
        }
        let catalog = presentation.catalog
        return forecast.hours.compactMap { hour in
            guard let speed = hour.sample.windGustMps,
                  let column = times.firstIndex(where: { $0.map { $0 >= hour.at } == true }),
                  let next = times[column] else { return nil }
            let position: Double
            if next == hour.at {
                position = Double(column)
            } else {
                guard column > 0, let previous = times[column - 1], previous < hour.at, previous < next else { return nil }
                position = Double(column - 1) + hour.at.timeIntervalSince(previous) / next.timeIntervalSince(previous)
            }
            let value = displayWind(speed, forecast.units.windSpeedUnit, catalog: catalog)
            let time = localTime(hour.at, zone: forecast.zone, catalog: catalog, date: true)
            return ForecastGustMarker(instant: hour.at, column: position, value: value,
                                      label: "\(catalog("LOC_REGIONAL_GUSTS")) · \(time) · \(value)")
        }
    }

}

extension View {
    /// `.card { box-shadow: 0 1px 1px rgba(0, 0, 0, .1) }`: a soft line under a card.
    func cardShadow() -> some View {
        overlay(alignment: .bottom) {
            Color.black.opacity(0.08).frame(height: 1).offset(y: 1)
        }
    }
}

/// One block of a weather page. The screenshot tests render each block alone, as the references cut them.
struct WeatherBlockView: View {
    let block: WeatherBlock
    let content: WeatherPageContent
    let theme: Theme
    var actions = WeatherPageActions()
    /// The chart's horizontal offset when rendered without a scroll view (nil: the live scroll view).
    var chartOffset: Double? = nil
    var messages: [ForecastPresentation.Message]? = nil
    var warningAction: (() -> Void)? = nil
    var viewport: ForecastViewport? = nil
    var preservingPosition = false
    var gusts: [ForecastGustMarker] = []
    var pickGust: ((Date) -> Void)? = nil
    var pickColumn: ((Int) -> Void)? = nil
    @Environment(\.shellInsets) private var insets
    @Environment(\.sizeCategory) private var sizeCategory

    var body: some View {
        let colors = WeatherColors.of(theme, daily: content.type == .mid)
        let s = TextScale(sizeCategory)
        let page = content.page
        switch block {
        case .header:
            HeaderBlock(page: page, metrics: content.metrics, theme: theme, colors: colors, photo: content.photo,
                        actions: actions, messages: messages, warningAction: warningAction)
                .modifier(CordovaChromeTextSize())
        case .chart:
            chart(colors)
                .padding(.leading, insets.leading)
                .padding(.trailing, insets.trailing)
        case .hourlyAqi:
            Card(title: page.hourlyAqiTitle, colors: colors, s: s, action: { actions.perform(.airInfo("aqi")) }) {
                AqiTable(cells: page.hourlyAqi ?? [], colors: colors, s: s, perform: nil, accessibilityPrefix: "forecast-hourly-aqi")
            }
        case .currentAir:
            Card(title: nil, colors: colors, s: s) {
                AqiTable(cells: page.currentAir ?? [], colors: colors, s: s, perform: actions.perform)
            }
        case .detailWeather:
            Card(title: page.detailWeatherTitle, colors: colors, s: s) {
                WeatherRows(rows: page.detailWeather ?? [], theme: theme, colors: colors, s: s, width: content.metrics.bodyWidth,
                            perform: actions.perform)
            }
        case .detailAir:
            Card(title: page.detailAirTitle, colors: colors, s: s) {
                AirRows(rows: page.detailAir ?? [], colors: colors, s: s, width: content.metrics.bodyWidth, perform: actions.perform)
            }
        case .dailyAqi:
            if let aqi = page.dailyAqi {
                Card(title: aqi.title, colors: colors, s: s) {
                    if let cells = aqi.cells {
                        AqiTable(cells: cells, colors: colors, s: s, perform: nil)
                            .contentShape(Rectangle())
                            .onTapGesture { actions.perform(.airInfo("aqi")) }
                    }
                    if let rows = aqi.legacyRows { DustRows(rows: rows, colors: colors, s: s, perform: actions.perform) }
                }
            }
        case .dayDetails:
            Card(title: page.detailWeatherTitle, colors: colors, s: s) {
                DayCells(days: page.dayDetails ?? [], theme: theme, colors: colors, s: s, scrolls: chartOffset == nil,
                         targetDate: content.targetDate)
                    .id(content.regionalForecastVisit)
            }
        case .attribution:
            if let attribution = page.attribution {
                AttributionView(attribution: attribution, colors: colors, s: s) { actions.perform(.url(attribution.url)) }
                    .padding(.leading, insets.leading)
                    .padding(.trailing, insets.trailing)
            }
        }
    }

    /// The chart block: the IN-05 charts in the theme's colors. Their columns are a seventh of the page's content width
    /// (at most 60 pt); hourly columns become whole columns of that visible width, widened where the locale's hour labels
    /// need it (`HourlyChart.fittedColumnWidth`), so the chart may scroll further. Text size, pattern and data stay.
    @ViewBuilder private func chart(_ colors: WeatherColors) -> some View {
        if let date = content.targetDate, content.regionalLoaded, content.regionalColumn == nil {
            Text(content.regionalTexts.dateUnavailable(date))
                .font(.footnote).padding(8)
                .accessibilityIdentifier("regional-date-unavailable")
        }
        if content.type == .short, let hourly = content.hourly {
            if let offset = chartOffset {
                HourlyChartFrame(chart: hourly, expanded: content.expanded, offset: offset, colors: colors.chart)
            } else {
                HourlyChartView(chart: hourly, expanded: content.expanded, applyCount: content.scrolls, colors: colors.chart,
                                toggleLabel: content.chartToggleLabel, onToggleExpanded: actions.toggleExpanded,
                                regional: content.targetDate != nil, regionalColumn: content.regionalColumn,
                                gusts: gusts, pickGust: pickGust, pickColumn: pickColumn,
                                viewport: viewport, preservingPosition: preservingPosition)
                    .id(ChartVisitKey(visit: content.visit, resize: content.windowResize))
                    // IN-11's UI test drags it sideways.
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("forecast-chart")
            }
        } else if content.type == .mid, let daily = content.daily {
            if let offset = chartOffset {
                DailyChartFrame(chart: daily, offset: offset, colors: colors.chart)
            } else {
                DailyChartView(chart: daily, applyCount: content.scrolls, colors: colors.chart,
                               regional: content.targetDate != nil, regionalColumn: content.regionalColumn, pickColumn: pickColumn,
                               viewport: viewport, preservingPosition: preservingPosition)
                    .id(ChartVisitKey(visit: content.visit, resize: content.windowResize))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("forecast-chart")
            }
        }
    }
}

// MARK: - The header block

/// The forecast summary uses the window-relative Cordova header dimensions. The shell reserves the status bar.
/// The 80%-wide main box is centered between the arrows, with 5 pt below it (22 pt in the photo theme).
private struct HeaderBlock: View {
    let page: ForecastPage
    let metrics: ChartMetrics
    let theme: Theme
    let colors: WeatherColors
    let photo: URL?
    @Environment(\.shellDivision) private var division
    @Environment(\.shellInsets) private var insets
    @Environment(\.sizeCategory) private var sizeCategory
    private var s: TextScale { TextScale(sizeCategory) }
    let actions: WeatherPageActions
    let messages: [ForecastPresentation.Message]?
    let warningAction: (() -> Void)?

    var body: some View {
        GeometryReader { g in
            let trailing = division.map { g.size.width - $0.x.firstPane.upperBound } ?? insets.trailing
            let width = max(0, g.size.width - insets.leading - trailing)
            ZStack {
                if let photo { PhotoBox(url: photo) }
                HStack(spacing: 0) {
                    if page.arrows { arrow(Glyphs.chevronLeft, width: width, label: "previous", action: actions.previous) }
                    MainBox(page: page, metrics: metrics, theme: theme, colors: colors, s: s, width: width * 0.8,
                            perform: actions.perform, messages: messages, warningAction: warningAction,
                            openFocusedAir: actions.openFocusedAir, semanticFocus: actions.semanticFocus)
                        .frame(width: width * 0.8)
                    if page.arrows { arrow(Glyphs.chevronRight, width: width, label: "next", action: actions.next) }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(.top, WeatherMetrics.headerPadding(insets: insets))
                .padding(.bottom, colors.headerBottom)
                .headerSwipe(width: width, previous: actions.previous, next: actions.next)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("forecast-header")
                .padding(.leading, insets.leading)
                .padding(.trailing, trailing)
            }
        }
        .frame(height: height)
        .background(colors.header.color)
    }

    /// The block's height: `min-height: headerHeight`, or the content with its padding when taller (larger text). The
    /// main box is 80 % of the page, whose width is the window's (`metrics.bodyWidth`, CODEX-IN08-2).
    var height: CGFloat {
        let width = division.flatMap { $0.isBook ? $0.x.firstPane.upperBound - $0.x.firstPane.lowerBound : nil } ?? metrics.bodyWidth
        let content = MainBox.height(page: page, metrics: metrics, s: s, width: width * 0.8, messages: messages)
        return WeatherMetrics.visibleHeaderHeight(metrics.headerHeight, content: content, bottom: colors.headerBottom, insets: insets)
    }

    /// `.main-box-arrow`: 10 % wide, the chevron (17 pt Ionicons) centered; a tap switches the place.
    private func arrow(_ glyph: String, width: CGFloat, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            CssLine(runs: [CssRun(text: glyph, size: 17, face: .ionicons)], color: colors.headerText, outline: colors.headerOutline)
                .frame(width: width * 0.1, height: width * 0.14 + 17)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier("forecast-\(label)")
    }
}

/// Reports the page's content-column size (the window minus horizontal shell insets), at once and whenever the window
/// or its horizontal insets change (rotation, Split View, Stage Manager, fold posture).
struct ContentSizeReader: View {
    let onChange: (CGSize) -> Void
    @Environment(\.shellInsets) private var insets

    var body: some View {
        ProbeView(sideInsets: insets.leading + insets.trailing, onChange: onChange)
    }

    private struct ProbeView: UIViewRepresentable {
        let sideInsets: CGFloat
        let onChange: (CGSize) -> Void

        final class Probe: UIView {
            var sideInsets: CGFloat = 0
            var onChange: (CGSize) -> Void = { _ in }
            private var last: CGSize?

            override func didMoveToWindow() {
                super.didMoveToWindow()
                report()
            }

            override func layoutSubviews() {
                super.layoutSubviews()
                report()
            }

            func report() {
                guard let bounds = window?.bounds.size, bounds.width > 0, bounds.height > 0 else { return }
                let size = CGSize(width: max(0, bounds.width - sideInsets), height: bounds.height)
                guard size.width > 0, size != last else { return }
                last = size
                let onChange = self.onChange
                // After the layout pass: the change updates the page's model.
                Task { @MainActor in onChange(size) }
            }
        }

        func makeUIView(context: Context) -> Probe {
            let probe = Probe()
            probe.isUserInteractionEnabled = false
            probe.sideInsets = sideInsets
            probe.onChange = onChange
            return probe
        }

        func updateUIView(_ probe: Probe, context: Context) {
            probe.onChange = onChange
            if probe.sideInsets != sideInsets {
                probe.sideInsets = sideInsets
                probe.report()
            }
        }
    }
}

/// `.main-box`: the temperature with its unit sign (`vertical-align: super`) and the sky image side by side, then the
/// summary lines (21 pt on 24 pt lines, centered, wrapping as WebKit wraps them).
struct MainBox: View {
    let page: ForecastPage
    let metrics: ChartMetrics
    let theme: Theme
    let colors: WeatherColors
    let s: TextScale
    let width: CGFloat
    let perform: (PageAction) -> Void
    var messages: [ForecastPresentation.Message]? = nil
    var warningAction: (() -> Void)? = nil
    var openFocusedAir: ((String, String) -> Void)?
    var semanticFocus: ForecastSemanticFocus?

    static func height(page: ForecastPage, metrics: ChartMetrics, s: TextScale, width: CGFloat,
                       messages: [ForecastPresentation.Message]? = nil) -> CGFloat {
        guard let hero = page.hero else { return 0 }
        let big = metrics.bigFontSize
        let temp = CssLine.metrics([CssRun(text: hero.temperature, size: big)])
        let summaryHeight: CGFloat
        if let messages {
            let spacing = messages.allSatisfy { $0.action == nil } ? s(4) * CGFloat(max(0, messages.count - 1)) : 0
            summaryHeight = messages.reduce(spacing) { height, message in
                let lines = SummaryLines.lines(message.text, size: s(21), width: width).count
                return height + max(message.action == nil ? 0 : 44, CGFloat(lines) * s(24))
            }
        } else if hero.rankedRows.isEmpty {
            let summaryLines = SummaryLines.lines(hero.summary, size: s(21), width: width).count
            let lines = (hero.datedSummary ? min(2, summaryLines) : summaryLines)
                + (hero.summaryAir.map { SummaryLines.lines($0, size: s(21), width: width).count } ?? 0)
            summaryHeight = CGFloat(lines) * s(24)
        } else {
            let spacing = rankedRowSpacing(hero.rankedRows, scale: s) * CGFloat(hero.rankedRows.count - 1)
            summaryHeight = hero.rankedRows.reduce(spacing) { height, row in
                let lines = SummaryLines.lines(row.text, size: s(21), width: width).count
                return height + max(row.action == nil ? 0 : 44, CGFloat(lines) * s(24))
            }
        }
        return temp.ascent + temp.descent + summaryHeight
    }

    var body: some View {
        if let hero = page.hero {
            let big = metrics.bigFontSize
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    CssLine(runs: WeatherMetrics.temperatureRuns(hero.temperature, size: big,
                                                               decimalSeparator: hero.decimalSeparator),
                            color: colors.headerText, outline: colors.headerOutline, raise: [2: WeatherMetrics.superRaise(big)])
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(verbatim: hero.temperature + "°"))
                        .accessibilityIdentifier("forecast-hero-temperature")
                        .accessibilityHidden(hero.temperature.isEmpty)
                    ThemeImage(image: hero.sky, theme: theme, height: metrics.bigImageSize)
                }
                if let messages {
                    VStack(spacing: messages.allSatisfy { $0.action == nil } ? s(4) : 0) {
                        ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                            if message.isRanked, hero.rankedRows.indices.contains(index),
                               hero.rankedRows[index].text == message.text {
                                rankedRow(hero.rankedRows[index], index: index)
                            } else {
                                messageRow(message, index: index)
                            }
                        }
                    }
                } else if !hero.rankedRows.isEmpty {
                    VStack(spacing: Self.rankedRowSpacing(hero.rankedRows, scale: s)) {
                        ForEach(Array(hero.rankedRows.enumerated()), id: \.offset) { index, row in
                            rankedRow(row, index: index)
                        }
                    }
                } else if hero.datedSummary {
                    Text(verbatim: hero.summary)
                        .font(.system(size: s(21)))
                        .foregroundStyle(colors.headerText.color)
                        .outlined(colors.headerOutline)
                        .multilineTextAlignment(.center)
                        .lineLimit(2)
                        .accessibilityLabel(Text(verbatim: hero.summary))
                } else {
                    SummaryLines(text: hero.summary, colors: colors, s: s, width: width)
                }
                if messages == nil, let air = hero.summaryAir {
                    SummaryLines(text: air, colors: colors, s: s, width: width)
                        .contentShape(Rectangle())
                        .onTapGesture { perform(.airInfo("aqi")) }
                        .accessibilityAddTraits(.isButton)
                        .accessibilityIdentifier("forecast-summary-air")
                }
            }
        }
    }

    private func messageRow(_ message: ForecastPresentation.Message, index: Int) -> some View {
        let label = SummaryLines(text: message.text, colors: colors, s: s, width: width)
        let key = message.isRanked ? "forecast-ranked-row-\(index + 1)" :
            message.action == "warnings" ? "regional-warning" : "forecast-message-\(message.id)"
        return Group {
            if let action = message.action {
                Button {
                    if action == "air", let openFocusedAir { openFocusedAir("aqi", key) }
                    else if action == "air" { perform(.airInfo("aqi")) }
                    else if message.isRanked { perform(.warnings) }
                    else { warningAction?() }
                } label: {
                    label.frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: message.text))
            } else {
                label.accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: message.text))
                    .accessibilityAddTraits(.isStaticText)
            }
        }
        .accessibilityIdentifier(key)
        .modifier(ForecastTargetFocus(binding: message.action == "air" || key == "regional-warning" ? semanticFocus : nil, key: key))
    }

    private static func rankedRowSpacing(_ rows: [RankedForecastRow], scale: TextScale) -> CGFloat {
        // SwiftUI's text accessibility frame can extend beyond the 24-point line box.
        rows.allSatisfy { $0.action == nil } ? scale(4) : 0
    }

    private func rankedRow(_ row: RankedForecastRow, index: Int) -> some View {
        let label = SummaryLines(text: row.text, colors: colors, s: s, width: width)
        let key = "forecast-ranked-row-\(index + 1)"
        return Group {
            if let action = row.action {
                Button {
                    if case .airInfo(let code) = action, let openFocusedAir { openFocusedAir(code, key) }
                    else { perform(action) }
                } label: {
                    label.frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: row.text))
            } else {
                label.accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: row.text))
                    .accessibilityAddTraits(.isStaticText)
            }
        }
        .accessibilityIdentifier(key)
        .modifier(ForecastTargetFocus(binding: row.action == .airInfo("aqi") ? semanticFocus : nil, key: key))
    }

}

/// `.main-box-summary`: centered lines of 21 pt text on 24 pt lines, broken where CoreText's typesetter breaks them
/// (ICU line breaking, as WebKit: between words, and between Hangul syllables where a word is too long).
struct SummaryLines: View {
    let text: String
    let colors: WeatherColors
    let s: TextScale
    let width: CGFloat

    static func lines(_ text: String, size: CGFloat, width: CGFloat) -> [String] {
        guard !text.isEmpty else { return [""] }
        let attributed = NSAttributedString(string: text, attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateUIFontForLanguage(.system, size, nil)!])
        let typesetter = CTTypesetterCreateWithAttributedString(attributed)
        let units = text.utf16.count
        var start = 0
        var out: [String] = []
        let utf16 = Array(text.utf16)
        while start < units {
            let count = CTTypesetterSuggestLineBreak(typesetter, start, Double(width))
            let end = min(units, start + max(count, 1))
            var line = String(decoding: utf16[start..<end], as: UTF16.self)
            while line.hasSuffix(" ") { line.removeLast() }
            out.append(line)
            start = end
        }
        return out
    }

    var body: some View {
        let size = s(21), lineHeight = s(24)
        VStack(spacing: 0) {
            ForEach(Array(Self.lines(text, size: size, width: width).enumerated()), id: \.offset) { _, line in
                let m = CssLine.metrics([CssRun(text: line, size: size)])
                // The 24 pt line holds the text's own box centered on it (`line-height` larger or smaller than the box).
                CssLine(runs: [CssRun(text: line, size: size)], color: colors.headerText, outline: colors.headerOutline)
                    .offset(y: (lineHeight - (m.ascent + m.descent)) / 2)
                    .frame(height: lineHeight, alignment: .top)
            }
        }
    }
}

/// `[photo-url]`: the photo under a dark veil fading to white at its bottom, at 0.8 opacity, covering the block from its
/// top left (`background-size: cover`); `img/bg.png` when the photo does not load.
private struct PhotoBox: View {
    let url: URL

    var body: some View {
        GeometryReader { g in
            AsyncImage(url: url) { phase in
                switch phase {
                case .success(let image):
                    ZStack {
                        image.resizable().aspectRatio(contentMode: .fill).frame(width: g.size.width, height: g.size.height,
                                                                                 alignment: .topLeading).clipped()
                        LinearGradient(stops: [.init(color: .black.opacity(0.3), location: 0),
                                               .init(color: .black.opacity(0.3), location: 0.95),
                                               .init(color: .white.opacity(0.9), location: 1)],
                                       startPoint: .top, endPoint: .bottom)
                    }
                case .failure:
                    if let bg = ChartImages.shared["img/bg.png"] {
                        bg.resizable().aspectRatio(contentMode: .fill).frame(width: g.size.width, height: g.size.height,
                                                                              alignment: .topLeading).clipped()
                    }
                default:
                    Color.clear
                }
            }
        }
        .opacity(0.8)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// An image of the theme's weather or icon folder (client/www/data/theme.js), `height` high with its own aspect; nothing
/// for an image the Cordova app does not have either.
struct ThemeImage: View {
    let image: PageImage
    let theme: Theme
    let height: CGFloat

    var body: some View {
        let path = (image.weather ? theme.weather : theme.icons) + "/" + image.name
        if let ui = TWResources.url(path).flatMap({ UIImage(contentsOfFile: $0.path) }) {
            Image(uiImage: ui).resizable().interpolation(.high)
                .frame(width: height * ui.size.width / max(ui.size.height, 1), height: height)
                .accessibilityHidden(true)
        } else {
            Color.clear.frame(width: 0, height: height)
        }
    }
}

// MARK: - Cards

/// A `.card`: 10 pt of padding above and below, the title (15 pt, `.card-title`, 5 pt from the sides, 10 pt above the
/// table) and the table.
struct Card<Body: View>: View {
    struct Accessibility {
        let identifier: String
        let label: String
        let value: String
    }

    let title: String?
    let colors: WeatherColors
    let s: TextScale
    var action: (() -> Void)? = nil
    private let accessibility: Accessibility?
    @ViewBuilder let body_: () -> Body
    @Environment(\.shellInsets) private var insets

    init(title: String?, colors: WeatherColors, s: TextScale, action: (() -> Void)? = nil,
         accessibility: Accessibility? = nil, @ViewBuilder _ body: @escaping () -> Body) {
        self.title = title
        self.colors = colors
        self.s = s
        self.action = action
        self.accessibility = accessibility
        self.body_ = body
    }

    var body: some View {
        Group {
            if let accessibility {
                content
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(accessibility.label)
                    .accessibilityValue(accessibility.value)
                    .accessibilityIdentifier(accessibility.identifier)
            } else {
                content
            }
        }
        .padding(.leading, insets.leading)
        .padding(.trailing, insets.trailing)
        .background(colors.card.color)
        .cardShadow()
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title {
                FitLine(runs: [CssRun(text: title, size: s(WeatherMetrics.cardTitle))], color: colors.cardTitle, alignment: .leading)
                    .padding(.horizontal, 5)
                    .padding(.bottom, 10)
            }
            Group {
                if let action {
                    body_().contentShape(Rectangle()).onTapGesture(perform: action).accessibilityAddTraits(.isButton)
                } else {
                    body_()
                }
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.vertical, WeatherMetrics.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// `.rowgroup-vspacing-aqi-box`: equal cells side by side, each a 15 pt heading, 5 pt, a 32 pt sentiment glyph on its
/// 37 pt line, the grade and the value under it. `perform` nil: the table as a whole is the target.
private struct AqiTable: View {
    let cells: [AqiCell]
    let colors: WeatherColors
    let s: TextScale
    let perform: ((PageAction) -> Void)?
    var accessibilityPrefix: String? = nil

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(cells.enumerated()), id: \.offset) { index, cell in
                let grade = colors.forced ?? WeatherColors.grade(cell.color) ?? colors.text
                VStack(spacing: 0) {
                    FitLine(runs: [CssRun(text: cell.heading, size: s(15))], color: colors.text)
                    Spacer().frame(height: 5)
                    GlyphText(glyph: cell.glyph, size: 32, color: grade)
                        .frame(height: WeatherMetrics.aqiGlyphLine - 17 + s(17), alignment: .top)
                    FitLine(runs: [CssRun(text: cell.grade, size: s(17))], color: grade)
                    if !cell.value.isEmpty {
                        FitLine(runs: runs(cell.value, base: s(17), colors: colors, s: s), color: colors.text, strut: s(17))
                    }
                }
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
                .onTapGesture { if let perform, let action = cell.action { perform(action) } }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(([cell.heading, cell.grade] + cell.value.map(\.text)).joined(separator: " "))
                .accessibilityIdentifier(accessibilityPrefix.map { "\($0)-\(index)" } ?? "forecast-air-value")
            }
        }
    }
}

/// A glyph of an icon font on a line of its own size (`<i class="material-icons">`, line-height 1).
struct GlyphText: View {
    let glyph: String
    let size: CGFloat
    let color: CssColor
    var face: CssRun.Face = .material

    var body: some View {
        Text(glyph).font(face == .material ? Glyphs.material(size) : Glyphs.ionicons(size))
            .foregroundStyle(color.color)
            .frame(height: size)
            .fixedSize()
            .accessibilityHidden(true)
    }
}

/// A row's runs: the row's font, `<small>` at 0.8 of `base`, `.sub-text` at 13 pt, its `<small>` at 10.4 pt, links and
/// the Ionicons arrow after a link.
func runs(_ runs: [TextRun], base: CGFloat, colors: WeatherColors, s: TextScale) -> [CssRun] {
    runs.map { run in
        switch run.style {
        case .plain: CssRun(text: run.text, size: base, color: colors.forced ?? WeatherColors.grade(run.color))
        case .small: CssRun(text: run.text, size: base * 0.8)
        case .sub: CssRun(text: run.text, size: s(13), color: colors.forced ?? colors.subText)
        case .subSmall: CssRun(text: run.text, size: s(10.4), color: colors.forced ?? colors.subText)
        case .link: CssRun(text: run.text, size: base, color: colors.forced ?? colors.link)
        case .linkArrow: CssRun(text: run.text, size: base, color: colors.forced ?? colors.link, face: .ionicons)
        }
    }
}

/// The height of a table row of a 24 pt image and 17 pt text (24.516 pt at the default size).
func rowHeight(_ s: TextScale) -> CGFloat {
    let line = CssLine.metrics([CssRun(text: "가", size: s(17))])
    return max(24 + WeatherMetrics.rowImageTop, line.ascent + line.descent + WeatherMetrics.rowExtra)
}

/// A line of CSS text, or, when it does not fit the width offered (larger text in a narrow window), the same runs
/// wrapped within it, as WebKit wraps a block's text (CODEX-IN08-2). At the sizes the captures cover the line fits, and
/// it is the `CssLine` itself.
private struct FitLine: View {
    let runs: [CssRun]
    let color: CssColor
    var strut: CGFloat? = nil
    var alignment: TextAlignment = .center

    var body: some View {
        ViewThatFits(in: .horizontal) {
            CssLine(runs: runs, color: color, strut: strut)
            CssLine(runs: runs, color: color).text
                .multilineTextAlignment(alignment)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A table cell's text on one line, or, when it is wider than `cap` (larger text in a narrow window), wrapped within
/// `cap` as WebKit wraps a table that does not fit (CODEX-IN08-2).
private struct TableText: View {
    let runs: [CssRun]
    let color: CssColor
    let cap: CGFloat

    var body: some View {
        if CssLine.width(runs) <= cap {
            CssLine(runs: runs, color: color)
        } else {
            CssLine(runs: runs, color: color).text
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: max(cap, 1), alignment: .leading)
        }
    }
}

/// `.colgroup-box` of the detail weather card: rows of a 24 pt image (8 pt margins) and its text, as one centered table.
private struct WeatherRows: View {
    let rows: [WeatherRow]
    let theme: Theme
    let colors: WeatherColors
    let s: TextScale
    /// The page's width: a row's text wraps within it.
    let width: CGFloat
    let perform: (PageAction) -> Void

    var body: some View {
        let height = rowHeight(s)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                if let pollen = row.pollen {
                    PollenButton(row: row, theme: theme, colors: colors, s: s, width: width) { perform(.pollen(pollen)) }
                } else {
                    HStack(alignment: .top, spacing: 0) {
                        ThemeImage(image: row.image, theme: theme, height: 24)
                            .padding(.horizontal, 8)
                            .padding(.top, height - 24)
                        // The white space between the image and the text (`<img> <span>`).
                        TableText(runs: [CssRun(text: " ", size: s(17))] + runs(row.text, base: s(17), colors: colors, s: s),
                                  color: colors.forced ?? colors.text, cap: width - 40)
                            .padding(.top, WeatherMetrics.rowTextTop)
                    }
                    .frame(minHeight: height, alignment: .top)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(row.text.map(\.text).joined())
                    .accessibilityIdentifier("forecast-detail-\(row.image.name)")
                }
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// The pollen row: an Ionic clear button (bold 15 pt at 0.87 opacity, 47 pt high, 12 pt padding) with the image, the
/// risk and an information glyph; it opens the pollen popup.
private struct PollenButton: View {
    let row: WeatherRow
    let theme: Theme
    let colors: WeatherColors
    let s: TextScale
    let width: CGFloat
    let action: () -> Void

    var body: some View {
        let color = colors.forced ?? CssColor(0x444444)
        let pollenRuns = runs(row.text, base: s(15), colors: colors, s: s).map { var r = $0; r.weight = .bold; return r }
            + [CssRun(text: " " + Glyphs.informationOutline, size: s(15), face: .ionicons)]
        Button(action: action) {
            HStack(spacing: 0) {
                ThemeImage(image: row.image, theme: theme, height: 24).padding(.horizontal, 8)
                TableText(runs: pollenRuns, color: color, cap: max(1, width - 64))
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 47)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(0.87)
        .accessibilityIdentifier("forecast-pollen")
    }
}

private struct ChartVisitKey: Hashable {
    let visit: Int
    let resize: Int
}

enum HeaderSwipe {
    enum Action: Equatable {
        case next, previous
    }

    static func action(startX: CGFloat, width: CGFloat, translation: CGSize, predictedWidth: CGFloat) -> Action? {
        guard startX >= 0, startX <= width, abs(translation.width) > abs(translation.height) else { return nil }
        if predictedWidth < -60 { return .next }
        if predictedWidth > 60 { return .previous }
        return nil
    }
}

extension View {
    /// Header place-swipe restricted to the padded content column so trailing/side system insets stay inert background.
    func headerSwipe(width: CGFloat, previous: @escaping () -> Void, next: @escaping () -> Void) -> some View {
        contentShape(Rectangle())
            .simultaneousGesture(DragGesture(minimumDistance: 20).onEnded { value in
                switch HeaderSwipe.action(
                    startX: value.startLocation.x,
                    width: width,
                    translation: value.translation,
                    predictedWidth: value.predictedEndTranslation.width
                ) {
                case .next: next()
                case .previous: previous()
                case nil: break
                }
            })
    }
}

/// `.colgroup-box` of the detail AQI card: the labels' column and the values' column (a 24 pt glyph with 8 pt margins and
/// the text), centered as one table.
struct AirRows: View {
    let rows: [AirRow]
    let colors: WeatherColors
    let s: TextScale
    /// The page's width: the labels take at most 40 % of it, the values wrap within the rest.
    let width: CGFloat
    let perform: (PageAction) -> Void

    var body: some View {
        let height = rowHeight(s)
        let text = colors.forced ?? colors.text
        let widest = rows.map { CssLine.width([CssRun(text: $0.label, size: s(17))]) }.max() ?? 0
        let labelWidth = min(widest, width * 0.4)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(alignment: .top, spacing: 0) {
                    TableText(runs: [CssRun(text: row.label, size: s(17))], color: text, cap: labelWidth)
                        .padding(.top, WeatherMetrics.rowTextTop)
                        .frame(width: labelWidth, alignment: .leading)
                    GlyphText(glyph: row.glyph, size: 24, color: colors.forced ?? WeatherColors.grade(row.color) ?? text)
                        .padding(.horizontal, 8)
                        .padding(.top, height - 24)
                    TableText(runs: [CssRun(text: " ", size: s(17))] + runs(row.text, base: s(17), colors: colors, s: s), color: text,
                              cap: width - labelWidth - 40)
                        .padding(.top, WeatherMetrics.rowTextTop)
                }
                .frame(minHeight: height, alignment: .top)
                .contentShape(Rectangle())
                .onTapGesture { if let action = row.action { perform(action) } }
                .accessibilityAddTraits(row.action == nil ? [] : .isButton)
                // The tap's own action for VoiceOver, on rows with one only (#3261, CODEX-3269-10).
                .modifier(RowAction(action: row.action, perform: perform))
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// A row's page action as its VoiceOver default action, the closure its tap runs; a row without one gets none.
private struct RowAction: ViewModifier {
    let action: PageAction?
    let perform: (PageAction) -> Void

    func body(content: Content) -> some View {
        if let action {
            content.accessibilityAction { perform(action) }
        } else {
            content
        }
    }
}

/// The legacy daily dust rows (S04, without `dailyAqiForecast`): the day over two columns with a divider, then PM2.5,
/// PM10 and, when sent, ozone.
private struct DustRows: View {
    let rows: [DustRow]
    let colors: WeatherColors
    let s: TextScale
    let perform: (PageAction) -> Void

    var body: some View {
        VStack(spacing: 10) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                GeometryReader { g in
                    let unit = g.size.width / CGFloat(2 + row.cells.count)
                    HStack(alignment: .top, spacing: 0) {
                        VStack(spacing: 0) {
                            CssLine(runs: [CssRun(text: row.weekday, size: s(15))], color: colors.text)
                            Spacer().frame(height: 5)
                            VStack(spacing: 0) {
                                CssLine(runs: [CssRun(text: row.date, size: s(32))], color: colors.forced ?? colors.text)
                                CssLine(runs: [CssRun(text: row.dayString, size: s(17), weight: .bold)], color: colors.forced ?? colors.text)
                            }
                            .frame(maxWidth: .infinity)
                            .overlay(alignment: .trailing) { colors.divider.color.frame(width: 1) }
                        }
                        .frame(width: unit * 2)
                        ForEach(Array(row.cells.enumerated()), id: \.offset) { _, cell in
                            let grade = colors.forced ?? WeatherColors.grade(cell.color) ?? colors.text
                            VStack(spacing: 0) {
                                FitLine(runs: [CssRun(text: cell.heading, size: s(15))], color: colors.text)
                                Spacer().frame(height: 5)
                                GlyphText(glyph: cell.glyph, size: 32, color: grade).frame(height: WeatherMetrics.aqiGlyphLine, alignment: .top)
                                FitLine(runs: [CssRun(text: cell.grade, size: s(17))], color: grade)
                            }
                            .frame(width: unit)
                            .contentShape(Rectangle())
                            .onTapGesture { if let action = cell.action { perform(action) } }
                        }
                    }
                }
                .frame(height: s(19) + 5 + max(WeatherMetrics.aqiGlyphLine + s(22), s(38) + s(22)))
            }
        }
    }
}

/// `.card-scroll` with `.rowgroup-vspacing-box`: a day per cell, at least 132 pt wide with 5 pt padding, wider for longer
/// texts (`white-space: nowrap`), scrolling when wider than the page; each cell has the calendar title (24 pt in) and
/// rows 10 pt apart of a 24 pt image (8 pt to the text), a 15 pt value and its 13 pt label.
private struct DayCells: View {
    let days: [DayCell]
    let theme: Theme
    let colors: WeatherColors
    let s: TextScale
    let scrolls: Bool
    var targetDate: String?
    @State private var revealedDate: String?
    private var selectedDate: String? { days.first { targetDate != nil && $0.date == targetDate }?.date }


    var body: some View {
        GeometryReader { g in
            let row = HStack(alignment: .top, spacing: 0) {
                ForEach(Array(days.enumerated()), id: \.offset) { _, day in
                    // A cell as wide as its widest line when that is more than its share (WebKit's table column; the
                    // English labels, IN-18): without `fixedSize` the frame kept the share and the labels ran into the
                    // next cell.
                    cell(day).frame(minWidth: cellWidth(g.size.width), alignment: .topLeading)
                        .fixedSize(horizontal: true, vertical: false)
                        .background(selectedDate != nil && day.date == selectedDate ? Color.accentColor.opacity(0.18) : Color.clear)
                        .accessibilityAddTraits(selectedDate != nil && day.date == selectedDate ? [.isSelected] : [])
                        .accessibilityIdentifier("forecast-day-\(day.date ?? "")")
                        .id(day.date)
                }
            }
            if scrolls {
                ScrollViewReader { proxy in
                    ScrollView(.horizontal, showsIndicators: false) { row }.withoutShellBottomInset()
                        .onChange(of: selectedDate, initial: true) { _, date in
                            if let date, revealedDate != date {
                                proxy.scrollTo(Optional(date), anchor: .leading)
                                revealedDate = date
                            }
                        }
                }
            } else {
                row
            }
        }
        .frame(height: height)
    }

    /// `min-width: 132px` per cell, and the table at least the card's width (`min-width: 100%`).
    private func cellWidth(_ width: CGFloat) -> CGFloat {
        days.isEmpty ? WeatherMetrics.dayCellMin : max(WeatherMetrics.dayCellMin, width / CGFloat(days.count))
    }

    private var line15: CGFloat { let m = CssLine.metrics([CssRun(text: "가", size: s(15))]); return m.ascent + m.descent }

    private var rowHeight: CGFloat { line15 * 2 }

    private var height: CGFloat {
        let rows = days.map(\.rows.count).max() ?? 0
        return line15 + CGFloat(rows) * (10 + rowHeight)
    }

    private func cell(_ day: DayCell) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CssLine(runs: [CssRun(text: Glyphs.calendar, size: s(15), face: .ionicons), CssRun(text: " " + day.title, size: s(15))],
                    color: colors.text, strut: s(15))
                .padding(.leading, 24)
            ForEach(Array(day.rows.enumerated()), id: \.offset) { _, r in
                HStack(alignment: .center, spacing: 0) {
                    ThemeImage(image: r.image, theme: theme, height: 24).padding(.trailing, 8)
                    VStack(alignment: .leading, spacing: 0) {
                        CssLine(runs: runs(r.value, base: s(15), colors: colors, s: s), color: colors.text, strut: s(15))
                        CssLine(runs: [CssRun(text: r.label, size: s(13))], color: colors.forced ?? colors.subText, strut: s(15))
                    }
                }
                .frame(height: rowHeight)
                .padding(.top, 10)
            }
        }
        .padding(.horizontal, 5)
    }
}

/// The data-source notice under the cards: the Dark Sky image (160 pt wide) or the Visual Crossing link (12 pt) on an
/// 18 pt line; a tap opens the provider's page.
private struct AttributionView: View {
    let attribution: Attribution
    let colors: WeatherColors
    let s: TextScale
    let open: () -> Void

    var body: some View {
        Group {
            switch attribution {
            case .darkSky:
                if let image = TWResources.url("img/poweredby_darksky.png").flatMap({ UIImage(contentsOfFile: $0.path) }) {
                    Image(uiImage: image).resizable().interpolation(.high)
                        .frame(width: 160, height: 160 * image.size.height / max(image.size.width, 1))
                }
            case .visualCrossing:
                FitLine(runs: [CssRun(text: Attribution.visualCrossingText, size: s(12))], color: colors.attributionLink, strut: s(14))
            }
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .accessibilityAddTraits(.isLink)
        // The tap's own action for VoiceOver (#3261: a link that could not be activated).
        .accessibilityAction { open() }
        .accessibilityIdentifier("forecast-attribution")
    }
}
