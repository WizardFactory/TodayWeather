package net.wizardfactory.todayweather.widget

import android.annotation.SuppressLint
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.text.BoringLayout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.util.TypedValue
import android.widget.RemoteViews
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.compose.ui.graphics.toArgb
import androidx.glance.ColorFilter
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.layout.size
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.AndroidRemoteViews
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.height
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.width
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import java.util.Date
import java.util.Calendar
import java.util.TimeZone
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.TodayWeatherApp
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartFormats

internal enum class Kind { CURRENT, FORECAST, CLOCK, AIR }
private val revisionKey = longPreferencesKey("weatherRevision")

/** Invalidating state also refreshes Glance sessions that are still alive when the worker finishes. */
internal suspend fun redrawWidget(context: Context, id: Int) {
    val provider = AppWidgetManager.getInstance(context).getAppWidgetInfo(id)?.provider ?: return
    val kind = when (provider.className) {
        CurrentReceiver::class.java.name -> Kind.CURRENT
        ForecastReceiver::class.java.name -> Kind.FORECAST
        ClockReceiver::class.java.name -> Kind.CLOCK
        AirReceiver::class.java.name -> Kind.AIR
        else -> return
    }
    val glanceId = GlanceAppWidgetManager(context).getGlanceIdBy(id)
    updateAppWidgetState(context, glanceId) { it[revisionKey] = (it[revisionKey] ?: 0L) + 1 }
    WeatherWidget(kind).update(context, glanceId)
}

abstract class WeatherReceiver : GlanceAppWidgetReceiver() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, manager, appWidgetIds)
        WidgetRefresh.enqueue(context)
    }
    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        appWidgetIds.forEach { WidgetOptions.remove(context, it) }
        super.onDeleted(context, appWidgetIds)
    }
}
class CurrentReceiver : WeatherReceiver() { override val glanceAppWidget: GlanceAppWidget = WeatherWidget(Kind.CURRENT) }
class ForecastReceiver : WeatherReceiver() { override val glanceAppWidget: GlanceAppWidget = WeatherWidget(Kind.FORECAST) }
class ClockReceiver : WeatherReceiver() { override val glanceAppWidget: GlanceAppWidget = WeatherWidget(Kind.CLOCK) }
class AirReceiver : WeatherReceiver() { override val glanceAppWidget: GlanceAppWidget = WeatherWidget(Kind.AIR) }

/** Rebuild the widget resources from cached weather when the device locale changes. */
class WidgetLocaleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_LOCALE_CHANGED) WidgetRefresh.enqueueLocaleRedraw(context)
    }
}

internal data class Display(
    val placeKey: String? = null, val title: String = "", val daily: Boolean = false, val yesterday: Boolean = false,
    val style: WidgetStyle = WidgetStyle.CLASSIC, val readings: WidgetReadings? = null, val updated: String = "", val shortTime: String = "", val message: Int? = null,
    val manualRefresh: Boolean = false, val timeZoneId: String? = null,
)

/** The widget's yesterday comparison: the translated labels, and [formats] for the difference's decimal separator. */
internal fun widgetYesterdayText(context: Context, formats: ChartFormats): YesterdayText =
    YesterdayText(context.getString(R.string.LOC_SAME_AS_YESTERDAY), context.getString(R.string.LOC_THAN_YESTERDAY), formats)
/** A place without a cached reading yet: its tap still opens the forecast the widget is set to (#3487). */
internal fun waitingDisplay(options: WidgetOptions, key: String, title: String) = Display(key, title, daily = options.daily,
    style = options.style, message = R.string.widget_display_no_weather, manualRefresh = options.manualRefresh)

/**
 * A widget whose place the app no longer has (#3487): it keeps the configured key, so its tap offers the saved places
 * instead of only opening the app; a widget following the selection has none.
 */
internal fun missingDisplay(options: WidgetOptions) =
    Display(options.placeKey, style = options.style, message = R.string.widget_display_no_place)

private suspend fun loadDisplay(context: Context, id: Int): Display {
    val options = WidgetOptions.read(context, id)
    if (!WidgetAccess.allowed(context)) return Display(options.placeKey, style = options.style, message = R.string.widget_display_expired)
    val app = context.applicationContext as TodayWeatherApp
    val state = app.appState.state.filterNotNull().first()
    val place = WidgetOptions.resolve(state, options.placeKey) ?: return missingDisplay(options)
    val entry = app.weather.cachedForWidget(place)
    val title = place.name?.takeIf(String::isNotBlank) ?: place.address ?: context.getString(R.string.app_name)
    if (entry == null) return waitingDisplay(options, WidgetOptions.key(place), title)
    val loaded = Date(entry.loadedAt)
    val formats = DeviceWeatherFormats()
    val labels = widgetYesterdayText(context, formats)
    val deviceZone = TimeZone.getDefault()
    val time = formats.dateTime(deviceZone).format(loaded)
    val today = Calendar.getInstance()
    val day = Calendar.getInstance().apply { timeInMillis = entry.loadedAt }
    val sameDay = today.get(Calendar.YEAR) == day.get(Calendar.YEAR) && today.get(Calendar.DAY_OF_YEAR) == day.get(Calendar.DAY_OF_YEAR)
    val shortTime = if (sameDay) formats.time(deviceZone).format(loaded) else formats.shortDate(deviceZone).format(loaded)
    return Display(WidgetOptions.key(place), title, options.daily, options.yesterday, options.style,
        WidgetReadings(entry.weather, entry.temperatureUnit, labels, formats), time, shortTime,
        manualRefresh = options.manualRefresh, timeZoneId = entry.timeZoneId)
}

private class WeatherWidget(private val kind: Kind) : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(DpSize(48.dp, 50.dp), DpSize(130.dp, 50.dp),
        DpSize(245.dp, 50.dp), DpSize(130.dp, 100.dp),
        DpSize(245.dp, 100.dp), DpSize(130.dp, 150.dp), DpSize(200.dp, 150.dp),
        DpSize(245.dp, 150.dp), DpSize(300.dp, 150.dp),
        DpSize(130.dp, 180.dp), DpSize(245.dp, 180.dp), DpSize(300.dp, 180.dp),
        DpSize(245.dp, 200.dp), DpSize(300.dp, 200.dp),
        DpSize(245.dp, 270.dp), DpSize(300.dp, 270.dp)))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val localized = AppLocale.wrap(context)
        val widgetId = GlanceAppWidgetManager(context).getAppWidgetId(id)
        provideContent {
            val revision = currentState<Preferences>()[revisionKey]
            key(revision) {
                val display by produceState<Display?>(null) { value = loadDisplay(localized, widgetId) }
                val shown = if (WidgetAccess.allowed(context)) display else WidgetOptions.read(context, widgetId).let {
                    Display(it.placeKey, style = it.style, message = R.string.widget_display_expired)
                }
                Panel(localized, kind, shown)
            }
        }
    }
}

private val localStyle = staticCompositionLocalOf { WidgetStyle.CLASSIC }
private val primary: ColorProvider @Composable get() = ColorProvider(localStyle.current.ink)
private val secondary: ColorProvider @Composable get() = ColorProvider(localStyle.current.muted)

@Composable
private fun Label(value: String, size: Int, color: ColorProvider = primary, lines: Int = 1, bold: Boolean = false, align: TextAlign = TextAlign.Start) {
    if (value.isNotBlank()) Text(value, maxLines = lines, style = TextStyle(fontSize = size.sp, color = color, textAlign = align,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal))
}

@Composable
internal fun Panel(context: Context, kind: Kind, data: Display?) {
    CompositionLocalProvider(localStyle provides (data?.style ?: WidgetStyle.CLASSIC)) {
        StyledPanel(context, kind, data)
    }
}

@Composable
private fun StyledPanel(context: Context, kind: Kind, data: Display?) {
    val style = localStyle.current
    val size = LocalSize.current
    val compact = size.width < 130.dp
    val wide = size.width >= 245.dp
    val roomy = size.height >= 150.dp
    val strip = size.height < 100.dp
    val forecastPanel = kind == Kind.CLOCK || kind == Kind.FORECAST
    val cardPadding = when {
        strip || (forecastPanel && size.height < 180.dp) -> 1.dp
        forecastPanel && size.height < 200.dp -> 3.dp
        roomy -> 12.dp
        else -> 6.dp
    }
    // The tab a tap on the widget opens (#3487): a forecast widget's configured mode, also before its weather is cached; a
    // clock's only where its first forecast row shows; Air's overview. Setup, expired and loading keep the plain open.
    val panelView = if (data?.placeKey == null || (data.message != null && data.message != R.string.widget_display_no_weather)) {
        null
    } else when (kind) {
        Kind.FORECAST -> forecastView(data.daily)
        Kind.CLOCK -> if (wide && !strip && data.readings?.forecastCells(data.daily, data.yesterday)?.isNotEmpty() == true) {
            forecastView(data.daily)
        } else null
        Kind.AIR -> WeatherView.AIR
        Kind.CURRENT -> null
    }
    val action = actionStartActivity(WidgetOptions.openIntent(context, data?.placeKey, kind, panelView))
    val horizontalPadding = when { compact -> 3.dp; wide -> 16.dp; else -> 10.dp }
    val contentWidth = size.width - drawnPadding(context, horizontalPadding) * 2
    fun frame(verticalPadding: Dp) = GlanceModifier.fillMaxSize().cornerRadius(if (style == WidgetStyle.BLUE) 24.dp else 17.dp)
        .background(style.background).clickable(action).padding(horizontal = horizontalPadding, vertical = verticalPadding)
    if (data == null || data.message != null) {
        val message = when {
            data == null -> R.string.app_name
            data.message == R.string.widget_display_expired && compact -> R.string.widget_display_expired_compact
            data.message == R.string.widget_display_expired && !wide && !strip -> R.string.widget_display_expired_card
            else -> data.message ?: R.string.app_name
        }
        Box(frame(cardPadding), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                if (data?.manualRefresh == true && message == R.string.widget_display_no_weather) {
                    if (!compact && !strip) Label(data.title, 14, bold = true)
                    RefreshStamp(context, data)
                    return@Column
                }
                Label(context.getString(message), when { compact -> 12; wide -> 19; else -> 16 },
                    lines = if (strip) 3 else 5, bold = true, align = TextAlign.Center)
                if (wide && roomy && data?.message == R.string.widget_display_expired) {
                    Box(GlanceModifier.padding(top = 9.dp)) {
                        Box(GlanceModifier.cornerRadius(14.dp).background(style.surface).padding(horizontal = 12.dp, vertical = 4.dp)) {
                            Label(context.getString(R.string.widget_style_open), 13, bold = true)
                        }
                    }
                }
            }
        }
        return
    }
    val weather = data.readings ?: return
    val card = !compact && !strip
    // The current card: the reading, condition and air line share what the place, low/high and yesterday rows leave.
    val temperatureSize = if (wide) 33 else 24
    val range = weather.days.find { it.offset == 0 }?.value.orEmpty()
    // The yesterday comparison, the row the user opted into: one line at 13 sp, as before, where TextView draws it whole
    // in the width (its width rounded up to whole pixels); otherwise two lines, then smaller, in the height the place,
    // reading and low/high rows leave, else left out.
    val comparisonLine = data.yesterday && (weather.comparison.isBlank() ||
        textWidth(context, weather.comparison, 13).value * context.resources.displayMetrics.density <=
            (contentWidth.value * context.resources.displayMetrics.density).toInt() + 0.01f)
    fun currentAt(verticalPadding: Dp): CurrentPlan {
        val temperature = lineHeight(context, temperatureSize, bold = true, text = weather.degrees.ifEmpty { weather.current })
        val art = skyArtwork(weather.sky) != null
        val frame = if (style == WidgetStyle.PAPER) drawnPadding(context, 3.dp) * 2 else 0.dp
        // Rows are whole pixels: keep one for their rounding.
        val pixel = (1 / context.resources.displayMetrics.density).dp
        fun comparisonIn(height: Dp) = if (!data.yesterday || comparisonLine) null else fitPhrase(context, weather.comparison, contentWidth, 13, height = height)
        if (!roomy) return CurrentPlan(26, null, null, "", comparisonIn(size.height - drawnPadding(context, verticalPadding) * 2 -
            headerHeight(context, data, 13) - maxOf(if (art) 26.dp else 0.dp, temperature) - frame - lineHeight(context, 14, text = range) - pixel))
        val rest = size.height - drawnPadding(context, verticalPadding) * 2 - headerHeight(context, data, 15) - lineHeight(context, 17, text = range) -
            (if (comparisonLine) lineHeight(context, 13, text = weather.comparison) else 0.dp) -
            (if (wide && data.yesterday) weather.days.find { it.offset == -1 }?.let {
                lineHeight(context, 14, text = context.getString(R.string.LOC_YESTERDAY) + " " + it.value) } ?: 0.dp else 0.dp) -
            frame - pixel
        // The comparison comes before the condition: it takes what it needs beside the smallest reading, the condition the rest.
        val comparison = comparisonIn(rest - maxOf(if (art) SMALLEST_CURRENT_ICON.dp else 0.dp, temperature))
        return planCurrent(context, weather, data.yesterday, contentWidth, rest - (comparison?.height ?: 0.dp), temperature)
            .copy(comparison = comparison)
    }
    // The air card: the number row (with the grade word) and the summary share what the place, heading and pollutant rows leave.
    val airCodes = if (wide) listOf("pm25" to "PM2.5", "pm10" to "PM10", "o3" to "O₃") else listOf("pm10" to "PM10", "pm25" to "PM2.5")
    val airValues = airCodes.mapNotNull { (code, title) -> weather.pollutant(code)?.let { Triple(code, title, it) } }
    val airHeading = context.getString(R.string.widget_display_air) + " · AQI"
    val face = when (weather.airLevel) {
        1 -> R.drawable.widget_ic_sentiment_satisfied_white_48dp
        2 -> R.drawable.widget_ic_sentiment_neutral_white_48dp
        3 -> R.drawable.widget_ic_sentiment_dissatisfied_white_48dp
        4, 5, 6 -> R.drawable.widget_ic_sentiment_very_dissatisfied_white_48dp
        else -> null
    }
    val faceSize = if (roomy) 32.dp else 19.dp
    val index = weather.airIndex ?: "–"
    val indexSize = if (roomy) 27 else 17
    val gradeGap = textWidth(context, "  ", if (roomy) 14 else 12)
    fun airAt(verticalPadding: Dp): AirPlan {
        val numberRow = maxOf(lineHeight(context, indexSize, bold = true, text = index), faceSize)
        val pollutantRows = if (!wide && roomy) airValues.fold(0.dp) { sum, (_, title, value) ->
            sum + maxOf(lineHeight(context, 13, text = title), lineHeight(context, 14, bold = true, text = value)) }
            else if (airValues.isEmpty()) 0.dp else airValues.maxOf { (_, title, value) ->
                lineHeight(context, 12, text = title) + lineHeight(context, if (wide) 15 else 13, bold = true, text = value) }
        val rest = size.height - drawnPadding(context, verticalPadding) * 2 - headerHeight(context, data, if (roomy) 15 else 13) -
            (if (roomy) lineHeight(context, 12, text = airHeading) else 0.dp) - pollutantRows
        val summary = if (roomy && wide) weather.airSummary?.let { fitPhrase(context, it, contentWidth, 13, height = rest - numberRow) } else null
        // The grade word wraps beside the number, no taller than it; left out, the face names the grade.
        val grade = weather.airName?.let {
            fitPhrase(context, it, contentWidth - (if (face != null) faceSize else 0.dp) -
                textWidth(context, index, indexSize, bold = true) - gradeGap, if (roomy) 14 else 12,
                height = minOf(numberRow, rest - (summary?.height ?: 0.dp)))
        }
        return AirPlan(summary, grade)
    }
    // A phrase that would be left out first takes height from the card's vertical padding, no more than it needs.
    val (verticalPadding, cardPlan) = when {
        !card -> cardPadding to null
        // A left-out yesterday comparison counts twice: the row the user opted into keeps its place before the condition.
        kind == Kind.CURRENT -> leastPadding(cardPadding, ::currentAt) { plan ->
            (if (roomy && weather.condition.isNotBlank() && plan.condition == null) 1 else 0) +
                (if (roomy && data.yesterday && !comparisonLine && plan.comparison == null) 2 else 0) +
                (if (roomy && !data.yesterday && weather.airGrade.isNotBlank() && (plan.air == null || plan.airText != weather.airGrade)) 1 else 0)
        }
        kind == Kind.AIR -> leastPadding(cardPadding, ::airAt) { plan ->
            (if (roomy && wide && weather.airSummary != null && plan.summary == null) 1 else 0) +
                (if (weather.airName != null && plan.grade == null) 1 else 0)
        }
        else -> cardPadding to null
    }
    Column(frame(verticalPadding), verticalAlignment = Alignment.CenterVertically,
        horizontalAlignment = if (compact) Alignment.CenterHorizontally else Alignment.Start) {
        if (compact) {
            Label(data.title, 10, primary, bold = true)
            Label(weather.compact.ifEmpty { "–" }, 13, bold = true)
            RefreshStamp(context, data)
            return@Column
        }
        if (strip) {
            Strip(context, kind, data, weather, wide, contentWidth)
            return@Column
        }
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(GlanceModifier.defaultWeight()) { Label(data.title, if (roomy) 15 else 13, bold = true) }
            RefreshStamp(context, data)
        }
        Column(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
            when (kind) {
                Kind.CURRENT -> {
                    val center = if (style == WidgetStyle.BLUE) Alignment.Start else Alignment.CenterHorizontally
                    val align = if (style == WidgetStyle.BLUE) TextAlign.Start else TextAlign.Center
                    val plan = cardPlan as CurrentPlan
                    Column(GlanceModifier.fillMaxWidth().defaultWeight(), horizontalAlignment = center, verticalAlignment = Alignment.CenterVertically) {
                        val surround = if (style == WidgetStyle.PAPER) GlanceModifier.cornerRadius(12.dp).background(style.surface)
                            .padding(horizontal = 6.dp, vertical = 3.dp) else GlanceModifier
                        Row(surround, verticalAlignment = Alignment.CenterVertically) {
                            Reading(weather, temperatureSize, plan.icon)
                        }
                        plan.condition?.let { PhraseLabel(weather.condition, it, 14, align) }
                    }
                    Column(GlanceModifier.fillMaxWidth(), horizontalAlignment = center) {
                        Label(range, if (roomy) 17 else 14)
                        if (data.yesterday) {
                            if (comparisonLine) Label(weather.comparison, 13, secondary)
                            else plan.comparison?.let { PhraseLabel(weather.comparison, it, 13, align) }
                            if (wide && roomy) weather.days.find { it.offset == -1 }?.let {
                                Label(context.getString(R.string.LOC_YESTERDAY) + " " + it.value, 14, secondary)
                            }
                        } else plan.air?.let { PhraseLabel(plan.airText, it, 12, align) }
                    }
                }
                Kind.CLOCK -> {
                    if (wide) {
                        val clockSize = when { !roomy -> 19; style == WidgetStyle.BLUE -> 23; size.width < 300.dp -> 25; else -> 31 }
                        val dated = roomy && data.timeZoneId != null
                        // The condition wraps under the reading in the width the clock leaves and the height the forecast row leaves.
                        val condition = if (!roomy || weather.condition.isBlank()) null else {
                            val clockWidth = clockWidth(context, clockSize, dated, paper = style == WidgetStyle.PAPER)
                            val reading = maxOf(37.dp.takeIf { skyArtwork(weather.sky) != null } ?: 0.dp, lineHeight(context, 25, bold = true))
                            val forecast = cellsHeight(context, weather, data.daily, inlineIcon = size.height < 180.dp, style) +
                                (if (size.height >= 270.dp) cellsHeight(context, weather, !data.daily, inlineIcon = false, style) else 0.dp)
                            val row = size.height - drawnPadding(context, verticalPadding) * 2 - headerHeight(context, data, 15) - forecast
                            // The paper style frames the reading and condition with 7 dp on each side.
                            val width = contentWidth - clockWidth - (if (style == WidgetStyle.PAPER) drawnPadding(context, 7.dp) * 2 else 0.dp)
                            fitPhrase(context, weather.condition, width, 12,
                                height = row - reading - (if (style == WidgetStyle.PAPER) drawnPadding(context, 3.dp) * 2 else 0.dp))
                                ?.let { it to width }
                        }
                        Row(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
                            if (style == WidgetStyle.BLUE) WeatherBlock(context, weather, roomy, wide, condition?.first, condition?.second)
                            Column(GlanceModifier.defaultWeight(), horizontalAlignment = if (style == WidgetStyle.BLUE) Alignment.End else Alignment.Start) {
                                if (dated) ClockDate(context, data.timeZoneId!!, style == WidgetStyle.BLUE)
                                Clock(context, data.timeZoneId, clockSize, alignEnd = style == WidgetStyle.BLUE)
                            }
                            if (style != WidgetStyle.BLUE) WeatherBlock(context, weather, roomy, wide, condition?.first, condition?.second)
                        }
                        Cells(context, weather, data.daily, data.yesterday, true, inlineIcon = size.height < 180.dp, dense = true)
                        if (size.height >= 270.dp) Cells(context, weather, !data.daily, data.yesterday, true, dense = true,
                            modifier = GlanceModifier.clickable(actionStartActivity(
                                WidgetOptions.openIntent(context, data.placeKey, kind, forecastView(!data.daily)))))
                    } else {
                        Clock(context, data.timeZoneId, if (roomy) 25 else 18)
                        Row(verticalAlignment = Alignment.CenterVertically) { Reading(weather, if (roomy) 20 else 15, 28) }
                    }
                }
                Kind.FORECAST -> {
                    if (roomy) Row(verticalAlignment = Alignment.CenterVertically) { Reading(weather, 20, 25) }
                    val dense = size.height < 180.dp
                    // A second date line consumes the space reserved for the low/high row in these cards.
                    val fitWidth = contentWidth.takeIf {
                        !data.daily || (dense && wide && context.resources.configuration.fontScale > 1f)
                    }
                    Cells(context, weather, data.daily, data.yesterday, wide, dense = dense, fitWidth = fitWidth)
                }
                Kind.AIR -> {
                    val (summary, grade) = cardPlan as AirPlan
                    val values = airValues
                    Column(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
                        if (roomy) Label(airHeading, 12, secondary)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (face != null) Image(ImageProvider(face), weather.airName.takeIf { grade == null }, GlanceModifier.size(faceSize),
                                colorFilter = ColorFilter.tint(primary))
                            Label(index, indexSize, bold = true)
                            when {
                                grade == null -> Unit
                                grade.lines == 1 && grade.size == (if (roomy) 14 else 12) -> Label("  " + weather.airName, grade.size, secondary)
                                else -> Column(GlanceModifier.defaultWeight().padding(start = gradeGap)) {
                                    Label(weather.airName.orEmpty(), grade.size, secondary, lines = grade.lines)
                                }
                            }
                        }
                    }
                    if (!wide && roomy) {
                        for ((code, title, value) in values) {
                            Row(GlanceModifier.fillMaxWidth().openAirMetric(context, data, code), verticalAlignment = Alignment.CenterVertically) {
                                Column(GlanceModifier.defaultWeight()) { Label(title, 13, secondary) }
                                Label(value, 14, bold = true)
                            }
                        }
                    } else {
                        Row(GlanceModifier.fillMaxWidth()) {
                            for ((code, title, value) in values) {
                                Column(GlanceModifier.defaultWeight().openAirMetric(context, data, code)) {
                                    Label(title, 12, secondary)
                                    Label(value, if (wide) 15 else 13, bold = true)
                                }
                            }
                        }
                    }
                    summary?.let { Label(weather.airSummary.orEmpty(), it.size, secondary, lines = 2) }
                }
            }
        }
    }
}

/** The height of the place and update-time row. */
private fun headerHeight(context: Context, data: Display, titleSize: Int): Dp =
    maxOf(lineHeight(context, titleSize, bold = true, text = data.title), if (data.manualRefresh && data.placeKey != null) 26.dp
        else lineHeight(context, 11, text = context.getString(R.string.widget_refresh_stamp, data.shortTime)))

private val refreshPlace = ActionParameters.Key<String>("weather_refresh_place")

class ManualWeatherRefreshAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val placeKey = parameters[refreshPlace] ?: return
        val id = GlanceAppWidgetManager(context).getAppWidgetId(glanceId)
        WidgetRefresh.enqueueManual(context, id, placeKey)
    }
}

@Composable
private fun RefreshStamp(context: Context, data: Display) {
    val size = LocalSize.current
    val compact = size.width < 130.dp
    val strip = size.height < 100.dp
    val time = if (strip && size.width >= 245.dp) data.updated else data.shortTime
    val fontSize = if (compact || strip) 9 else 11
    val fullStamp = context.getString(R.string.widget_refresh_stamp, time)
    val metrics = context.resources.displayMetrics
    val paint = TextPaint().apply { textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, fontSize.toFloat(), metrics) }
    val stamp = if (compact || paint.measureText(fullStamp) > size.width.value * metrics.density * 0.6f) time else fullStamp
    if (!data.manualRefresh || data.placeKey == null) {
        Label(stamp, fontSize, secondary)
        return
    }
    val style = localStyle.current
    val action = actionRunCallback<ManualWeatherRefreshAction>(actionParametersOf(refreshPlace to data.placeKey))
    val text = if (time.isEmpty()) context.getString(R.string.widget_refresh_empty) else stamp
    val height = if (strip) 16.dp else 26.dp
    Row(GlanceModifier.height(height).cornerRadius(13.dp).background(style.surface).clickable(action)
        .padding(horizontal = if (compact) 3.dp else 7.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!compact) Label(text, fontSize, primary)
        Image(ImageProvider(R.drawable.widget_refresh), context.getString(R.string.widget_refresh_action),
            GlanceModifier.padding(start = if (compact) 0.dp else 4.dp).size(if (strip) 12.dp else 15.dp),
            colorFilter = ColorFilter.tint(primary))
    }
}

@Composable
private fun Reading(weather: WidgetReadings, fontSize: Int, iconSize: Int) {
    val art = skyArtwork(weather.sky)
    if (art != null) Image(ImageProvider(art), weather.condition.ifBlank { null }, GlanceModifier.size(iconSize.dp))
    Label((if (art == null) weather.current else weather.degrees).ifEmpty { "–" }, fontSize, bold = true)
}

@Composable
private fun WeatherBlock(context: Context, weather: WidgetReadings, roomy: Boolean, wide: Boolean, condition: PhraseFit?, width: Dp?) {
    val style = localStyle.current
    val paper = style == WidgetStyle.PAPER && roomy
    val modifier = if (paper) GlanceModifier.cornerRadius(12.dp).background(style.surface).padding(horizontal = 7.dp, vertical = 3.dp) else GlanceModifier
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Reading(weather, if (roomy && wide) 25 else 16, if (roomy) 37 else 23)
        }
        if (condition != null && width != null) {
            if (condition.size == 12 && condition.lines == 1) Label(weather.condition, 12, secondary)
            // Bound a wrapped condition so it never takes the clock's width.
            else Box(GlanceModifier.width(width), contentAlignment = Alignment.Center) {
                Label(weather.condition, condition.size, secondary, lines = condition.lines, align = TextAlign.Center)
            }
        }
    }
}

@Composable
private fun ClockDate(context: Context, zone: String, alignEnd: Boolean) {
    val pattern = DeviceWeatherFormats().clockDatePattern
    val id = R.id.widget_clock_date
    val date = RemoteViews(context.packageName, R.layout.widget_clock_date)
    date.setString(id, "setTimeZone", zone)
    date.setCharSequence(id, "setFormat12Hour", pattern)
    date.setCharSequence(id, "setFormat24Hour", pattern)
    date.setInt(id, "setGravity", if (alignEnd) android.view.Gravity.END else android.view.Gravity.START)
    date.setTextColor(id, localStyle.current.muted.toArgb())
    AndroidRemoteViews(date, GlanceModifier.fillMaxWidth())
}

/** The widest the clock's time (and its date when [dated]) can draw at [sp]: a two-digit hour late in December. */
private fun clockWidth(context: Context, sp: Int, dated: Boolean, paper: Boolean): Dp {
    val preference = android.provider.Settings.System.getString(context.contentResolver, android.provider.Settings.System.TIME_12_24)
    val formats = DeviceWeatherFormats()
    val widest = Calendar.getInstance().apply { set(2026, Calendar.DECEMBER, 28, 22, 58) }
    val time = android.text.format.DateFormat.format(formats.widgetClockPattern(preference), widest).toString()
    val date = android.text.format.DateFormat.format(formats.clockDatePattern, widest).toString()
    // The paper face draws the time in regular serif (`widget_paper_clock_face`), the others in bold.
    val drawn = if (paper) textWidth(context, time, sp, typeface = Typeface.SERIF) else textWidth(context, time, sp, bold = true)
    return maxOf(drawn, if (dated) textWidth(context, date, 12, fromLayout = true) else 0.dp) + RESERVE_MARGIN
}

@Composable
private fun Clock(context: Context, zone: String?, sp: Int = 17, alignEnd: Boolean = false) {
    if (zone == null) {
        Label("–", sp, bold = true)
        return
    }
    val layout = when {
        alignEnd -> R.layout.widget_end_clock_face
        localStyle.current == WidgetStyle.PAPER -> R.layout.widget_paper_clock_face
        else -> R.layout.widget_display_clock_face
    }
    val face = RemoteViews(context.packageName, layout)
    val formats = DeviceWeatherFormats()
    face.setString(R.id.widget_clock_time, "setTimeZone", zone)
    val preference = android.provider.Settings.System.getString(context.contentResolver, android.provider.Settings.System.TIME_12_24)
    val clockPattern = formats.widgetClockPattern(preference)
    face.setCharSequence(R.id.widget_clock_time, "setFormat12Hour", clockPattern)
    face.setCharSequence(R.id.widget_clock_time, "setFormat24Hour", clockPattern)
    face.setTextViewTextSize(R.id.widget_clock_time, android.util.TypedValue.COMPLEX_UNIT_SP, sp.toFloat())
    face.setTextColor(R.id.widget_clock_time, localStyle.current.ink.toArgb())
    val width = sp * (if ('a' in clockPattern) 5 else 3)
    // Size the embedded RemoteViews as well as its TextClock: a wrap-content wrapper
    // can keep the original XML text height after setTextViewTextSize runs.
    val fontScale = context.resources.configuration.fontScale
    val clockBox = if (alignEnd) GlanceModifier.fillMaxWidth() else GlanceModifier.width(width.dp)
    AndroidRemoteViews(face, clockBox.height(kotlin.math.ceil(sp * 1.5f * fontScale).dp))
}

/** One launcher row: reserve its first line for the location and update time. */
@Composable
private fun Strip(context: Context, kind: Kind, data: Display, weather: WidgetReadings, wide: Boolean, contentWidth: Dp) {
    Row(GlanceModifier.fillMaxWidth()) {
        Column(GlanceModifier.defaultWeight()) { Label(data.title, 10, primary, bold = true) }
        RefreshStamp(context, data)
    }
    when (kind) {
        Kind.FORECAST -> Cells(context, weather, data.daily, data.yesterday, wide, inlineIcon = true,
            fitWidth = contentWidth.takeUnless { data.daily })
        Kind.CLOCK -> Row {
            Clock(context, data.timeZoneId)
            Label("  " + weather.current, 16)
        }
        Kind.CURRENT -> Row {
            Label(weather.current + "  ", 15, bold = true)
            val detail = if (data.yesterday) weather.comparison else weather.days.find { it.offset == 0 }?.value.orEmpty()
            Label(detail, 12, secondary, lines = 2)
        }
        Kind.AIR -> {
            // The grade line takes what the place and pollutant lines leave; without room for the grade, the number stays.
            val pollutants = listOfNotNull(weather.pollutant("pm25")?.let { "PM2.5 $it" },
                weather.pollutant("pm10")?.let { "PM10 $it" },
                weather.pollutant("o3")?.takeIf { wide }?.let { "O₃ $it" }).joinToString("  ")
            val rest = LocalSize.current.height - drawnPadding(context, 1.dp) * 2 - maxOf(lineHeight(context, 10, bold = true, text = data.title),
                if (data.manualRefresh && data.placeKey != null) 16.dp else lineHeight(context, 9, text = data.shortTime)) -
                lineHeight(context, 9, text = pollutants)
            val number = weather.airGrade.substringAfter(" · ", "").ifEmpty { null }
            val line = listOfNotNull(weather.airGrade, number).firstNotNullOfOrNull { text ->
                fitPhrase(context, text, contentWidth, 11, height = rest, bold = true)?.let { text to it }
            }
            line?.let { (text, fit) -> if (fit.size == 11 && fit.lines == 1) Label(text, 11, bold = true) else Label(text, fit.size, bold = true, lines = fit.lines) }
            Label(pollutants, 9)
        }
    }
}

private fun forecastView(daily: Boolean): WeatherView = if (daily) WeatherView.DAILY else WeatherView.HOURLY

private fun WidgetReadings.forecastCells(daily: Boolean, yesterday: Boolean) =
    if (daily) days.filter { yesterday || it.offset != -1 } else hours

private fun GlanceModifier.openAirMetric(context: Context, data: Display, code: String): GlanceModifier =
    if (data.placeKey == null) this else clickable(actionStartActivity(
        WidgetOptions.openIntent(context, data.placeKey, Kind.AIR, WeatherView.AIR, code)))

@Composable
private fun Cells(
    context: Context, weather: WidgetReadings, daily: Boolean, yesterday: Boolean, wide: Boolean,
    inlineIcon: Boolean = false, dense: Boolean = false, fitWidth: Dp? = null, modifier: GlanceModifier = GlanceModifier,
) {
    val cells = weather.forecastCells(daily, yesterday)
    if (cells.isEmpty()) {
        Label("–", 13)
        return
    }
    val style = localStyle.current
    val strip = LocalSize.current.height < 100.dp
    val short = LocalSize.current.height <= 100.dp
    val band = if (style == WidgetStyle.BLUE && !inlineIcon)
        GlanceModifier.fillMaxWidth().cornerRadius(12.dp).background(style.surface).padding(vertical = if (short) 0.dp else 3.dp)
        else GlanceModifier.fillMaxWidth()
    val limit = when { LocalSize.current.width >= 300.dp -> 5; wide -> 4; else -> 2 }
    val labelSize = when { strip -> 10; inlineIcon || LocalSize.current.width < 180.dp -> 12; else -> 16 }
    val headings = cells.take(limit).map { cell ->
        val label = when (cell.offset) {
            -1 -> context.getString(R.string.LOC_YESTERDAY)
            0 -> context.getString(R.string.LOC_TODAY)
            1 -> context.getString(R.string.LOC_TOMORROW)
            else -> cell.label
        }
        if (inlineIcon && daily && wide) cell.icon + label else label
    }
    val dailyCount = if (!daily || fitWidth == null || headings.size <= 2) headings.size else {
        val metrics = context.resources.displayMetrics
        val datePaint = TextPaint().apply {
            textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, labelSize.toFloat(), metrics)
        }
        val rangePaint = TextPaint().apply {
            typeface = Typeface.DEFAULT_BOLD
            textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 13f, metrics)
        }
        val widths = headings.zip(cells).map { (heading, cell) ->
            maxOf(datePaint.measureText(heading), rangePaint.measureText(cell.value.replace(" / ", "/")))
        }
        (widths.size downTo 2).firstOrNull { columns ->
            val columnWidth = fitWidth.value * metrics.density / columns
            widths.take(columns).all { it + 1f <= columnWidth }
        } ?: 2
    }
    val (count, headingSize) = if (!daily && fitWidth != null) {
        fitHourHeadings(context, headings, fitWidth, labelSize)
    } else dailyCount to labelSize
    Row(band.then(modifier)) {
        cells.take(count).forEachIndexed { index, cell ->
            Column(GlanceModifier.defaultWeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                // Narrow strips reserve the label's whole line for text; cards can use the second line.
                Label(headings[index], headingSize, secondary,
                    lines = if (daily && !strip) 2 else 1)
                val classicHours = !daily && style == WidgetStyle.CLASSIC
                if (classicHours && !inlineIcon) Label(cell.value, 17, bold = true)
                if (!inlineIcon) {
                    val art = skyArtwork(cell.sky)
                    if (art == null) Label(cell.icon, if (dense) 19 else 26)
                    else Image(ImageProvider(art), cell.icon, GlanceModifier.size(when { short -> 26.dp; dense -> 31.dp; else -> 38.dp }))
                }
                if (daily && !dense && !inlineIcon) {
                    val low = cell.value.substringBefore(" / ")
                    val high = cell.value.substringAfter(" / ")
                    Label(high, 20, bold = true)
                    Label("${low}°", 17, secondary)
                } else if (!classicHours || inlineIcon) {
                    val value = when {
                        daily -> cell.value.replace(" / ", "/")
                        inlineIcon -> cell.icon + cell.value
                        else -> cell.value
                    }
                    Label(value, when { strip -> 11; inlineIcon || daily -> 13; else -> 18 }, bold = true)
                }
            }
        }
    }
}

/** The most height the clock card's dense [Cells] row can take, measured on its texts; a date heading may take two lines. */
private fun cellsHeight(context: Context, weather: WidgetReadings, daily: Boolean, inlineIcon: Boolean, style: WidgetStyle): Dp {
    val cells = if (daily) weather.days else weather.hours
    if (cells.isEmpty()) return lineHeight(context, 13)
    fun tallest(size: Int, bold: Boolean, texts: List<String>) = texts.maxOf { lineHeight(context, size, bold, it) }
    val headings = if (daily) listOf(context.getString(R.string.LOC_TODAY), context.getString(R.string.LOC_TOMORROW)) + cells.map { it.label }
        else cells.map { it.label }
    val heading = tallest(if (inlineIcon) 12 else 16, false, headings) * (if (daily) 2 else 1)
    val classicHours = !daily && style == WidgetStyle.CLASSIC
    val values = cells.map { if (daily) it.value.replace(" / ", "/") else it.value }
    return heading + when {
        inlineIcon -> tallest(13, true, cells.map { it.icon }.zip(values) { icon, value -> icon + value })
        else -> (if (classicHours) tallest(17, true, values) else 0.dp) + 31.dp +
            (if (!classicHours) tallest(if (daily) 13 else 18, true, values) else 0.dp)
    } + (if (style == WidgetStyle.BLUE) 6.dp else 0.dp)
}

/** Keep the localized hours intact, using fewer columns at large system font sizes. */
private fun fitHourHeadings(context: Context, headings: List<String>, width: Dp, preferredSize: Int): Pair<Int, Int> {
    val metrics = context.resources.displayMetrics
    val availableWidth = width.value * metrics.density
    val smallestSize = if (context.resources.configuration.fontScale > 1f) preferredSize else minOf(preferredSize, 12)
    val paint = TextPaint().apply { textLocale = context.resources.configuration.locales[0] }
    for (columns in headings.size downTo 1) {
        val columnWidth = availableWidth / columns
        for (size in preferredSize downTo smallestSize) {
            paint.textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, size.toFloat(), metrics)
            if (headings.take(columns).all { paint.measureText(it) + 1f <= columnWidth }) return columns to size
        }
    }
    return 1 to smallestSize
}

/** The smallest size a server phrase is reduced to before it is left out. */
private const val SMALLEST_PHRASE_SIZE = 10

/**
 * The paint a label at [size] sp draws with. Sizes set from code (Glance labels, the clock's time) are exact; a size
 * written in a layout file ([fromLayout], the clock's date) is read as whole pixels, rounded as `getDimensionPixelSize`
 * rounds it (12 sp at 1.3 × 2.625: 40.95, drawn at 41).
 */
private fun textPaint(context: Context, size: Int, bold: Boolean, fromLayout: Boolean = false) = TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
    val exact = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, size.toFloat(), context.resources.displayMetrics)
    textSize = if (fromLayout) maxOf(1, (exact + 0.5f).toInt()).toFloat() else exact
    typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
    textLocale = context.resources.configuration.locales[0]
}

// High-quality breaking, the TextView default, so the measured lines match the drawn ones. setBreakStrategy takes
// Layout.BREAK_STRATEGY_HIGH_QUALITY, a compile-time constant (1) available from API 23; the app's minSdk is 24, so the
// call and the value are valid on every supported level. Since API 29 the parameter's typedef names only
// LineBreaker.BREAK_STRATEGY_HIGH_QUALITY, which has the same value (1) but exists only from API 29; lint's WrongConstant
// does not see that the two are equal, so it is suppressed here rather than referencing the API 29 class.
@SuppressLint("WrongConstant")
private fun textLayout(text: String, paint: TextPaint, width: Int): StaticLayout =
    StaticLayout.Builder.obtain(text, 0, text.length, paint, width).setIncludePad(true)
        .setBreakStrategy(android.text.Layout.BREAK_STRATEGY_HIGH_QUALITY)
        .apply { if (android.os.Build.VERSION.SDK_INT >= 28) setUseLineSpacingFromFallbacks(true) }.build()

/**
 * The height a TextView gives [text] in [layout]. TextView draws one line of plain text with a BoringLayout, which from
 * API 33 also takes the line height of fallback fonts (`㎍`, CJK) and can be taller than the StaticLayout.
 */
private fun drawnHeight(text: String, paint: TextPaint, layout: StaticLayout): Int {
    if (layout.lineCount != 1 || android.os.Build.VERSION.SDK_INT < 33) return layout.height
    val boring = BoringLayout.isBoring(text, paint, TextDirectionHeuristics.FIRSTSTRONG_LTR, true, null) ?: return layout.height
    return maxOf(layout.height, boring.bottom - boring.top)
}

/** The height of one line of [text] at [size] sp. */
private fun lineHeight(context: Context, size: Int, bold: Boolean = false, text: String = "Ag"): Dp {
    val line = text.ifEmpty { "Ag" }
    val paint = textPaint(context, size, bold)
    return (drawnHeight(line, paint, textLayout(line, paint, Int.MAX_VALUE / 2)) / context.resources.displayMetrics.density).dp
}

/**
 * The width a TextView needs for [text] on one line at [size] sp, in [typeface] when given: whole pixels, rounded up as
 * TextView rounds its desired width, so text laid out in exactly this width does not wrap.
 */
private fun textWidth(context: Context, text: String, size: Int, bold: Boolean = false, typeface: Typeface? = null,
    fromLayout: Boolean = false): Dp =
    (kotlin.math.ceil(textPaint(context, size, bold, fromLayout).apply { if (typeface != null) this.typeface = typeface }.measureText(text)) /
        context.resources.displayMetrics.density).dp

/** What [padding] takes when drawn: Glance gives a padding whole pixels, rounded down (`toPixels`). */
private fun drawnPadding(context: Context, padding: Dp): Dp {
    val density = context.resources.displayMetrics.density
    return (kotlin.math.floor(padding.value * density) / density).dp
}

/** What a reserved column adds to its text's width: the row's dp-to-pixel rounding can take up to a pixel from it. */
private val RESERVE_MARGIN = 1.dp

/** A phrase's size, its line count and the height its lines take. */
private data class PhraseFit(val size: Int, val lines: Int, val height: Dp)

/** The smallest sky icon the current card shrinks to for its condition: the icon it uses below 150 dp. */
private const val SMALLEST_CURRENT_ICON = 26

/** The air card's summary and grade word, each null when left out. */
private data class AirPlan(val summary: PhraseFit?, val grade: PhraseFit?)

/** The least vertical padding a card gives up so that a server phrase is not left out. */
private const val SMALLEST_CARD_PADDING = 6

/**
 * The card's vertical padding and its layout: [padding] unless the layout there leaves out a phrase ([omitted] counts
 * them); then the largest padding, in 1 dp steps down to [SMALLEST_CARD_PADDING] dp, that leaves out fewer, and
 * fewest.
 */
private fun <T> leastPadding(padding: Dp, layout: (Dp) -> T, omitted: (T) -> Int): Pair<Dp, T> {
    var best = padding to layout(padding)
    var fewest = omitted(best.second)
    for (dp in padding.value.toInt() - 1 downTo SMALLEST_CARD_PADDING) {
        if (fewest == 0) break
        val next = layout(dp.dp)
        val count = omitted(next)
        if (count < fewest) {
            best = dp.dp to next
            fewest = count
        }
    }
    return best
}

/**
 * The current card's sky icon, condition and air line (with the text it shows), each null when left out, and the fitted
 * yesterday comparison where it does not fit one line at its default size (null otherwise, or when left out).
 */
private data class CurrentPlan(val icon: Int, val condition: PhraseFit?, val air: PhraseFit?, val airText: String,
    val comparison: PhraseFit? = null)

/**
 * Lay out the current card's reading, condition and air line in [height]. The air line is placed whole first (one line,
 * else two, else smaller); the condition then takes the rest, with the sky icon shrunk only as far as that lets the
 * condition be larger or appear at all. A condition that does not fit beside the whole air line is left out. Without
 * room for the air grade at all, the line keeps just the AQI number.
 */
private fun planCurrent(context: Context, weather: WidgetReadings, yesterday: Boolean, width: Dp, height: Dp, temperature: Dp): CurrentPlan {
    val art = skyArtwork(weather.sky) != null
    fun reading(icon: Int) = maxOf(if (art) icon.dp else 0.dp, temperature)
    fun condition(room: Dp): Pair<Int, PhraseFit>? {
        if (weather.condition.isBlank()) return null
        fun at(icon: Int) = fitPhrase(context, weather.condition, width, 14, height = room - reading(icon))
        val smallest = at(SMALLEST_CURRENT_ICON) ?: return null
        at(42)?.takeIf { it.size >= smallest.size }?.let { return 42 to it }
        val icon = (42 downTo SMALLEST_CURRENT_ICON).first { at(it)?.size == smallest.size }
        return icon to at(icon)!!
    }
    val grade = weather.airGrade.takeIf { !yesterday && it.isNotBlank() }
    fun gradeFits(room: Dp) = grade?.let {
        listOfNotNull(fitPhrase(context, it, width, 12, height = room), fitPhrase(context, it, width, 12, lines = 1, height = room)).distinct()
    }.orEmpty()
    for (air in gradeFits(height - reading(SMALLEST_CURRENT_ICON))) {
        condition(height - air.height)?.let { return CurrentPlan(it.first, it.second, air, grade!!) }
    }
    gradeFits(height - reading(42)).firstOrNull()?.let { return CurrentPlan(42, null, it, grade!!) }
    // No room for the grade (or no air line): the AQI number alone, as the air widget carries the grade.
    val number = grade?.substringAfter(" · ", "")?.ifEmpty { null }
    val numberFit = number?.let { fitPhrase(context, it, width, 12, lines = 1, height = height - reading(SMALLEST_CURRENT_ICON)) }
    condition(height - (numberFit?.height ?: 0.dp))?.let { return CurrentPlan(it.first, it.second, numberFit, number.orEmpty()) }
    return CurrentPlan(42, null, number?.let { fitPhrase(context, it, width, 12, lines = 1, height = height - reading(42)) }, number.orEmpty())
}

/** A fitted phrase: the original one-line label at its default size, otherwise wrapped and aligned. */
@Composable
private fun PhraseLabel(text: String, fit: PhraseFit, preferred: Int, align: TextAlign, color: ColorProvider = secondary) {
    if (fit.size == preferred && fit.lines == 1) Label(text, preferred, color)
    else Label(text, fit.size, color, lines = fit.lines, align = align)
}

/**
 * Fit a server phrase whole: the largest size from [preferred] down to [SMALLEST_PHRASE_SIZE] sp at which [text] wraps
 * into at most [lines] lines of [width], breaks only where the language allows a line break, and takes at most
 * [height]. Null when no size fits; the caller then leaves the phrase out instead of cutting it.
 */
private fun fitPhrase(context: Context, text: String, width: Dp, preferred: Int, lines: Int = 2, height: Dp = Dp.Infinity,
    bold: Boolean = false): PhraseFit? {
    val density = context.resources.displayMetrics.density
    val widthPx = (width.value * density).toInt() - 1
    if (widthPx <= 0) return null
    val breaks = java.text.BreakIterator.getLineInstance(context.resources.configuration.locales[0]).apply { setText(text) }
    val pieces = generateSequence(breaks.first()) { breaks.next().takeIf { it != java.text.BreakIterator.DONE } }
        .zipWithNext { start, end -> text.substring(start, end).trimEnd() }.toList()
    for (size in preferred downTo minOf(preferred, SMALLEST_PHRASE_SIZE)) {
        val paint = textPaint(context, size, bold)
        if (pieces.any { paint.measureText(it) > widthPx }) continue
        val layout = textLayout(text, paint, widthPx)
        val taken = (drawnHeight(text, paint, layout) / density).dp
        if (layout.lineCount <= lines && taken <= height) return PhraseFit(size, layout.lineCount, taken)
    }
    return null
}
