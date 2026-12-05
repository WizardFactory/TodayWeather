import Foundation
import TWDomain
import TWModel

public struct WatchAirPollutantDetail: Equatable, Sendable, Identifiable {
    public let pollutant: WatchPollutant
    /// 초미세먼지 (PM2.5) / 미세먼지 (PM10).
    public let title: String
    /// 초미세 / 미세.
    public let shortLabel: String
    /// This pollutant's own freshness; `.unknownTime` also covers a missing reading.
    public let freshness: WatchFreshness
    public let isMissing: Bool
    /// Grade label, 자료 없음, or 갱신 필요 when the observation expired.
    public let gradeText: String
    public let grade: Int?
    /// Concentration with ㎍/㎥, hidden once expired.
    public let concentrationText: String?
    /// Observation time, 시각 미상, or 측정값 미제공; never a download time.
    public let observationTimeText: String
    /// 이전 관측, 만료 or 시각 미상 (nil while fresh or missing).
    public let freshnessLabel: String?
    public let voiceOverText: String

    public var id: WatchPollutant { pollutant }
}

public struct WatchAirPresentation: Equatable, Sendable {
    public let primaryPollutant: WatchPollutant
    public let placeName: String
    /// Freshness of the primary pollutant.
    public let freshness: WatchFreshness
    public let rectangularPrimary: String
    public let rectangularSecondary: String?
    public let suppressesLiveValue: Bool
    public let compactCircular: WatchCompactCircularPresentation
    /// The primary pollutant first, then its sibling.
    public let orderedDetails: [WatchAirPollutantDetail]
    public let stationText: String?
    public let sourceText: String?
    public let standardText: String?
    /// F3 grouped VoiceOver: place, pollutant, grade or state, observation time.
    public let voiceOverText: String
    public let detailVoiceOverText: String
    public let route: WatchRoute
}

/// Formats F3 air complications and W3 cards. PM2.5 and PM10 are evaluated independently:
/// one missing, expired or untimed pollutant never masks or degrades the other.
public enum WatchAirFormatter {
    public static func format(
        snapshot: WatchWeatherSnapshot,
        primaryPollutant: WatchPollutant,
        now: Date
    ) -> WatchAirPresentation {
        let timeZone = snapshot.placeTimeZone
        let placeName = snapshot.resolvedName.isEmpty ? snapshot.selection.displayName : snapshot.resolvedName
        let air = snapshot.air
        let order = [primaryPollutant, primaryPollutant.sibling]
        let details = order.map {
            detail(for: $0, reading: air?.reading(for: $0), fetchedAt: snapshot.fetchedAt, now: now, timeZone: timeZone)
        }
        let primary = details[0]
        let reading = air?.reading(for: primaryPollutant)
        let shortLabel = primary.shortLabel
        let spokenName = spokenTitle(primaryPollutant)
        let obsText = reading?.observedAt.map { WatchDepartureFormatter.formatObservationTime($0, timeZone: timeZone) }

        let rectangularPrimary: String
        let rectangularSecondary: String
        let compact: WatchCompactCircularPresentation
        let voiceOver: String
        let suppresses: Bool

        if let reading, let gradeText = reading.gradeText, let obsText,
           primary.freshness == .normal || primary.freshness == .dated {
            let isNormal = primary.freshness == .normal
            rectangularPrimary = "\(shortLabel) \(gradeText)"
            rectangularSecondary = isNormal ? "\(placeName) · \(obsText)" : "\(placeName) · 이전 관측 · \(obsText)"
            // A compact slot cannot carry a stale label beside the grade; dated readings become a refresh indicator.
            compact = isNormal
                ? WatchCompactCircularPresentation(label: shortLabel, value: gradeText, deltaIndicator: nil, isRefreshIndicator: false)
                : WatchCompactCircularPresentation(label: shortLabel, value: "갱신", deltaIndicator: nil, isRefreshIndicator: true)
            voiceOver = isNormal
                ? "\(placeName), \(spokenName) \(gradeText), \(obsText)."
                : "\(placeName), \(spokenName) \(gradeText), 이전 관측, \(obsText)."
            suppresses = false
        } else if reading != nil, primary.freshness == .expired {
            rectangularPrimary = "갱신 필요"
            rectangularSecondary = obsText.map { "\(placeName) · \(shortLabel) · \($0)" } ?? "\(placeName) · \(shortLabel)"
            compact = WatchCompactCircularPresentation(label: shortLabel, value: "갱신", deltaIndicator: nil, isRefreshIndicator: true)
            var parts = [placeName, "\(spokenName) 관측 만료", "갱신 필요"]
            if let obsText { parts.append("마지막 \(obsText)") }
            voiceOver = parts.joined(separator: ", ") + "."
            suppresses = true
        } else if reading != nil, primary.freshness == .unknownTime {
            rectangularPrimary = "시각 미상 · 확인 필요"
            rectangularSecondary = "\(placeName) · \(shortLabel)"
            compact = WatchCompactCircularPresentation(label: shortLabel, value: "미상", deltaIndicator: nil, isRefreshIndicator: true)
            voiceOver = "\(placeName), \(spokenName), 관측 시각 미상, 확인 필요."
            suppresses = true
        } else {
            // No reading, or a fresh reading without a valid grade.
            rectangularPrimary = "\(shortLabel) 자료 없음"
            rectangularSecondary = obsText.map { obs in
                primary.freshness == .dated ? "\(placeName) · 이전 관측 · \(obs)" : "\(placeName) · \(obs)"
            } ?? placeName
            compact = WatchCompactCircularPresentation(label: shortLabel, value: "--", deltaIndicator: nil, isRefreshIndicator: true)
            voiceOver = obsText.map { "\(placeName), \(spokenName) 자료 없음, \($0)." } ?? "\(placeName), \(spokenName) 자료 없음."
            suppresses = true
        }

        let stationText = air?.stationName.map { "\($0) 측정소" }
        let sourceText = air?.source.map(sourceName(_:))
        let standardText = air?.standardID.map(standardName(_:))
        var detailParts = [placeName, "대기질"] + details.map(\.voiceOverText)
        if let stationText { detailParts.append(stationText) }

        return WatchAirPresentation(
            primaryPollutant: primaryPollutant,
            placeName: placeName,
            freshness: primary.freshness,
            rectangularPrimary: rectangularPrimary,
            rectangularSecondary: rectangularSecondary,
            suppressesLiveValue: suppresses,
            compactCircular: compact,
            orderedDetails: details,
            stationText: stationText,
            sourceText: sourceText,
            standardText: standardText,
            voiceOverText: voiceOver,
            detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
            route: WatchRoute.air(placeID: snapshot.placeID, pollutant: primaryPollutant)
        )
    }

    /// The next freshness tier change of `primaryPollutant`'s own observation time.
    public static func nextTransition(
        snapshot: WatchWeatherSnapshot,
        primaryPollutant: WatchPollutant,
        now: Date
    ) -> Date? {
        guard let reading = snapshot.air?.reading(for: primaryPollutant) else { return nil }
        return WatchFreshness.nextTransition(observedAt: reading.observedAt, fetchedAt: snapshot.fetchedAt, now: now)
    }

    public static func title(_ pollutant: WatchPollutant) -> String {
        switch pollutant {
        case .pm25: "초미세먼지 (PM2.5)"
        case .pm10: "미세먼지 (PM10)"
        }
    }

    public static func shortLabel(_ pollutant: WatchPollutant) -> String {
        switch pollutant {
        case .pm25: "초미세"
        case .pm10: "미세"
        }
    }

    private static func spokenTitle(_ pollutant: WatchPollutant) -> String {
        switch pollutant {
        case .pm25: "초미세먼지"
        case .pm10: "미세먼지"
        }
    }

    private static func detail(
        for pollutant: WatchPollutant,
        reading: WatchPollutantReading?,
        fetchedAt: Date,
        now: Date,
        timeZone: TimeZone
    ) -> WatchAirPollutantDetail {
        let spokenName = spokenTitle(pollutant)
        guard let reading else {
            return WatchAirPollutantDetail(
                pollutant: pollutant,
                title: title(pollutant),
                shortLabel: shortLabel(pollutant),
                freshness: .unknownTime,
                isMissing: true,
                gradeText: "자료 없음",
                grade: nil,
                concentrationText: nil,
                observationTimeText: "측정값 미제공",
                freshnessLabel: nil,
                voiceOverText: "\(spokenName) 자료 없음"
            )
        }

        let freshness = WatchFreshness.evaluate(observedAt: reading.observedAt, fetchedAt: fetchedAt, now: now)
        let obsText = reading.observedAt.map { WatchDepartureFormatter.formatObservationTime($0, timeZone: timeZone) }
        let concentration = reading.concentration.map { "\(Js.numberToString(Js.toFixedNumber($0, 1))) \(reading.unit)" }
        let spokenConcentration = reading.concentration.map { "세제곱미터당 \(Js.numberToString(Js.toFixedNumber($0, 1)))마이크로그램" }
        let gradeText = reading.gradeText ?? "자료 없음"

        let shownGrade: String
        let shownConcentration: String?
        let observationText: String
        let freshnessLabel: String?
        var spoken: [String]
        switch freshness {
        case .normal:
            shownGrade = gradeText
            shownConcentration = concentration
            observationText = obsText ?? "시각 미상"
            freshnessLabel = nil
            spoken = ["\(spokenName) \(gradeText)"]
        case .dated:
            shownGrade = gradeText
            shownConcentration = concentration
            observationText = "\(obsText ?? "시각 미상") (이전 관측)"
            freshnessLabel = "이전 관측"
            spoken = ["\(spokenName) \(gradeText)", "이전 관측"]
        case .expired:
            // Keep the honest last observation time but never present the stale grade as current.
            shownGrade = "갱신 필요"
            shownConcentration = nil
            observationText = "\(obsText ?? "시각 미상") (만료)"
            freshnessLabel = "만료"
            spoken = ["\(spokenName) 관측 만료", "갱신 필요"]
        case .unknownTime:
            shownGrade = gradeText
            shownConcentration = concentration
            observationText = "시각 미상"
            freshnessLabel = "시각 미상"
            spoken = ["\(spokenName) \(gradeText)"]
        }
        if freshness != .expired, let spokenConcentration { spoken.append(spokenConcentration) }
        if let obsText {
            spoken.append(freshness == .expired ? "마지막 \(obsText)" : obsText)
        } else {
            spoken.append("관측 시각 미상")
        }

        return WatchAirPollutantDetail(
            pollutant: pollutant,
            title: title(pollutant),
            shortLabel: shortLabel(pollutant),
            freshness: freshness,
            isMissing: false,
            gradeText: shownGrade,
            grade: freshness == .expired ? nil : reading.grade,
            concentrationText: shownConcentration,
            observationTimeText: observationText,
            freshnessLabel: freshnessLabel,
            voiceOverText: spoken.joined(separator: ", ")
        )
    }

    private static func sourceName(_ source: String) -> String {
        switch source.lowercased() {
        case "airkorea": "에어코리아"
        case "google": "Google"
        case "aqicn": "AQICN"
        default: source
        }
    }

    private static func standardName(_ standardID: String) -> String {
        switch standardID.lowercased() {
        case "airkorea": "한국 기준"
        case "airkorea_who": "WHO 기준"
        case "airnow": "미국 AirNow 기준"
        case "aqicn": "AQICN 기준"
        default: standardID
        }
    }
}
