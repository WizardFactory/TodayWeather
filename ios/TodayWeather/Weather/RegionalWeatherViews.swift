import SwiftUI
import TWData
import TWDomain
import TWModel

struct RegionalWeatherPresentation {
    let state: RegionalWeatherState
    let catalog: Catalog
    let openAir: () -> Void
    let openURL: (URL) -> Void
}

/// Keep the added controls in the weather header's pane on a book fold.
struct RegionalContentColumn: ViewModifier {
    @Environment(\.shellDivision) private var division
    @Environment(\.shellInsets) private var insets

    func body(content: Content) -> some View {
        let book = division?.isBook == true
        let paneWidth = division.map { $0.x.firstPane.upperBound - $0.x.firstPane.lowerBound } ?? 600
        content
            .frame(maxWidth: min(600, paneWidth))
            .frame(maxWidth: .infinity, alignment: book ? .leading : .center)
            .padding(.leading, insets.leading)
            .padding(.trailing, insets.trailing)
    }
}

struct RegionalForecastStrip: View {
    let forecast: RegionalForecast
    let presentation: RegionalWeatherPresentation
    let hourly: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(forecast.policy.tier1Keys, id: \.self) { key in
                switch key {
                case .warning:
                    if let warning = forecast.warnings.first {
                        Button(action: presentation.state.openWarnings) {
                            warningLabel(warning)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("regional-warning")
                    } else if let warning = forecast.domesticWarnings.first {
                        Button(action: presentation.state.openWarnings) {
                            HStack {
                                Image(systemName: "exclamationmark.triangle.fill").accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(warning.title)
                                    if let area = warning.area { Text(area).font(.caption) }
                                }
                                Spacer()
                                Image(systemName: "chevron.right").accessibilityHidden(true)
                            }
                            .frame(minHeight: 44)
                            .padding(.horizontal, 12)
                            .background(.orange.opacity(0.25), in: RoundedRectangle(cornerRadius: 10))
                            .contentShape(Rectangle())
                            .accessibilityElement(children: .combine)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("regional-warning")
                    }
                case .aqi:
                    Button(action: presentation.openAir) { chip(highlight(key), icon: "aqi.medium") }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("regional-highlight-aqi")
                case .pollen where hourly:
                    Button { presentation.state.choosePill(.airPollen) } label: { chip(highlight(key), icon: "leaf") }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("regional-highlight-pollen")
                default:
                    chip(highlight(key), icon: key == .pollen ? "leaf" : "info.circle")
                        .accessibilityIdentifier("regional-highlight-\(key.rawValue)")
                }
            }
        }
        .padding(.horizontal, 12)
    }

    private var catalog: Catalog { presentation.catalog }

    private func chip(_ value: String, icon: String) -> some View {
        Label(value, systemImage: icon)
            .font(.subheadline)
            .multilineTextAlignment(.leading)
            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 12)
            .background(.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
            .contentShape(Rectangle())
    }

    private func warningLabel(_ warning: CoordinateWarnings.Warning) -> some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill").accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(warning.event).font(.headline)
                Text([warningIssuer(warning), warningLevel(warning), validity(warning, forecast, catalog)]
                    .filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").accessibilityHidden(true)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .frame(minHeight: 44)
        .background(severityTint(warning).opacity(0.24), in: RoundedRectangle(cornerRadius: 10))
        .overlay(alignment: .leading) {
            Capsule().fill(severityTint(warning)).frame(width: 4).padding(.vertical, 6).accessibilityHidden(true)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func highlight(_ key: Tier1Key) -> String {
        let near = forecast.hours.filter { $0.at >= forecast.now && $0.at.timeIntervalSince(forecast.now) <= 86400 }
        switch key {
        case .warning: return catalog("LOC_TYPE_SPECIAL_WEATHER")
        case .aqi: return catalog("LOC_REGIONAL_ELEVATED_AIR")
        case .pollen: return catalog("LOC_POLLEN_RISK")
        case .wbgtHeat:
            let label = catalog("LOC_REGIONAL_WBGT")
            guard let peak = forecast.peakWBGT, let risk = RegionalForecast.WBGTRisk(peak) else { return label }
            let rank: String
            switch risk {
            case .warning: rank = "LOC_REGIONAL_WBGT_ELEVATED"
            case .severeWarning: rank = "LOC_REGIONAL_WBGT_SEVERE"
            case .danger: rank = "LOC_REGIONAL_WBGT_DANGER"
            }
            return String(format: catalog("LOC_REGIONAL_WBGT_PEAK"),
                          displayTemperature(peak, forecast.units.temperatureUnit, catalog: catalog), catalog(rank))
        case .heatFeels:
            let current = forecast.weather.currentWeather
            let currentTemp = current?.num("temp_c") ?? current?.t1h
            let currentFeels = current?.num("ftemp_c") ?? current?.sensorytem
            let peaks = near.filter { $0.at.timeIntervalSince(forecast.now) <= 43200 }.compactMap { hour -> (Double, String)? in
                guard let temp = hour.sample.tempC, let feels = hour.sample.feelsLikeC else { return nil }
                return (abs(feels - temp), displayTemperature(feels, forecast.units.temperatureUnit, catalog: catalog))
            }
            var candidates = peaks
            if let currentTemp, let currentFeels {
                let canonical = current?.num("ftemp_c") != nil
                let temp = canonical || forecast.units.temperatureUnit != "F" ? currentFeels : (currentFeels - 32) * 5 / 9
                candidates.append((abs(currentFeels - currentTemp) * (canonical || forecast.units.temperatureUnit != "F" ? 1 : 5 / 9),
                                   displayTemperature(temp, forecast.units.temperatureUnit, catalog: catalog)))
            }
            return [catalog("LOC_REGIONAL_FEELS"), candidates.max(by: { $0.0 < $1.0 })?.1].compactMap { $0 }.joined(separator: " · ")
        case .windGust:
            let sustained = forecast.policy.windKind == .sustained
            let values = sustained ? near.filter { $0.sample.windGustMps == nil }.compactMap(\.sample.windMps)
                : near.compactMap(\.sample.windGustMps)
            let title = catalog(sustained ? "LOC_REGIONAL_STRONG_WIND" : "LOC_REGIONAL_GUSTS")
            let beaufort = sustained && forecast.units.windSpeedUnit == "bft"
                ? near.filter { $0.sample.windGustMps == nil }.compactMap(\.sample.windBeaufort).max() : nil
            let value = beaufort.map { "\(catalog.number($0)) Bft" } ?? values.max().map { displayWind($0, forecast.units.windSpeedUnit, catalog: catalog) }
            return [title, value].compactMap { $0 }.joined(separator: " · ")
        case .uv:
            guard let window = forecast.policy.uvWindow else { return "UV ≥ 6" }
            let start = Date(timeIntervalSince1970: window.startMs / 1000)
            let end = Date(timeIntervalSince1970: window.endMs / 1000)
            let times = "\(localTime(start, zone: forecast.zone, catalog: catalog))–\(localTime(end, zone: forecast.zone, catalog: catalog))"
            return "UV ≥ 3 · \(times)" + (window.peak >= 6 ? " · \(catalog("LOC_REGIONAL_PEAK")) \(catalog.number(window.peak))" : "")
        case .nightHeat:
            let low = forecast.weather.currentWeather?.today?.tmn.map { "\(catalog.number($0))°\(forecast.units.temperatureUnit)" }
            return [catalog("LOC_REGIONAL_WARM_NIGHT"), low].compactMap { $0 }.joined(separator: " · ")
        }
    }
}

struct HourlyMetricPicker: View {
    let forecast: RegionalForecast
    let presentation: RegionalWeatherPresentation
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 6) {
                ForEach(forecast.policy.pills, id: \.self) { pill in
                    let selected = presentation.state.pill(in: forecast.policy) == pill
                    Button { presentation.state.choosePill(pill) } label: {
                        Text(presentation.catalog(label(pill)))
                            .font(.subheadline.weight(selected ? .semibold : .regular))
                            .fixedSize()
                            .frame(minWidth: 48, minHeight: 48)
                            .padding(.horizontal, 12)
                            .background(.secondary.opacity(selected ? 0.22 : 0.08), in: Capsule())
                            .overlay { Capsule().strokeBorder(.primary.opacity(contrast == .increased && selected ? 1 : 0), lineWidth: 2) }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? [.isSelected] : [])
                    .accessibilityIdentifier("regional-pill-\(pill.rawValue)")
                }
            }
            .padding(.horizontal, 12)
        }
        .scrollIndicators(.hidden)
        .withoutShellBottomInset()
    }

    private func label(_ pill: HourlyPill) -> String {
        switch pill {
        case .weather: "LOC_WEATHER"
        case .wind: "LOC_REGIONAL_WIND_PILL"
        case .feels: "LOC_REGIONAL_FEELS_PILL"
        case .airPollen: "LOC_REGIONAL_AIR_PILL"
        }
    }
}

struct HourlyMetricRows: View {
    let forecast: RegionalForecast
    let presentation: RegionalWeatherPresentation

    private var catalog: Catalog { presentation.catalog }

    var body: some View {
        switch presentation.state.pill(in: forecast.policy) {
        case .weather:
            EmptyView()
        case .airPollen:
            VStack(alignment: .leading, spacing: 10) {
                if forecast.hasAir {
                    Button(action: presentation.openAir) {
                        Label(catalog("LOC_AIR_INFORMATION"), systemImage: "aqi.medium")
                            .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier("regional-inline-air")
                }
                RegionalAirDetails(forecast: forecast, catalog: catalog, limit: 12)
                if let pollen = forecast.policy.coordinatePollen { PollenSummary(pollen: pollen, catalog: catalog) }
                if !forecast.policy.kmaGrades.isEmpty {
                    Text(catalog("LOC_POLLEN_RISK")).font(.headline)
                    ForEach(["pollenOak", "pollenPine", "pollenWeeds"], id: \.self) { key in
                        if let value = RegionalForecast.number(forecast.weather.currentWeather?.num(key), 0, 3) {
                            let label = key == "pollenOak" ? "LOC_POLLEN_OAK" : key == "pollenPine" ? "LOC_POLLEN_PINE" : "LOC_POLLEN_WEEDS"
                            Text("\(catalog(label)) · \(catalog.number(value)) / 3")
                        }
                    }
                }
            }.padding(.horizontal, 12)
        case .wind, .feels:
            let wind = presentation.state.pill(in: forecast.policy) == .wind
            let available = forecast.hours.filter { hour in
                let s = hour.sample
                let relevant = wind ? [s.windMps, s.windBeaufort, s.windGustMps, s.windDegrees] : [s.feelsLikeC, s.uvIndex, s.humidity, s.wbgtC]
                return relevant.contains { $0 != nil }
            }
            let upcoming = available.filter { $0.at >= forecast.now.addingTimeInterval(-3600) }
            let rows = upcoming.isEmpty ? Array(available.suffix(24)) : Array(upcoming.prefix(24))
            VStack(alignment: .leading, spacing: 8) {
                ForEach(rows, id: \.at) { hour in
                    let s = hour.sample
                    VStack(alignment: .leading, spacing: 4) {
                        Text(localTime(hour.at, zone: forecast.zone, catalog: catalog, date: true)).font(.subheadline.weight(.semibold))
                        if wind {
                            if let speed = s.windMps {
                                Text("\(catalog("LOC_WIND_SPEED")) · \(displayWind(speed, forecast.units.windSpeedUnit, catalog: catalog))")
                            } else if let bft = s.windBeaufort {
                                Text("\(catalog("LOC_WIND_SPEED")) · \(catalog.number(bft)) Bft")
                            }
                            if let gust = s.windGustMps {
                                Text("\(catalog("LOC_REGIONAL_GUSTS")) · \(displayWind(gust, forecast.units.windSpeedUnit, catalog: catalog))")
                            }
                            if let degrees = s.windDegrees {
                                Label("\(catalog("LOC_WIND_DIRECTION")) · \(catalog.number(degrees))°", systemImage: "location.north")
                                    .labelStyle(DirectionLabel(degrees: degrees))
                            }
                        } else {
                            if let feels = s.feelsLikeC { Text("\(catalog("LOC_REGIONAL_FEELS")) · \(displayTemperature(feels, forecast.units.temperatureUnit, catalog: catalog))") }
                            if let humidity = s.humidity { Text("\(catalog("LOC_HUMIDITY")) · \(catalog.number(humidity))%") }
                            if let uv = s.uvIndex { Text("UV · \(catalog.number(uv))") }
                            if let wbgt = s.wbgtC { Text("\(catalog("LOC_REGIONAL_WBGT")) · \(displayTemperature(wbgt, forecast.units.temperatureUnit, catalog: catalog))") }
                        }
                    }
                    .font(.subheadline)
                    .accessibilityElement(children: .combine)
                    Divider()
                }
            }.padding(.horizontal, 12)
                .accessibilityIdentifier(wind ? "regional-hourly-wind" : "regional-hourly-feels")
        }
    }
}

private struct DirectionLabel: LabelStyle {
    let degrees: Double
    func makeBody(configuration: Configuration) -> some View {
        HStack {
            configuration.icon.rotationEffect(.degrees(degrees)).accessibilityHidden(true)
            configuration.title
        }
    }
}

struct RegionalDailyRows: View {
    let forecast: RegionalForecast
    let catalog: Catalog

    var body: some View {
        let days = Array(forecast.weather.dayTable.filter { ($0.fromToday ?? 0) >= 0 }.prefix(10))
        let ranges = days.compactMap(temperatureRange)
        let scale = ranges.map(\.lowerBound).min().flatMap { lower in
            ranges.map(\.upperBound).max().map { lower...$0 }
        }
        if !days.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(days.enumerated()), id: \.offset) { _, day in
                    dayRow(day, scale: scale)
                }
            }
            .padding(12)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("regional-daily-ranges")
        }
    }

    private func dayRow(_ day: DailyForecast, scale: ClosedRange<Double>?) -> some View {
        let date = RegionalForecast.pointDate(day, zone: forecast.zone)
        let lowC = day.num("tempMin_c") ?? day.tmn.map { forecast.units.temperatureUnit == "F" ? ($0 - 32) * 5 / 9 : $0 }
        let warm = forecast.policy.tier1Keys.contains(.nightHeat) || ViewedCityProfile(country: forecast.country).priority.contains(.nightHeat)
        return VStack(alignment: .leading, spacing: 4) {
            if let date { Text(localTime(date, zone: forecast.zone, catalog: catalog, date: true, time: false)).font(.headline) }
            if let scale, let range = temperatureRange(day) {
                let low = range.lowerBound, high = range.upperBound
                Text("\(catalog.number(low))–\(catalog.number(high))°\(forecast.units.temperatureUnit)").font(.subheadline)
                    .accessibilityIdentifier("regional-daily-temperature")
                GeometryReader { geometry in
                    let span = Swift.max(1, scale.upperBound - scale.lowerBound)
                    let spread = high - low
                    let tint: Color = warm && (lowC ?? -.infinity) >= 20 ? .orange
                        : spread >= (forecast.units.temperatureUnit == "F" ? 27 : 15) ? .purple : .blue
                    Capsule().fill(.secondary.opacity(0.18))
                        .overlay(alignment: .leading) {
                            Capsule().fill(tint)
                                .frame(width: Swift.max(4, geometry.size.width * spread / span))
                                .offset(x: Swift.min(geometry.size.width - 4, geometry.size.width * (low - scale.lowerBound) / span))
                        }
                }
                .frame(height: 7)
                .accessibilityHidden(true)
            }
            if let rain = precipitation(day) {
                Text(rain).font(.subheadline).accessibilityIdentifier("regional-daily-precipitation")
            }
            if let uv = RegionalForecast.number(day.num("uvIndex") ?? day.ultrv, 6) {
                Text("UV \(catalog.number(uv))").font(.caption.bold()).accessibilityIdentifier("regional-daily-uv")
            }
            if let date {
                if warns(on: date) {
                    Label(catalog("LOC_TYPE_SPECIAL_WEATHER"), systemImage: "exclamationmark.circle.fill")
                        .font(.caption.bold())
                        .accessibilityIdentifier("regional-daily-warning")
                }
                if let pollen = forecast.pollen(for: date) {
                    DisclosureGroup {
                        PollenSummary(pollen: pollen, catalog: catalog)
                    } label: {
                        Label("\(catalog("LOC_POLLEN_RISK")) · \(pollen.date)\(pollen.dateBasis == "utc" ? " (UTC)" : "")",
                              systemImage: "leaf")
                            .font(.caption)
                            .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier("regional-daily-pollen")
                }
            }
            Divider()
        }
        .accessibilityElement(children: .contain)
    }

    private func precipitation(_ day: DailyForecast) -> String? {
        let probability = RegionalForecast.number(day.pop ?? day.num("precProb"), 0, 100)
        let kma = forecast.weather.source == "KMA"
        let observed = day.fromToday.map { $0 < 0 } ?? false
        let reported = kma && !observed ? (day.num("r06Hours") == 0 ? nil : day.r06) : day.rn1 ?? day.r06
        let amount = RegionalForecast.number(reported, 0)
        let bits = [probability.map { "\(catalog.number($0))%" }, amount.map {
            "\(catalog.number($0, digits: 2)) \(forecast.units.precipitationUnit)"
        }].compactMap { $0 }
        guard !bits.isEmpty else { return nil }
        let basis = day.str("precipitationBasis") ?? (kma ? observed ? "observed" : "forecast" : nil)
        let key = ["observed": "LOC_REGIONAL_OBSERVED", "forecast": "LOC_REGIONAL_FORECAST",
                   "partial": "LOC_REGIONAL_PARTIAL", "approx": "LOC_REGIONAL_APPROXIMATE"]
        let suffix = amount.flatMap { _ in basis }.flatMap { key[$0] }.map { " · " + catalog($0) } ?? ""
        return "\(catalog("LOC_PRECIPITATION")) · \(bits.joined(separator: " · "))\(suffix)"
    }

    private func warns(on date: Date) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = forecast.zone
        guard let interval = calendar.dateInterval(of: .day, for: date) else { return false }
        return forecast.warnings.contains {
            $0.effectiveAt < interval.end && RegionalForecast.effectiveEnd($0) > interval.start
        }
    }

    private func validTemp(_ value: Double?) -> Double? {
        guard value != -50 else { return nil }
        return RegionalForecast.number(value, -100, 180)
    }

    private func temperatureRange(_ day: DailyForecast) -> ClosedRange<Double>? {
        guard let low = validTemp(day.tmn), let high = validTemp(day.tmx), high >= low else { return nil }
        return low...high
    }
}

/// The sheet is anchored in the shell so changing the tab or forecast page identity cannot detach it.
struct RegionalWeatherSheet: ViewModifier {
    let screens: WeatherScreens?

    func body(content: Content) -> some View {
        if let screens { presentable(content, screens: screens) } else { content }
    }

    private func presentable(_ content: Content, screens: WeatherScreens) -> some View {
        @Bindable var state = screens.regional
        let catalog = Catalog(locale: screens.shell.locale)
        return content.sheet(item: $state.sheet) { sheet in
            VStack(spacing: 0) {
                HStack {
                    Text(catalog(sheet == .warnings ? "LOC_TYPE_SPECIAL_WEATHER" : "LOC_REGIONAL_AIR_DETAIL"))
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 12)
                    Button {
                        state.sheet = nil
                    } label: {
                        Text(catalog("LOC_CLOSE"))
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityIdentifier("regional-sheet-close")
                }
                .padding(.horizontal)
                .padding(.top, 8)
                Divider()
                ScrollView {
                    if let forecast = state.forecast {
                        switch sheet {
                        case .warnings:
                            WarningDetails(forecast: forecast, catalog: catalog, openURL: screens.openURL)
                        case .air:
                            // Without an Air tab the reading a region was opened with stands here (#2613, #3486).
                            if let reading = screens.regionalReading {
                                RegionalReadingText(reading: reading, texts: .of(screens.shell.locale.catalog))
                                    .padding([.horizontal, .top], 12)
                            }
                            RegionalAirDetails(forecast: forecast, catalog: catalog, pollutant: state.preferredPollutant)
                                .accessibilityElement(children: .contain)
                                .accessibilityIdentifier("regional-air-sheet")
                        }
                    }
                }
            }
        }
    }
}

private struct WarningDetails: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    let openURL: (URL) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !forecast.domesticWarnings.isEmpty {
                Text("KMA").font(.headline)
                ForEach(Array(forecast.domesticWarnings.enumerated()), id: \.offset) { _, warning in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(plain(warning.title)).font(.subheadline.bold())
                        if let area = warning.area { Text(plain(area)) }
                        if let comment = warning.comment { Text(plain(comment)) }
                    }
                }
                if let url = RegionalPolicy.officialWarningPortal("KR").flatMap({ URL(string: $0) }) { sourceLink(url) }
            }
            ForEach(Array(forecast.warnings.enumerated()), id: \.offset) { _, warning in
                Text(plain(warning.payload["headline"]?.stringValue ?? warning.event)).font(.headline)
                Text([warningIssuer(warning), warningLevel(warning)].filter { !$0.isEmpty }.joined(separator: " · "))
                Text(validity(warning, forecast, catalog))
                if let scope = warning.payload["area"]?["name"]?.stringValue ?? warning.payload["area"]?["code"]?.stringValue {
                    Text(plain(scope))
                }
                if let description = warning.payload["description"]?.stringValue { Text(plain(description)) }
                if let instruction = warning.payload["instruction"]?.stringValue { Text(plain(instruction)) }
                if let url = warningURL(warning, country: forecast.country) { sourceLink(url) }
                Divider()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("regional-warning-sheet")
    }

    private func sourceLink(_ url: URL) -> some View {
        Button { openURL(url) } label: {
            Label(catalog("LOC_REGIONAL_OFFICIAL_WARNINGS"), systemImage: "arrow.up.right").frame(minHeight: 44)
        }
        .accessibilityIdentifier("regional-warning-source")
    }

    private func warningURL(_ warning: CoordinateWarnings.Warning, country: String?) -> URL? {
        let issuerCountry = ["meteo-france": "FR", "AEMET": "ES"][warning.issuer]
        guard country == nil || country == issuerCountry,
              let text = warning.payload["sourceUrl"]?.stringValue, let url = URL(string: text),
              let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
              url.user == nil, url.password == nil, let host = url.host?.lowercased(),
              let portal = RegionalPolicy.officialWarningPortal(issuerCountry), URL(string: portal)?.host?.lowercased() == host
        else { return nil }
        return url
    }
}

struct RegionalAirDetails: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    var pollutant: String? = nil
    var limit = 48

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let station = forecast.stationAir {
                stationDetails(station)
            }
            AirForecastRows(forecast: forecast, catalog: catalog, limit: limit)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
    }

    private func stationDetails(_ station: RegionalForecast.StationAir) -> some View {
        let observation = station.measurement
        let values = RegionalForecast.airValues(observation)
        return Group {
            if station.measurementKind == .station || !station.observed.isEmpty,
               let name = observation.stationName ?? forecast.weather.currentWeather?.str("mCity") {
                Text(name).font(.headline)
            }
            if let key = ForecastFormat.airUnitKey(forecast.units.airUnit) { Text(catalog(key)) }
            if let source = station.measurementSource { Text(source).font(.caption) }
            if !values.isEmpty {
                Text(catalog(measurementTitle(station.measurementKind))).font(.headline)
                    .accessibilityIdentifier("regional-air-current-heading")
                if let observedAt = station.observedAt {
                    Text(localTime(observedAt, zone: forecast.zone, catalog: catalog, date: true))
                } else if let observedAt = observation.dataTime { Text(observedAt) }
                if let summary = forecast.weather.currentWeather?.summaryAir { Text(summary) }
                stationReadings(values)
            }
            if !station.observed.isEmpty {
                if values.isEmpty || station.measurementKind != .station {
                    Text(catalog("LOC_REGIONAL_OBSERVED")).font(.headline)
                        .accessibilityIdentifier("regional-air-observed-heading")
                }
                stationRows(Array(station.observed.suffix(12).reversed()), kind: "observed")
            }
            if !station.modeled.isEmpty {
                Divider()
                Text(catalog("LOC_REGIONAL_FORECAST")).font(.headline)
                if let source = station.forecastSource { Text(source).font(.caption) }
                stationRows(Array(station.modeled.prefix(limit)), kind: "modeled")
            }
            Divider()
        }
    }

    private func measurementTitle(_ kind: RegionalForecast.AirMeasurementKind) -> String {
        switch kind {
        case .station: "LOC_REGIONAL_OBSERVED"
        case .modeled: "LOC_REGIONAL_MODELED"
        case .unspecified: "LOC_REGIONAL_CURRENT_AIR"
        }
    }

    private func stationRows(_ rows: [RegionalForecast.StationHour], kind: String) -> some View {
        ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
            VStack(alignment: .leading, spacing: 3) {
                Text(localTime(row.at, zone: forecast.zone, catalog: catalog, date: true)).font(.subheadline.bold())
                if let publishedAt = row.publishedAt {
                    Text("\(catalog("LOC_REGIONAL_PUBLISHED")) · \(localTime(publishedAt, zone: forecast.zone, catalog: catalog, date: true))")
                        .font(.caption)
                }
                stationReadings(row.readings)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("regional-station-\(kind)-\(index)")
        }
    }

    private func stationReadings(_ values: [String: Double]) -> some View {
        let order = AirQuality.pollutants.sorted { ($0 == pollutant ? 0 : 1) < ($1 == pollutant ? 0 : 1) }
        return ForEach(order, id: \.self) { code in
            if let value = values[code] {
                let unit = code.hasPrefix("pm") ? " µg/m³" : code == "aqi" ? "" : " ppm"
                Text("\(pollutantLabel(code)) · \(catalog.number(value, digits: 3))\(unit)")
            }
        }
    }

    private func pollutantLabel(_ code: String) -> String {
        switch code {
        case "pm25": "PM2.5"
        case "o3": "O₃"
        default: code.uppercased()
        }
    }
}

struct AirForecastRows: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    var limit = 48

    var body: some View {
        if let air = forecast.air, !forecast.airHours.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(catalog("LOC_REGIONAL_FORECAST")).font(.headline)
                    .accessibilityIdentifier("regional-air-forecast-heading")
                Text(air.attribution).font(.caption)
                ForEach(Array(forecast.airHours.prefix(limit)), id: \.at) { row in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(localTime(row.at, zone: forecast.zone, catalog: catalog, date: true)).font(.subheadline.bold())
                        let readings = RegionalForecast.airReadings(indexes: row.indexes, pollutants: row.pollutants)
                        ForEach(Array(readings.enumerated()), id: \.offset) { _, reading in
                            Text("\(reading.0) · \(catalog.number(reading.1, digits: 3)) \(reading.2)")
                        }
                    }
                    .font(.subheadline)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("regional-coordinate-air-row")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("regional-air-forecast")
        }
    }
}

private struct PollenSummary: View {
    let pollen: RegionalPollen
    let catalog: Catalog

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Label(catalog("LOC_POLLEN_RISK"), systemImage: "leaf").font(.headline)
            Text(pollen.date + (pollen.dateBasis == "utc" ? " (UTC)" : ""))
            ForEach(Array((pollen.plants + pollen.types).enumerated()), id: \.offset) { _, entry in
                let key = "LOC_REGIONAL_POLLEN_" + entry.code
                let localized = catalog(key)
                let label = localized == key ? entry.code.replacingOccurrences(of: "_", with: " ").capitalized : localized
                let concentration = entry.concentration.map { "\(catalog.number($0)) grains/m³" }
                let index = entry.index.map { "\(catalog.number($0)) / 5" }
                let season = entry.inSeason.map { catalog($0 ? "LOC_REGIONAL_IN_SEASON" : "LOC_REGIONAL_OUT_OF_SEASON") }
                Text([label, concentration ?? index, season].compactMap { $0 }.joined(separator: " · "))
            }
            if let reference = pollen.referenceTime {
                Text("\(catalog("LOC_REGIONAL_DAILY_MAX")) · \(catalog("LOC_REGIONAL_REFERENCE_TIME")) \(reference)")
                    .font(.caption)
            }
            Text(pollen.attribution).font(.caption)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(.teal.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityIdentifier("regional-pollen")
    }
}

private func displayTemperature(_ celsius: Double, _ unit: String, catalog: Catalog) -> String {
    "\(catalog.number(unit == "F" ? celsius * 9 / 5 + 32 : celsius))°\(unit == "F" ? "F" : "C")"
}

private func displayWind(_ mps: Double, _ unit: String, catalog: Catalog) -> String {
    switch unit {
    case "km/h": "\(catalog.number(mps * 3.6)) km/h"
    case "mph": "\(catalog.number(mps / 0.44704)) mph"
    case "kt": "\(catalog.number(mps / 0.514444)) kt"
    case "bft":
        "\([0.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7].filter { mps >= $0 }.count) Bft"
    default: "\(catalog.number(mps)) m/s"
    }
}

private func localTime(_ value: Date, zone: TimeZone, catalog: Catalog, date: Bool = false, time: Bool = true) -> String {
    let style: NativeLocale.TimestampStyle = date ? (time ? .dateTime : .date) : .time
    return catalog.localization.timestamp(value, zone: zone, style: style)
}

private func warningIssuer(_ warning: CoordinateWarnings.Warning) -> String {
    warning.payload["issuerLabel"]?.stringValue ?? warning.issuer
}

private func warningLevel(_ warning: CoordinateWarnings.Warning) -> String {
    warning.payload["level"]?.stringValue ?? warning.payload["severity"]?.stringValue ?? ""
}

private func severityTint(_ warning: CoordinateWarnings.Warning) -> Color {
    switch RegionalForecast.warningLevel(warning) {
    case .red: .red
    case .orange: .orange
    case .yellow: .yellow
    case .green: .green
    case .unknown: .secondary
    }
}

private func validity(_ warning: CoordinateWarnings.Warning, _ forecast: RegionalForecast, _ catalog: Catalog) -> String {
    let start = localTime(warning.effectiveAt, zone: forecast.zone, catalog: catalog, date: true)
    let end = localTime(RegionalForecast.effectiveEnd(warning), zone: forecast.zone, catalog: catalog, date: true)
    return "\(start) – \(end)"
}

private func plain(_ text: String) -> String {
    text.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
        .replacingOccurrences(of: #"</?[A-Za-z][^>]*>"#, with: "", options: .regularExpression)
}
