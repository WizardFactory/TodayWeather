package net.wizardfactory.todayweather.ui.forecast

import java.io.File
import java.net.URI
import java.security.MessageDigest
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.data.ForecastWireEvidence
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.LoadResult
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.domain.ForecastSelector
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import org.junit.Test

class ForecastSelectionSmokeTest {
    private data class Sample(val id: String, val body: String, val now: Long, val weather: Long, val air: Long,
                              val airUnit: String, val language: String)

    private fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.content
    private fun JsonObject.timestamp(name: String) = getValue(name).jsonPrimitive.long

    private fun samples(): List<Sample> {
        val manifest = System.getenv("TW_SELECTION_SAVED_MANIFEST")
        if (manifest != null) {
            val cases = Json.parseToJsonElement(File(manifest).readText()).jsonArray.map { it.jsonObject }
            assertEquals(listOf("06", "10", "32", "34", "40", "47"), cases.map { it.text("id") }.sorted())
            return cases.map {
                val bytes = File(it.text("file")).readBytes()
                assertEquals(it.text("digest"), MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { b -> "%02x".format(b) })
                Sample(it.text("id"), bytes.decodeToString(), it.timestamp("now"), it.timestamp("weather"),
                    it.timestamp("air"), it.text("airUnit"), it.text("language"))
            }
        }
        val body = checkNotNull(javaClass.getResourceAsStream("/forecast-selection/kathmandu-airnow-elevated.json"))
            .bufferedReader().use { it.readText() }
        return listOf(Sample("W1", body, 1790521200000, 1790518800000, 1790517600000, "airnow", "en"))
    }

    @Test(timeout = 60_000)
    fun usesAcceptedRepositoryEvidenceAndReevaluates() = runBlocking {
        for (sample in samples()) {
            val raw = Json.parseToJsonElement(sample.body).jsonObject
            val point = raw.getValue("location").jsonObject
            val location = Location(point.getValue("lat").jsonPrimitive.double, (point["long"] ?: point.getValue("lon")).jsonPrimitive.double)
            val country = raw.text("country")
            val place = Place(false, false, country = country, location = location)
            val units = UnitSettings("C", "m/s", "hPa", "km", "mm", sample.airUnit)
            var calls = 0
            val repo = WeatherRepository("https://fixture.invalid/weather", null, http = HttpGet { url, _ ->
                calls++
                val request = URI(url)
                assertEquals("fixture.invalid", request.host)
                assertTrue("/v000903/coord/" in request.path)
                assertTrue("airUnit=${sample.airUnit}" in request.query)
                sample.body
            }, clock = { sample.now })
            val load = repo.load(place, units, listOf(sample.language), force = true)
            check(load is LoadResult.Loaded) { "Saved response did not enter the repository: ${sample.id}" }
            val evidence = checkNotNull(load.entry.selectionEvidence)
            assertEquals("v000903", evidence.version)
            val scope = ForecastSelectionScope(evidence.placeId, country, evidence.generation,
                sample.language, sample.airUnit, "v000903", "live")
            val unversioned = ForecastWireEvidence(raw, evidence.generation, evidence.placeId, sample.airUnit, sample.language)
            for (unsupported in listOf(unversioned, evidence.copy(version = "v000901"))) {
                val rejected = unsupported.input(scope, sample.now)
                assertTrue(rejected.facts.isEmpty())
                assertNull(rejected.weatherClock)
                assertNull(rejected.airClock)
                assertTrue(rejected.ranked.isEmpty())
            }
            val result = ForecastSelector.select(scope, evidence.input(scope, sample.now), sample.now)
            assertEquals(sample.weather, result.weatherClock?.atMs, sample.id)
            assertEquals(sample.air, result.airClock?.atMs, sample.id)
            assertTrue(result.rows.size <= 2)
            when (sample.id) {
                "06" -> {
                    assertEquals("compatibility", result.owner)
                    assertEquals("airkorea", result.supportingFacts.first { it.topic == "aqi" }.scale)
                }
                "32" -> {
                    assertEquals("kma:local:1:1", result.rows.first().id)
                    assertEquals("warnings", result.rows.first().action)
                    val lead = result.supportingFacts.single { it.id == result.rows.first().id }
                    assertEquals(1, lead.kmaWeather)
                    assertEquals(1, lead.kmaLevel)
                    assertEquals(null, result.rows.first().untilMs)
                    assertEquals(sample.weather + 3 * ForecastSelector.HOUR_MS, result.rows.first().eligibleUntilMs)
                    assertEquals(0, result.additionalWarningCount)
                }
                "10" -> {
                    assertEquals("rain", result.rows.firstOrNull()?.topic, sample.id)
                    assertEquals("heat_feels", result.rows.lastOrNull()?.topic, sample.id)
                    assertEquals("observation", result.rows.lastOrNull()?.kind, sample.id)
                    val gust = result.supportingFacts.single { it.topic == "wind_gust" && it.atMs == 1797217200000L }
                    assertEquals("gust", gust.kind)
                    assertEquals(10.82, gust.canonicalValue)
                    val comparison = result.supportingFacts.single { it.id == "yesterday:${sample.weather}" }
                    assertEquals(19.6, comparison.lowC)
                    assertEquals(6.7, comparison.highC)
                }
                "47" -> {
                    assertEquals("rain", result.rows.firstOrNull()?.topic, sample.id)
                    assertEquals("range", result.rows.lastOrNull()?.kind, sample.id)
                    assertEquals(10.0, result.rows.lastOrNull()?.canonicalValue, sample.id)
                }
                "34", "W1" -> {
                    assertEquals("air", result.rows.firstOrNull()?.action, sample.id)
                    assertEquals(if (sample.id == "34") 122.0 else 112.0, result.rows.firstOrNull()?.canonicalValue)
                }
                "40" -> {
                    assertEquals("uv", result.rows.firstOrNull()?.topic)
                    assertEquals("window", result.rows.firstOrNull()?.kind)
                    assertEquals(7.0, result.rows.firstOrNull()?.canonicalValue)
                }
                else -> error("Unexpected smoke case")
            }
            assertTrue(evidence.input(scope.copy(generation = "different"), sample.now).facts.isEmpty())
            val expiry = sample.air + 8 * ForecastSelector.HOUR_MS
            val later = ForecastSelector.select(scope, evidence.input(scope, expiry), expiry)
            assertNull(later.airClock)
            assertTrue(later.rows.none { it.kind == "observation" && it.topic == "aqi" })
            assertEquals(1, calls)
        }
    }
}
