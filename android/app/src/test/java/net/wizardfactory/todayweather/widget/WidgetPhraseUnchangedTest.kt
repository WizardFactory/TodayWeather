package net.wizardfactory.todayweather.widget

import android.app.Activity
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.content.res.Configuration
import android.graphics.Rect
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.os.LocaleList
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
import java.util.Locale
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
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * AND-WIDGET-COND-01 (#2613): where a server phrase already fit on one line at its default size, the widgets render
 * exactly as before the fit rule: every text, size, icon and position equals the layout recorded on the base
 * (`widget-phrases/unchanged-layouts.txt`). Typical conditions and the two best air grades in all seven languages, with
 * the device locale set to each language (its clock, date and formats) and the clock at its widest time (22:58 in Seoul
 * on 28 December), drawn in the store capture's launcher cells (420 dpi) at font scale 1.0, in all three styles.
 *
 * "Already fit" is judged in each layout's own size, the space its bucket guarantees: the phrases sit on one line, whole
 * and visible, and anything else drawn wrongly is drawn the same way with the shortest phrases of the language (so it is
 * not about the phrase, like the paper reading's ellipsis).
 *
 * The golden is recorded from the base layout code, integration/2613-localization at 9c13ff3b:
 * ```
 * W=android/app/src/main/java/net/wizardfactory/todayweather/widget/WeatherWidgets.kt
 * G=android/app/src/test/resources/widget-phrases/unchanged-layouts.txt
 * git show 9c13ff3b:$W > $W && rm $G
 * android/gradlew -p android --offline :app:testDebugUnitTest --tests '*WidgetPhraseUnchangedTest'   # fails: recording
 * cp reports/verification/android-widgets/unchanged-layouts.txt $G && git checkout -- $W
 * ```
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "en-rUS-420dpi")
@OptIn(ExperimentalGlanceRemoteViewsApi::class)
class WidgetPhraseUnchangedTest {
    private lateinit var activity: ActivityController<Activity>

    @Before fun openHostWindow() {
        // The clock shows its widest time and date, 22:58 in Seoul on 28 December, and stays there (see WidgetPhraseFitTest).
        ShadowChoreographer.setFrameDelay(java.time.Duration.ZERO)
        android.os.SystemClock.setCurrentTimeMillis(WIDEST_TIME)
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

    private fun conditions(language: String) = phrases["conditions"]!!.jsonObject.values.map { (it.jsonObject[language] as JsonPrimitive).content }
    private fun grades(language: String) = phrases["airGrades"]!!.jsonObject.values.map { (it.jsonObject[language] as JsonPrimitive).content }

    /** Run [block] with the device's own locale set to [tag], as the clock, its date and the number formats read it. */
    private fun <T> inSystemLocale(tag: String, block: () -> T): T {
        val locale = Locale.getDefault()
        val list = LocaleList.getDefault()
        Locale.setDefault(Locale.forLanguageTag(tag))
        LocaleList.setDefault(LocaleList.forLanguageTags(tag))
        try {
            return block()
        } finally {
            Locale.setDefault(locale)
            LocaleList.setDefault(list)
        }
    }

    /** Every text drawn wrongly: outside the card, clipped, with an ellipsis (except the place name) or partly hidden. */
    private fun problems(host: AppWidgetHostView, data: Display): List<Pair<String, String>> {
        val card = Rect(0, 0, host.width, host.height)
        return host.descendants.filterIsInstance<TextView>().filter { it.text.isNotEmpty() }.mapNotNull { label ->
            val text = label.text.toString()
            val bounds = Rect(0, 0, label.width, label.height).also { host.offsetDescendantRectToMyCoords(label, it) }
            val lines = label.layout
            val visible = Rect()
            val drawn = Rect(
                label.compoundPaddingLeft + kotlin.math.floor((0 until lines.lineCount).minOf(lines::getLineLeft)).toInt(),
                label.totalPaddingTop,
                label.compoundPaddingLeft + kotlin.math.ceil((0 until lines.lineCount).maxOf(lines::getLineRight)).toInt(),
                label.totalPaddingTop + lines.height,
            )
            when {
                bounds.isEmpty || !card.contains(bounds) -> text to "outside"
                lines.height > label.height -> text to "clipped"
                text != data.title && (0 until lines.lineCount).any { lines.getEllipsisCount(it) > 0 } -> text to "ellipsis"
                !label.getLocalVisibleRect(visible) || !visible.contains(drawn) -> text to "hidden"
                else -> null
            }
        }.toList()
    }

    private fun phrase(table: String, key: String, language: String) =
        (phrases[table]!!.jsonObject[key]!!.jsonObject[language] as JsonPrimitive).content

    @Test fun phrasesThatAlreadyFitRenderExactlyAsBefore() {
        val golden = javaClass.classLoader!!.getResource("widget-phrases/unchanged-layouts.txt")?.readText()
            ?.lines()?.filter { it.isNotBlank() }?.associate { it.substringBefore('\t') to it.substringAfter('\t') }
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        val observed = linkedMapOf<String, String>()
        for ((tag, language) in languages) inSystemLocale(tag) {
            val formats = DeviceWeatherFormats(listOf(tag))
            val config = Configuration(activity.get().resources.configuration).apply { fontScale = 1f }
            val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(tag))
            val summary = phrase("airSummaries", "LOC_AIR_QUALITY_IS_GOOD", language)
            val shortestCondition = conditions(language).minBy { it.length }
            val shortestGrade = grades(language).minBy { it.length }
            for (conditionKey in typicalConditions) for (gradeKey in typicalGrades) for ((kind, cell, layout) in cells) for (style in WidgetStyle.entries) {
                if (kind == Kind.AIR && conditionKey != typicalConditions.first()) continue
                if (kind == Kind.CLOCK && gradeKey != typicalGrades.first()) continue
                val condition = phrase("conditions", conditionKey, language)
                val grade = phrase("airGrades", gradeKey, language)
                val data = display(base, formats, condition, grade, summary, style)
                val key = "$tag|$kind|$style|$conditionKey|$gradeKey"
                if (golden == null) {
                    // Recording: only cases where nothing about the phrase was wrong in the layout's own size.
                    val size = layout.width.value.toInt() to layout.height.value.toInt()
                    val phraseTexts = setOf(condition, data.readings!!.airGrade, grade, summary)
                    val bucket = render(context, kind, data, size.first, size.second, layout)
                    val found = problems(bucket, data)
                    val shown = bucket.descendants.filterIsInstance<TextView>().filter { it.text.toString().trim() in phraseTexts }.toList()
                    val known = problems(render(context, kind, display(base, formats, shortestCondition, shortestGrade, summary, style),
                        size.first, size.second, layout), data).map { it.first }.toSet()
                    val fits = shown.isNotEmpty() && shown.all { it.lineCount == 1 } &&
                        found.none { (text, _) -> text.trim() in phraseTexts || text !in known }
                    if (!fits) continue
                } else if (key !in golden) continue
                val host = render(context, kind, data, cell.first, cell.second, layout)
                observed[key] = signature(host, if (kind == Kind.AIR) metricTapOverlays(host) else emptySet())
            }
        }
        val out = File(project, "../../reports/verification/android-widgets").apply { mkdirs() }
        File(out, "unchanged-layouts.txt").writeText(observed.entries.joinToString("\n") { "${it.key}\t${it.value}" } + "\n")
        assertTrue("record widget-phrases/unchanged-layouts.txt from the base layout first", golden != null)
        for (language in listOf("ko-KR", "en-US", "ja-JP", "de-DE")) for (kind in listOf(Kind.CURRENT, Kind.CLOCK, Kind.AIR)) {
            assertTrue("$language $kind has typical cases", golden!!.keys.count { it.startsWith("$language|$kind|") } >= 3)
        }
        for (kind in listOf(Kind.CURRENT, Kind.CLOCK, Kind.AIR)) for (style in WidgetStyle.entries) {
            assertTrue("$kind $style has typical cases", golden!!.keys.count { it.split('|').let { k -> k[1] == "$kind" && k[2] == "$style" } } >= 3)
        }
        val changed = golden!!.filter { (key, layout) -> observed[key] != layout }.keys
        assertEquals("cases whose layout changed: $changed", 0, changed.size)
        assertEquals(golden.size, observed.size)
    }

    /**
     * AND-WIDGET-YDAY-01: with the yesterday comparison on, where the comparison and the condition already fit on one line
     * at their default sizes, the current widget renders exactly as recorded on the base
     * (`widget-phrases/unchanged-yesterday-layouts.txt`). Typical conditions, each language's same-as-yesterday text and
     * the differences −2.3, −12.3 and +12.3, in the 2×2 capture cell and the wide 245 × 150 dp layout, at 1.0 and 1.3, in
     * all three styles; "already fit" is judged as above, in the layout's own size.
     *
     * The golden is recorded from integration/2613-localization at bf41a76c (the layouts with the comparison off are
     * checked by the test above):
     * ```
     * W=android/app/src/main/java/net/wizardfactory/todayweather/widget/WeatherWidgets.kt
     * G=android/app/src/test/resources/widget-phrases/unchanged-yesterday-layouts.txt
     * git show bf41a76c:$W > $W && rm $G
     * android/gradlew -p android --offline :app:testDebugUnitTest --tests '*WidgetPhraseUnchangedTest.yesterday*'   # fails: recording
     * cp reports/verification/android-widgets/unchanged-yesterday-layouts.txt $G && git checkout -- $W
     * ```
     */
    @Test fun yesterdayLayoutsThatAlreadyFitRenderExactlyAsBefore() {
        val golden = javaClass.classLoader!!.getResource("widget-phrases/unchanged-yesterday-layouts.txt")?.readText()
            ?.lines()?.filter { it.isNotBlank() }?.associate { it.substringBefore('\t') to it.substringAfter('\t') }
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        val cells = listOf(Triple("2x2", 140 to 174, DpSize(130.dp, 150.dp)), Triple("wide", 245 to 150, DpSize(245.dp, 150.dp)))
        // 3.3 °C now: yesterday the same, 2.3° warmer (the corpus), 12.3° warmer and 12.3° colder.
        val yesterdays = listOf(3.3, 5.6, 15.6, -9.0)
        val observed = linkedMapOf<String, String>()
        for ((tag, language) in languages) inSystemLocale(tag) {
            val formats = DeviceWeatherFormats(listOf(tag))
            val shortestCondition = conditions(language).minBy { it.length }
            val grade = phrase("airGrades", "LOC_GOOD", language)
            for (scale in listOf(1f, 1.3f)) {
                val config = Configuration(activity.get().resources.configuration).apply { fontScale = scale }
                val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(tag))
                val labels = widgetYesterdayText(context, formats)
                for (conditionKey in typicalConditions.take(5)) for (yesterdayT1h in yesterdays) for ((cellName, cell, layout) in cells)
                    for (style in WidgetStyle.entries) {
                        val condition = phrase("conditions", conditionKey, language)
                        val data = display(base, formats, condition, grade, "", style, labels, yesterdayT1h)
                        val comparison = data.readings!!.comparison
                        val key = "$tag|$scale|$cellName|$style|$conditionKey|$yesterdayT1h"
                        if (golden == null) {
                            val size = layout.width.value.toInt() to layout.height.value.toInt()
                            val phraseTexts = setOf(condition, comparison)
                            val bucket = render(context, Kind.CURRENT, data, size.first, size.second, layout)
                            val found = problems(bucket, data)
                            val shown = bucket.descendants.filterIsInstance<TextView>().filter { it.text.toString().trim() in phraseTexts }.toList()
                            val known = problems(render(context, Kind.CURRENT, display(base, formats, shortestCondition, grade, "", style,
                                labels, 3.3), size.first, size.second, layout), data).map { it.first }.toSet()
                            val fits = shown.size == 2 && shown.all { it.lineCount == 1 } &&
                                found.none { (text, _) -> text.trim() in phraseTexts || text !in known }
                            if (!fits) continue
                        } else if (key !in golden) continue
                        observed[key] = signature(render(context, Kind.CURRENT, data, cell.first, cell.second, layout))
                    }
            }
        }
        val out = File(project, "../../reports/verification/android-widgets").apply { mkdirs() }
        File(out, "unchanged-yesterday-layouts.txt").writeText(observed.entries.joinToString("\n") { "${it.key}\t${it.value}" } + "\n")
        assertTrue("record widget-phrases/unchanged-yesterday-layouts.txt from the base layout first", golden != null)
        // At 1.3 few layouts already fit (the condition is often left out), so that scale is covered per style.
        for (style in WidgetStyle.entries) {
            for (language in languages.map { it.first }) assertTrue("$language 1.0 $style has typical cases",
                golden!!.keys.count { it.split('|').let { k -> k[0] == language && k[1] == "1.0" && k[3] == "$style" } } >= 3)
            assertTrue("1.3 $style has typical cases", golden!!.keys.count { it.split('|').let { k -> k[1] == "1.3" && k[3] == "$style" } } >= 3)
        }
        val changed = golden!!.filter { (key, layout) -> observed[key] != layout }.keys
        assertEquals("cases whose layout changed: $changed", 0, changed.size)
        assertEquals(golden.size, observed.size)
    }

    private fun display(base: JsonObject, formats: DeviceWeatherFormats, condition: String, grade: String, summary: String,
        style: WidgetStyle, labels: YesterdayText? = null, yesterdayT1h: Double? = null): Display {
        val observed = base["currentWeather"]!!.jsonObject
        val current = if (yesterdayT1h == null) observed else JsonObject(observed + ("yesterday" to
            JsonObject(observed["yesterday"]!!.jsonObject + ("t1h" to JsonPrimitive(yesterdayT1h)))))
        val air = JsonObject(mapOf("aqiGrade" to JsonPrimitive(1), "aqiStr" to JsonPrimitive(grade), "aqiValue" to JsonPrimitive(40),
            "pm10Value" to JsonPrimitive(24), "pm25Value" to JsonPrimitive(12), "o3Value" to JsonPrimitive(0.035)))
        val weather = JsonObject(base - "airInfo" - "airInfoList" + ("currentWeather" to JsonObject(current + mapOf(
            "weather" to JsonPrimitive(condition), "summaryAir" to JsonPrimitive(summary), "arpltn" to air))))
        return Display("current", "Seoul", yesterday = labels != null, style = style,
            readings = WidgetReadings(weather, "C", labels ?: YesterdayText("", ""), formats),
            updated = "12/5/2026, 7:31", shortTime = "7:31", timeZoneId = "Asia/Seoul")
    }

    /** Every drawn text and image: kind, text, size, accessibility description and bounds. */
    /**
     * The tap overlays of the air widget's pollutants (#3488): Glance's `glance_ripple`, a layer drawable of one ripple that
     * draws nothing at rest. Every other image stays in the signature. Each overlay must cover exactly one pollutant value;
     * where a tap goes is checked by `WidgetLayoutTest.theAirPanelOpensTheOverviewAndEachShownPollutantOpensItself`.
     */
    private fun metricTapOverlays(host: AppWidgetHostView): Set<View> {
        fun bounds(view: View) = Rect(0, 0, view.width, view.height).also { host.offsetDescendantRectToMyCoords(view, it) }
        val overlays = host.descendants.filterIsInstance<ImageView>().filter { view ->
            val drawable = view.drawable as? LayerDrawable
            view.contentDescription == null && drawable?.numberOfLayers == 1 && drawable.getDrawable(0) is RippleDrawable &&
                bounds(view) != Rect(0, 0, host.width, host.height)
        }.toList()
        val values = host.descendants.filterIsInstance<TextView>().filter { "㎍/㎥" in it.text }.toList()
        assertEquals("one tap overlay for each pollutant", values.size, overlays.size)
        for (overlay in overlays) {
            assertEquals("a tap overlay covers one pollutant", 1, values.count { bounds(overlay).contains(bounds(it)) })
        }
        return overlays.toSet()
    }

    private fun signature(host: AppWidgetHostView, except: Set<View> = emptySet()) = host.descendants
        .filter { it.visibility == View.VISIBLE && (it is TextView || it is ImageView) && it !in except }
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
        assertEquals("the clock still shows 22:58", WIDEST_TIME / 60_000, org.robolectric.shadows.ShadowSystem.currentTimeMillis() / 60_000)
        return host
    }
}
