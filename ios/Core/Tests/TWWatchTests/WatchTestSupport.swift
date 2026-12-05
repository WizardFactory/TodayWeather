import Foundation
import TWModel
import TWWatch

enum WatchTestCorpus {
    /// The test bundle's own copy of the corpus subset (`resources: [.copy("Corpus")]`), written by
    /// ios/tools/import_corpus.py. Reading the bundle rather than the source tree keeps the tests runnable on a
    /// watchOS Simulator, where the source checkout is not part of the installed test bundle.
    static var root: URL {
        guard let url = Bundle.module.url(forResource: "Corpus", withExtension: nil) else {
            fatalError("TWWatchTests bundle has no Corpus folder; run python3 ios/tools/import_corpus.py")
        }
        return url
    }

    static func read(_ relativePath: String) throws -> JSONValue {
        let data = try Data(contentsOf: root.appendingPathComponent(relativePath))
        return try JSONValue.parse(data)
    }

    static func readData(_ relativePath: String) throws -> Data {
        try Data(contentsOf: root.appendingPathComponent(relativePath))
    }

    static func kstDate(year: Int, month: Int, day: Int, hour: Int, minute: Int, second: Int = 0) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let components = DateComponents(
            year: year,
            month: month,
            day: day,
            hour: hour,
            minute: minute,
            second: second
        )
        return calendar.date(from: components)!
    }
}

actor RecordingWatchTransport: WatchHTTPTransport {
    typealias Handler = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    private let handler: Handler
    private(set) var requests: [URLRequest] = []

    init(handler: @escaping Handler) {
        self.handler = handler
    }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        requests.append(request)
        return try await handler(request)
    }

    func recordedRequests() -> [URLRequest] {
        requests
    }
}

/// A counter that callers can await deterministically (no wall-clock timing).
actor AsyncSignal {
    private var count = 0
    private var waiters: [(target: Int, continuation: CheckedContinuation<Void, Never>)] = []
    private var boundedWaiters: [UUID: (target: Int, continuation: CheckedContinuation<Bool, Never>, timer: Task<Void, Never>)] = [:]

    func signal() {
        count += 1
        let ready = waiters.filter { $0.target <= count }
        waiters.removeAll { $0.target <= count }
        ready.forEach { $0.continuation.resume() }
        for (id, waiter) in boundedWaiters where waiter.target <= count {
            boundedWaiters[id] = nil
            waiter.timer.cancel()
            waiter.continuation.resume(returning: true)
        }
    }

    /// Resumes with `true` as soon as the count reaches `target` (no polling), or with `false` after
    /// `limit`, so a regression fails the test instead of hanging it. The limit is a hang guard, not a
    /// timing assumption: keep it far above any run time seen under load.
    func wait(atLeast target: Int, within limit: Duration) async -> Bool {
        guard count < target else { return true }
        let id = UUID()
        return await withCheckedContinuation { continuation in
            let timer = Task { [weak self] in
                guard (try? await Task.sleep(for: limit)) != nil else { return }
                await self?.expire(id)
            }
            boundedWaiters[id] = (target, continuation, timer)
        }
    }

    private func expire(_ id: UUID) {
        boundedWaiters.removeValue(forKey: id)?.continuation.resume(returning: false)
    }

    func wait(atLeast target: Int = 1) async {
        guard count < target else { return }
        await withCheckedContinuation { continuation in
            waiters.append((target, continuation))
        }
    }

    var value: Int { count }
}

/// Holds every `transport.send` until released, and reports when sends have started, so concurrency
/// tests confirm their waiters (an in-flight join or a cross-process peer wait) before the response.
final class TransportGate: Sendable {
    let sendStarted = AsyncSignal()
    let released = AsyncSignal()
    /// Signalled on every peer-poll sleep of a coordinator built with `peerSleep`.
    let peerPolls = AsyncSignal()

    func transport(_ data: Data) -> RecordingWatchTransport {
        RecordingWatchTransport { [self] request in
            await self.sendStarted.signal()
            await self.released.wait()
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (data, response)
        }
    }

    /// A coordinator `sleep` that reports each peer poll, then yields briefly.
    var peerSleep: @Sendable (Duration) async throws -> Void {
        { [self] _ in
            await self.peerPolls.signal()
            try await Task.sleep(for: .milliseconds(2))
        }
    }

    func release() async {
        await released.signal()
    }

    /// Waits until `condition` holds, yielding between checks; fails the wait after `limit`. The limit
    /// only stops a regression from hanging the run; it is far above run times seen on loaded CI hosts.
    static func waitUntil(
        limit: Duration = .seconds(60),
        _ condition: @Sendable () async -> Bool
    ) async -> Bool {
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: limit)
        while clock.now < deadline {
            if await condition() { return true }
            try? await Task.sleep(for: .milliseconds(1))
        }
        return await condition()
    }
}
