import SwiftUI
import WidgetKit

/// The widget's view with its tap's link, which depends on the family it shows in.
private struct WeatherWidgetLinkedView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WeatherWidgetEntry
    let design: WeatherDesign

    var body: some View {
        WeatherWidgetView(entry: entry, design: design).widgetURL(entry.link(family: family).url)
    }
}

struct WeatherProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> WeatherWidgetEntry {
        WeatherWidgetEntry(date: .now, placeID: nil, content: .openApp)
    }

    func snapshot(for configuration: WeatherConfiguration, in context: Context) async -> WeatherWidgetEntry {
        let now = Date.now
        let place = selectedPlace(configuration)
        let id = linkedID(place, configuration)
        guard WidgetStore.expiry(at: now) != nil else {
            return .init(date: now, placeID: id, content: .openApp)
        }
        return entry(for: place, id: id, weather: place.flatMap { WidgetStore.weather(for: $0.id) },
                     mode: configuration.forecast, date: now)
    }

    func timeline(for configuration: WeatherConfiguration, in context: Context) async -> Timeline<WeatherWidgetEntry> {
        let place = selectedPlace(configuration)
        let id = linkedID(place, configuration)
        let start = Date.now
        guard WidgetStore.expiry(at: start) != nil else { return expired(at: start, id: id) }

        var weather: WidgetWeather?
        if let place {
            weather = await WidgetRefresh.weather(for: place, at: start) ?? WidgetStore.weather(for: place.id)
        }
        let now = Date.now
        guard let deadline = WidgetStore.expiry(at: now) else { return expired(at: now, id: id) }

        // Schedule the app reminder even when WidgetKit defers the next provider reload.
        let current = entry(for: place, id: id, weather: weather, mode: configuration.forecast, date: now)
        let reminder = WeatherWidgetEntry(date: deadline, placeID: id, content: .openApp)
        return Timeline(entries: [current, reminder], policy: .after(min(deadline, now.addingTimeInterval(3600))))
    }

    private func selectedPlace(_ configuration: WeatherConfiguration) -> WidgetPlace? {
        let places = WidgetStore.places()
        if let id = configuration.cityID {
            return places.first { $0.id == id }
        }
        let selectedID = WidgetStore.selectedID()
        return places.first { $0.id == selectedID } ?? places.first
    }

    /// The place id the widget's tap names (#3487, `WidgetLink.placeID`).
    private func linkedID(_ place: WidgetPlace?, _ configuration: WeatherConfiguration) -> String? {
        WidgetLink.placeID(shown: place?.id, configured: configuration.cityID)
    }

    private func expired(at date: Date, id: String?) -> Timeline<WeatherWidgetEntry> {
        Timeline(entries: [.init(date: date, placeID: id, content: .openApp)], policy: .never)
    }

    private func entry(for place: WidgetPlace?, id: String?, weather: WidgetWeather?, mode: WidgetForecastMode,
                       date: Date) -> WeatherWidgetEntry {
        guard let place, let weather else {
            return .init(date: date, placeID: id, content: .unavailable, mode: mode)
        }
        return .init(date: date, placeID: place.id, content: .weather(place.name, weather, mode), mode: mode)
    }
}

@main
struct TodayWeatherWidgets: WidgetBundle {
    var body: some Widget {
        ClassicWeatherWidget()
        SkyWeatherWidget()
        CurveWeatherWidget()
    }
}

private struct ClassicWeatherWidget: Widget {
    var body: some WidgetConfiguration { weatherConfiguration(.classic) }
}

private struct SkyWeatherWidget: Widget {
    var body: some WidgetConfiguration { weatherConfiguration(.sky) }
}

private struct CurveWeatherWidget: Widget {
    var body: some WidgetConfiguration { weatherConfiguration(.curve) }
}

@MainActor private func weatherConfiguration(_ design: WeatherDesign) -> some WidgetConfiguration {
    AppIntentConfiguration(kind: design.kind, intent: WeatherConfiguration.self, provider: WeatherProvider()) { entry in
        WeatherWidgetLinkedView(entry: entry, design: design)
    }
    .configurationDisplayName(design.title)
    .description("Current conditions and forecasts for your place.")
    .supportedFamilies([.systemSmall, .systemMedium])
    .contentMarginsDisabled()
}
