package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.saveable.SaverScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.data.PushEntry
import net.wizardfactory.todayweather.core.domain.nation.RegionalNavigation
import net.wizardfactory.todayweather.core.domain.nation.WarningCard
import net.wizardfactory.todayweather.core.domain.nation.WarningKey
import net.wizardfactory.todayweather.core.domain.nation.WarningLocation
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection.Origin
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection.Status
import net.wizardfactory.todayweather.core.domain.nation.WarningSituation
import net.wizardfactory.todayweather.core.domain.nation.WarningSource
import net.wizardfactory.todayweather.core.domain.nation.WarningView
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.nation.NationPageState
import net.wizardfactory.todayweather.ui.nation.NationRoutes
import net.wizardfactory.todayweather.ui.nation.NationScreen
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * What the warnings page saves of a reader's selection for a recreated activity (issue 2613, DR-11): what it showed, as
 * before, and where it came from, so that a list choice can be looked up again and a delivered notification ends at its
 * known end. The saved state is bounded, a key is kept whole or not at all, and a selection saved by the build before
 * this one restores as a choice without a key.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "de-rDE-w384dp-h832dp-xhdpi")
class WarningSelectionSaverTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val scope = SaverScope { true }

    /** The saved values; none for no selection, which the saver does not save at all. */
    @Suppress("UNCHECKED_CAST")
    private fun save(selection: WarningSelection?) = (with(regionalWarningSaver) { scope.save(selection) } as List<String>?).orEmpty()
    private fun restore(values: List<String>) = regionalWarningSaver.restore(values)

    private val source = WarningSource(1, "2026-11-07T15:00:00.000Z", 5, 1)
    private val section = WarningSituation("건조주의보", listOf("11월 06일 강원도", "11월 07일 경상북도"), source = source,
        rawLocations = listOf(WarningLocation.Name("강원도"), WarningLocation.Name("경상북도")))
    private val card = WarningCard("기상특보 2026. 11. 8.", null, listOf(section), true, listOf("건조한 날씨", "산불 주의"))

    private val end = 973_557_900_000L // 2000-11-07 09:45 KST
    private val notice = PushEntry.Kind.Notice(PushEntry.Reference("KR2", "200011070900", "7", "2", "0", "1"), end, "대구 가상 특보", "대구광역시 동구")

    /** The eight values the build before this one saved, for a list choice and for a delivered notification. */
    private val before = listOf("기상특보", "건조주의보", "11월 07일 경상북도", "UNVERIFIED", "", "true",
        "11월 06일 강원도\u000111월 07일 경상북도", "건조한 날씨")
    private val beforeNotified = listOf("대구 가상 특보", "대구 가상 특보", "대구광역시 동구", "ENDED", "2000-11-07 09:00 KST", "false",
        "대구광역시 동구", "")

    @Test
    fun aListChoiceKeepsItsKeyAndWhatItShowed() {
        for (location in listOf(null, WarningLocation.Name("경상북도"), WarningLocation.Names(listOf("경상북도")),
            WarningLocation.Names(listOf("동해남부앞바다", "제주도앞바다")), WarningLocation.Name("a\u0001b, c"),
            WarningLocation.Names(listOf("a\u0001b", "", " c,d ")))) {
            val key = WarningKey(source, location)
            val selection = WarningSelection(card, section, "11월 07일 경상북도".takeIf { location != null }, origin = Origin.List(key))
            val restored = restore(save(selection))!!
            assertEquals(Origin.List(key), restored.origin, "$location")
            assertEquals(selection.area, restored.area)
            assertEquals(card.heading, restored.card.heading)
            assertEquals(card.note, restored.card.note)
            assertEquals(card.comment, restored.card.comment)
            assertEquals(section.title, restored.section.title)
            assertEquals(section.lines, restored.section.lines)
            assertEquals(Status.UNVERIFIED, restored.status)
            assertNull(restored.issuedAt)
        }
        // A choice without a key, and the area of a summary.
        for (origin in listOf(Origin.List(null), Origin.Summary)) {
            assertEquals(origin, restore(save(WarningSelection(card, section, null, origin = origin)))!!.origin)
        }
        assertEquals(emptyList(), save(null))
    }

    @Test
    fun aDeliveredNotificationKeepsItsReferenceItsEndAndItsSnapshot() {
        for (known in listOf(end, null)) {
            val selection = notice.copy(end = known).selection(end - 60_000)
            val restored = restore(save(selection))!!
            assertEquals(selection, restored)
            assertEquals(Origin.Notification("KR2/200011070900/7/2/0/1", known), restored.origin)
            assertEquals("2000-11-07 09:00 KST", restored.issuedAt)
            // Its end is judged again after the restoration, at the same instant as before it.
            assertEquals(Status.UNVERIFIED, restored.at(end - 1).status)
            assertEquals(if (known == null) Status.UNVERIFIED else Status.ENDED, restored.at(end).status)
        }
        // Saved as ended, it is ended whatever the clock says.
        val ended = restore(save(notice.selection(end)))!!
        assertEquals(Status.ENDED, ended.status)
        assertEquals(Status.ENDED, ended.at(0).status)
    }

    @Test
    fun whatIsSavedIsBoundedAndAKeyIsKeptWholeOrNotAtAll() {
        val long = "가".repeat(5_000)
        val wide = WarningSituation(long, List(40) { long }, source = source, rawLocations = List(40) { WarningLocation.Name(long) })
        val all = WarningCard(long, null, List(40) { wide }, true, List(40) { long })
        fun bounded(selection: WarningSelection): List<String> = save(selection).also { values ->
            assertTrue(values.size <= 32, "${values.size} values")
            assertTrue(values.sumOf { it.length } <= 9_000, "${values.sumOf { it.length }} characters")
        }
        fun key(values: List<String>) = (restore(values)!!.origin as Origin.List).key
        // No part of a location that does not fit is kept: the choice is then one without a key.
        for (location in listOf(WarningLocation.Name(long), WarningLocation.Names(List(200) { "동해남부앞바다" }),
            WarningLocation.Names(listOf("강원도", long)))) {
            assertNull(key(bounded(WarningSelection(all, wide, long, issuedAt = long, origin = Origin.List(WarningKey(source, location))))))
        }
        // An announcement has as many fraction digits as were sent.
        val fine = source.copy(announcement = "2026-11-07T15:00:00." + "0".repeat(500) + "Z")
        assertNull(key(bounded(WarningSelection(card, section, null, origin = Origin.List(WarningKey(fine))))))
        // A reference longer than any the app accepts is not a delivered notification's.
        val odd = WarningSelection(card, section, null, origin = Origin.Notification("r".repeat(500), end))
        assertEquals(Origin.List(null), restore(bounded(odd))!!.origin)
        // What fits is kept whole, beside text that was cut.
        val names = WarningLocation.Names(List(16) { "동해남부앞바다" })
        assertEquals(WarningKey(source, names), key(bounded(WarningSelection(all, wide, long, origin = Origin.List(WarningKey(source, names))))))
        assertEquals(end, (restore(bounded(notice.selection(0).copy(card = all, section = wide)))!!.origin as Origin.Notification).end)
    }

    @Test
    fun aSelectionSavedByTheBuildBeforeRestoresWithoutAKeyAndEndsWithTheNextAnswer() {
        val restored = restore(before)!!
        assertEquals(Origin.List(null), restored.origin)
        assertEquals("기상특보", restored.card.heading)
        assertEquals("건조주의보", restored.section.title)
        assertEquals("11월 07일 경상북도", restored.area)
        assertEquals(listOf("11월 06일 강원도", "11월 07일 경상북도"), restored.section.lines)
        assertEquals(listOf("건조한 날씨"), restored.card.comment)
        assertTrue(restored.card.note)
        // Nothing says what it was: a notification saved then is a choice without a key too, and keeps what it showed.
        val notified = restore(beforeNotified)!!
        assertEquals(Origin.List(null), notified.origin)
        assertEquals(Status.ENDED, notified.status)
        assertEquals("2000-11-07 09:00 KST", notified.issuedAt)
        // The page waits for its answer and then shows the list, with the note: the same words in it prove nothing.
        val same = listOf(WarningCard("기상특보", null, listOf(WarningSituation("건조주의보", restored.section.lines, source = source,
            rawLocations = listOf(WarningLocation.Name("강원도"), WarningLocation.Name("경상북도")))), true, listOf("건조한 날씨")))
        for (selection in listOf(restored, notified)) {
            assertEquals(WarningView.Waiting, RegionalNavigation.warningView(selection, null, null, null, 0))
            assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(selection, null, same, "경상북도", 0))
            assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(selection, null, emptyList(), null, 0))
        }
    }

    @Test
    fun savedStateThatIsNotASelectionRestoresNoneAndABrokenOriginRestoresNoKey() {
        assertNull(restore(emptyList()))
        assertNull(restore(before.take(7)))
        assertNull(restore(before.toMutableList().also { it[3] = "CURRENT" }), "a status this build does not have")
        val instant = "2026-11-07T15:00:00.000Z"
        for (tail in listOf(
            listOf("list", "x", instant, "5", "1", ""), listOf("list", "1", instant, "5"), listOf("list", "1", instant, "5", "1"),
            listOf("list", "1", instant, "5", "1", "name"), listOf("list", "1", instant, "5", "1", "name", "a", "b"),
            listOf("list", "1", instant, "5", "1", "names"), listOf("list", "1", instant, "5", "1", "", "a"),
            listOf("list", "1", instant, "5", "1", "place", "a"), listOf("list", "1", instant, "5.0", "1", ""),
            listOf("notification"), listOf("notification", "KR2/200011070900/7/2/0/1"),
            listOf("notification", "KR2/200011070900/7/2/0/1", "soon"), listOf("notification", "", "1"),
            listOf("notification", "KR2/200011070900/7/2/0/1", "1", "more"), listOf("summary", "more"), listOf("elsewhere"), listOf(""),
        )) {
            assertEquals(Origin.List(null), restore(before + tail)!!.origin, "$tail")
        }
    }

    /**
     * Correction 3 (S15). The build before this one saved the key of the tapped section under `list`, whether or not its
     * answer had a twin of it. Nothing saved says which, so that key is not followed: the choice restores as one without
     * a key, with what it showed.
     */
    @Test
    fun aKeySavedBeforeAKeyHadToBeProvenIsNotFollowed() {
        val instant = "2026-11-07T15:00:00.000Z"
        for (tail in listOf(listOf("list", "1", instant, "5", "1", ""), listOf("list", "1", instant, "5", "1", "name", "경상북도"),
            listOf("list", "1", instant, "5", "1", "names", "동해남부앞바다", "제주도앞바다"))) {
            val restored = restore(before + tail)!!
            assertEquals(Origin.List(null), restored.origin, "$tail")
            assertEquals("11월 07일 경상북도", restored.area)
            assertEquals("건조주의보", restored.section.title)
            // The one notice an answer has under those fields is not known to be the one that was chosen.
            val answer = listOf(card)
            assertEquals(WarningView.Waiting, RegionalNavigation.warningView(restored, null, null, null, 0))
            assertEquals(WarningView.Cards(lost = true), RegionalNavigation.warningView(restored, null, answer, null, 0))
        }
    }

    /** A key this build saves was proven by its whole answer, and is saved apart from the earlier form. */
    @Test
    fun aProvenKeyIsSavedApartFromTheEarlierFormAndFollowed() {
        val instant = "2026-11-07T15:00:00.000Z"
        val key = WarningKey(source, WarningLocation.Name("경상북도"))
        val saved = save(WarningSelection(card, section, "11월 07일 경상북도", origin = Origin.List(key)))
        assertEquals(listOf("proven", "1", instant, "5", "1", "name", "경상북도"), saved.drop(8))
        val restored = restore(saved)!!
        assertEquals(Origin.List(key), restored.origin)
        assertEquals("11월 07일 경상북도",
            (RegionalNavigation.warningView(restored, null, listOf(card), null, 0) as WarningView.Detail).selection.area)
        // The same fields under the earlier name are the earlier build's, and a choice without a key holds none.
        assertEquals(Origin.List(null), restore(saved.take(8) + "list" + saved.drop(9))!!.origin)
        assertEquals(listOf("list"), save(WarningSelection(card, section, "11월 07일 경상북도", origin = Origin.List(null))).drop(8))
        assertEquals(listOf("proven", "1", instant, "5", "1", ""), save(WarningSelection(card, section, null, origin = Origin.List(WarningKey(source)))).drop(8))
        // A proven form that cannot be read whole restores no key.
        for (tail in listOf(
            listOf("proven"), listOf("proven", "x", instant, "5", "1", ""), listOf("proven", "1", instant, "5"),
            listOf("proven", "1", instant, "5", "1"), listOf("proven", "1", instant, "5", "1", "name"),
            listOf("proven", "1", instant, "5", "1", "name", "a", "b"), listOf("proven", "1", instant, "5", "1", "names"),
            listOf("proven", "1", instant, "5", "1", "", "a"), listOf("proven", "1", instant, "5", "1", "place", "a"),
            listOf("proven", "1", instant, "5.0", "1", ""), listOf("Proven", "1", instant, "5", "1", ""),
        )) {
            assertEquals(Origin.List(null), restore(before + tail)!!.origin, "$tail")
        }
    }

    /** N1: saved while the app was Korean, a delivered notification keeps its words; the labels around them are the app's. */
    @Test
    fun aRestoredNotificationReadsItsLabelsInTheAppsLanguageAndEndsAtItsEnd() {
        val saved = save(notice.selection(end - 60_000))
        var now by mutableLongStateOf(end - 1)
        rule.setContent {
            NationScreen(NationRoutes.WARNINGS, NationPageState.Warnings(emptyList()), Theme.LIGHT, "KR", UnitSettings.defaults("KR"),
                forecastTexts(LocalContext.current), onBack = {}, warning = restore(saved), now = { now })
        }
        rule.onNodeWithTag("warning-status").assertTextEquals("Aktueller Status nicht bestätigt")
        rule.onNodeWithTag("warning-affected-area").assertTextEquals("Betroffenes Gebiet: 대구광역시 동구")
        rule.onNodeWithTag("warning-issued-at").assertTextEquals("2000-11-07 09:00 KST")
        now = end
        rule.waitForIdle()
        rule.onNodeWithTag("warning-status").assertTextEquals("Warnung beendet")
    }
}
