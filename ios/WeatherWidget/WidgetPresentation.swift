import SwiftUI
import WidgetKit
#if WIDGET_PRESENTATION_TEST
@testable import TodayWeather
#endif

struct WeatherWidgetEntry: TimelineEntry {
    enum Content {
        case openApp
        case unavailable
        case weather(String, WidgetWeather, WidgetForecastMode)
    }

    let date: Date
    let placeID: String?
    let content: Content
    /// The forecast the widget is configured for; its unavailable entry keeps it (#3487).
    var mode: WidgetForecastMode = .daily

    /// The tap's link (#3487): a medium widget's weather and unavailable entries open their configured forecast.
    func link(family: WidgetFamily) -> WidgetLink {
        let opensForecast: Bool
        switch content {
        case .weather, .unavailable: opensForecast = true
        case .openApp: opensForecast = false
        }
        return .entry(placeID: placeID, view: mode == .hourly ? .hourly : .daily, medium: family == .systemMedium,
                      opensForecast: opensForecast)
    }
}

enum WeatherDesign {
    case classic, sky, curve

    var kind: String {
        switch self {
        case .classic: WidgetStore.kind
        case .sky: "TodayWeatherSky"
        case .curve: "TodayWeatherCurve"
        }
    }

    var title: LocalizedStringKey {
        switch self {
        case .classic: "Classic Color"
        case .sky: "Morning Sky"
        case .curve: "Temperature Curve"
        }
    }
}

enum WidgetForecastMode {
    case daily, hourly
}
