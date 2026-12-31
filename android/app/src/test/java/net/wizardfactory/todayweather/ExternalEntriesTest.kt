package net.wizardfactory.todayweather

import net.wizardfactory.todayweather.core.data.PushEntry
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.closeStart
import net.wizardfactory.todayweather.widget.Kind
import net.wizardfactory.todayweather.widget.WidgetTarget
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExternalEntriesTest {
    private fun push(id: String) = checkNotNull(PushEntry.parse(mapOf("cityIndex" to "3"), null, null, id))

    @Test fun onboardingRejectsNonPlaceLinksBeforeTheyCanReplaceHeldEntries() {
        val migrated = AppState()
        val targets = listOf(ExternalTarget.Push(push("held")),
            ExternalTarget.Widget(WidgetTarget("saved", Kind.FORECAST, WeatherView.DAILY, null)))
        val validPlace = DeepLinkTarget.Coordinate(35.87, 128.60, "Daegu", WeatherView.HOURLY, null)
        for (target in targets) {
            val entries = ExternalEntries()
            entries.submit(target)
            val held = entries.entries.value
            entries.submitPublic(DeepLinkTarget.NationWeather, migrated)
            entries.submitPublic(DeepLinkTarget.Open(null), migrated)
            assertEquals(held, entries.entries.value)
            entries.submitPublic(validPlace, migrated)
            assertEquals(ExternalTarget.Public(validPlace), entries.entries.value?.target)
            entries.submitPublic(DeepLinkTarget.NationWeather, migrated.closeStart())
            assertEquals(ExternalTarget.Public(DeepLinkTarget.NationWeather), entries.entries.value?.target)
        }
    }

    @Test fun onlyTheAcceptedReceiptRemainsConsumedAfterTheActionIsTaken() {
        val entries = ExternalEntries()
        val stale = push("stale")
        val unrelated = push("unrelated")
        entries.submit(ExternalTarget.Push(stale))
        val action = checkNotNull(entries.entries.value)
        entries.consume(action)
        assertTrue(entries.wasAccepted(stale.receipt))
        assertFalse(entries.wasAccepted(unrelated.receipt))
        entries.submit(ExternalTarget.Push(stale))
        assertEquals(null, entries.entries.value)
    }
}
