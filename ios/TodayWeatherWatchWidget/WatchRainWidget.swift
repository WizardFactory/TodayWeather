import AppIntents
import SwiftUI
import TWWatch
import WidgetKit

struct WatchRainConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "시간별 강수"
    static let description = IntentDescription("다음 6시간의 예보 구간별 강수 확률을 확인합니다.")
}

struct WatchRainEntry: TimelineEntry {
    let date: Date
    let selection: WatchPlaceSelection
    let presentation: WatchRainPresentation?
    let route: WatchRoute
    let placeRemoved: Bool

    init(
        date: Date,
        selection: WatchPlaceSelection,
        presentation: WatchRainPresentation?,
        route: WatchRoute,
        placeRemoved: Bool = false
    ) {
        self.date = date
        self.selection = selection
        self.presentation = presentation
        self.route = route
        self.placeRemoved = placeRemoved
    }

    init(_ data: WatchRainTimelineEntryData) {
        self.init(
            date: data.date,
            selection: data.selection,
            presentation: data.presentation,
            route: data.route,
            placeRemoved: data.placeRemoved
        )
    }
}

/// F2 rain complication provider. Reads the Watch-local snapshot shared with F1/F3 and refreshes
/// through the same cached coordinator, without any phone-visit gate.
struct WatchRainProvider: AppIntentTimelineProvider {
    private let store = WatchSnapshotStore.shared

    func placeholder(in context: Context) -> WatchRainEntry {
        let now = Date()
        let kst = TimeZone(identifier: "Asia/Seoul") ?? .gmt
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = kst
        let hourStart = calendar.dateInterval(of: .hour, for: now)?.start ?? now
        let intervals = [0, 20, 70, 30].enumerated().map { index, probability in
            WatchRainInterval(
                start: hourStart.addingTimeInterval(TimeInterval(index) * 3_600),
                cadence: .hourly,
                hasExplicitIntervalBounds: true,
                probability: .known(probability),
                issuedAt: hourStart,
                timeZone: kst
            )
        }
        let snapshot = WatchWeatherSnapshot(
            placeID: WatchPlaceSelection.currentLocationID,
            selection: .currentLocation,
            requestIdentity: "placeholder",
            resolvedName: "성수동",
            resolvedAddress: nil,
            country: "KR",
            coordinate: nil,
            timeZoneID: "Asia/Seoul",
            units: .mobileDefault,
            source: .kma,
            fetchedAt: now,
            departure: WatchDepartureReading(
                currentTemperature: nil,
                temperatureUnit: "C",
                temperatureObservedAt: nil,
                observationSource: nil,
                observationStationID: nil,
                yesterdayComparison: nil,
                dailyRange: nil,
                skyIcon: nil,
                weatherSummary: nil
            ),
            rain: WatchRainForecast(intervals: intervals, issuedAt: hourStart, hasAttributedForecastCycle: true)
        )
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: now)
        return WatchRainEntry(date: now, selection: .currentLocation, presentation: presentation, route: presentation.route)
    }

    func snapshot(for configuration: WatchRainConfiguration, in context: Context) async -> WatchRainEntry {
        let now = Date()
        switch WatchTimelinePlanner.rainSnapshotDecision(store: store, isPreview: context.isPreview, now: now) {
        case .snapshot(let presentation, let selection):
            return WatchRainEntry(date: now, selection: selection, presentation: presentation, route: presentation.route)
        case .previewPlaceholder:
            return placeholder(in: context)
        case .emptyNeedsRefresh(let selection, let route):
            return WatchRainEntry(date: now, selection: selection, presentation: nil, route: route)
        case .placeRemoved(let selection, let route):
            return WatchRainEntry(date: now, selection: selection, presentation: nil, route: route, placeRemoved: true)
        }
    }

    func timeline(for configuration: WatchRainConfiguration, in context: Context) async -> Timeline<WatchRainEntry> {
        let baseURL = WatchWeatherClient.serverURL(in: .main)
        let coordinator = baseURL.map { url in
            WatchWidgetCoordinatorCache.shared.coordinator(for: url, store: store)
        }
        let planned = await WatchTimelinePlanner.buildRainTimeline(
            store: store,
            coordinator: coordinator,
            serverURL: baseURL
        )
        let nextReload = Date().addingTimeInterval(30 * 60)
        return Timeline(entries: planned.map(WatchRainEntry.init), policy: .after(nextReload))
    }

    func recommendations() -> [AppIntentRecommendation<WatchRainConfiguration>] {
        [AppIntentRecommendation(intent: WatchRainConfiguration(), description: "시간별 강수")]
    }
}

struct WatchRainComplicationView: View {
    let entry: WatchRainEntry

    var body: some View {
        Group {
            if entry.placeRemoved {
                WatchPlaceRemovedComplication(placeName: entry.selection.displayName)
            } else if let presentation = entry.presentation {
                VStack(alignment: .leading, spacing: 2) {
                    if let secondary = presentation.rectangularSecondary {
                        // May carry the aggregated hours (`런던 · 22–내일 01시 집계`).
                        Text(secondary)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    HStack(spacing: 4) {
                        Image(systemName: icon(for: presentation))
                            .font(.caption.weight(.semibold))
                            .widgetAccentable()
                            .accessibilityHidden(true)
                        Text(presentation.rectangularPrimary)
                            .font(.headline)
                            .widgetAccentable()
                            .lineLimit(2)
                            .minimumScaleFactor(0.75)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(presentation.voiceOverText)
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.selection.displayName)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Label("갱신 필요", systemImage: "arrow.clockwise")
                        .font(.headline)
                        .widgetAccentable()
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(entry.selection.displayName), 강수 자료 없음, 갱신 필요.")
            }
        }
        .widgetURL(entry.route.url)
        .containerBackground(.fill.tertiary, for: .widget)
    }

    private func icon(for presentation: WatchRainPresentation) -> String {
        switch presentation.status {
        // Only aggregates straddling the window's end: F2 points to the W2 detail.
        case .normal where presentation.highlightedIntervalID == nil: "list.bullet"
        case .normal: "umbrella"
        case .empty: "cloud"
        case .outOfCoverage: "questionmark.circle"
        case .expired: "arrow.clockwise"
        }
    }
}

struct WatchRainWidget: Widget {
    let kind = "TodayWeatherWatchRain"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: WatchRainConfiguration.self,
            provider: WatchRainProvider()
        ) { entry in
            WatchRainComplicationView(entry: entry)
        }
        .configurationDisplayName("시간별 강수")
        .description("다음 6시간의 예보 구간별 강수 확률을 확인합니다.")
        .supportedFamilies([.accessoryRectangular])
    }
}
