import Foundation
import Testing
import TWModel

/// Keeps `RequestPathsTests` complete (AC3 of #2967); a port of the Android `RequestSitesTest` (AN-18). The native clients share
/// their weather URL builder. Their requests use the reviewed app and widget transports, with server paths only
/// in the reviewed builders and direct photo/SDK traffic covered by the register's E3 and E4
/// (`Golden/server-routes/exceptions.json`). A new request site, path, SDK or package fails here until its requests are
/// enumerated there and it is listed here. The sources are read from the repository's `ios/` directory.
struct RequestSitesTests {
    static let ios = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()

    static let targetSources = [
        "TodayWeather": ["TodayWeather", "WidgetShared"],
        "WeatherWidget": ["WeatherWidget", "WidgetRefresh", "WidgetShared"],
        "TodayWeatherWatch": ["TodayWeatherWatch"],
        "TodayWeatherWatchWidget": ["TodayWeatherWatchWidget"],
    ]
    static let sourceRoots = Set(targetSources.values.flatMap { $0 }).union(["Core/Sources"])

    /// The Swift sources of both shipped targets and the package, without their comment lines.
    static let sources: [String: String] = {
        var out: [String: String] = [:]
        for root in sourceRoots {
            let dir = ios.appendingPathComponent(root)
            guard let walker = FileManager.default.enumerator(at: dir, includingPropertiesForKeys: nil) else { continue }
            for case let file as URL in walker where file.pathExtension == "swift" {
                let text = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
                let code = text.split(separator: "\n", omittingEmptySubsequences: false).filter { line in
                    let t = line.drop { $0 == " " }
                    return !(t.hasPrefix("//") || t.hasPrefix("*") || t.hasPrefix("/*"))
                }.joined(separator: "\n")
                out[String(file.path.dropFirst(ios.path.count + 1))] = code
            }
        }
        return out
    }()

    /// The sources where `pattern` occurs outside string literals.
    static func filesMatching(_ pattern: String) -> [String] {
        sources.filter { _, code in
            let text = code.replacingOccurrences(of: string, with: "\"\"", options: .regularExpression)
            return text.range(of: pattern, options: .regularExpression) != nil
        }.keys.sorted()
    }

    private static func hasServerPath(_ code: String, in file: String) -> Bool {
        let range = NSRange(code.startIndex..., in: code)
        if file != regionalProfile {
            return serverPath.firstMatch(in: code, range: range) != nil
        }
        let source = code as NSString
        return serverPath.matches(in: code, range: range).contains { match in
            !warningPortalLiterals.contains(source.substring(with: match.range))
        }
    }

    static func entry(_ id: String) throws -> JSONValue {
        try #require(try ServerRoutes.golden("exceptions.json")["exceptions"]?.arrayValue?.first { $0["id"]?.stringValue == id })
    }

    @Test func theSourcesAreRead() {
        for root in Self.sourceRoots {
            #expect(Self.sources.keys.contains { $0.hasPrefix(root + "/") }, "sources under \(root)")
        }
        #expect(Self.sources.count > 100, "\(Self.sources.count) sources under \(Self.ios.path)")
    }

    @Test func httpRequestsGoThroughTheKnownTransports() throws {
        #expect(Self.filesMatching(Self.network) == [
            "Core/Sources/TWData/PushTransport.swift",
            "Core/Sources/TWData/WeatherPhotoFeed.swift",
            "Core/Sources/TWWatch/WatchWeatherClient.swift",
            "TodayWeather/Assistant/AssistantWeatherTransport.swift",
            "TodayWeather/Weather/WeatherPageView.swift",
            "WidgetRefresh/WidgetRefresh.swift",
        ], "the sources using a network API")
        #expect(Self.filesMatching(#"\bWeatherRequests\.url\b"#) == [
            "Core/Sources/TWData/WeatherRepository.swift",
            "Core/Sources/TWWatch/WatchWeatherClient.swift",
            "TodayWeather/Assistant/AssistantWeatherTransport.swift",
            "TodayWeather/Weather/WidgetSharing.swift",
        ], "the app and widget use the weather routes covered by RequestPathsTests")
        let photoSites = try #require(try Self.entry("E3")["sites"]?.arrayValue?.compactMap(\.stringValue))
        let assistant = "TodayWeather/Assistant/AssistantWeatherTransport.swift"
        let appSites = Self.filesMatching(Self.network).filter { $0.hasPrefix("TodayWeather/") }
        #expect(appSites == ([assistant] + photoSites).sorted(),
                "The photo feed and the gated coordinate weather reader own these app requests")
        let transport = try #require(Self.sources[assistant])
        #expect(transport.contains("URLSessionConfiguration.ephemeral"))
        #expect(transport.contains("completionHandler(nil)"))
        #expect(transport.contains("WeatherRequests.coordinateForecastURL"))
        #expect(transport.contains("TW_WEATHER_ASSISTANT_FIXTURES && DEBUG && targetEnvironment(simulator)"))
        #expect(!transport.contains("Device-Id") && !transport.contains("Authorization"))
        let lookup = try #require(Self.sources["Core/Sources/TWDomain/Assistant/AssistantPublicLookup.swift"])
        #expect(lookup.contains("enabled: Bool = false"))
        #expect(lookup.contains(#"request.httpMethod = "POST""#))
        #expect(lookup.contains(#"request.setValue("Bearer " + grant.bearer, forHTTPHeaderField: "Authorization")"#))
        #expect(Self.filesMatching(Self.transports) == [
            "Core/Sources/TWData/GeocodeClient.swift",
            "Core/Sources/TWData/NationSource.swift",
            "Core/Sources/TWData/PushSync.swift",
            "Core/Sources/TWData/PushTransport.swift",
            "Core/Sources/TWData/WeatherPhotoFeed.swift",
            "Core/Sources/TWData/WeatherRepository.swift",
            "TodayWeather/PushService.swift",
            "TodayWeather/Shell/AppLaunch.swift",
        ], "the sources using the transports: the clients RequestPathsTests runs, and the app's wiring")
    }

    /// The WKWebView of the settings is only asked for its user agent and loads nothing; Network's path monitor only
    /// watches the connection (the app's photo feed and the Watch app's retry after reconnection, #3339).
    @Test func webKitAndNetworkSendNothing() {
        #expect(Self.filesMatching(#"\bimport\s+WebKit\b"#) == ["TodayWeather/Settings/SettingsScreens.swift"])
        let webKit = Self.sources["TodayWeather/Settings/SettingsScreens.swift"] ?? ""
        #expect(webKit.range(of: #"\.load(HTML|FileURL|Request)?\(|\bload\("#, options: .regularExpression) == nil,
                "the WKWebView loads nothing")
        let monitors = ["TodayWeather/Shell/AppLaunch.swift", "TodayWeatherWatch/TodayWatchModel.swift"]
        #expect(Self.filesMatching(#"\bimport\s+Network\b"#) == monitors)
        for file in monitors {
            let code = Self.sources[file] ?? ""
            #expect(code.range(of: #"\bNW(Connection|Listener|Browser)\b"#, options: .regularExpression) == nil,
                    "Network is only NWPathMonitor in \(file)")
        }
    }

    @Test func serverPathsAreWrittenOnlyInTheRequestBuilders() {
        #expect(Self.sources.filter { Self.hasServerPath($0.value, in: $0.key) }.keys.sorted() == [
            "Core/Sources/TWData/GeocodeClient.swift",
            "Core/Sources/TWData/NationSource.swift",
            // The request log's route label (coord, kma-addr, addr), not a request.
            "Core/Sources/TWData/WeatherRepository.swift",
            "Core/Sources/TWDomain/Forecast/WeatherRequests.swift",
            // `TWModel.apiVersion`, the version constant.
            "Core/Sources/TWModel/TWModel.swift",
            "Core/Sources/TWStorage/PushRegistration.swift",
        ])
    }

    @Test func onlyExactWarningPortalsAreExemptFromTheServerPathGuard() {
        for portal in Self.warningPortalLiterals {
            #expect(!Self.hasServerPath(portal, in: Self.regionalProfile))
            #expect(Self.hasServerPath(portal, in: "Core/Sources/TWDomain/Other.swift"))
            let mixed = portal + "\n" + #""/weather/v000903/coord/0,0""#
            #expect(Self.hasServerPath(mixed, in: Self.regionalProfile))
        }
        #expect(Self.hasServerPath(#""https://api.todayweather.ai/geocode/v000903/coord/0,0""#, in: Self.regionalProfile))
        #expect(Self.hasServerPath(#""/push/registration""#, in: Self.regionalProfile))
        #expect(Self.hasServerPath(#""v000903""#, in: Self.regionalProfile))
    }

    @Test func sdksAreUsedWhereTheRegisterSays() {
        #expect(Self.filesMatching(Self.sdk) == [
            "TodayWeather/Ads/AdMobBanner.swift",
            "TodayWeather/Ads/AppOpen.swift",
            "TodayWeather/Ads/FirebaseBridges.swift",
            "TodayWeather/Ads/GoogleAdsPlatform.swift",
            "TodayWeather/Ads/Monetization.swift",
            "TodayWeather/AnalyticsGuard.swift",
            "TodayWeather/PushService.swift",
            "TodayWeather/Start/PlaceSearch.swift",
        ], "the sources using an E4 SDK")
    }

    /// Reads of a URL's contents (`Data(contentsOf:)`, `String(contentsOf:)`) are the reviewed local files: the state
    /// file, App Open's local allowance, the consent files, the weather cache, the bundled fonts and towns and the file probe. A new one, which could
    /// read a remote URL past the transports, changes the list (CODEX-IN18P1-4).
    @Test func urlReadsAreTheReviewedLocalFiles() {
        #expect(Self.filesMatching(#"\b(?:Data|String|NSData|NSString)\(\s*contentsOf:"#) == [
            "Core/Sources/TWData/WeatherRepository.swift",
            // App Open's allowance record (#3260), a local file.
            "Core/Sources/TWDomain/Ads/DailyAllowance.swift",
            // Versioned assistant data copied into the package bundle.
            "Core/Sources/TWDomain/Assistant/AssistantTypes.swift",
            "Core/Sources/TWStorage/AppStateStore.swift",
            "Core/Sources/TWStorage/FileProbe.swift",
            "TodayWeather/Ads/AnalyticsConsentFiles.swift",
            // The unsigned simulator fixture build reads its synthetic weather from the app bundle.
            "TodayWeather/Assistant/AssistantWeatherTransport.swift",
            "TodayWeather/Chart/ChartStyle.swift",
            "TodayWeather/Start/BundledTownLoader.swift",
        ], "the sources reading a URL's contents")
    }

    /// Check package products per target. The widget links only the model and domain packages.
    @Test func everyProductIsReviewed() throws {
        let data = try Data(contentsOf: Self.ios.appendingPathComponent("TodayWeather.xcodeproj/project.pbxproj"))
        let plist = try PropertyListSerialization.propertyList(from: data, format: nil)
        let project = try #require(plist as? [String: Any])
        let objects = try #require(project["objects"] as? [String: [String: Any]])
        let sdks = try #require(try Self.entry("E4")["sdks"]?.arrayValue?.compactMap(\.stringValue))
        let reviewed: [String: Set<String>] = [
            // TWWatch builds the versioned Watch catalog the phone sends over WatchConnectivity (#3339).
            "TodayWeather": Set(["TWData", "TWDomain", "TWModel", "TWResources", "TWStorage", "TWWatch"]).union(sdks),
            "WeatherWidget": ["TWDomain", "TWModel"],
            "TodayWeatherWatch": ["TWDomain", "TWModel", "TWWatch"],
            "TodayWeatherWatchWidget": ["TWDomain", "TWModel", "TWWatch"],
            "TodayWeatherTests": [],
            "TodayWeatherUITests": [],
        ]
        let declarations = objects.values.filter { $0["isa"] as? String == "XCSwiftPackageProductDependency" }
        let declaredNames = try declarations.map { try #require($0["productName"] as? String) }
        #expect(Set(declaredNames) == Set(Self.local.keys).union(sdks), "all declared package products are reviewed")
        let targets = objects.values.filter { $0["isa"] as? String == "PBXNativeTarget" }
        #expect(Set(targets.compactMap { $0["name"] as? String }) == Set(reviewed.keys))
        for target in targets {
            let name = try #require(target["name"] as? String)
            let references = target["packageProductDependencies"] as? [String] ?? []
            let products = try references.map { ref in
                let product = try #require(objects[ref])
                #expect(product["isa"] as? String == "XCSwiftPackageProductDependency")
                return try #require(product["productName"] as? String)
            }
            #expect(Set(products) == reviewed[name], "the linked package products of \(name)")
            if let sourceRoots = Self.targetSources[name] {
                let groups = try #require(target["fileSystemSynchronizedGroups"] as? [String])
                let paths = try groups.map { ref in try #require(objects[ref]?["path"] as? String) }
                #expect(Set(paths) == Set(sourceRoots), "the source inventory covers the shipped target \(name)")
            }
        }
        let resolved = try JSONValue.parse(Data(contentsOf: Self.ios.appendingPathComponent(
            "TodayWeather.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved")))
        let pins = Set((resolved["pins"]?.arrayValue ?? []).compactMap { $0["identity"]?.stringValue })
        #expect(pins == Self.pins, "the resolved packages: the E4 SDKs and their dependencies")
    }

    /// APIs that can send a request: URLSession, the image loader of SwiftUI, WebKit loads, sockets, other HTTP libraries.
    static let network = #"\b(?:URLSession|NSURLConnection|AsyncImage|CFNetwork|CFHTTP|NWConnection|URLSessionWebSocketTask|Alamofire|Kingfisher|SDWebImage)\b"#

    /// The transports of `RequestPathsTests`' clients.
    static let transports = #"\b(?:URLSessionGet|HTTPPushTransport|PushTransport|firstSettled)\b"#

    /// A server path or the API version written in a string.
    private static let serverPath = try! NSRegularExpression(
        pattern: #""[^"\n]*(?:v0[0-9]{5}|/(?:weather|geocode|kma|nation|push)\b)[^"\n]*""#
    )

    // These official browser handoffs contain a server-like path or host label.
    private static let regionalProfile = "Core/Sources/TWDomain/RegionalProfile.swift"
    private static let warningPortalLiterals: Set<String> = [
        #""https://www.weather.go.kr/w/weather/warning.do""#,
        #""https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings""#,
        #""https://weather.gc.ca/?layers=alert""#,
        #""https://www.bom.gov.au/weather-and-climate/warnings-and-alerts""#,
    ]

    /// The modules of E4's SDKs.
    static let sdk = #"\bimport\s+(?:Firebase[A-Za-z]*|GoogleMobileAds|UserMessagingPlatform|GooglePlaces)\b"#

    static let string = #""(?:[^"\\\n]|\\.)*""#

    /// The local package's products: no request of their own but through the transports above.
    static let local: [String: String] = [
        "TWData": "the clients and transports RequestPathsTests runs",
        "TWDomain": "rules, no I/O",
        "TWModel": "JSON, no I/O",
        "TWResources": "the copies from client/",
        "TWStorage": "the state file and the Cordova migration; the push requests are built here and sent by TWData",
        "TWWatch": "Apple Watch weather client, snapshot store, formatters (#3337) and the phone catalog sync payload (#3339)",
    ]

    /// `Package.resolved`: Firebase 13.1.1, Google Mobile Ads, UMP, the Places SDK and the packages they depend on.
    static let pins: Set<String> = [
        "abseil-cpp-binary", "app-check", "firebase-ios-sdk", "google-ads-on-device-conversion-ios-sdk",
        "googleappmeasurement", "googledatatransport", "googleutilities", "grpc-binary", "gtm-session-fetcher",
        "interop-ios-for-google-sdks", "ios-places-sdk", "leveldb", "nanopb", "promises",
        "swift-package-manager-google-mobile-ads", "swift-package-manager-google-user-messaging-platform",
    ]
}
