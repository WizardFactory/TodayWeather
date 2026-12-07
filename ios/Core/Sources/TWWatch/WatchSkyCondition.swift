import Foundation

/// Maps server `skyIcon` tokens (strict PascalCase from `_parseSkyState` / `_parseWorldSkyState`
/// or strict lowercase snake_case from `_parseSkyStateLowCase`) to watchOS SF Symbols and fallback
/// Korean labels.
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
        guard let trimmed = Self.normalizedNonEmpty(skyIcon),
              !trimmed.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) }) else {
            return nil
        }

        if let parsed = Self.parseSnakeCase(trimmed) ?? Self.parsePascalCase(trimmed) {
            self = parsed
        } else {
            return nil
        }
    }

    private static func parseSnakeCase(_ token: String) -> WatchSkyCondition? {
        guard token.unicodeScalars.allSatisfy({ ($0 >= "a" && $0 <= "z") || $0 == "_" }),
              !token.hasPrefix("_"),
              !token.hasSuffix("_"),
              !token.contains("__") else {
            return nil
        }

        let segments = token.split(separator: "_", omittingEmptySubsequences: false)
        if segments == ["fog"] || segments == ["mist"] {
            return .fog
        }

        var index = 0
        guard index < segments.count else { return nil }
        let base: Base
        switch segments[index] {
        case "cloud": base = .cloud
        case "sun": base = .sun
        case "moon": base = .moon
        default: return nil
        }
        index += 1

        var cloudModifier: CloudModifier?
        if (base == .sun || base == .moon), index < segments.count {
            switch segments[index] {
            case "smallcloud":
                cloudModifier = .small
                index += 1
            case "bigcloud", "cloud":
                cloudModifier = .bigOrDefault
                index += 1
            default:
                break
            }
        }

        var precipitation: Precipitation?
        if index < segments.count {
            switch segments[index] {
            case "rainsnow":
                precipitation = .rainsnow
                index += 1
            case "rain":
                precipitation = .rain
                index += 1
            case "snow":
                precipitation = .snow
                index += 1
            case "fog", "mist":
                precipitation = .fog
                index += 1
            default:
                break
            }
        }

        var hasLightning = false
        if index < segments.count, segments[index] == "lightning" {
            hasLightning = true
            index += 1
        }

        guard index == segments.count else {
            return nil
        }

        return resolve(
            base: base,
            cloudModifier: cloudModifier,
            precipitation: precipitation,
            hasLightning: hasLightning
        )
    }

    private static func parsePascalCase(_ token: String) -> WatchSkyCondition? {
        guard !token.contains("_") else {
            return nil
        }

        if token == "Fog" || token == "Mist" {
            return .fog
        }

        var rest = token[...]

        func consume(_ options: [String]) -> String? {
            for option in options where rest.hasPrefix(option) {
                rest = rest.dropFirst(option.count)
                return option
            }
            return nil
        }

        let base: Base
        switch consume(["Cloud", "Sun", "Moon"]) {
        case "Cloud": base = .cloud
        case "Sun": base = .sun
        case "Moon": base = .moon
        default: return nil
        }

        var cloudModifier: CloudModifier?
        if base == .sun || base == .moon {
            switch consume(["SmallCloud", "BigCloud", "Cloud"]) {
            case "SmallCloud": cloudModifier = .small
            case "BigCloud", "Cloud": cloudModifier = .bigOrDefault
            default: break
            }
        }

        let precipitation: Precipitation?
        switch consume(["RainSnow", "Rain", "Snow", "Fog", "Mist"]) {
        case "RainSnow": precipitation = .rainsnow
        case "Rain": precipitation = .rain
        case "Snow": precipitation = .snow
        case "Fog", "Mist": precipitation = .fog
        default: precipitation = nil
        }

        let hasLightning = consume(["Lightning"]) != nil

        guard rest.isEmpty else {
            return nil
        }

        return resolve(
            base: base,
            cloudModifier: cloudModifier,
            precipitation: precipitation,
            hasLightning: hasLightning
        )
    }

    private static func resolve(
        base: Base,
        cloudModifier: CloudModifier?,
        precipitation: Precipitation?,
        hasLightning: Bool
    ) -> WatchSkyCondition {
        if hasLightning {
            switch precipitation {
            case .rain, .rainsnow:
                return .thunderstorm
            case .snow:
                return .snowLightning
            case .fog, nil:
                return .lightning
            }
        }

        if let precipitation {
            switch precipitation {
            case .rainsnow: return .sleet
            case .rain: return .rain
            case .snow: return .snow
            case .fog: return .fog
            }
        }

        switch base {
        case .cloud:
            return .cloudy
        case .moon:
            switch cloudModifier {
            case .small: return .partlyCloudyNight
            case .bigOrDefault: return .mostlyCloudyNight
            case nil: return .clearNight
            }
        case .sun:
            switch cloudModifier {
            case .small: return .partlyCloudyDay
            case .bigOrDefault: return .mostlyCloudyDay
            case nil: return .clearDay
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
