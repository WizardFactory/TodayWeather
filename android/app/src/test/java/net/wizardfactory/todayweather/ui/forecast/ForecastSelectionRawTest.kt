package net.wizardfactory.todayweather.ui.forecast

import java.io.File
import java.security.MessageDigest
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.serialization.json.*
import net.wizardfactory.todayweather.core.data.ForecastWireEvidence
import net.wizardfactory.todayweather.core.data.ForecastSelectionSupplement
import net.wizardfactory.todayweather.core.data.ForecastSelectionSupplements
import net.wizardfactory.todayweather.core.domain.*

class ForecastSelectionRawTest {
    @Test
    fun matchesEveryRawVector() {
        val bytes = checkNotNull(javaClass.getResourceAsStream("/forecast-selection/issue-3464-selection.golden.json")).use { it.readBytes() }
        val vectors = Json.parseToJsonElement(bytes.decodeToString()).jsonObject.getValue("vectors").jsonArray.map { it.jsonObject }
            .filter { it.text("layer") == "raw" }
        val results = linkedMapOf<String, JsonElement>()
        for (vector in vectors) {
            val id = vector.required("id")
            val scope = vector.getValue("scope").jsonObject.scope()
            val now = vector.long("asOfMs")!!
            val result = ForecastSelector.select(scope, input(vector, scope, now), now)
            (vector["evidence"] as? JsonObject)?.let { expected ->
                val fact = result.supportingFacts.single { it.id == expected.required("id") }
                val actual = buildJsonObject {
                    put("source", fact.source)
                    put("scale", fact.scale)
                    put("station", fact.station)
                    put("standardCode", fact.standardCode)
                    put("attribution", fact.attribution)
                    put("dateBasis", fact.dateBasis)
                    put("retrievedAtMs", fact.retrievedAtMs)
                    put("eligibleFromMs", fact.eligibleFromMs)
                    put("eligibleUntilMs", fact.eligibleUntilMs)
                    put("periodStartMs", fact.periodStartMs)
                    put("hazard", fact.hazard)
                    put("kmaWeather", fact.kmaWeather)
                    put("kmaLevel", fact.kmaLevel)
                    put("id", fact.id)
                    put("feelsC", fact.feelsC)
                    put("feelsF", fact.feelsF)
                    put("highC", fact.highC)
                    put("highF", fact.highF)
                    put("lastSampleMs", fact.lastSampleMs)
                    put("lowC", fact.lowC)
                    put("lowF", fact.lowF)
                    put("peakAtMs", fact.peakAtMs)
                    put("previousAtMs", fact.previousAtMs)
                    put("publicationAtMs", fact.publicationAtMs)
                    put("species", fact.species)
                    put("temperatureC", fact.temperatureC)
                    put("temperatureF", fact.temperatureF)
                    put("wetType", fact.wetType)
                }
                for ((key, value) in expected) {
                    val field = actual.getValue(key).jsonPrimitive
                    if (value.jsonPrimitive.isString) assertEquals(value, field, id)
                    else assertEquals(value.jsonPrimitive.double, field.double, id)
                }
            }
            val projection = result.projection()
            assertEquals(vector.getValue("expected"), projection, id)
            assertTrue(results.put(id, projection) == null, id)
        }
        val ids = results.keys.sorted().joinToString("\n")
        val idDigest = MessageDigest.getInstance("SHA-256").digest(ids.toByteArray()).joinToString("") { "%02x".format(it) }
        assertEquals("62cf965316e6e08b42fa28ab8a5a27d5abb83724966d541e21a1508a4e30a293", idDigest)
        System.getenv("TW_SELECTION_RESULTS")?.let { directory ->
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            File(directory, "kotlin-raw.json").writeText(buildJsonObject {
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

    private fun VigilancePeriod.projection() = buildJsonObject {
        put("id", id)
        put("department", department)
        put("eventCode", eventCode)
        severity?.let { put("severity", it) }
        put("timing", timing)
        put("startMs", startMs)
        endsAtMs?.let { put("endsAtMs", it) }
    }

    private fun ForecastSelectionResult.projection() = buildJsonObject {
        put("owner", owner)
        put("additionalWarningCount", additionalWarningCount)
        vigilance?.let { decision ->
            putJsonObject("vigilance") {
                put("lead", decision.lead.projection())
                putJsonArray("continuationIds") { decision.continuationIds.forEach { add(it) } }
                putJsonArray("upgrades") {
                    decision.upgrades.forEach { upgrade ->
                        addJsonObject {
                            put("next", upgrade.next.projection())
                            upgrade.peak?.let { put("peak", it.projection()) }
                        }
                    }
                }
            }
        }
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

    private fun input(vector: JsonObject, scope: ForecastSelectionScope, now: Long): ForecastSelectionInput {
        val fields = vector.getValue("inputs").jsonObject
        val filename = fields.required("fixture")
        val body = checkNotNull(javaClass.getResourceAsStream("/forecast-selection/$filename")).bufferedReader().use { it.readText() }
        val raw = Json.parseToJsonElement(body).jsonObject
        checkNotNull(WeatherConverter.convert(raw))
        val point = raw.getValue("location").jsonObject
        fun supplement(name: String) = (fields[name] as? JsonObject)?.let {
            ForecastSelectionSupplement(it, scope.generation, scope.placeId,
                point.getValue("lat").jsonPrimitive.double, point.getValue("long").jsonPrimitive.double)
        }
        return ForecastWireEvidence(raw, scope.generation, scope.placeId, fields.required("requestAirUnit"),
            fields.required("requestLanguage"), fields.text("requestVersion")).input(scope, now,
            ForecastSelectionSupplements(supplement("warnings"), supplement("air"), supplement("pollen")))
    }
}
