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

struct RegionalDailyRows: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    let showsWarningMarkers: Bool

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

    func dayRow(_ day: DailyForecast, scale: ClosedRange<Double>?, showDate: Bool = true) -> some View {
        let date = RegionalForecast.pointDate(day, zone: forecast.zone)
        let lowC = day.num("tempMin_c") ?? day.tmn.map { forecast.units.temperatureUnit == "F" ? ($0 - 32) * 5 / 9 : $0 }
        let warm = forecast.policy.tier1Keys.contains(.nightHeat) || ViewedCityProfile(country: forecast.country).priority.contains(.nightHeat)
        return VStack(alignment: .leading, spacing: 4) {
            if showDate, let date { Text(localTime(date, zone: forecast.zone, catalog: catalog, date: true, time: false)).font(.headline) }
            if let range = temperatureRange(day) {
                let low = range.lowerBound, high = range.upperBound
                let unit = "°" + forecast.units.temperatureUnit
                Text(catalog("LOC_FORECAST_RANGE")
                    .replacingOccurrences(of: "{high}", with: catalog.number(high, digits: 1) + unit)
                    .replacingOccurrences(of: "{low}", with: catalog.number(low, digits: 1) + unit))
                    .font(.subheadline)
                    .accessibilityIdentifier("regional-daily-temperature")
                if let scale {
                GeometryReader { geometry in
                    let span = scale.upperBound - scale.lowerBound
                    let spread = high - low
                    let tint: Color = warm && (lowC ?? -.infinity) >= 20 ? .orange
                        : spread >= (forecast.units.temperatureUnit == "F" ? 27 : 15) ? .purple : .blue
                    Capsule().fill(.secondary.opacity(0.18))
                        .overlay(alignment: .leading) {
                            Capsule().fill(tint)
                                .frame(width: Swift.max(4, (span > 0 ? geometry.size.width * spread / span : 0)))
                                .offset(x: Swift.min(geometry.size.width - 4, (span > 0 ? geometry.size.width * (low - scale.lowerBound) / span : geometry.size.width / 2)))
                        }
                }
                .frame(height: 7)
                .accessibilityHidden(true)
                }
            }
            if let humidity = RegionalForecast.number(day.num("reh"), 0, 100) {
                Text("\(catalog("LOC_HUMIDITY")) · \(catalog.number(humidity))%")
            }
            if let wind = RegionalForecast.number(day.num("wsd"), 0) {
                let unit = forecast.units.windSpeedUnit == "bft" ? "Bft" : forecast.units.windSpeedUnit
                Text(catalog("LOC_WIND_SPEED") + " · " + catalog.number(wind) + " " + unit)
            }
            if let rain = precipitation(day) {
                Text(rain).font(.subheadline).accessibilityIdentifier("regional-daily-precipitation")
            }
            if let uv = RegionalForecast.number(day.num("uvIndex") ?? day.ultrv, 0) {
                Text("UV \(catalog.number(uv))").font(.caption.bold()).accessibilityIdentifier("regional-daily-uv")
            }
            if let date {
                if showsWarningMarkers, warns(on: date) {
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
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = forecast.zone
        let today = calendar.startOfDay(for: forecast.now)
        let civilDate = RegionalForecast.pointDate(day, zone: forecast.zone).map { calendar.startOfDay(for: $0) }
        let past = civilDate.map { $0 < today } == true
        let probability = past ? nil : RegionalForecast.number(day.pop ?? day.num("precProb"), 0, 100)
        let domestic = forecast.country == "KR"
        let observed = domestic && past ? RegionalForecast.number(day.rn1, 0) : nil
        let predicted = day.num("r06Hours") == 0 ? nil : RegionalForecast.number(day.r06, 0)
        let retained = domestic ? nil : RegionalForecast.number(day.rn1, 0)
        let amount = observed ?? predicted ?? retained
        let bits = [probability.map { "\(catalog.number($0))%" }, amount.map {
            "\(catalog.number($0, digits: 1)) \(forecast.units.precipitationUnit)"
        }].compactMap { $0 }
        guard !bits.isEmpty else { return nil }
        let basis = day.str("precipitationBasis") ?? (observed != nil ? "observed" : predicted != nil || retained != nil && !past ? "forecast" : nil)
        let key = ["observed": "LOC_REGIONAL_OBSERVED", "forecast": "LOC_REGIONAL_FORECAST",
                   "partial": "LOC_REGIONAL_PARTIAL", "approx": "LOC_REGIONAL_APPROXIMATE"]
        let suffix = amount.flatMap { _ in basis }.flatMap { key[$0] }.map { " · " + catalog($0) } ?? ""
        let period = observed == nil ? day.num("r06Hours").flatMap {
            $0 > 0 ? " · " + catalog.number($0) + " " + catalog("LOC_HOUR") : nil
        } : nil
        return "\(catalog("LOC_PRECIPITATION")) · \(bits.joined(separator: " · "))\(suffix)\(period ?? "")"
    }

    private func warns(on date: Date) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        guard let zone = forecast.warningZone else { return false }
        calendar.timeZone = zone
        guard let interval = calendar.dateInterval(of: .day, for: date) else { return false }
        return forecast.warnings.contains {
            let end = RegionalForecast.effectiveEnd($0)
            let start = $0.issuer == "meteo-france"
                ? RegionalForecast.instant($0.payload["onsetAt"]?.stringValue ?? $0.payload["periodStartsAt"]?.stringValue)
                : $0.effectiveAt
            return start.map { $0 < end && $0 < interval.end && end > interval.start } ?? false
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

struct ForecastReadingList: View {
    let forecast: RegionalForecast
    let presentation: RegionalWeatherPresentation
    let daily: Bool
    let accessibilityFocus: AccessibilityFocusState<String?>.Binding
    let keyboardFocus: FocusState<String?>.Binding
    let open: (Date, String) -> Void
    @State private var showingChoices = false

    private func calendar(in zone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    var body: some View {
        let catalog = presentation.catalog
        if daily {
            let days = forecast.weather.dayTable.compactMap { day in
                RegionalForecast.pointDate(day, zone: forecast.zone).map { ($0, day) }
            }
            let calendar = calendar(in: forecast.zone)
            let today = calendar.startOfDay(for: forecast.now)
            let slots = (-1...1).compactMap { calendar.date(byAdding: .day, value: $0, to: today) }
            let endpoints = days.filter { value in slots.contains { calendar.isDate($0, inSameDayAs: value.0) } }
                .compactMap { item -> (Double, Double)? in
                    guard let low = item.1.tmn, let high = item.1.tmx, low > -100, low != -50, high >= low else { return nil }
                    return (low, high)
                }
            let scale = endpoints.map(\.0).min().flatMap { low in endpoints.map(\.1).max().map { low...$0 } }
            VStack(alignment: .leading, spacing: 8) {
                ForEach(slots, id: \.self) { date in
                    let day = days.first { calendar.isDate($0.0, inSameDayAs: date) }
                    let key = "forecast-day-\(date.timeIntervalSince1970)"
                    Button {
                        open(day?.0 ?? date, key)
                    } label: {
                        Text(localTime(date, zone: forecast.zone, catalog: catalog, date: true, time: false)).frame(minHeight: 44)
                    }
                    .accessibilityIdentifier(key)
                    .accessibilityFocused(accessibilityFocus, equals: key)
                    .focused(keyboardFocus, equals: key)
                    .accessibilityAddTraits(presentation.state.reading.map { calendar.isDate($0, inSameDayAs: date) } == true &&
                                            presentation.state.isDailyReading ? [.isSelected] : [])
                    if let day {
                        RegionalDailyRows(forecast: forecast, catalog: catalog, showsWarningMarkers: presentation.state.showsWarningMarkers).dayRow(day.1, scale: scale, showDate: false)
                    } else {
                        Text(catalog("LOC_FORECAST_UNAVAILABLE"))
                    }
                }
                choiceToggle(catalog("LOC_FORECAST_CHOOSE_DATE"), id: "forecast-date-list")
                if showingChoices {
                    ForEach(days, id: \.0) { date, _ in
                        let key = "forecast-date-choice-\(date.timeIntervalSince1970)"
                        Button {
                            open(date, key)
                        } label: {
                            Text(localTime(date, zone: forecast.zone, catalog: catalog, date: true, time: false))
                                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .accessibilityIdentifier(key)
                        .accessibilityFocused(accessibilityFocus, equals: key)
                        .focused(keyboardFocus, equals: key)
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("regional-daily-ranges")
        } else if !forecast.readingHours.isEmpty {
            let labels = forecastHourLabels(forecast.readingHours.map(\.at), zone: forecast.zone, catalog: catalog)
            VStack(alignment: .leading, spacing: 8) {
                choiceToggle(catalog("LOC_FORECAST_CHOOSE_TIME"), id: "forecast-hour-list")
                if showingChoices {
                    ForEach(forecast.readingHours, id: \.at) { hour in
                        let key = "forecast-hour-choice-\(hour.at.timeIntervalSince1970)"
                        Button {
                            open(hour.at, key)
                        } label: {
                            Text(labels[hour.at] ?? "")
                                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .accessibilityIdentifier(key)
                        .accessibilityFocused(accessibilityFocus, equals: key)
                        .focused(keyboardFocus, equals: key)
                    }
                }
            }
        }
    }

    private func choiceToggle(_ title: String, id: String) -> some View {
        Button {
            showingChoices.toggle()
        } label: {
            HStack(spacing: 6) {
                Text(title)
                Image(systemName: showingChoices ? "chevron.up" : "chevron.down").accessibilityHidden(true)
            }
            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .accessibilityIdentifier(id)
    }
}

private struct ForecastReadingSheet: View {
    let forecast: RegionalForecast
    let state: RegionalWeatherState
    let catalog: Catalog
    @State private var chosenHour: Date?

    var body: some View {
        let daily = state.isDailyReading && chosenHour == nil
        let inDay = state.isDailyReading ? state.reading.map(hours(on:)) ?? [] : []
        let dates = daily ? forecast.weather.dayTable.compactMap { RegionalForecast.pointDate($0, zone: forecast.zone) }
            : state.isDailyReading ? inDay : forecast.readingHours.map(\.at)
        let labels = forecastHourLabels(forecast.readingHours.map(\.at), zone: forecast.zone, catalog: catalog)
        if let date = chosenHour ?? state.reading {
            let index = dates.firstIndex(of: date)
            let label = daily ? localTime(date, zone: forecast.zone, catalog: catalog, date: true, time: false)
                : forecastHourLabels(dates, zone: forecast.zone, catalog: catalog)[date]
                    ?? localTime(date, zone: forecast.zone, catalog: catalog, date: true)
            VStack(alignment: .leading, spacing: 12) {
                Text(label).font(.headline)
                HStack {
                    Button(catalog("LOC_FORECAST_PREVIOUS")) {
                        if let index, index > 0 { choose(dates[index - 1]) }
                    }.disabled((index ?? 0) <= 0).frame(minWidth: 44, minHeight: 44)
                        .accessibilityIdentifier("forecast-reading-previous")
                    Button(catalog("LOC_FORECAST_NEXT")) {
                        if let index, index + 1 < dates.count { choose(dates[index + 1]) }
                    }.disabled((index ?? dates.count) + 1 >= dates.count).frame(minWidth: 44, minHeight: 44)
                        .accessibilityIdentifier("forecast-reading-next")
                    if !state.isDailyReading, let next = dates.first(where: { $0 >= forecast.now }) {
                        Button(catalog("LOC_FORECAST_NOW")) { choose(next) }.frame(minWidth: 44, minHeight: 44)
                    }
                }
                if !dates.isEmpty {
                    Menu(catalog(daily ? "LOC_FORECAST_CHOOSE_DATE" : "LOC_FORECAST_CHOOSE_TIME")) {
                        ForEach(Array(Set(dates)).sorted(), id: \.self) { option in
                            Button(daily ? localTime(option, zone: forecast.zone, catalog: catalog, date: true, time: false)
                                   : labels[option] ?? "") { choose(option) }
                        }
                    }
                    .frame(minWidth: 44, minHeight: 44)
                    .accessibilityIdentifier("forecast-reading-picker")
                }
                if daily, let first = inDay.first {
                    Button(catalog("LOC_HOURLY_FORECAST")) { chosenHour = first }
                        .frame(minWidth: 44, minHeight: 44).accessibilityIdentifier("forecast-day-hours")
                } else if chosenHour != nil {
                    Button(catalog("LOC_FORECAST_BACK")) { chosenHour = nil }.frame(minWidth: 44, minHeight: 44)
                }
                if daily, let index {
                    let days = forecast.weather.dayTable.filter { RegionalForecast.pointDate($0, zone: forecast.zone) != nil }
                    let day = days[index]
                    RegionalDailyRows(forecast: forecast, catalog: catalog, showsWarningMarkers: state.showsWarningMarkers).dayRow(day, scale: nil, showDate: false)
                    if let index = day.str("fsnStr") { Text(index) }
                    if let snow = snowReading(day.num("sn1"), day.num("s06"), hours: day.num("s06Hours")) { Text(snow) }
                    if let sunrise = day.sunrise, !sunrise.isEmpty { Text("\(catalog("LOC_SUNRISE")) · \(sunrise)") }
                    if let sunset = day.sunset, !sunset.isEmpty { Text("\(catalog("LOC_SUNSET")) · \(sunset)") }
                } else if let hour = forecast.readingHours.first(where: { $0.at == date }) {
                    let sample = hour.sample
                    if let c = sample.tempC { Text(displayTemperature(c, forecast.units.temperatureUnit, catalog: catalog)) }
                    if let c = sample.feelsLikeC { Text("\(catalog("LOC_FEELS_LIKE")) · \(displayTemperature(c, forecast.units.temperatureUnit, catalog: catalog))") }
                    if let speed = sample.windMps {
                        Text("\(catalog("LOC_WIND_SPEED")) · \(displayWind(speed, forecast.units.windSpeedUnit, catalog: catalog))")
                    } else if let force = sample.windBeaufort { Text("\(catalog("LOC_WIND_SPEED")) · \(catalog.number(force)) Bft") }
                    if let direction = sample.windDegrees { Text("\(catalog("LOC_WIND_DIRECTION")) · \(catalog.number(direction))°") }
                    if let gust = sample.windGustMps { Text("\(catalog("LOC_REGIONAL_GUSTS")) · \(displayWind(gust, forecast.units.windSpeedUnit, catalog: catalog))") }
                    if let wbgt = sample.wbgtC { Text("\(catalog("LOC_REGIONAL_WBGT")) · \(displayTemperature(wbgt, forecast.units.temperatureUnit, catalog: catalog))") }
                    if let uv = sample.uvIndex { Text("UV · \(catalog.number(uv))") }
                    if let humidity = sample.humidity { Text("\(catalog("LOC_HUMIDITY")) · \(catalog.number(humidity))%") }
                    if let earlier = priorSameHour(date)?.sample.tempC {
                        let unit = forecast.units.temperatureUnit
                        let value = displayTemperature(earlier, unit, catalog: catalog)
                        let delta = sample.tempC.map { ($0 - earlier) * (unit == "F" ? 1.8 : 1) }
                        let change = delta.map { ($0 > 0 ? "+" : "") + catalog.number($0, digits: 1) + "°" + unit }
                        Text([catalog("LOC_FORECAST_PRIOR_HOUR"), value, change].compactMap { $0 }.joined(separator: " · "))
                            .accessibilityIdentifier("forecast-prior-hour")
                    }
                    if date >= forecast.now, let pop = RegionalForecast.number(hour.point?.pop, 0, 100) {
                        Text("\(catalog("LOC_PROBABILITY_OF_PRECIPITATION")) · \(catalog.number(pop))%")
                    }
                    if let point = hour.point {
                        if let rain = hourPrecipitation(point, at: date) { Text(rain) }
                        if let snow = snowReading(point.num("sn1"), point.num("s06"), hours: point.num("s06Hours")) { Text(snow) }
                    }
                } else {
                    Text(catalog("LOC_FORECAST_UNAVAILABLE"))
                }
            }
            .padding()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("forecast-reading-sheet")
        }
    }

    private func choose(_ date: Date) {
        if chosenHour != nil { chosenHour = date }
        else { state.reading = date }
    }

    private func hours(on day: Date) -> [Date] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = forecast.zone
        return forecast.readingHours.map(\.at).filter { calendar.isDate($0, inSameDayAs: day) }
    }

    private func snowReading(_ depth: Double?, _ snowfall: Double?, hours: Double?) -> String? {
        let unit = forecast.units.precipitationUnit
        let observed = RegionalForecast.number(depth, 0).map { catalog("LOC_FORECAST_SNOW_DEPTH") + " · " + catalog.number($0, digits: 1) + " " + unit }
        let predicted = hours == 0 ? nil : RegionalForecast.number(snowfall, 0).map {
            [catalog("LOC_SNOWFALL"), catalog.number($0, digits: 1) + " " + unit,
             hours.flatMap { $0 > 0 ? catalog.number($0) + " " + catalog("LOC_HOUR") : nil }]
                .compactMap { $0 }.joined(separator: " · ")
        }
        let values = [observed, predicted].compactMap { $0 }
        return values.isEmpty ? nil : values.joined(separator: "\n")
    }

    private func priorSameHour(_ date: Date) -> RegionalForecast.Hour? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = forecast.zone
        guard let previous = calendar.date(byAdding: .day, value: -1, to: calendar.startOfDay(for: date)) else { return nil }
        let clock = calendar.dateComponents([.hour, .minute], from: date)
        let matches = forecast.readingHours.filter { calendar.isDate($0.at, inSameDayAs: previous) &&
            calendar.dateComponents([.hour, .minute], from: $0.at) == clock }
        return matches.count == 1 ? matches[0] : nil
    }

    private func hourPrecipitation(_ point: WeatherPoint, at date: Date) -> String? {
        let observed = RegionalForecast.number(point.rn1, 0)
        let predicted = point.num("r06Hours") == 0 ? nil : RegionalForecast.number(point.r06, 0)
        let unit = forecast.units.precipitationUnit
        let rawMm = forecast.country == "KR" ? nil : RegionalForecast.number(point.num("precip"), 0)
        let approximate = point.raw("rn1Approx")?.boolValue == true
        let useObserved = observed != nil && (date < forecast.now || approximate || predicted == nil)
        let amount = rawMm.map { unit == "in" ? $0 / 25.4 : $0 } ?? (useObserved ? observed : predicted)
        guard let amount else { return nil }
        let bases = ["observed": "LOC_REGIONAL_OBSERVED", "forecast": "LOC_REGIONAL_FORECAST",
                     "partial": "LOC_REGIONAL_PARTIAL", "approx": "LOC_REGIONAL_APPROXIMATE"]
        let name = point.str("precipitationBasis").flatMap { bases[$0] } ?? (forecast.country != "KR" ? nil
            : useObserved && approximate ? bases["approx"]
            : useObserved && date < forecast.now ? bases["observed"]
            : !useObserved && predicted != nil ? bases["forecast"] : nil)
        let period = useObserved ? nil : point.num("r06Hours").flatMap {
            $0 > 0 ? catalog.number($0) + " " + catalog("LOC_HOUR") : nil
        }
        return [catalog("LOC_PRECIPITATION"), "\(catalog.number(amount, digits: 1)) \(unit)", name.map { catalog($0) }, period]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

func forecastHourLabels(_ dates: [Date], zone: TimeZone, catalog: Catalog) -> [Date: String] {
    let entries = Set(dates).map { ($0, localTime($0, zone: zone, catalog: catalog, date: true)) }
    let labels = Dictionary(grouping: entries, by: \.1)
    let offset = DateFormatter()
    offset.locale = Locale(identifier: "en_US_POSIX")
    offset.timeZone = zone
    offset.dateFormat = "'UTC'XXX"
    return Dictionary(uniqueKeysWithValues: entries.map { date, label in
        (date, labels[label]?.count == 1 ? label : label + " · " + offset.string(from: date))
    })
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
        return content.sheet(item: $state.sheet, onDismiss: state.sheetDismissed) { sheet in
            VStack(spacing: 0) {
                HStack {
                    Text(catalog((sheet == .warnings || sheet == .warningList) ? "LOC_TYPE_SPECIAL_WEATHER" : sheet == .air ? "LOC_REGIONAL_AIR_DETAIL" : "LOC_FORECAST_DETAIL"))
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
                    if let forecast = sheet == .warnings ? state.warningActionForecast : state.forecast {
                        switch sheet {
                        case .warnings, .warningList:
                            WarningDetails(forecast: forecast, catalog: catalog, continuationIds: state.presentation?.continuationIds ?? [],
                                           additionalWarnings: sheet == .warningList ? state.additionalWarnings : [],
                                           openURL: screens.openURL)
                        case .reading:
                            ForecastReadingSheet(forecast: forecast, state: state, catalog: catalog)
                        case .air:
                            // Without an Air tab the reading a region was opened with stands here (#2613, #3486).
                            if let reading = screens.regionalReading {
                                RegionalReadingText(reading: reading, texts: .of(screens.shell.locale.catalog))
                                    .padding([.horizontal, .top], 12)
                            }
                            VStack(alignment: .leading, spacing: 6) {
                                let pollutant = state.preferredPollutant ?? "aqi"
                                let sourceIndex = state.hasExplicitAir ? forecast.explicitAirStationIndex(for: pollutant) : nil
                                let grade = state.hasExplicitAir && pollutant == "aqi"
                                    ? forecast.stationAQIGrade(sourceIndex: sourceIndex) : nil
                                if state.hasExplicitAir {
                                    RegionalAirLinkStatus(forecast: forecast, catalog: catalog, pollutant: pollutant,
                                                          linkedReading: screens.regionalReading, pending: state.airLinkLoading,
                                                          sourceIndex: sourceIndex, displaysGrade: grade != nil)
                                        .padding(.horizontal, 12)
                                }
                                RegionalAirDetails(forecast: forecast, catalog: catalog, pollutant: state.preferredPollutant,
                                                   sourceIndex: sourceIndex, aqiGrade: grade)
                            }
                            .accessibilityElement(children: .contain)
                            .accessibilityIdentifier("regional-air-sheet")
                        }
                    }
                }
            }
            .allowsHitTesting(confirmationOwner(for: sheet, screens: screens) == nil)
            .accessibilityHidden(confirmationOwner(for: sheet, screens: screens) != nil)
            .overlay {
                if let popup = confirmation(for: sheet, screens: screens) {
                    IonicPopupView(popup: popup, onTap: { screens.shell.tapPopupButton($0, in: popup.id) },
                                   buttonIdentifier: "regional-air-confirmation")
                        .id(popup.id)
                        .accessibilityAddTraits(.isModal)
                }
            }
            .interactiveDismissDisabled(confirmationOwner(for: sheet, screens: screens) != nil)
        }
    }

    private func confirmation(for sheet: RegionalWeatherState.Sheet, screens: WeatherScreens) -> Popup? {
        guard let owner = confirmationOwner(for: sheet, screens: screens) else { return nil }
        return screens.shell.popups.first { $0.retryOwner == owner }
    }

    private func confirmationOwner(for sheet: RegionalWeatherState.Sheet, screens: WeatherScreens) -> Popup.RetryOwner? {
        guard sheet == .air, screens.regional.hasExplicitAir else { return nil }
        if screens.session.positionRetry != nil { return .position }
        return screens.session.retry ? .weather : nil
    }
}

private struct WarningDetails: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    let continuationIds: [String]
    let additionalWarnings: [CoordinateWarnings.Warning]
    let openURL: (URL) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !forecast.domesticWarnings.isEmpty {
                Text("KMA").font(.headline)
                ForEach(Array(forecast.domesticWarnings.enumerated()), id: \.offset) { _, warning in
                    VStack(alignment: .leading, spacing: 4) {
                        let title = ForecastPresentation.kmaWarningName(warning.title, hazard: warning.hazard, level: warning.level,
                            locale: Locale(identifier: catalog.code), text: { catalog($0) })
                        Text(plain(title)).font(.subheadline.bold())
                        if title != warning.title { Text(plain(warning.title)) }
                        if let area = warning.area { Text(plain(area)) }
                        if let comment = warning.comment { Text(plain(comment)) }
                    }
                }
                if let url = RegionalPolicy.officialWarningPortal("KR").flatMap({ URL(string: $0) }) { sourceLink(url) }
            }
            bulletin(forecast.warnings, continuationIds: continuationIds)
            if !additionalWarnings.isEmpty {
                if !forecast.warnings.isEmpty { Divider() }
                bulletin(additionalWarnings, continuationIds: [])
                    .accessibilityIdentifier("regional-warning-additional-bulletin")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("regional-warning-sheet")
    }

    private func bulletin(_ rows: [CoordinateWarnings.Warning], continuationIds: [String]) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, warning in
                Text(plain(warning.payload["headline"]?.stringValue ?? warning.event)).font(.headline)
                Text([warningIssuer(warning), warningLevel(warning)].filter { !$0.isEmpty }.joined(separator: " · "))
                if warning.issuer == "meteo-france" {
                    if let start = RegionalForecast.instant(warning.payload["onsetAt"]?.stringValue ?? warning.payload["periodStartsAt"]?.stringValue),
                       start < RegionalForecast.effectiveEnd(warning) {
                        let end = RegionalForecast.effectiveEnd(warning)
                        let key = warning.payload["onsetAt"] == nil ? "LOC_FORECAST_PERIOD_MAX" : "LOC_FORECAST_COVERAGE"
                        Text(catalog(key) + " · " + warningWindow(start, end, forecast, catalog))
                    }
                } else {
                    Text(warningWindow(warning.effectiveAt, RegionalForecast.effectiveEnd(warning), forecast, catalog))
                }
                if continuationIds.contains(warning.id) { Text(catalog("LOC_FORECAST_CONTINUATION")) }
                Text(catalog("LOC_FORECAST_PUBLISHED") + " · " + warningTime(warning.effectiveAt, forecast, catalog))
                if let scope = warning.payload["area"]?["name"]?.stringValue ?? warning.payload["area"]?["code"]?.stringValue {
                    Text(plain(scope))
                }
                if let description = warning.payload["description"]?.stringValue { Text(plain(description)) }
                if let instruction = warning.payload["instruction"]?.stringValue { Text(plain(instruction)) }
                if let url = warningURL(warning, country: forecast.country) { sourceLink(url) }
                Divider()
            }
        }
        .accessibilityElement(children: .contain)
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

struct CompactForecastAir: View {
    let forecast: RegionalForecast
    let catalog: Catalog

    var body: some View {
        if let station = forecast.stationAir {
            let observation = station.measurement
            let grade = observation.grade("aqi").flatMap { Int(exactly: $0) }
            let gradeKeys = ["GRADE_GOOD", "GRADE_MODERATE", "GRADE_UNHEALTHY", "GRADE_VERY_UNHEALTHY"]
            let stationReading = RegionalForecast.airValues(observation)["aqi"]
            let reading = if forecast.units.airUnit == "airkorea", let grade, gradeKeys.indices.contains(grade - 1) {
                catalog("LOC_FORECAST_" + gradeKeys[grade - 1])
            } else if let stationReading {
                catalog("LOC_AQI") + " " + catalog.number(stationReading)
            } else { "" }
            let parts = [
                observation.stationName, station.measurementSource, ForecastFormat.airUnitKey(forecast.units.airUnit).map { catalog($0) },
                station.observedAt.map { localTime($0, zone: forecast.zone, catalog: catalog, date: true) },
                reading
            ].compactMap { $0 }.filter { !$0.isEmpty }
            if !parts.isEmpty { Text(parts.joined(separator: " · ")).accessibilityIdentifier("forecast-compact-air") }
        } else if let air = forecast.air {
            Text([catalog("LOC_REGIONAL_FORECAST"), air.attribution].joined(separator: " · "))
                .accessibilityIdentifier("forecast-compact-air")
        }
    }
}

struct RegionalAirLinkStatus: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    let pollutant: String
    let linkedReading: RegionalReading?
    let pending: Bool
    var sourceIndex: Int? = nil
    var displaysGrade = false

    var body: some View {
        if !available {
            let key = pending ? "LOC_REGIONAL_AIR_LINK_LOADING" : "LOC_REGIONAL_AIR_LINK_UNAVAILABLE"
            let name = ["aqi": "AQI", "pm25": "PM2.5", "pm10": "PM10",
                        "o3": "O₃", "no2": "NO₂", "so2": "SO₂", "co": "CO"][pollutant] ?? pollutant
            Text(String(format: catalog(key), name))
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier(pending ? "regional-air-loading" : "regional-air-unavailable")
        }
    }

    private var available: Bool {
        if let linkedReading, linkedReading.metric == pollutant,
           let value = Double(linkedReading.value), value.isFinite, value >= 0,
           let at = RegionalForecast.regionalAirTime(linkedReading.observedAt),
           at >= forecast.now.addingTimeInterval(-10_800) { return true }
        if forecast.hasStationAir(for: pollutant, sourceIndex: sourceIndex, displaysGrade: displaysGrade) { return true }
        return forecast.airHours.contains { hour in
            if pollutant != "aqi" {
                guard let value = hour.pollutants?[pollutant]?.numberValue?.double else { return false }
                return value.isFinite && value >= 0
            }
            return !RegionalForecast.airReadings(indexes: hour.indexes, pollutants: nil).isEmpty
        }
    }
}

struct RegionalAirDetails: View {
    let forecast: RegionalForecast
    let catalog: Catalog
    var pollutant: String? = nil
    var limit = 48
    var sourceIndex: Int? = nil
    var aqiGrade: AirGrade? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let station = forecast.stationAir(at: sourceIndex) {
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
            if !values.isEmpty || aqiGrade != nil {
                Text(catalog(measurementTitle(station.measurementKind))).font(.headline)
                    .accessibilityIdentifier("regional-air-current-heading")
                if let observedAt = station.observedAt {
                    Text(localTime(observedAt, zone: forecast.zone, catalog: catalog, date: true))
                } else if let observedAt = observation.dataTime { Text(observedAt) }
                if let aqiGrade {
                    Text(AirQuality.usableGradeText(observation.text("aqi")) ?? catalog(aqiGrade.str))
                        .accessibilityIdentifier("regional-air-aqi-grade")
                }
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

func displayWind(_ mps: Double, _ unit: String, catalog: Catalog) -> String {
    let wind = ForecastPresentation.windMeasurement(mps, unit: unit)
    return "\(catalog.number(wind.value)) \(wind.unit)"
}

func localTime(_ value: Date, zone: TimeZone, catalog: Catalog, date: Bool = false, time: Bool = true) -> String {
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

private func warningTime(_ date: Date, _ forecast: RegionalForecast, _ catalog: Catalog) -> String {
    localTime(date, zone: forecast.warningZone ?? .gmt, catalog: catalog, date: true) + (forecast.warningZone == nil ? " UTC" : "")
}

private func warningWindow(_ start: Date, _ end: Date, _ forecast: RegionalForecast, _ catalog: Catalog) -> String {
    warningTime(start, forecast, catalog) + " – " + warningTime(end, forecast, catalog)
}

private func plain(_ text: String) -> String {
    text.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
        .replacingOccurrences(of: #"</?[A-Za-z][^>]*>"#, with: "", options: .regularExpression)
}
