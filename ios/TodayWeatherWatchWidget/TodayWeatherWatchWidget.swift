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
}

/// WidgetKit AppIntentTimelineProvider for F1 Departure complications.
/// Reads shared Watch App Group snapshots (`TWWatch`) and refreshes without any iPhone visit gate.
struct WatchDepartureProvider: AppIntentTimelineProvider {
    private let store = WatchSnapshotStore.shared

    func placeholder(in context: Context) -> WatchDepartureEntry {
        let sampleNow = Date()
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
                dailyRange: WatchDailyTemperatureRange(low: 4, high: 12),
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
        let selection = store.selectedPlace()
        if let cached = store.snapshot(for: selection.id) {
            let presentation = WatchDepartureFormatter.format(snapshot: cached, now: now)
            return WatchDepartureEntry(
                date: now,
                selection: selection,
                presentation: presentation,
                route: presentation.route
            )
        }
        return placeholder(in: context)
    }

    func timeline(for configuration: WatchDepartureConfiguration, in context: Context) async -> Timeline<WatchDepartureEntry> {
        let selection = store.selectedPlace()
        let units = store.units()
        var snapshot = store.snapshot(for: selection.id)

        // Refresh when server URL and coordinates/address are available. Zero phone-visit gate.
        if let baseURL = WatchWeatherClient.serverURL(in: .main) {
            let coordinate = selection.savedCoordinate ?? snapshot?.coordinate
            let canRequest = coordinate != nil || (selection.savedAddress?.isEmpty == false)
            if canRequest {
                let client = WatchWeatherClient(baseURL: baseURL)
                let coordinator = WatchRefreshCoordinator(client: client, store: store)
                if let refreshed = try? await coordinator.refresh(
                    selection: selection,
                    coordinate: coordinate,
                    units: units
                ) {
                    snapshot = refreshed
                }
            }
        }

        let evalNow = Date()
        let entries = buildEntries(selection: selection, snapshot: snapshot, now: evalNow)
        let nextReload = evalNow.addingTimeInterval(30 * 60)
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

    private func buildEntries(
        selection: WatchPlaceSelection,
        snapshot: WatchWeatherSnapshot?,
        now: Date
    ) -> [WatchDepartureEntry] {
        guard let snapshot else {
            let route = WatchRoute.today(placeID: selection.id, metric: .temperature)
            return [WatchDepartureEntry(date: now, selection: selection, presentation: nil, route: route)]
        }

        var dates: [Date] = [now]
        var cursor = now
        while let transition = WatchFreshness.nextTransition(
            observedAt: snapshot.departure.temperatureObservedAt,
            now: cursor
        ) {
            dates.append(transition)
            cursor = transition
        }

        return dates.map { entryDate in
            let presentation = WatchDepartureFormatter.format(snapshot: snapshot, now: entryDate)
            return WatchDepartureEntry(
                date: entryDate,
                selection: selection,
                presentation: presentation,
                route: presentation.route
            )
        }
    }
}

struct WatchDepartureComplicationView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WatchDepartureEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryRectangular:
                rectangularView
            case .accessoryCircular:
                circularView
            default:
                rectangularView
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
                        .accessibilityHidden(true)
                    Text(presentation.rectangularPrimary)
                        .font(.headline)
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
            VStack(spacing: 1) {
                if compact.isRefreshIndicator {
                    Image(systemName: presentation.freshness == .unknownTime ? "clock.badge.questionmark" : "arrow.clockwise")
                        .font(.caption.weight(.semibold))
                        .accessibilityHidden(true)
                    Text(compact.value)
                        .font(.caption2.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                } else {
                    Text(compact.label)
                        .font(.system(size: 9, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Text(compact.value)
                        .font(.system(.headline, design: .rounded).weight(.bold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    if let delta = compact.deltaIndicator {
                        Text(delta)
                            .font(.system(size: 10, weight: .semibold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(presentation.voiceOverText)
        } else {
            VStack(spacing: 1) {
                Image(systemName: "arrow.clockwise")
                    .font(.caption)
                    .accessibilityHidden(true)
                Text("갱신")
                    .font(.caption2.weight(.semibold))
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(entry.selection.displayName), 갱신 필요.")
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
            if presentation.rectangularPrimary.contains("높음") {
                Image(systemName: "arrow.up.right")
            } else if presentation.rectangularPrimary.contains("낮음") {
                Image(systemName: "arrow.down.right")
            } else if presentation.rectangularPrimary.contains("같음") {
                Image(systemName: "equal")
            } else {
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
    }
}
