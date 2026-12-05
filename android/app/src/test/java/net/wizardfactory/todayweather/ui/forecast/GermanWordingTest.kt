package net.wizardfactory.todayweather.ui.forecast

import android.content.Context
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.util.TimeZone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.cityRecord
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.air.AirPage
import net.wizardfactory.todayweather.core.domain.air.AirScope
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.PageUnits
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * NATIVE-L10N-DE-01 (#2613): the German tab and section titles say what they show, and every card title that uses them
 * stays on one line in the narrowest window at the largest text the fit tests cover. A card title has the window's width
 * less the card's 5 dp side paddings ([Card]).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "de-rDE-xhdpi")
class GermanWordingTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val corpus = File(File(System.getProperty("tw.projectDir")!!), "../core-domain/src/test/resources/corpus")

    @Test
    fun theGermanTitlesSayWhatTheyShow() {
        assertEquals("Orte", context.getString(R.string.LOC_SAVED_LOCATIONS))
        assertEquals("Wetterdetails", context.getString(R.string.LOC_DETAIL_WEATHER))
        assertEquals("Luftqualität stündlich", context.getString(R.string.LOC_HOURLY_AQI_FORECAST))
        assertEquals("Luftqualität täglich", context.getString(R.string.LOC_DAILY_AQI_FORECAST))
    }

    @Test @Config(qualifiers = "+w320dp-h480dp-port", fontScale = 1.3f)
    fun cardTitlesKeepOneLineInTheSmallWindowWithLargeText() = oneLine()

    @Test @Config(qualifiers = "+w360dp-h640dp-port", fontScale = 1.3f)
    fun cardTitlesKeepOneLineOnAPhoneWithLargeText() = oneLine()

    /** The card titles as the Hourly, Daily and Air pages build them for Seoul. */
    private fun titles(): List<String> {
        val texts = forecastTexts(context)
        val raw = Json.parseToJsonElement(File(corpus, "inputs/kma-seoul.json").readText()).jsonObject
        val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))
        fun city(): JsonObject = cityRecord(seoul, WeatherEntry(WeatherRepository.merge(null, WeatherConverter.convert(raw)!!), 0))
        val metrics = ChartMetrics(320.0, 480.0)
        val units = PageUnits("C", "m/s", "hPa", "km", "mm", "airkorea")
        fun page(type: ForecastType) = ForecastPage(ForecastScope(type, metrics, fahrenheit = false, photoTheme = false,
            YesterdayText("", "%s"), expandShortChart = false).also { it.open(city(), 1, hasPush = false) }, units, texts)
        val hourly = page(ForecastType.SHORT)
        val daily = page(ForecastType.MID)
        val air = AirPage(AirScope(metrics, "airkorea", TimeZone.getTimeZone("Asia/Seoul")).also { it.open(city(), "aqi", 1, false) }, texts)
        return listOfNotNull(hourly.hourlyAqiTitle, hourly.detailWeatherTitle, daily.dailyAqi?.title, daily.detailWeatherTitle,
            air.chartTitle, air.dailyTitle)
    }

    private fun oneLine() {
        val density = Density(context)
        val width = context.resources.configuration.screenWidthDp - 2 * 5
        val measurer = TextMeasurer(createFontFamilyResolver(context), density, LayoutDirection.Ltr)
        val titles = titles()
        assertEquals("the six card titles", 6, titles.size)
        for (title in titles) {
            val layout = measurer.measure(title, plain(15.sp, Color.Black),
                constraints = Constraints(maxWidth = (width * density.density).toInt()))
            assertTrue("'$title' takes ${layout.lineCount} lines in $width dp at ${density.fontScale}x",
                layout.lineCount == 1 && !layout.hasVisualOverflow)
        }
    }
}
