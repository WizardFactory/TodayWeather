package net.wizardfactory.todayweather

import androidx.datastore.core.DataStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.followPushPlaces
import java.util.UUID

/**
 * The saved app state of the process, once the migration has finished: the only writer of the store from then on.
 * The screens' changes ([change]) show at once and the other writers of the process (PushSync, through [dataStore])
 * wait for their turn; one writer saves everything in the order it was asked for, as the Cordova app set its
 * in-memory city list and then its storage. The screens see the last saved state with the screens' changes not yet
 * saved applied on top, in order. Since nothing else writes the store, the last saved state is always the newest. A
 * screen change whose save fails stays shown and is saved again with the next write.
 */
class AppStateHolder(
    private val store: DataStore<AppState>,
    private val scope: CoroutineScope,
    migration: Deferred<AppState>,
    private val onPushSlotsRetired: (Set<Int>) -> Unit = {},
    /** Each state saved to the store, and the one read after the migration, in order (the hand-back, AN-17). */
    private val onSaved: (AppState) -> Unit = {},
) : StateAccess {
    private sealed interface Write {
        /** A screen change, already shown. */
        class Change(val update: (AppState) -> AppState) : Write

        /** Another writer's update, shown once saved. */
        class Update(val transform: suspend (AppState) -> AppState, val done: CompletableDeferred<AppState>) : Write
    }

    private val lock = Any()
    private var saved: AppState? = null
    private val unsaved = ArrayDeque<(AppState) -> AppState>()

    /** Screen changes whose save failed: still shown, and saved again with the next write. */
    private val failed = ArrayList<(AppState) -> AppState>()
    private val flow = MutableStateFlow<AppState?>(null)
    private val writes = Channel<Write>(Channel.UNLIMITED)

    /** The state; null until the migration has finished. */
    val state: StateFlow<AppState?> = flow.asStateFlow()

    /** The latest state persisted to DataStore (set before [state] publishes), for hand-back fallback. */
    val savedState: AppState?
        get() = synchronized(lock) { saved }

    /** The store for the process's other writers: reads give the saved state, updates are saved in turn. */
    val dataStore: DataStore<AppState> = object : DataStore<AppState> {
        override val data: Flow<AppState> get() = store.data

        override suspend fun updateData(transform: suspend (t: AppState) -> AppState): AppState {
            val done = CompletableDeferred<AppState>()
            writes.send(Write.Update(transform, done))
            return done.await()
        }
    }

    init {
        scope.launch {
            migration.await()
            val initial = store.data.first()
            synchronized(lock) {
                saved = initial
                publish()
            }
            onSaved(initial)
            for (write in writes) {
                // Earlier changes whose save failed go first in this one (only this writer changes the list).
                val (retry, previousDeletes) = synchronized(lock) { failed.toList() to saved?.pendingPushDeletes.orEmpty() }
                fun reportSave(state: AppState) {
                    onSaved(state)
                    val retired = state.pendingPushDeletes - previousDeletes
                    if (retired.isNotEmpty()) onPushSlotsRetired(retired)
                }
                fun withRetry(state: AppState) = retry.fold(state) { s, update -> update(s) }
                when (write) {
                    is Write.Change -> {
                        val result = save { write.update(withRetry(it)) }
                        synchronized(lock) {
                            unsaved.removeFirst()
                            result.onSuccess { failed.clear(); saved = it }.onFailure { failed += write.update }
                            publish()
                        }
                        result.onSuccess(::reportSave)
                    }
                    is Write.Update -> {
                        val result = save {
                            val before = withRetry(it)
                            write.transform(before).followPushPlaces(before)
                        }
                        result.onSuccess { synchronized(lock) { failed.clear(); saved = it; publish() } }
                        result.onSuccess(::reportSave)
                        result.fold(write.done::complete, write.done::completeExceptionally)
                    }
                }
            }
        }
    }

    override fun current(): AppState? = flow.value

    override fun change(update: (AppState) -> AppState) {
        synchronized(lock) {
            if (saved == null) return
            val keys = mutableListOf<String>()
            val reconciled: (AppState) -> AppState = { before ->
                var i = 0
                update(before).followPushPlaces(before) {
                    synchronized(keys) {
                        if (i == keys.size) keys += UUID.randomUUID().toString().replace("-", "")
                        keys[i++]
                    }
                }
            }
            unsaved.addLast(reconciled)
            writes.trySend(Write.Change(reconciled))
            publish()
        }
    }

    private suspend fun save(transform: suspend (AppState) -> AppState): Result<AppState> = try {
        Result.success(store.updateData(transform))
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Result.failure(e)
    }

    /** The saved state with the failed and the unsaved changes on top, in order; under [lock]. */
    private fun publish() {
        flow.value = (failed + unsaved).fold(saved ?: return) { state, update -> update(state) }
    }
}
