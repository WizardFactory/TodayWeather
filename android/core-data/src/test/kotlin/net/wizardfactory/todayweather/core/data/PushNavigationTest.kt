package net.wizardfactory.todayweather.core.data

import androidx.datastore.core.DataStore
import java.util.TimeZone
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.PushRegistration
import net.wizardfactory.todayweather.core.storage.PushRequest
import net.wizardfactory.todayweather.core.storage.PushState
import net.wizardfactory.todayweather.core.storage.bindPushSlot
import net.wizardfactory.todayweather.core.storage.followPushPlaces
import net.wizardfactory.todayweather.core.storage.pushSlot
import net.wizardfactory.todayweather.core.storage.restorePushPlaces

class PushNavigationTest {
    private val daegu = Place(false, false, "Daegu", "Daegu KR", location = Location(35.871, 128.601))
    private val busan = Place(false, false, "Busan", "Busan KR", location = Location(35.179, 129.075))

    private fun row(slot: Int, place: Place, category: String = "alarm") = JsonObject(mapOf(
        "cityIndex" to JsonPrimitive(slot), "id" to JsonPrimitive(1), "category" to JsonPrimitive(category),
        "enable" to JsonPrimitive(true), "name" to JsonPrimitive(place.name),
        "location" to JsonObject(mapOf("lat" to JsonPrimitive(place.location!!.lat), "long" to JsonPrimitive(requireNotNull(place.location).long))),
    ))

    private fun context(state: AppState) = PushRegistration.Context("fixture", "ko-KR", "1", state.units, 0,
        TimeZone.getTimeZone("Asia/Seoul"), navigation = state)

    @Test fun legacyAgreementBeforeRepairReservesSurvivingSlots() {
        val indexOnly = JsonObject(mapOf("cityIndex" to JsonPrimitive(2), "category" to JsonPrimitive("alarm")))
        val conflict = JsonObject(row(4, daegu) + ("name" to JsonPrimitive("Busan")))
        val state = AppState(places = listOf(Place.currentPositionPlaceholder(), busan, daegu),
            push = PushState(fcmToken = "fixture", records = listOf(row(1, daegu), row(1, daegu, "alert"), indexOnly, conflict)))
            .restorePushPlaces()
        assertEquals(1, state.pushSlot(2))
        assertNull(state.pushSlot(1))
        assertEquals(3, state.bindPushSlot(1)?.second)
        val post = PushRegistration.onStart(state.push, state.places, null, context(state)).requests.single().body.jsonArray
        assertEquals(post[0].jsonObject["placeKey"], post[1].jsonObject["placeKey"])
        assertEquals(state.pushPlaces?.get(2)?.key, post[0].jsonObject["placeKey"]?.jsonPrimitive?.content)
        assertNull(post[2].jsonObject["placeKey"])
        assertNull(post[3].jsonObject["placeKey"])
        assertEquals("Busan", post[3].jsonObject["name"]?.jsonPrimitive?.content)
    }

    @Test fun movingIdentitySurvivesTokenChangesAndRejectsOldPoint() {
        val moving = daegu.copy(currentPosition = true)
        val state = AppState(places = listOf(moving, busan), push = PushState(fcmToken = "old", records = listOf(row(0, moving))))
            .restorePushPlaces()
        val identity = state.pushPlaces!!.first()
        val fields = mapOf("navVersion" to "1", "placeKey" to identity.key, "navKind" to "weather", "cityIndex" to "0",
            "currentLocationVersion" to identity.movingVersion!!)
        val tap = assertNotNull(PushEntry.parse(fields, null, null, "move"))
        assertEquals(0, tap.index(state))
        val rotated = state.copy(push = state.push.copy(fcmToken = "new")).followPushPlaces(state)
        assertEquals(identity, rotated.pushPlaces!!.first())
        val moved = rotated.copy(places = listOf(moving.copy(location = busan.location), busan)).followPushPlaces(rotated)
        assertNotEquals(identity.movingVersion, moved.pushPlaces!!.first().movingVersion)
        assertNull(tap.index(moved))
        assertNull(PushEntry.parse(fields - "currentLocationVersion", null, null, "bad")?.index(moved))
        assertEquals(0, PushEntry.parse(fields + ("currentLocationVersion" to requireNotNull(moved.pushPlaces).first().movingVersion!!),
            null, null, "new")?.index(moved))
    }

    @Test fun pendingDeleteRetriesThenReleasesSlotZero() = runTest {
        val moving = daegu.copy(currentPosition = true)
        val before = AppState(places = listOf(moving), push = PushState(fcmToken = "fixture", records = listOf(JsonObject(row(0, moving) + ("enable" to JsonPrimitive(false))))))
            .restorePushPlaces()
        val disabled = before.copy(places = listOf(moving.copy(disable = true))).followPushPlaces(before)
        val store = MemoryData(disabled)
        var status: Int? = null
        val calls = mutableListOf<PushRequest>()
        val transport = PushTransport { calls += it; status }
        val sync = PushSync(store, transport, ::context)
        assertEquals(listOf("DELETE"), sync.removeCity(0)?.requests?.map { it.method })
        assertEquals(setOf(0), store.data.value.pendingPushDeletes)
        assertNull(store.data.value.bindPushSlot(0))
        status = 200
        val reopened = PushSync(MemoryData(store.data.value), transport, ::context)
        assertEquals(listOf("DELETE"), reopened.onStart { null }?.requests?.map { it.method })
        // The original store retries the same pending operation independently, then can safely bind again.
        sync.onStart { null }
        assertTrue(store.data.value.pendingPushDeletes.isEmpty())
        store.updateData {
            val enabled = it.copy(places = listOf(moving)).followPushPlaces(it)
            assertNotNull(enabled.bindPushSlot(0)).first
        }
        assertEquals(0, store.data.value.pushSlot(0))
        sync.removeCity(0)
        assertEquals(3, calls.count { it.method == "DELETE" })
    }

    @Test fun bothSavedCredentialsMustAcknowledgeTheSlotRemoval() = runTest {
        val moving = daegu.copy(currentPosition = true)
        val initial = AppState(places = listOf(moving), push = PushState(fcmToken = "fcm", registrationId = "legacy",
            records = listOf(row(0, moving)))).restorePushPlaces()
        val store = MemoryData(initial.copy(places = listOf(moving.copy(disable = true))).followPushPlaces(initial))
        var legacyStatus = 503
        val calls = mutableListOf<PushRequest>()
        val sync = PushSync(store, PushTransport { request ->
            calls += request
            if (request.body.jsonObject["registrationId"] != null) legacyStatus else 200
        }, ::context)
        sync.removeCity(0)
        assertEquals(setOf(0), store.data.value.pendingPushDeletes)
        legacyStatus = 204
        sync.removeCity(0)
        assertTrue(store.data.value.pendingPushDeletes.isEmpty())
        sync.removeCity(0)
        assertEquals(listOf("fcm", "legacy", "fcm", "legacy"), calls.map {
            (it.body.jsonObject["fcmToken"] ?: it.body.jsonObject.getValue("registrationId")).jsonPrimitive.content
        })
    }

    @Test fun alarmEditorKeepsEditsAndRequiresExplicitRepairOrRetry() = runTest {
        val moving = daegu.copy(currentPosition = true)
        val legacy = row(0, busan)
        var model = AppState(places = listOf(moving, busan), push = PushState(fcmToken = "fixture", records = listOf(legacy)))
            .restorePushPlaces()
        val state = object : StateAccess {
            override fun current() = model
            override fun change(update: (AppState) -> AppState) { model = update(model).followPushPlaces(model) }
        }
        val notifications = object : NotificationAccess {
            override val available = false
            override suspend fun request() = false
            override fun enabled() = false
        }
        val posts = mutableListOf<Int>()
        val retries = mutableListOf<Int>()
        val page = AlarmPage(state, notifications, posts::add, {}, backgroundScope, retryRemoval = { retries += it })
        page.open(0)
        page.setAlert(false)
        page.save()
        assertEquals(AlarmPopup.RepairCurrentRegistration, page.popup.value)
        page.answerRegistrationBlock(false)
        assertEquals(listOf(legacy), model.push.records)
        assertTrue(model.pendingPushDeletes.isEmpty())
        page.save()
        page.answerRegistrationBlock(true)
        assertTrue(model.push.records.isEmpty())
        assertEquals(setOf(0), model.pendingPushDeletes)
        page.save()
        assertEquals(AlarmPopup.RegistrationPending, page.popup.value)
        page.answerRegistrationBlock(true)
        assertEquals(listOf(0), retries)
        assertEquals(false, page.closed.value)
        assertTrue(posts.isEmpty())
    }

    @Test fun firstPostAlreadyHasCredentialWhenThePlaceIsRetired() = runTest {
        val moving = daegu.copy(currentPosition = true)
        val store = MemoryData(AppState(places = listOf(moving), push = PushState(records = listOf(row(0, moving))))
            .restorePushPlaces())
        val posting = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        val calls = mutableListOf<String>()
        val sync = PushSync(store, PushTransport {
            calls += it.method
            if (it.method == "POST") { posting.complete(Unit); finish.await() }
            200
        }, ::context)
        val starting = async { sync.onStart { "first-fixture-token" } }
        posting.await()
        assertEquals("first-fixture-token", store.data.value.push.fcmToken)
        store.updateData { state ->
            state.copy(places = listOf(moving.copy(disable = true)), expandShortChart = true).followPushPlaces(state)
        }
        assertEquals(setOf(0), store.data.value.pendingPushDeletes)
        finish.complete(Unit)
        starting.await()
        sync.removeCity(0)
        sync.removeCity(0)
        assertEquals(listOf("PUT", "POST", "POST", "DELETE"), calls)
        assertTrue(store.data.value.expandShortChart)
        assertTrue(store.data.value.pendingPushDeletes.isEmpty())
    }

    @Test fun retirementBeforeTheFirstCredentialOmitsTheStaleList() = runTest {
        val moving = daegu.copy(currentPosition = true)
        val store = MemoryData(AppState(places = listOf(moving), push = PushState(records = listOf(row(0, moving))))
            .restorePushPlaces())
        val calls = mutableListOf<String>()
        val sync = PushSync(store, PushTransport { calls += it.method; 200 }, ::context)
        sync.onStart {
            store.updateData { state -> state.copy(places = listOf(moving.copy(disable = true))).followPushPlaces(state) }
            "first-fixture-token"
        }
        sync.removeCity(0)
        assertEquals(listOf("PUT"), calls)
        assertTrue(store.data.value.pendingPushDeletes.isEmpty())
    }

    @Test fun upgradeOnlyReleasesRetiredSlotsWithoutCredentials() {
        for (credential in listOf(false, true)) {
            val state = AppState(places = listOf(daegu.copy(currentPosition = true)),
                push = PushState(fcmToken = if (credential) "fixture" else null), pendingPushDeletes = setOf(0))
                .restorePushPlaces()
            assertEquals(if (credential) null else 0, state.bindPushSlot(0)?.second)
        }
    }

    @Test fun editorDoesNotSaveToAReplacementOrRemovedLastRow() = runTest {
        var model = AppState(places = listOf(Place.currentPositionPlaceholder(), daegu, busan), placeIndex = 2)
            .restorePushPlaces()
        val state = object : StateAccess {
            override fun current() = model
            override fun change(update: (AppState) -> AppState) { model = update(model).followPushPlaces(model) }
        }
        val notifications = object : NotificationAccess {
            override val available = false
            override suspend fun request() = false
            override fun enabled() = false
        }
        val posts = mutableListOf<Int>()
        val page = AlarmPage(state, notifications, posts::add, {}, backgroundScope)
        page.open(2)
        model = model.copy(places = model.places.dropLast(1)).followPushPlaces(model)
        page.setAlert(false)
        page.save()
        assertTrue(model.push.records.isEmpty())
        assertTrue(posts.isEmpty())
    }

    @Test fun exactWarningCancellationDoesNotMatchAnotherBulletin() {
        val key = "0123456789abcdef0123456789abcdef"
        val fields = mapOf("navVersion" to "1", "placeKey" to key, "navKind" to "warning", "cityIndex" to "2", "issuer" to "KMA",
            "areaCode" to "KR2", "tmFc" to "209911070900", "tmSeq" to "7", "warnVar" to "2", "warnStress" to "0", "command" to "1")
        val notice = PushEntry.parse(fields, "Fixture", "Daegu", "message")?.kind as PushEntry.Kind.Notice
        val other = PushEntry.parse(fields + ("tmSeq" to "8"), null, null, "other")?.kind as PushEntry.Kind.Notice
        assertEquals(WarningSelection.Status.UNVERIFIED, notice.selection(0, other.reference).status)
        assertEquals(WarningSelection.Status.ENDED, notice.selection(0, notice.reference).status)
        assertEquals("2099-11-07 09:00 KST", notice.selection(0).issuedAt)
        assertNull(PushEntry.parse(fields + ("tmFc" to "209902300900"), null, null, "bad")?.kind)
    }

    /**
     * A delivered warning is its own snapshot (issue 2613, A1): the list has no issue and sequence to match it by, so
     * only its known end or an exact cancellation changes it, and nothing makes it current again.
     */
    @Test fun aDeliveredWarningKeepsItsSnapshotAndEndsAtItsKnownEnd() {
        val key = "0123456789abcdef0123456789abcdef"
        val fields = mapOf("navVersion" to "1", "placeKey" to key, "navKind" to "warning", "cityIndex" to "2", "issuer" to "KMA",
            "areaCode" to "KR2", "tmFc" to "209911070900", "tmSeq" to "7", "warnVar" to "2", "warnStress" to "0", "command" to "1")
        fun notice(data: Map<String, String>) =
            PushEntry.parse(data, "대구 가상 알림", "대구광역시 동구", "message")?.kind as PushEntry.Kind.Notice
        val reference = "KR2/209911070900/7/2/0/1"
        val open = notice(fields)
        assertEquals(WarningSelection.Origin.Notification(reference, null), open.selection(0).origin)
        assertEquals(WarningSelection.Status.UNVERIFIED, open.selection(Long.MAX_VALUE).status, "no known end: time alone never ends it")
        assertEquals(WarningSelection.Status.UNVERIFIED, open.selection(0).at(Long.MAX_VALUE).status)

        val end = java.time.OffsetDateTime.parse("2099-11-07T10:00:00+09:00").toInstant().toEpochMilli()
        val timed = notice(fields + ("endTime" to "209911071000"))
        val before = timed.selection(end - 1)
        assertEquals(WarningSelection.Origin.Notification(reference, end), before.origin)
        assertEquals(WarningSelection.Status.UNVERIFIED, before.status)
        assertEquals(WarningSelection.Status.UNVERIFIED, before.at(end - 1).status)
        assertEquals(WarningSelection.Status.ENDED, before.at(end).status, "at its end it is no longer in force")
        assertEquals(WarningSelection.Status.ENDED, before.at(end + 60_000).status)
        assertEquals(WarningSelection.Status.ENDED, timed.selection(end).status)
        // An ended notice stays ended, and its delivered words and issuance stay what they were.
        val ended = before.at(end)
        assertEquals(WarningSelection.Status.ENDED, ended.at(end - 3_600_000).status)
        assertEquals(WarningSelection.Status.ENDED, timed.selection(0, timed.reference).at(0).status)
        for (selection in listOf(before, ended)) {
            assertEquals("대구 가상 알림", selection.card.heading)
            assertEquals("대구 가상 알림", selection.section.title)
            assertEquals("대구광역시 동구", selection.area)
            assertEquals("2099-11-07 09:00 KST", selection.issuedAt)
            assertEquals(WarningSelection.Origin.Notification(reference, end), selection.origin)
            assertNull(selection.section.source, "a delivered notice is never a list notice")
        }
        // Another sequence of the same issue is another delivered notice.
        assertEquals(WarningSelection.Origin.Notification("KR2/209911070900/8/2/0/1", end),
            notice(fields + ("endTime" to "209911071000") + ("tmSeq" to "8")).selection(0).origin)
    }

    /**
     * A known end is in force from its own minute (`end <= now`), judged whenever the notice is read: when it opens, at
     * an answer, on a return to the app and after a restoration. Nothing runs a timer for it.
     */
    @Test fun aDeliveredEndIsInForceFromItsOwnMinute() {
        val fields = mapOf("navVersion" to "1", "placeKey" to "0123456789abcdef0123456789abcdef", "navKind" to "warning",
            "cityIndex" to "2", "issuer" to "KMA", "areaCode" to "37", "tmFc" to "202612310929", "endTime" to "202612310932",
            "tmSeq" to "20", "warnVar" to "2", "warnStress" to "1", "command" to "1")
        fun notice(data: Map<String, String>) = PushEntry.parse(data, "Fixture", "Busan", "message")?.kind as? PushEntry.Kind.Notice
        fun kst(time: String) = java.time.OffsetDateTime.parse("2026-12-31T$time+09:00").toInstant().toEpochMilli()
        val reference = "37/202612310929/20/2/1/1"
        val timed = assertNotNull(notice(fields))
        val end = kst("09:32:00")
        val opened = timed.selection(kst("09:31:59"))
        assertEquals(WarningSelection.Origin.Notification(reference, end), opened.origin)
        assertEquals(WarningSelection.Status.UNVERIFIED, opened.status)
        assertEquals(WarningSelection.Status.ENDED, timed.selection(end).status, "opened at its end")
        assertEquals(WarningSelection.Status.ENDED, timed.selection(kst("09:34:00")).status, "opened after it")
        // Read again later.
        assertEquals(WarningSelection.Status.UNVERIFIED, opened.at(kst("09:31:59")).status)
        assertEquals(WarningSelection.Status.ENDED, opened.at(end).status)
        assertEquals(WarningSelection.Status.ENDED, opened.at(end).at(kst("09:30:00")).status, "it does not come back")

        // An end at the issue minute is an end; one before it is not a notice the app can read.
        val issue = kst("09:29:00")
        val brief = assertNotNull(notice(fields + ("endTime" to "202612310929")))
        assertEquals(WarningSelection.Origin.Notification(reference, issue), brief.selection(issue - 1).origin)
        assertEquals(WarningSelection.Status.UNVERIFIED, brief.selection(issue - 1).status)
        assertEquals(WarningSelection.Status.ENDED, brief.selection(issue).status)
        assertNull(notice(fields + ("endTime" to "202612310928")))
        // Without an end, time never ends it.
        val open = assertNotNull(notice(fields - "endTime"))
        assertEquals(WarningSelection.Origin.Notification(reference, null), open.selection(issue).origin)
        assertEquals(WarningSelection.Status.UNVERIFIED, open.selection(Long.MAX_VALUE).status)
        assertEquals(WarningSelection.Status.UNVERIFIED, open.selection(issue).at(Long.MAX_VALUE).status)
    }

    private class MemoryData(initial: AppState) : DataStore<AppState> {
        override val data = MutableStateFlow(initial)
        override suspend fun updateData(transform: suspend (AppState) -> AppState): AppState =
            transform(data.value).also { data.value = it }
    }
}
