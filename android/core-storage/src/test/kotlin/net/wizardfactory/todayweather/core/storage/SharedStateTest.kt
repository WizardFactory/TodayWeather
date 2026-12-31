package net.wizardfactory.todayweather.core.storage

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Unit choices with the device locale (#2613) and notification identities (#3488) share one saved state. */
class SharedStateTest {
    private val seoul = Place(false, false, "서울", "대한민국 서울특별시", "KR", Location(37.567, 126.978))
    private val shared = AppState(places = listOf(Place.currentPositionPlaceholder(), seoul), placeIndex = 1,
        units = UnitSettings.defaults("CA"), explicitUnitKeys = emptySet(), deviceLocaleTag = "fr-CA")
        .withUnitChoice("windSpeedUnit", "km/h").restorePushPlaces().bindPushSlot(1)!!.first.copy(pendingPushDeletes = setOf(7))

    private fun saved(state: AppState): String = ByteArrayOutputStream().also { runBlocking { AppStateSerializer.writeTo(state, it) } }.toString("UTF-8")
    private fun read(text: String): AppState = runBlocking { AppStateSerializer.readFrom(ByteArrayInputStream(text.toByteArray())) }
    private fun without(vararg keys: String): AppState = read(JsonObject(Json.parseToJsonElement(saved(shared)).jsonObject - keys.toSet()).toString())

    @Test fun bothSurviveARestartAndANewRegionChangesOnlyAutomaticUnits() {
        assertEquals(shared, read(saved(shared)))
        val moved = shared.withDeviceUnitDefaults("US")
        assertEquals(listOf("F", "km/h"), listOf(moved.units.temperatureUnit, moved.units.windSpeedUnit))
        assertEquals(shared.pushPlaces, moved.pushPlaces)
        assertEquals(setOf(7), moved.pendingPushDeletes)
        assertEquals("fr-CA", moved.deviceLocaleTag)
    }

    @Test fun aStateSavedWithOnlyOneOfThemLoads() {
        val unitsOnly = without("pushPlaces", "pendingPushDeletes")
        assertEquals(shared.copy(pushPlaces = null, pendingPushDeletes = emptySet()), unitsOnly)
        assertEquals(2, unitsOnly.restorePushPlaces().pushPlaces?.size)

        val identitiesOnly = without("explicitUnitKeys", "deviceLocaleTag")
        assertNull(identitiesOnly.explicitUnitKeys)
        assertEquals(shared.pushPlaces, identitiesOnly.pushPlaces)
        // An older save does not name its chosen units, so a region change leaves every value.
        assertEquals(identitiesOnly, identitiesOnly.withDeviceUnitDefaults("US"))
    }
}
