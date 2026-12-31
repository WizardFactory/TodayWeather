package net.wizardfactory.todayweather.widget

import android.app.Activity
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextClock
import android.widget.TextView
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.core.view.descendants
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.GlanceRemoteViews
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Exercise Glance's translated product layout with the exact space a launcher assigns. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-xhdpi")
@OptIn(ExperimentalGlanceRemoteViewsApi::class)
class WidgetLayoutTest {
    private lateinit var activity: ActivityController<Activity>
    private val context: Context get() = activity.get()

    @Before fun openHostWindow() {
        activity = Robolectric.buildActivity(Activity::class.java).setup()
    }

    @After fun closeHostWindow() = activity.close()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val readings by lazy {
        val body = File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()
        WidgetReadings(WeatherConverter.convert(Json.parseToJsonElement(body))!!, "C",
            YesterdayText(context.getString(R.string.LOC_SAME_AS_YESTERDAY), context.getString(R.string.LOC_THAN_YESTERDAY)))
    }
    private val display get() = Display("current", "회현동", readings = readings, updated = "11. 8. 오전 9:00", shortTime = "09:07", timeZoneId = java.util.TimeZone.getDefault().id)

    @Test fun frenchTemperaturesPreserveTheDecimalInCurrentHourlyAndDailyReadings() {
        val weather = Json.parseToJsonElement("""
            {"currentWeather":{"date":"20260416","time":9,"t1h":19.5},
             "timeTable":[{"date":"20260416","time":10,"t3h":19.5}],
             "dayChart":[{"values":[{"date":"20260416","fromToday":0,"tmn":7.5,"tmx":19.5}]}]}
        """).jsonObject
        val french = WidgetReadings(weather, "C", YesterdayText("", ""), DeviceWeatherFormats(listOf("fr-CA")))
        assertEquals("19,5°C", french.degrees)
        assertEquals("19,5°C", french.current)
        assertEquals("19,5°", french.compact)
        assertEquals("19,5°", french.hours.single().value)
        assertEquals("7,5 / 19,5°", french.days.single().value)
    }

    // #3487: each tap target and the tap it starts, decoded as the app decodes it.
    private fun AppWidgetHostView.taps(): Set<WidgetTarget?> = descendants.filter { it.isClickable }.map { view ->
        assertTrue(view.performClick())
        shadowOf(Looper.getMainLooper()).idle()
        shadowOf(activity.get().application).nextStartedActivity?.let(WidgetOptions::entry)
    }.toSet()

    private fun target(kind: Kind, view: WeatherView?, metric: String? = null, key: String? = display.placeKey) = WidgetTarget(key, kind, view, metric)

    @Test fun forecastWidgetsOpenTheirConfiguredModeAtTheShownPlaceAlsoBeforeTheWeatherIsCached() {
        for (daily in listOf(true, false)) {
            val view = if (daily) WeatherView.DAILY else WeatherView.HOURLY
            for ((w, h) in listOf(245 to 150, 300 to 270, 100 to 100, 245 to 80)) {
                val taps = render("tap-forecast-${view.wire}-$w-$h", Kind.FORECAST, display.copy(daily = daily), w, h).taps()
                assertEquals("forecast ${view.wire} $w×$h", setOf(target(Kind.FORECAST, view)), taps)
            }
            // The widget's own projection without a cached reading keeps its configured mode (GEM-5).
            val waiting = waitingDisplay(WidgetOptions(display.placeKey, daily = daily), display.placeKey!!, display.title)
            assertEquals(daily, waiting.daily)
            assertEquals(setOf(target(Kind.FORECAST, view)), render("tap-forecast-uncached-${view.wire}", Kind.FORECAST, waiting, 245, 150).taps())
        }
    }

    @Test fun aClockOpensAForecastOnlyWhereItsRowShowsAndItsSecondRowOpensTheOtherMode() {
        assertEquals(setOf(target(Kind.CLOCK, WeatherView.DAILY)),
            render("tap-clock-daily", Kind.CLOCK, display.copy(daily = true), 245, 150).taps())
        assertEquals(setOf(target(Kind.CLOCK, WeatherView.HOURLY), target(Kind.CLOCK, WeatherView.DAILY)),
            render("tap-clock-two-rows", Kind.CLOCK, display, 300, 270).taps())
        assertEquals(setOf(target(Kind.CLOCK, WeatherView.DAILY), target(Kind.CLOCK, WeatherView.HOURLY)),
            render("tap-clock-two-rows-daily", Kind.CLOCK, display.copy(daily = true), 245, 270).taps())
        for ((w, h) in listOf(200 to 150, 245 to 80, 100 to 100)) {
            assertEquals("clock without a forecast $w×$h", setOf(target(Kind.CLOCK, null)),
                render("tap-clock-plain-$w-$h", Kind.CLOCK, display, w, h).taps())
        }
        val waiting = Display(display.placeKey, display.title, message = R.string.widget_display_no_weather)
        assertEquals(setOf(target(Kind.CLOCK, null)), render("tap-clock-uncached", Kind.CLOCK, waiting, 245, 150).taps())
    }

    @Test fun theAirPanelOpensTheOverviewAndEachShownPollutantOpensItself() {
        val wide = listOf("pm25", "pm10", "o3").filter { readings.pollutant(it) != null }
        assertTrue("the fixture shows pollutants", wide.size >= 2)
        assertEquals(setOf(target(Kind.AIR, WeatherView.AIR)) + wide.map { target(Kind.AIR, WeatherView.AIR, it) },
            render("tap-air-wide", Kind.AIR, display, 260, 180).taps())
        val stacked = listOf("pm10", "pm25").filter { readings.pollutant(it) != null }
        assertEquals(setOf(target(Kind.AIR, WeatherView.AIR)) + stacked.map { target(Kind.AIR, WeatherView.AIR, it) },
            render("tap-air-stacked", Kind.AIR, display, 172, 200).taps())
        assertEquals(setOf(target(Kind.AIR, WeatherView.AIR)), render("tap-air-strip", Kind.AIR, display, 245, 50).taps())
        val waiting = Display(display.placeKey, display.title, message = R.string.widget_display_no_weather)
        assertEquals(setOf(target(Kind.AIR, WeatherView.AIR)), render("tap-air-uncached", Kind.AIR, waiting, 245, 150).taps())
    }

    @Test fun currentSetupAndExpiredWidgetsKeepThePlainOpen() {
        assertEquals(setOf(target(Kind.CURRENT, null)), render("tap-current", Kind.CURRENT, display, 172, 160).taps())
        val expired = Display(display.placeKey, message = R.string.widget_display_expired)
        for (kind in Kind.entries) {
            assertEquals(setOf(target(kind, null)), render("tap-expired-$kind", kind, expired, 172, 224).taps())
            // A deleted pinned place keeps its key, so the tap offers the saved places; a following widget has none.
            assertEquals(setOf(target(kind, null, key = "gone")),
                render("tap-no-place-$kind", kind, missingDisplay(WidgetOptions("gone")), 172, 224).taps())
            assertEquals(setOf(target(kind, null, key = null)),
                render("tap-no-selection-$kind", kind, missingDisplay(WidgetOptions(null)), 172, 224).taps())
        }
    }

    @Test fun automaticHeaderShowsWhenTheCachedWeatherWasUpdated() {
        val host = render("auto-update-time", Kind.CURRENT, display, 172, 160)
        assertTrue("visible update time must describe the cache",
            host.labels().any { it.text.toString() == "09:07 기준" })
    }

    @Test fun manualButtonAppearsForCachedAndMissingReadingsButNeverOnExpiredOrMissingPlaces() {
        val manual = display.copy(manualRefresh = true)
        for (kind in Kind.entries) {
            val host = render("manual-$kind", kind, manual, 172, 200)
            assertEquals(1, host.refreshIcons().size)
        }
        val empty = manual.copy(readings = null, shortTime = "", updated = "", message = R.string.widget_display_no_weather)
        val emptyHost = render("manual-empty", Kind.CURRENT, empty, 172, 200)
        assertEquals(1, emptyHost.refreshIcons().size)
        assertTrue(emptyHost.labels().any { it.text.toString() == "새로고침" })
        assertTrue(emptyHost.labels().none { it.text.contains("기준") })
        for (message in listOf(R.string.widget_display_no_place, R.string.widget_display_expired)) {
            val host = render("manual-unavailable-$message", Kind.CURRENT, empty.copy(message = message), 172, 200)
            assertTrue(host.refreshIcons().isEmpty())
        }
        assertTrue(render("automatic", Kind.CURRENT, display, 172, 200).refreshIcons().isEmpty())
    }

    @Test fun manualControlRemainsVisibleAtMinimumAndOneRowSizes() {
        for ((kind, width) in listOf(Kind.CURRENT to 48, Kind.CURRENT to 130, Kind.FORECAST to 245,
            Kind.AIR to 245, Kind.CLOCK to 245)) {
            val host = render("manual-strip-$kind-$width", kind, display.copy(manualRefresh = true), width, 50)
            val icon = host.refreshIcons().single()
            assertTrue("refresh icon must be visible", !host.boundsOf(icon).isEmpty)
        }
    }

    @Test fun currentAndAirShowReadingsBetweenLocationAndTimestamp() {
        val current = render("current", Kind.CURRENT, display, 172, 160)
        assertTrue(current.labels().any { it.text.toString() == readings.degrees })
        val air = render("air", Kind.AIR, display, 260, 180)
        for (label in listOf("PM10", "PM2.5", "O₃")) assertTrue(label, air.labels().any { it.text.toString() == label })
    }

    @Test fun clockIncludesLiveClockAndForecast() {
        val clock = render("clock", Kind.CLOCK, display, 360, 224)
        val face = clock.findViewById<TextClock>(R.id.widget_clock_time)
        assertTrue("attached clock should show a time, got '${face.text}'", Regex("\\d{1,2}:\\d{2}").containsMatchIn(face.text))
        assertEquals("clock time wraps: '${face.text}'", 1, face.layout.lineCount)
        val available = face.width - face.compoundPaddingLeft - face.compoundPaddingRight
        assertTrue("clock time exceeds its width: '${face.text}'", face.layout.getLineWidth(0) <= available + 1f)
        assertTrue(clock.labels().any { it.text.toString() == readings.hours.first().label })
    }

    @Test fun forecastLabelsAndIconsRemainLegibleAtLauncherSizes() {
        for (style in WidgetStyle.entries) {
            for (kind in listOf(Kind.CLOCK, Kind.FORECAST)) {
                val host = render("legibility-$style-$kind", kind, display.copy(style = style), 360, 200)
                val first = readings.hours.first()
                val time = host.labels().single { it.text.toString() == first.label }
                val expected = android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, 16f, context.resources.displayMetrics)
                assertEquals("forecast hour size in $kind", expected, time.textSize, 0.5f)
                val icon = host.descendants.first { it.contentDescription == first.icon && it.width == dp(if (kind == Kind.CLOCK) 31 else 38) }
                assertEquals("square forecast icon", icon.width, icon.height)
            }
            for ((width, height) in listOf(245 to 50, 245 to 100, 245 to 150, 300 to 150, 172 to 180, 300 to 180, 245 to 270)) {
                for (kind in listOf(Kind.CLOCK, Kind.FORECAST)) {
                    for (daily in listOf(false, true)) {
                        render("fit-$kind-$style-$width-$height-$daily", kind,
                            display.copy(style = style, daily = daily, manualRefresh = true), width, height)
                    }
                }
            }
        }
    }

    @Test fun forecastUsesFiveColumnsWhenWideAndTwoWhenNarrow() {
        for ((width, count) in listOf(360 to 5, 172 to 2)) {
            val host = render("forecast-hourly-$width", Kind.FORECAST, display, width, 224)
            val labels = host.labels().map { it.text.toString() }
            assertEquals(readings.hours.take(count).map { it.label }, labels.filter { Regex("[0-9]{2}:00").matches(it) })
            val day = render("forecast-daily-$width", Kind.FORECAST, display.copy(daily = true), width, 224)
            val dayLabels = day.labels().map { it.text.toString() }
            for (cell in readings.days.filter { it.offset != -1 }.take(count)) {
                assertTrue("high ${cell.value} at $width", cell.value.substringAfter(" / ") in dayLabels)
                assertTrue("low ${cell.value} at $width", cell.value.substringBefore(" / ") + "°" in dayLabels)
            }
        }
    }

    @Test
    @Config(qualifiers = "ko-rKR-420dpi")
    fun koreanForecastShowsAllFourCompleteHourLabelsAtTheDefaultLauncherSize() {
        val tags = listOf("ko-KR")
        val localized = AppLocale.wrap(context, tags)
        val hourly = hourlyFixture(tags)
        val summary = display.copy(title = "서울", readings = hourly)
        // The 768 × 458 px launcher card selects the 245 × 150 dp Glance layout.
        val host = render("ko-kr-hourly-forecast", Kind.FORECAST, summary, 293, 174,
            localized, DpSize(245.dp, 150.dp))
        val expected = listOf("오전 3시", "오전 6시", "오전 9시", "오후 12시")
        for (text in expected) assertCompleteHour(host.labels().single { it.text.toString() == text })
        assertEquals(expected, hourly.hours.take(4).map { it.label })
    }

    @Test
    @Config(qualifiers = "ko-rKR-420dpi")
    fun localizedHourlyForecastKeepsNaturalCompleteLabelsAtDefaultAndLargeText() {
        val expectedNoon = mapOf("ko-KR" to "오후 12시", "en-US" to "12 PM", "ja-JP" to "12時", "fr-FR" to "12 h",
            "es-ES" to "12", "de-DE" to "12 Uhr", "pt-BR" to "12")
        for ((tag, noon) in expectedNoon) {
            val tags = listOf(tag)
            val hourly = hourlyFixture(tags)
            val expected = hourly.hours.take(4).map { it.label }
            assertEquals("$tag native default hour convention", noon, expected.last().replace('\u202f', ' ').replace('\u00a0', ' '))
            for (scale in listOf(1f, 1.3f)) {
                val config = Configuration(context.resources.configuration).apply { fontScale = scale }
                val localized = AppLocale.wrap(context.createConfigurationContext(config), tags)
                val host = render("localized-hourly-$tag-$scale", Kind.FORECAST,
                    display.copy(title = "Seoul", readings = hourly), 293, 174, localized, DpSize(245.dp, 150.dp))
                val hours = host.labels().filter { it.text.toString() in expected }
                val seen = hours.map { it.text.toString() }
                assertEquals("$tag $scale keeps consecutive forecast hours", expected.take(seen.size), seen)
                if (scale == 1f) assertEquals("$tag default size keeps four hours", expected, seen)
                else assertTrue("$tag large text keeps a forecast row", hours.size >= 2)
                hours.forEach(::assertCompleteHour)
            }
        }
    }

    private fun assertCompleteHour(view: TextView) {
        val text = view.text
        val layout = view.layout
        assertEquals("$text is on one line", 1, layout.lineCount)
        assertEquals("$text has no drawn ellipsis", 0, layout.getEllipsisCount(0))
        assertEquals("$text reaches the last character", text.length, layout.getLineEnd(0))
        val visible = Rect()
        assertTrue("$text has a visible text line", view.getLocalVisibleRect(visible))
        val drawn = Rect(
            view.compoundPaddingLeft + floor(layout.getLineLeft(0)).toInt(),
            view.totalPaddingTop,
            view.compoundPaddingLeft + ceil(layout.getLineRight(0)).toInt(),
            view.totalPaddingTop + layout.height,
        )
        assertTrue("$text fits its column: visible=$visible drawn=$drawn", visible.contains(drawn))
    }

    private fun hourlyFixture(tags: List<String>): WidgetReadings {
        val weather = Json.parseToJsonElement("""{
            "currentWeather":{"date":"20261205","time":0,"t1h":3.3},
            "timeTable":[
                {"date":"20261205","time":3,"t3h":3},
                {"date":"20261205","time":6,"t3h":2},
                {"date":"20261205","time":9,"t3h":4},
                {"date":"20261205","time":12,"t3h":8},
                {"date":"20261205","time":15,"t3h":9}
            ]}
        """).jsonObject
        return WidgetReadings(weather, "C", YesterdayText("", ""), DeviceWeatherFormats(tags))
    }

    @Test fun frenchForecastShowsTheFirstTwoDayLabelsAndRangesTogetherAtLargeText() {
        val french = listOf("fr-FR")
        val body = File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()
        val weather = WidgetReadings(WeatherConverter.convert(Json.parseToJsonElement(body))!!, "C",
            YesterdayText("", ""), DeviceWeatherFormats(french))
        val expectedRanges = weather.days.filter { it.offset in 0..1 }.map { it.value.replace(" / ", "/") }
        val daily = display.copy(title = "Séoul", daily = true, readings = weather, shortTime = "06:21")
        for (fontScale in listOf(1.3f, 1f)) {
            val config = Configuration(context.resources.configuration).apply { this.fontScale = fontScale }
            val localized = AppLocale.wrap(context.createConfigurationContext(config), french)
            // The launcher gives the panel 319×150 dp and selects Glance's 300×150 dp layout.
            val host = render("fr-fr-daily-forecast-$fontScale", Kind.FORECAST, daily, 319, 150,
                localized, DpSize(300.dp, 150.dp))
            val labels = host.labels()
            val dates = listOf("Aujourd’hui", "Demain").map { label -> labels.single { it.text.toString() == label } }
            val ranges = expectedRanges.map { value -> labels.first { it.text.toString() == value } }
            for ((date, range) in dates.zip(ranges)) {
                for (label in listOf(date, range)) {
                    val layout = label.layout
                    val visible = Rect()
                    val drawn = Rect(
                        label.compoundPaddingLeft + floor((0 until layout.lineCount).minOf(layout::getLineLeft)).toInt(),
                        label.totalPaddingTop,
                        label.compoundPaddingLeft + ceil((0 until layout.lineCount).maxOf(layout::getLineRight)).toInt(),
                        label.totalPaddingTop + layout.height,
                    )
                    assertTrue("'${label.text}' is clipped by its ancestors: drawn=$drawn visible=$visible",
                        label.getLocalVisibleRect(visible) && visible.contains(drawn))
                }
                if (fontScale > 1f) assertEquals("keep the compact large-text date on one line", 1, date.layout.lineCount)
                val dateBounds = host.boundsOf(date)
                val rangeBounds = host.boundsOf(range)
                assertTrue("${range.text} must stay below ${date.text}", rangeBounds.top > dateBounds.bottom)
                assertTrue("align the date and temperature in the same column", dateBounds.intersects(
                    rangeBounds.left, dateBounds.top, rangeBounds.right, dateBounds.bottom))
            }
            if (fontScale == 1f) assertEquals("default text still shows five days", 5,
                labels.count { Regex("[-–0-9,]+/[-–0-9,]+°").matches(it.text) })
        }
    }

    @Test fun liveFacesShowEachCityAtTheSameInstantAndFollowItsCalendar() {
        android.provider.Settings.System.putString(context.contentResolver, android.provider.Settings.System.TIME_12_24, "24")
        fun checkClock(city: String, zone: String, instant: String, expectedTime: String, expectedDate: String): AppWidgetHostView {
            val epoch = java.time.Instant.parse(instant).toEpochMilli()
            android.os.SystemClock.setCurrentTimeMillis(epoch)
            val weather = if (zone == "Asia/Seoul") readings else {
                val fixture = File(project, "../core-domain/src/test/resources/corpus/inputs/vc-newyork.json").readText()
                WidgetReadings(WeatherConverter.convert(Json.parseToJsonElement(fixture))!!, "C", YesterdayText("", ""))
            }
            val host = render("local-$zone-$expectedTime".replace("/", "-").replace(":", ""), Kind.CLOCK,
                display.copy(title = city, readings = weather, style = WidgetStyle.BLUE, timeZoneId = zone), 360, 200)
            val clock = host.findViewById<TextClock>(R.id.widget_clock_time)
            val date = host.findViewById<TextClock>(R.id.widget_clock_date)
            assertEquals(zone, clock.timeZone)
            assertEquals(zone, date.timeZone)
            assertEquals(expectedTime, clock.text.toString())
            assertEquals(expectedDate, date.text.toString())
            return host
        }
        checkClock("서울", "Asia/Seoul", "2026-03-08T04:59:00Z", "13:59", "2026. 3. 8.")
        val beforeMidnight = checkClock("뉴욕", "America/New_York", "2026-03-08T04:59:00Z", "23:59", "2026. 3. 7.")
        shadowOf(Looper.getMainLooper()).idleFor(1, java.util.concurrent.TimeUnit.MINUTES)
        assertEquals("00:00", beforeMidnight.findViewById<TextClock>(R.id.widget_clock_time).text.toString())
        assertEquals("2026. 3. 8.", beforeMidnight.findViewById<TextClock>(R.id.widget_clock_date).text.toString())
        checkClock("뉴욕", "America/New_York", "2026-03-08T05:00:00Z", "00:00", "2026. 3. 8.")
        checkClock("뉴욕", "America/New_York", "2026-03-08T06:59:00Z", "01:59", "2026. 3. 8.")
        checkClock("뉴욕", "America/New_York", "2026-03-08T07:00:00Z", "03:00", "2026. 3. 8.")
        val unknown = render("local-unavailable", Kind.CLOCK, display.copy(timeZoneId = null), 360, 200)
        assertTrue(unknown.descendants.none { it is TextClock })
        assertTrue(unknown.labels().any { it.text.toString() == "–" })
    }

    @Test fun blueHourDateAndLiveTimeShareTheirRightEdge() {
        for (format in listOf("12", "24")) {
            android.provider.Settings.System.putString(context.contentResolver, android.provider.Settings.System.TIME_12_24, format)
            val host = render("clock-blue-$format", Kind.CLOCK, display.copy(style = WidgetStyle.BLUE), 360, 200)
            val dateLabel = host.findViewById<TextClock>(R.id.widget_clock_date)
            val clock = host.findViewById<TextClock>(R.id.widget_clock_time)
            fun textEnd(label: TextView) = host.boundsOf(label).left + label.compoundPaddingLeft + label.layout.getLineRight(0)
            val gap = abs(textEnd(dateLabel) - textEnd(clock))
            assertTrue("$format-hour date and clock text ends differ by $gap px", gap <= dp(1))
        }
    }

    @Test fun allThreeClockStylesFitAndShowTheSameForecast() {
        WidgetStyle.entries.forEach { style ->
            val host = render("clock-$style", Kind.CLOCK, display.copy(style = style), 360, 200)
            assertTrue(host.labels().any { it.text.toString() == readings.degrees })
            assertTrue(host.labels().any { it.text.toString() == readings.hours.first().label })
        }
    }

    @Test fun expiredPromptIsCenteredWithoutAnOrphanCharacterOrWeather() {
        val host = render("expired", Kind.FORECAST, Display(message = R.string.widget_display_expired), 172, 224)
        val prompt = host.labels().single()
        assertEquals(context.getString(R.string.widget_display_expired_card), prompt.text.toString())
        val bounds = host.boundsOf(prompt)
        assertTrue("prompt $bounds must be centered in ${host.width}×${host.height}",
            abs(bounds.exactCenterX() - host.width / 2f) <= dp(3) && abs(bounds.exactCenterY() - host.height / 2f) <= dp(3))
        val lines = prompt.layout
        for (line in 0 until lines.lineCount) {
            val words = prompt.text.subSequence(lines.getLineStart(line), lines.getLineEnd(line)).trim()
            assertTrue("orphan line '$words'", words.length >= 2)
        }
    }

    private fun AppWidgetHostView.refreshIcons() = descendants.filter {
        it.contentDescription == context.getString(R.string.widget_refresh_action)
    }.toList()

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()
    private fun AppWidgetHostView.boundsOf(view: View) = Rect(0, 0, view.width, view.height).also { offsetDescendantRectToMyCoords(view, it) }
    private fun AppWidgetHostView.labels() = descendants.filterIsInstance<TextView>().filter { it.text.isNotEmpty() }.toList()

    private fun render(
        name: String, kind: Kind, data: Display, width: Int, height: Int,
        context: Context = this.context, layoutSize: DpSize = DpSize(width.dp, height.dp),
    ): AppWidgetHostView {
        val remote = runBlocking {
            withTimeout(15_000) {
                GlanceRemoteViews().compose(context, layoutSize) { Panel(context, kind, data) }.remoteViews
            }
        }
        val host = AppWidgetHostView(context)
        host.setPadding(0, 0, 0, 0)
        host.addView(remote.apply(context, host), ViewGroup.LayoutParams(-1, -1))
        val w = dp(width)
        val h = dp(height)
        val window = FrameLayout(context)
        window.addView(host, FrameLayout.LayoutParams(w, h))
        activity.get().setContentView(window)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("$name host is attached to the window", host.isAttachedToWindow)
        host.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
        host.layout(0, 0, w, h)
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        host.draw(Canvas(bitmap))
        val out = System.getenv("TW_WIDGET_TEST_CAPTURES")?.let(::File)
            ?: File(project, "../../reports/verification/android-widgets/layout-jvm")
        out.mkdirs()
        File(out, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()

        val labels = host.labels()
        assertTrue("$name has visible text", labels.isNotEmpty())
        val card = Rect(0, 0, w, h)
        for (label in labels) {
            val bounds = host.boundsOf(label)
            assertTrue("$name: '${label.text}' at $bounds outside $card", !bounds.isEmpty && card.contains(bounds))
            val layout = label.layout
            assertTrue("$name: '${label.text}' clipped vertically: layout ${layout.height}, bounds $bounds", layout.height <= label.height)
            for (line in 0 until layout.lineCount) assertEquals("$name: '${label.text}' ellipsized", 0, layout.getEllipsisCount(line))
        }
        if (data.message == null && width >= 130 && height >= 100) {
            val header = host.boundsOf(labels.single { it.text.toString() == data.title })
            val stampText = context.getString(R.string.widget_refresh_stamp, data.shortTime)
            val timestamp = host.boundsOf(labels.single { it.text.toString() == stampText })
            assertTrue("$name: location and update time belong at the top", header.top <= dp(22) && timestamp.top <= dp(24))
            assertTrue("$name: header text overlaps timestamp", header.right <= timestamp.left)
            val end = host.refreshIcons().firstOrNull()?.let { host.boundsOf(it).right } ?: timestamp.right
            assertTrue("$name: timestamp or refresh button must be right aligned", end >= w - dp(29))
            for (label in labels.filter { it.text.toString() != stampText && it.text.toString() != data.title }) {
                assertTrue("$name: '${label.text}' overlaps header", host.boundsOf(label).top >= header.bottom)
            }
        }
        return host
    }
}
