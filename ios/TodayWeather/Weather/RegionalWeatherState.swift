import Foundation
import Observation
import TWData
import TWDomain
import TWModel
import TWStorage

@MainActor
@Observable
final class RegionalWeatherState {
    enum Sheet: Identifiable, Equatable {
        case warnings, air, reading

        var id: Self { self }
    }

    private struct City: Equatable {
        let key: String
        let location: Location?
        let country: String?
    }

    private struct Request: Equatable {
        let city: City
        let weatherDate: Date?
        let units: UnitSettings
        let locale: String
    }

    private enum Supplement: Sendable {
        case air(CoordinateAirForecast?)
        case pollen(CoordinatePollenForecast?)
    }

    private let session: WeatherSession
    private let shell: ShellModel
    private var request: Request?
    private var warnings: CoordinateWarnings?
    private var air: CoordinateAirForecast?
    private var pollen: CoordinatePollenForecast?
    private var now: Date
    private var connected = true
    private var selectionActive = false
    @ObservationIgnored private let products = SelectionProducts()
    @ObservationIgnored private var warningTicket: SelectionProducts.Dispatch?
    @ObservationIgnored private var warningMemory: [SelectionTarget: (SelectionProducts.Dispatch, CoordinateWarnings)] = [:]
    @ObservationIgnored private var airMemory: [SelectionTarget: (SelectionProducts.Dispatch, CoordinateAirForecast)] = [:]
    @ObservationIgnored private var pollenMemory: [SelectionTarget: (SelectionProducts.Dispatch, CoordinatePollenForecast)] = [:]
    @ObservationIgnored private var selectionScope: ForecastSelectionScope?
    private var presentationRevision = 0
    private var pendingAir: City?
    var sheet: Sheet?
    private(set) var sheetDismissals = 0

    func sheetDismissed() { sheetDismissals += 1 }

    var reading: Date?
    var isDailyReading = false

    func openReading(_ value: Date, daily: Bool) {
        reading = value
        isDailyReading = daily
        sheet = .reading
    }
    private(set) var preferredPollutant: String?
    @ObservationIgnored private var load: Task<Void, Never>?
    @ObservationIgnored private var warningLoad: Task<Void, Never>?
    @ObservationIgnored private var awaitsPreferenceWeather = false
    @ObservationIgnored private var deadline: Task<Void, Never>?
    @ObservationIgnored private var generation = 0

    init(session: WeatherSession, shell: ShellModel) {
        self.session = session
        self.shell = shell
        now = session.now
    }

    private func city(_ place: Place, entry: WeatherEntry?) -> City {
        City(key: WeatherRepository.key(place), location: place.location, country: entry?.viewedCountry ?? place.country)
    }

    private func weatherLoad(_ place: Place, units: UnitSettings) -> WeatherRepository.PresentationLoad {
        session.repository.presentationLoad(place, units: units, language: shell.locale.acceptLanguage)
    }

    var allowsCompatibility: Bool {
        guard let place = session.selected, let units = session.state?.units else { return true }
        switch weatherLoad(place, units: units) {
        case .failed: return false
        case .undecided, .running:
            return !connected || session.repository.regionalEntry(place)?.isLive == true
        case .published, .noAttempt: return true
        }
    }

    private func scope(for place: Place, entry: WeatherEntry?, units: UnitSettings) -> ForecastSelectionScope {
        let outcome = weatherLoad(place, units: units)
        let status = !connected ? "offline" : outcome == .failed ? "failed" : outcome == .noAttempt && entry?.isLive != true ? "cache" : "live"
        return ForecastSelectionScope(placeId: WeatherRepository.key(place), country: entry?.viewedCountry ?? place.country,
            generation: entry?.selectionEvidence?.generation ?? "", language: shell.locale.acceptLanguage,
            airUnit: units.airUnit, version: TWModel.apiVersion, status: status)
    }

    private func targets(_ place: Place, entry: WeatherEntry?, units: UnitSettings, scope: ForecastSelectionScope) -> [SelectionTarget] {
        guard let location = place.location, connected, scope.status != "cache" else { return [] }
        var targets: [SelectionTarget] = []
        if scope.country == "FR" || scope.country == "ES" || scope.country == nil {
            let query = units.warningQueryUnits.map { "\($0.0)=\($0.1)" }.joined(separator: "&")
            targets.append(.init(product: .warnings, lat: location.lat, lon: location.long,
                                 language: scope.language, units: query, key: "warnings"))
        }
        let weatherKey = entry?.selectionEvidence?.generation ?? ""
        if entry?.isLive == true, entry?.coordinateAirForecastAvailable == true {
            targets.append(.init(product: .air, lat: location.lat, lon: location.long,
                                 language: scope.language, units: "", key: weatherKey))
        }
        if entry?.isLive == true, entry?.coordinatePollenForecastAvailable == true {
            targets.append(.init(product: .pollen, lat: location.lat, lon: location.long,
                                 language: scope.language, units: "", key: weatherKey))
        }
        return targets
    }

    private func reconcileSelection(_ place: Place, entry: WeatherEntry?, units: UnitSettings) {
        let current = scope(for: place, entry: entry, units: units)
        let available = targets(place, entry: entry, units: units, scope: current)
        let previous = selectionScope
        let newVisit = !selectionActive || previous?.placeId != current.placeId ||
            previous?.country != current.country || previous?.language != current.language ||
            previous?.airUnit != current.airUnit || request?.units != units || (previous?.status == "offline") != (current.status == "offline") ||
            (previous?.status == "cache") != (current.status == "cache")
        selectionActive = true
        selectionScope = current
        let instant = ForecastPresentation.milliseconds(now)
        if newVisit {
            products.enter(current, targets: available)
            warningTicket = nil
            air = nil
            pollen = nil
            airMemory = airMemory.filter { $0.value.1.validUntil > now }
            pollenMemory = pollenMemory.filter { $0.value.1.validUntil > now }
            warningMemory = warningMemory.filter { _, receipt in
                receipt.1.sources.contains { ($0.freshUntil ?? .distantPast) > now }
            }
            if let target = available.first(where: { $0.product == .warnings }), let receipt = warningMemory[target],
               ForecastPresentation.authoritative(receipt.1, country: current.country, at: now),
               products.reuse(receipt.0, at: instant, zone: entry?.timeZoneId) {
                warningTicket = receipt.0
                warnings = receipt.1
            }
            for target in available {
                if let receipt = airMemory[target], products.reuse(receipt.0, at: instant, zone: entry?.timeZoneId) {
                    air = receipt.1
                }
                if let receipt = pollenMemory[target], products.reuse(receipt.0, at: instant, zone: entry?.timeZoneId) {
                    pollen = receipt.1
                }
            }
        } else {
            products.resolve(current, available: available)
        }
        if !connected {
            warningMemory.removeAll()
            airMemory.removeAll()
            pollenMemory.removeAll()
            warnings = nil
        }
    }

    func connectionChanged(online: Bool) {
        guard connected != online else { return }
        connected = online
        now = session.now
        if let place = session.selected, let units = session.state?.units {
            reconcileSelection(place, entry: session.repository.regionalEntry(place), units: units)
        }
        reconcileAvailability()
        scheduleDeadline()
    }

    var hasAirTab: Bool { shell.capabilities.hasAirTab }

    var presentation: ForecastPresentation? { presentation(at: now) }

    func presentation(at time: Date) -> ForecastPresentation? {
        _ = presentationRevision
        guard let place = session.selected, !place.disable, let state = session.state else { return nil }
        let entry = session.repository.regionalEntry(place)
        let current = scope(for: place, entry: entry, units: state.units)
        let instant = ForecastPresentation.milliseconds(time)
        let matched = selectionActive && selectionScope == current
        let input = matched ? products.input(current, at: instant, weather: entry?.selectionEvidence,
                                             zone: entry?.timeZoneId) : ForecastSelectionInput()
        let result = ForecastSelector.select(current, input, at: instant)
        let accepted = warningTicket == nil ? [] : warnings?.current(at: time).warnings ?? []
        let record = entry?.weather["currentWeather"]
        let domestic = record?["specialInfo"]?.arrayValue ?? record?["special"]?.arrayValue ?? []
        let catalog = Catalog(locale: shell.locale)
        let zone = entry?.timeZoneId.flatMap(TimeZone.init(identifier:)) ??
            (entry?.weather["source"]?.stringValue == "KMA" ? TimeZone(identifier: "Asia/Seoul") : nil)
        return ForecastPresentation.build(result, warnings: accepted, domestic: domestic, at: time, zone: zone,
            units: state.units, locale: Locale(identifier: shell.locale.acceptLanguage), text: { catalog($0) })
    }

    var forecast: RegionalForecast? {
        guard let place = session.selected, !place.disable, let state = session.state else { return nil }
        let entry = session.repository.regionalEntry(place)
        let city = city(place, entry: entry)
        let matches = request?.city == city && request?.units == state.units && request?.locale == shell.locale.acceptLanguage
        let record = entry?.weather ?? JSONObject()
        guard record["currentWeather"] != nil || matches && (air != nil || warnings != nil) else { return nil }
        return RegionalForecast(record: record, country: city.country, units: state.units, timeZoneId: entry?.timeZoneId,
            now: now, air: matches && entry?.coordinateAirForecastAvailable == true ? air : nil,
            pollen: matches && entry?.coordinatePollenForecastAvailable == true ? pollen : nil,
            warnings: matches ? warnings : nil,
            includeDomesticWarnings: connected && weatherLoad(place, units: state.units) != .failed &&
                (entry.map { $0.isLive && (now.timeIntervalSince($0.loadedAt) < 600 ||
                    presentation?.messages.contains { $0.action == "warnings" && !$0.isRanked } == true) } ?? false),
            preciseHours: entry?.preciseHours ?? [])
    }

    var officialFooter: URL? {
        let forecast = forecast
        let country = forecast?.country ?? shell.viewedPlace.flatMap(shell.resolvedCountry)
        let link = shell.capabilities.officialWarningLinks(country: country, activeWarning: forecast?.hasWarning == true).footer
        return link.flatMap { URL(string: $0) }
    }

    func openAir(pollutant: String?, fromLink: Bool = false) {
        preferredPollutant = pollutant
        if forecast?.hasAir == true {
            sheet = .air
        } else if fromLink, let place = session.selected {
            pendingAir = city(place, entry: session.repository.regionalEntry(place))
        }
    }

    func openWarnings() { sheet = .warnings }

    func closeForLink() {
        pendingAir = nil
        sheet = nil
    }

    func synchronize(active: Bool, refresh: Bool = false) {
        now = session.now
        guard active, let place = session.selected, !place.disable, let state = session.state else {
            sheet = nil
            pendingAir = nil
            selectionActive = false
            warningTicket = nil
            if let selectionScope { products.enter(selectionScope, targets: []) }
            load?.cancel()
            warningLoad?.cancel()
            return
        }
        let entry = session.repository.regionalEntry(place)
        let city = city(place, entry: entry)
        reconcileSelection(place, entry: entry, units: state.units)
        let next = Request(city: city, weatherDate: entry?.loadedAt, units: state.units, locale: shell.locale.acceptLanguage)
        if let pendingAir, pendingAir.key != city.key || pendingAir.location != city.location { self.pendingAir = nil }
        guard request != next || refresh else {
            reconcileAvailability()
            scheduleDeadline()
            return
        }

        let cityChanged = request?.city != city
        let preferencesChanged = request?.units != next.units || request?.locale != next.locale
        let weatherChanged = request?.weatherDate != next.weatherDate
        // The associated weather response can update air and pollen without repeating a pending or successful
        // preference-triggered warnings request. A failed request leaves the next weather update free to retry.
        let warningAlreadyRequested = awaitsPreferenceWeather && weatherChanged &&
            (warningLoad?.isCancelled == false || warnings != nil)
        if cityChanged || weatherChanged {
            awaitsPreferenceWeather = false
        } else if preferencesChanged {
            awaitsPreferenceWeather = true
        }
        if cityChanged {
            sheet = nil
        }
        let warningContextChanged = cityChanged || preferencesChanged || refresh
        if (cityChanged || preferencesChanged) && warningTicket == nil { warnings = nil }
        if entry?.coordinateAirForecastAvailable != true { air = nil }
        if entry?.coordinatePollenForecastAvailable != true { pollen = nil }
        request = next
        if warningContextChanged || (weatherChanged && !warningAlreadyRequested) {
            loadWarnings(place, request: next)
        }
        load?.cancel()
        generation += 1
        let revision = generation
        let repository = session.repository
        let language = next.locale
        let airTicket = products.dispatch(.air)
        let pollenTicket = products.dispatch(.pollen)
        let dispatchedScope = selectionScope
        scheduleDeadline()
        load = Task { [weak self] in
            await withTaskGroup(of: Supplement.self) { group in
                if let entry, entry.coordinateAirForecastAvailable {
                    group.addTask { .air(await repository.coordinateAirForecast(entry, place: place, acceptLanguage: language)) }
                }
                if let entry, entry.coordinatePollenForecastAvailable {
                    group.addTask { .pollen(await repository.coordinatePollenForecast(entry, place: place, acceptLanguage: language)) }
                }
                for await result in group {
                    guard let self, self.accepts(revision) else { return }
                    let at = ForecastPresentation.milliseconds(self.session.now)
                    switch result {
                    case .air(let response):
                        if let response, let airTicket, let dispatchedScope,
                           ForecastPresentation.canReplace(response.selectionPayload, target: airTicket.target,
                                                           scope: dispatchedScope, at: at),
                           self.products.accept(airTicket, air: response, at: at) {
                            self.air = response
                            self.airMemory[airTicket.target] = (airTicket, response)
                        } else if self.air == nil {
                            self.air = response
                        }
                    case .pollen(let response):
                        if let response, let pollenTicket, let dispatchedScope,
                           ForecastPresentation.canReplace(response.selectionPayload, target: pollenTicket.target,
                                                           scope: dispatchedScope, at: at, zone: entry?.timeZoneId),
                           self.products.accept(pollenTicket, pollen: response, at: at, zone: entry?.timeZoneId) {
                            self.pollen = response
                            self.pollenMemory[pollenTicket.target] = (pollenTicket, response)
                        } else if self.pollen == nil {
                            self.pollen = response
                        }
                    }
                    self.presentationRevision += 1
                    self.now = self.session.now
                    self.reconcileAvailability()
                    self.scheduleDeadline()
                }
                guard let self, self.accepts(revision) else { return }
                self.reconcileAvailability()
            }
        }
        reconcileAvailability()
    }

    private func loadWarnings(_ place: Place, request: Request) {
        warningLoad?.cancel()
        warningLoad = nil
        let city = request.city
        guard city.country == "FR" || city.country == "ES" || city.country == nil, city.location != nil else { return }
        let repository = session.repository
        let ticket = products.dispatch(.warnings)
        let dispatchedScope = selectionScope
        warningLoad = Task { [weak self] in
            guard !Task.isCancelled else { return }
            let response = await repository.coordinateWarnings(place: place, acceptLanguage: request.locale,
                                                               includeUpcoming: true, units: request.units)
            guard let self, !Task.isCancelled, self.selectionActive else { return }
            self.warningLoad = nil
            guard let selected = self.session.selected, let state = self.session.state,
                  self.city(selected, entry: self.session.repository.regionalEntry(selected)) == city,
                  state.units == request.units, self.shell.locale.acceptLanguage == request.locale else { return }
            self.now = self.session.now
            if let response, let ticket, ForecastPresentation.authoritative(response, country: city.country, at: self.now) {
                if response.warnings.isEmpty {
                    if self.products.empty(ticket) {
                        self.warnings = response
                        self.warningMemory[ticket.target] = nil
                        self.warningTicket = nil
                    }
                } else if let dispatchedScope,
                          ForecastPresentation.canReplace(response.selectionPayload, target: ticket.target, scope: dispatchedScope,
                                                          at: ForecastPresentation.milliseconds(self.now)),
                          self.products.accept(ticket, warnings: response, at: ForecastPresentation.milliseconds(self.now)) {
                    self.warnings = response
                    self.warningTicket = ticket
                    self.warningMemory[ticket.target] = (ticket, response)
                }
            } else if let response, city.country != "FR" || response.selectionPayload?["location"]?["country"]?.stringValue == "FR",
                      self.warningTicket == nil {
                self.warnings = response
            }
            self.presentationRevision += 1
            self.reconcileAvailability()
            self.scheduleDeadline()
        }
    }

    private func accepts(_ revision: Int) -> Bool {
        guard !Task.isCancelled, generation == revision, let place = session.selected, let state = session.state else { return false }
        let entry = session.repository.regionalEntry(place)
        return request == Request(city: city(place, entry: entry), weatherDate: entry?.loadedAt,
                                  units: state.units, locale: shell.locale.acceptLanguage)
    }

    private func reconcileAvailability() {
        let forecast = forecast
        if sheet == .warnings, forecast?.hasWarning != true { sheet = nil }
        if sheet == .air, forecast?.hasAir != true { sheet = nil }
        if pendingAir != nil, shell.selected == .forecast, forecast?.hasAir == true {
            pendingAir = nil
            sheet = .air
        }
    }

    private func scheduleDeadline() {
        deadline?.cancel()
        let forecast = forecast
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = forecast?.zone ?? .gmt
        var utc = Calendar(identifier: .iso8601)
        utc.timeZone = .gmt
        let dailyBoundaries = [calendar.dateInterval(of: .day, for: now)?.end, utc.dateInterval(of: .day, for: now)?.end]
        let domesticExpiry = forecast?.domesticWarnings.isEmpty == false ? request?.weatherDate?.addingTimeInterval(600) : nil
        let times = dailyBoundaries + [calendar.dateInterval(of: .hour, for: now)?.end, presentation?.nextChange,
                                      RegionalForecast.nextWarningBoundary(warnings, after: now),
                                      forecast?.nextAirBoundary, pollen?.validUntil, domesticExpiry,
                                      forecast?.policy.uvWindow.map { Date(timeIntervalSince1970: $0.endMs / 1000) }]
        guard let next = times.compactMap({ $0 }).filter({ $0 > now }).min() else { return }
        deadline = Task { [weak self] in
            guard let session = self?.session else { return }
            do { try await session.waitForPresentation(until: next) } catch { return }
            guard !Task.isCancelled, let self else { return }
            self.now = self.session.now
            self.reconcileAvailability()
            self.scheduleDeadline()
        }
    }
}
