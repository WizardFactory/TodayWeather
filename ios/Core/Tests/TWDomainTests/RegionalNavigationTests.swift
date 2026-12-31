import Foundation
import Testing
import TWDomain
import TWModel

struct RegionalNavigationTests {
    @Test func allMapRegionsResolveAndTomorrowUsesTheKoreanCalendar() throws {
        #expect(Nationwide.weatherCities.count == 15)
        #expect(Nationwide.airCities.count == 17)
        for label in Nationwide.weatherCities {
            #expect(RegionalNavigation.weatherTarget(region: label.name, view: .daily) != nil)
        }
        for label in Nationwide.airCities {
            for code in Nationwide.airTypes {
                #expect(RegionalNavigation.airTarget(region: label.name, code: code) != nil)
            }
        }
        #expect(RegionalNavigation.airTarget(region: "충남", code: "pm2.5")
                == .coordinate(lat: 36.6012, lon: 126.6608, name: "홍성", view: .air, pollutant: "pm25"))
        #expect(RegionalNavigation.airTarget(region: "경남", code: "o3")
                == .coordinate(lat: 35.2280, lon: 128.6811, name: "창원", view: .air, pollutant: "o3"))
        #expect(RegionalNavigation.airTarget(region: "세종", code: "co")
                == .coordinate(lat: 36.4800, lon: 127.2890, name: "세종", view: .air, pollutant: "co"))
        let parser = ISO8601DateFormatter()
        let before = try #require(parser.date(from: "2026-12-16T14:59:59Z"))
        let after = try #require(parser.date(from: "2026-12-16T15:00:00Z"))
        #expect(RegionalNavigation.tomorrow(at: before) == "20261217")
        #expect(RegionalNavigation.tomorrow(at: after) == "20261218")
        #expect(RegionalNavigation.forecastDate(JSONObject([("date", "20261216"), ("time", .number(24))])) == "20261217")
    }

    @Test func warningSummaryUsesStructuredLocationsAndRejectsEitherGwangjuAmbiguity() {
        func cards(_ areas: [String]) -> [WarningCard] {
            areas.map { area in
                let situation = WarningSituation(title: "Wind", lines: ["11월 06일 오후(12시~18시) " + area],
                                                 locations: [area])
                return WarningCard(heading: "Fixture", imageUrl: nil, situations: [situation], note: false, comment: [])
            }
        }
        let gyeonggi = "경기도(광주, 하남)"
        let metropolitan = "광주광역시"
        #expect(RegionalNavigation.warningForSummary("광주", cards: cards([gyeonggi])) == nil)
        #expect(RegionalNavigation.warningForSummary("광주", cards: cards([gyeonggi, metropolitan])) == nil)
        #expect(RegionalNavigation.warningForSummary("광주", cards: cards(["광주시", metropolitan])) == nil)
        #expect(RegionalNavigation.warningForSummary("광주", cards: cards(["광주시"])) == nil)
        for (hint, area) in [("광주", metropolitan), ("서울", "서울특별시"), ("세종", "세종특별자치시"), ("제주", "제주특별자치도")] {
            #expect(RegionalNavigation.warningForSummary(hint, cards: cards([area]))?.area?.hasSuffix(area) == true)
        }
    }

    // MARK: A reader's selection in a later answer (issue 2613, A1)

    private struct Row { var time: String; var location: String }
    private struct Part { var weather = 5; var level = 1; var title = ("건조", "주의보"); var rows: [Row] }
    private struct Bulletin {
        var type = 1
        var announcement = "2026-11-07T15:00:00.000Z"
        var name = "기상특보"
        var comment = "c"
        var parts: [Part]
    }

    /// Each location is JSON text; a nil code leaves the field out, as an old answer does.
    private static func cards(_ bulletins: [Bulletin], coded: Bool = true, language: String = "ko-KR") throws -> [WarningCard] {
        let text = "[" + bulletins.map { b in
            let sections = b.parts.map { p in
                let info = p.rows.map { "{\"timeStr\":\"\($0.time)\",\"location\":\($0.location)}" }.joined(separator: ",")
                let codes = coded ? "\"weather\":\(p.weather),\"level\":\(p.level)," : ""
                return "{\(codes)\"weatherStr\":\"\(p.title.0)\",\"levelStr\":\"\(p.title.1)\",\"info\":[\(info)]}"
            }.joined(separator: ",")
            let type = coded ? "\"type\":\(b.type)," : ""
            return "{\"name\":\"\(b.name)\",\(type)\"announcement\":\"\(b.announcement)\",\"comment\":\"\(b.comment)\","
                + "\"situationList\":[\(sections)]}"
        }.joined(separator: ",") + "]"
        let list = try JSONValue.parse(text)
        return WarningCards.cards(Warnings.parse(list, languageTag: language, timeZoneId: "Asia/Seoul"), source: list)
    }

    private static let dry = Part(rows: [Row(time: "11월 06일", location: "\"강원도\""), Row(time: "11월 07일", location: "\"경상북도\"")])
    private static let waves = Part(weather: 2, level: 3, title: ("풍랑", "예비특보"),
                                    rows: [Row(time: "11월 06일 밤", location: "[\"동해남부앞바다\",\"제주도앞바다\"]")])
    private static let first = Bulletin(parts: [dry])
    private static let second = Bulletin(type: 2, announcement: "2026-11-06T03:00:00.000Z", name: "예비특보", comment: "d", parts: [waves])

    @Test func aListSelectionFollowsItsNoticeIntoAnotherLanguageAndOrder() throws {
        let korean = try Self.cards([Self.first, Self.second])
        let section = try #require(korean.first?.situations.first)
        let line = try #require(RegionalNavigation.warningKey(section, row: 1))
        #expect(line == WarningKey(source: WarningSource(type: 1, announcement: "2026-11-07T15:00:00.000Z", weather: 5, level: 1),
                                   location: .name("경상북도")))
        // The same notices in English, after a newer bulletin, with the lines the other way round.
        var translated = Self.first
        translated.name = "Weather warning"
        translated.comment = "translated"
        translated.parts = [Part(title: ("Dry conditions", " advisory"),
                                 rows: [Row(time: "Nov 7", location: "\"경상북도\""), Row(time: "Nov 6", location: "\"강원도\"")])]
        let newer = Bulletin(type: 1, announcement: "2026-11-08T01:00:00.000Z", parts: [Part(weather: 7, level: 2, rows: Self.dry.rows)])
        let english = try Self.cards([newer, Self.second, translated], language: "en-US")
        let found = try #require(RegionalNavigation.warningForKey(line, cards: english))
        #expect(found.card == english[2])
        #expect(found.card.comment == ["translated"])
        #expect(found.section.title == "Dry conditions advisory")
        #expect(found.area == "Nov 7 경상북도", "the same area, not the same position")
        #expect(found.origin == .list(line))
        #expect(found.status == .unverified && found.issuedAt == nil)
        // A list of names is found as a list.
        let sea = try #require(RegionalNavigation.warningKey(korean[1].situations[0], row: 0))
        #expect(sea.location == .names(["동해남부앞바다", "제주도앞바다"]))
        #expect(RegionalNavigation.warningForKey(sea, cards: english)?.card == english[1])
        #expect(RegionalNavigation.warningForKey(sea, cards: english)?.area == english[1].situations[0].lines[0])
    }

    @Test func aSectionSelectionStaysASection() throws {
        let korean = try Self.cards([Self.first, Self.second])
        let key = try #require(RegionalNavigation.warningKey(korean[0].situations[0]))
        #expect(key.location == nil)
        var one = Self.first
        one.parts = [Part(rows: [Row(time: "11월 06일", location: "\"강원도\"")])]
        let found = try #require(RegionalNavigation.warningForKey(key, cards: try Self.cards([Self.second, one])))
        #expect(found.area == nil, "one remaining line does not turn a section into that line")
        #expect(found.section.lines == ["11월 06일 강원도"])
        #expect(found.origin == .list(key))
    }

    @Test func aNoticeThatIsGoneReplacedOrChangedIsNotFound() throws {
        let korean = try Self.cards([Self.first, Self.second])
        let section = try #require(RegionalNavigation.warningKey(korean[0].situations[0]))
        let line = try #require(RegionalNavigation.warningKey(korean[0].situations[0], row: 0))
        func answer(_ change: (inout Bulletin) -> Void) throws -> [WarningCard] {
            var changed = Self.first
            change(&changed)
            return try Self.cards([changed, Self.second])
        }
        // A newer bulletin with the same words, the same hazard at another level, another hazard, another type.
        let replaced = [
            try answer { $0.announcement = "2026-11-07T16:00:00.000Z" }, try answer { $0.parts[0].level = 2 },
            try answer { $0.parts[0].weather = 6 }, try answer { $0.type = 3 }, try Self.cards([Self.second]), [],
        ]
        for cards in replaced {
            #expect(RegionalNavigation.warningForKey(section, cards: cards) == nil)
            #expect(RegionalNavigation.warningForKey(line, cards: cards) == nil)
        }
        // The notice stays and no longer names the area: the line is gone, the section is not.
        let renamed = try answer { $0.parts[0].rows[0].location = "\"강원도(동해평지)\"" }
        #expect(RegionalNavigation.warningForKey(line, cards: renamed) == nil, "no match by a part of the name")
        #expect(RegionalNavigation.warningForKey(section, cards: renamed) != nil)
        // An answer without codes proves nothing, whatever its words.
        #expect(RegionalNavigation.warningForKey(section, cards: try Self.cards([Self.first, Self.second], coded: false)) == nil)
    }

    @Test func anAmbiguousAnswerIsNotFound() throws {
        let korean = try Self.cards([Self.first, Self.second])
        let section = try #require(RegionalNavigation.warningKey(korean[0].situations[0]))
        let line = try #require(RegionalNavigation.warningKey(korean[0].situations[0], row: 0))
        // Two sections with the same raw fields, in one bulletin or in two.
        var twice = Self.first
        twice.parts = [Self.dry, Self.dry]
        for cards in [try Self.cards([twice]), try Self.cards([Self.first, Self.first])] {
            #expect(RegionalNavigation.warningForKey(section, cards: cards) == nil)
            #expect(RegionalNavigation.warningForKey(line, cards: cards) == nil)
        }
        // Two lines with the same location: the section is one, the line is not.
        var repeated = Self.first
        repeated.parts[0].rows = [Row(time: "11월 06일", location: "\"강원도\""), Row(time: "11월 07일", location: "\"강원도\"")]
        let cards = try Self.cards([repeated])
        #expect(RegionalNavigation.warningForKey(line, cards: cards) == nil)
        #expect(RegionalNavigation.warningForKey(section, cards: cards) != nil)
    }

    @Test func aListOfNamesIsNotOneNameThatReadsTheSame() throws {
        var listed = Self.first
        listed.parts[0].rows = [Row(time: "11월 06일", location: "[\"강원도\",\"경상북도\"]")]
        var joined = Self.first
        // The page shows a list as AngularJS does, as JSON; a name can be that very text.
        joined.parts[0].rows = [Row(time: "11월 06일", location: #""[\"강원도\",\"경상북도\"]""#)]
        let a = try Self.cards([listed]), b = try Self.cards([joined])
        #expect(a[0].situations[0].lines == b[0].situations[0].lines, "they read the same")
        let list = try #require(RegionalNavigation.warningKey(a[0].situations[0], row: 0))
        let name = try #require(RegionalNavigation.warningKey(b[0].situations[0], row: 0))
        #expect(RegionalNavigation.warningForKey(list, cards: b) == nil)
        #expect(RegionalNavigation.warningForKey(name, cards: a) == nil)
        #expect(RegionalNavigation.warningForKey(list, cards: a)?.area == a[0].situations[0].lines[0])
    }

    @Test func aRowWithoutProvenIdentityHasNoKey() throws {
        let legacy = try Self.cards([Self.first, Self.second], coded: false)
        #expect(RegionalNavigation.warningKey(legacy[0].situations[0]) == nil)
        #expect(RegionalNavigation.warningKey(legacy[0].situations[0], row: 0) == nil)
        var unknown = Self.first
        unknown.parts[0].weather = 0
        #expect(RegionalNavigation.warningKey(try Self.cards([unknown])[0].situations[0], row: 0) == nil)
        // A line without a name has no key of its own; its section has, and a row outside the section has none.
        var blank = Self.first
        blank.parts[0].rows[1].location = "\"  \""
        let section = try Self.cards([blank])[0].situations[0]
        #expect(RegionalNavigation.warningKey(section) != nil)
        #expect(RegionalNavigation.warningKey(section, row: 0) != nil)
        #expect(RegionalNavigation.warningKey(section, row: 1) == nil)
        #expect(RegionalNavigation.warningKey(section, row: 2) == nil)
        #expect(RegionalNavigation.warningKey(section, row: -1) == nil)
        // A selection made without a key (an old answer, a card built from a notification) is a list selection without one.
        let plain = WarningSelection(card: legacy[0], section: legacy[0].situations[0], area: nil)
        #expect(plain.origin == .list(nil))
    }

    @Test func theSummaryHintIsItsOwnOrigin() throws {
        var seoul = Self.first
        seoul.parts[0].rows = [Row(time: "11월 06일", location: "\"서울특별시\"")]
        let cards = try Self.cards([seoul])
        let hinted = try #require(RegionalNavigation.warningForSummary("서울", cards: cards))
        #expect(hinted.origin == .summary)
        #expect(hinted.area == "11월 06일 서울특별시")
        // Time changes a delivered notice only; a list or summary selection is what its answer says.
        #expect(hinted.at(.distantFuture) == hinted)
        let key = try #require(RegionalNavigation.warningKey(cards[0].situations[0]))
        let listed = try #require(RegionalNavigation.warningForKey(key, cards: cards))
        #expect(listed.at(.distantFuture) == listed)
    }

    // MARK: What a tap selects (issue 2613, A1, correction 3)

    /// Busan at `times` under one set of codes: twins when there are two of them.
    private static func busan(_ times: [String], and others: [Row] = []) -> Part {
        Part(weather: 1, level: 1, title: ("강풍", "주의보"), rows: times.map { Row(time: $0, location: "\"부산\"") } + others)
    }

    /// The key a tap on a section, or on its line `row`, carries. The selection itself is always what was tapped.
    private static func carried(_ cards: [WarningCard], _ card: Int, _ section: Int, _ row: Int? = nil,
                                sourceLocation: SourceLocation = #_sourceLocation) throws -> WarningKey? {
        let tapped = try #require(RegionalNavigation.tappedWarning(cards, card: card, section: section, row: row),
                                  sourceLocation: sourceLocation)
        let situation = cards[card].situations[section]
        #expect(tapped.card == cards[card] && tapped.section == situation, sourceLocation: sourceLocation)
        #expect(tapped.area == row.map { situation.lines[$0] }, sourceLocation: sourceLocation)
        #expect(tapped.status == .unverified && tapped.issuedAt == nil, sourceLocation: sourceLocation)
        guard case .list(let key) = tapped.origin else {
            Issue.record("a tap is a choice from the list", sourceLocation: sourceLocation)
            return nil
        }
        return key
    }

    @Test func aTapCarriesAKeyOnlyWhenTheWholeAnswerProvesWhichNoticeItIs() throws {
        // One of a kind: the key the section gives, for the section and for each of its lines.
        let plain = try Self.cards([Self.first, Self.second])
        let dry = plain[0].situations[0]
        #expect(try Self.carried(plain, 0, 0) == RegionalNavigation.warningKey(dry))
        #expect(try Self.carried(plain, 0, 0, 0) == RegionalNavigation.warningKey(dry, row: 0))
        #expect(try Self.carried(plain, 0, 0, 1) == WarningKey(source: try #require(dry.source), location: .name("경상북도")))
        #expect(try Self.carried(plain, 1, 0, 0)?.location == .names(["동해남부앞바다", "제주도앞바다"]))

        // Two lines of one section with the same location: the section is one of a kind, and so is Ulsan; the twins
        // are not, whichever of them is tapped.
        var lines = Self.first
        lines.parts = [Self.busan(["10:00", "11:00"], and: [Row(time: "12:00", location: "\"울산\"")])]
        let twinLines = try Self.cards([lines, Self.second])
        #expect(try Self.carried(twinLines, 0, 0)?.location == nil)
        #expect(try Self.carried(twinLines, 0, 0) != nil)
        #expect(try Self.carried(twinLines, 0, 0, 0) == nil)
        #expect(try Self.carried(twinLines, 0, 0, 1) == nil)
        #expect(try Self.carried(twinLines, 0, 0, 2)?.location == .name("울산"))
        #expect(RegionalNavigation.warningKey(twinLines[0].situations[0], row: 0) != nil, "the section alone would have named it")

        // Two sections with the same codes, in one bulletin and in two: neither they nor their lines, while the
        // section beside them keeps its key.
        var sections = Self.first
        sections.parts = [Self.busan(["10:00"]), Self.dry, Self.busan(["11:00"])]
        var early = Self.first, late = Self.first
        early.parts = [Self.busan(["10:00"]), Self.dry]
        late.parts = [Self.busan(["11:00"])]
        late.comment = "later"
        let inOne = try Self.cards([sections, Self.second]), inTwo = try Self.cards([early, Self.second, late])
        for (cards, twins, other) in [(inOne, [(0, 0), (0, 2)], (0, 1)), (inTwo, [(0, 0), (2, 0)], (0, 1))] {
            for (card, section) in twins {
                #expect(try Self.carried(cards, card, section) == nil)
                #expect(try Self.carried(cards, card, section, 0) == nil)
                #expect(RegionalNavigation.warningKey(cards[card].situations[section]) != nil)
            }
            #expect(try Self.carried(cards, other.0, other.1) != nil)
            #expect(try Self.carried(cards, other.0, other.1, 1)?.location == .name("경상북도"))
        }

        // An answer without codes proves nothing, and a line without a name has no key of its own.
        let legacy = try Self.cards([Self.first, Self.second], coded: false)
        #expect(try Self.carried(legacy, 0, 0) == nil)
        #expect(try Self.carried(legacy, 0, 0, 1) == nil)
        var blank = Self.first
        blank.parts[0].rows[1].location = "\"  \""
        let unnamed = try Self.cards([blank])
        #expect(try Self.carried(unnamed, 0, 0) != nil)
        #expect(try Self.carried(unnamed, 0, 0, 0) != nil)
        #expect(try Self.carried(unnamed, 0, 0, 1) == nil)
    }

    @Test func aTapOutsideTheAnswerSelectsNothing() throws {
        let cards = try Self.cards([Self.first, Self.second])
        for (card, section, row) in [(-1, 0, nil), (2, 0, nil), (0, -1, nil), (0, 1, nil), (0, 0, -1), (0, 0, 2), (1, 0, 1)] as [(Int, Int, Int?)] {
            #expect(RegionalNavigation.tappedWarning(cards, card: card, section: section, row: row) == nil, "\(card) \(section) \(String(describing: row))")
        }
        #expect(RegionalNavigation.tappedWarning([], card: 0, section: 0) == nil)
    }

    /// In every position of every answer: a tap carries a key exactly when the resolver, given the key of the tapped
    /// section alone, returns the tapped section and line from the whole answer; and a carried key finds its own tap.
    @Test func aCarriedKeyIsTheOneThatFindsItsOwnTap() throws {
        var lines = Self.first
        lines.parts = [Self.busan(["10:00", "11:00"], and: [Row(time: "12:00", location: "\"울산\"")])]
        var sections = Self.first
        sections.parts = [Self.busan(["10:00"]), Self.dry, Self.busan(["11:00"])]
        var later = Self.first
        later.parts = [Self.busan(["11:00"])]
        var blank = Self.first
        blank.parts[0].rows[1].location = "\"  \""
        let answers = [
            try Self.cards([Self.first, Self.second]), try Self.cards([lines, Self.second]), try Self.cards([sections, Self.second]),
            try Self.cards([sections, later]), try Self.cards([Self.first, Self.first]), try Self.cards([blank, Self.second]),
            try Self.cards([Self.first, Self.second], coded: false),
        ]
        var carried = 0, dropped = 0
        for cards in answers {
            for (c, card) in cards.enumerated() {
                for (s, section) in card.situations.enumerated() {
                    for row in [nil] + section.lines.indices.map(Optional.some) {
                        let area = row.map { section.lines[$0] }
                        let tapped = try #require(RegionalNavigation.tappedWarning(cards, card: c, section: s, row: row))
                        let alone = RegionalNavigation.warningKey(section, row: row)
                        let whole = alone.flatMap { RegionalNavigation.warningForKey($0, cards: cards) }
                        let proven = whole?.card == card && whole?.section == section && whole?.area == area && whole != nil
                        #expect(tapped.origin == .list(proven ? alone : nil), "\(c) \(s) \(String(describing: row))")
                        if case .list(let key?) = tapped.origin {
                            carried += 1
                            #expect(RegionalNavigation.warningForKey(key, cards: cards) == tapped)
                        } else {
                            dropped += 1
                        }
                    }
                }
            }
        }
        // 5 + 4 + 5 + 3 + 0 + 4 + 0 carried; 0 + 2 + 4 + 6 + 6 + 1 + 5 dropped.
        #expect(carried == 21)
        #expect(dropped == 24)
    }

    @Test func selectedMetricSurvivesPartialAirAndRecovery() {
        func record(_ pm25: JSONValue) -> JSONObject {
            JSONObject([("name", "대구"), ("airInfoList", .array([.object(JSONObject([
                ("last", .object(JSONObject([("pm25Value", pm25), ("pm10Value", .number(40)), ("pm25Grade", .number(1)),
                                            ("pm25Str", "Good"), ("pm25ActionGuide", "Synthetic advice")]))),
                ("pollutants", .object(JSONObject()))
            ]))]))])
        }
        var scope = AirScope(metrics: ChartMetrics(bodyWidth: 393, bodyHeight: 852), airUnit: "airkorea")
        scope.open(record(.number(19)), code: "pm25", enabledCount: 1, hasPush: false, retainMetric: true)
        scope.applyEvent(record(.null), enabledCount: 1, hasPush: false)
        #expect(scope.aqiCode == "pm25")
        #expect(scope.airCodeValue == .string("-"))
        #expect(scope.airCodeGrade == nil)
        #expect(scope.airCodeActionGuide == nil)
        scope.applyEvent(record(.number(20)), enabledCount: 1, hasPush: false)
        #expect(scope.airCodeValue == .number(20))
        scope.setCode("pm10")
        scope.applyEvent(record(.number(21)), enabledCount: 1, hasPush: false)
        #expect(scope.aqiCode == "pm10")
        #expect(scope.airCodeValue == .number(40))

        scope.setCode("pm25")
        scope.endRegionalVisit()
        scope.applyEvent(record(.null), enabledCount: 1, hasPush: false)
        #expect(scope.aqiCode == "pm10")
        #expect(scope.airCodeValue == .number(40))
    }
}
