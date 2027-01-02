import Foundation
import TWModel

/// The native public-name endpoint is independent of the weather transport and of assistant hosts.
public struct AssistantPublicLookup: Sendable {
    public struct Name: Equatable, Encodable, Sendable {
        public let language: String
        public let query: String
        public let country: String?
        public let locality: String?

        public init?(language: String, query: String, country: String? = nil, locality: String? = nil,
                     savedLabels: [String] = []) {
            let fields = [query, locality].compactMap { $0 }
            guard ["en", "es", "ja", "de", "pt", "fr", "ko"].contains(language),
                  fields.allSatisfy({ text in
                      text.unicodeScalars.count <= 160 &&
                          AssistantCatalog.normalized(text).map { !AssistantCatalog.hasCoordinates($0) } == true
                  }),
                  !AssistantCatalog.matchesPrivateText(fields, savedLabels: savedLabels),
                  country.map({ $0.utf8.count == 2 && $0.utf8.allSatisfy { 65...90 ~= $0 } }) != false
            else { return nil }
            self.language = language
            self.query = query
            self.country = country
            self.locality = locality
        }
    }

    /// Supply these claims only from the native host's trusted grant issuer or verifier.
    public struct Grant: Sendable {
        public let bearer: String
        public let audience: URL
        public let caller: String
        public let selectionScope: String
        public let boundName: Name
        public let issuedAt: Date
        public let expiresAt: Date

        public init(bearer: String, audience: URL, caller: String, selectionScope: String,
                    boundName: Name, issuedAt: Date, expiresAt: Date) {
            self.bearer = bearer
            self.audience = audience
            self.caller = caller
            self.selectionScope = selectionScope
            self.boundName = boundName
            self.issuedAt = issuedAt
            self.expiresAt = expiresAt
        }
    }

    public struct Response: Sendable {
        public let url: URL
        public let status: Int
        public let contentType: String?
        public let cacheControl: String?
        public let body: Data

        public init(url: URL, status: Int, contentType: String?, cacheControl: String?, body: Data) {
            self.url = url
            self.status = status
            self.contentType = contentType
            self.cacheControl = cacheControl
            self.body = body
        }
    }

    /// References stay in memory with the verified scope. This client never sends a reference back to the server.
    public struct Reference: Sendable {
        private let value: String
        public let expiresAt: Date
        private let caller: String
        private let scope: String

        fileprivate init(_ value: String, expiresAt: Date, grant: Grant) {
            self.value = value
            self.expiresAt = expiresAt
            caller = grant.caller
            scope = grant.selectionScope
        }

        public func isValid(at date: Date) -> Bool { date < expiresAt }

        func belongs(to grant: Grant, at date: Date) -> Bool {
            caller == grant.caller && scope == grant.selectionScope && date < grant.expiresAt && isValid(at: date)
        }

        fileprivate var unique: String { value }
    }

    public struct Match: Sendable {
        public let label: String
        public let zone: String
        public let point: AssistantWeatherReader.Point
        public let reference: Reference
    }

    public struct Choice: Sendable {
        public let label: String
        public let locality: String?
        public let country: String?
        public let reference: Reference
    }

    public enum Outcome: Sendable {
        case match(Match)
        case choices([Choice])
        case clarify(AssistantReason)
    }

    public typealias Authorize = @Sendable (URL, Name) async -> Grant?
    public typealias Transport = @Sendable (URLRequest) async throws -> Response

    private let origin: URL
    private let endpoint: URL
    private let enabled: Bool
    private let authorize: Authorize
    private let send: Transport
    private let clock: @Sendable () -> Date

    public init?(origin: URL, enabled: Bool = false, authorize: @escaping Authorize, transport: @escaping Transport,
                 clock: @escaping @Sendable () -> Date = Date.init) {
        guard let url = URLComponents(url: origin, resolvingAgainstBaseURL: false), url.scheme == "https",
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil,
              url.path.isEmpty, url.query == nil, url.fragment == nil,
              let endpoint = URL(string: origin.absoluteString + "/v1/places/resolve") else { return nil }
        self.origin = origin
        self.endpoint = endpoint
        self.enabled = enabled
        self.authorize = authorize
        self.send = transport
        self.clock = clock
    }

    public func resolve(_ name: Name, optedIn: Bool) async -> Outcome {
        guard enabled, optedIn, !Task.isCancelled, let grant = await authorize(origin, name),
              valid(grant, name, at: clock()) else { return .clarify(.unknownName) }
        do {
            var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
            request.httpMethod = "POST"
            request.httpShouldHandleCookies = false
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
            request.setValue("Bearer " + grant.bearer, forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(name)
            guard (request.httpBody?.count ?? 0) <= 2048 else { return .clarify(.unknownName) }
            let response = try await send(request)
            let now = clock()
            guard !Task.isCancelled, valid(grant, name, at: now), response.url == endpoint, response.status == 200,
                  response.contentType?.lowercased().split(separator: ";").first == "application/json",
                  response.cacheControl?.lowercased().split(separator: ",").contains(where: {
                      $0.trimmingCharacters(in: .whitespaces) == "no-store"
                  }) == true, response.body.count <= 65_536 else { return .clarify(.unknownName) }
            return parse(try JSONValue.parse(response.body), name: name, grant: grant, now: now)
        } catch {
            return .clarify(.unknownName)
        }
    }

    private func valid(_ grant: Grant, _ name: Name, at now: Date) -> Bool {
        grant.audience == origin && grant.boundName == name && grant.issuedAt <= now && now < grant.expiresAt
            && grant.expiresAt.timeIntervalSince(grant.issuedAt) <= 300
            && token(grant.caller, pattern: #"^[A-Za-z0-9._:-]{1,160}$"#)
            && token(grant.selectionScope, pattern: #"^[A-Za-z0-9._:-]{1,160}$"#)
            && token(grant.bearer, pattern: #"^[A-Za-z0-9._~+/=-]{1,2048}$"#)
    }

    private func token(_ value: String, pattern: String) -> Bool {
        value.utf8.allSatisfy { 33...126 ~= $0 } && value.range(of: pattern, options: .regularExpression) != nil
    }

    private func text(_ value: JSONValue?) -> String? {
        guard let text = value?.stringValue, AssistantCatalog.normalized(text) != nil else { return nil }
        return text
    }

    private func keys(_ object: JSONValue, _ allowed: Set<String>) -> Bool {
        object.objectValue.map { Set($0.keys).isSubset(of: allowed) } == true
    }

    private func reference(_ row: JSONValue, grant: Grant, now: Date) -> Reference? {
        guard row["inputIndex"]?.numberValue?.double == 0, let id = row["ref"]?.stringValue,
              !id.hasPrefix("private_display_"), token(id, pattern: #"^[A-Za-z0-9_-]{8,128}$"#),
              let expiry = AssistantClock.instant(row["expiresAt"]?.stringValue), now < expiry,
              expiry.timeIntervalSince(now) <= 300 else { return nil }
        return Reference(id, expiresAt: min(expiry, grant.expiresAt), grant: grant)
    }

    private func parse(_ envelope: JSONValue, name: Name, grant: Grant, now: Date) -> Outcome {
        guard keys(envelope, ["result", "catalogPoint"]), let result = envelope["result"],
              keys(result, ["contractVersion", "policyVersion", "language", "status", "summary",
                            "places", "choices", "gaps", "detailUrl"]),
              result["contractVersion"]?.stringValue == "1.0", result["policyVersion"]?.stringValue == "public-places-1",
              result["language"]?.stringValue == name.language,
              let summary = result["summary"]?.stringValue, !summary.isEmpty, summary.count <= 2048
        else { return .clarify(.unknownName) }
        if result["status"]?.stringValue == "needs_location", envelope["catalogPoint"] == nil, result["places"] == nil,
           result["detailUrl"] == nil, let rows = result["choices"]?.arrayValue, (2...25).contains(rows.count),
           result["gaps"]?.arrayValue?.contains(where: { $0["reason"]?.stringValue == "ambiguous" }) == true {
            let choices = rows.compactMap { row -> Choice? in
                guard keys(row, ["label", "locality", "country", "inputIndex", "ref", "expiresAt"]),
                      let label = text(row["label"]), let reference = reference(row, grant: grant, now: now)
                else { return nil }
                let country = row["country"]?.stringValue
                let locality = text(row["locality"])
                guard country.map({ token($0, pattern: "^[A-Z]{2}$") }) != false,
                      row["locality"] == nil || locality != nil,
                      name.country == nil || name.country == country else { return nil }
                return Choice(label: label, locality: locality, country: country, reference: reference)
            }
            guard choices.count == rows.count, Set(choices.map(\.reference.unique)).count == choices.count
            else { return .clarify(.unknownName) }
            return .choices(Array(choices.prefix(8)))
        }
        guard result["status"]?.stringValue == "ok", result["choices"] == nil, result["gaps"] == nil,
              let sites = result["places"]?.arrayValue, sites.count == 1, let site = sites.first,
              keys(site, ["id", "label", "zone", "resolution", "limitations", "inputIndex", "ref", "expiresAt"]),
              let point = envelope["catalogPoint"], keys(point, ["id", "lat", "lon", "country"]),
              let id = point["id"]?.stringValue, token(id, pattern: "^[a-z0-9-]{1,64}$"),
              site["id"]?.stringValue == "public_place_" + id, site["resolution"]?.stringValue == "exact",
              let label = text(site["label"]), let zone = site["zone"]?.stringValue, AssistantWindow.calendar(zone) != nil,
              let ref = reference(site, grant: grant, now: now), ref.belongs(to: grant, at: now),
              let lat = point["lat"]?.numberValue?.double, let lon = point["lon"]?.numberValue?.double,
              AssistantPublicPlace.validPoint(lat: lat, lon: lon),
              let country = point["country"]?.stringValue, token(country, pattern: "^[A-Z]{2}$"),
              name.country == nil || name.country == country else { return .clarify(.unknownName) }
        return .match(.init(label: label, zone: zone, point: .init(lat: lat, lon: lon, country: country), reference: ref))
    }
}
