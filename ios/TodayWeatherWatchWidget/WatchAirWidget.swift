import AppIntents
import SwiftUI
import TWWatch
import WidgetKit

enum WatchAirPollutantOption: String, AppEnum {
    case pm25
    case pm10

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "대기질 항목"
    static let caseDisplayRepresentations: [WatchAirPollutantOption: DisplayRepresentation] = [
        .pm25: "초미세먼지 (PM2.5)",
        .pm10: "미세먼지 (PM10)",
    ]

    var pollutant: WatchPollutant {
        switch self {
        case .pm25: .pm25
        case .pm10: .pm10
        }
    }
}

struct WatchAirConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "대기질"
    static let description = IntentDescription("선택한 오염물질의 등급과 관측 시각을 확인합니다.")

    @Parameter(title: "대기질 항목", default: .pm25)
    var pollutant: WatchAirPollutantOption

    init() {}

    init(pollutant: WatchAirPollutantOption) {
        self.pollutant = pollutant
    }
}

struct WatchAirEntry: TimelineEntry {
    let date: Date
    let selection: WatchPlaceSelection
    let pollutant: WatchPollutant
    let presentation: WatchAirPresentation?
    let route: WatchRoute
    let placeRemoved: Bool

    init(
        date: Date,
        selection: WatchPlaceSelection,
        pollutant: WatchPollutant,
        presentation: WatchAirPresentation?,
        route: WatchRoute,
        placeRemoved: Bool = false
    ) {
        self.date = date
        self.selection = selection
        self.pollutant = pollutant
        self.presentation = presentation
        self.route = route
        self.placeRemoved = placeRemoved
    }

    init(_ data: WatchAirTimelineEntryData) {
        self.init(
            date: data.date,
            selection: data.selection,
            pollutant: data.pollutant,
            presentation: data.presentation,
            route: data.route,
            placeRemoved: data.placeRemoved
        )
    }
}

/// F3 air complication provider for the configured pollutant (PM2.5 by default).
struct WatchAirProvider: AppIntentTimelineProvider {
    private let store = WatchSnapshotStore.shared

    func placeholder(in context: Context) -> WatchAirEntry {
        sampleEntry(pollutant: .pm25)
    }

    func snapshot(for configuration: WatchAirConfiguration, in context: Context) async -> WatchAirEntry {
        let now = Date()
        let pollutant = configuration.pollutant.pollutant
        switch WatchTimelinePlanner.airSnapshotDecision(
            store: store,
            pollutant: pollutant,
            isPreview: context.isPreview,
            now: now
        ) {
        case .snapshot(let presentation, let selection):
            return WatchAirEntry(date: now, selection: selection, pollutant: pollutant, presentation: presentation, route: presentation.route)
        case .previewPlaceholder:
            return sampleEntry(pollutant: pollutant)
        case .emptyNeedsRefresh(let selection, let route):
            return WatchAirEntry(date: now, selection: selection, pollutant: pollutant, presentation: nil, route: route)
        case .placeRemoved(let selection, let route):
            return WatchAirEntry(
                date: now,
                selection: selection,
                pollutant: pollutant,
                presentation: nil,
                route: route,
                placeRemoved: true
            )
        }
    }

    func timeline(for configuration: WatchAirConfiguration, in context: Context) async -> Timeline<WatchAirEntry> {
        let baseURL = WatchWeatherClient.serverURL(in: .main)
        let coordinator = baseURL.map { url in
            WatchWidgetCoordinatorCache.shared.coordinator(for: url, store: store)
        }
        let planned = await WatchTimelinePlanner.buildAirTimeline(
            store: store,
            coordinator: coordinator,
            serverURL: baseURL,
            pollutant: configuration.pollutant.pollutant
        )
        let nextReload = Date().addingTimeInterval(30 * 60)
        return Timeline(entries: planned.map(WatchAirEntry.init), policy: .after(nextReload))
    }

    func recommendations() -> [AppIntentRecommendation<WatchAirConfiguration>] {
        [
            AppIntentRecommendation(intent: WatchAirConfiguration(pollutant: .pm25), description: "초미세먼지 (PM2.5)"),
            AppIntentRecommendation(intent: WatchAirConfiguration(pollutant: .pm10), description: "미세먼지 (PM10)"),
        ]
    }

    private func sampleEntry(pollutant: WatchPollutant) -> WatchAirEntry {
        let now = Date()
        func reading(_ pollutant: WatchPollutant, _ value: Double, _ grade: Int, _ text: String) -> WatchPollutantReading {
            WatchPollutantReading(pollutant: pollutant, concentration: value, unit: "㎍/㎥", grade: grade, gradeText: text, observedAt: now)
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
            air: WatchAirQualityReading(
                standardID: "airkorea",
                source: "airkorea",
                stationName: "성수동",
                pm25: reading(.pm25, 41, 3, "나쁨"),
                pm10: reading(.pm10, 42, 2, "보통")
            )
        )
        let presentation = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: pollutant, now: now)
        return WatchAirEntry(date: now, selection: .currentLocation, pollutant: pollutant, presentation: presentation, route: presentation.route)
    }
}

struct WatchAirComplicationView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WatchAirEntry

    var body: some View {
        Group {
            if entry.placeRemoved {
                WatchPlaceRemovedComplication(placeName: entry.selection.displayName)
            } else {
                switch family {
                case .accessoryCircular:
                    circularView
                default:
                    rectangularView
                }
            }
        }
        .widgetURL(entry.route.url)
        .containerBackground(.fill.tertiary, for: .widget)
    }

    private var shortLabel: String {
        WatchAirFormatter.shortLabel(entry.pollutant)
    }

    @ViewBuilder
    private var rectangularView: some View {
        if let presentation = entry.presentation {
            VStack(alignment: .leading, spacing: 2) {
                if let secondary = presentation.rectangularSecondary {
                    Text(secondary)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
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
                Text("\(entry.selection.displayName) · \(shortLabel)")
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
            .accessibilityLabel(emptyVoiceOver)
        }
    }

    @ViewBuilder
    private var circularView: some View {
        if let presentation = entry.presentation {
            let compact = presentation.compactCircular
            VStack(spacing: 1) {
                Text(compact.label)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                if compact.isRefreshIndicator {
                    Image(systemName: presentation.freshness == .unknownTime ? "clock.badge.questionmark" : "arrow.clockwise")
                        .font(.caption.weight(.semibold))
                        .widgetAccentable()
                        .accessibilityHidden(true)
                    Text(compact.value)
                        .font(.caption2.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                } else {
                    Text(compact.value)
                        .font(.system(.headline, design: .rounded).weight(.bold))
                        .widgetAccentable()
                        .lineLimit(1)
                        .minimumScaleFactor(0.55)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(presentation.voiceOverText)
        } else {
            VStack(spacing: 1) {
                Text(shortLabel)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Image(systemName: "arrow.clockwise")
                    .font(.caption)
                    .widgetAccentable()
                    .accessibilityHidden(true)
                Text("갱신")
                    .font(.caption2.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(emptyVoiceOver)
        }
    }

    private var emptyVoiceOver: String {
        "\(entry.selection.displayName), \(entry.pollutant == .pm25 ? "초미세먼지" : "미세먼지"), 자료 없음, 갱신 필요."
    }

    private func icon(for presentation: WatchAirPresentation) -> String {
        switch presentation.freshness {
        case .expired: "arrow.clockwise"
        case .unknownTime: "clock.badge.questionmark"
        case .normal, .dated: presentation.suppressesLiveValue ? "aqi.low" : "aqi.medium"
        }
    }
}

struct WatchAirWidget: Widget {
    let kind = "TodayWeatherWatchAir"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: WatchAirConfiguration.self,
            provider: WatchAirProvider()
        ) { entry in
            WatchAirComplicationView(entry: entry)
        }
        .configurationDisplayName("대기질")
        .description("선택한 오염물질의 등급과 관측 시각을 확인합니다.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular])
    }
}
