#if TW_WEATHER_ASSISTANT
import CoreLocation
import Foundation
import Observation
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit

enum AssistantPlaceInput: Sendable {
    case current
    case selection(String)
    case publicName(String, country: String?, locality: String?)
    case publicPoint(lat: Double, lon: Double)
}

@MainActor
final class AssistantRuntime {
    struct Fix: Sendable {
        let point: Location
        let date: Date
        var accuracy: Double = 0

        func isFresh(at now: Date) -> Bool {
            let age = now.timeIntervalSince(date)
            return 0...60 ~= age && AssistantPublicPlace.validPoint(lat: point.lat, lon: point.long)
        }
    }

    enum Subject: Sendable {
        case publicPlace(AssistantPublicPlace)
        case remotePublic(AssistantPublicLookup.Reference)
        case saved(String, Location)
        case current(Fix)

        var isPrivate: Bool {
            switch self {
            case .publicPlace, .remotePublic: false
            case .saved, .current: true
            }
        }
    }

    struct Target: Sendable {
        let subject: Subject
        let point: AssistantWeatherReader.Point
        let zone: String
        let resolution: String
        let publicLabel: String?
    }

    struct Reply {
        let status: AssistantStatus
        let dialog: String
        let detail: String
        var preview: URL? = nil
        var handoff: String? = nil
        var choices: [AssistantPublicPlace] = []
        var publicResult: String? = nil
        var privateHandoff = false
        var evidence: [AssistantEvidence] = []
        var windows: [AssistantWindow] = []
    }

    struct PendingDetail {
        let targets: [Target]
        let title: String
        let text: String
        let expires: Date
    }

    typealias Read = @Sendable (AssistantWeatherReader.Point, AssistantWeatherQuery, String, Set<String>) async throws
        -> (primary: JSONValue, pollen: JSONValue?, warnings: JSONValue?)

    static let shared: AssistantRuntime = {
        let runtime = AssistantRuntime(
            protected: { UIApplication.shared.isProtectedDataAvailable },
            active: { UIApplication.shared.applicationState == .active },
            restore: {
                if let state = AppLaunch.shared.holder.state { return state }
                // Cold background paths read existing initialized state without triggering migration or registration.
                guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                else { return nil }
                return try? AppStateStore(url: support.appendingPathComponent("TodayWeather/app_state.json")).load()
            },
            zone: { AppLaunch.shared.repository.cached($0)?.timeZoneId },
            authorizedLocation: { AssistantLocation.authorized },
            locate: { await AssistantLocation().oneFix() },
            read: { try await AssistantWeatherTransport.load(point: $0, query: $1, language: $2, approvedSources: $3) },
            clock: AssistantWeatherTransport.clock,
            approvedSources: AssistantWeatherTransport.fixtureApprovals
        )
        runtime.observeProtection()
        return runtime
    }()

    private let protected: () -> Bool
    private let active: () -> Bool
    private let restore: () -> AppState?
    private let zone: (Place) -> String?
    private let authorizedLocation: () -> Bool
    private let locate: () async -> Fix?
    private let read: Read
    private let clock: () -> Date
    private let catalog: AssistantCatalog
    private let preferredLanguages: () -> [String]
    private let approvedSources: Set<String>
    private let publicLookup: AssistantPublicLookup?
    private var pending: [String: PendingDetail] = [:]
    private var latestPrivate: PendingDetail?
    private var lockObserver: NSObjectProtocol?

    init(protected: @escaping () -> Bool, active: @escaping () -> Bool, restore: @escaping () -> AppState?,
         zone: @escaping (Place) -> String?, authorizedLocation: @escaping () -> Bool,
         locate: @escaping () async -> Fix?, read: @escaping Read, clock: @escaping () -> Date = Date.init,
         catalog: AssistantCatalog = .bundled, publicLookup: AssistantPublicLookup? = nil,
         preferredLanguages: @escaping () -> [String] = { Locale.preferredLanguages },
         approvedSources: Set<String> = []) {
        self.protected = protected
        self.active = active
        self.restore = restore
        self.zone = zone
        self.authorizedLocation = authorizedLocation
        self.locate = locate
        self.read = read
        self.clock = clock
        self.catalog = catalog
        self.publicLookup = publicLookup
        self.preferredLanguages = preferredLanguages
        self.approvedSources = approvedSources
    }

    private func observeProtection() {
        lockObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.latestPrivate = nil }
        }
    }

    private var savedState: AppState? {
        guard protected(), let state = restore(), state.migration != nil else { return nil }
        return state
    }

    // A restored row must still bind to its stable key and agree with the store's integrity checks.
    // Do not call restorePushPlaces: it can mint keys in memory on a corrupt/missing mapping.
    private func saved(_ key: String, in state: AppState? = nil) -> Place? {
        guard protected(), key.utf8.count == 64, let state = state ?? savedState
        else { return nil }
        return state.assistantSavedPlace(key: key)
    }

    func entities(ids: [String]? = nil, matching string: String? = nil) -> [(String, String, String?)] {
        let format = AssistantPresentation(languages: preferredLanguages())
        var entities: [(String, String, String?)] = []
        if let string {
            switch catalog.resolve(name: string) {
            case .matched(let place): entities.append(publicEntity(place, format: format))
            case .choices(let places): entities += places.map { publicEntity($0, format: format) }
            case .unavailable: break
            }
        } else {
            entities = (ids == nil ? Array(catalog.places.prefix(8)) : catalog.places)
                .map { publicEntity($0, format: format) }
        }
        if let ids {
            // Entities returned to any background host use a generic private display value.
            for id in ids where id.hasPrefix("saved:") && saved(String(id.dropFirst(6))) != nil {
                entities.append((id, format.privateLabel(), nil))
            }
            if ids.contains("current") { entities.append(("current", currentTitle, nil)) }
            return ids.compactMap { id in entities.first(where: { $0.0 == id }) }
        }
        if string == nil { entities.insert(("current", currentTitle, nil), at: 0) }
        let foreground = active()
        if protected(), let state = savedState, let rows = state.pushPlaces, foreground || string != nil {
            let savedMatches: [(String, String, String?)] = rows.compactMap { row in
                let id = AppState.assistantEntityID(for: row.key)
                guard let place = saved(id, in: state), let label = place.name ?? place.address else { return nil }
                if let string {
                    guard label.compare(string, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame
                        || place.address?.compare(string, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame
                    else { return nil }
                }
                return ("saved:" + id, foreground ? String(label.prefix(80)) : format.privateLabel(), nil)
            }
            // A background picker can resolve an explicitly typed unique saved name without exporting that name.
            if foreground || (entities.isEmpty && savedMatches.count == 1) { entities += savedMatches }
        }
        return Array(entities.prefix(20))
    }

    private var currentTitle: String {
        String(localized: "Assistant Current Location", defaultValue: "Current Location")
    }

    private func publicEntity(_ place: AssistantPublicPlace, format: AssistantPresentation) -> (String, String, String?) {
        ("public:" + place.id, place.name(language: format.language), "\(place.locality), \(place.country)")
    }

    func airStandard(_ explicit: AssistantAirStandard?) -> AssistantAirStandard {
        explicit ?? savedState.flatMap { AssistantAirStandard(rawValue: $0.units.airUnit == "WHO"
            ? "airkorea_who" : $0.units.airUnit) } ?? (Locale.current.region?.identifier == "KR" ? .airkorea : .airnow)
    }

    func run(_ query: AssistantWeatherQuery, places: [AssistantPlaceInput], time: AssistantTime,
             explicitZone: String? = nil, allowPublicLookup: Bool = false, compactBriefing: Bool = false,
             temperature: AssistantPresentation.Temperature? = nil,
             speed: AssistantPresentation.Speed? = nil, precipitation: AssistantPresentation.Precipitation? = nil) async -> Reply {
        let at = clock()
        let units = savedState?.units
        let region = Locale.current.region?.identifier ?? ""
        let us = region == "US"
        let imperialSpeed = us || region == "GB"
        let kmhRegions: Set<String> = ["DE", "CA", "AU", "FR", "BR", "ES", "MX", "CH", "AT", "BE", "IE", "NZ",
                                      "PT", "AR", "CL", "CO", "UY"]
        let format = AssistantPresentation(languages: preferredLanguages(),
            temperature: temperature ?? units.flatMap { .init(rawValue: $0.temperatureUnit) } ?? (us ? .f : .c),
            speed: speed ?? units.flatMap { .init(rawValue: $0.windSpeedUnit) } ?? (imperialSpeed ? .mph : kmhRegions.contains(region) ? .kmh : .mps),
            precipitation: precipitation ?? units.flatMap { .init(rawValue: $0.precipitationUnit) } ?? (us ? .inches : .mm))
        let maxSites = query.operation == .compare ? 5 : 1
        let minSites = query.operation == .compare ? 2 : 1
        guard minSites...maxSites ~= places.count else { return failure(.needsLocation, .unknownName, format) }
        guard query.operation == .resolve || !query.metrics.isEmpty else { return failure(.unsupported, .missingField, format) }
        if query.operation != .resolve && approvedSources.isDisjoint(with: ["KMA", "VC"]) {
            return failure(.unavailable, .approvalMissing, format)
        }

        var targets: [Target] = []
        var windows: [AssistantWindow] = []
        for place in places {
            let target: Target
            do {
                switch try await resolve(place, zoneOverride: explicitZone, allowPublicLookup: query.operation == .resolve && allowPublicLookup) {
                case .target(let resolved): target = resolved
                case .choices(let choices):
                    let labels = choices.map { "\($0.name(language: format.language)) · \($0.locality), \($0.country)" }
                    var reply = failure(.needsLocation, .ambiguous, format, hints: labels)
                    reply.choices = choices
                    reply.publicResult = reply.detail
                    return reply
                case .remoteChoices(let choices):
                    let labels = choices.map { [$0.label, $0.locality, $0.country].compactMap { $0 }.joined(separator: " · ") }
                    return failure(.needsLocation, .ambiguous, format, hints: labels)
                }
                if query.operation != .resolve {
                    windows.append(try AssistantWindow.resolve(time, at: at, zone: target.zone))
                }
                targets.append(target)
            } catch let failure as AssistantTimeError {
                return self.failure(.needsTime, failure.reason, format, hints: failure.options)
            } catch {
                let reason = error as? AssistantReason ?? .unknownName
                let status: AssistantStatus = reason == .unknownZone ? .needsTime
                    : reason == .noPermission ? .permissionRequired : .needsLocation
                return failure(status, reason, format)
            }
        }
        guard Set(targets.map(\.pointKey)).count == targets.count else {
            return failure(.needsLocation, .ambiguous, format)
        }
        if query.operation == .resolve {
            guard let target = targets.first, allowed(target) else { return failure(.permissionRequired, .noPermission, format) }
            let text = [target.publicLabel ?? format.privateLabel(), target.point.country, target.zone]
                .compactMap { $0 }.joined(separator: " · ")
            return answer(.ok, title: format.status(.ok), detail: text, targets: targets, query: query,
                          at: clock())
        }

        guard targets.allSatisfy({ allowed($0) }) else { return failure(.permissionRequired, .noPermission, format) }
        guard targets.allSatisfy({
            AssistantWeatherTransport.permitsPrimary(country: $0.point.country, approvedSources: approvedSources)
        }) else { return failure(.unavailable, .approvalMissing, format) }
        var evidence = await readAll(targets, windows: windows, query: query, format: format, at: at)
        guard !Task.isCancelled, targets.allSatisfy({ allowed($0) }) else {
            return failure(.permissionRequired, .noPermission, format)
        }
        let finished = clock()
        evidence = zip(evidence, windows).map { evidence, window in
            let fresh = evidence.fresh(at: finished)
            return query.operation == .precipitation ? fresh.forPrecipitation(in: window) : fresh
        }
        let usable = evidence.contains { !$0.facts.isEmpty }
        let reasoning = [.advice, .compare].contains(query.operation)
        let decision = reasoning ? AssistantPolicy.evaluate(query, sites: zip(targets, windows).enumerated().map {
            AssistantPolicy.Site(window: $0.element.1, evidence: evidence[$0.offset], resolution: $0.element.0.resolution)
        }, now: at) : nil
        let status: AssistantStatus = !usable ? .unavailable
            : !evidence.allSatisfy({ $0.gaps.isEmpty }) || decision?.kind == .abstain ? .partial : .ok
        var lines: [String] = []
        var full: [String] = []
        for (i, target) in targets.enumerated() {
            let name = target.publicLabel ?? format.privateLabel()
            let title = targets.count > 1 ? "\(i + 1). \(name)" : name
            full.append(title)
            lines.append(title)
            full.append(format.weather(evidence[i], window: windows[i], operation: query.operation, limit: 144))
            lines.append(compactBriefing && targets.count == 1
                ? format.briefing(evidence[i], window: windows[i])
                : format.weather(evidence[i], window: windows[i], operation: query.operation, limit: 6))
        }
        if let decision {
            let statement = format.decision(decision)
            lines.insert(statement, at: 0)
            full.insert(statement, at: 0)
        }
        var reply = answer(status, title: format.status(status), detail: lines.joined(separator: "\n"), targets: targets,
                           query: query, at: finished, fullDetail: full.joined(separator: "\n"),
                           factExpiry: evidence.flatMap(\.facts).map(\.expiresAt).min(),
                           speechFirst: compactBriefing && usable)
        reply.evidence = evidence
        reply.windows = windows
        return reply
    }

    private func readAll(_ targets: [Target], windows: [AssistantWindow], query: AssistantWeatherQuery,
                         format: AssistantPresentation, at now: Date) async -> [AssistantEvidence] {
        await withTaskGroup(of: (Int, AssistantEvidence).self, returning: [AssistantEvidence].self) { group in
            for (index, target) in targets.enumerated() {
                let reader = read
                let language = format.language
                let window = windows[index]
                let sources = target.subject.isPrivate
                    ? approvedSources.subtracting(["google", "cams_europe", "AEMET", "meteo-france"])
                    : approvedSources
                group.addTask {
                    do {
                        guard !Task.isCancelled, await self.allowed(target) else { throw AssistantReason.noPermission }
                        let wire = try await reader(target.point, query, language, sources)
                        return (index, AssistantWeatherReader.read(wire.primary, pollen: wire.pollen, warnings: wire.warnings,
                            point: target.point, query: query, window: window, at: now, approvedSources: sources, siteZone: target.zone))
                    } catch {
                        var evidence = AssistantEvidence()
                        evidence.record(error as? AssistantReason ?? .providerUnavailable)
                        return (index, evidence)
                    }
                }
            }
            var result = Array(repeating: AssistantEvidence(), count: targets.count)
            for await (index, evidence) in group { result[index] = evidence }
            return result
        }
    }

    private enum Resolution {
        case target(Target)
        case choices([AssistantPublicPlace])
        case remoteChoices([AssistantPublicLookup.Choice])
    }

    private func resolve(_ input: AssistantPlaceInput, zoneOverride: String?, allowPublicLookup: Bool = false) async throws -> Resolution {
        switch input {
        case .selection(let value) where value == "current":
            return try await resolve(.current, zoneOverride: zoneOverride)
        case .selection(let value) where value.hasPrefix("public:"):
            guard let place = catalog.places.first(where: { "public:" + $0.id == value }) else { throw AssistantReason.expiredRef }
            return .target(target(place))
        case .selection(let value) where value.hasPrefix("saved:"):
            guard protected() else { throw AssistantReason.noPermission }
            let id = String(value.dropFirst(6))
            guard let place = saved(id), let point = place.location else { throw AssistantReason.expiredRef }
            let timeZone = place.country == "KR" ? "Asia/Seoul" : zone(place) ?? zoneOverride
            guard let timeZone, TimeZone(identifier: timeZone) != nil else { throw AssistantReason.unknownZone }
            return .target(.init(subject: .saved(id, point),
                point: .init(lat: point.lat, lon: point.long, country: place.country), zone: timeZone,
                resolution: "exact", publicLabel: nil))
        case .current:
            guard protected(), authorizedLocation() else { throw AssistantReason.noPermission }
            guard let fix = await locate(), fix.isFresh(at: clock()) else { throw AssistantReason.unavailablePosition }
            guard protected(), authorizedLocation() else { throw AssistantReason.noPermission }
            let row = savedState?.places.first(where: \.currentPosition)
            let prior = row?.location.map { CLLocation(latitude: $0.lat, longitude: $0.long) }
            let current = CLLocation(latitude: fix.point.lat, longitude: fix.point.long)
            let nearby = prior.map { current.distance(from: $0) <= 500 } == true
            let country = nearby ? row?.country : nil
            let timeZone = country == "KR" ? "Asia/Seoul" : (nearby ? row.flatMap(zone) : nil) ?? zoneOverride
            guard let timeZone, TimeZone(identifier: timeZone) != nil else { throw AssistantReason.unknownZone }
            return .target(.init(subject: .current(fix), point: .init(lat: fix.point.lat, lon: fix.point.long, country: country),
                                 zone: timeZone, resolution: fix.accuracy <= 1000 ? "exact" : "approximate", publicLabel: nil))
        case .publicName(let name, let country, let locality):
            switch catalog.resolve(name: name, country: country, locality: locality) {
            case .matched(let place): return .target(target(place))
            case .choices(let choices): return .choices(choices)
            case .unavailable(let reason):
                let candidates = [name] + (locality.map(AssistantCatalog.localityCandidates) ?? [])
                guard allowPublicLookup, let publicLookup, let state = savedState, !matchesPrivateText(candidates, in: state),
                      let request = AssistantPublicLookup.Name(language: AssistantPresentation(languages: preferredLanguages()).language,
                                                              query: name, country: country, locality: locality)
                else { throw reason }
                switch await publicLookup.resolve(request, optedIn: true) {
                case .match(let match):
                    return .target(.init(subject: .remotePublic(match.reference), point: match.point, zone: match.zone,
                                         resolution: "exact", publicLabel: match.label))
                case .choices(let choices): return .remoteChoices(choices)
                case .clarify(let reason): throw reason
                }
            }
        case .publicPoint(let lat, let lon):
            guard AssistantPublicPlace.validPoint(lat: lat, lon: lon) else { throw AssistantReason.unknownName }
            let matches = catalog.places.filter { $0.resolution == "exact" && $0.lat == lat && $0.lon == lon }
            guard matches.count == 1, let place = matches.first else { throw AssistantReason.unknownName }
            return .target(target(place))
        case .selection: throw AssistantReason.expiredRef
        }
    }

    private func matchesPrivateText(_ texts: [String], in state: AppState) -> Bool {
        func key(_ value: String) -> String {
            value.precomposedStringWithCompatibilityMapping.split(whereSeparator: \.isWhitespace).joined(separator: " ")
                .folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
        }
        let keys = Set(texts.map(key))
        return state.places.contains { place in
            [place.name, place.address].compactMap { $0 }.contains { keys.contains(key($0)) }
        }
    }

    private func target(_ place: AssistantPublicPlace) -> Target {
        .init(subject: .publicPlace(place), point: .init(lat: place.lat, lon: place.lon, country: place.country),
              zone: place.zone, resolution: place.resolution,
              publicLabel: place.name(language: AssistantPresentation(languages: preferredLanguages()).language))
    }

    private func allowed(_ target: Target) -> Bool {
        switch target.subject {
        case .current(let fix): return protected() && authorizedLocation() && fix.isFresh(at: clock())
        case .saved(let id, let point): return protected() && saved(id)?.location == point
        case .publicPlace: return true
        case .remotePublic(let reference): return reference.isValid(at: clock())
        }
    }

    private func answer(_ status: AssistantStatus, title: String, detail: String, targets: [Target],
                        query: AssistantWeatherQuery, at time: Date,
                        fullDetail: String? = nil, factExpiry: Date? = nil, speechFirst: Bool = false) -> Reply {
        var preview: URL?
        if targets.count == 1, case .publicPlace(let place) = targets[0].subject, status != .unavailable {
            let pollutant = query.metrics.intersection([.aqi, .pm25, .pm10, .o3, .co, .no2, .so2]).first?.rawValue
            preview = place.preview(view: query.view, pollutant: pollutant)
        }
        let privateReply = targets.contains { $0.subject.isPrivate }
        var handoff: String?
        if status != .unavailable {
            let expires = min(factExpiry ?? .distantFuture, time.addingTimeInterval(120))
            let destination = PendingDetail(targets: targets, title: title, text: fullDetail ?? detail, expires: expires)
            if privateReply {
                latestPrivate = destination
            } else {
                pending = pending.filter { $0.value.expires > time }
                if pending.count < 12 {
                    let token = UUID().uuidString
                    pending[token] = destination
                    handoff = token
                }
            }
        }
        let dialog = String((speechFirst ? detail : title + "\n" + detail).prefix(1200))
        if privateReply {
            // Snippet and dialog retain generic place labels. No aliases, raw point or persistent identifiers.
            return Reply(status: status, dialog: dialog, detail: title, privateHandoff: status != .unavailable)
        }
        return Reply(status: status, dialog: dialog, detail: detail,
                     preview: preview, handoff: handoff, publicResult: speechFirst ? (fullDetail ?? detail) : detail)
    }

    func canOpenLatestPrivate() -> Bool {
        latestPrivate.map { validDetail($0) } ?? false
    }

    func consumeLatestPrivate() -> PendingDetail? {
        guard active() else { return nil }
        defer { latestPrivate = nil }
        guard let detail = latestPrivate, validDetail(detail) else { return nil }
        return detail
    }

    func canOpenDetail(_ token: String) -> Bool {
        guard let detail = pending[token] else { return false }
        return validDetail(detail)
    }

    func consumeDetail(_ token: String) -> PendingDetail? {
        guard let detail = pending.removeValue(forKey: token), validDetail(detail) else { return nil }
        return detail
    }

    func validDetail(_ detail: PendingDetail) -> Bool {
        clock() < detail.expires && detail.targets.allSatisfy { allowed($0) }
    }

    private func failure(_ status: AssistantStatus, _ reason: AssistantReason,
                         _ format: AssistantPresentation, hints: [String] = []) -> Reply {
        let text = ([format.status(status), format.reason(reason)] + hints).joined(separator: "\n")
        return .init(status: status, dialog: text, detail: text, publicResult: text)
    }
}

private extension AssistantRuntime.Target {
    var pointKey: String { "\(point.lat),\(point.lon)" }
}

@MainActor
private final class AssistantLocation: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var continuation: CheckedContinuation<AssistantRuntime.Fix?, Never>?
    private var timer: Task<Void, Never>?

    static var authorized: Bool {
        let status = CLLocationManager().authorizationStatus
        return status == .authorizedAlways || status == .authorizedWhenInUse
    }

    func oneFix() async -> AssistantRuntime.Fix? {
        guard Self.authorized, UIApplication.shared.isProtectedDataAvailable else { return nil }
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                guard !Task.isCancelled else { continuation.resume(returning: nil); return }
                self.continuation = continuation
                timer = Task { [weak self] in
                    do { try await Task.sleep(for: .seconds(5)) } catch { return }
                    self?.finish(nil)
                }
                manager.requestLocation()
            }
        } onCancel: {
            Task { @MainActor in self.finish(nil) }
        }
    }

    private func finish(_ fix: AssistantRuntime.Fix?) {
        timer?.cancel()
        timer = nil
        manager.stopUpdatingLocation()
        let waiter = continuation
        continuation = nil
        waiter?.resume(returning: fix)
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let fixes = locations.filter { $0.horizontalAccuracy >= 0 }.map {
            AssistantRuntime.Fix(point: .init(lat: $0.coordinate.latitude, long: $0.coordinate.longitude), date: $0.timestamp, accuracy: $0.horizontalAccuracy)
        }
        Task { @MainActor in
            let now = Date()
            self.finish(fixes.filter { $0.isFresh(at: now) }.max(by: { $0.date < $1.date }))
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        Task { @MainActor in self.finish(nil) }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in if !Self.authorized { self.finish(nil) } }
    }
}
#endif
