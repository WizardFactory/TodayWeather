import Foundation
import Testing
import TWModel
import TWWatch

struct WatchSkyIconTests {
    private let seoulObsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)

    // MARK: - WatchSkyCondition Mapping

    @Test func mapsAllCamelCaseAndSnakeCaseSkyIconsAndReturnsNilForInvalidInputs() {
        let expectedMappings: [(String, WatchSkyCondition, String, String)] = [
            // Thunderstorm (lightning + rain or rainsnow)
            ("CloudRainLightning", .thunderstorm, "cloud.bolt.rain.fill", "뇌우"),
            ("cloud_rain_lightning", .thunderstorm, "cloud.bolt.rain.fill", "뇌우"),
            ("SunSmallCloudRainLightning", .thunderstorm, "cloud.bolt.rain.fill", "뇌우"),
            ("CloudRainSnowLightning", .thunderstorm, "cloud.bolt.rain.fill", "뇌우"),
            ("cloud_rainsnow_lightning", .thunderstorm, "cloud.bolt.rain.fill", "뇌우"),
            // Lightning without rain/snow
            ("CloudLightning", .lightning, "cloud.bolt.fill", "천둥번개"),
            ("cloud_lightning", .lightning, "cloud.bolt.fill", "천둥번개"),
            ("MoonLightning", .lightning, "cloud.bolt.fill", "천둥번개"),
            // Snow + lightning
            ("sun_snow_lightning", .snowLightning, "cloud.bolt.fill", "눈과 천둥번개"),
            ("cloud_snow_lightning", .snowLightning, "cloud.bolt.fill", "눈과 천둥번개"),
            ("SunSnowLightning", .snowLightning, "cloud.bolt.fill", "눈과 천둥번개"),
            // Sleet (rainsnow)
            ("CloudRainSnow", .sleet, "cloud.sleet.fill", "비 또는 눈"),
            ("cloud_rainsnow", .sleet, "cloud.sleet.fill", "비 또는 눈"),
            ("MoonBigCloudRainSnow", .sleet, "cloud.sleet.fill", "비 또는 눈"),
            // Rain
            ("CloudRain", .rain, "cloud.rain.fill", "비"),
            ("cloud_rain", .rain, "cloud.rain.fill", "비"),
            ("SunBigCloudRain", .rain, "cloud.rain.fill", "비"),
            ("moon_smallcloud_rain", .rain, "cloud.rain.fill", "비"),
            // Snow
            ("CloudSnow", .snow, "cloud.snow.fill", "눈"),
            ("cloud_snow", .snow, "cloud.snow.fill", "눈"),
            ("SunBigCloudSnow", .snow, "cloud.snow.fill", "눈"),
            ("moon_snow", .snow, "cloud.snow.fill", "눈"),
            // Fog / Mist
            ("Fog", .fog, "cloud.fog.fill", "안개"),
            ("fog", .fog, "cloud.fog.fill", "안개"),
            ("Mist", .fog, "cloud.fog.fill", "안개"),
            ("mist", .fog, "cloud.fog.fill", "안개"),
            ("CloudFog", .fog, "cloud.fog.fill", "안개"),
            // Night clouds
            ("MoonSmallCloud", .partlyCloudyNight, "cloud.moon.fill", "구름 조금"),
            ("moon_smallcloud", .partlyCloudyNight, "cloud.moon.fill", "구름 조금"),
            ("MoonBigCloud", .mostlyCloudyNight, "cloud.moon.fill", "구름 많음"),
            ("moon_bigcloud", .mostlyCloudyNight, "cloud.moon.fill", "구름 많음"),
            ("MoonCloud", .mostlyCloudyNight, "cloud.moon.fill", "구름 많음"),
            // Clear night
            ("Moon", .clearNight, "moon.fill", "맑음"),
            ("moon", .clearNight, "moon.fill", "맑음"),
            // Day clouds
            ("SunSmallCloud", .partlyCloudyDay, "cloud.sun.fill", "구름 조금"),
            ("sun_smallcloud", .partlyCloudyDay, "cloud.sun.fill", "구름 조금"),
            ("SunBigCloud", .mostlyCloudyDay, "cloud.sun.fill", "구름 많음"),
            ("sun_bigcloud", .mostlyCloudyDay, "cloud.sun.fill", "구름 많음"),
            ("SunCloud", .mostlyCloudyDay, "cloud.sun.fill", "구름 많음"),
            // Clear day
            ("Sun", .clearDay, "sun.max.fill", "맑음"),
            ("sun", .clearDay, "sun.max.fill", "맑음"),
            ("  Sun  ", .clearDay, "sun.max.fill", "맑음"),
            // Cloudy
            ("Cloud", .cloudy, "cloud.fill", "흐림"),
            ("cloud", .cloudy, "cloud.fill", "흐림"),
        ]

        for (rawIcon, expectedCondition, expectedSymbol, expectedLabel) in expectedMappings {
            let condition = WatchSkyCondition(skyIcon: rawIcon)
            #expect(condition == expectedCondition, "skyIcon=\(rawIcon)")
            #expect(condition?.symbolName == expectedSymbol, "symbol for \(rawIcon)")
            #expect(condition?.fallbackKoreanLabel == expectedLabel, "label for \(rawIcon)")
            #expect(condition?.symbolName != "questionmark.circle")
        }

        let invalidInputs: [String?] = [
            nil, "", "   ", "\n\t",
            "unknown", "wind", "partly-clear", "12345",
            "cloud_unknown", "train", "moonstone",
            "_cloud", "cloud_", "cloud__rain", "rain_cloud",
            "sunny", "cloudy", "rainfall", "sun_bigcloud_unknown", "fog_rain",
            "cloud rain", "sun cloud",
            "suncloud_rain", "SunSmallCloud_rain", "sun_smallcloudRain", "sun_smallcloudrain",
            "Cloud_Rain", "sun_Cloud", "sunSmallCloud", "sunsmallcloud", "SUN",
        ]
        for invalid in invalidInputs {
            #expect(WatchSkyCondition(skyIcon: invalid) == nil, "Expected nil for \(String(describing: invalid))")
        }
    }

    // MARK: - WatchSnapshotProjector Extraction

    @Test func projectorExtractsSkyIconAndWeatherDescriptionWithDescFallbackAndWhitespaceNormalization() throws {
        // 1. KMA Seoul: weather == "구름많음" (NOT summaryWeather "어제보다 -2˚, 구름많음")
        let kmaRaw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let kmaSnap = try WatchSnapshotProjector.project(
            raw: kmaRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-kma-seoul",
            fetchedAt: seoulObsAt
        )
        #expect(kmaSnap.departure.skyIcon == "moon_bigcloud")
        #expect(kmaSnap.departure.weatherDescription == "구름많음")
        #expect(kmaSnap.departure.weatherSummary == "어제보다 -2˚, 구름많음")

        // 2. VC London: skyIcon == "sun_smallcloud", weatherDescription == "구름적음"
        let londonRaw = try WatchTestCorpus.read("inputs/vc-london.json")
        let londonSnap = try WatchSnapshotProjector.project(
            raw: londonRaw,
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-vc-london",
            fetchedAt: seoulObsAt
        )
        #expect(londonSnap.departure.skyIcon == "sun_smallcloud")
        #expect(londonSnap.departure.weatherDescription == "구름적음")

        // 3. VC New York: skyIcon == "cloud", weatherDescription == "흐림"
        let nyRaw = try WatchTestCorpus.read("inputs/vc-newyork.json")
        let nySnap = try WatchSnapshotProjector.project(
            raw: nyRaw,
            selection: .saved(id: "ny", name: "뉴욕", lat: 40.71, long: -74.01, address: "미국 뉴욕"),
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-vc-ny",
            fetchedAt: seoulObsAt
        )
        #expect(nySnap.departure.skyIcon == "cloud")
        #expect(nySnap.departure.weatherDescription == "흐림")

        // 4. VC payload without `weather` (or whitespace-only `weather`) falls back to `desc`
        var fallbackRoot = londonRaw.objectValue!
        var thisTime = fallbackRoot["thisTime"]!.arrayValue!
        var currentObj = thisTime[1].objectValue!
        currentObj["weather"] = .string("   ")
        currentObj["desc"] = .string("  대체로 맑음  ")
        thisTime[1] = .object(currentObj)
        fallbackRoot["thisTime"] = .array(thisTime)

        let fallbackSnap = try WatchSnapshotProjector.project(
            raw: .object(fallbackRoot),
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-vc-desc-fallback",
            fetchedAt: seoulObsAt
        )
        #expect(fallbackSnap.departure.weatherDescription == "대체로 맑음")

        // 5. Whitespace-only skyIcon, weather, and desc normalize to nil
        var blankRoot = kmaRaw.objectValue!
        var blankCurrent = blankRoot["current"]!.objectValue!
        blankCurrent["skyIcon"] = .string("  \t ")
        blankCurrent["weather"] = .string("   ")
        blankCurrent["desc"] = .string("")
        blankRoot["current"] = .object(blankCurrent)

        let blankSnap = try WatchSnapshotProjector.project(
            raw: .object(blankRoot),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-blank",
            fetchedAt: seoulObsAt
        )
        #expect(blankSnap.departure.skyIcon == nil)
        #expect(blankSnap.departure.weatherDescription == nil)
    }

    // MARK: - SchemaVersion 2 Codable Backward Compatibility

    @Test func decodesLegacySchemaVersion2SnapshotWithoutWeatherDescriptionAndFallsBackToSkyConditionLabel() throws {
        let kmaRaw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let snapshot = try WatchSnapshotProjector.project(
            raw: kmaRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-codable-v2",
            fetchedAt: seoulObsAt
        )

        let encoded = try JSONEncoder().encode(snapshot)
        var json = try #require(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        var departureJSON = try #require(json["departure"] as? [String: Any])
        departureJSON.removeValue(forKey: "weatherDescription")
        json["departure"] = departureJSON
        let legacyData = try JSONSerialization.data(withJSONObject: json)

        let decoded = try JSONDecoder().decode(WatchWeatherSnapshot.self, from: legacyData)
        #expect(decoded.schemaVersion == 2)
        #expect(decoded.departure.skyIcon == "moon_bigcloud")
        #expect(decoded.departure.weatherDescription == nil)

        let pres = WatchDepartureFormatter.format(snapshot: decoded, now: seoulObsAt.addingTimeInterval(300))
        #expect(pres.detailSkySymbolName == "cloud.moon.fill")
        #expect(pres.detailSkyConditionText == "구름 많음")
        #expect(pres.detailVoiceOverText == "회현동, 현재 3.3도, 구름 많음, 어제 이맘때보다 2.3도 낮음, 오전 12시 39분 관측, 최저 2도, 최고 8도.")
        #expect(pres.voiceOverText == "회현동, 현재 3.3도, 어제 이맘때보다 2.3도 낮음, 오전 12시 39분 관측.")
    }

    // MARK: - WatchDepartureFormatter States & Edge Cases

    @Test func formatterHandlesAllFreshnessStatesMissingTempAndUnknownSkyIconWithF1Unchanged() throws {
        let kmaRaw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let kmaSnap = try WatchSnapshotProjector.project(
            raw: kmaRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-fmt-kma",
            fetchedAt: seoulObsAt
        )

        // 1. .normal
        let normal = WatchDepartureFormatter.format(snapshot: kmaSnap, now: seoulObsAt.addingTimeInterval(300))
        #expect(normal.freshness == .normal)
        #expect(normal.detailSkySymbolName == "cloud.moon.fill")
        #expect(normal.detailSkyConditionText == "구름많음")
        #expect(normal.detailVoiceOverText == "회현동, 현재 3.3도, 구름많음, 어제 이맘때보다 2.3도 낮음, 오전 12시 39분 관측, 최저 2도, 최고 8도.")
        #expect(normal.voiceOverText == "회현동, 현재 3.3도, 어제 이맘때보다 2.3도 낮음, 오전 12시 39분 관측.")

        // 2. .dated (+2h)
        let dated = WatchDepartureFormatter.format(snapshot: kmaSnap, now: seoulObsAt.addingTimeInterval(7_200))
        #expect(dated.freshness == .dated)
        #expect(dated.detailSkySymbolName == "cloud.moon.fill")
        #expect(dated.detailSkyConditionText == "구름많음")
        #expect(dated.detailVoiceOverText == "회현동, 현재 3.3도, 구름많음, 어제 이맘때보다 2.3도 낮음, 오전 12시 39분 관측, 이전 관측, 최저 2도, 최고 8도.")
        #expect(dated.voiceOverText == "회현동, 현재 3.3도, 어제 이맘때보다 2.3도 낮음, 오전 12시 39분 관측, 이전 관측.")

        // 3. .expired (>3h)
        let expired = WatchDepartureFormatter.format(snapshot: kmaSnap, now: seoulObsAt.addingTimeInterval(10_801))
        #expect(expired.freshness == .expired)
        #expect(expired.detailSkySymbolName == nil)
        #expect(expired.detailSkyConditionText == nil)
        #expect(!expired.detailVoiceOverText.contains("구름많음"))
        #expect(!expired.detailVoiceOverText.contains("구름 많음"))
        #expect(expired.voiceOverText == "회현동, 관측 만료, 갱신 필요, 마지막 오전 12시 39분 관측.")

        // 4. .unknownTime (VC London)
        let londonRaw = try WatchTestCorpus.read("inputs/vc-london.json")
        let londonSnap = try WatchSnapshotProjector.project(
            raw: londonRaw,
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-fmt-london",
            fetchedAt: seoulObsAt
        )
        let unknownTime = WatchDepartureFormatter.format(snapshot: londonSnap, now: seoulObsAt)
        #expect(unknownTime.freshness == .unknownTime)
        #expect(unknownTime.detailSkySymbolName == "cloud.sun.fill")
        #expect(unknownTime.detailSkyConditionText == "구름적음")
        #expect(unknownTime.detailVoiceOverText == "런던, 현재 9.7도, 구름적음, 어제 이맘때보다 1.2도 낮음, 관측 시각 미상, 최저 4.7도, 최고 10.3도.")
        #expect(unknownTime.voiceOverText == "런던, 관측 시각 미상, 확인 필요.")

        // 5. Missing temperature via KMA -50 sentinel (normal & dated): hides sky icon and omits sky text
        var sentinelRoot = kmaRaw.objectValue!
        var sentinelCurrent = sentinelRoot["current"]!.objectValue!
        sentinelCurrent["t1h"] = .number(-50)
        sentinelRoot["current"] = .object(sentinelCurrent)
        let sentinelSnap = try WatchSnapshotProjector.project(
            raw: .object(sentinelRoot),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "sky-fmt-sentinel",
            fetchedAt: seoulObsAt
        )
        #expect(sentinelSnap.departure.currentTemperature == nil)
        #expect(sentinelSnap.departure.skyIcon == "moon_bigcloud")
        #expect(sentinelSnap.departure.weatherDescription == "구름많음")

        let sentinelNormal = WatchDepartureFormatter.format(snapshot: sentinelSnap, now: seoulObsAt.addingTimeInterval(300))
        #expect(sentinelNormal.detailSkySymbolName == nil)
        #expect(sentinelNormal.detailSkyConditionText == nil)
        #expect(!sentinelNormal.detailVoiceOverText.contains("구름많음"))
        #expect(sentinelNormal.detailVoiceOverText.contains("기온 자료 없음"))
        #expect(sentinelNormal.voiceOverText == "회현동, 기온 자료 없음, 오전 12시 39분 관측.")

        let sentinelDated = WatchDepartureFormatter.format(snapshot: sentinelSnap, now: seoulObsAt.addingTimeInterval(7_200))
        #expect(sentinelDated.detailSkySymbolName == nil)
        #expect(sentinelDated.detailSkyConditionText == nil)
        #expect(!sentinelDated.detailVoiceOverText.contains("구름많음"))

        // 6. Missing temperature in .unknownTime: hides sky icon and omits sky text
        let missingTempUnknownSnap = WatchWeatherSnapshot(
            placeID: "london",
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestIdentity: "sky-fmt-unknown-notemp",
            resolvedName: "런던",
            resolvedAddress: "영국 런던",
            country: "GB",
            coordinate: WatchCoordinate(lat: 51.51, long: -0.13),
            timeZoneID: "Europe/London",
            units: .mobileDefault,
            source: .vc,
            fetchedAt: seoulObsAt,
            departure: WatchDepartureReading(
                currentTemperature: nil,
                temperatureUnit: "C",
                temperatureObservedAt: nil,
                observationSource: nil,
                observationStationID: nil,
                yesterdayComparison: nil,
                dailyRange: nil,
                skyIcon: "sun_smallcloud",
                weatherSummary: "구름적음",
                weatherDescription: "구름적음"
            )
        )
        let missingTempUnknown = WatchDepartureFormatter.format(snapshot: missingTempUnknownSnap, now: seoulObsAt)
        #expect(missingTempUnknown.freshness == .unknownTime)
        #expect(missingTempUnknown.detailSkySymbolName == nil)
        #expect(missingTempUnknown.detailSkyConditionText == nil)
        #expect(missingTempUnknown.detailVoiceOverText == "런던, 기온 자료 없음, 관측 시각 미상.")
        #expect(missingTempUnknown.voiceOverText == "런던, 관측 시각 미상, 확인 필요.")

        // 7. Absent or unrecognized skyIcon (including partial/malformed/mixed-notation tokens even when weatherDescription is present): hides icon & omits spoken sky text
        for badIcon in [
            nil, "", "unrecognized_state", "cloud_unknown", "train", "moonstone",
            "_cloud", "cloud_", "cloud__rain", "rain_cloud", "sunny", "cloudy",
            "rainfall", "sun_bigcloud_unknown", "fog_rain",
            "suncloud_rain", "SunSmallCloud_rain", "sun_smallcloudRain", "sun_smallcloudrain",
            "Cloud_Rain", "sun_Cloud", "sunSmallCloud", "sunsmallcloud", "SUN",
        ] as [String?] {
            let badSkySnap = WatchWeatherSnapshot(
                placeID: "current",
                selection: .currentLocation,
                requestIdentity: "sky-fmt-bad-\(badIcon ?? "nil")",
                resolvedName: "성수동",
                resolvedAddress: "서울특별시 성동구 성수동",
                country: "KR",
                coordinate: WatchCoordinate(lat: 37.54, long: 127.05),
                timeZoneID: "Asia/Seoul",
                units: .mobileDefault,
                source: .kma,
                fetchedAt: seoulObsAt,
                departure: WatchDepartureReading(
                    currentTemperature: 8,
                    temperatureUnit: "C",
                    temperatureObservedAt: seoulObsAt,
                    observationSource: "KMA_STATION_LIVE",
                    observationStationID: "108",
                    yesterdayComparison: nil,
                    dailyRange: nil,
                    skyIcon: badIcon,
                    weatherSummary: "구름많음",
                    weatherDescription: "구름많음"
                )
            )
            let pres = WatchDepartureFormatter.format(snapshot: badSkySnap, now: seoulObsAt.addingTimeInterval(300))
            #expect(pres.detailSkySymbolName == nil)
            #expect(pres.detailSkyConditionText == nil)
            #expect(!pres.detailVoiceOverText.contains("구름많음"))
            #expect(pres.detailVoiceOverText == "성수동, 현재 8도, 오전 12시 39분 관측.")
            #expect(pres.voiceOverText == "성수동, 현재 8도, 오전 12시 39분 관측.")
        }
    }
}
