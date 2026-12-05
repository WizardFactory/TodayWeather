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

    var url: URL? {
        var parts = URLComponents()
        parts.scheme = "todayweather"
        parts.host = "widget"
        if let placeID {
            parts.queryItems = [URLQueryItem(name: "place", value: placeID)]
        }
        return parts.url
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
