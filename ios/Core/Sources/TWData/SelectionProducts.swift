import Foundation
import TWDomain
import TWModel

public enum SelectionProduct: Hashable, Sendable { case warnings, air, pollen }

/// Exact request arguments, including every key specific to this product.
public struct SelectionTarget: Hashable, Sendable {
    public let product: SelectionProduct
    public let lat: Double
    public let lon: Double
    public let language: String
    public let units: String
    public let key: String

    public init(product: SelectionProduct, lat: Double, lon: Double, language: String, units: String, key: String) {
        self.product = product
        self.lat = lat
        self.lon = lon
        self.language = language
        self.units = units
        self.key = key
    }
}

/// Screen-owned, serial access, in memory only. Each dispatch is a distinct token.
public final class SelectionProducts {
    fileprivate struct Identity: Hashable, Sendable {
        let place: String
        let country: String?
        let language: String
        let airUnit: String
        let version: String
        let target: SelectionTarget
    }

    public final class Dispatch: Sendable {
        fileprivate let visit: UUID
        fileprivate let scope: ForecastSelectionScope
        fileprivate let identity: Identity
        public var target: SelectionTarget { identity.target }

        fileprivate init(_ visit: UUID, _ scope: ForecastSelectionScope, _ identity: Identity) {
            self.visit = visit
            self.scope = scope
            self.identity = identity
        }
    }

    private struct Receipt {
        let ticket: Dispatch
        let reply: ForecastSelectionSupplement
    }

    private var visit = UUID()
    private var scope: ForecastSelectionScope?
    private var targets: [SelectionProduct: SelectionTarget] = [:]
    private var pending: [SelectionProduct: Dispatch] = [:]
    private var accepted: [SelectionProduct: Receipt] = [:]
    private var memory: [Identity: Receipt] = [:]

    public init() {}

    private func identity(_ scope: ForecastSelectionScope, _ target: SelectionTarget) -> Identity {
        Identity(place: scope.placeId, country: scope.country, language: scope.language, airUnit: scope.airUnit,
                 version: scope.version, target: target)
    }

    public func enter(_ scope: ForecastSelectionScope, targets: [SelectionTarget]) {
        visit = UUID()
        pending.removeAll()
        accepted.removeAll()
        self.scope = scope
        self.targets = [:]
        for target in targets { self.targets[target.product] = target }
        if !["live", "failed"].contains(scope.status) { memory.removeAll() }
    }

    /// Resolve newly available products while keeping a compatible warning from first load.
    public func resolve(_ current: ForecastSelectionScope, available: [SelectionTarget]) {
        guard let scope, current.placeId == scope.placeId, current.country == scope.country,
              current.language == scope.language, current.airUnit == scope.airUnit, current.version == scope.version,
              ["live", "failed"].contains(scope.status), ["live", "failed"].contains(current.status) else {
            enter(current, targets: available)
            return
        }
        var updated: [SelectionProduct: SelectionTarget] = [:]
        for target in available { updated[target.product] = target }
        for (product, target) in targets where updated[product] != target {
            pending[product] = nil
            accepted[product] = nil
        }
        self.scope = current
        targets = updated
    }

    public func dispatch(_ product: SelectionProduct) -> Dispatch? {
        guard let scope, let target = targets[product], ["live", "failed"].contains(scope.status),
              product != .warnings || scope.country != "KR", scope.version == TWModel.apiVersion else { return nil }
        let ticket = Dispatch(visit, scope, identity(scope, target))
        pending[product] = ticket
        return ticket
    }

    public func invalidate(_ product: SelectionProduct) {
        pending[product] = nil
        accepted[product] = nil
        if let scope, let target = targets[product] { memory[identity(scope, target)] = nil }
    }

    public func accept(_ ticket: Dispatch, warnings: CoordinateWarnings, at now: Int64) -> Bool {
        ticket.target.product == .warnings && ticket.target.lat == warnings.lat && ticket.target.lon == warnings.lon &&
            complete(ticket, warnings.selectionPayload, now)
    }

    public func accept(_ ticket: Dispatch, air: CoordinateAirForecast, at now: Int64) -> Bool {
        ticket.target.product == .air && complete(ticket, air.selectionPayload, now)
    }

    public func accept(_ ticket: Dispatch, pollen: CoordinatePollenForecast, at now: Int64, zone: String?) -> Bool {
        ticket.target.product == .pollen && complete(ticket, pollen.selectionPayload, now, zone)
    }

    public func empty(_ ticket: Dispatch) -> Bool { complete(ticket, nil, 0) }

    func complete(_ ticket: Dispatch, _ payload: JSONValue?, _ now: Int64, _ zone: String? = nil) -> Bool {
        let target = ticket.target
        guard pending[target.product] === ticket else { return false }
        invalidate(target.product)
        guard let payload else { return true }
        let original = ticket.scope
        let receipt = Receipt(ticket: ticket, reply: ForecastSelectionSupplement(payload: payload, generation: original.generation,
            placeId: original.placeId, lat: target.lat, lon: target.lon))
        guard !read(receipt, now, zone).isEmpty else { return false }
        accepted[target.product] = receipt
        memory[ticket.identity] = receipt
        return true
    }

    public func reuse(_ ticket: Dispatch, at now: Int64, zone: String? = nil) -> Bool {
        let product = ticket.target.product
        guard let scope, let target = targets[product], let receipt = memory[ticket.identity],
              ticket.visit != visit, receipt.ticket === ticket, pending[product] == nil,
              identity(scope, target) == ticket.identity, !read(receipt, now, zone).isEmpty else { return false }
        accepted[product] = receipt
        return true
    }

    private func read(_ receipt: Receipt, _ now: Int64, _ zone: String?) -> [ForecastSelectionFact] {
        let facts = ForecastSelectionWire.productFacts(receipt.ticket.target.product, receipt.reply, receipt.ticket.scope, now, zone)
        let current = facts.contains { now < ($0.eligibleUntilMs ?? .max) && ($0.kind != "forecast" || now <= $0.atMs) }
        return current ? facts : []
    }

    /// Pass no evidence while waiting for first weather. Only verified warnings may be considered then.
    public func input(_ current: ForecastSelectionScope, at now: Int64, weather: ForecastWireEvidence? = nil,
                      zone: String? = nil) -> ForecastSelectionInput {
        guard ["live", "failed"].contains(current.status) else { return .init() }
        var base = weather?.input(scope: current, at: now) ?? ForecastSelectionInput()
        for (product, receipt) in accepted {
            guard identity(current, receipt.ticket.target) == receipt.ticket.identity, weather != nil || product == .warnings else { continue }
            let rows = read(receipt, now, zone)
            if rows.isEmpty {
                accepted[product] = nil
                memory[receipt.ticket.identity] = nil
            }
            base.facts.append(contentsOf: rows)
        }
        return base
    }
}
