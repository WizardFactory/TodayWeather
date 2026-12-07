import Foundation
import TWDomain

public struct WatchCompactCircularPresentation: Equatable, Sendable {
    public let label: String
    public let value: String
    public let deltaIndicator: String?
    public let isRefreshIndicator: Bool

    public init(label: String, value: String, deltaIndicator: String?, isRefreshIndicator: Bool) {
        self.label = label
        self.value = value
        self.deltaIndicator = deltaIndicator
        self.isRefreshIndicator = isRefreshIndicator
    }
}

public struct WatchDeparturePresentation: Equatable, Sendable {
    public let freshness: WatchFreshness
    public let placeName: String
    public let rectangularPrimary: String
    public let rectangularSecondary: String?
    public let suppressesLiveValue: Bool
    public let comparisonDirection: WatchTemperatureDirection?
    public let compactCircular: WatchCompactCircularPresentation
    public let detailTemperatureText: String?
    public let detailSkySymbolName: String?
    public let detailSkyConditionText: String?
    public let detailComparisonText: String?
    public let detailObservationTimeText: String
    public let detailRangeText: String?
    /// F1 watch-face VoiceOver text (suppresses live-looking temperature for `.expired` and `.unknownTime`).
    public let voiceOverText: String
    /// W1 detail-card VoiceOver text matching visible W1 content (temperature, sky condition when shown, comparison, observation time or `관측 시각 미상`, and daily low/high range).
    public let detailVoiceOverText: String
    public let route: WatchRoute

    public init(
        freshness: WatchFreshness,
        placeName: String,
        rectangularPrimary: String,
        rectangularSecondary: String?,
        suppressesLiveValue: Bool,
        comparisonDirection: WatchTemperatureDirection? = nil,
        compactCircular: WatchCompactCircularPresentation,
        detailTemperatureText: String?,
        detailSkySymbolName: String? = nil,
        detailSkyConditionText: String? = nil,
        detailComparisonText: String?,
        detailObservationTimeText: String,
        detailRangeText: String?,
        voiceOverText: String,
        detailVoiceOverText: String,
        route: WatchRoute
    ) {
        self.freshness = freshness
        self.placeName = placeName
        self.rectangularPrimary = rectangularPrimary
        self.rectangularSecondary = rectangularSecondary
        self.suppressesLiveValue = suppressesLiveValue
        self.comparisonDirection = comparisonDirection
        self.compactCircular = compactCircular
        self.detailTemperatureText = detailTemperatureText
        self.detailSkySymbolName = detailSkySymbolName
        self.detailSkyConditionText = detailSkyConditionText
        self.detailComparisonText = detailComparisonText
        self.detailObservationTimeText = detailObservationTimeText
        self.detailRangeText = detailRangeText
        self.voiceOverText = voiceOverText
        self.detailVoiceOverText = detailVoiceOverText
        self.route = route
    }
}

/// Formats F1 departure complications, W1 today details, and VoiceOver spoken copy
/// according to `specs/issue-3325.md`.
public enum WatchDepartureFormatter {
    public static func format(snapshot: WatchWeatherSnapshot, now: Date) -> WatchDeparturePresentation {
        let freshness = snapshot.freshness(at: now)
        let placeName = snapshot.resolvedName.isEmpty ? snapshot.selection.displayName : snapshot.resolvedName
        let isFahrenheit = snapshot.units.isFahrenheit
        let route = WatchRoute.today(placeID: snapshot.placeID, metric: .temperature)
        let timeZone = TimeZone(identifier: snapshot.timeZoneID) ?? TimeZone(identifier: "Asia/Seoul") ?? .gmt

        let tempNumberText = snapshot.departure.currentTemperature.map { formatNumber($0, isFahrenheit: isFahrenheit) }
        let tempText = tempNumberText.map { "\($0)°" }
        let direction = snapshot.departure.yesterdayComparison?.direction
        let comparisonText = snapshot.departure.yesterdayComparison.map(formatComparison(_:))
        let spokenComparisonText = snapshot.departure.yesterdayComparison.map(formatSpokenComparison(_:))
        let obsTimeText = snapshot.departure.temperatureObservedAt.map { formatObservationTime($0, timeZone: timeZone) } ?? "시각 미상"
        let nowCivilDate = civilDateString(for: now, timeZone: timeZone)
        let validDailyRange: WatchDailyTemperatureRange? = if let range = snapshot.departure.dailyRange,
                                                              let rangeDate = range.civilDate,
                                                              rangeDate == nowCivilDate {
            range
        } else {
            nil
        }
        let rangeText = validDailyRange.flatMap { formatDailyRange($0, isFahrenheit: isFahrenheit) }
        let spokenRangeText = validDailyRange.flatMap { formatSpokenDailyRange($0, isFahrenheit: isFahrenheit) }
        let skyCondition: WatchSkyCondition? = tempText != nil ? WatchSkyCondition(skyIcon: snapshot.departure.skyIcon) : nil
        let resolvedSkySymbolName = skyCondition?.symbolName
        let resolvedSkyConditionText = skyCondition.map {
            normalizedNonEmpty(snapshot.departure.weatherDescription) ?? $0.fallbackKoreanLabel
        }

        switch freshness {
        case .normal:
            guard let tempText, let tempNumberText else {
                var detailParts = [placeName, "기온 자료 없음", obsTimeText]
                if let spokenRangeText { detailParts.append(spokenRangeText) }
                return WatchDeparturePresentation(
                    freshness: freshness,
                    placeName: placeName,
                    rectangularPrimary: "자료 없음",
                    rectangularSecondary: placeName,
                    suppressesLiveValue: true,
                    comparisonDirection: nil,
                    compactCircular: WatchCompactCircularPresentation(
                        label: "기온",
                        value: "--",
                        deltaIndicator: nil,
                        isRefreshIndicator: true
                    ),
                    detailTemperatureText: nil,
                    detailComparisonText: nil,
                    detailObservationTimeText: obsTimeText,
                    detailRangeText: rangeText,
                    voiceOverText: "\(placeName), 기온 자료 없음, \(obsTimeText).",
                    detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
                    route: route
                )
            }

            let primary = comparisonText.map { "\(tempText) · \($0)" } ?? tempText
            let compactDelta = snapshot.departure.yesterdayComparison.map(formatCompactDelta(_:))
            var spokenParts = [placeName, "현재 \(tempNumberText)도"]
            if let spokenComparisonText { spokenParts.append(spokenComparisonText) }
            spokenParts.append(obsTimeText)

            var detailParts = [placeName, "현재 \(tempNumberText)도"]
            if let resolvedSkyConditionText { detailParts.append(resolvedSkyConditionText) }
            if let spokenComparisonText { detailParts.append(spokenComparisonText) }
            detailParts.append(obsTimeText)
            if let spokenRangeText { detailParts.append(spokenRangeText) }

            return WatchDeparturePresentation(
                freshness: freshness,
                placeName: placeName,
                rectangularPrimary: primary,
                rectangularSecondary: "\(placeName) · \(obsTimeText)",
                suppressesLiveValue: false,
                comparisonDirection: direction,
                compactCircular: WatchCompactCircularPresentation(
                    label: "기온",
                    value: tempText,
                    deltaIndicator: compactDelta,
                    isRefreshIndicator: false
                ),
                detailTemperatureText: tempText,
                detailSkySymbolName: resolvedSkySymbolName,
                detailSkyConditionText: resolvedSkyConditionText,
                detailComparisonText: comparisonText,
                detailObservationTimeText: obsTimeText,
                detailRangeText: rangeText,
                voiceOverText: spokenParts.joined(separator: ", ") + ".",
                detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
                route: route
            )

        case .dated:
            guard let tempText, let tempNumberText else {
                let faceParts = [placeName, "기온 자료 없음", obsTimeText, "이전 관측", "갱신 필요"]
                var detailParts = faceParts
                if let spokenRangeText { detailParts.append(spokenRangeText) }
                return WatchDeparturePresentation(
                    freshness: freshness,
                    placeName: placeName,
                    rectangularPrimary: "갱신 필요",
                    rectangularSecondary: "\(placeName) · 이전 관측 · \(obsTimeText)",
                    suppressesLiveValue: true,
                    comparisonDirection: nil,
                    compactCircular: WatchCompactCircularPresentation(
                        label: "기온",
                        value: "갱신",
                        deltaIndicator: nil,
                        isRefreshIndicator: true
                    ),
                    detailTemperatureText: nil,
                    detailComparisonText: nil,
                    detailObservationTimeText: "\(obsTimeText) (이전 관측)",
                    detailRangeText: rangeText,
                    voiceOverText: faceParts.joined(separator: ", ") + ".",
                    detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
                    route: route
                )
            }

            let primary = comparisonText.map { "\(tempText) · \($0)" } ?? tempText
            var spokenParts = [placeName, "현재 \(tempNumberText)도"]
            if let spokenComparisonText { spokenParts.append(spokenComparisonText) }
            spokenParts.append(obsTimeText)
            spokenParts.append("이전 관측")

            var detailParts = [placeName, "현재 \(tempNumberText)도"]
            if let resolvedSkyConditionText { detailParts.append(resolvedSkyConditionText) }
            if let spokenComparisonText { detailParts.append(spokenComparisonText) }
            detailParts.append(obsTimeText)
            detailParts.append("이전 관측")
            if let spokenRangeText { detailParts.append(spokenRangeText) }

            return WatchDeparturePresentation(
                freshness: freshness,
                placeName: placeName,
                rectangularPrimary: primary,
                rectangularSecondary: "\(placeName) · 이전 관측 · \(obsTimeText)",
                suppressesLiveValue: false,
                comparisonDirection: direction,
                // Compact slot cannot reliably fit a stale label alongside reading; prefer refresh indicator.
                compactCircular: WatchCompactCircularPresentation(
                    label: "기온",
                    value: "갱신",
                    deltaIndicator: nil,
                    isRefreshIndicator: true
                ),
                detailTemperatureText: tempText,
                detailSkySymbolName: resolvedSkySymbolName,
                detailSkyConditionText: resolvedSkyConditionText,
                detailComparisonText: comparisonText,
                detailObservationTimeText: "\(obsTimeText) (이전 관측)",
                detailRangeText: rangeText,
                voiceOverText: spokenParts.joined(separator: ", ") + ".",
                detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
                route: route
            )

        case .expired:
            let secondary = snapshot.departure.temperatureObservedAt != nil
                ? "\(placeName) · \(obsTimeText)"
                : placeName
            var spokenParts = [placeName, "관측 만료", "갱신 필요"]
            if snapshot.departure.temperatureObservedAt != nil {
                spokenParts.append("마지막 \(obsTimeText)")
            }

            var detailParts = spokenParts
            if let spokenRangeText { detailParts.append(spokenRangeText) }

            return WatchDeparturePresentation(
                freshness: freshness,
                placeName: placeName,
                rectangularPrimary: "갱신 필요",
                rectangularSecondary: secondary,
                suppressesLiveValue: true,
                comparisonDirection: nil,
                compactCircular: WatchCompactCircularPresentation(
                    label: "기온",
                    value: "갱신",
                    deltaIndicator: nil,
                    isRefreshIndicator: true
                ),
                detailTemperatureText: nil,
                detailComparisonText: nil,
                detailObservationTimeText: snapshot.departure.temperatureObservedAt != nil ? "\(obsTimeText) (만료)" : "시각 미상",
                detailRangeText: rangeText,
                voiceOverText: spokenParts.joined(separator: ", ") + ".",
                detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
                route: route
            )

        case .unknownTime:
            // Binding rule (specs/issue-3325.md rule 3 & AK 2026-12-05 decision):
            // Suppress live-looking face current values and show explicit 시각 미상 in W1 details.
            var detailParts = [placeName]
            if let tempNumberText {
                detailParts.append("현재 \(tempNumberText)도")
                if let resolvedSkyConditionText { detailParts.append(resolvedSkyConditionText) }
            } else {
                detailParts.append("기온 자료 없음")
            }
            if let spokenComparisonText { detailParts.append(spokenComparisonText) }
            detailParts.append("관측 시각 미상")
            if let spokenRangeText { detailParts.append(spokenRangeText) }

            return WatchDeparturePresentation(
                freshness: freshness,
                placeName: placeName,
                rectangularPrimary: "시각 미상 · 확인 필요",
                rectangularSecondary: placeName,
                suppressesLiveValue: true,
                comparisonDirection: direction,
                compactCircular: WatchCompactCircularPresentation(
                    label: "기온",
                    value: "미상",
                    deltaIndicator: nil,
                    isRefreshIndicator: true
                ),
                detailTemperatureText: tempText,
                detailSkySymbolName: resolvedSkySymbolName,
                detailSkyConditionText: resolvedSkyConditionText,
                detailComparisonText: comparisonText,
                detailObservationTimeText: "시각 미상",
                detailRangeText: rangeText,
                voiceOverText: "\(placeName), 관측 시각 미상, 확인 필요.",
                detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
                route: route
            )
        }
    }

    private static func normalizedNonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }

    public static func formatNumber(_ value: Double, isFahrenheit: Bool) -> String {
        let rounded = isFahrenheit ? Js.round(value) : Js.toFixedNumber(value, 1)
        let normalized = rounded == 0 ? 0 : rounded
        return Js.numberToString(normalized)
    }

    private static func formatComparison(_ comparison: WatchYesterdayComparison) -> String {
        let absValue = Js.numberToString(abs(comparison.delta))
        switch comparison.direction {
        case .warmer: return "어제 이맘때보다 \(absValue)° 높음"
        case .colder: return "어제 이맘때보다 \(absValue)° 낮음"
        case .same: return "어제와 같음"
        }
    }

    private static func formatSpokenComparison(_ comparison: WatchYesterdayComparison) -> String {
        let absValue = Js.numberToString(abs(comparison.delta))
        switch comparison.direction {
        case .warmer: return "어제 이맘때보다 \(absValue)도 높음"
        case .colder: return "어제 이맘때보다 \(absValue)도 낮음"
        case .same: return "어제와 같음"
        }
    }

    private static func formatCompactDelta(_ comparison: WatchYesterdayComparison) -> String {
        let absValue = Js.numberToString(abs(comparison.delta))
        switch comparison.direction {
        case .warmer: return "▲\(absValue)"
        case .colder: return "▼\(absValue)"
        case .same: return "="
        }
    }

    private static func formatDailyRange(_ range: WatchDailyTemperatureRange, isFahrenheit: Bool) -> String? {
        let lowText = range.low.map { "최저 \(formatNumber($0, isFahrenheit: isFahrenheit))°" }
        let highText = range.high.map { "최고 \(formatNumber($0, isFahrenheit: isFahrenheit))°" }
        let parts = [lowText, highText].compactMap { $0 }
        guard !parts.isEmpty else { return nil }
        return parts.joined(separator: " / ")
    }

    private static func formatSpokenDailyRange(_ range: WatchDailyTemperatureRange, isFahrenheit: Bool) -> String? {
        let lowText = range.low.map { "최저 \(formatNumber($0, isFahrenheit: isFahrenheit))도" }
        let highText = range.high.map { "최고 \(formatNumber($0, isFahrenheit: isFahrenheit))도" }
        let parts = [lowText, highText].compactMap { $0 }
        guard !parts.isEmpty else { return nil }
        return parts.joined(separator: ", ")
    }

    static func formatObservationTime(_ date: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let comps = calendar.dateComponents([.hour, .minute], from: date)
        let hour24 = comps.hour ?? 0
        let minute = comps.minute ?? 0
        let period = hour24 < 12 ? "오전" : "오후"
        let hour12: Int
        if hour24 == 0 {
            hour12 = 12
        } else if hour24 > 12 {
            hour12 = hour24 - 12
        } else {
            hour12 = hour24
        }
        if minute == 0 {
            return "\(period) \(hour12)시 관측"
        }
        return "\(period) \(hour12)시 \(minute)분 관측"
    }

    public static func civilDateString(for date: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let comps = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", comps.year ?? 0, comps.month ?? 0, comps.day ?? 0)
    }
}
