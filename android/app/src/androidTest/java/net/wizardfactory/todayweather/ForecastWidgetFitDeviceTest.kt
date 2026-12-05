package net.wizardfactory.todayweather

import android.app.LocaleManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Rect
import android.graphics.Typeface
import android.os.Bundle
import android.os.LocaleList
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.text.TextPaint
import android.util.TypedValue
import android.util.SizeF
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.widget.ForecastReceiver
import net.wizardfactory.todayweather.widget.WidgetOptions
import net.wizardfactory.todayweather.widget.WidgetReadings
import net.wizardfactory.todayweather.widget.WidgetStyle
import net.wizardfactory.todayweather.widget.redrawWidget
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Reads native launcher bounds and pixels on the same disposable AVD as the #3313 reproduction. */
class ForecastWidgetFitDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
    private val automation get() = instrumentation.uiAutomation

    @Test
    fun frenchDailyDateLabelsAndRangesFitTheVisibleLauncherCard() {
        val scale = requireNotNull(InstrumentationRegistry.getArguments().getString("font")).toFloat()
        val tag = "fr-FR"
        val city = Place(false, false, "Séoul", "Seoul", "KR", Location(37.56, 126.98))
        val localeManager = app.getSystemService(LocaleManager::class.java)
        val previous = localeManager.applicationLocales
        try {
            localeManager.applicationLocales = LocaleList.forLanguageTags(tag)
            compose.waitUntil(10_000) { app.resources.configuration.locales[0].toLanguageTag() == tag }
            assertEquals(scale, app.resources.configuration.fontScale, 0.001f)
            runBlocking {
                app.appState.dataStore.updateData {
                    it.copy(places = listOf(Place.currentPositionPlaceholder().copy(disable = true), city),
                        placeIndex = 1, settings = Settings(refreshInterval = "0"), units = UnitSettings.defaults("FR"),
                        explicitUnitKeys = emptySet()).afterStart()
                }
            }
            ActivityScenario.launch(MainActivity::class.java).use {
                val key = WeatherRepository.key(city)
                compose.waitUntil(20_000) { key in app.weather.weather.value }
                compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertExists()
                val entry = app.weather.weather.value.getValue(key)
                val readings = WidgetReadings(entry.weather, entry.temperatureUnit, YesterdayText("", ""), DeviceWeatherFormats(listOf(tag)))
                val ranges = readings.days.filter { it.offset in 0..1 }.map { day -> day.value.replace(" / ", "/") }
                assertEquals(2, ranges.size)
                observeWidget(scale, ranges)
            }
        } finally {
            localeManager.applicationLocales = previous
        }
    }

    private fun observeWidget(scale: Float, ranges: List<String>) {
        val manager = AppWidgetManager.getInstance(app)
        val provider = ComponentName(app, ForecastReceiver::class.java)
        assertTrue(manager.isRequestPinAppWidgetSupported)
        automation.serviceInfo = automation.serviceInfo.apply {
            flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        }
        instrumentation.runOnMainSync { assertTrue(manager.requestPinAppWidget(provider, null, null)) }
        val addLabels = setOf("Add", "Add automatically", "Add to home screen")
        var confirm: AccessibilityNodeInfo? = null
        compose.waitUntil(20_000) {
            confirm = launcherNodes().firstOrNull { it.isClickable && it.text?.toString() in addLabels }
            confirm != null
        }
        assertTrue(checkNotNull(confirm).performAction(AccessibilityNodeInfo.ACTION_CLICK))
        compose.waitUntil(20_000) { manager.getAppWidgetIds(provider).size == 1 }
        val id = manager.getAppWidgetIds(provider).single()
        WidgetOptions.save(app, id, WidgetOptions(daily = true))
        runBlocking { redrawWidget(app, id) }
        automation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME)
        automation.waitForIdle(500, 5_000)
        val metrics = app.resources.displayMetrics
        val pages = listOf(1, 2, 3, 2, 1)
        for ((step, page) in pages.withIndex()) {
            val labels = awaitDailyLabels()
            val city = labels.firstOrNull { it.text?.toString() == "Séoul" }
            val today = labels.firstOrNull { it.text?.toString() == "Aujourd’hui" }
            if (city != null && today != null) {
                val image = capture("fr-FR-daily-forecast-$scale.png")
                try {
                    val card = cardBounds(image, city.bounds)
                    val options = manager.getAppWidgetOptions(id)
                    val minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
                    val minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
                    val sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, SizeF::class.java)
                    report("launcher-card", "font=$scale; page=$page; cardPx=$card; " +
                        "cardDp=${card.width() / metrics.density}×${card.height() / metrics.density}; " +
                        "optionsMinDp=${minWidth}×$minHeight; optionsSizesDp=$sizes")
                    val dateNodes = listOf(today, labels.single { it.text?.toString() == "Demain" })
                    val rangeNodes = ranges.zip(dateNodes).map { (range, date) ->
                        val sameColumn = labels.filter { it.text?.toString() == range && it.bounds.centerX() in date.bounds.left..date.bounds.right }
                        report("launcher-reading", "date=${date.text}; datePx=${date.bounds}; range=$range; rangePx=${sameColumn.map { it.bounds }}")
                        sameColumn.single()
                    }
                    val paint = TextPaint().apply {
                        typeface = Typeface.DEFAULT_BOLD
                        textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 13f, metrics)
                    }
                    val fullLine = paint.fontMetricsInt.descent - paint.fontMetricsInt.ascent
                    for ((date, range) in dateNodes.zip(rangeNodes)) {
                        assertTrue("${date.text} inside the card", card.contains(date.bounds))
                        assertTrue("'${range.text}' has its full line inside the card: ${range.bounds}; card=$card; textLine=$fullLine",
                            card.contains(range.bounds) && range.bounds.height() >= fullLine)
                        assertTrue("'${range.text}' is below ${date.text}", range.bounds.top > date.bounds.bottom)
                    }
                    if (scale == 1f) assertEquals(5, labels.count {
                        Regex("[-–0-9,]+/[-–0-9,]+°").matches(it.text?.toString().orEmpty())
                    })
                } finally {
                    image.recycle()
                }
                return
            }
            if (step < pages.lastIndex) {
                val left = metrics.widthPixels / 5
                val right = metrics.widthPixels * 4 / 5
                val y = metrics.heightPixels / 2
                val (from, to) = if (pages[step + 1] > page) right to left else left to right
                shell("input swipe $from $y $to $y 450")
                automation.waitForIdle(500, 5_000)
            }
        }
        capture("fr-FR-daily-forecast-$scale-missing.png").recycle()
        error("The French daily Forecast widget is missing in the launcher pages.")
    }

    private fun awaitDailyLabels(): List<AccessibilityNodeInfo> {
        val deadline = SystemClock.elapsedRealtime() + 6_000
        do {
            val visible = launcherNodes().filter { it.isVisibleToUser }
            if (listOf("Séoul", "Aujourd’hui", "Demain").all { label ->
                visible.any { it.text?.toString() == label }
            }) return visible
            // Pinning and refreshing RemoteViews complete asynchronously on the launcher.
            SystemClock.sleep(350)
        } while (SystemClock.elapsedRealtime() < deadline)
        return emptyList()
    }

    /** Measure the connected card-colored region behind the title in the exact captured pixels. */
    private fun cardBounds(image: Bitmap, title: Rect): Rect {
        val stride = image.width
        val pixels = IntArray(stride * image.height)
        image.getPixels(pixels, 0, stride, 0, 0, stride, image.height)
        val color = WidgetStyle.CLASSIC.background.toArgb()
        val seed = title.centerY() * stride + title.left - 4
        require(pixels[seed] == color) { "Expected the Forecast card background near title $title" }
        val visited = IntArray(pixels.size)
        var count = 0
        fun queue(index: Int) {
            if (pixels[index] == color) {
                pixels[index] = 0
                visited[count++] = index
            }
        }
        queue(seed)
        val bounds = Rect(title.centerX(), title.centerY(), title.centerX() + 1, title.centerY() + 1)
        var position = 0
        while (position < count) {
            val index = visited[position++]
            val x = index % stride
            val y = index / stride
            bounds.union(x, y, x + 1, y + 1)
            if (x > 0) queue(index - 1)
            if (x + 1 < stride) queue(index + 1)
            if (y > 0) queue(index - stride)
            if (y + 1 < image.height) queue(index + stride)
        }
        return bounds
    }

    private val AccessibilityNodeInfo.bounds get() = Rect().also(::getBoundsInScreen)

    private fun launcherNodes(): List<AccessibilityNodeInfo> =
        automation.windows.mapNotNull { it.root }.filter { it.packageName?.toString()?.contains("launcher") == true }
            .flatMap { root ->
                generateSequence(listOf(root)) { layer ->
                    layer.flatMap { node -> (0 until node.childCount).mapNotNull(node::getChild) }.ifEmpty { null }
                }.flatten().toList()
            }

    private fun capture(name: String): Bitmap {
        val path = "/data/local/tmp/tw-3313-layout/$name"
        shell("screencap -p $path")
        return ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand("cat $path")).use { stream ->
            checkNotNull(BitmapFactory.decodeStream(stream)) { "Launcher screenshot is missing or invalid: $name" }
        }
    }

    private fun shell(command: String) {
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command)).use { it.readBytes() }
    }

    private fun report(key: String, value: String) {
        instrumentation.sendStatus(2, Bundle().apply { putString(key, value) })
    }
}
