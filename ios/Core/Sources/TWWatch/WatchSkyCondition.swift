import Foundation

/// Maps server `skyIcon` tokens (both CamelCase from `_parseSkyState` / `_parseWorldSkyState`
/// and snake_case from `_parseSkyStateLowCase`) to watchOS SF Symbols and fallback Korean labels.
public enum WatchSkyCondition: String, Equatable, Hashable, Sendable {
    case thunderstorm
    case snowLightning
    case lightning
    case sleet
    case rain
    case snow
    case fog
    case partlyCloudyNight
    case mostlyCloudyNight
    case clearNight
    case partlyCloudyDay
    case mostlyCloudyDay
    case clearDay
    case cloudy

    private enum Base {
        case cloud
        case sun
        case moon
    }

    private enum CloudModifier {
        case small
        case bigOrDefault
    }

    private enum Precipitation {
        case rainsnow
        case rain
        case snow
        case fog
    }

    static func normalizedNonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }

    public init?(skyIcon: String?) {
        guard let trimmed = Self.normalizedNonEmpty(skyIcon) else {
            return nil
        }
        let token = trimmed.lowercased()
        guard !token.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) }),
              !token.hasPrefix("_"),
              !token.hasSuffix("_"),
              !token.contains("__") else {
            return nil
        }

        if token == "fog" || token == "mist" {
            self = .fog
            return
        }

        var rest = token[...]

        func consumeSegment(_ options: [String]) -> String? {
            let candidate = rest.hasPrefix("_") ? rest.dropFirst() : rest
            for option in options where candidate.hasPrefix(option) {
                rest = candidate.dropFirst(option.count)
                return option
            }
            return nil
        }

        let base: Base
        if rest.hasPrefix("cloud") {
            rest = rest.dropFirst("cloud".count)
            base = .cloud
        } else if rest.hasPrefix("sun") {
            rest = rest.dropFirst("sun".count)
            base = .sun
        } else if rest.hasPrefix("moon") {
            rest = rest.dropFirst("moon".count)
            base = .moon
        } else {
            return nil
        }

        var cloudModifier: CloudModifier?
        if base == .sun || base == .moon {
            if let matched = consumeSegment(["smallcloud", "bigcloud", "cloud"]) {
                cloudModifier = matched == "smallcloud" ? .small : .bigOrDefault
            }
        }

        let precipitation: Precipitation?
        if let matched = consumeSegment(["rainsnow", "rain", "snow", "fog", "mist"]) {
            switch matched {
            case "rainsnow": precipitation = .rainsnow
            case "rain": precipitation = .rain
            case "snow": precipitation = .snow
            case "fog", "mist": precipitation = .fog
            default: precipitation = nil
            }
        } else {
            precipitation = nil
        }

        let hasLightning = consumeSegment(["lightning"]) != nil

        guard rest.isEmpty else {
            return nil
        }

        if hasLightning {
            switch precipitation {
            case .rain, .rainsnow:
                self = .thunderstorm
            case .snow:
                self = .snowLightning
            case .fog, nil:
                self = .lightning
            }
            return
        }

        if let precipitation {
            switch precipitation {
            case .rainsnow: self = .sleet
            case .rain: self = .rain
            case .snow: self = .snow
            case .fog: self = .fog
            }
            return
        }

        switch base {
        case .cloud:
            self = .cloudy
        case .moon:
            switch cloudModifier {
            case .small: self = .partlyCloudyNight
            case .bigOrDefault: self = .mostlyCloudyNight
            case nil: self = .clearNight
            }
        case .sun:
            switch cloudModifier {
            case .small: self = .partlyCloudyDay
            case .bigOrDefault: self = .mostlyCloudyDay
            case nil: self = .clearDay
            }
        }
    }

    public var symbolName: String {
        switch self {
        case .thunderstorm: "cloud.bolt.rain.fill"
        case .snowLightning, .lightning: "cloud.bolt.fill"
        case .sleet: "cloud.sleet.fill"
        case .rain: "cloud.rain.fill"
        case .snow: "cloud.snow.fill"
        case .fog: "cloud.fog.fill"
        case .partlyCloudyNight, .mostlyCloudyNight: "cloud.moon.fill"
        case .clearNight: "moon.fill"
        case .partlyCloudyDay, .mostlyCloudyDay: "cloud.sun.fill"
        case .clearDay: "sun.max.fill"
        case .cloudy: "cloud.fill"
        }
    }

    public var fallbackKoreanLabel: String {
        switch self {
        case .thunderstorm: "뇌우"
        case .snowLightning: "눈과 천둥번개"
        case .lightning: "천둥번개"
        case .sleet: "비 또는 눈"
        case .rain: "비"
        case .snow: "눈"
        case .fog: "안개"
        case .partlyCloudyNight, .partlyCloudyDay: "구름 조금"
        case .mostlyCloudyNight, .mostlyCloudyDay: "구름 많음"
        case .clearNight, .clearDay: "맑음"
        case .cloudy: "흐림"
        }
    }
}
