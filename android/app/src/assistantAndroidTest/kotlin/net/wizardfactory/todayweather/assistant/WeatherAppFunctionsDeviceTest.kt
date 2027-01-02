package net.wizardfactory.todayweather.assistant

import android.os.Build
import androidx.appfunctions.AppFunctionData
import androidx.appfunctions.AppFunctionManager
import androidx.appfunctions.AppFunctionSearchSpec
import androidx.appfunctions.metadata.AppFunctionObjectTypeMetadata
import androidx.appfunctions.ExecuteAppFunctionRequest
import androidx.appfunctions.ExecuteAppFunctionResponse
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Instant
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import net.wizardfactory.todayweather.TodayWeatherApp
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.domain.assistant.AssistantPlace
import net.wizardfactory.todayweather.core.domain.assistant.AssistantRead
import net.wizardfactory.todayweather.core.domain.assistant.AssistantTime
import net.wizardfactory.todayweather.core.domain.assistant.AssistantUnits
import net.wizardfactory.todayweather.core.domain.assistant.ReadOperation
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.AppStateStore
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.PushPlace
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WeatherAppFunctionsDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test
    fun generatedRegisteredFunctionsExecuteThroughFramework() = runBlocking {
        assertTrue(Build.VERSION.SDK_INT >= 36)
        val context = instrumentation.targetContext
        val manager = checkNotNull(AppFunctionManager.getInstance(context)) { "AppFunctions unsupported on this image" }
        val conditions = mapOf(
            "resolve_location" to "ok", "get_weather" to "unavailable", "get_precipitation" to "unavailable",
            "get_air_quality" to "unavailable", "get_activity_advice" to "unavailable", "compare_locations" to "unavailable",
        )
        val search = AppFunctionSearchSpec(packageNames = setOf(context.packageName))
        val indexed = withTimeout(30_000) {
            var matches = manager.searchAppFunctions(search)
            while (matches.size < conditions.size) {
                delay(300)
                matches = manager.searchAppFunctions(search)
            }
            matches.associateBy { it.id.substringAfterLast('#') }
        }
        assertEquals(conditions.keys, indexed.keys)
        val newYork = FunctionPlace(name = "New\u2028York")
        val privateAlias = FunctionPlace(name = "우리\u00a0집")
        val calls = conditions.entries.map { Triple(it.key, it.value, FunctionPlace(name = "Seoul")) } + listOf(
            Triple("resolve_location", "permission_required", FunctionPlace(device = "current")),
            Triple("resolve_location", "ok", newYork),
            Triple("resolve_location", "needs_location", privateAlias),
        )
        for ((operation, expected, place) in calls) {
            val metadata = indexed.getValue(operation)
            fun <T : Any> input(type: Class<T>, value: T): AppFunctionData {
                val definition = metadata.components.dataTypes.getValue(type.name) as AppFunctionObjectTypeMetadata
                return AppFunctionData.serialize(definition, metadata.components, value, type)
            }
            val parameters = AppFunctionData.Builder(metadata.parameters, metadata.components).setString("language", "ko")
            val placeData = input(FunctionPlace::class.java, place)
            if (operation != "resolve_location") parameters.setAppFunctionData("time", input(FunctionTime::class.java, FunctionTime("now")))
            if (operation == "compare_locations") {
                parameters.setAppFunctionDataList("places", listOf(placeData, input(FunctionPlace::class.java, FunctionPlace(name = "New York"))))
                    .setString("criterion", "temperature").setString("direction", "lower")
            } else parameters.setAppFunctionData("place", placeData)
            when (operation) {
                "get_weather" -> parameters.setString("view", "briefing")
                "get_air_quality" -> parameters.setString("pollutant", "pm25")
                "get_activity_advice" -> parameters.setString("activity", "umbrella")
            }
            val request = ExecuteAppFunctionRequest(context.packageName, metadata.id, parameters.build())
            val response = withTimeout(15_000) { manager.executeAppFunction(request) }
            assertTrue("$operation: $response", response is ExecuteAppFunctionResponse.Success)
            val data = (response as ExecuteAppFunctionResponse.Success).returnValue
                .getAppFunctionData(ExecuteAppFunctionResponse.Success.PROPERTY_RETURN_VALUE)
            assertNotNull(operation, data)
            assertEquals(operation, expected, checkNotNull(data).getString("status"))
            if (place.device == "current") {
                assertNull(data.getString("detailUrl"))
                assertTrue(data.getAppFunctionDataList("sites").orEmpty().isEmpty())
                assertNotNull(data.getParcelable("privatePreview", android.app.PendingIntent::class.java))
            }
            if (place == privateAlias) {
                assertEquals("unknown_name", data.getAppFunctionDataList("gaps").orEmpty().single().getString("reason"))
                assertTrue(data.getAppFunctionDataList("sites").orEmpty().isEmpty())
                assertTrue(data.getAppFunctionDataList("choices").orEmpty().isEmpty())
                assertNull(data.getString("detailUrl"))
                assertNull(data.getParcelable("privatePreview", android.app.PendingIntent::class.java))
            }
            if (operation == "resolve_location" && expected == "ok") {
                val slug = if (place == newYork) "new-york" else "seoul"
                assertEquals("https://link.todayweather.ai/place/$slug", data.getString("detailUrl"))
                if (place == newYork) {
                    assertEquals("뉴욕", data.getAppFunctionDataList("sites").orEmpty().single().getString("label"))
                }
            }
        }
    }

    @Test
    fun savedAddressesAndCoordinatesStayLocalBeforeAppRequestsAGrant() = runBlocking {
        val app = instrumentation.targetContext.applicationContext as TodayWeatherApp
        val vectors = Json.parseToJsonElement(instrumentation.context.assets.open("public-lookup-privacy.json")
            .bufferedReader().use { it.readText() }).jsonObject
        val store = AppStateStore.get(app)
        val previous = store.data.first()
        val places = vectors.getValue("savedPlaces").jsonArray.map { row ->
            val saved = row.jsonObject
            Place(currentPosition = saved["currentPosition"]?.jsonPrimitive?.booleanOrNull == true, disable = false,
                name = saved["name"]?.jsonPrimitive?.contentOrNull, address = saved["address"]?.jsonPrimitive?.contentOrNull,
                country = "KR", location = Location(37.5, 127.0))
        }
        store.updateData { it.copy(places = places) }
        try {
            var grants = 0
            val runtime = AndroidAssistant(app, HttpGet { _, _ -> error("No weather read expected") },
                nativePlaceAccess = AndroidNativePlaceAccess("https://places.test.invalid", {
                    grants++
                    null
                }, { true }))
            for (group in listOf("saved", "aliases", "coordinates", "public")) {
                for (row in vectors.getValue(group).jsonArray) {
                    val fields = row.jsonObject
                    val place = AssistantPlace(name = fields["name"]?.jsonPrimitive?.contentOrNull,
                        locality = fields["locality"]?.jsonPrimitive?.contentOrNull)
                    val before = grants
                    runtime.engine.read(AssistantRead(ReadOperation.LOCATION, "en", listOf(place), units = runtime.units(null)))
                    assertEquals(row.toString(), if (group == "public") 1 else 0, grants - before)
                }
            }
        } finally {
            store.updateData { it.copy(places = previous.places) }
        }
    }

    @Test
    fun fixtureReadsUseOneExchangeAndPrivateRevocationDropsResult() = runBlocking {
        val app = instrumentation.targetContext.applicationContext as TodayWeatherApp
        val fixture = instrumentation.context.assets.open("weather-wire.json").bufferedReader().use { it.readText() }
        val korea = (Json.parseToJsonElement(fixture) as JsonObject).getValue("korea").toString()
        var count = 0
        val runtime = AndroidAssistant(app, HttpGet { url, headers ->
            assertTrue(url.startsWith("https://push.test.invalid/weather/v000903/coord/"))
            assertEquals("no-store", headers["Cache-Control"])
            count++
            korea
        }, setOf("KMA", "airkorea"), clock = { Instant.parse("2026-12-31T04:05:00Z") })
        val request = AssistantRead(ReadOperation.AIR, "ko", listOf(AssistantPlace(device = "saved")), AssistantTime("now"),
            "pm25", units = AssistantUnits("C", "m/s", "mm", "airkorea"))
        val chosen = Place(currentPosition = false, disable = false, name = "Synthetic saved row", country = "KR", location = Location(37.5, 127.0))
        val result = runtime.privateRead(request, chosen) { true }
        assertEquals(1, count)
        assertEquals(0.0, result.facts.first { it.metric == "pm25" }.value)
        assertNull(result.detailUrl)
        assertTrue(result.sites.none { it.label == chosen.name })
        assertEquals("permission_required", runtime.privateRead(request, chosen) { false }.status)
        assertEquals(1, count)
        var checks = 0
        assertEquals("permission_required", runtime.privateRead(request, chosen) { ++checks <= 2 }.status)
        assertEquals(2, count)
        val identity = SavedPreviewChoice("saved-id", chosen)
        val other = chosen.copy(name = "Other row")
        val original = AppState(places = listOf(chosen, other), pushPlaces = listOf(PushPlace("saved-id", ""), PushPlace("other-id", "")))
        assertEquals(chosen, identity.resolve(original))
        assertEquals(chosen, identity.resolve(original.copy(places = original.places.reversed(), pushPlaces = original.pushPlaces?.reversed())))
        assertNull(identity.resolve(original.copy(places = listOf(other, chosen))))
        assertNull(identity.resolve(original.copy(pushPlaces = listOf(PushPlace("replaced-id", ""), PushPlace("other-id", "")))))
    }
}
