import Foundation
import Network
import Testing
@testable import TWData

struct URLSessionCacheTests {
    struct PolicyCase: Sendable, CustomTestStringConvertible {
        let testDescription: String
        let field: String?
        let value: String
        let bypass: Bool

        init(_ description: String, _ field: String?, _ value: String, bypass: Bool = false) {
            testDescription = description
            self.field = field
            self.value = value
            self.bypass = bypass
        }
    }

    @Test(arguments: [
        PolicyCase("absent", nil, ""),
        PolicyCase("empty", "Cache-Control", ""),
        PolicyCase("max-age only", "Cache-Control", "max-age=0"),
        PolicyCase("no-cache", "Cache-Control", "no-cache", bypass: true),
        PolicyCase("no-store", "Cache-Control", "no-store", bypass: true),
        PolicyCase("mixed-case directive", "Cache-Control", "No-CaChE", bypass: true),
        PolicyCase("compound directives", "Cache-Control", "no-cache, no-store", bypass: true),
        PolicyCase("compound with whitespace and value", "Cache-Control", "max-age=0,  NO-STORE=1", bypass: true),
        PolicyCase("lower-case field", "cache-control", "no-cache", bypass: true),
        PolicyCase("mixed-case field", "Cache-CoNtRoL", "no-store", bypass: true),
        PolicyCase("directive name inside another token", "Cache-Control", "x-no-store, example=no-cache")
    ])
    func selectsRequestCachePolicy(_ row: PolicyCase) throws {
        let url = try #require(URL(string: "https://offline-fixture.test/warnings"))
        var headers = ["Accept-Language": "fr-KR", "X-Test": "unchanged"]
        if let field = row.field { headers[field] = row.value }
        let request = URLSessionGet.request(for: url, headers: headers)
        #expect(request.url == url)
        for (field, value) in headers {
            #expect(request.value(forHTTPHeaderField: field) == value)
        }
        if row.field == nil { #expect(request.value(forHTTPHeaderField: "Cache-Control") == nil) }
        #expect(request.cachePolicy == (row.bypass ? .reloadIgnoringLocalCacheData : .useProtocolCachePolicy))
    }

    enum CacheCase: CaseIterable, Sendable {
        case noStore, noCache, noStoreOffline

        var directive: String { self == .noCache ? "no-cache" : "no-store" }
    }

    @Test(arguments: CacheCase.allCases)
    func bypassesHTTPFreshURLCache(_ row: CacheCase) async throws {
        let listener = try LoopbackWarningServer()
        defer { listener.cancel() }
        let url = try await listener.start()
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = URLCache(memoryCapacity: 1_048_576, diskCapacity: 0, diskPath: nil)
        configuration.timeoutIntervalForRequest = 3
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let http = URLSessionGet(session: session)
        let stored = Data("stored warnings".utf8)
        let updated = Data("updated warnings".utf8)
        let first = try await http.get(url, headers: [:])
        try #require(first == stored)
        try #require(listener.requests == 1)
        listener.answer(updated)

        // Prove this entry is HTTP-fresh and will be reused without a bypass directive.
        let control = try await http.get(url, headers: [:])
        try #require(control == stored)
        try #require(listener.requests == 1)
        let headers = ["Cache-Control": row.directive]
        if row == .noStoreOffline {
            await listener.stop()
            do {
                let fallback = try await http.get(url, headers: headers)
                Issue.record("Expected a connection error, received \(String(decoding: fallback, as: UTF8.self))")
            } catch let error as URLError {
                #expect(error.code == .cannotConnectToHost || error.code == .networkConnectionLost)
            }
            #expect(listener.requests == 1)
        } else {
            let bypassed = try await http.get(url, headers: headers)
            #expect(bypassed == updated)
            #expect(listener.requests == 2)
        }
    }
}

/// A real HTTP endpoint. URLProtocol doubles bypass the URLSession cache machinery under test.
private final class LoopbackWarningServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "URLSessionCacheTests.loopback")
    private let lock = NSLock()
    private var body = Data("stored warnings".utf8)
    private var count = 0

    init() throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
    }

    var requests: Int { lock.withLock { count } }

    func answer(_ body: Data) { lock.withLock { self.body = body } }

    func start() async throws -> URL {
        try await withCheckedThrowingContinuation { (ready: CheckedContinuation<URL, any Error>) in
            listener.stateUpdateHandler = { [weak self] state in
                guard let self else { return }
                switch state {
                case .ready:
                    self.listener.stateUpdateHandler = nil
                    if let port = self.listener.port,
                       let url = URL(string: "http://127.0.0.1:\(port.rawValue)/warnings") {
                        ready.resume(returning: url)
                    } else {
                        ready.resume(throwing: URLError(.badURL))
                    }
                case .failed(let error), .waiting(let error):
                    self.listener.stateUpdateHandler = nil
                    ready.resume(throwing: error)
                default: break
                }
            }
            listener.newConnectionHandler = { [weak self] connection in
                guard let self else { connection.cancel(); return }
                connection.start(queue: self.queue)
                self.receive(connection, bytes: Data())
            }
            listener.start(queue: queue)
        }
    }

    func cancel() { listener.cancel() }

    func stop() async {
        await withCheckedContinuation { (stopped: CheckedContinuation<Void, Never>) in
            queue.async {
                self.listener.stateUpdateHandler = { [weak self] state in
                    if case .cancelled = state {
                        self?.listener.stateUpdateHandler = nil
                        stopped.resume()
                    }
                }
                self.listener.cancel()
            }
        }
    }

    private func receive(_ connection: NWConnection, bytes: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, complete, error in
            guard let self, error == nil, let data else { connection.cancel(); return }
            var request = bytes
            request.append(data)
            if request.range(of: Data("\r\n\r\n".utf8)) != nil {
                self.respond(connection)
            } else if complete || request.count > 16_384 {
                connection.cancel()
            } else {
                self.receive(connection, bytes: request)
            }
        }
    }

    private func respond(_ connection: NWConnection) {
        let body = lock.withLock {
            count += 1
            return self.body
        }
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.timeZone = TimeZone(secondsFromGMT: 0)
        date.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
        let headers = [
            "HTTP/1.1 200 OK", "Date: \(date.string(from: Date()))", "Cache-Control: max-age=300",
            "Content-Type: text/plain", "Content-Length: \(body.count)", "Connection: close", "", ""
        ]
        var response = Data(headers.joined(separator: "\r\n").utf8)
        response.append(body)
        connection.send(content: response, contentContext: .finalMessage, isComplete: true,
                        completion: .contentProcessed { _ in connection.cancel() })
    }
}
