package net.wizardfactory.todayweather.ui.nation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.nation.RegionalEntry
import net.wizardfactory.todayweather.core.domain.nation.RegionalNavigation
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection
import net.wizardfactory.todayweather.core.domain.nation.WarningView
import net.wizardfactory.todayweather.ui.shell.scrollOwner
import net.wizardfactory.todayweather.ui.shell.blockCoveredFocus
import net.wizardfactory.todayweather.ui.shell.layerFocusContainer
import net.wizardfactory.todayweather.ui.shell.modalFocusLayer
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.progressSemantics
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.nation.NationLabel
import net.wizardfactory.todayweather.core.domain.nation.NationPages
import net.wizardfactory.todayweather.core.domain.nation.WarningCard
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.chart.rememberChartImages
import net.wizardfactory.todayweather.ui.forecast.Bubbles
import net.wizardfactory.todayweather.ui.shell.CoverBanner
import net.wizardfactory.todayweather.ui.shell.FixedLine
import net.wizardfactory.todayweather.ui.shell.LineText
import net.wizardfactory.todayweather.ui.shell.PlainHeader
import net.wizardfactory.todayweather.ui.shell.ShellColors
import net.wizardfactory.todayweather.ui.shell.line
import net.wizardfactory.todayweather.ui.text.CssMetrics
import net.wizardfactory.todayweather.ui.text.CssText
import net.wizardfactory.todayweather.ui.text.chromeLines
import net.wizardfactory.todayweather.ui.text.chromeMinWidth
import net.wizardfactory.todayweather.ui.text.chromeRuns

object NationTags {
    const val PAGE = "nation-page"
    const val BACK = "nation-back"
    const val MAP = "nation-map"
    const val STRIP = "nation-strip"
    const val LOADING = "nation-loading"
    const val LOADING_BOX = "nation-loading-box"
    const val WARNINGS = "nation-warnings"
    fun mode(i: Int) = "nation-mode-$i"
    fun tab(type: String) = "nation-tab-$type"
    fun label(name: String) = "nation-label-$name"
    fun card(i: Int) = "nation-card-$i"
}

/** The width of `.nation`, the labels' containing block. */
private const val MAP_WIDTH = 330

/** The page under the three pages' content (`style="background-color: #F5F5F5"` on their ion-content), in every theme. */
private val PAGE = Color(0xFFF5F5F5)

/**
 * The page of [route] (NationRoutes) over the tabs: the theme's plain header (the menu's colors) with the title and
 * the back arrow ([onBack], also Android back), and the page's content on #F5F5F5.
 * - S10 and S11 show `$ionicLoading` while their request runs. Its backdrop takes every touch, the header's included,
 *   and Android back does nothing, as Ionic disables it while loading.
 * - [region] gives S10's and S11's title (`getNationName`).
 * - [units] gives S10's unit labels (`Units.getUnit`) and S11's air standard.
 * - [texts] translates as the translate filter does.
 * - S12 shows what RegionalNavigation.warningView decides for the reader's [warning], kept by the caller (issue 2613, A1):
 *   - a line or section chosen in the list waits for the page's answer (its words belong to the answer before) and then
 *     shows that answer's card of the same notice. A choice the answer does not name returns to the list, which says so
 *     once ([warningLost]); [warningAnswer], the cards it was chosen in ([onWarningAnswer]), reads a choice without a key;
 *   - [warningArea], the area of a weather summary, is looked up in each answer while the reader has no choice;
 *   - a delivered notification stays as delivered, whatever the list answers, and ends at its known end, judged with
 *     each answer and each return to the app.
 *   [onWarning] gives the caller the selection as it now stands and whether the list says a choice was not found. A
 *   failed answer names nothing: it ends a choice from the list without a note and leaves a delivered notification.
 * The page covers what is under it and takes its touches.
 */
@Composable
fun NationScreen(route: String, page: NationPageState?, theme: Theme, region: String?, units: UnitSettings, texts: ChartTexts,
                 onBack: () -> Unit, onRegional: ((RegionalEntry) -> Unit)? = null,
                 warning: WarningSelection? = null, warningArea: String? = null,
                 now: () -> Long = System::currentTimeMillis, onCloseWarning: () -> Unit = {},
                 warningAnswer: List<WarningCard>? = null, warningLost: Boolean = false,
                 onWarningAnswer: (List<WarningCard>) -> Unit = {},
                 onWarning: (selection: WarningSelection?, lost: Boolean) -> Unit = { _, _ -> }) {
    val colors = ShellColors.menu(theme)
    val loading = route != NationRoutes.WARNINGS && (page == null || page == NationPageState.Loading)
    val warnings = page as? NationPageState.Warnings
    val cards = warnings?.cards.orEmpty()
    val time = clockOnReturn(now)
    val view = when {
        route != NationRoutes.WARNINGS -> WarningView.Cards()
        warnings?.failed == true && warning?.origin !is WarningSelection.Origin.Notification -> WarningView.Cards()
        else -> RegionalNavigation.warningView(warning, warningAnswer, warnings?.cards, warningArea, time)
    }
    // What the caller keeps: the notice as this answer has it or as it has ended, and nothing once the list shows. The
    // area a summary's hint found is not the reader's choice and is not kept.
    val settled = when (view) {
        is WarningView.Detail -> view.selection.takeUnless { it.origin == WarningSelection.Origin.Summary }
        WarningView.Waiting -> warning
        is WarningView.Cards -> null
    }
    val lost = warningLost || (view as? WarningView.Cards)?.lost == true
    if (route == NationRoutes.WARNINGS) SideEffect { if (settled != warning || lost != warningLost) onWarning(settled, lost) }
    val close = if (view is WarningView.Cards) onBack else onCloseWarning
    BackHandler { if (!loading) close() }
    Box(Modifier.fillMaxSize().background(PAGE).pointerInput(Unit) {}.testTag(NationTags.PAGE)) {
        Column(Modifier.fillMaxSize().layerFocusContainer().blockCoveredFocus { loading }) {
            val title = if (route == NationRoutes.WARNINGS) texts["LOC_TYPE_SPECIAL_WEATHER"] else texts[NationPages.title(region) ?: "LOC_KOREA"]
            // Ionic draws the header over the content, which starts on the header's last dp (S12's first card border is
            // under it).
            PlainHeader(title, colors, close, Modifier.zIndex(1f), backTag = NationTags.BACK)
            Box(Modifier.fillMaxWidth().weight(1f)) {
                when (route) {
                    NationRoutes.NATION -> NationWeather(page as? NationPageState.Nation, theme, units, texts, now, onRegional)
                    NationRoutes.NATION_AIR -> NationAir(page as? NationPageState.Nation, units, texts, onRegional)
                    else -> when (view) {
                        is WarningView.Detail -> RegionalWarning(view.selection, texts)
                        WarningView.Waiting -> WarningWaiting()
                        is WarningView.Cards -> {
                            // The answer in hand goes with the choice: a line without a key is read only in it.
                            val choose = onRegional?.let { open ->
                                { selected: WarningSelection -> onWarningAnswer(cards); open(RegionalEntry.Warning(selected)) }
                            }
                            if (!lost) WarningsList(cards, texts, choose) else Column(Modifier.fillMaxSize()) {
                                WarningNotFound()
                                WarningsList(cards, texts, choose)
                            }
                        }
                    }
                }
            }
        }
        if (loading) IonicLoading()
    }
}

/** The clock now, read again at each return to the app (ON_RESUME) as well as whenever the caller composes. */
@Composable
private fun clockOnReturn(now: () -> Long): Long {
    var returns by remember { mutableIntStateOf(0) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) returns++ }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    return key(returns) { now() }
}

/** S10: the three mode buttons (`changeWeatherType`), then the map with NationCtrl's labels in the chosen mode. */
@Composable
private fun NationWeather(page: NationPageState.Nation?, theme: Theme, units: UnitSettings, texts: ChartTexts,
                          now: () -> Long, onRegional: ((RegionalEntry) -> Unit)?) {
    var mode by rememberSaveable { mutableStateOf(Nationwide.Mode.SKY_TEMPERATURE) }
    var tomorrow by rememberSaveable { mutableStateOf(false) }
    val labels = NationPages.weather(page?.response, mode, texts::decimal) { units.value(it) }
    val open = onRegional?.let { dispatch -> { name: String ->
        dispatch(RegionalEntry.Forecast(name, date = if (tomorrow) RegionalNavigation.tomorrow(now()) else null))
    } }
    val scroll = rememberScrollState()
    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll)) {
        if (open != null) {
            val chipColors = FilterChipDefaults.filterChipColors(
                labelColor = Color.DarkGray, selectedContainerColor = Color(0xFF444444), selectedLabelColor = Color.White,
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                FilterChip(selected = !tomorrow, onClick = { tomorrow = false },
                    label = { Text(texts["LOC_TODAY"]) }, colors = chipColors,
                    modifier = Modifier.testTag("nation-today"))
                FilterChip(selected = tomorrow, onClick = { tomorrow = true },
                    label = { Text(texts["LOC_TOMORROW"]) }, colors = chipColors,
                    modifier = Modifier.testTag("nation-tomorrow"))
            }
            Text(stringResource(R.string.nation_map_current),
                color = Color.DarkGray, style = TextStyle(fontSize = 13.sp), modifier = Modifier.padding(horizontal = 16.dp))
        }
        Spacer(Modifier.height(2.dp))
        ModeBar(NationPages.MODE_KEYS.map { keys -> keys.joinToString("/") { texts[it] } }) { mode = Nationwide.Mode.entries[it] }
        // `<p></p>` under the bar: its 10 px bottom margin takes in the map's 2 px.
        Spacer(Modifier.height(10.dp))
        NationMap(labels, theme, open)
        if (open != null) NationRegionRows(labels, open)
    }
}

/** S11: the strip of pollutant tabs (`changeAirType`), then the map with NationAirCtrl's labels for the chosen one. */
@Composable
private fun NationAir(page: NationPageState.Nation?, units: UnitSettings, texts: ChartTexts, onRegional: ((RegionalEntry) -> Unit)?) {
    var type by rememberSaveable { mutableStateOf(Nationwide.AIR_TYPES.first()) }
    val labels = NationPages.air(page?.response, type, units.airUnit, texts::decimal)
    val open = onRegional?.let { dispatch -> { name: String ->
        dispatch(RegionalEntry.Air(name, type, RegionalNavigation.reading(name, type, page?.response)))
    } }
    val scroll = rememberScrollState()
    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll)) {
        AirStrip(type) { type = it }
        Spacer(Modifier.height(2.dp))
        NationMap(labels, Theme.LIGHT, open)
        if (open != null) NationRegionRows(labels, open)
    }
}

@Composable
private fun NationRegionRows(labels: List<NationLabel>, onRegion: (String) -> Unit) {
    labels.forEach { label ->
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).background(Color.White)
            .clickable(role = Role.Button) { onRegion(label.name) }.testTag("nation-row-${label.name}")
            .padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label.name, color = Color.Black, modifier = Modifier.weight(1f))
            Text(label.lines.joinToString(" · ") { listOf(it.text, it.unit).filter(String::isNotEmpty).joinToString(" ") },
                color = Color.Black)
        }
    }
}

/** Three equal-width buttons retain the original single line and padding wherever the full label fits. */
@Composable
private fun ModeBar(labels: List<String>, onMode: (Int) -> Unit) {
    val dark = Color(0xFF444444)
    val shape = RoundedCornerShape(4.dp)
    val style = line(15.sp, 32.sp, dark, FontWeight.Bold).copy(textMotion = TextMotion.Animated)
    val wrappedStyle = style.copy(
        lineHeight = TextUnit.Unspecified,
        lineHeightStyle = null,
        textAlign = TextAlign.Center,
    )
    val measurer = rememberTextMeasurer()
    SubcomposeLayout(Modifier.fillMaxWidth().border(1.dp, dark, shape)) { constraints ->
        // Keep the original pixel snapping, including the additional right border on the last button.
        val width = constraints.maxWidth.toFloat()
        val share = (width - (labels.size + 1) * 1.dp.toPx() - labels.size * 32.dp.toPx()) / labels.size
        var x = 0f
        val edges = labels.indices.map { i ->
            val w = share + 32.dp.toPx() + 1.dp.toPx() * (if (i == labels.lastIndex) 2 else 1)
            Math.round(x).also { x += w }
        } + Math.round(x)
        val widths = labels.indices.map { edges[it + 1] - edges[it] }
        val standardPadding = 16.dp
        val verticalPadding = 2.dp
        var barHeight = 34.dp.roundToPx()
        val buttonContent = labels.mapIndexed { i, label ->
            val endBorder = if (i == labels.lastIndex) 1.dp else 0.dp
            val labelWidth = measurer.measure(label, style, maxLines = 1, softWrap = false).size.width
            val standardWidth = widths[i] - (standardPadding + 1.dp).roundToPx() - (standardPadding + endBorder).roundToPx()
            val inset = if (labelWidth <= standardWidth) standardPadding else 4.dp
            val start = inset + 1.dp
            val end = inset + endBorder
            val available = (widths[i] - start.roundToPx() - end.roundToPx()).coerceAtLeast(0)
            val wrap = labelWidth > available
            // Allow a break between slash-separated terms, even on Android versions that keep them together.
            val wrappedLabel = if (wrap) label.replace("/", "/\u200B") else label
            if (wrap) {
                // Wrap at the system font size so the full mode name stays readable in narrow windows.
                val textHeight = measurer.measure(wrappedLabel, wrappedStyle, constraints = Constraints(maxWidth = available)).size.height
                barHeight = maxOf(barHeight, textHeight + 2 * verticalPadding.roundToPx())
            }

            @Composable {
                val buttonShape = RoundedCornerShape(topStart = if (i == 0) 4.dp else 0.dp, bottomStart = if (i == 0) 4.dp else 0.dp,
                    topEnd = if (i == labels.lastIndex) 4.dp else 0.dp, bottomEnd = if (i == labels.lastIndex) 4.dp else 0.dp)
                val press = remember { MutableInteractionSource() }
                val pressed by press.collectIsPressedAsState()
                val color = if (pressed) Color.White else dark
                Box(Modifier.background(if (pressed) dark else Color.Transparent, buttonShape)
                    .drawBehind { if (i > 0) drawRect(dark, size = Size(1.dp.toPx(), size.height)) }
                    .clickable(press, indication = null) { onMode(i) }.testTag(NationTags.mode(i))
                    .padding(start = start, end = end), contentAlignment = Alignment.Center) {
                    if (wrap) {
                        Text(wrappedLabel, Modifier.padding(vertical = verticalPadding), style = wrappedStyle.copy(color = color))
                    } else {
                        FixedLine(32.dp) { LineText(label, style.copy(color = color)) }
                    }
                }
            }
        }
        val placeables = buttonContent.mapIndexed { i, content ->
            subcompose(i, content).single().measure(Constraints.fixed(widths[i], barHeight))
        }
        layout(constraints.maxWidth, barHeight) { placeables.forEachIndexed { i, p -> p.place(edges[i], 0) } }
    }
}

/**
 * `ion-scroll` with `.nation-air-label`: a 480 dp row of `.item` tabs that scrolls sideways when the window is narrower.
 * The tabs are 81 dp boxes every 79 dp from -1 dp, 53 dp tall from 2 dp above the strip. They are drawn in order, so
 * each one's left border covers the previous one's right edge. The strip shows the 50 dp under the header; it clips the
 * tabs' top and bottom borders. The chosen tab is `.item-dark`: #444 with a #111 border and white text. The others are
 * white with a #ddd border and black text. Each text is 16 sp, 17 dp from the tab's left.
 */
@Composable
private fun AirStrip(type: String, onType: (String) -> Unit) {
    Box(Modifier.fillMaxWidth().height(50.dp).horizontalScroll(rememberScrollState()).testTag(NationTags.STRIP)) {
        Layout(content = {
            Nationwide.AIR_TYPES.forEach { t ->
                val chosen = t == type
                Box(Modifier.background(if (chosen) Color(0xFF444444) else Color.White)
                    .border(1.dp, if (chosen) Color(0xFF111111) else Color(0xFFDDDDDD))
                    .clickable { onType(t) }.testTag(NationTags.tab(t))) {
                    Box(Modifier.padding(start = 17.dp, top = 17.dp)) {
                        CssText(AnnotatedString(t.uppercase()), TextStyle(fontSize = 16.sp, color = if (chosen) Color.White else Color.Black,
                            textMotion = TextMotion.Animated), maxLines = 1)
                    }
                }
            }
        }, Modifier.width(480.dp).height(50.dp).clipToBounds()) { measurables, _ ->
            val tab = Constraints.fixed(81.dp.roundToPx(), 53.dp.roundToPx())
            val tabs = measurables.map { it.measure(tab) }
            layout(480.dp.roundToPx(), 50.dp.roundToPx()) {
                tabs.forEachIndexed { i, p -> p.place((-1 + 79 * i).dp.roundToPx(), (-2).dp.roundToPx()) }
            }
        }
    }
}

/**
 * `.nation`: the 330×485 dp map (img/kr.png at its size, top centered) with 2 dp margins, centered in the window and
 * from its left edge when the window is narrower. Each label sits at its fixed position in the map (NationLabelBox);
 * a label that larger text makes reach past the window's right edge moves left to stay whole (the Cordova labels, at a
 * fixed text size, fit a 360 dp window).
 */
@Composable
private fun NationMap(labels: List<NationLabel>, theme: Theme, onRegion: ((String) -> Unit)? = null) {
    val images = rememberChartImages()
    Layout(content = {
        Box(Modifier.requiredSize(MAP_WIDTH.dp, 485.dp).testTag(NationTags.MAP)) {
            images["img/kr.png"]?.let { Image(it, null, Modifier.requiredSize(MAP_WIDTH.dp, 485.dp), contentScale = ContentScale.FillBounds, filterQuality = FilterQuality.High) }
        }
        labels.forEach { label ->
            val action = if (onRegion == null) Modifier else Modifier.clickable(role = Role.Button) { onRegion(label.name) }
            NationLabelBox(label, theme, action)
        }
    }, Modifier.fillMaxWidth()) { measurables, constraints ->
        val map = measurables.first().measure(Constraints())
        val placed = measurables.drop(1).map { it.measure(Constraints()) }
        val width = constraints.maxWidth
        val x = max(0, (width - map.width) / 2)
        val visibleBottom = if (onRegion == null) map.height else max(
            map.height, placed.mapIndexed { index, item -> labels[index].top.dp.roundToPx() + item.height }.maxOrNull() ?: 0,
        )
        layout(width, visibleBottom + 2.dp.roundToPx()) {
            map.place(x, 0)
            placed.forEachIndexed { i, p ->
                val left = x + labels[i].left.dp.roundToPx()
                p.place(max(0, min(left, width - p.width)), labels[i].top.dp.roundToPx())
            }
        }
    }
}

/**
 * `.nation-label`: the city's name, then (S10) the weather icon and the values, each line centered, with 4 dp at both
 * sides, on the label's color with 5% elliptic corners. Text is #F5F5F5 at 20 sp on `line-height: normal` lines, and
 * units are 12 sp. The icon (36 dp, margin -3 dp above and -12 dp under) makes its own line 21 dp above the baseline.
 * The next line starts 26 dp under the name, where the icon still overlaps it.
 * The label is absolutely positioned, so its width is CSS's shrink-to-fit: its longest line, but no wider than the map
 * leaves right of it, and no narrower than its longest unbreakable piece. Text wraps at that width, Korean between
 * syllables (울산's 북북서 near the map's edge). Chrome does not break a value such as 1.6km/h, where Android would
 * after the slash, so a line without Korean counts as one piece.
 */
@Composable
private fun NationLabelBox(label: NationLabel, theme: Theme, modifier: Modifier) {
    val images = rememberChartImages()
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val text = TextStyle(fontSize = 20.sp, color = Color(0xFFF5F5F5), textMotion = TextMotion.Animated)
    val icon = label.icon?.let { images["${theme.weather}/$it.png"] }
    val shape = GenericShape { size, _ ->
        addRoundRect(RoundRect(0f, 0f, size.width, size.height, CornerRadius(size.width * 0.05f, size.height * 0.05f)))
    }
    // The label's lines at its shrink-to-fit width: the name and a Korean value (a wind direction) wrap there; a value
    // with its unit is one piece. null stands for the icon's line.
    val rows = remember(label, density, measurer) {
        val values = label.lines.map { l ->
            buildAnnotatedString { append(l.text); if (l.unit.isNotEmpty()) withStyle(SpanStyle(fontSize = 12.sp)) { append(l.unit) } }
        }
        val pad = with(density) { 4.dp.roundToPx() }
        val available = with(density) { (MAP_WIDTH - label.left).dp.roundToPx() } - 2 * pad
        val iconWidth = if (label.icon != null) with(density) { 36.dp.roundToPx() } else 0
        val texts = listOf(AnnotatedString(label.name)) + values
        val wraps = { t: AnnotatedString -> CssMetrics.cjk(t.text) }
        val longest = texts.maxOf { measurer.measure(if (wraps(it)) chromeRuns(it.text) else it, text).size.width }
        val piece = texts.maxOf { if (wraps(it)) chromeMinWidth(measurer, it.text, text) else measurer.measure(it, text).size.width }
        val width = min(max(max(piece, iconWidth), available), max(longest, iconWidth))
        val lines = texts.map { t -> if (wraps(t)) chromeLines(measurer, t.text, text, width).map { chromeRuns(it) } else listOf(t) }
        width to (lines.take(1) + listOfNotNull(if (label.icon != null) listOf(null) else null) + lines.drop(1)).flatten()
    }
    val (width, lines) = rows
    Layout(content = {
        lines.forEach { line ->
            if (line == null) {
                Box(Modifier.size(36.dp)) { icon?.let { Image(it, null, Modifier.size(36.dp), contentScale = ContentScale.FillBounds, filterQuality = FilterQuality.High) } }
            } else {
                CssText(line, text, maxLines = 1)
            }
        }
    }, modifier.background(nationColor(label.background), shape).testTag(NationTags.label(label.name))) { measurables, _ ->
        val pad = 4.dp.roundToPx()
        val parts = measurables.map { it.measure(Constraints()) }
        val strut = CssMetrics.line(AnnotatedString(""), text, text, density)
        var y = 0
        val tops = parts.mapIndexed { i, p ->
            if (lines[i] == null) {
                // The icon's line: its margin box (36 - 3 - 12 dp) above the baseline, the strut's descent under it. The
                // icon itself starts 3 dp above the line and reaches into the next one.
                val top = y - 3.dp.roundToPx()
                y += max(21.dp.roundToPx(), strut.ascent) + strut.descent
                top
            } else {
                y.also { y += p.height }
            }
        }
        layout(width + 2 * pad, y) {
            parts.forEachIndexed { i, p -> p.place(pad + (width - p.width) / 2, tops[i]) }
        }
    }
}

/** `rgba(r,g,b,a)` or `rgba(r, g, b, a)` as a color; the label's translucent black for anything else. */
internal fun nationColor(css: String): Color {
    val v = Regex("""rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)""").matchEntire(css)?.groupValues
        ?: return Color(0f, 0f, 0f, 0.4f)
    return Color(v[1].toInt(), v[2].toInt(), v[3].toInt(), (v[4].toFloat() * 255).roundToInt())
}

/**
 * S12: a `.item.item-body` card per warning, each overlapping the previous one's border. A card is 2 dp wider than
 * the window, so its side borders fall outside it; it has a #ddd border, white background and 16 dp padding, with
 * #444 16 sp text (WarningCardBox).
 */
@Composable
private fun WarningsList(cards: List<WarningCard>, texts: ChartTexts, onWarning: ((WarningSelection) -> Unit)? = null) {
    val scroll = rememberScrollState()
    Column(Modifier.fillMaxSize().offset(y = (-1).dp).scrollOwner(scroll).verticalScroll(scroll).testTag(NationTags.WARNINGS)) {
        cards.forEachIndexed { i, card ->
            // A tap selects what was tapped, with a key only where the whole answer proves which notice it is.
            val tapped = onWarning?.let { open ->
                { section: Int, row: Int? ->
                    val selected = RegionalNavigation.tappedWarning(cards, i, section, row)
                    if (selected != null) open(selected)
                }
            }
            WarningCardBox(card, texts["LOC_SPECIAL_WEATHER_NOTE"], Modifier.offset(y = (-i).dp).testTag(NationTags.card(i)), tapped)
        }
    }
}

/**
 * A card of kma-special.html, laid out as the WebView does:
 * - the heading (h2: black 16 sp on lines 1.2 times its size, 19.2 dp at 16 sp, with 16 dp margins);
 * - the image's line: its own 19 dp line when blocks follow, else the start of the comment's first line;
 * - per situation, the bold title line, the info lines and the empty line of its `<br>`;
 * - the note heading (types 1 and 2);
 * - the comment's lines.
 * Lines are `line-height: normal`: 23 dp with Korean, 19 dp without, and 19 dp for an empty line (the strut).
 * [onWarning] gets the tapped section's place in the card and, for one of its lines, the line's.
 */
@Composable
internal fun WarningCardBox(card: WarningCard, note: String, modifier: Modifier,
                            onWarning: ((section: Int, row: Int?) -> Unit)? = null) {
    val body = TextStyle(fontSize = 16.sp, color = Color(0xFF444444), textMotion = TextMotion.Animated, lineBreak = LineBreak.Simple)
    val bold = body.copy(fontWeight = FontWeight.Bold)
    val heading = line(16.sp, 19.2.sp, Color.Black).copy(textMotion = TextMotion.Animated, lineBreak = LineBreak.Simple)
    val blocks = card.situations.isNotEmpty() || card.note
    Column(modifier.fillMaxWidth().background(Color.White).drawBehind {
        // The side borders fall outside the window.
        val h = 1.dp.toPx()
        drawRect(BORDER, size = Size(size.width, h))
        drawRect(BORDER, topLeft = Offset(0f, size.height - h), size = Size(size.width, h))
    }.padding(horizontal = 16.dp, vertical = 17.dp)) {
        Spacer(Modifier.height(16.dp))
        // `line-height: 1.2`: 19.2 dp at 16 sp, growing with the font scale.
        Paragraph(card.heading, heading, fixed = with(LocalDensity.current) { (16.sp * 1.2f).toDp() })
        Spacer(Modifier.height(16.dp))
        if (blocks) {
            Spacer(Modifier.height(strutLine()))
            card.situations.forEachIndexed { section, s ->
                WarningLine(s.title, bold, onWarning?.let { { it(section, null) } })
                s.lines.forEachIndexed { row, area -> WarningLine(area, body, onWarning?.let { { it(section, row) } }) }
                Spacer(Modifier.height(strutLine()))
            }
            if (card.note) Paragraph(note, bold)
        }
        // Without blocks the comment's first line follows the image and the white space after it, which is not at a
        // line's start and stays: one space.
        val comment = if (blocks) card.comment else card.comment.mapIndexed { i, l -> if (i == 0 && l.isNotEmpty()) " $l" else l }
        comment.forEach { if (it.isEmpty()) Spacer(Modifier.height(strutLine())) else Paragraph(it, body) }
        if (!blocks && card.comment.isEmpty()) Spacer(Modifier.height(strutLine()))
    }
}

private val BORDER = Color(0xFFDDDDDD)

/** An empty line of 16 px text: the strut's ascent and descent (Roboto). */
@Composable
private fun strutLine(): Dp {
    val density = LocalDensity.current
    return with(density) { CssMetrics.heightDp("", TextStyle(fontSize = 16.sp), density).dp }
}

@Composable
private fun WarningLine(text: String, style: TextStyle, open: (() -> Unit)?) {
    if (open == null) Paragraph(text, style)
    else Box(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open)) { Paragraph(text, style) }
}

/** The reader's choice while the page's answer is on its way: the app's spinner, and none of the answer before. */
@Composable
private fun WarningWaiting() {
    Box(Modifier.fillMaxSize().background(Color.White).progressSemantics().testTag("warning-detail-loading"), contentAlignment = Alignment.Center) {
        Bubbles(Modifier.size(28.dp), Color(0xFF444444))
    }
}

/** Above the list, once the reader's choice was not found in the answer: announced without taking the focus. */
@Composable
private fun WarningNotFound() {
    Text(stringResource(R.string.warning_selection_unavailable), color = Color(0xFF444444), style = TextStyle(fontSize = 14.sp),
        modifier = Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 16.dp, vertical = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }.testTag("warning-selection-unavailable"))
}

@Composable
private fun RegionalWarning(notice: WarningSelection, texts: ChartTexts) {
    val status = stringResource(when (notice.status) {
        WarningSelection.Status.UNVERIFIED -> R.string.warning_status_unverified
        WarningSelection.Status.ENDED -> R.string.warning_status_ended
        WarningSelection.Status.UNAVAILABLE -> R.string.warning_status_unavailable
    })
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).background(Color.White)
        .padding(16.dp).testTag("warning-detail"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(notice.card.heading, fontWeight = FontWeight.Bold, color = Color.Black)
        Text(status, color = Color.DarkGray, modifier = Modifier.testTag("warning-status"))
        notice.issuedAt?.let { Text(it, modifier = Modifier.testTag("warning-issued-at")) }
        Text(notice.section.title, fontWeight = FontWeight.Bold, color = Color.Black)
        if (notice.area != null) {
            Text(stringResource(R.string.warning_affected_area, notice.area.orEmpty()), color = Color.Black,
                modifier = Modifier.testTag("warning-affected-area"))
        } else notice.section.lines.forEach { Text(it, color = Color.Black) }
        if (notice.card.note) Text(texts["LOC_SPECIAL_WEATHER_NOTE"], color = Color.Black)
        notice.card.comment.forEach { Text(it, color = Color.Black) }
    }
}

/**
 * A block of text wrapped as Chrome wraps it (chromeLines: greedy, between Korean syllables too), each line on its own
 * CSS line box. With [fixed] (a set `line-height`) a line is that tall with its text on the primary font's baseline, as
 * Chrome places it whatever fallback font draws the text. Otherwise the line is `line-height: normal` from the fonts it
 * uses (CssText), with Chrome's borrowed pixel when a descent rounds down. An empty text makes no line.
 */
@Composable
private fun Paragraph(text: String, style: TextStyle, fixed: Dp? = null) {
    if (text.isEmpty()) return
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = constraints.maxWidth
        val lines = remember(text, style, width) { chromeLines(measurer, text, style, width).map { chromeRuns(it) } }
        val baseline = remember(style) { measurer.measure("x", style).firstBaseline.roundToInt() }
        Column {
            lines.forEach { l ->
                if (fixed != null) {
                    Layout(content = { Text(l, style = style, maxLines = 1, softWrap = false) }) { measurables, _ ->
                        val p = measurables.first().measure(Constraints())
                        layout(p.width, fixed.roundToPx()) { p.place(0, baseline - p[FirstBaseline]) }
                    }
                } else {
                    CssText(l, style, maxLines = 1, borrow = true)
                }
            }
        }
    }
}

/**
 * `$ionicLoading` with the app's template (`<ion-spinner icon="bubbles" class="spinner-stable">`): the backdrop
 * (#000 at 0.4) over the page, header included, and in the middle a 68×72 dp box (#000 at 0.7, 5 dp corners, 20 dp
 * padding) with the 28 dp spinner in #f8f8f8 at its top left.
 */
@Composable
internal fun IonicLoading() {
    CoverBanner()
    Box(Modifier.fillMaxSize().modalFocusLayer().background(Color(0f, 0f, 0f, 0.4f)).pointerInput(Unit) {}.testTag(NationTags.LOADING), contentAlignment = Alignment.Center) {
        Box(Modifier.size(68.dp, 72.dp).background(Color(0f, 0f, 0f, 0.7f), RoundedCornerShape(5.dp)).testTag(NationTags.LOADING_BOX).padding(20.dp)) {
            Bubbles(Modifier.size(28.dp), Color(0xFFF8F8F8))
        }
    }
}
