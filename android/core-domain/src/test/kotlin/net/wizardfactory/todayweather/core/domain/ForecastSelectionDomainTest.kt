package net.wizardfactory.todayweather.core.domain

import java.io.File
import java.security.MessageDigest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.serialization.json.*


class ForecastSelectionDomainTest {
    @Test
    fun matchesEveryDomainVector() {
        val bytes = checkNotNull(javaClass.getResourceAsStream("/forecast-selection/issue-3464-selection.golden.json")).use { it.readBytes() }
        val vectors = Json.parseToJsonElement(bytes.decodeToString()).jsonObject.getValue("vectors").jsonArray.map { it.jsonObject }
            .filter { it.text("layer") == "domain" }
        val results = linkedMapOf<String, JsonElement>()
        for (vector in vectors) {
            val id = vector.required("id")
            val scope = vector.getValue("scope").jsonObject.scope()
            val now = vector.long("asOfMs")!!
            val projection = ForecastSelector.select(scope, vector.getValue("inputs").jsonObject.input(), now).projection()
            assertEquals(vector.getValue("expected"), projection, id)
            assertTrue(results.put(id, projection) == null, id)
        }
        val ids = results.keys.sorted().joinToString("\n")
        val idDigest = MessageDigest.getInstance("SHA-256").digest(ids.toByteArray()).joinToString("") { "%02x".format(it) }
        assertEquals("12dc8629583a52a0bb3bf4d56549d3b7f17c088f9a1bd35701d3d6e32bd79fe0", idDigest)
        System.getenv("TW_SELECTION_RESULTS")?.let { directory ->
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            File(directory, "kotlin-domain.json").writeText(buildJsonObject {
                put("digest", digest)
                put("vectors", JsonObject(results))
            }.toString())
        }
    }

    private fun JsonObject.scope() = ForecastSelectionScope(
        required("placeId"), text("country"), required("generation"), required("language"),
        required("airUnit"), required("version"), required("status"),
    )

    private fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.required(key: String) = checkNotNull(text(key))
    private fun JsonObject.long(key: String) = (this[key] as? JsonPrimitive)?.longOrNull

    private fun ForecastSelectionResult.projection() = buildJsonObject {
        put("owner", owner)
        put("additionalWarningCount", additionalWarningCount)
        putJsonArray("rankedPhrases") { rankedPhrases.forEach { add(it) } }
        put("weatherBasis", weatherClock?.basis)
        put("airBasis", airClock?.basis)
        putJsonArray("rows") {
            rows.forEach { row ->
                addJsonObject {
                    put("id", row.id)
                    put("topic", row.topic)
                    put("kind", row.kind)
                    put("atMs", row.atMs)
                    put("untilMs", row.untilMs)
                    put("eligibleUntilMs", row.eligibleUntilMs)
                    val value = row.canonicalValue
                    put("canonicalValue", if (value != null && value == value.toLong().toDouble()) JsonPrimitive(value.toLong()) else JsonPrimitive(value))
                    put("action", row.action)
                }
            }
        }
        putJsonArray("supportingIds") { supportingIds.forEach { add(it) } }
        putJsonArray("groupedIds") { groupedIds.forEach { add(it) } }
        put("nextChangeMs", nextChangeMs)
        put("pairing", pairing)
        put("weatherAtMs", weatherClock?.atMs)
        put("airAtMs", airClock?.atMs)
        put("weatherEligibleUntilMs", weatherClock?.eligibleUntilMs)
        put("airEligibleUntilMs", airClock?.eligibleUntilMs)
        put("weatherPrecision", weatherClock?.precision)
    }

    private fun JsonObject.objects(key: String) = (this[key] as? JsonArray).orEmpty().map { it.jsonObject }
    private fun JsonObject.input() = ForecastSelectionInput(
        facts = objects("facts").map { it.fact() },
        rankedContext = (this["rankedContext"] as? JsonPrimitive)?.booleanOrNull == true,
        ranked = objects("ranked").map {
            ForecastSelectionRankedRow(it.required("id"), it.required("text"), it.required("kind"),
                it.long("validFrom")!!, it.long("expiresAt")!!)
        },
        weatherClock = (this["weatherClock"] as? JsonObject)?.clock(),
        airClock = (this["airClock"] as? JsonObject)?.clock(),
    )

    private fun JsonObject.clock() = ForecastSelectionClock(
        long("atMs")!!, long("eligibleUntilMs"), text("precision"), text("basis"),
    )

    private fun JsonObject.fact() = ForecastSelectionFact(
        id = required("id"), topic = required("topic"), kind = required("kind"),
        canonicalValue = (this["canonicalValue"] as? JsonPrimitive)?.doubleOrNull, atMs = long("atMs")!!,
        untilMs = long("untilMs"), eligibleFromMs = long("eligibleFromMs"), eligibleUntilMs = long("eligibleUntilMs"),
        action = text("action"), source = text("source"), sourceOrder = long("sourceOrder")?.toInt(),
        placeId = text("placeId"), generation = text("generation"), scale = text("scale"),
        standardCode = text("standardCode"), periodStartMs = long("periodStartMs"),
        lowC = (this["lowC"] as? JsonPrimitive)?.doubleOrNull, highC = (this["highC"] as? JsonPrimitive)?.doubleOrNull,
        identity = text("identity"), revision = long("revision"), authority = long("authority")?.toInt(), hazard = text("hazard"),
        covers = (this["covers"] as? JsonArray).orEmpty().map { it.jsonPrimitive.content },
        horizonHours = long("horizonHours"), detailOnly = (this["detailOnly"] as? JsonPrimitive)?.booleanOrNull == true,
    )
}
