import Foundation
import TWDomain
import TWStorage

/// Bounded, local inputs for the app's existing entry and destination owners.
public struct PushEntry: Equatable, Sendable {
    public enum Kind: Equatable, Sendable { case weather, air(String), warning(Notice) }

    public struct Notice: Equatable, Sendable {
        public struct Reference: Equatable, Sendable {
            public let areaCode: String
            public let issue: String
            public let sequence: String
            public let type: String
            public let level: String
            public let command: String
        }

        public let reference: Reference
        let end: Date?
        let title: String
        let body: String

        public func selection(now: Date, cancelled: Reference? = nil) -> WarningSelection {
            let status: WarningSelection.Status = cancelled == reference || end.map { $0 <= now } == true ? .ended : .unverified
            let area = body.isEmpty ? reference.areaCode : body
            let section = WarningSituation(title: title, lines: [area])
            let card = WarningCard(heading: title, imageUrl: nil, situations: [section], note: false, comment: [])
            let issue = reference.issue
            let parts = [4, 2, 2, 2, 2].reduce(into: (position: issue.startIndex, values: [String]())) { result, width in
                let end = issue.index(result.position, offsetBy: width)
                result.values.append(String(issue[result.position..<end]))
                result.position = end
            }.values
            let minute = parts[0...2].joined(separator: "-") + " " + parts[3...4].joined(separator: ":") + " KST"
            let delivered = [reference.areaCode, reference.issue, reference.sequence, reference.type, reference.level,
                             reference.command].joined(separator: "/")
            return WarningSelection(card: card, section: section, area: area, status: status, issuedAt: minute,
                                    origin: .notification(reference: delivered, end: end))
        }
    }

    public let receipt: String
    public let key: String?
    public let movingVersion: String?
    public let kind: Kind?

    public init?(data: [String: String], title: String?, body: String?, platformID: String?,
                 localID: @autoclosure () -> String = UUID().uuidString) {
        let candidate = data["placeKey"]
        let event = data["eventId"]
        let legacy = data["cityIndex"].flatMap { Self.matches($0, "[0-9]{1,10}") ? $0 : nil }
        guard legacy != nil || ["navVersion", "placeKey", "navKind"].contains(where: { data[$0] != nil }) else { return nil }
        let eventValid = event.map { Self.matches($0, "[A-Za-z0-9_.:-]{1,128}") } ?? true
        let validKey = PushPlace.validKey(candidate)
        if let event, eventValid {
            receipt = "event:" + event + ":" + (validKey ? candidate! : legacy ?? "unresolved")
        } else if let platformID, !platformID.isEmpty, platformID.utf8.count <= 256 {
            receipt = "platform:" + platformID
        } else {
            receipt = "local:" + localID()
        }
        key = validKey ? candidate : nil
        movingVersion = data["currentLocationVersion"]
        guard data["navVersion"] == "1", validKey, eventValid,
              movingVersion == nil || PushPlace.validKey(movingVersion) else { kind = nil; return }
        switch data["navKind"] {
        case "weather":
            kind = .weather
        case "air":
            kind = data["navMetric"].flatMap { ["pm25", "pm10", "o3", "no2", "so2", "co"].contains($0) ? .air($0) : nil }
        case "warning":
            kind = Self.notice(data, title: title, body: body).map(Kind.warning)
        default:
            kind = nil
        }
    }

    public func index(in state: AppState) -> Int? {
        guard kind != nil, let key, let rows = state.pushPlaces else { return nil }
        let matches = state.places.indices.filter { index in
            guard rows.indices.contains(index), !state.places[index].disable, rows[index].key == key,
                  rows[index].slot != nil else { return false }
            return state.places[index].currentPosition
                ? movingVersion != nil && movingVersion == rows[index].movingVersion
                : movingVersion == nil
        }
        return matches.count == 1 ? matches.first : nil
    }

    private static func matches(_ value: String, _ pattern: String) -> Bool {
        value.utf8.count <= 128 && value.range(of: "\\A(?:\(pattern))\\z", options: .regularExpression) != nil
    }

    private static func minute(_ text: String) -> Date? {
        guard matches(text, "[0-9]{12}"), let year = Int(text.prefix(4)), year >= 1900 else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = TimeZone(secondsFromGMT: 9 * 3600)
        formatter.dateFormat = "yyyyMMddHHmm"
        guard let date = formatter.date(from: text), formatter.string(from: date) == text else { return nil }
        return date
    }

    private static func notice(_ data: [String: String], title: String?, body: String?) -> Notice? {
        guard data["issuer"] == "KMA", let area = data["areaCode"], matches(area, "[A-Za-z0-9-]{1,16}"),
              let issue = data["tmFc"], let issuedAt = minute(issue),
              let sequence = data["tmSeq"], matches(sequence, "[0-9]{1,10}"),
              let type = data["warnVar"], ["1", "2", "3", "4", "5", "6", "7", "8", "9", "12", "13"].contains(type),
              let level = data["warnStress"], ["0", "1", "2"].contains(level),
              let command = data["command"], ["1", "3", "6", "7"].contains(command) else { return nil }
        let end = data["endTime"].flatMap(minute)
        if data["endTime"] != nil && (end.map { $0 >= issuedAt } != true) { return nil }
        return Notice(reference: .init(areaCode: area, issue: issue, sequence: sequence, type: type, level: level, command: command),
                      end: end, title: String((title ?? "KMA").prefix(200)), body: String((body ?? "").prefix(500)))
    }
}
