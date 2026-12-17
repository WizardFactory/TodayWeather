package net.wizardfactory.todayweather.core.storage

import java.util.UUID
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/** Local identity for one saved-row lifetime. The server slot is independent of that row's current index. */
@Serializable
data class PushPlace(val key: String, internal val owner: String, val slot: Int? = null, val movingVersion: String? = null) {
    companion object {
        fun validKey(value: String?): Boolean = value?.matches(Regex("[0-9a-f]{32}")) == true
        internal fun newKey(): String = UUID.randomUUID().toString().replace("-", "")
        internal fun owner(place: Place): String = if (place.currentPosition) "current"
            else "${place.name.orEmpty().toByteArray().size}:${place.name.orEmpty()}${place.address.orEmpty()}"

        internal fun create(place: Place, key: () -> String): PushPlace =
            PushPlace(key(), owner(place), movingVersion = if (place.currentPosition) key() else null)
    }
}

/** Optional metadata corruption must not invalidate saved places or alarms. */
object PushPlacesSerializer : KSerializer<List<PushPlace>?> {
    private val delegate = ListSerializer(PushPlace.serializer()).nullable
    override val descriptor = delegate.descriptor
    override fun deserialize(decoder: Decoder): List<PushPlace>? {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        return runCatching { input.json.decodeFromJsonElement(delegate, element) }.getOrNull()
    }
    override fun serialize(encoder: Encoder, value: List<PushPlace>?) = delegate.serialize(encoder, value)
}

/** Run after migration, before enrollment repair has a chance to replace legacy identity evidence. */
fun AppState.restorePushPlaces(): AppState {
    // Earlier builds could reserve a retired local-only slot despite having no deletion credential.
    val pending = if (push.hasDeletionCredential) pendingPushDeletes
        else pendingPushDeletes.intersect(push.records.mapNotNull(PushRecords::cityIndex).toSet())
    val rows = pushPlaces
    if (rows != null && rows.size == places.size && rows.map { it.key }.toSet().size == rows.size &&
        rows.mapNotNull { it.slot }.let { it.distinct().size == it.size } &&
        places.zip(rows).all { (place, row) ->
            PushPlace.validKey(row.key) && row.owner == PushPlace.owner(place) && row.slot !in pending &&
                if (place.currentPosition) PushPlace.validKey(row.movingVersion) && (row.slot == null || row.slot == 0)
                else row.movingVersion == null && (row.slot == null || row.slot > 0)
        }
    ) return if (pending == pendingPushDeletes) this else copy(pendingPushDeletes = pending)
    val candidates = mutableMapOf<Int, MutableList<Int>>()
    for ((slot, records) in push.records.groupBy(PushRecords::cityIndex)) {
        if (slot == null || slot < 0 || slot in pending) continue
        val matches = records.map { record -> places.indices.filter { legacyMatches(record, places[it]) }.singleOrNull() }
        val row = matches.firstOrNull() ?: continue
        if (matches.all { it == row } && places[row].currentPosition == (slot == 0)) {
            candidates.getOrPut(row, ::mutableListOf).add(slot)
        }
    }
    return copy(pendingPushDeletes = pending, pushPlaces = places.mapIndexed { index, place ->
        PushPlace.create(place, PushPlace::newKey).copy(slot = candidates[index]?.singleOrNull())
    })
}

/** A screen change may be replayed by the holder. Its caller supplies the same new keys on every replay. */
fun AppState.followPushPlaces(previous: AppState, key: () -> String = PushPlace::newKey): AppState {
    val old = previous.pushPlaces ?: return this
    if (places == previous.places) return this
    val oldOwners = old.indices.groupBy { old[it].owner }
    val newOwners = places.groupBy(PushPlace::owner)
    val kept = mutableSetOf<String>()
    val retired = mutableSetOf<Int>()
    val rows = places.map { place ->
        val owner = PushPlace.owner(place)
        val index = oldOwners[owner]?.singleOrNull()?.takeIf { newOwners[owner]?.size == 1 }
            ?: return@map PushPlace.create(place, key)
        val row = old[index]
        kept += row.key
        if (!place.currentPosition) return@map row
        val before = previous.places[index]
        val disabled = place.disable && !before.disable
        if (disabled) row.slot?.let(retired::add)
        row.copy(
            slot = if (disabled) null else row.slot,
            movingVersion = if (place.disable != before.disable || place.location != before.location) key() else row.movingVersion,
        )
    }
    old.filter { it.key !in kept }.mapNotNullTo(retired) { it.slot }
    return copy(pushPlaces = rows, pendingPushDeletes = if (push.hasDeletionCredential) pendingPushDeletes + retired else pendingPushDeletes,
        push = push.copy(records = push.records.filter { PushRecords.cityIndex(it) !in retired }))
}

val PushState.hasDeletionCredential: Boolean
    get() = !fcmToken.isNullOrEmpty() || !registrationId.isNullOrEmpty()

/** An explicit discard of ambiguous legacy settings lets the current-position editor establish slot zero. */
fun AppState.retireUnboundCurrentPushSlot(editorKey: String?): AppState {
    val row = pushPlaces?.firstOrNull() ?: return this
    val place = places.firstOrNull() ?: return this
    if (row.key != editorKey || row.slot != null || !place.currentPosition || place.disable ||
        0 in pendingPushDeletes || push.records.none { PushRecords.cityIndex(it) == 0 }) return this
    return copy(pendingPushDeletes = if (push.hasDeletionCredential) pendingPushDeletes + 0 else pendingPushDeletes,
        push = push.copy(records = push.records.filterNot { PushRecords.cityIndex(it) == 0 }))
}

fun AppState.pushSlot(index: Int): Int? = if (pushPlaces == null) index else pushPlaces.getOrNull(index)?.slot

/** Allocate only on explicit save. Ambiguous rows and pending deletion slots still occupy their server addresses. */
fun AppState.bindPushSlot(index: Int): Pair<AppState, Int>? {
    val row = places.getOrNull(index) ?: return null
    pushSlot(index)?.let { return this to it }
    val rows = pushPlaces ?: return null
    val reserved = pendingPushDeletes + push.records.mapNotNull(PushRecords::cityIndex) + rows.mapNotNull { it.slot }
    val slot = if (row.currentPosition) 0.takeUnless { it in reserved } ?: return null
        else (1..reserved.size + 1).first { it !in reserved }
    return copy(pushPlaces = rows.mapIndexed { i, id -> if (i == index) id.copy(slot = slot) else id }) to slot
}

fun AppState.editablePushRecords(index: Int): List<JsonObject> {
    val slot = pushSlot(index) ?: return emptyList()
    return push.records.filter { PushRecords.cityIndex(it) == slot }
        .map { JsonObject(it + ("cityIndex" to JsonPrimitive(index))) }
}

private fun legacyMatches(record: JsonObject, place: Place): Boolean {
    if (place.disable) return false
    val info = CityInfo.simple(place) ?: return false
    fun text(value: Any?) = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
        ?.trim()?.replace(Regex("\\s+"), " ")?.lowercase()
    val name = record["name"]
    if (name != null && name != JsonNull && (text(name) == null || text(name) != text(info["name"]))) return false
    val town = record["town"]
    var evidence = false
    if (town != null && town != JsonNull) {
        val supplied = town as? JsonObject ?: return false
        val actual = info["town"] as? JsonObject ?: return false
        if (text(supplied["first"]).isNullOrEmpty() || listOf("first", "second", "third").any {
                supplied.containsKey(it) && (text(supplied[it]) == null || text(supplied[it]) != text(actual[it]))
            }) return false
        evidence = true
    }
    val location = record["location"]
    if (location != null && location != JsonNull) {
        val supplied = location as? JsonObject ?: return false
        val lat = (supplied["lat"] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull ?: return false
        val lon = (supplied["long"] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull ?: return false
        val point = place.location ?: return false
        if (!(kotlin.math.abs(lat - point.lat) < 0.000001 && kotlin.math.abs(lon - point.long) < 0.000001)) return false
        evidence = true
    }
    return evidence
}
