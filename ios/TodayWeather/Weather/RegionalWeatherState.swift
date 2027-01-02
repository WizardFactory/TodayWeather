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
        case warnings, warningList, air, reading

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
    private var readingGeneration: String?
    private var warnings: CoordinateWarnings?
    private var actionWarnings: CoordinateWarnings?
    private var air: CoordinateAirForecast?
    private var pollen: CoordinatePollenForecast?
    private var airTicket: SelectionProducts.Dispatch?
    private var pollenTicket: SelectionProducts.Dispatch?
    private var detailWarnings: CoordinateWarnings?
    private var detailAir: CoordinateAirForecast?
    private var detailPollen: CoordinatePollenForecast?
    private var now: Date
    private var connected = true
    private var selectionActive = false
    @ObservationIgnored private var products = SelectionProducts()
    @ObservationIgnored private var warningTicket: SelectionProducts.Dispatch?
    @ObservationIgnored private var warningMemory: [SelectionTarget: (SelectionProducts.Dispatch, CoordinateWarnings)] = [:]
    @ObservationIgnored private var airMemory: [SelectionTarget: (SelectionProducts.Dispatch, CoordinateAirForecast)] = [:]
    @ObservationIgnored private var pollenMemory: [SelectionTarget: (SelectionProducts.Dispatch, CoordinatePollenForecast)] = [:]
    @ObservationIgnored private var selectionScope: ForecastSelectionScope?
    private var presentationRevision = 0
    private var linkedAir: City?
    private var airLoadingRevision: Int?
    private var offeredAirTab = false
    var linkedReading: RegionalReading?
    var sheet: Sheet? {
        didSet {
            if oldValue == .air && sheet != .air { linkedAir = nil }
        }
    }

    var hasExplicitAir: Bool {
        guard let linkedAir, let place = session.selected, !place.disable else { return false }
        return linkedAir.key == WeatherRepository.key(place) && linkedAir.location == place.location
    }

    var hasUsableWeather: Bool {
        session.selected.flatMap(session.repository.regionalEntry)?.weather["currentWeather"]?.objectValue != nil
    }

    var airLinkLoading: Bool {
        if hasExplicitAir && session.hasPendingPositionOperation { return true }
        guard connected, let place = session.selected else { return false }
        let entry = session.repository.regionalEntry(place)
        return session.hasPendingWeatherOperation ||
            (airLoadingRevision == generation && entry?.isLive == true && matchingReadingGeneration(entry))
    }

    func airRetryDismissed() {
        if sheet != .air && !offeredAirTab && !offersAirTab { linkedAir = nil }
        reconcileAvailability()
    }

    private(set) var sheetDismissals = 0

    func sheetDismissed() {
        sheetDismissals += 1
        if sheet != .warnings { actionWarnings = nil }
    }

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
    @ObservationIgnored private var warningResponseReceived = false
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
            request?.city.location != place.location || previous?.airUnit != current.airUnit || request?.units != units || (previous?.status == "offline") != (current.status == "offline") ||
            (previous?.status == "cache") != (current.status == "cache")
        selectionActive = true
        selectionScope = current
        let instant = ForecastPresentation.milliseconds(now)
        if newVisit {
            products.enter(current, targets: available)
            warningTicket = nil
            airTicket = nil
            pollenTicket = nil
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
                    airTicket = receipt.0
                }
                if let receipt = pollenMemory[target], products.reuse(receipt.0, at: instant, zone: entry?.timeZoneId) {
                    pollen = receipt.1
                    pollenTicket = receipt.0
                }
            }
        } else {
            products.resolve(current, available: available)
        }
    }

    func connectionChanged(online: Bool) {
        guard connected != online else { return }
        connected = online
        now = session.now
        if !online {
            clearSelectionMemory()
        }
        if selectionActive, let place = session.selected, let units = session.state?.units {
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

    var forecast: RegionalForecast? { forecast(forWarningAction: false) }
    var warningActionForecast: RegionalForecast? { forecast(forWarningAction: true) }

    private func forecast(forWarningAction: Bool) -> RegionalForecast? {
        guard let place = session.selected, !place.disable, let state = session.state else { return nil }
        let entry = session.repository.regionalEntry(place)
        let city = city(place, entry: entry)
        let matches = matchesRequest(city, units: state.units)
        let shownWarnings = forWarningAction ? actionWarnings : originalWarningRows.isEmpty ? detailWarnings : warnings
        let current = scope(for: place, entry: entry, units: state.units)
        let matchingReading = matches && matchingReadingGeneration(entry)
        let canUseReceipt = matchingReading && selectionActive && selectionScope == current &&
            (current.status == "live" || current.status == "failed")
        let instant = ForecastPresentation.milliseconds(now)
        let acceptedAir = canUseReceipt && airTicket.map {
            $0.target.key == current.generation &&
            ForecastPresentation.canReplace(air?.selectionPayload, target: $0.target, scope: current, at: instant)
        } == true
        let acceptedPollen = canUseReceipt && pollenTicket.map {
            $0.target.key == current.generation &&
            ForecastPresentation.canReplace(pollen?.selectionPayload, target: $0.target, scope: current, at: instant,
                                            zone: entry?.timeZoneId)
        } == true
        // A manual envelope can outlive its last available forecast row.
        let shownAir = acceptedAir ? air : [detailAir, air].compactMap { $0 }.first { forecast in
            now < forecast.validUntil && forecast.rows.contains { row in
                (RegionalForecast.instant(row["at"]?.stringValue) ?? .distantPast) > now &&
                    !RegionalForecast.airReadings(indexes: row["indexes"], pollutants: row["pollutants"]).isEmpty
            }
        }
        let shownPollen = acceptedPollen ? pollen : detailPollen.flatMap { now < $0.validUntil ? $0 : nil } ?? pollen
        let record = entry?.weather ?? JSONObject()
        guard record["currentWeather"] != nil || matches && (shownAir != nil || shownWarnings != nil) else { return nil }
        return RegionalForecast(record: record, country: city.country, units: state.units, timeZoneId: entry?.timeZoneId,
            now: now, air: matchingReading && entry?.coordinateAirForecastAvailable == true ? shownAir : nil,
            pollen: matchingReading && entry?.coordinatePollenForecastAvailable == true ? shownPollen : nil,
            warnings: matches ? shownWarnings : nil,
            includeDomesticWarnings: connected && weatherLoad(place, units: state.units) != .failed &&
                (entry.map { $0.isLive && (now.timeIntervalSince($0.loadedAt) < 600 ||
                    presentation?.messages.contains { $0.action == "warnings" && !$0.isRanked } == true) } ?? false),
            preciseHours: entry?.preciseHours ?? [])
    }

    // The accepted bulletin owns its summary action. The manual list can also show
    // a matching bulletin whose request no longer has selection authority.
    private var originalWarningRows: [CoordinateWarnings.Warning] {
        warnings?.current(at: now).warnings ?? []
    }

    var showsWarningMarkers: Bool { warningTicket != nil && !originalWarningRows.isEmpty }
    var hasWarningDetails: Bool { forecast?.hasWarning == true || !additionalWarnings.isEmpty }

    var additionalWarnings: [CoordinateWarnings.Warning] {
        let acceptedRows = originalWarningRows
        guard !acceptedRows.isEmpty, let place = session.selected, !place.disable, let units = session.state?.units,
              matchesRequest(city(place, entry: session.repository.regionalEntry(place)), units: units),
              let detailWarnings else { return [] }
        return detailWarnings.current(at: now).warnings.filter { row in
            !acceptedRows.contains {
                $0.payload == row.payload &&
                warnings?.sources.first(where: { $0.issuer == row.issuer })?.asOf ==
                detailWarnings.sources.first(where: { $0.issuer == row.issuer })?.asOf
            }
        }
    }

    private func matchesRequest(_ city: City, units: UnitSettings) -> Bool {
        request?.city == city && request?.units == units && request?.locale == shell.locale.acceptLanguage
    }

    private func matchingReadingGeneration(_ entry: WeatherEntry?) -> Bool {
        request?.weatherDate == entry?.loadedAt && readingGeneration == entry?.selectionEvidence?.generation
    }

    var officialFooter: URL? {
        let forecast = forecast
        let country = forecast?.country ?? shell.viewedPlace.flatMap(shell.resolvedCountry)
        let link = shell.capabilities.officialWarningLinks(country: country, activeWarning: hasWarningDetails).footer
        return link.flatMap { URL(string: $0) }
    }

    func openAir(pollutant: String?, fromLink: Bool = false) {
        preferredPollutant = pollutant ?? "aqi"
        if fromLink, let place = session.selected {
            linkedAir = city(place, entry: session.repository.regionalEntry(place))
            offeredAirTab = false
        } else if forecast?.hasAir == true {
            linkedAir = nil
            sheet = .air
        }
    }

    func openWarnings() {
        actionWarnings = warningTicket == nil ? nil : warnings
        sheet = .warnings
    }
    func openWarningList() { sheet = .warningList }

    func closeForLink() {
        linkedAir = nil
        offeredAirTab = false
        sheet = nil
    }

    func synchronize(active: Bool, refresh: Bool = false) {
        now = session.now
        let place = session.selected
        let entry = place.flatMap(session.repository.regionalEntry)
        guard active, let place, !place.disable, let state = session.state else {
            sheet = nil
            linkedAir = nil
            offeredAirTab = false
            if selectionActive {
                selectionActive = false
                warningTicket = nil
                airTicket = nil
                pollenTicket = nil
                if let selectionScope { products.enter(selectionScope, targets: []) }
            }
            // Locations has no effect on transport for the same selected target.
            if case .start = shell.screen {
                discardDetails()
            } else if let place, !place.disable, let units = session.state?.units,
                      matchesRequest(city(place, entry: entry), units: units) {
                if !matchingReadingGeneration(entry) {
                    air = nil
                    pollen = nil
                    detailAir = nil
                    detailPollen = nil
                }
            } else {
                discardDetails()
            }
            return
        }
        let city = city(place, entry: entry)
        let next = Request(city: city, weatherDate: entry?.loadedAt, units: state.units, locale: shell.locale.acceptLanguage)
        if !matchesRequest(city, units: state.units) || !matchingReadingGeneration(entry) {
            air = nil
            pollen = nil
            airTicket = nil
            pollenTicket = nil
            detailAir = nil
            detailPollen = nil
        }
        reconcileSelection(place, entry: entry, units: state.units)
        if linkedAir != nil && (!hasExplicitAir || shell.selected != (hasAirTab ? .air : .forecast)) {
            linkedAir = nil
            offeredAirTab = false
            if sheet == .air { sheet = nil }
        }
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
            (warningLoad?.isCancelled == false || warningResponseReceived)
        if cityChanged || weatherChanged {
            awaitsPreferenceWeather = false
        } else if preferencesChanged {
            awaitsPreferenceWeather = true
        }
        if cityChanged && !(sheet == .air && hasExplicitAir) {
            sheet = nil
        }
        let warningContextChanged = cityChanged || preferencesChanged || refresh
        if cityChanged || preferencesChanged {
            if warningTicket == nil { warnings = nil }
            detailWarnings = nil
            if sheet == .warnings {
                actionWarnings = nil
                sheet = nil
            }
        }
        if entry?.coordinateAirForecastAvailable != true {
            air = nil
            detailAir = nil
        }
        if entry?.coordinatePollenForecastAvailable != true {
            pollen = nil
            detailPollen = nil
        }
        request = next
        readingGeneration = entry?.selectionEvidence?.generation
        if warningContextChanged || (weatherChanged && !warningAlreadyRequested) {
            loadWarnings(place, request: next)
        }
        load?.cancel()
        generation += 1
        let revision = generation
        airLoadingRevision = entry?.isLive == true && entry?.coordinateAirForecastAvailable == true ? revision : nil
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
                        self.airLoadingRevision = nil
                        if let response, let airTicket, let dispatchedScope,
                           ForecastPresentation.canReplace(response.selectionPayload, target: airTicket.target,
                                                           scope: dispatchedScope, at: at),
                           self.products.accept(airTicket, air: response, at: at) {
                            self.air = response
                            self.airTicket = airTicket
                            self.detailAir = nil
                            self.airMemory[airTicket.target] = (airTicket, response)
                        } else if let response, self.session.now < response.validUntil,
                                  response.rows.contains(where: {
                                      !RegionalForecast.airReadings(indexes: $0["indexes"], pollutants: $0["pollutants"]).isEmpty
                                  }) {
                            self.detailAir = response
                        }
                    case .pollen(let response):
                        if let response, let pollenTicket, let dispatchedScope,
                           ForecastPresentation.canReplace(response.selectionPayload, target: pollenTicket.target,
                                                           scope: dispatchedScope, at: at, zone: entry?.timeZoneId),
                           self.products.accept(pollenTicket, pollen: response, at: at, zone: entry?.timeZoneId) {
                            self.pollen = response
                            self.pollenTicket = pollenTicket
                            self.detailPollen = nil
                            self.pollenMemory[pollenTicket.target] = (pollenTicket, response)
                        } else if let response, response.region == city.country, self.session.now < response.validUntil {
                            self.detailPollen = response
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
        warningResponseReceived = false
        let city = request.city
        guard city.country == "FR" || city.country == "ES" || city.country == nil, city.location != nil else { return }
        let repository = session.repository
        let ticket = products.dispatch(.warnings)
        let dispatchedScope = selectionScope
        warningLoad = Task { [weak self] in
            guard !Task.isCancelled else { return }
            let response = await repository.coordinateWarnings(place: place, acceptLanguage: request.locale,
                                                               includeUpcoming: true, units: request.units)
            guard let self, !Task.isCancelled else { return }
            self.warningLoad = nil
            guard let selected = self.session.selected, let state = self.session.state,
                  self.city(selected, entry: self.session.repository.regionalEntry(selected)) == city,
                  state.units == request.units, self.shell.locale.acceptLanguage == request.locale else { return }
            self.now = self.session.now
            self.warningResponseReceived = response != nil
            if let response { self.applyWarningResponse(response, city: city, ticket: ticket, scope: dispatchedScope) }
            self.presentationRevision += 1
            self.reconcileAvailability()
            self.scheduleDeadline()
        }
    }

    private func applyWarningResponse(_ response: CoordinateWarnings, city: City,
                                      ticket: SelectionProducts.Dispatch?, scope: ForecastSelectionScope?) {
        let country = response.selectionPayload?["location"]?["country"]?.stringValue
        guard city.country == nil ? country == nil || country == "FR" || country == "ES"
                : (country == city.country || (country == nil && city.country == "ES")),
              matchesWarningIssuer(response, country: city.country ?? country) else { return }

        if ForecastPresentation.authoritative(response, country: city.country, at: now) {
            if response.warnings.isEmpty {
                detailWarnings = nil
                if let ticket, products.empty(ticket) {
                    warnings = nil
                    actionWarnings = nil
                    warningMemory[ticket.target] = nil
                    warningTicket = nil
                } else if warningTicket == nil,
                          ticket.flatMap({ warningMemory[$0.target] })?.1.current(at: now).warnings.isEmpty != false {
                    warnings = nil
                    actionWarnings = nil
                }
                return
            }
            let instant = ForecastPresentation.milliseconds(now)
            if let ticket, let scope,
               ForecastPresentation.canReplace(response.selectionPayload, target: ticket.target, scope: scope, at: instant),
               products.accept(ticket, warnings: response, at: instant) {
                warnings = response
                if sheet == .warnings { actionWarnings = response }
                detailWarnings = nil
                warningTicket = ticket
                warningMemory[ticket.target] = (ticket, response)
            } else if response.warnings.contains(where: { RegionalForecast.effectiveEnd($0) > max(now, $0.effectiveAt) }) {
                detailWarnings = response
            }
        } else if warningTicket == nil, warnings?.current(at: now).warnings.isEmpty != false,
                  detailWarnings?.current(at: now).warnings.isEmpty != false,
                  !response.current(at: now).warnings.isEmpty {
            // Older Spanish payloads and unknown-country requests can supply an
            // original bulletin for manual reading without establishing authority.
            detailWarnings = response
        }
    }

    private func matchesWarningIssuer(_ response: CoordinateWarnings, country: String?) -> Bool {
        guard let issuer = response.sources.first?.issuer,
              issuer == "meteo-france" && (country == nil || country == "FR") ||
                issuer.lowercased() == "aemet" && (country == nil || country == "ES"),
              response.sources.allSatisfy({ $0.issuer == issuer }) else { return false }
        let current = response.sources.contains {
            $0.state == .current && ($0.asOf ?? .distantFuture) <= now && ($0.freshUntil ?? .distantPast) > now
        }
        return current && response.warnings.allSatisfy { $0.issuer == issuer }
    }

    private func clearSelectionMemory() {
        products = SelectionProducts()
        warningTicket = nil
        airTicket = nil
        pollenTicket = nil
        warningMemory.removeAll()
        airMemory.removeAll()
        pollenMemory.removeAll()
    }

    private func discardDetails() {
        clearSelectionMemory()
        load?.cancel()
        warningLoad?.cancel()
        warningResponseReceived = false
        warnings = nil
        actionWarnings = nil
        detailWarnings = nil
        air = nil
        detailAir = nil
        pollen = nil
        detailPollen = nil
    }

    private func accepts(_ revision: Int) -> Bool {
        guard !Task.isCancelled, generation == revision, let place = session.selected, let state = session.state else { return false }
        let entry = session.repository.regionalEntry(place)
        return matchingReadingGeneration(entry) && matchesRequest(city(place, entry: entry), units: state.units)
    }

    private func reconcileAvailability() {
        let forecast = forecast
        if sheet == .warnings && warningActionForecast?.hasWarning != true ||
            sheet == .warningList && forecast?.hasWarning != true && additionalWarnings.isEmpty {
            sheet = nil
        }
        if sheet == .air && !hasExplicitAir && forecast?.hasAir != true { sheet = nil }
        if offersAirTab { offeredAirTab = true }
        guard hasExplicitAir, hasUsableWeather, !session.retry, session.positionRetry == nil,
              !session.hasPendingPositionOperation else { return }
        let code = preferredPollutant ?? "aqi"
        let savedAnswer = forecast?.hasStationAir(for: code, sourceIndex: forecast?.explicitAirStationIndex(for: code),
                                                  displaysGrade: code == "aqi") == true
        if !hasAirTab && shell.selected == .forecast && sheet == nil &&
            (!session.hasPendingWeatherOperation || offerLiveAirPage || savedAnswer) {
            sheet = .air
        }
    }

    private var offersAirTab: Bool {
        hasExplicitAir && hasUsableWeather && hasAirTab && shell.selected == .air
    }

    private var offerLiveAirPage: Bool {
        session.selected.flatMap(session.repository.regionalEntry)?.isLive == true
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
        // A point disappears from detail at its instant and loses selection eligibility one millisecond later.
        let airEligibility = airTicket == nil ? [] : (air?.rows ?? []).compactMap { row in
            RegionalForecast.instant(row["at"]?.stringValue)?.addingTimeInterval(0.001)
        }
        let linkedExpiry = hasExplicitAir ? RegionalForecast.regionalAirTime(linkedReading?.observedAt)?
            .addingTimeInterval(10_800.001) : nil
        let times = dailyBoundaries + [calendar.dateInterval(of: .hour, for: now)?.end, presentation?.nextChange,
                                      RegionalForecast.nextWarningBoundary(warnings, after: now),
                                      RegionalForecast.nextWarningBoundary(actionWarnings, after: now),
                                      RegionalForecast.nextWarningBoundary(detailWarnings, after: now),
                                      RegionalForecast.instant(air?.selectionPayload?["expiresAt"]?.stringValue),
                                      forecast?.nextAirBoundary, forecast?.nextStationAirBoundary, linkedExpiry, air?.validUntil, detailAir?.validUntil,
                                      pollen?.validUntil, detailPollen?.validUntil, domesticExpiry,
                                      forecast?.policy.uvWindow.map { Date(timeIntervalSince1970: $0.endMs / 1000) }] +
            airEligibility.map(Optional.some)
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
