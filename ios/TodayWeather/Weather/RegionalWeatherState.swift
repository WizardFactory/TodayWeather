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
        case warnings, air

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
        case warnings(CoordinateWarnings?)
        case air(CoordinateAirForecast?)
        case pollen(CoordinatePollenForecast?)
    }

    private let session: WeatherSession
    private let shell: ShellModel
    private var request: Request?
    private var warnings: CoordinateWarnings?
    private var air: CoordinateAirForecast?
    private var pollen: CoordinatePollenForecast?
    private var now = Date()
    private var chosenPill: HourlyPill = .weather
    private var pendingAir: City?
    private var reconcilePillOnLoad = false
    var sheet: Sheet?
    private(set) var preferredPollutant: String?
    @ObservationIgnored private var load: Task<Void, Never>?
    @ObservationIgnored private var deadline: Task<Void, Never>?
    @ObservationIgnored private var generation = 0

    init(session: WeatherSession, shell: ShellModel) {
        self.session = session
        self.shell = shell
    }

    private func city(_ place: Place, entry: WeatherEntry?) -> City {
        City(key: WeatherRepository.key(place), location: place.location, country: entry?.viewedCountry ?? place.country)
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
            includeDomesticWarnings: entry.map { $0.isLive && now.timeIntervalSince($0.loadedAt) < 600 } ?? false)
    }

    var officialFooter: URL? {
        let forecast = forecast
        let country = forecast?.country ?? shell.viewedPlace.flatMap(shell.resolvedCountry)
        let link = shell.capabilities.officialWarningLinks(country: country, activeWarning: forecast?.hasWarning == true).footer
        return link.flatMap { URL(string: $0) }
    }

    func pill(in policy: RegionalForecastPolicy) -> HourlyPill {
        policy.pills.contains(chosenPill) ? chosenPill : .weather
    }

    var pill: HourlyPill {
        forecast.map { pill(in: $0.policy) } ?? .weather
    }

    func choosePill(_ pill: HourlyPill) { chosenPill = pill }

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
        now = Date()
        guard active, let place = session.selected, !place.disable, let state = session.state else {
            sheet = nil
            if !active { pendingAir = nil }
            return
        }
        let entry = session.repository.regionalEntry(place)
        let city = city(place, entry: entry)
        let next = Request(city: city, weatherDate: entry?.loadedAt, units: state.units, locale: shell.locale.acceptLanguage)
        if let pendingAir, pendingAir.key != city.key || pendingAir.location != city.location { self.pendingAir = nil }
        guard request != next || refresh else {
            reconcileAvailability()
            scheduleDeadline()
            return
        }

        let cityChanged = request?.city != city
        if cityChanged {
            sheet = nil
            reconcilePillOnLoad = true
        }
        if cityChanged || refresh || request?.units != next.units || request?.locale != next.locale { warnings = nil }
        if cityChanged || entry?.coordinateAirForecastAvailable != true { air = nil }
        if cityChanged || entry?.coordinatePollenForecastAvailable != true { pollen = nil }
        request = next
        load?.cancel()
        generation += 1
        let revision = generation
        let repository = session.repository
        let language = next.locale
        let units = next.units
        scheduleDeadline()
        load = Task { [weak self] in
            await withTaskGroup(of: Supplement.self) { group in
                if city.country == "FR" || city.country == "ES" || city.country == nil, city.location != nil {
                    group.addTask { .warnings(await repository.coordinateWarnings(place: place, acceptLanguage: language, includeUpcoming: true, units: units)) }
                }
                if let entry, entry.coordinateAirForecastAvailable {
                    group.addTask { .air(await repository.coordinateAirForecast(entry, place: place, acceptLanguage: language)) }
                }
                if let entry, entry.coordinatePollenForecastAvailable {
                    group.addTask { .pollen(await repository.coordinatePollenForecast(entry, place: place, acceptLanguage: language)) }
                }
                for await result in group {
                    guard let self, self.accepts(revision) else { return }
                    switch result {
                    case .warnings(let response): self.warnings = response
                    case .air(let response): self.air = response
                    case .pollen(let response): self.pollen = response
                    }
                    self.now = Date()
                    self.reconcileAvailability()
                    self.scheduleDeadline()
                }
                guard let self, self.accepts(revision) else { return }
                if self.reconcilePillOnLoad, entry != nil {
                    self.chosenPill = self.pill
                    self.reconcilePillOnLoad = false
                }
                self.reconcileAvailability()
            }
        }
        reconcileAvailability()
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
        let times = dailyBoundaries + [RegionalForecast.nextWarningBoundary(warnings, after: now),
                                      forecast?.nextAirBoundary, pollen?.validUntil, domesticExpiry,
                                      forecast?.policy.uvWindow.map { Date(timeIntervalSince1970: $0.endMs / 1000) }]
        guard let next = times.compactMap({ $0 }).filter({ $0 > now }).min() else { return }
        deadline = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(max(0, next.timeIntervalSinceNow))) } catch { return }
            guard !Task.isCancelled, let self else { return }
            self.now = Date()
            self.reconcileAvailability()
            self.scheduleDeadline()
        }
    }
}
