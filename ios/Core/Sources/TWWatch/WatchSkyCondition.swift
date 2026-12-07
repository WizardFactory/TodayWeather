import Foundation

/// Maps server `skyIcon` tokens (both CamelCase from `_parseSkyState` / `_parseWorldSkyState`
/// and snake_case from `_parseSkyStateLowCase`) to watchOS SF Symbols and fallback Korean labels.
public enum WatchSkyCondition: String, Equatable, Hashable, Sendable {
    case thunderstorm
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

    public init?(skyIcon: String?) {
        guard let raw = skyIcon?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else {
            return nil
        }
        let token = raw.lowercased()

        if token.contains("lightning") {
            if token.contains("rain") || token.contains("rainsnow") {
                self = .thunderstorm
            } else {
                self = .lightning
            }
        } else if token.contains("rainsnow") {
            self = .sleet
        } else if token.contains("rain") {
            self = .rain
        } else if token.contains("snow") {
            self = .snow
        } else if token.contains("fog") || token.contains("mist") {
            self = .fog
        } else if token.contains("moon") && token.contains("cloud") {
            if token.contains("smallcloud") {
                self = .partlyCloudyNight
            } else {
                self = .mostlyCloudyNight
            }
        } else if token.contains("moon") {
            self = .clearNight
        } else if token.contains("sun") && token.contains("cloud") {
            if token.contains("smallcloud") {
                self = .partlyCloudyDay
            } else {
                self = .mostlyCloudyDay
            }
        } else if token.contains("sun") {
            self = .clearDay
        } else if token.contains("cloud") {
            self = .cloudy
        } else {
            return nil
        }
    }

    public var symbolName: String {
        switch self {
        case .thunderstorm: "cloud.bolt.rain.fill"
        case .lightning: "cloud.bolt.fill"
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
