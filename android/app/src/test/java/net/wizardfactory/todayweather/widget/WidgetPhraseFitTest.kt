package net.wizardfactory.todayweather.widget

import android.app.Activity
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.content.res.Configuration
import android.graphics.Rect
import android.os.LocaleList
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.core.view.descendants
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.GlanceRemoteViews
import java.io.File
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.R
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
 * AND-WIDGET-COND-01 (#2613): every phrase the server can send for a widget (the weather condition, the air grade word
 * and the air summary, copied with provenance into `widget-phrases/server-phrases.json`) is drawn whole or left out in
 * all seven languages: never with an ellipsis or clipped, and never pushing out or clipping anything that the shortest
 * phrases leave intact, and never outside the card's rounded corners. Before a phrase is left out, the current and air
 * cards give up vertical padding (12 dp down to 6 dp). A left-out condition stays the sky icon's description; a
 * left-out grade, the face's. Each widget
 * is checked at its smallest declared sizes, the store capture launcher's cell (420 dpi) and the smallest layout that
 * shows the phrase, at font scales 1.0 and 1.3. The outcome of every phrase is written to
 * `reports/verification/android-widgets/phrase-fit-outcomes.tsv`, with the longest phrase each slot fits in
 * `phrase-fit-budgets.tsv`.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "en-rUS-420dpi")
@OptIn(ExperimentalGlanceRemoteViewsApi::class)
class WidgetPhraseFitTest {
    private lateinit var activity: ActivityController<Activity>

    @Before fun openHostWindow() {
        // The clocks show their widest time and date: 22:58 in Seoul on 28 December (오후 10:58, 28.12.2026, 10:58 PM).
        // Robolectric moves its clock on by a frame delay at each layout pass; with none, it stays there (render checks).
        ShadowChoreographer.setFrameDelay(java.time.Duration.ZERO)
        android.os.SystemClock.setCurrentTimeMillis(WIDEST_TIME)
        activity = Robolectric.buildActivity(Activity::class.java).setup()
    }

    @After fun closeHostWindow() = activity.close()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val phrases = Json.parseToJsonElement(
        javaClass.classLoader!!.getResource("widget-phrases/server-phrases.json")!!.readText()).jsonObject

    /** The app's seven languages and the server catalog that answers each one. */
    private val languages = listOf("en-US" to "en", "es-ES" to "es", "ja-JP" to "ja", "de-DE" to "de", "pt-BR" to "pt",
        "fr-FR" to "fr", "ko-KR" to "ko")

    private fun table(name: String, language: String) =
        phrases[name]!!.jsonObject.values.map { (it.jsonObject[language] as JsonPrimitive).content }.distinct()

    /** Launcher sizes in dp: the smallest declared resize size, the declared size, the capture launcher's cell and the
     *  smallest layout that shows the phrase, and the wide layouts (current 245 × 150, clock 300 × 150). */
    private val sizes = mapOf(
        Kind.CURRENT to listOf(48 to 50, 110 to 110, 140 to 174, 130 to 150, 245 to 150),
        Kind.CLOCK to listOf(130 to 50, 250 to 110, 293 to 174, 245 to 150, 300 to 150),
        Kind.AIR to listOf(130 to 50, 180 to 110, 216 to 174, 130 to 100, 245 to 150),
    )

    private val responsive = listOf(48 to 50, 130 to 50, 245 to 50, 130 to 100, 245 to 100, 130 to 150, 200 to 150, 245 to 150,
        300 to 150, 130 to 180, 245 to 180, 300 to 180, 245 to 200, 300 to 200, 245 to 270, 300 to 270)

    /** The responsive layout a launcher applies: the largest that fits the cell, or the smallest when none fits. */
    private fun layoutFor(width: Int, height: Int): DpSize {
        val (w, h) = responsive.filter { (w, h) -> w <= width && h <= height }.maxByOrNull { (w, h) -> w * h } ?: responsive.first()
        return DpSize(w.dp, h.dp)
    }

    /** The slot a phrase is drawn in, and its default size. */
    private enum class Slot(val size: Int) { CONDITION_CURRENT(14), AIR_LINE(12), CONDITION_CLOCK(12), GRADE_CARD(14),
        GRADE_SMALL(12), SUMMARY(13), AIR_STRIP(11) }

    /** A phrase's [result]: default, wrapped, shrunk or omitted. */
    private class Outcome(val kind: Kind, val layout: DpSize, val cell: Pair<Int, Int>, val scale: Float, val tag: String,
        val slot: Slot, val phrase: String, val pairedWith: String, val result: String, val widthDp: Float, val padding: Int) {
        val drawn get() = result != "omitted"
    }

    private enum class Variant { PLAIN, YESTERDAY, DAILY }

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

    @Test fun everyServerPhraseIsDrawnWholeOrLeftOut() {
        val failures = mutableListOf<String>()
        val unrelated = sortedSetOf<String>()
        val outcomes = mutableListOf<Outcome>()
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        for ((tag, language) in languages) inSystemLocale(tag) {
            val formats = DeviceWeatherFormats(listOf(tag))
            val conditions = table("conditions", language).sortedByDescending { it.length }
            val grades = table("airGrades", language).sortedByDescending { it.length }
            val pollutants = table("pollutants", language)
            // makeSummaryAir: a summary, or the worst pollutant with its value and grade.
            val summaries = (table("airSummaries", language) + pollutants.flatMap { p -> grades.map { "$p ${formats.decimal("0.035")} $it" } })
                .sortedByDescending { it.length }
            // Each condition beside the longest and the shortest air grade; each grade beside the longest condition.
            val cases = conditions.map { it to grades.first() } + conditions.map { it to grades.last() } + grades.map { conditions.first() to it }
            for (scale in listOf(1f, 1.3f)) {
                val config = Configuration(activity.get().resources.configuration).apply { fontScale = scale }
                val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(tag))
                val yesterdayText = widgetYesterdayText(context, formats)
                for ((kind, cells) in sizes) for ((width, height) in cells) for (style in WidgetStyle.entries) {
                    val layout = layoutFor(width, height)
                    val shown = when (kind) {
                        Kind.CURRENT -> layout.width >= 130.dp && layout.height >= 150.dp
                        Kind.CLOCK -> layout.width >= 245.dp && layout.height >= 150.dp
                        else -> true
                    }
                    // The current widget with the yesterday comparison instead of the air line, and the clock widget with
                    // daily cells, in the default style.
                    val variants = listOf(Variant.PLAIN) + when {
                        style != WidgetStyle.CLASSIC -> emptyList()
                        kind == Kind.CURRENT -> listOf(Variant.YESTERDAY)
                        kind == Kind.CLOCK -> listOf(Variant.DAILY)
                        else -> emptyList()
                    }
                    for (variant in variants) {
                        val all = when {
                            !shown -> cases.take(1)
                            kind == Kind.AIR -> grades.map { conditions.first() to it }
                            kind == Kind.CLOCK -> conditions.map { it to grades.first() }
                            variant == Variant.YESTERDAY -> conditions.map { it to grades.last() }
                            else -> cases
                        }
                        // Every phrase in the default style; the longest ones in the other styles.
                        val phraseCases = if (style == WidgetStyle.CLASSIC) all else all.take(3)
                        val where = "$tag $scale $kind $style ${width}x$height (${layout.width.value.toInt()}x${layout.height.value.toInt()})" +
                            (if (variant == Variant.PLAIN) "" else " ${variant.name.lowercase()}")
                        fun data(condition: String, grade: String, summary: String) = display(base, formats, condition, grade, summary, style,
                            yesterday = variant == Variant.YESTERDAY, daily = variant == Variant.DAILY, labels = yesterdayText)
                        // What the layout already gets wrong with the shortest phrases is not caused by the phrase.
                        val reference = check(context, kind, data(conditions.last(), grades.last(), summaries.last()), width, height, layout)
                            .first.filter { !it.phrase }
                        reference.forEach { unrelated += "$where: ${it.message}" }
                        val known = reference.map { it.text }.toSet()
                        for ((condition, grade) in phraseCases) {
                            val summary = if (kind == Kind.AIR) summaries.first() else summaries.last()
                            val data = data(condition, grade, summary)
                            val (problems, host) = check(context, kind, data, width, height, layout)
                            for (problem in problems) {
                                if (problem.phrase || problem.text !in known) failures += "$where condition='$condition' grade='$grade': ${problem.message}"
                            }
                            if (style == WidgetStyle.CLASSIC && shown && variant == Variant.PLAIN)
                                outcomes += outcomesOf(context, host, kind, layout, width to height, scale, tag, data, condition, grade)
                        }
                    }
                }
            }
        }
        val out = File(project, "../../reports/verification/android-widgets").apply { mkdirs() }
        File(out, "phrase-fit-failures.txt").writeText(failures.joinToString("\n"))
        File(out, "phrase-fit-unrelated.txt").writeText(unrelated.joinToString("\n"))
        writeOutcomes(out, outcomes)
        assertTrue("${failures.size} widget phrase cases fail (see phrase-fit-failures.txt); first: ${failures.take(5)}", failures.isEmpty())
    }

    /**
     * AND-WIDGET-YDAY-01: the yesterday comparison (`LOC_THAN_YESTERDAY` / `LOC_SAME_AS_YESTERDAY`), the row the user
     * opted into, is drawn whole in every language: never with an ellipsis or clipped, and never pushing out anything
     * the shortest comparison leaves intact. At font scale 1.0 in the default 2×2 cell it is always drawn; elsewhere it
     * may be left out whole. Each language's same-as-yesterday text and the widest differences (−12.3 and +12.3, in its
     * own decimal separator) are drawn beside the longest and the shortest condition, in every style, in each layout
     * of the current widget that has the row. The outcomes are written to `yesterday-fit-outcomes.tsv`, and what the
     * other yesterday texts (the strip's detail, the daily cells' heading) do in their default cells is checked too.
     */
    @Test fun theYesterdayComparisonIsDrawnWholeOrLeftOut() {
        val failures = mutableListOf<String>()
        val unrelated = sortedSetOf<String>()
        val rows = mutableListOf("language\tscale\tstyle\tlayout\tcell\tcomparison\tcondition\toutcome")
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        // The current widget's default cell, then each layout that draws the comparison as a row.
        val cells = listOf(140 to 174, 130 to 150, 245 to 150, 130 to 100, 245 to 100, 130 to 180, 245 to 180, 300 to 200, 300 to 270)
        // 3.3 °C now: yesterday the same, 12.3° warmer and 12.3° colder.
        val yesterdays = listOf(3.3, 15.6, -9.0)
        for ((tag, language) in languages) inSystemLocale(tag) {
            val formats = DeviceWeatherFormats(listOf(tag))
            val conditions = table("conditions", language).sortedByDescending { it.length }
            val grade = table("airGrades", language).minBy { it.length }
            for (scale in listOf(1f, 1.3f)) {
                val config = Configuration(activity.get().resources.configuration).apply { fontScale = scale }
                val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(tag))
                val labels = widgetYesterdayText(context, formats)
                fun data(condition: String, yesterdayT1h: Double, style: WidgetStyle) = display(base, formats, condition, grade, "", style,
                    yesterday = true, labels = labels, yesterdayT1h = yesterdayT1h)
                val shortest = yesterdays.minBy { data("", it, WidgetStyle.CLASSIC).readings!!.comparison.length }
                for ((width, height) in cells) for (style in WidgetStyle.entries) {
                    val layout = layoutFor(width, height)
                    val where = "$tag $scale $style ${width}x$height (${layout.width.value.toInt()}x${layout.height.value.toInt()})"
                    for (yesterdayT1h in yesterdays) for (condition in listOf(conditions.first(), conditions.last())) {
                        // What the layout already gets wrong with the shortest comparison beside the same condition is not
                        // caused by the comparison.
                        val known = check(context, Kind.CURRENT, data(condition, shortest, style), width, height, layout).first
                            .filter { !it.phrase }.map { it.text }.toSet()
                        val shown = data(condition, yesterdayT1h, style)
                        val comparison = shown.readings!!.comparison
                        val (problems, host) = check(context, Kind.CURRENT, shown, width, height, layout)
                        for (problem in problems) when {
                            !problem.phrase && problem.text in known -> Unit
                            // The paper frame around a 42 dp icon and the temperature is wider than a 130–139 dp card: the
                            // temperature ends with an ellipsis wherever the icon keeps 42 dp ("Not changed" in #3370).
                            style == WidgetStyle.PAPER && width < 140 && problem.text == shown.readings.degrees ->
                                unrelated += "$where '$comparison' beside '$condition': ${problem.message}"
                            else -> failures += "$where '$comparison' beside '$condition': ${problem.message}"
                        }
                        val label = host.descendants.filterIsInstance<TextView>().firstOrNull { it.text.toString() == comparison }
                        val outcome = when {
                            label == null -> "omitted"
                            spOf(label) == 13.0 && label.lineCount == 1 -> "default"
                            spOf(label) == 13.0 -> "two lines"
                            else -> "shrunk ${spOf(label)}sp ${label.lineCount} line(s)"
                        }
                        if (label == null && scale == 1f && width to height == 140 to 174)
                            failures += "$where '$comparison' beside '$condition' is left out in the default cell at 1.0"
                        rows += "$tag\t$scale\t$style\t${layout.width.value.toInt()}x${layout.height.value.toInt()}\t${width}x$height\t$comparison\t$condition\t$outcome"
                    }
                }
                // The strip's detail (the comparison beside the temperature, two lines at 12 sp) is only in resized cells and
                // is not changed: what it does is recorded.
                for ((width, height) in listOf(130 to 50, 245 to 50)) for (yesterdayT1h in yesterdays) {
                    val shown = data(conditions.last(), yesterdayT1h, WidgetStyle.CLASSIC)
                    val comparison = shown.readings!!.comparison
                    val (problems, _) = check(context, Kind.CURRENT, shown, width, height, layoutFor(width, height))
                    problems.filter { it.text == comparison }.forEach { unrelated += "$tag $scale CLASSIC ${width}x$height strip: ${it.message}" }
                }
                // The other yesterday texts in their widgets' default cells at 1.0: the daily cells' heading (forecast and
                // clock widgets, 4×2: 293 × 174 dp).
                if (scale == 1f) for (kind in listOf(Kind.FORECAST, Kind.CLOCK)) for (style in WidgetStyle.entries) {
                    val daily = display(base, formats, conditions.last(), grade, "", style, yesterday = true, daily = true, labels = labels)
                    val (problems, _) = check(context, kind, daily, 293, 174, layoutFor(293, 174))
                    val heading = context.getString(R.string.LOC_YESTERDAY)
                    problems.filter { it.text.contains(heading) }.forEach { failures += "$tag 1.0 $kind $style 293x174 daily: ${it.message}" }
                }
            }
        }
        val out = File(project, "../../reports/verification/android-widgets").apply { mkdirs() }
        File(out, "yesterday-fit-outcomes.tsv").writeText(rows.joinToString("\n") + "\n")
        File(out, "yesterday-fit-failures.txt").writeText(failures.joinToString("\n"))
        File(out, "yesterday-fit-unrelated.txt").writeText(unrelated.joinToString("\n"))
        assertTrue("${failures.size} yesterday comparison cases fail (see yesterday-fit-failures.txt); first: ${failures.take(5)}", failures.isEmpty())
    }

    /**
     * The captured defect, rendered: French and Portuguese with "yesterday" on in the default 2×2 current widget
     * (140 × 174 dp) at font scale 1.0, in every style, beside the longest and the shortest condition, for the
     * corpus comparison (−2.3), the same as yesterday and ±12.3. Each card is drawn (Robolectric's native graphics,
     * not a device) to `reports/verification/android-widgets/yesterday-bitmaps/`, and its comparison must be whole.
     */
    @Test fun theCapturedFrenchAndPortugueseComparisonsAppearWhole() {
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        val out = File(project, "../../reports/verification/android-widgets/yesterday-bitmaps").apply { mkdirs() }
        for ((tag, language) in listOf("fr-FR" to "fr", "pt-BR" to "pt")) inSystemLocale(tag) {
            val formats = DeviceWeatherFormats(listOf(tag))
            val context = AppLocale.wrap(activity.get(), listOf(tag))
            val labels = widgetYesterdayText(context, formats)
            val grade = table("airGrades", language).minBy { it.length }
            val conditions = table("conditions", language).let { all -> listOf(all.maxBy { it.length }, all.minBy { it.length }) }
            for (style in WidgetStyle.entries) for (yesterdayT1h in listOf(5.6, 3.3, 15.6, -9.0)) for ((n, condition) in conditions.withIndex()) {
                val shown = display(base, formats, condition, grade, "", style, yesterday = true, labels = labels, yesterdayT1h = yesterdayT1h)
                val comparison = shown.readings!!.comparison
                val (problems, host) = check(context, Kind.CURRENT, shown, 140, 174, layoutFor(140, 174))
                assertTrue("$tag $style '$comparison' beside '$condition': $problems", problems.none { it.text == comparison })
                assertTrue("$tag $style '$comparison' is left out", host.descendants.filterIsInstance<TextView>().any { it.text.toString() == comparison })
                savePng(host, File(out, "$tag-$style-${if (n == 0) "longest" else "shortest"}-condition-$yesterdayT1h.png"))
            }
        }
    }

    /**
     * Draw [host] on a dark wallpaper colour into [file] (Robolectric's native graphics, not a device). Drawing starts
     * an 80 ms animator that never ends while the clock is held, so animators run with no duration while it is drawn.
     */
    private fun savePng(host: AppWidgetHostView, file: File) {
        val scale = android.animation.ValueAnimator::class.java.getMethod("setDurationScale", Float::class.javaPrimitiveType)
        val before = android.animation.ValueAnimator.getDurationScale()
        scale.invoke(null, 0f)
        try {
            val bitmap = android.graphics.Bitmap.createBitmap(host.width, host.height, android.graphics.Bitmap.Config.ARGB_8888)
            android.graphics.Canvas(bitmap).apply { drawColor(0xFF2B2F36.toInt()); host.draw(this) }
            file.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
            shadowOf(Looper.getMainLooper()).idle()
        } finally {
            scale.invoke(null, before)
        }
    }

    /** The store capture's own phrases appear whole in its 2×2 current widget (140 × 174 dp at 420 dpi) at font scale 1.0. */
    @Test fun theCapturedSpanishAndPortugueseConditionsAppearWhole() {
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        for ((tag, condition, grade) in listOf(Triple("es-ES", "Mayormente nublado", "Buena"), Triple("pt-BR", "Predomínio de nuvens", "Boa"))) inSystemLocale(tag) {
            val context = AppLocale.wrap(activity.get(), listOf(tag))
            val data = display(base, DeviceWeatherFormats(listOf(tag)), condition, grade, "")
            val (problems, host) = check(context, Kind.CURRENT, data, 140, 174, layoutFor(140, 174))
            assertTrue("$tag: $problems", problems.isEmpty())
            val label = host.descendants.filterIsInstance<TextView>().singleOrNull { it.text.toString() == condition }
            assertTrue("$tag: '$condition' is drawn", label != null)
            assertTrue("$tag: '$condition' is whole", label!!.layout.getEllipsisCount(label.layout.lineCount - 1) == 0)
            // Two lines, not one smaller line. Two lines at 14 sp do not fit the 130 × 150 dp layout this cell uses (the
            // reading is at least the temperature's height), so the phrase takes 13 sp and the icon gives up 9 dp.
            assertEquals("$tag: '$condition'", Fit(13.0, 2, 33, 12), fitOf(host, condition))
        }
    }

    /**
     * At font scale 1.3 the 2×2 current widget (its 130 × 150 dp layout) has no room for a condition at 12 dp padding. The
     * card gives up padding, down to 6 dp, before the condition is left out, so a short condition is drawn whole in every
     * style; with nothing left out, the padding stays 12 dp.
     */
    @Test fun largeTextTakesCardPaddingBeforeLeavingOutTheCondition() {
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        val config = Configuration(activity.get().resources.configuration).apply { fontScale = 1.3f }
        for ((tag, condition, grade) in listOf(Triple("en-US", "Clear", "Good"), Triple("ko-KR", "맑음", "좋음"))) inSystemLocale(tag) {
            val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(tag))
            val normal = AppLocale.wrap(activity.get(), listOf(tag))
            for (style in WidgetStyle.entries) {
                val data = display(base, DeviceWeatherFormats(listOf(tag)), condition, grade, "", style)
                // What the style gets wrong without a condition (the paper reading's ellipsis) is not about the condition.
                val known = check(context, Kind.CURRENT, display(base, DeviceWeatherFormats(listOf(tag)), "", grade, "", style), 130, 150,
                    DpSize(130.dp, 150.dp)).first.filter { !it.phrase }.map { it.text }
                val (problems, host) = check(context, Kind.CURRENT, data, 130, 150, DpSize(130.dp, 150.dp))
                assertTrue("$tag $style: $problems", problems.none { it.phrase || it.text !in known })
                val drawn = host.descendants.filterIsInstance<TextView>().any { it.text.toString() == condition }
                assertTrue("$tag $style: '$condition' is drawn", drawn)
                assertTrue("$tag $style: the card keeps at least 6 dp padding", cardPadding(host) in 6 until 12)
            }
            val host = check(normal, Kind.CURRENT, display(base, DeviceWeatherFormats(listOf(tag)), condition, grade, ""), 130, 150,
                DpSize(130.dp, 150.dp)).second
            assertTrue("$tag at 1.0 keeps 12 dp padding", cardPadding(host) == 12)
        }
    }

    /** What the current card did with its condition: size in sp and lines (null when left out), sky icon and card padding in dp. */
    private data class Fit(val sp: Double?, val lines: Int, val icon: Int, val padding: Int)

    private fun fitOf(host: AppWidgetHostView, condition: String): Fit {
        val label = host.descendants.filterIsInstance<TextView>().firstOrNull { it.text.toString() == condition }
        val density = host.resources.displayMetrics.density
        val icon = host.descendants.filterIsInstance<android.widget.ImageView>().first { it.width < host.width }
        return Fit(label?.let { spOf(it) }, label?.lineCount ?: 0, (icon.height / density).roundToInt(), cardPadding(host))
    }

    /**
     * The rule's steps in order, in the current card (each case would come out differently if a step were skipped or
     * moved): one line at 14 sp; else two lines at 14 sp; else a smaller size, keeping the 42 dp icon while that gives the
     * same size; else the icon down to 26 dp where that buys a larger size (and no smaller than that size needs); else
     * vertical card padding from 12 dp down to 6 dp, only as far as needed; else left out, with the card unchanged and
     * the condition as the icon's description.
     */
    @Test fun theRuleIsAppliedInOrder() {
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        data class Case(val step: String, val tag: String, val condition: String, val grade: String, val scale: Float,
            val size: Int, val expected: Fit)
        val cases = listOf(
            Case("1 line at the default size", "en-US", "Clear", "Good", 1f, 150, Fit(14.0, 1, 42, 12)),
            Case("2 lines at the default size", "es-ES", "Mayormente nublado", "Buena", 1f, 180, Fit(14.0, 2, 42, 12)),
            Case("smaller, the icon kept", "en-US", "Light rain at times", "Good", 1f, 150, Fit(13.0, 1, 42, 12)),
            Case("the icon traded for a larger size", "en-US", "Heavy rain at times", "Good", 1f, 150, Fit(13.0, 2, 33, 12)),
            Case("card padding, only as far as needed", "en-US", "Clear", "Good", 1.3f, 150, Fit(10.0, 1, 36, 10)),
            Case("left out, the card unchanged", "en-US", "Heavy rain at times", "Good", 1.3f, 150, Fit(null, 0, 42, 12)),
        )
        val wrong = cases.mapNotNull { case ->
            inSystemLocale(case.tag) {
                val config = Configuration(activity.get().resources.configuration).apply { fontScale = case.scale }
                val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(case.tag))
                val data = display(base, DeviceWeatherFormats(listOf(case.tag)), case.condition, case.grade, "")
                val (problems, host) = check(context, Kind.CURRENT, data, 130, case.size, DpSize(130.dp, case.size.dp))
                val fit = fitOf(host, case.condition)
                when {
                    problems.isNotEmpty() -> "${case.step}: $problems"
                    fit != case.expected -> "${case.step}: '${case.condition}' at ${case.scale} is $fit, expected ${case.expected}"
                    else -> null
                }
            }
        }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
    }

    /** What the current card did with the yesterday comparison (size and lines, 0 when left out) and its condition, and its padding. */
    private data class ComparisonFit(val sp: Double?, val lines: Int, val condition: Double?, val padding: Int)

    /**
     * The rule's steps for the yesterday comparison, in the current card (CLASSIC unless named, real locale, 130 dp wide):
     * one line at 13 sp; else two lines; else smaller; else vertical card padding, the comparison before the condition
     * (the condition gives way first); else left out. Each case would come out differently if a step were skipped or
     * moved, or if the condition kept its place before the comparison.
     */
    @Test fun theYesterdayRuleIsAppliedInOrder() {
        val base = WeatherConverter.convert(Json.parseToJsonElement(
            File(project, "../core-domain/src/test/resources/corpus/inputs/kma-seoul.json").readText()))!!
        data class Case(val step: String, val tag: String, val condition: String, val yesterdayT1h: Double, val scale: Float,
            val cell: Pair<Int, Int>, val style: WidgetStyle, val expected: ComparisonFit)
        val cases = listOf(
            Case("1 line at the default size", "fr-FR", "Ciel dégagé", 3.3, 1f, 140 to 174, WidgetStyle.CLASSIC, ComparisonFit(13.0, 1, 14.0, 12)),
            Case("2 lines at the default size, the condition smaller", "fr-FR", "Ciel dégagé", 15.6, 1f, 140 to 174, WidgetStyle.CLASSIC, ComparisonFit(13.0, 2, 12.0, 12)),
            Case("smaller, the condition left out", "es-ES", "Seco", 15.6, 1.3f, 140 to 174, WidgetStyle.CLASSIC, ComparisonFit(11.0, 2, null, 12)),
            Case("card padding, only as far as needed", "es-ES", "Seco", 15.6, 1.3f, 140 to 174, WidgetStyle.PAPER, ComparisonFit(10.0, 2, null, 11)),
            Case("left out", "es-ES", "Seco", 15.6, 1.3f, 130 to 100, WidgetStyle.CLASSIC, ComparisonFit(null, 0, null, 6)),
        )
        val wrong = cases.mapNotNull { case ->
            inSystemLocale(case.tag) {
                val config = Configuration(activity.get().resources.configuration).apply { fontScale = case.scale }
                val context = AppLocale.wrap(activity.get().createConfigurationContext(config), listOf(case.tag))
                val formats = DeviceWeatherFormats(listOf(case.tag))
                val data = display(base, formats, case.condition, "", "", case.style, yesterday = true,
                    labels = widgetYesterdayText(context, formats), yesterdayT1h = case.yesterdayT1h)
                val comparison = data.readings!!.comparison
                val (width, height) = case.cell
                val (problems, host) = check(context, Kind.CURRENT, data, width, height, layoutFor(width, height))
                val labels = host.descendants.filterIsInstance<TextView>().toList()
                val row = labels.firstOrNull { it.text.toString() == comparison }
                val fit = ComparisonFit(row?.let { spOf(it) }, row?.lineCount ?: 0,
                    labels.firstOrNull { it.text.toString() == case.condition }?.let { spOf(it) }, cardPadding(host))
                when {
                    problems.any { it.phrase } -> "${case.step}: $problems"
                    fit != case.expected -> "${case.step}: '$comparison' beside '${case.condition}' at ${case.scale} in ${case.style} " +
                        "${width}x$height is $fit, expected ${case.expected}"
                    else -> null
                }
            }
        }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
    }

    private fun display(base: JsonObject, formats: DeviceWeatherFormats, condition: String, grade: String, summary: String,
        style: WidgetStyle = WidgetStyle.CLASSIC, yesterday: Boolean = false, daily: Boolean = false,
        labels: YesterdayText = YesterdayText("", ""), yesterdayT1h: Double? = null): Display {
        val observed = base["currentWeather"]!!.jsonObject
        val current = if (yesterdayT1h == null) observed else JsonObject(observed + ("yesterday" to
            JsonObject(observed["yesterday"]!!.jsonObject + ("t1h" to JsonPrimitive(yesterdayT1h)))))
        val air = JsonObject(mapOf("aqiGrade" to JsonPrimitive(3), "aqiStr" to JsonPrimitive(grade), "aqiValue" to JsonPrimitive(120),
            "pm10Value" to JsonPrimitive(24), "pm25Value" to JsonPrimitive(12), "o3Value" to JsonPrimitive(0.035)))
        val weather = JsonObject(base - "airInfo" - "airInfoList" + ("currentWeather" to JsonObject(current + mapOf(
            "weather" to JsonPrimitive(condition), "summaryAir" to JsonPrimitive(summary), "arpltn" to air))))
        return Display("current", "Seoul", daily = daily, yesterday = yesterday, style = style,
            readings = WidgetReadings(weather, "C", labels, formats),
            updated = "12/5/2026, 7:31", shortTime = "7:31", timeZoneId = "Asia/Seoul")
    }

    /** A label drawn wrongly or missing; [phrase] marks the server phrases this test is about. */
    private class Problem(val text: String, val phrase: Boolean, val message: String) {
        override fun toString() = message
    }

    private fun check(context: Context, kind: Kind, data: Display, width: Int, height: Int, layout: DpSize): Pair<List<Problem>, AppWidgetHostView> {
        val host = render(context, kind, data, width, height, layout)
        val weather = data.readings!!
        val phrases = setOf(weather.condition, weather.airGrade, weather.airName, weather.airSummary) +
            listOfNotNull(weather.comparison.takeIf { data.yesterday && it.isNotBlank() })
        val labels = host.descendants.filterIsInstance<TextView>().filter { it.text.isNotEmpty() }.toList()
        val card = Rect(0, 0, host.width, host.height)
        val found = mutableListOf<Problem>()
        for (label in labels) {
            val text = label.text.toString()
            fun fail(message: String) { found += Problem(text, text.trim() in phrases, "'$text' $message") }
            val bounds = Rect(0, 0, label.width, label.height).also { host.offsetDescendantRectToMyCoords(label, it) }
            val lines = label.layout
            val visible = Rect()
            when {
                bounds.isEmpty || !card.contains(bounds) -> fail("at $bounds is outside the card $card")
                lines.height > label.height -> fail("is clipped: text ${lines.height} px in ${label.height} px")
                text == data.title -> Unit // A place name may end with an ellipsis.
                (0 until lines.lineCount).any { lines.getEllipsisCount(it) > 0 } -> fail("ends with an ellipsis")
                lines.getLineEnd(lines.lineCount - 1) != text.length -> fail("stops at ${lines.getLineEnd(lines.lineCount - 1)} of ${text.length}")
                else -> {
                    val drawn = Rect(
                        label.compoundPaddingLeft + floor((0 until lines.lineCount).minOf(lines::getLineLeft)).toInt(),
                        label.totalPaddingTop,
                        label.compoundPaddingLeft + ceil((0 until lines.lineCount).maxOf(lines::getLineRight)).toInt(),
                        label.totalPaddingTop + lines.height,
                    )
                    if (!label.getLocalVisibleRect(visible) || !visible.contains(drawn)) fail("is clipped by the card: drawn $drawn, visible $visible")
                    else {
                        val box = Rect(drawn).also { host.offsetDescendantRectToMyCoords(label, it) }
                        outsideCorner(box, card, cornerRadius(context, data.style))?.let { fail("at $box crosses the card's rounded corner at $it") }
                    }
                }
            }
        }
        val texts = labels.map { it.text.toString().trim() }
        val descriptions = host.descendants.mapNotNull { it.contentDescription?.toString() }.toSet()
        fun shows(value: String?, what: String) {
            if (value != null && value !in texts) found += Problem(value, false, "$what '$value' is missing from $texts")
        }
        val compact = layout.width < 130.dp
        val strip = layout.height < 100.dp
        val roomy = layout.height >= 150.dp
        val wide = layout.width >= 245.dp
        if (!compact && !strip) shows(data.title, "the place")
        val condition = weather.condition
        when (kind) {
            Kind.CURRENT -> if (!compact && !strip) {
                shows(weather.days.first { it.offset == 0 }.value, "the low/high")
                if (roomy && condition !in texts && condition !in descriptions)
                    found += Problem(condition, true, "the left-out condition '$condition' is not the icon's description")
            }
            Kind.CLOCK -> if (wide && roomy && condition !in texts && condition !in descriptions)
                found += Problem(condition, true, "the left-out condition '$condition' is not the icon's description")
            Kind.AIR -> if (!strip) {
                shows(weather.airIndex, "the index")
                if (weather.airName !in texts && weather.airName !in descriptions)
                    found += Problem(weather.airName!!, true, "the left-out grade '${weather.airName}' is not the face's description")
            }
            else -> Unit
        }
        return found to host
    }

    /** A label's size in sp through the font scale's own (non-linear since API 34) conversion. */
    private fun spOf(label: TextView) = (android.util.TypedValue.deriveDimension(android.util.TypedValue.COMPLEX_UNIT_SP, label.textSize,
        label.resources.displayMetrics) * 10).roundToInt() / 10.0

    /** The card's corner radius in px (`StyledPanel`'s frame). */
    private fun cornerRadius(context: Context, style: WidgetStyle) =
        (if (style == WidgetStyle.BLUE) 24 else 17) * context.resources.displayMetrics.density

    /** A corner of [box] that lies outside the card's rounded outline, or null when the whole box is inside. */
    private fun outsideCorner(box: Rect, card: Rect, radius: Float): Pair<Int, Int>? {
        val corners = listOf(box.left to box.top, box.right to box.top, box.left to box.bottom, box.right to box.bottom)
        return corners.firstOrNull { (x, y) ->
            val cx = when { x < card.left + radius -> card.left + radius; x > card.right - radius -> card.right - radius; else -> return@firstOrNull false }
            val cy = when { y < card.top + radius -> card.top + radius; y > card.bottom - radius -> card.bottom - radius; else -> return@firstOrNull false }
            (x - cx) * (x - cx) + (y - cy) * (y - cy) > radius * radius
        }
    }

    /** The card's vertical padding in dp: the first view inside the host that carries padding is the card's frame. */
    private fun cardPadding(host: AppWidgetHostView) = host.descendants.firstOrNull { it.paddingTop > 0 || it.paddingLeft > 0 }
        ?.let { (it.paddingTop / it.resources.displayMetrics.density).roundToInt() } ?: 0

    private fun outcomesOf(context: Context, host: AppWidgetHostView, kind: Kind, layout: DpSize, cell: Pair<Int, Int>, scale: Float,
        tag: String, data: Display, condition: String, grade: String): List<Outcome> {
        val weather = data.readings!!
        val labels = host.descendants.filterIsInstance<TextView>().toList()
        val strip = layout.height < 100.dp
        val roomy = layout.height >= 150.dp
        fun outcome(slot: Slot, phrase: String?, paired: String): Outcome? = phrase?.takeIf { it.isNotBlank() }?.let { text ->
            val paint = android.text.TextPaint().apply {
                textSize = android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, slot.size.toFloat(), context.resources.displayMetrics)
                textLocale = context.resources.configuration.locales[0]
            }
            val label = labels.firstOrNull { it.text.toString().trim() == text }
            val result = if (label == null) "omitted" else {
                val sp = spOf(label)
                when {
                    sp == slot.size.toDouble() && label.lineCount == 1 -> "default"
                    sp == slot.size.toDouble() -> "wrapped"
                    else -> "shrunk ${sp}sp ${label.lineCount} line(s)"
                }
            }
            Outcome(kind, layout, cell, scale, tag, slot, text, paired, result, paint.measureText(text) / context.resources.displayMetrics.density,
                cardPadding(host))
        }
        return when (kind) {
            Kind.CURRENT -> listOfNotNull(outcome(Slot.CONDITION_CURRENT, condition, grade), outcome(Slot.AIR_LINE, weather.airGrade, condition))
            Kind.CLOCK -> listOfNotNull(outcome(Slot.CONDITION_CLOCK, condition, ""))
            Kind.AIR -> if (strip) listOfNotNull(outcome(Slot.AIR_STRIP, weather.airGrade, ""))
                else listOfNotNull(outcome(if (roomy) Slot.GRADE_CARD else Slot.GRADE_SMALL, grade, ""),
                    outcome(Slot.SUMMARY, weather.airSummary?.takeIf { roomy && layout.width >= 245.dp }, ""))
            else -> emptyList()
        }
    }

    private fun writeOutcomes(out: File, outcomes: List<Outcome>) {
        val rows = outcomes.map { o ->
            listOf(o.kind, o.slot, "${o.layout.width.value.toInt()}x${o.layout.height.value.toInt()}", "${o.cell.first}x${o.cell.second}",
                o.scale, o.tag, o.phrase, o.pairedWith, o.result, o.phrase.length, "%.1f".format(java.util.Locale.ROOT, o.widthDp),
                o.padding).joinToString("\t")
        }.distinct()
        File(out, "phrase-fit-outcomes.tsv").writeText((listOf("widget\tslot\tlayout\tcell\tscale\tlanguage\tphrase\tbeside\toutcome\tchars\twidth_dp_at_default_size\tcard_padding_dp") + rows).joinToString("\n") + "\n")
        // Per slot, layout and scale: the widest phrase still drawn and the narrowest one left out.
        val budgets = outcomes.groupBy { Triple(it.slot, "${it.layout.width.value.toInt()}x${it.layout.height.value.toInt()}", it.scale) }.map { (key, group) ->
            val shown = group.filter { it.drawn }.maxByOrNull { it.widthDp }
            val omitted = group.filter { !it.drawn }.minByOrNull { it.widthDp }
            listOf(key.first, key.second, key.third,
                shown?.let { "${it.tag} '${it.phrase}' ${it.phrase.length} chars %.1f dp".format(java.util.Locale.ROOT, it.widthDp) } ?: "-",
                omitted?.let { "${it.tag} '${it.phrase}' ${it.phrase.length} chars %.1f dp".format(java.util.Locale.ROOT, it.widthDp) } ?: "-",
            ).joinToString("\t")
        }.sorted()
        File(out, "phrase-fit-budgets.tsv").writeText((listOf("slot\tlayout\tscale\twidest_drawn\tnarrowest_left_out") + budgets).joinToString("\n") + "\n")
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

/** 22:58 in Seoul on 28 December 2026: the widest time and date the clock cards draw. */
internal val WIDEST_TIME = java.time.Instant.parse("2026-12-28T13:58:00Z").toEpochMilli()
