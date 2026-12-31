package net.wizardfactory.todayweather.ui.forecast

import kotlinx.serialization.json.JsonArray
import net.wizardfactory.todayweather.core.domain.nation.RegionalNavigation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import net.wizardfactory.todayweather.ui.shell.ShellColors
import android.content.Context
import android.content.Intent
import android.graphics.Point
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import net.wizardfactory.todayweather.ui.shell.IonicPopup
import net.wizardfactory.todayweather.ui.shell.PopupButton
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.TextUnit
import net.wizardfactory.todayweather.ui.shell.line
import net.wizardfactory.todayweather.ui.text.CssText
import net.wizardfactory.todayweather.ui.text.CssMetrics
import net.wizardfactory.todayweather.ui.text.chromeLines
import net.wizardfactory.todayweather.ui.text.chromeRuns
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.languages
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.cityRecord
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.PageAction
import net.wizardfactory.todayweather.core.domain.forecast.PageUnits
import net.wizardfactory.todayweather.core.domain.forecast.PlaceIndex
import net.wizardfactory.todayweather.core.domain.forecast.PollenRow
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.pushSlot
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.ui.chart.ForecastChartImages
import net.wizardfactory.todayweather.ui.chart.LocalForecastChartImages
import net.wizardfactory.todayweather.ui.shell.BarButton
import net.wizardfactory.todayweather.ui.shell.Glyphs
import net.wizardfactory.todayweather.ui.shell.LocalModalFocus
import net.wizardfactory.todayweather.ui.shell.Icon
import net.wizardfactory.todayweather.ui.shell.OutlinedText
import net.wizardfactory.todayweather.ui.shell.TabContent

/** What the weather tabs need from the app: texts, photos, and what their buttons and gestures do. */
class WeatherTabHost(
    val texts: ChartTexts,
    val photos: PhotoLoader,
    /** Reads a place's cached weather into the repository (a cold start shows it while it loads). */
    val readCache: suspend (Place) -> Unit,
    val onPrevious: () -> Unit,
    val onNext: () -> Unit,
    /** Saves `expandShortChart`. */
    val onExpand: (Boolean) -> Unit,
    /** The selected place's alarms (AN-14). */
    val onBell: () -> Unit = {},
    /** Sharing the weather (AN-16). */
    val onShare: () -> Unit = {},
    /** `switchToLocationSettings`: only acts when location is off. */
    val onLocationGlyph: () -> Unit = {},
    val locationEnabled: () -> Boolean = { true },
    /** The search button beside the place name (#3180): it opens S02's search. */
    val onSearch: () -> Unit = {},
    /** True while the selected place is shown without being saved: a star stands in the bell's position. */
    val unsaved: () -> Boolean = { false },
    /** The star: the shown place is saved. */
    val onStar: () -> Unit = {},
)

/**
 * The header's parts the weather and air pages share (#3180): the search button after the place name, and at the right
 * the bell of a saved place or the outline star of a place shown without being saved, then share.
 */
@Composable
internal fun HeaderSearch(colors: ShellColors, host: WeatherTabHost) {
    val label = stringResource(R.string.header_search)
    Box(Modifier.padding(start = 6.dp).size(width = 36.dp, height = 44.dp).alpha(0.87f)
        .clickable(onClick = host.onSearch, role = Role.Button).semantics { contentDescription = label }.testTag(WeatherTabTags.SEARCH),
        contentAlignment = Alignment.Center) {
        Icon { OutlinedText(Glyphs.SEARCH, line(22.sp, TextUnit.Unspecified, colors.headerText, family = Glyphs.ionicons), colors.headerOutline) }
    }
}

@Composable
internal fun RowScope.HeaderActions(colors: ShellColors, host: WeatherTabHost, hasPush: Boolean) {
    if (host.unsaved()) {
        val label = stringResource(R.string.link_add_favorite)
        BarButton(Glyphs.STAR_OUTLINE, colors, host.onStar, Modifier.semantics { contentDescription = label }.testTag(WeatherTabTags.STAR), padding = 4.dp)
    } else {
        BarButton(if (hasPush) Glyphs.NOTIFICATIONS else Glyphs.NOTIFICATIONS_NONE, colors, host.onBell,
            Modifier.testTag(WeatherTabTags.BELL), padding = 4.dp)
    }
    BarButton(Glyphs.SHARE, colors, host.onShare, Modifier.padding(end = 4.dp).testTag(WeatherTabTags.SHARE), padding = 4.dp)
}

object WeatherTabTags {
    const val LOCATION = "weather-location"
    const val BELL = "weather-bell"
    const val STAR = "weather-star"
    const val SEARCH = "weather-search"
    const val SHARE = "weather-share"
    const val POLLEN_DIALOG = "weather-pollen-dialog"
    const val SOURCE_DIALOG = "weather-source-dialog"
}

/**
 * The Hourly or Daily tab (#2887): a visit of ForecastCtrl's scope, new each time the tab opens, that applies the
 * selected place's record whenever it changes (a swipe, a load, the cache) and on each of TabCtrl's `applyEvent`s
 * ([applies]: a load starting, the gate included, or a response applied), as ForecastCtrl did; the page, its title
 * with the current position's location glyph, the bell and share buttons, and the pollen and
 * forecast-source popups. The air elements open S05 on their pollutant ([onAirInfo], `goAirInfoPage`) and the
 * standard opens S07 ([onUnits], `goUnitsPage`). The visit reads the temperature unit and the theme as it applies, as
 * ForecastCtrl did, so a change on the settings pages over it shows in the next apply. Opened with no enabled place, it
 * asks how to start ([onNoPlace], `startPopup`). The refresh indicator also covers the current-position lookup
 * ([locating]).
 */
@Composable
internal fun rememberWeatherTab(tab: Tab, state: AppState, entries: Map<String, WeatherEntry>, loading: Set<String>, theme: Theme,
                       host: WeatherTabHost, charts: ForecastCharts, images: ForecastChartImages, onAirInfo: (String) -> Unit = {}, onUnits: () -> Unit = {}, applies: Int = 0,
                       locating: Boolean = false, onNoPlace: () -> Unit = {}, onWarnings: () -> Unit = {},
                       now: () -> Long = System::currentTimeMillis, regionalDate: String? = null,
                       onRegionalWarning: ((String?) -> Unit)? = null,
                       weatherDisplayVisible: Boolean = false, weatherDisplayAllowed: Boolean = false,
                       onWeatherDisplay: () -> Boolean = { false }): TabContent {
    val type = if (tab == Tab.DAILY) ForecastType.MID else ForecastType.SHORT
    val metrics = rememberScreenMetrics()
    val texts = host.texts
    val visit = remember(tab, metrics) {
        ForecastScope(type, metrics, state.units.temperatureUnit == "F", theme == Theme.PHOTO,
            YesterdayText(texts["LOC_SAME_AS_YESTERDAY"], texts["LOC_THAN_YESTERDAY"]), state.expandShortChart)
    }
    // `Units.getUnit('temperatureUnit')` and `settingsInfo.theme` as ForecastCtrl reads them.
    visit.fahrenheit = state.units.temperatureUnit == "F"
    visit.photoTheme = theme == Theme.PHOTO
    val index = state.placeIndex
    val place = state.places.getOrNull(index)
    LaunchedEffect(place) { place?.let { host.readCache(it) } }
    val entry = place?.let { entries[WeatherRepository.key(it)] }
    val languageTags = languages()
    val request = place?.let { WeatherRepository.summaryRequest(it, state.units, languageTags) }
    val record = remember(place, entry, request) { place?.let { cityRecord(it, entry, request) } }
    val hasPush = remember(state.push, state.pushPlaces, index) { hasPushInfo(state, index) }
    // Whether the visit has opened, and whether it found no enabled place when it did.
    val opened = remember(visit) { BooleanArray(2) }
    // The apply is the visit's own state, so it runs while composing, before the page reads it. A load starting applies
    // the place as it is (`applyEvent` "loadWeatherData"), so a theme chosen on S08 shows the saved photo at once (#2915 F2).
    // A photo the feed gave the place alone is `loadWeatherPhotosEvent`: the photo, without an apply (#2915 F4).
    val weather = remember(record) { record?.let { JsonObject(it - "photo") } }
    val applied = remember(visit, weather, request, hasPush, applies) {
        val previous = visit.scrolls
        if (!opened[0]) {
            opened[0] = true
            opened[1] = !visit.open(record, PlaceIndex.enabledCount(state.places.map { it.disable }), hasPush, now())
        } else {
            visit.apply(record, hasPush, now())
        }
        Any() to (visit.scrolls != previous)
    }
    val windowInfo = LocalWindowInfo.current
    val windowFocused = windowInfo.isWindowFocused
    var tick by remember(visit) { mutableStateOf(0L) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, visit) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) tick++ }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    val summary = remember(applied, weather, request, tick, windowFocused) {
        if (applied.second && record != null) visit.refreshSummary(record, now())
        Any()
    }
    val boundary = visit.summaryChangesAt
    LaunchedEffect(visit, request, boundary, windowFocused, tick) {
        if (!windowFocused || boundary == null) return@LaunchedEffect
        var remaining = boundary - now()
        while (remaining > 0) {
            delay(remaining)
            remaining = boundary - now()
        }
        tick++
    }
    // Runs during composition when the visit or its photo changes, as before; the value is not used.
    //noinspection RememberReturnType
    remember(visit, record?.get("photo")) { visit.photoLoaded(record) }
    val units = state.units
    val page = remember(applied, summary, units, texts) {
        ForecastPage(visit, PageUnits(units.temperatureUnit, units.windSpeedUnit, units.pressureUnit, units.distanceUnit,
            units.precipitationUnit, units.airUnit), texts)
    }
    if (type == ForecastType.SHORT && record != null) {
        // Hourly decodes the Daily page's images in the background once it has drawn and the main thread is idle, so
        // the first Daily entry does not decode them inside its frame (#3249).
        val pageUnits = PageUnits(units.temperatureUnit, units.windSpeedUnit, units.pressureUnit, units.distanceUnit,
            units.precipitationUnit, units.airUnit)
        val fahrenheit = units.temperatureUnit == "F"
        val view = LocalView.current
        LaunchedEffect(record, metrics, texts, pageUnits, theme, images) {
            if (!awaitDrawAndIdle(view)) return@LaunchedEffect
            withContext(Dispatchers.Default) {
                // A new place, theme or tab cancels this run: it stops before the next decode (CODEX-3252-3).
                val paths = runCatching { dailyImagePaths(record, metrics, texts, pageUnits, theme, fahrenheit) }.getOrNull()
                    ?: return@withContext
                ensureActive()
                runCatching { images.prewarm(paths) { isActive } }
            }
        }
    }
    val chartPlace = visit.chartPlace
    val content = remember(page, chartPlace, metrics, regionalDate) {
        val hourly = if (type == ForecastType.SHORT) {
            charts.hourly(chartPlace, metrics, texts, units.precipitationUnit, units.windSpeedUnit)
        } else null
        val daily = if (type == ForecastType.MID) charts.daily(chartPlace, metrics, texts, units.precipitationUnit) else null
        val rows = if (type == ForecastType.SHORT) chartPlace?.get("timeTable") else {
            val chart = (chartPlace?.get("dayChart") as? JsonArray)?.firstOrNull() as? JsonObject
            chart?.get("values")
        }
        val column = regionalDate?.let { date ->
            (rows as? JsonArray)?.indexOfFirst { row -> (row as? JsonObject)?.let(RegionalNavigation::forecastDate) == date }
                ?.takeIf { it >= 0 }
        }
        WeatherPageContent(type, page, metrics, hourly, daily, visit.scrolls, regionalDate, column, chartPlace != null)
    }
    var expanded by remember(visit) { mutableStateOf(visit.expand) }
    val scroll = key(tab) { rememberScrollState() }
    val photo = rememberPhoto(visit, (visit.photo as? JsonPrimitive)?.takeIf { it.isString }?.content, host.photos)
    var pollen by remember(visit) { mutableStateOf<List<PollenRow>?>(null) }
    var source by remember(visit) { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val density = LocalDensity.current.density
    LaunchedEffect(visit) { if (opened[1]) onNoPlace() }
    val loadingSelected = place != null && (WeatherRepository.key(place) in loading || place.currentPosition && locating)
    val onAction: (PageAction) -> Unit = { action ->
        when (action) {
            is PageAction.AirInfo -> onAirInfo(action.code)
            PageAction.Warnings -> if (onRegionalWarning == null) onWarnings() else
                onRegionalWarning((record?.get("cityName") as? JsonPrimitive)?.content ?: place?.name)
            PageAction.Units -> onUnits()
            is PageAction.AirForecastInfo -> if (action.source == "kaq" || action.source == "airkorea") source = action.source
            is PageAction.Pollen -> pollen = action.rows
            is PageAction.Url -> openUrl(context, action.url)
        }
    }
    return TabContent(
        title = page.title,
        refreshing = if (place != null && !place.disable) loadingSelected else null,
        // The current position's glyph stands before the name (#3180), the search button after it.
        beforeTitle = { colors ->
            if (page.currentPosition && !loadingSelected) {
                val glyph = if (host.locationEnabled()) LOCATION_ON else LOCATION_OFF
                Icon {
                    OutlinedText("$glyph ", line(19.sp, TextUnit.Unspecified, colors.headerText, family = Glyphs.materialIcons), colors.headerOutline,
                        Modifier.clickable(onClick = host.onLocationGlyph).testTag(WeatherTabTags.LOCATION))
                }
            }
        },
        afterTitle = { colors -> HeaderSearch(colors, host) },
        actions = { colors -> HeaderActions(colors, host, page.hasPush) },
        scrolled = { scroll.value / density },
        page = {
            val lifecycleState by lifecycle.currentStateFlow.collectAsState()
            val modalFocus = LocalModalFocus.current
            val visible = weatherDisplayVisible && windowFocused && lifecycleState == Lifecycle.State.RESUMED &&
                pollen == null && source == null && modalFocus?.hasAny != true
            val usable = remember(applied) { applied.second && visit.hasUsableWeather() }
            val currentLocationKey = entry?.normalizedCurrentLocationKey ?: entry?.currentLocationKey
            val samePlace = place != null && !place.disable && entry != null &&
                (!place.currentPosition || currentLocationKey == WeatherRepository.locationKey(place))
            val eligible = visible && weatherDisplayAllowed && samePlace && usable
            var sent by remember(visit, index, place?.location, place?.address) { mutableStateOf(false) }
            val stillEligible by rememberUpdatedState(eligible)
            val track by rememberUpdatedState(onWeatherDisplay)
            val view = LocalView.current
            DisposableEffect(view, visit, visible, eligible, index, place?.location, place?.address) {
                if (!visible) sent = false
                val observation = if (eligible && !sent) WeatherDisplayDraw(view) {
                    if (stillEligible && view.isShown && windowInfo.isWindowFocused &&
                        lifecycle.currentState == Lifecycle.State.RESUMED &&
                        pollen == null && source == null && modalFocus?.hasAny != true) {
                        sent = track()
                    }
                } else null
                onDispose { observation?.cancel() }
            }
            CompositionLocalProvider(LocalForecastChartImages provides images) {
                WeatherPage(content, theme, photo?.first, photo?.second == true, expanded,
                    onToggleExpanded = {
                        visit.expand = !visit.expand
                        expanded = visit.expand
                        host.onExpand(visit.expand)
                    },
                    onPrevious = host.onPrevious, onNext = host.onNext, onAction = onAction, scrollState = scroll)
            }
        },
        popups = {
            pollen?.let { rows -> PollenDialog(rows, texts) { pollen = null } }
            source?.let { s -> SourceDialog(s, texts) { source = null } }
        },
    )
}

/** Observe one real frame of an eligible visit, independent of the image preloader's idle timeout. */
internal class WeatherDisplayDraw(private val view: View, private val deliver: () -> Unit) :
    ViewTreeObserver.OnDrawListener, View.OnAttachStateChangeListener, Runnable {
    private val handler = Handler(Looper.getMainLooper())
    private val observer = view.viewTreeObserver
    private var posted = false
    private var active = true

    init {
        view.addOnAttachStateChangeListener(this)
        observer.addOnDrawListener(this)
        view.invalidate()
    }

    override fun onDraw() {
        if (!active || posted) return
        posted = true
        // Neither listener removal nor delivery is safe during the draw traversal.
        handler.post(this)
    }

    override fun run() {
        if (!active) return
        cancel()
        if (view.isAttachedToWindow) deliver()
    }

    override fun onViewAttachedToWindow(v: View) = Unit
    override fun onViewDetachedFromWindow(v: View) = cancel()

    fun cancel() {
        if (!active) return
        active = false
        handler.removeCallbacks(this)
        view.removeOnAttachStateChangeListener(this)
        if (observer.isAlive) observer.removeOnDrawListener(this)
    }
}

/** `Push.hasPushInfo(cityIndex)`: an enabled alarm of the place at [index]. */
internal fun hasPushInfo(state: AppState, index: Int): Boolean =
    state.push.records.any { r -> (r["cityIndex"] as? JsonPrimitive)?.intOrNull == state.pushSlot(index) && r["enable"].let { it is JsonPrimitive && it.content == "true" } }

/**
 * `[photo-url]`: the picture for [url] once it has loaded (with the veil), `img/bg.png` when it fails (without);
 * no URL keeps what was shown.
 */
@Composable
private fun rememberPhoto(visit: ForecastScope, url: String?, photos: PhotoLoader): Pair<ImageBitmap, Boolean>? {
    var shown by remember(visit) { mutableStateOf<Pair<ImageBitmap, Boolean>?>(null) }
    LaunchedEffect(visit, url) {
        if (url == null) return@LaunchedEffect
        shown = photos.load(url)?.let { it to true } ?: photos.fallback()?.let { it to false }
    }
    return shown
}

/** The pollen popup (`showPollenInfo`): each type's grade, what it is and the advice for its grade, and the source. */
@Composable
internal fun PollenDialog(rows: List<PollenRow>, texts: ChartTexts, onClose: () -> Unit) {
    IonicPopup(texts["LOC_POLLEN_RISK"], emptyList(), listOf(PopupButton(texts["LOC_CLOSE"], positive = true, onTap = onClose)),
        onBack = onClose, modifier = Modifier.testTag(WeatherTabTags.POLLEN_DIALOG), width = 300.dp,
        widthFraction = 0.9f, background = Color.White, bodyHeightFraction = 0.6f) {
        Column(Modifier.fillMaxWidth().padding(10.dp)) {
            for (row in rows) {
                PollenParagraph("${texts[row.labelKey]}: ${row.gradeLabel}", bold = true)
                PollenParagraph(texts[row.infoKey])
                PollenParagraph(texts[row.adviceKey])
            }
            PollenParagraph(texts["LOC_POLLEN_SOURCE"], small = true)
        }
    }
}

/** The pollen template's p/strong/small elements, including Chrome line breaks. */
@Composable
private fun PollenParagraph(text: String, bold: Boolean = false, small: Boolean = false) {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val style = line((if (small) 11.2f else 14f).sp, TextUnit.Unspecified, Color.Black,
        if (bold) FontWeight.Bold else FontWeight.Normal).copy(letterSpacing = 0.sp, textMotion = TextMotion.Animated)
    val strut = line(14.sp, TextUnit.Unspecified, Color.Black)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(bottom = if (small) 0.dp else 10.dp)) {
        val width = with(density) { maxWidth.roundToPx() }
        val broken = remember(text, density, width) { chromeLines(measurer, text, style, width).joinToString("\n") }
        val height = CssMetrics.heightDp(text, style, density).toFloat() / density.fontScale
        CssText(chromeRuns(broken), style.copy(lineHeight = height.sp), strut = if (small) strut else style)
    }
}

/** `popUpAirForecastInfo`: what the air forecast source is, with a close button. */
@Composable
internal fun SourceDialog(source: String, texts: ChartTexts, onClose: () -> Unit) {
    IonicPopup("", listOf(texts[if (source == "kaq") "LOC_KAQ_DESCRIPTION" else "LOC_AIRKOREA_DESCRIPTION"]),
        listOf(PopupButton(texts["LOC_CLOSE"], onTap = onClose)), onBack = onClose,
        modifier = Modifier.testTag(WeatherTabTags.SOURCE_DIALOG))
}

/**
 * The retry confirmation after a failed load (O03, `showRetryConfirm` of type `weather`): 오류, 날씨 정보를 가져오지
 * 못하였습니다, with 닫기 and 확인, which loads again.
 */
@Composable
fun RetryDialog(onClose: () -> Unit, onRetry: () -> Unit) {
    IonicPopup(stringResource(R.string.LOC_ERROR), listOf(stringResource(R.string.LOC_FAIL_TO_GET_WEATHER_INFO)),
        listOf(PopupButton(stringResource(R.string.LOC_CLOSE), onTap = onClose),
            PopupButton(stringResource(R.string.LOC_OK), positive = true, onTap = onRetry)),
        onBack = onClose, modifier = Modifier.testTag(RETRY_DIALOG))
}

const val RETRY_DIALOG = "weather-retry-dialog"

/**
 * `<ion-spinner icon="bubbles">`: nine dots around a circle, each fading in turn. The loading overlay uses [color] (`spinner-stable`).
 */
@Composable
internal fun Bubbles(modifier: Modifier, color: Color = Color.White) {
    val turn by rememberInfiniteTransition(label = "bubbles").animateFloat(0f, 1f,
        infiniteRepeatable(tween(1000, easing = LinearEasing), RepeatMode.Restart), label = "turn")
    Canvas(modifier) {
        val r = size.minDimension / 2
        for (i in 0 until 9) {
            val angle = 2 * PI * i / 9
            val phase = ((turn - i / 9f) % 1f + 1f) % 1f
            drawCircle(color, radius = r * 5 / 32 * (1 - phase), center = Offset(r + (r * 24 / 32 * cos(angle)).toFloat(), r + (r * 24 / 32 * sin(angle)).toFloat()))
        }
    }
}

/** Chart/header dimensions in dp. Native layout follows the current application window (AN-18, D41). */
@Composable
fun rememberScreenMetrics(): ChartMetrics {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    return remember(configuration) { screenMetrics(context) }
}

fun screenMetrics(context: Context): ChartMetrics {
    val density = context.resources.displayMetrics.density
    val (w, h) = if (Build.VERSION.SDK_INT >= 30) {
        context.getSystemService(WindowManager::class.java).currentWindowMetrics.bounds.let { it.width() to it.height() }
    } else {
        @Suppress("DEPRECATION")
        Point().also { context.getSystemService(WindowManager::class.java).defaultDisplay.getSize(it) }.let { it.x to it.y }
    }
    return ChartMetrics((w / density).toDouble(), (h / density).toDouble())
}

private fun openUrl(context: Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/** Material Icons `location_on` and `location_off` (tab-forecast.html, `isLocationEnabled()`). */
internal const val LOCATION_ON = ""
internal const val LOCATION_OFF = ""
