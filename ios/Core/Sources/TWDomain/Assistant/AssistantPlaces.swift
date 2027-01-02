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
              locality == nil || localityKey.map({ !Self.isPrivateLocality($0) }) == true else {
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

    /// Check the full locality as well as components. Compatibility composition folds width variants of separators.
    public static func localityCandidates(_ locality: String) -> [String] {
        let full = locality.precomposedStringWithCompatibilityMapping
        let parts = full.split(whereSeparator: { ",;/、".contains($0) })
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return [full] + parts
    }

    static func isPrivateLocality(_ locality: String) -> Bool {
        localityCandidates(locality).compactMap(normalized).contains(where: privateAliases.contains)
    }

    private static let coordinate: NSRegularExpression = {
        let sign = "[-+−]?"
        let digits = #"\p{Nd}+"#
        let decimal = #"(?:\p{Nd}+|(?<![\p{L}\p{M}\p{Nd}]))[.٫]\p{Nd}+"#
        let number = sign + "(?:" + decimal + "|" + digits + ")"
        let separators = " *[,;/、،؛ ] *"
        return try! NSRegularExpression(pattern: [
            digits + " *°",
            number + " *[,;] *" + number,
            sign + decimal + separators + number,
            number + separators + sign + decimal,
        ].joined(separator: "|"))
    }()

    static func hasCoordinates(_ normalized: String) -> Bool {
        coordinate.firstMatch(in: normalized, range: NSRange(normalized.startIndex..., in: normalized)) != nil
    }

    private static func privacyParts(_ text: String) -> [String] {
        text.precomposedStringWithCompatibilityMapping.decomposedStringWithCanonicalMapping
            .replacingOccurrences(of: #"\p{M}"#, with: "", options: .regularExpression)
            .lowercased().uppercased().lowercased().split(whereSeparator: { ",;/、،".contains($0) })
            .map { part in
                part.split(whereSeparator: \.isWhitespace).joined(separator: " ")
                    .trimmingCharacters(in: CharacterSet.punctuationCharacters.union(.whitespaces))
            }.filter { !$0.isEmpty }
    }

    private static let privateAliasParts = privateAliases.map(privacyParts)

    static func matchesPrivateText(_ fields: [String], savedLabels: [String]) -> Bool {
        let parts = Set(fields.flatMap(privacyParts))
        return privateAliasParts.contains { parts.isSuperset(of: $0) } || savedLabels.contains { label in
            let saved = privacyParts(label)
            return !saved.isEmpty && parts.isSuperset(of: saved)
        }
    }

    static let privateAliases: Set<String> = [
        "home", "my home", "house", "my house", "work", "my work", "workplace", "my workplace",
        "office", "my office", "school", "my school", "current location", "my location", "here",
        "집", "우리 집", "우리집", "내 집", "내집", "직장", "내 직장", "회사", "우리 회사",
        "사무실", "내 사무실", "학교", "우리 학교", "내 학교", "여기", "현재 위치", "현 위치", "내 위치",
        "自宅", "家", "私の家", "職場", "私の職場", "会社", "オフィス", "私のオフィス", "事務所",
        "学校", "私の学校", "現在地", "現在の場所", "ここ",
        "casa", "mi casa", "hogar", "mi hogar", "trabajo", "mi trabajo", "oficina", "mi oficina",
        "escuela", "mi escuela", "colegio", "mi colegio", "ubicación actual", "mi ubicación", "aquí",
        "zuhause", "zu hause", "mein zuhause", "arbeit", "meine arbeit", "arbeitsplatz", "mein arbeitsplatz",
        "büro", "mein büro", "buero", "mein buero", "schule", "meine schule", "aktueller standort", "mein standort", "hier",
        "minha casa", "lar", "meu lar", "trabalho", "meu trabalho", "escritório", "meu escritório",
        "escola", "minha escola", "localização atual", "minha localização", "aqui",
        "maison", "ma maison", "chez moi", "domicile", "mon domicile", "travail", "mon travail",
        "bureau", "mon bureau", "école", "mon école", "position actuelle", "ma position", "ici",
    ]
}
