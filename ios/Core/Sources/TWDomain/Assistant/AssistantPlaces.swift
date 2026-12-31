import Foundation

public struct AssistantPublicPlace: Decodable, Hashable, Sendable {
    public let id: String
    public let label: String
    public let names: [String: String]?
    public let aliases: [String]?
    public let locality: String
    public let localityAliases: [String]?
    public let country: String
    public let zone: String
    public let lat: Double
    public let lon: Double
    public let resolution: String
    public let slug: String?

    public func name(language: String) -> String { names?[language] ?? label }

    public func preview(view: WeatherView, pollutant: String? = nil) -> URL? {
        guard resolution == "exact", Self.validPoint(lat: lat, lon: lon) else { return nil }
        if let slug, let city = DeepLinkCatalog.find(slug),
           city.lat == lat, city.lon == lon {
            return URL(string: DeepLink.shareURL(lat: nil, lon: nil, name: nil, view: view,
                                                 pollutant: pollutant, placeID: slug))
        }
        return nil
    }

    public static func validPoint(lat: Double, lon: Double) -> Bool {
        lat.isFinite && lon.isFinite && abs(lat) <= 90 && abs(lon) <= 180
    }
}

public struct AssistantCatalog: Sendable {
    public enum Resolution: Sendable {
        case matched(AssistantPublicPlace)
        case choices([AssistantPublicPlace])
        case unavailable(AssistantReason)
    }

    public let places: [AssistantPublicPlace]
    public static let bundled = Self(places: AssistantAssets.load("places") ?? [])

    public init(places: [AssistantPublicPlace]) { self.places = places }

    public func resolve(name: String, country: String? = nil, locality: String? = nil) -> Resolution {
        guard let key = Self.normalized(name), !Self.privateAliases.contains(key) else {
            return .unavailable(.unknownName)
        }
        let countryKey = country.flatMap(Self.normalized)
        let localityKey = locality.flatMap(Self.normalized)
        guard country == nil || countryKey?.range(of: "^[a-z]{2}$", options: .regularExpression) != nil,
              locality == nil || localityKey != nil && !Self.privateAliases.contains(localityKey!) else {
            return .unavailable(.unknownName)
        }
        let matches = places.filter { place in
            guard countryKey == nil || countryKey == place.country.lowercased(),
                  AssistantPublicPlace.validPoint(lat: place.lat, lon: place.lon),
                  AssistantWindow.calendar(place.zone) != nil else { return false }
            if let localityKey {
                let localities = [place.locality] + (place.localityAliases ?? [])
                guard localities.compactMap(Self.normalized).contains(localityKey) else { return false }
            }
            let names = [place.label] + (place.aliases ?? []) + Array(place.names?.values ?? [:].values)
            return names.compactMap(Self.normalized).contains(key)
        }
        if matches.count == 1 { return .matched(matches[0]) }
        return matches.isEmpty ? .unavailable(.unknownName) : .choices(Array(matches.prefix(6)))
    }

    static func normalized(_ string: String) -> String? {
        guard string.count <= 160, string.unicodeScalars.allSatisfy({
            ![.control, .format].contains($0.properties.generalCategory)
        }) else { return nil }
        let value = string.precomposedStringWithCompatibilityMapping
            .split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
        guard value.range(of: #"\p{L}"#, options: .regularExpression) != nil,
              value.range(of: #"://|^(?:https?|file|data|javascript):|^//|[?&](?:lat|lon|lng)=|[0-9]\s*°|[0-9]\s*[,;]\s*[+-]?[0-9]"#,
                          options: .regularExpression) == nil else { return nil }
        return value
    }

    static let privateAliases: Set<String> = [
        "home", "my home", "my house", "work", "my work", "my office", "current location", "here",
        "집", "우리 집", "우리집", "내 집", "직장", "회사", "우리 회사", "여기", "현재 위치", "내 위치",
        "自宅", "家", "職場", "会社", "現在地", "ここ", "mi casa", "mi trabajo", "aquí",
        "zuhause", "mein zuhause", "meine arbeit", "hier", "minha casa", "meu trabalho", "aqui",
        "chez moi", "mon domicile", "mon travail", "ici"
    ]
}
