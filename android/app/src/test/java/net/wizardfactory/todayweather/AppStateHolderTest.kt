package net.wizardfactory.todayweather

import androidx.datastore.core.DataStore
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import net.wizardfactory.todayweather.core.data.GeocodeClient
import net.wizardfactory.todayweather.core.data.LocationAccess
import net.wizardfactory.todayweather.core.data.PlacesPage
import net.wizardfactory.todayweather.core.data.StartFlow
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.data.PushSync
import net.wizardfactory.todayweather.core.domain.start.PermissionStatus
import net.wizardfactory.todayweather.core.data.answerAlertIntro
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.PlaceList
import net.wizardfactory.todayweather.core.storage.bindPushSlot
import net.wizardfactory.todayweather.core.storage.restorePushPlaces
import net.wizardfactory.todayweather.core.storage.PushRegistration
import net.wizardfactory.todayweather.core.storage.PushRequest
import net.wizardfactory.todayweather.core.storage.PushState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #2913 F3, F6, F7: changes are saved in the order they were made, even when the dispatcher runs the newest work first
 * (as a thread pool may); the screens see each change at once, another writer's update is saved in turn, and a change
 * whose save failed stays and is saved with the next write.
 */
class AppStateHolderTest {
    @Test fun bothDisablePathsRetireDisabledSettingsOnceAndPreserveOtherSlots() = runTest {
        for (search in listOf(false, true)) for (credential in listOf(false, true)) {
            val moving = Place(true, false, name = "Daegu", location = Location(35.871, 128.601))
            val location = JsonObject(mapOf("lat" to JsonPrimitive(35.871), "long" to JsonPrimitive(128.601)))
            val retired = JsonObject(mapOf("cityIndex" to JsonPrimitive(0), "name" to JsonPrimitive("Daegu"),
                "location" to location, "enable" to JsonPrimitive(false), "category" to JsonPrimitive("alarm")))
            val other = JsonObject(mapOf("cityIndex" to JsonPrimitive(3), "category" to JsonPrimitive("alarm")))
            val state = AppState(places = listOf(moving, Place(false, false, name = "Busan")),
                push = PushState(registrationId = if (credential) "legacy" else null,
                    records = listOf(retired, JsonObject(retired + ("category" to JsonPrimitive("alert"))), other)))
                .restorePushPlaces()
            val store = Store(state)
            val slots = mutableListOf<Set<Int>>()
            val scope = CoroutineScope(StandardTestDispatcher(testScheduler))
            val holder = AppStateHolder(store, scope, CompletableDeferred(state), onPushSlotsRetired = { slots += it })
            runCurrent()
            val repository = WeatherRepository("https://weather.test.invalid", null, { _, _ -> error("Unexpected request") })
            val session = WeatherSession(repository, scope, holder, { listOf("en") }, { null })
            val device = object : LocationAccess {
                override fun enabled() = false
                override fun status() = PermissionStatus.DENIED_ALWAYS
                override suspend fun request() = error("Unexpected permission request")
                override suspend fun position() = error("Unexpected position request")
                override suspend fun requestHighAccuracy() = error("Unexpected accuracy request")
            }
            val flow = StartFlow(holder, repository, GeocodeClient("https://weather.test.invalid"), device, { listOf("en") })
            val page = PlacesPage(holder, repository, session, flow, device, scope,
                removeAlarms = { error("Duplicate legacy removal") }, openPlace = {})
            repeat(2) {
                if (search) session.searchInsteadOfPosition() else page.setCurrentPosition(false)
            }
            holder.change { PlaceList.disableCurrent(it, false).copy(expandShortChart = true) }
            runCurrent()
            assertEquals(if (credential) listOf(setOf(0)) else emptyList<Set<Int>>(), slots)
            assertEquals(listOf(other), store.value.value.push.records)
            assertEquals(if (credential) null else 0, store.value.value.bindPushSlot(0)?.second)
            assertTrue(store.value.value.expandShortChart)
        }
    }

    /** Runs dispatched work when the test says, newest first. */
    private class Lifo : CoroutineDispatcher() {
        private val tasks = ArrayDeque<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { tasks += block }
        fun drain() { while (tasks.isNotEmpty()) tasks.removeLast().run() }
    }

    private class Store(initial: AppState) : DataStore<AppState> {
        val value = MutableStateFlow(initial)
        val writes = mutableListOf<Int>()
        override val data: Flow<AppState> = value
        override suspend fun updateData(transform: suspend (t: AppState) -> AppState): AppState =
            transform(value.value).also { writes += it.placeIndex; value.value = it }
    }

    /** A store that commits each save at once and announces it, but returns only when the test says. */
    private class HeldStore(initial: AppState) : DataStore<AppState> {
        var value = initial
        val stored = MutableStateFlow(initial)
        val gate = Channel<Unit>(Channel.UNLIMITED)
        override val data: Flow<AppState> = stored
        override suspend fun updateData(transform: suspend (t: AppState) -> AppState): AppState {
            val committed = transform(value)
            value = committed
            stored.value = committed
            gate.receive()
            return committed
        }
    }

    /**
     * #2913 F6: the holder is the store's only writer, so a save that returns late cannot hide a newer one. Another
     * writer of the process (PushSync, through [AppStateHolder.dataStore]) waits for its turn while a screen change's
     * save has committed but not returned; the screens keep that change and the next one, then show the other writer's
     * value once it is saved, and end with what the store holds.
     */
    @Test
    fun anotherWritersUpdateIsSavedInTurnAndNeverHidden() = runTest {
        val store = HeldStore(AppState(placeIndex = 0))
        val holder = AppStateHolder(store, CoroutineScope(StandardTestDispatcher(testScheduler)), CompletableDeferred(AppState()).also { it.complete(AppState()) })
        runCurrent()
        holder.change { it.copy(placeIndex = 1) }
        runCurrent() // committed, not returned
        val push = async(start = CoroutineStart.UNDISPATCHED) { holder.dataStore.updateData { it.copy(push = it.push.copy(registrationId = "r1")) } }
        holder.change { it.copy(expandShortChart = true) }
        runCurrent()
        assertEquals(1, holder.current()?.placeIndex)
        assertTrue(holder.current()!!.expandShortChart)
        assertEquals("the other writer waits for its turn", null, store.value.push.registrationId)
        store.gate.trySend(Unit) // the first change returns
        runCurrent()
        store.gate.trySend(Unit) // the other writer's update returns
        runCurrent()
        assertEquals("r1", push.await().push.registrationId)
        assertEquals("r1", holder.current()?.push?.registrationId)
        assertTrue("the unsaved change stays on top", holder.current()!!.expandShortChart)
        store.gate.trySend(Unit)
        runCurrent()
        assertEquals(store.value, holder.current())
        assertEquals(1, store.value.placeIndex)
        assertEquals("r1", store.value.push.registrationId)
        assertTrue(store.value.expandShortChart)
    }

    /** A store whose first save fails, as a full disk would. */
    private class FailingOnceStore(initial: AppState) : DataStore<AppState> {
        var value = initial
        var failures = 1
        override val data: Flow<AppState> = MutableStateFlow(initial)
        override suspend fun updateData(transform: suspend (t: AppState) -> AppState): AppState {
            if (failures-- > 0) throw java.io.IOException("disk full")
            return transform(value).also { value = it }
        }
    }

    /**
     * #2913 F7: a screen change whose save fails stays on the screens and is saved with the next write, so an unrelated
     * save that follows (PushSync's token) neither hides it nor leaves it out of the store.
     */
    @Test
    fun aChangeWhoseSaveFailedStaysAndIsSavedWithTheNextWrite() = runTest {
        val store = FailingOnceStore(AppState(placeIndex = 0))
        val holder = AppStateHolder(store, CoroutineScope(StandardTestDispatcher(testScheduler)), CompletableDeferred(AppState()).also { it.complete(AppState()) })
        runCurrent()
        holder.change { it.copy(placeIndex = 1) }
        runCurrent()
        assertEquals("the failed change stays on the screens", 1, holder.current()?.placeIndex)
        assertEquals(0, store.value.placeIndex)
        holder.dataStore.updateData { it.copy(push = it.push.copy(registrationId = "r1")) }
        runCurrent()
        assertEquals(1, holder.current()?.placeIndex)
        assertEquals("r1", holder.current()?.push?.registrationId)
        assertEquals("saved with the next write", 1, store.value.placeIndex)
        assertEquals(store.value, holder.current())
    }

    /**
     * #2915 F1: a unit chosen on S08 while the store cannot be written. The push update reads the state through the
     * writer, which fails twice (the change, then its own read): it sends nothing and throws nothing, the screens keep
     * the unit, and once the store works again the next write saves it.
     */
    @Test
    fun aUnitWhoseSaveFailsPostsNothingFailsNothingAndIsSavedLater() = runTest {
        val store = FailingOnceStore(AppState(placeIndex = 0)).apply { failures = 2 }
        val holder = AppStateHolder(store, CoroutineScope(StandardTestDispatcher(testScheduler)), CompletableDeferred(AppState()).also { it.complete(AppState()) })
        runCurrent()
        val sent = mutableListOf<net.wizardfactory.todayweather.core.storage.PushRequest>()
        val sync = net.wizardfactory.todayweather.core.data.PushSync(holder.dataStore, { sent += it; 200 }) { state ->
            net.wizardfactory.todayweather.core.storage.PushRegistration.Context("device", "ko-KR", "2.0.0", state.units, 0, java.util.TimeZone.getTimeZone("Asia/Seoul"))
        }
        holder.change { it.copy(units = it.units.with("temperatureUnit", "F")) }
        val update = async { sync.updateUnits() }
        runCurrent()
        assertEquals("nothing sent, nothing thrown", null, update.await())
        assertEquals(emptyList<Any>(), sent)
        assertEquals("F", holder.current()?.units?.temperatureUnit)
        holder.change { it.copy(expandShortChart = true) }
        runCurrent()
        assertEquals("saved with the next write", "F", store.value.units.temperatureUnit)
        assertEquals(store.value, holder.current())
    }

    /**
     * AN-14 review F1: an S09 save and an O06 answer are screen changes, shown at once. While the store cannot be written,
     * their posts read the state through the writer, which fails again: nothing is sent and nothing is thrown, the screens
     * keep the change, and the next write saves it.
     */
    @Test
    fun anAlarmSaveOrAnIntroAnswerWhoseSaveFailsPostsNothingFailsNothingAndIsSavedLater() = runTest {
        val alarm = kotlinx.serialization.json.Json.parseToJsonElement(
            """{"cityIndex":1,"id":2,"category":"alarm","enable":true,"time":"2026-11-07T22:40:00.000Z","dayOfWeek":[false,true,true,true,true,true,false]}""",
        ) as kotlinx.serialization.json.JsonObject
        // The place's earlier alarm is stored: a post that read past the failed save would send it.
        val earlier = kotlinx.serialization.json.JsonObject(alarm + ("id" to kotlinx.serialization.json.JsonPrimitive(1)))
        val store = FailingOnceStore(AppState(placeIndex = 0, push = PushState(fcmToken = "t", needsAlertIntro = true, records = listOf(earlier))))
            .apply { failures = 2 }
        val holder = AppStateHolder(store, CoroutineScope(StandardTestDispatcher(testScheduler)), CompletableDeferred(AppState()).also { it.complete(AppState()) })
        runCurrent()
        val sent = mutableListOf<PushRequest>()
        val sync = PushSync(holder.dataStore, { sent += it; 200 }) { state ->
            PushRegistration.Context("device", "ko-KR", "2.0.0", state.units, 0, java.util.TimeZone.getTimeZone("Asia/Seoul"))
        }
        holder.change { it.copy(push = PushRegistration.onPlaceSaved(it.push, it.places, listOf(alarm), 1, null).state) }
        val post = async { sync.postPlace(1) }
        runCurrent()
        assertEquals("nothing sent, nothing thrown", null, post.await())
        assertEquals(listOf(alarm), holder.current()?.push?.records)
        holder.change { it.copy(expandShortChart = true) }
        runCurrent()
        assertEquals("saved with the next write", listOf(alarm), store.value.push.records)

        store.failures = 2
        var posts = 0
        answerAlertIntro(holder, true) { posts++ }
        val list = async { sync.postList() }
        runCurrent()
        assertEquals(1, posts)
        assertEquals("nothing sent, nothing thrown", null, list.await())
        assertEquals(emptyList<Any>(), sent)
        assertEquals(false, holder.current()?.push?.needsAlertIntro)
        holder.change { it.copy(expandShortChart = false) }
        runCurrent()
        assertEquals("saved with the next write", false, store.value.push.needsAlertIntro)
        assertEquals(store.value, holder.current())
    }

    @Test
    fun changesAreSavedInTheOrderTheyWereMade() {
        val dispatcher = Lifo()
        val store = Store(AppState(placeIndex = 0))
        val holder = AppStateHolder(store, CoroutineScope(dispatcher), CompletableDeferred(AppState()).also { it.complete(AppState()) })
        dispatcher.drain()
        assertEquals(0, holder.current()?.placeIndex)
        for (i in 1..5) holder.change { it.copy(placeIndex = i) }
        assertEquals("the screens see the last change at once", 5, holder.current()?.placeIndex)
        dispatcher.drain()
        assertEquals(listOf(1, 2, 3, 4, 5), store.writes)
        assertEquals(5, store.value.value.placeIndex)
        assertEquals(5, holder.current()?.placeIndex)
    }
}
