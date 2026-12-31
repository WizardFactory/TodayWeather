package net.wizardfactory.todayweather.core.domain.nation

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlinx.serialization.json.Json
import net.wizardfactory.todayweather.core.domain.Warnings

/**
 * A reader's warning selection in a later answer (issue 2613, A1). A line chosen in the list follows its notice by the
 * raw fields no language changes, never by words or position; a summary's area is looked up again; a delivered
 * notification stays the snapshot that was delivered.
 */
class WarningSelectionTest {
    private data class Row(val time: String, val location: String)
    private data class Part(val weather: Int = 5, val level: Int = 1, val title: Pair<String, String> = "건조" to "주의보",
                            val rows: List<Row>)
    private data class Bulletin(val type: Int = 1, val announcement: String = "2026-11-07T15:00:00.000Z",
                                val name: String = "기상특보", val comment: String = "c", val parts: List<Part>)

    /** Each location is JSON text; without codes the answer is as an old one. */
    private fun cards(bulletins: List<Bulletin>, coded: Boolean = true, language: String = "ko-KR"): List<WarningCard> {
        val text = bulletins.joinToString(",", "[", "]") { b ->
            val sections = b.parts.joinToString(",") { p ->
                val info = p.rows.joinToString(",") { """{"timeStr":"${it.time}","location":${it.location}}""" }
                val codes = if (coded) """"weather":${p.weather},"level":${p.level},""" else ""
                """{$codes"weatherStr":"${p.title.first}","levelStr":"${p.title.second}","info":[$info]}"""
            }
            val type = if (coded) """"type":${b.type},""" else ""
            """{"name":"${b.name}",$type"announcement":"${b.announcement}","comment":"${b.comment}","situationList":[$sections]}"""
        }
        val list = Json.parseToJsonElement(text)
        return WarningCards.cards(Warnings.parse(list, language, "Asia/Seoul"), source = list)
    }

    private val dry = Part(rows = listOf(Row("11월 06일", "\"강원도\""), Row("11월 07일", "\"경상북도\"")))
    private val waves = Part(2, 3, "풍랑" to "예비특보", listOf(Row("11월 06일 밤", "[\"동해남부앞바다\",\"제주도앞바다\"]")))
    private val first = Bulletin(parts = listOf(dry))
    private val second = Bulletin(2, "2026-11-06T03:00:00.000Z", "예비특보", "d", listOf(waves))
    private val source = WarningSource(1, "2026-11-07T15:00:00.000Z", 5, 1)

    @Test
    fun aListSelectionFollowsItsNoticeIntoAnotherLanguageAndOrder() {
        val korean = cards(listOf(first, second))
        val line = assertNotNull(RegionalNavigation.warningKey(korean[0].situations[0], 1))
        assertEquals(WarningKey(source, WarningLocation.Name("경상북도")), line)
        // The same notices in English, after a newer bulletin, with the lines the other way round.
        val translated = first.copy(name = "Weather warning", comment = "translated", parts = listOf(
            Part(title = "Dry conditions" to " advisory", rows = listOf(Row("Nov 7", "\"경상북도\""), Row("Nov 6", "\"강원도\""))),
        ))
        val newer = Bulletin(1, "2026-11-08T01:00:00.000Z", parts = listOf(Part(7, 2, rows = dry.rows)))
        val english = cards(listOf(newer, second, translated), language = "en-US")
        val found = assertNotNull(RegionalNavigation.warningForKey(line, english))
        assertEquals(english[2], found.card)
        assertEquals(listOf("translated"), found.card.comment)
        assertEquals("Dry conditions advisory", found.section.title)
        assertEquals("Nov 7 경상북도", found.area, "the same area, not the same position")
        assertEquals(WarningSelection.Origin.List(line), found.origin)
        assertEquals(WarningSelection.Status.UNVERIFIED, found.status)
        assertNull(found.issuedAt)
        // A list of names is found as a list.
        val sea = assertNotNull(RegionalNavigation.warningKey(korean[1].situations[0], 0))
        assertEquals(WarningLocation.Names(listOf("동해남부앞바다", "제주도앞바다")), sea.location)
        assertEquals(english[1], RegionalNavigation.warningForKey(sea, english)?.card)
        assertEquals(english[1].situations[0].lines[0], RegionalNavigation.warningForKey(sea, english)?.area)
    }

    @Test
    fun aSectionSelectionStaysASection() {
        val korean = cards(listOf(first, second))
        val key = assertNotNull(RegionalNavigation.warningKey(korean[0].situations[0]))
        assertNull(key.location)
        val one = first.copy(parts = listOf(Part(rows = listOf(Row("11월 06일", "\"강원도\"")))))
        val found = assertNotNull(RegionalNavigation.warningForKey(key, cards(listOf(second, one))))
        assertNull(found.area, "one remaining line does not turn a section into that line")
        assertEquals(listOf("11월 06일 강원도"), found.section.lines)
        assertEquals(WarningSelection.Origin.List(key), found.origin)
    }

    @Test
    fun aNoticeThatIsGoneReplacedOrChangedIsNotFound() {
        val korean = cards(listOf(first, second))
        val section = assertNotNull(RegionalNavigation.warningKey(korean[0].situations[0]))
        val line = assertNotNull(RegionalNavigation.warningKey(korean[0].situations[0], 0))
        fun part(change: (Part) -> Part) = first.copy(parts = listOf(change(dry)))
        // A newer bulletin with the same words, the same hazard at another level, another hazard, another type.
        val replaced = listOf(
            cards(listOf(first.copy(announcement = "2026-11-07T16:00:00.000Z"), second)),
            cards(listOf(part { it.copy(level = 2) }, second)), cards(listOf(part { it.copy(weather = 6) }, second)),
            cards(listOf(first.copy(type = 3), second)), cards(listOf(second)), emptyList(),
        )
        for (answer in replaced) {
            assertNull(RegionalNavigation.warningForKey(section, answer))
            assertNull(RegionalNavigation.warningForKey(line, answer))
        }
        // The notice stays and no longer names the area: the line is gone, the section is not.
        val renamed = cards(listOf(part { it.copy(rows = listOf(Row("11월 06일", "\"강원도(동해평지)\""), it.rows[1])) }, second))
        assertNull(RegionalNavigation.warningForKey(line, renamed), "no match by a part of the name")
        assertNotNull(RegionalNavigation.warningForKey(section, renamed))
        // An answer without codes proves nothing, whatever its words.
        assertNull(RegionalNavigation.warningForKey(section, cards(listOf(first, second), coded = false)))
    }

    @Test
    fun anAmbiguousAnswerIsNotFound() {
        val korean = cards(listOf(first, second))
        val section = assertNotNull(RegionalNavigation.warningKey(korean[0].situations[0]))
        val line = assertNotNull(RegionalNavigation.warningKey(korean[0].situations[0], 0))
        // Two sections with the same raw fields, in one bulletin or in two.
        for (answer in listOf(cards(listOf(first.copy(parts = listOf(dry, dry)))), cards(listOf(first, first)))) {
            assertNull(RegionalNavigation.warningForKey(section, answer))
            assertNull(RegionalNavigation.warningForKey(line, answer))
        }
        // Two lines with the same location: the section is one, the line is not.
        val repeated = cards(listOf(first.copy(parts = listOf(
            dry.copy(rows = listOf(Row("11월 06일", "\"강원도\""), Row("11월 07일", "\"강원도\""))),
        ))))
        assertNull(RegionalNavigation.warningForKey(line, repeated))
        assertNotNull(RegionalNavigation.warningForKey(section, repeated))
    }

    @Test
    fun aListOfNamesIsNotOneNameThatReadsTheSame() {
        val listed = cards(listOf(first.copy(parts = listOf(dry.copy(rows = listOf(Row("11월 06일", "[\"강원도\",\"경상북도\"]")))))))
        // The page shows a list as AngularJS does, as JSON; a name can be that very text.
        val joined = cards(listOf(first.copy(parts = listOf(
            dry.copy(rows = listOf(Row("11월 06일", "\"[\\\"강원도\\\",\\\"경상북도\\\"]\""))),
        ))))
        assertEquals(listed[0].situations[0].lines, joined[0].situations[0].lines, "they read the same")
        val list = assertNotNull(RegionalNavigation.warningKey(listed[0].situations[0], 0))
        val name = assertNotNull(RegionalNavigation.warningKey(joined[0].situations[0], 0))
        assertNull(RegionalNavigation.warningForKey(list, joined))
        assertNull(RegionalNavigation.warningForKey(name, listed))
        assertEquals(listed[0].situations[0].lines[0], RegionalNavigation.warningForKey(list, listed)?.area)
    }

    @Test
    fun aRowWithoutProvenIdentityHasNoKey() {
        val legacy = cards(listOf(first, second), coded = false)
        assertNull(RegionalNavigation.warningKey(legacy[0].situations[0]))
        assertNull(RegionalNavigation.warningKey(legacy[0].situations[0], 0))
        val unknown = cards(listOf(first.copy(parts = listOf(dry.copy(weather = 0)))))
        assertNull(RegionalNavigation.warningKey(unknown[0].situations[0], 0))
        // A line without a name has no key of its own; its section has, and a row outside the section has none.
        val blank = cards(listOf(first.copy(parts = listOf(dry.copy(rows = listOf(dry.rows[0], Row("11월 07일", "\"  \"")))))))
        val section = blank[0].situations[0]
        assertNotNull(RegionalNavigation.warningKey(section))
        assertNotNull(RegionalNavigation.warningKey(section, 0))
        assertNull(RegionalNavigation.warningKey(section, 1))
        assertNull(RegionalNavigation.warningKey(section, 2))
        assertNull(RegionalNavigation.warningKey(section, -1))
        // A selection made without a key (an old answer, an older build's saved state) is a list selection without one.
        assertEquals(WarningSelection.Origin.List(null), WarningSelection(legacy[0], legacy[0].situations[0], null).origin)
    }

    @Test
    fun theSummaryHintIsItsOwnOrigin() {
        val answer = cards(listOf(first.copy(parts = listOf(dry.copy(rows = listOf(Row("11월 06일", "\"서울특별시\"")))))))
        val hinted = assertNotNull(RegionalNavigation.warningForSummary("서울", answer))
        assertEquals(WarningSelection.Origin.Summary, hinted.origin)
        assertEquals("11월 06일 서울특별시", hinted.area)
        // Time changes a delivered notice only; a list or summary selection is what its answer says.
        assertEquals(hinted, hinted.at(Long.MAX_VALUE))
        val key = assertNotNull(RegionalNavigation.warningKey(answer[0].situations[0]))
        val listed = assertNotNull(RegionalNavigation.warningForKey(key, answer))
        assertEquals(listed, listed.at(Long.MAX_VALUE))
    }

    // What the warnings page shows for the saved selection, the answer it was chosen in and the page's answer.

    private val delivered = WarningSituation("대구 가상 알림", listOf("대구광역시 동구")).let { section ->
        WarningSelection(WarningCard("대구 가상 알림", null, listOf(section), false, emptyList()), section, "대구광역시 동구",
            issuedAt = "2099-11-07 09:00 KST",
            origin = WarningSelection.Origin.Notification("KR2/209911070900/7/2/0/1", end = 1_000L))
    }

    @Test
    fun aChoiceShowsInItsOwnAnswerAndWaitsForTheNext() {
        val korean = cards(listOf(first, second))
        val section = korean[0].situations[0]
        val chosen = WarningSelection(korean[0], section, section.lines[1], origin = WarningSelection.Origin.List(
            RegionalNavigation.warningKey(section, 1)))
        assertEquals(WarningView.Detail(chosen), RegionalNavigation.warningView(chosen, korean, korean, null, 0))
        // The same answer again, as another list, is still the choice's own answer.
        assertEquals(WarningView.Detail(chosen), RegionalNavigation.warningView(chosen, korean, cards(listOf(first, second)), null, 0))
        // While the page loads, nothing of the earlier answer shows.
        assertEquals(WarningView.Waiting, RegionalNavigation.warningView(chosen, korean, null, null, 0))
        assertEquals(WarningView.Waiting, RegionalNavigation.warningView(chosen, null, null, null, 0))
        // Another answer: the key finds the notice, in the words of that answer.
        val english = cards(listOf(second, first.copy(comment = "translated")), language = "en-US")
        val followed = RegionalNavigation.warningView(chosen, korean, english, null, 0) as WarningView.Detail
        assertEquals(listOf("translated"), followed.selection.card.comment)
        assertEquals(english[1].situations[0].lines[1], followed.selection.area)
        // After a restoration the answer it was chosen in is unknown: only the key decides.
        assertEquals(followed, RegionalNavigation.warningView(chosen, null, english, null, 0))
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(chosen, korean, cards(listOf(second)), null, 0))
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(chosen, null, emptyList(), null, 0))
        // The summary's hint never stands in for a choice that is gone.
        val seoul = cards(listOf(first.copy(announcement = "2026-11-09T00:00:00.000Z",
            parts = listOf(dry.copy(rows = listOf(Row("11월 06일", "\"서울특별시\"")))))))
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(chosen, korean, seoul, "서울", 0))
    }

    /** DR-11: a recreated activity restores words cut to a bound; the answer's own card shows wherever the key names it. */
    @Test
    fun aRestoredChoiceShowsTheAnswersCardAndAnAmbiguousKeyIsReadOnlyInItsOwnAnswer() {
        val korean = cards(listOf(first, second))
        val section = korean[0].situations[0]
        val key = RegionalNavigation.warningKey(section, 1)
        val chosen = WarningSelection(korean[0], section, section.lines[1], origin = WarningSelection.Origin.List(key))
        val cut = WarningSituation("cut", listOf("cut"))
        val restored = chosen.copy(card = WarningCard("cut", null, listOf(cut), false, emptyList()), section = cut, area = "cut")
        assertEquals(WarningView.Detail(chosen), RegionalNavigation.warningView(restored, korean, korean, null, 0))
        assertEquals(WarningView.Detail(chosen), RegionalNavigation.warningView(restored, null, korean, null, 0))
        // Two sections with the same raw fields: the key names neither, so the choice is read as made, in that answer only.
        val twice = cards(listOf(first, first, second))
        val one = WarningSelection(twice[1], twice[1].situations[0], twice[1].situations[0].lines[1], origin = WarningSelection.Origin.List(key))
        assertEquals(WarningView.Detail(one), RegionalNavigation.warningView(one, twice, twice, null, 0))
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(one, null, twice, null, 0))
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(one, korean, twice, null, 0))
    }

    @Test
    fun aChoiceWithoutAKeyEndsWithItsAnswer() {
        val legacy = cards(listOf(first, second), coded = false)
        val chosen = WarningSelection(legacy[0], legacy[0].situations[0], legacy[0].situations[0].lines[0])
        assertEquals(WarningView.Detail(chosen), RegionalNavigation.warningView(chosen, legacy, legacy, null, 0))
        assertEquals(WarningView.Detail(chosen),
            RegionalNavigation.warningView(chosen, legacy, cards(listOf(first, second), coded = false), null, 0))
        assertEquals(WarningView.Waiting, RegionalNavigation.warningView(chosen, legacy, null, null, 0))
        // The same words with codes, the same words in another language, or no memory of its answer: not proven.
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(chosen, legacy, cards(listOf(first, second)), null, 0))
        assertEquals(WarningView.Cards(lost = true),
            RegionalNavigation.warningView(chosen, legacy, cards(listOf(first, second), coded = false, language = "en-US"), null, 0))
        assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(chosen, null, legacy, null, 0))
    }

    @Test
    fun aDeliveredNoticeIsItsSnapshotWhateverTheList() {
        val answers = listOf(null, emptyList(), cards(listOf(first, second)),
            // A bulletin with the delivered title and area is not the delivered notice.
            cards(listOf(Bulletin(name = "대구 가상 알림", parts = listOf(Part(title = "대구 가상 알림" to "",
                rows = listOf(Row("", "\"대구광역시 동구\""))))))))
        for (answer in answers) {
            assertEquals(WarningView.Detail(delivered), RegionalNavigation.warningView(delivered, null, answer, "대구", 999))
            val ended = RegionalNavigation.warningView(delivered, null, answer, null, 1_000) as WarningView.Detail
            assertEquals(WarningSelection.Status.ENDED, ended.selection.status, "at its end it is no longer in force")
            assertEquals(delivered.copy(status = WarningSelection.Status.ENDED), ended.selection)
            assertEquals(WarningSelection.Status.ENDED,
                (RegionalNavigation.warningView(delivered, null, answer, null, 5_000) as WarningView.Detail).selection.status)
            // Once ended it stays ended, whatever the clock says later.
            assertEquals(ended, RegionalNavigation.warningView(ended.selection, null, answer, null, 0))
        }
        // Without a known end, time alone never ends it.
        val open = delivered.copy(origin = WarningSelection.Origin.Notification("KR2/209911070900/7/2/0/1", end = null))
        assertEquals(WarningView.Detail(open), RegionalNavigation.warningView(open, null, emptyList(), null, Long.MAX_VALUE))
    }

    @Test
    fun withoutAChoiceTheSummaryHintOpensOneExactArea() {
        val seoul = cards(listOf(first.copy(parts = listOf(dry.copy(rows = listOf(Row("11월 06일", "\"서울특별시\""))))), second))
        val hinted = RegionalNavigation.warningView(null, null, seoul, "서울", 0) as WarningView.Detail
        assertEquals(WarningSelection.Origin.Summary, hinted.selection.origin)
        assertEquals("11월 06일 서울특별시", hinted.selection.area)
        assertEquals(WarningView.Cards(), RegionalNavigation.warningView(null, null, seoul, null, 0))
        assertEquals(WarningView.Cards(), RegionalNavigation.warningView(null, null, seoul, "부산", 0))
        assertEquals(WarningView.Cards(), RegionalNavigation.warningView(null, null, null, "서울", 0), "the list is loading")
        // An area named twice is no match, and a hint that finds nothing is not a lost choice.
        val twice = cards(listOf(first.copy(parts = listOf(dry.copy(rows = listOf(Row("11월 06일", "\"서울특별시\""))))),
            second.copy(parts = listOf(waves.copy(rows = listOf(Row("11월 06일 밤", "\"서울특별시\"")))))))
        assertEquals(WarningView.Cards(), RegionalNavigation.warningView(null, null, twice, "서울", 0))
    }
}
