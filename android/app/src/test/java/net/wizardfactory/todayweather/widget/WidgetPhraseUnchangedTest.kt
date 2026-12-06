package net.wizardfactory.todayweather.widget

import android.app.Activity
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextClock
import android.widget.TextView
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.core.view.descendants
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.GlanceRemoteViews
import java.io.File
import kotlin.math.roundToInt
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.domain.YesterdayText
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * AND-WIDGET-COND-01 (#2613): where a server phrase already fit on one line at its default size, the widgets render
 * exactly as before the fit rule: every text, size, icon and position equals the layout recorded on fd1e4300
 * (`widget-phrases/unchanged-layouts.txt`). "Already fit" is judged in each layout's own size, the space its bucket
 * guarantees, with the clock at its widest time. Typical conditions and the two best air grades in all seven languages, drawn in the store capture's
 * launcher cells (420 dpi) at font scale 1.0, in all three styles.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "en-rUS-420dpi")
@OptIn(ExperimentalGlanceRemoteViewsApi::class)
class WidgetPhraseUnchangedTest {
    private lateinit var activity: ActivityController<Activity>

    @Before fun openHostWindow() {
        activity = Robolectric.buildActivity(Activity::class.java).setup()
    }

    @After fun closeHostWindow() = activity.close()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val phrases = Json.parseToJsonElement(
        javaClass.classLoader!!.getResource("widget-phrases/server-phrases.json")!!.readText()).jsonObject
    private val languages = listOf("en-US" to "en", "es-ES" to "es", "ja-JP" to "ja", "de-DE" to "de", "pt-BR" to "pt",
        "fr-FR" to "fr", "ko-KR" to "ko")
    private val typicalConditions = listOf("LOC_CLEAR", "LOC_PARTLY_CLOUDY", "LOC_MOSTLY_CLOUDY", "LOC_CLOUDY", "LOC_RAIN",
        "LOC_SNOW", "LOC_FOG", "LOC_LIGHT_RAIN", "LOC_SHOWERS", "LOC_HAZE")
    private val typicalGrades = listOf("LOC_GOOD", "LOC_MODERATE")

    /** The capture launcher's cells and the layouts they select. */
    private val cells = listOf(Triple(Kind.CURRENT, 140 to 174, DpSize(130.dp, 150.dp)),
        Triple(Kind.AIR, 216 to 174, DpSize(200.dp, 150.dp)), Triple(Kind.CLOCK, 293 to 174, DpSize(245.dp, 150.dp)))

    private fun phrase(table: String, key: String, language: String) =
        (phrases[table]!!.jsonObject[key]!!.jsonObject[language] as JsonPrimitive).content

    @Test fun phrasesThatAlreadyFitRenderExactlyAsBefore() {
        // The clock shows its widest time, 22:58 in Seoul on 28 December, so a phrase that leaves the clock too little room
        // at another time does not count as fitting.
        android.os.SystemClock.setCurrentTimeMillis(java.time.Instant.parse("2026-12-28T13:58:00Z").toEpochMilli())
        val golden = javaClass.classLoader!!.getResource("widget-phrases/unchanged-layouts.txt")?.readText()
            ?.lines()?.filter { it.isNotBlank() }?.associate { it.substringBefore('\t') to it.substringAfter('\t') }
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        val observed = linkedMapOf<String, String>()
        for ((tag, language) in languages) {
            val formats = DeviceWeatherFormats(listOf(tag))
            val config = Configuration(activity.get().resources.configuration).apply { fontScale = 1f }
            val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(tag))
            val summary = phrase("airSummaries", "LOC_AIR_QUALITY_IS_GOOD", language)
            for (conditionKey in typicalConditions) for (gradeKey in typicalGrades) for ((kind, cell, layout) in cells) for (style in WidgetStyle.entries) {
                if (kind == Kind.AIR && conditionKey != typicalConditions.first()) continue
                if (kind == Kind.CLOCK && gradeKey != typicalGrades.first()) continue
                val condition = phrase("conditions", conditionKey, language)
                val grade = phrase("airGrades", gradeKey, language)
                val data = display(base, formats, condition, grade, summary, style)
                val key = "$tag|$kind|$style|$conditionKey|$gradeKey"
                if (golden == null) {
                    // Recording: only cases where nothing was wrong are about "unchanged": in the layout's own size (the
                    // space its bucket guarantees) the phrases fit on one line and every text is whole inside the card.
                    val bucket = render(context, kind, data, layout.width.value.toInt(), layout.height.value.toInt(), layout)
                    val phraseTexts = setOf(condition, data.readings!!.airGrade, grade, summary)
                    val labels = bucket.descendants.filterIsInstance<TextView>().filter { it.text.isNotEmpty() }.toList()
                    val card = Rect(0, 0, bucket.width, bucket.height)
                    val whole = labels.all { label ->
                        val bounds = Rect(0, 0, label.width, label.height).also { bucket.offsetDescendantRectToMyCoords(label, it) }
                        val lines = label.layout
                        val visible = Rect()
                        val drawn = Rect(
                            label.compoundPaddingLeft + kotlin.math.floor((0 until lines.lineCount).minOf(lines::getLineLeft)).toInt(),
                            label.totalPaddingTop,
                            label.compoundPaddingLeft + kotlin.math.ceil((0 until lines.lineCount).maxOf(lines::getLineRight)).toInt(),
                            label.totalPaddingTop + lines.height,
                        )
                        !bounds.isEmpty && card.contains(bounds) && lines.height <= label.height &&
                            label.getLocalVisibleRect(visible) && visible.contains(drawn) &&
                            (label.text.toString() == data.title || (0 until lines.lineCount).all { lines.getEllipsisCount(it) == 0 }) &&
                            (label.text.toString().trim() !in phraseTexts || lines.lineCount == 1)
                    }
                    if (labels.none { it.text.toString().trim() in phraseTexts } || !whole) continue
                } else if (key !in golden) continue
                observed[key] = signature(render(context, kind, data, cell.first, cell.second, layout))
            }
        }
        val out = File(project, "../../reports/verification/android-widgets").apply { mkdirs() }
        File(out, "unchanged-layouts.txt").writeText(observed.entries.joinToString("\n") { "${it.key}\t${it.value}" } + "\n")
        assertTrue("record widget-phrases/unchanged-layouts.txt from the base layout first", golden != null)
        for (language in listOf("ko-KR", "en-US", "ja-JP", "de-DE")) for (kind in listOf(Kind.CURRENT, Kind.CLOCK, Kind.AIR)) {
            assertTrue("$language $kind has typical cases", golden!!.keys.count { it.startsWith("$language|$kind|") } >= 3)
        }
        val changed = golden!!.filter { (key, layout) -> observed[key] != layout }.keys
        assertEquals("cases whose layout changed: $changed", 0, changed.size)
        assertEquals(golden.size, observed.size)
    }

    private fun display(base: JsonObject, formats: DeviceWeatherFormats, condition: String, grade: String, summary: String,
        style: WidgetStyle): Display {
        val current = base["currentWeather"]!!.jsonObject
        val air = JsonObject(mapOf("aqiGrade" to JsonPrimitive(1), "aqiStr" to JsonPrimitive(grade), "aqiValue" to JsonPrimitive(40),
            "pm10Value" to JsonPrimitive(24), "pm25Value" to JsonPrimitive(12), "o3Value" to JsonPrimitive(0.035)))
        val weather = JsonObject(base - "airInfo" - "airInfoList" + ("currentWeather" to JsonObject(current + mapOf(
            "weather" to JsonPrimitive(condition), "summaryAir" to JsonPrimitive(summary), "arpltn" to air))))
        return Display("current", "Seoul", style = style, readings = WidgetReadings(weather, "C", YesterdayText("", ""), formats),
            updated = "12/5/2026, 7:31", shortTime = "7:31", timeZoneId = "Asia/Seoul")
    }

    /** Every drawn text and image: kind, text, size, accessibility description and bounds. */
    private fun signature(host: AppWidgetHostView) = host.descendants.filter { it.visibility == View.VISIBLE && (it is TextView || it is ImageView) }
        .joinToString(" ; ") { view ->
            val bounds = Rect(0, 0, view.width, view.height).also { host.offsetDescendantRectToMyCoords(view, it) }
            val text = when (view) {
                is TextClock -> "clock"
                is TextView -> "'${view.text}' ${(view.textSize * 100).roundToInt()}"
                else -> "image"
            }
            "$text ${view.contentDescription ?: "-"} ${bounds.toShortString()}"
        }

    private fun render(context: Context, kind: Kind, data: Display, width: Int, height: Int, layout: DpSize): AppWidgetHostView {
        val remote = runBlocking {
            withTimeout(15_000) { GlanceRemoteViews().compose(context, layout) { Panel(context, kind, data) }.remoteViews }
        }
        val host = AppWidgetHostView(context)
        host.setPadding(0, 0, 0, 0)
        host.addView(remote.apply(context, host), ViewGroup.LayoutParams(-1, -1))
        val density = context.resources.displayMetrics.density
        val w = (width * density).roundToInt()
        val h = (height * density).roundToInt()
        val window = FrameLayout(context)
        window.addView(host, FrameLayout.LayoutParams(w, h))
        activity.get().setContentView(window)
        shadowOf(Looper.getMainLooper()).idle()
        host.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
        host.layout(0, 0, w, h)
        return host
    }
}
