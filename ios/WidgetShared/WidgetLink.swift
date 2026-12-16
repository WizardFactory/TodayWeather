import Foundation

/// The weather widget's tap (IN-16, #3487): `todayweather://widget?place=<WidgetSharing.id>`, with `&view=hourly` or
/// `&view=daily` when the tap opens that forecast. The links of older widgets (the place alone, or no place) stay
/// valid, and a view this version does not know, or one without a place, opens no forecast of its own.
struct WidgetLink: Equatable, Sendable {
    enum View: String, Sendable {
        case hourly, daily
    }

    let placeID: String?
    let view: View?

    init(placeID: String?, view: View? = nil) {
        self.placeID = placeID
        self.view = placeID == nil ? nil : view
    }

    init?(_ url: URL) {
        guard let link = URLComponents(url: url, resolvingAgainstBaseURL: false), link.scheme == "todayweather",
              link.host == "widget", link.path.isEmpty else { return nil }
        let place = link.queryItems?.first(where: { $0.name == "place" })?.value.flatMap { $0.isEmpty ? nil : $0 }
        self.init(placeID: place, view: link.queryItems?.first(where: { $0.name == "view" })?.value.flatMap(View.init(rawValue:)))
    }

    var url: URL? {
        var parts = URLComponents()
        parts.scheme = "todayweather"
        parts.host = "widget"
        if let placeID {
            parts.queryItems = [URLQueryItem(name: "place", value: placeID)] + (view.map { [URLQueryItem(name: "view", value: $0.rawValue)] } ?? [])
        }
        return parts.url
    }

    /// The tap of a widget entry: a medium widget's weather, or its unavailable entry with a place, opens the forecast
    /// it is configured for (`view`); a small widget, the reminder to open the app and the placeholder open the place.
    static func entry(placeID: String?, view: View, medium: Bool, opensForecast: Bool) -> WidgetLink {
        WidgetLink(placeID: placeID, view: medium && opensForecast ? view : nil)
    }
}
