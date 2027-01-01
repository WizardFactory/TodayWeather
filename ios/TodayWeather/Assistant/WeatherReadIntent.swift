#if TW_WEATHER_ASSISTANT
import AppIntents
import SwiftUI
import TWDomain

enum AssistantReadMode: String, AppEnum {
    case resolve, briefing, precipitation, air, life, advice, compare, hourly, daily
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Weather request"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .resolve: "Find a place", .briefing: "Weather briefing", .precipitation: "Precipitation",
        .air: "Air quality", .life: "Life indices", .advice: "Activity advice", .compare: "Compare weather",
        .hourly: "Hourly forecast", .daily: "Daily forecast"
    ]
}

enum AssistantIntentDay: String, AppEnum {
    case now, today, tomorrow, weekend, dates
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Forecast time"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .now: "Now", .today: "Today", .tomorrow: "Tomorrow", .weekend: "Weekend", .dates: "Specific dates"
    ]
}

enum AssistantIntentFold: String, AppEnum {
    case earlier, later
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Repeated local time"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.earlier: "Earlier", .later: "Later"]
}

enum AssistantIntentActivity: String, AppEnum {
    case umbrella, clothing, outdoors, travel, hiking, camping, golf, laundry
    case carWash = "car_wash"
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Activity"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .umbrella: "Umbrella", .clothing: "Clothing", .outdoors: "Outdoor plans", .travel: "Travel",
        .hiking: "Hiking", .camping: "Camping", .golf: "Golf", .laundry: "Laundry", .carWash: "Car wash"
    ]
}

enum AssistantIntentCriterion: String, AppEnum {
    case temperature, precipitation, airQuality, activity
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Comparison"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .temperature: "Temperature", .precipitation: "Precipitation", .airQuality: "Air quality", .activity: "Activity"
    ]
}

enum AssistantIntentDirection: String, AppEnum {
    case higher, lower
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Preference"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.higher: "Higher", .lower: "Lower"]
}

enum AssistantIntentPollutant: String, AppEnum {
    case aqi, pm25, pm10, o3, co, no2, so2
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Pollutant"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .aqi: "Air quality index", .pm25: "PM2.5", .pm10: "PM10", .o3: "Ozone",
        .co: "Carbon monoxide", .no2: "Nitrogen dioxide", .so2: "Sulfur dioxide"
    ]
}

enum AssistantIntentAir: String, AppEnum {
    case airkorea, who = "airkorea_who", aqicn, airnow
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Air quality standard"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .airkorea: "AirKorea", .who: "AirKorea WHO", .aqicn: "AQICN", .airnow: "AirNow"
    ]
}

enum AssistantIntentTemperature: String, AppEnum {
    case c = "C", f = "F"
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Temperature unit"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.c: "Celsius", .f: "Fahrenheit"]
}

enum AssistantIntentSpeed: String, AppEnum {
    case mps = "m/s", kmh = "km/h", mph
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Wind speed unit"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.mps: "m/s", .kmh: "km/h", .mph: "mph"]
}

enum AssistantIntentAmount: String, AppEnum {
    case mm, inches = "in"
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Precipitation unit"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.mm: "Millimeters", .inches: "Inches"]
}

struct AssistantPlaceEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Weather location"
    static let defaultQuery = AssistantPlaceQuery()
    let id: String
    let name: String
    let locality: String?

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: locality.map { "\($0)" })
    }
}

struct AssistantPlaceQuery: EntityStringQuery {
    @MainActor
    func entities(for identifiers: [String]) async throws -> [AssistantPlaceEntity] {
        convert(AssistantRuntime.shared.entities(ids: identifiers))
    }

    @MainActor
    func entities(matching string: String) async throws -> [AssistantPlaceEntity] {
        convert(AssistantRuntime.shared.entities(matching: string))
    }

    @MainActor
    func suggestedEntities() async throws -> [AssistantPlaceEntity] {
        convert(AssistantRuntime.shared.entities())
    }

    private func convert(_ matches: [(String, String, String?)]) -> [AssistantPlaceEntity] {
        matches.map { .init(id: $0.0, name: $0.1, locality: $0.2) }
    }
}

struct WeatherReadIntent: AppIntent {
    static let title: LocalizedStringResource = "Read TodayWeather"
    static let description = IntentDescription("Read weather, rain, air quality or activity guidance for a chosen location.")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    static let openAppWhenRun = false

    @Parameter(title: "Weather request", default: .briefing) var operation: AssistantReadMode
    @Parameter(title: "Weather location") var place: AssistantPlaceEntity?
    @Parameter(title: "Additional locations") var additionalPlaces: [AssistantPlaceEntity]?
    @Parameter(title: "Public place name") var publicName: String?
    @Parameter(title: "Search additional public places", default: false) var allowPublicLookup: Bool
    @Parameter(title: "Country code") var country: String?
    @Parameter(title: "City or region") var locality: String?
    @Parameter(title: "Public latitude") var latitude: Double?
    @Parameter(title: "Public longitude") var longitude: Double?
    @Parameter(title: "Forecast time", default: .now) var day: AssistantIntentDay
    @Parameter(title: "Start date or instant") var start: Date?
    @Parameter(title: "End date or instant") var end: Date?
    @Parameter(title: "Local clock (HH:mm)") var clock: String?
    @Parameter(title: "Repeated local time") var fold: AssistantIntentFold?
    @Parameter(title: "Common time zone (IANA)") var commonZone: String?
    @Parameter(title: "Location time zone (IANA)") var locationZone: String?
    @Parameter(title: "Activity") var activity: AssistantIntentActivity?
    @Parameter(title: "Comparison") var criterion: AssistantIntentCriterion?
    @Parameter(title: "Preference") var direction: AssistantIntentDirection?
    @Parameter(title: "Pollutant") var pollutant: AssistantIntentPollutant?
    @Parameter(title: "Air quality standard") var air: AssistantIntentAir?
    @Parameter(title: "Temperature unit") var temperature: AssistantIntentTemperature?
    @Parameter(title: "Wind speed unit") var wind: AssistantIntentSpeed?
    @Parameter(title: "Precipitation unit") var amount: AssistantIntentAmount?

    static var parameterSummary: some ParameterSummary {
        Summary("Read \(\.$operation) for \(\.$place)") {
            \.$publicName
            \.$allowPublicLookup
            \.$country
            \.$locality
            \.$latitude
            \.$longitude
            \.$additionalPlaces
            \.$day
            \.$start
            \.$end
            \.$clock
            \.$fold
            \.$commonZone
            \.$locationZone
            \.$activity
            \.$criterion
            \.$direction
            \.$pollutant
            \.$air
            \.$temperature
            \.$wind
            \.$amount
        }
    }

    init() {}
    init(operation: AssistantReadMode) { self.operation = operation }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
        let reply = await run(using: .shared)
        return .result(value: reply.publicResult ?? "", dialog: IntentDialog(stringLiteral: reply.dialog),
                       view: AssistantSnippet(text: String(reply.detail.prefix(1600)), token: reply.handoff,
                           preview: reply.preview, opensLatest: reply.privateHandoff))
    }

    @MainActor
    func run(using runtime: AssistantRuntime) async -> AssistantRuntime.Reply {
        let format = AssistantPresentation(languages: Locale.preferredLanguages)
        func clarify(_ reason: AssistantReason, status: AssistantStatus) -> AssistantRuntime.Reply {
            let text = "\(format.status(status)) \(format.reason(reason))"
            return .init(status: status, dialog: text, detail: text)
        }
        let main: AssistantPlaceInput
        if latitude != nil || longitude != nil {
            guard let latitude, let longitude, place == nil, publicName == nil, country == nil, locality == nil
            else { return clarify(.unknownName, status: .needsLocation) }
            main = .publicPoint(lat: latitude, lon: longitude)
        } else if let publicName {
            guard place == nil else { return clarify(.ambiguous, status: .needsLocation) }
            main = .publicName(publicName, country: country, locality: locality)
        } else {
            guard country == nil && locality == nil else { return clarify(.unknownName, status: .needsLocation) }
            main = place.map { .selection($0.id) } ?? .current
        }
        let sites = [main] + (additionalPlaces ?? []).map { AssistantPlaceInput.selection($0.id) }
        let time: AssistantTime
        if day == .dates {
            guard let start, clock == nil, fold == nil, commonZone == nil else { return clarify(.timeChoices, status: .needsTime) }
            time = end.map { .interval(start, $0) } ?? .instant(start)
        } else if day == .now {
            guard start == nil, end == nil, clock == nil, fold == nil, commonZone == nil else {
                return clarify(.timeChoices, status: .needsTime)
            }
            time = .now
        } else {
            guard start == nil, end == nil else { return clarify(.timeChoices, status: .needsTime) }
            time = .civil(day: day.rawValue, clock: clock, zone: commonZone,
                          fold: fold.flatMap { .init(rawValue: $0.rawValue) })
        }

        let selectedActivity = activity.flatMap { AssistantActivity(rawValue: $0.rawValue) }
        let preference = direction.flatMap { AssistantCriterion.Direction(rawValue: $0.rawValue) }
        let comparison: AssistantCriterion?
        switch criterion {
        case .temperature: comparison = .temperature(preference)
        case .precipitation: comparison = .precipitation(preference)
        case .airQuality: comparison = .airQuality(preference)
        case .activity: comparison = selectedActivity.map(AssistantCriterion.activity)
        case nil: comparison = nil
        }
        if operation == .compare && comparison == nil { return clarify(.directionRequired, status: .unsupported) }
        if operation == .advice && selectedActivity == nil { return clarify(.insufficientWeather, status: .unsupported) }
        let selectedAir = runtime.airStandard(air.flatMap { AssistantAirStandard(rawValue: $0.rawValue) })
        let selectedPollutant = pollutant.flatMap { AssistantMetric(rawValue: $0.rawValue) } ?? .aqi
        let query: AssistantWeatherQuery
        switch operation {
        case .resolve: query = .init(.resolve)
        case .briefing, .hourly: query = .init(.weather, briefing: operation == .briefing)
        case .daily: query = .init(.weather, view: .daily)
        case .life: query = .init(.weather, life: true)
        case .precipitation: query = .init(.precipitation)
        case .air: query = .init(.air, pollutant: selectedPollutant, air: selectedAir)
        case .advice: query = .init(.advice, activity: selectedActivity)
        case .compare: query = .init(.compare, view: criterion == .airQuality ? .air : .hourly,
                                     air: selectedAir, criterion: comparison)
        }
        return await runtime.run(query, places: sites, time: time, explicitZone: locationZone, allowPublicLookup: allowPublicLookup, compactBriefing: operation == .briefing,
                                 temperature: temperature.flatMap { .init(rawValue: $0.rawValue) },
                                 speed: wind.flatMap { .init(rawValue: $0.rawValue) },
                                 precipitation: amount.flatMap { .init(rawValue: $0.rawValue) })
    }
}

struct TodayWeatherAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: WeatherReadIntent(operation: .briefing),
                    phrases: ["Weather with \(.applicationName)", "What's the weather in \(.applicationName)"],
                    shortTitle: "Weather briefing", systemImageName: "cloud.sun")
        AppShortcut(intent: WeatherReadIntent(operation: .precipitation),
                    phrases: ["Check rain with \(.applicationName)"],
                    shortTitle: "Precipitation", systemImageName: "cloud.rain")
        AppShortcut(intent: WeatherReadIntent(operation: .air),
                    phrases: ["Check air quality with \(.applicationName)"],
                    shortTitle: "Air quality", systemImageName: "aqi.medium")
    }
}
#endif
