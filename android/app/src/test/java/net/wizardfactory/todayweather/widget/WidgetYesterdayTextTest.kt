package net.wizardfactory.todayweather.widget

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.DeviceWeatherFormats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** AND-NUM-03 (#2613): a comma-locale widget writes the yesterday difference with the comma, as its temperature. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "de-rDE")
class WidgetYesterdayTextTest {
    @Test fun yesterdayDifferenceUsesTheLocaleDecimalSeparator() {
        val context: Context = ApplicationProvider.getApplicationContext()
        val formats = DeviceWeatherFormats(listOf("de-DE"))
        val input = Json.parseToJsonElement("""{"currentWeather":{"t1h":3.3,"yesterday":{"t1h":5.6}}}""").jsonObject
        val readings = WidgetReadings(input, "C", widgetYesterdayText(context, formats), formats)
        assertEquals("3,3°C", readings.degrees)
        assertTrue(readings.comparison, "-2,3" in readings.comparison)
        assertFalse(readings.comparison, "2.3" in readings.comparison)
    }
}
