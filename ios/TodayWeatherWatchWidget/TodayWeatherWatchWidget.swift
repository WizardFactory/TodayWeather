import AppIntents
import SwiftUI
import TWWatch
import WidgetKit

struct WatchDepartureConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "기온 · 어제 비교"
    static let description = IntentDescription("현재 기온과 어제 이맘때 비교를 확인합니다.")
}

struct WatchDepartureEntry: TimelineEntry {
    let date: Date
    let selection: WatchPlaceSelection
    let presentation: WatchDeparturePresentation?
    let route: WatchRoute
    /// The selected saved place was removed by the phone catalog; the tap opens W4.
    let placeRemoved: Bool

    init(
        date: Date,
        selection: WatchPlaceSelection,
        presentation: WatchDeparturePresentation?,
        route: WatchRoute,
        placeRemoved: Bool = false
    ) {
        self.date = date
        self.selection = selection
        self.presentation = presentation
        self.route = route
        self.placeRemoved = placeRemoved
    }

    init(_ data: WatchWidgetTimelineEntryData) {
        self.date = data.date
        self.selection = data.selection
        self.presentation = data.presentation
        self.route = data.route
        self.placeRemoved = data.placeRemoved
    }
}

/// Shared per-server coordinator cache so consecutive WidgetKit timeline reloads, and the F1, F2 and F3
/// widgets, reuse one actor and deduplicate their in-flight refreshes.
final class WatchWidgetCoordinatorCache: @unchecked Sendable {
    static let shared = WatchWidgetCoordinatorCache()

    private let lock = NSLock()
    private var coordinators: [String: WatchRefreshCoordinator] = [:]

    func coordinator(for baseURL: String, store: WatchSnapshotStore) -> WatchRefreshCoordinator {
        lock.withLock {
            if let existing = coordinators[baseURL] {
                return existing
            }
            let created = WatchRefreshCoordinator(client: WatchWeatherClient(baseURL: baseURL), store: store)
            coordinators[baseURL] = created
            return created
        }
    }
}

/// WidgetKit AppIntentTimelineProvider for F1 Departure complications.
/// Reads shared Watch App Group snapshots (`TWWatch`) without any phone-visit gate.
/// For `.currentLocation`, renders the Watch-local cached snapshot with freshness transitions
/// rather than refetching against an old response's echoed coordinates.
struct WatchDepartureProvider: AppIntentTimelineProvider {
    private let store = WatchSnapshotStore.shared

    func placeholder(in context: Context) -> WatchDepartureEntry {
        let sampleNow = Date()
        let kst = TimeZone(identifier: "Asia/Seoul") ?? .gmt
        let sampleCivilDate = WatchDepartureFormatter.civilDateString(for: sampleNow, timeZone: kst)
        let sampleSnapshot = WatchWeatherSnapshot(
            placeID: WatchPlaceSelection.currentLocationID,
            selection: .currentLocation,
            requestIdentity: "placeholder",
            resolvedName: "성수동",
            resolvedAddress: "서울특별시 성동구 성수동",
            country: "KR",
            coordinate: WatchCoordinate(lat: 37.54, long: 127.05),
            timeZoneID: "Asia/Seoul",
            units: .mobileDefault,
            source: .kma,
            fetchedAt: sampleNow,
            departure: WatchDepartureReading(
                currentTemperature: 8,
                temperatureUnit: "C",
                temperatureObservedAt: sampleNow,
                observationSource: "KMA_STATION_LIVE",
                observationStationID: "108",
                yesterdayComparison: WatchYesterdayComparison(
                    delta: -3,
                    direction: .colder,
                    temperatureUnit: "C",
                    yesterdayDate: "2026-11-07",
                    yesterdayHour: 8
                ),
                dailyRange: WatchDailyTemperatureRange(low: 4, high: 12, civilDate: sampleCivilDate),
                skyIcon: "sun",
                weatherSummary: "맑음"
            )
        )
        let presentation = WatchDepartureFormatter.format(snapshot: sampleSnapshot, now: sampleNow)
        return WatchDepartureEntry(
            date: sampleNow,
            selection: .currentLocation,
            presentation: presentation,
            route: presentation.route
        )
    }

    func snapshot(for configuration: WatchDepartureConfiguration, in context: Context) async -> WatchDepartureEntry {
        let now = Date()
        switch WatchTimelinePlanner.snapshotDecision(store: store, isPreview: context.isPreview, now: now) {
        case .snapshot(let presentation, let selection):
            return WatchDepartureEntry(
                date: now,
                selection: selection,
                presentation: presentation,
                route: presentation.route
            )
        case .previewPlaceholder:
            return placeholder(in: context)
        case .emptyNeedsRefresh(let selection, let route):
            return WatchDepartureEntry(
                date: now,
                selection: selection,
                presentation: nil,
                route: route
            )
        case .placeRemoved(let selection, let route):
            return WatchDepartureEntry(date: now, selection: selection, presentation: nil, route: route, placeRemoved: true)
        }
    }

    func timeline(for configuration: WatchDepartureConfiguration, in context: Context) async -> Timeline<WatchDepartureEntry> {
        let baseURL = WatchWeatherClient.serverURL(in: .main)
        let coordinator = baseURL.map { url in
            WatchWidgetCoordinatorCache.shared.coordinator(for: url, store: store)
        }
        let planned = await WatchTimelinePlanner.buildTimeline(
            store: store,
            coordinator: coordinator,
            serverURL: baseURL
        )
        let entries = planned.map(WatchDepartureEntry.init)
        let nextReload = Date().addingTimeInterval(30 * 60)
        return Timeline(entries: entries, policy: .after(nextReload))
    }

    func recommendations() -> [AppIntentRecommendation<WatchDepartureConfiguration>] {
        [
            AppIntentRecommendation(
                intent: WatchDepartureConfiguration(),
                description: "기온 · 어제 비교"
            )
        ]
    }
}

struct WatchDepartureComplicationView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WatchDepartureEntry

    var body: some View {
        Group {
            if entry.placeRemoved {
                WatchPlaceRemovedComplication(placeName: entry.selection.displayName)
            } else {
                switch family {
                case .accessoryRectangular:
                    rectangularView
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
                    rectangularIcon(for: presentation)
                        .font(.caption.weight(.semibold))
                        .widgetAccentable()
                        .accessibilityHidden(true)
                    Text(presentation.rectangularPrimary)
                        .font(.headline)
                        .widgetAccentable()
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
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
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(entry.selection.displayName), 날씨 자료 없음, 갱신 필요.")
        }
    }

    @ViewBuilder
    private var circularView: some View {
        if let presentation = entry.presentation {
            let compact = presentation.compactCircular
            ViewThatFits(in: .vertical) {
                circularContent(compact: compact, freshness: presentation.freshness, includeLabel: true)
                circularContent(compact: compact, freshness: presentation.freshness, includeLabel: false)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(presentation.voiceOverText)
        } else {
            VStack(spacing: 1) {
                Image(systemName: "arrow.clockwise")
                    .font(.caption)
                    .widgetAccentable()
                    .accessibilityHidden(true)
                Text("갱신")
                    .font(.caption2.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(entry.selection.displayName), 갱신 필요.")
        }
    }

    @ViewBuilder
    private func circularContent(
        compact: WatchCompactCircularPresentation,
        freshness: WatchFreshness,
        includeLabel: Bool
    ) -> some View {
        VStack(spacing: 1) {
            if compact.isRefreshIndicator {
                Image(systemName: freshness == .unknownTime ? "clock.badge.questionmark" : "arrow.clockwise")
                    .font(.caption.weight(.semibold))
                    .widgetAccentable()
                    .accessibilityHidden(true)
                Text(compact.value)
                    .font(.caption2.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            } else {
                if includeLabel {
                    Text(compact.label)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                Text(compact.value)
                    .font(.system(.headline, design: .rounded).weight(.bold))
                    .widgetAccentable()
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                if let delta = compact.deltaIndicator {
                    Text(delta)
                        .font(.caption2.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                }
            }
        }
    }

    @ViewBuilder
    private func rectangularIcon(for presentation: WatchDeparturePresentation) -> some View {
        switch presentation.freshness {
        case .expired:
            Image(systemName: "arrow.clockwise")
        case .unknownTime:
            Image(systemName: "clock.badge.questionmark")
        case .normal, .dated:
            switch presentation.comparisonDirection {
            case .warmer:
                Image(systemName: "arrow.up.right")
            case .colder:
                Image(systemName: "arrow.down.right")
            case .same:
                Image(systemName: "equal")
            case nil:
                Image(systemName: "thermometer.medium")
            }
        }
    }
}

struct WatchDepartureWidget: Widget {
    let kind = "TodayWeatherWatchDeparture"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: WatchDepartureConfiguration.self,
            provider: WatchDepartureProvider()
        ) { entry in
            WatchDepartureComplicationView(entry: entry)
        }
        .configurationDisplayName("기온 · 어제 비교")
        .description("현재 기온과 어제 이맘때 비교를 확인합니다.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular])
    }
}

@main
struct TodayWeatherWatchWidgets: WidgetBundle {
    var body: some Widget {
        WatchDepartureWidget()
        WatchRainWidget()
        WatchAirWidget()
    }
}
