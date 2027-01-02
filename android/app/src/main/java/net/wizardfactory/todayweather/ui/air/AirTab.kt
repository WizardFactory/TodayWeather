package net.wizardfactory.todayweather.ui.air

import net.wizardfactory.todayweather.ui.forecast.HeaderSearch
import net.wizardfactory.todayweather.ui.forecast.HeaderActions
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.res.stringResource
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.ui.forecast.ForecastColors
import net.wizardfactory.todayweather.ui.forecast.RegionalAirContent
import net.wizardfactory.todayweather.ui.forecast.RegionalAirLinkStatus
import net.wizardfactory.todayweather.ui.forecast.RegionalForecast
import net.wizardfactory.todayweather.ui.forecast.RegionalText
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.cityRecord
import net.wizardfactory.todayweather.core.domain.nation.RegionalEntry
import net.wizardfactory.todayweather.core.domain.air.AirPage
import net.wizardfactory.todayweather.core.domain.air.AirScope
import net.wizardfactory.todayweather.core.domain.forecast.PageAction
import net.wizardfactory.todayweather.core.domain.forecast.PlaceIndex
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.ui.forecast.LOCATION_OFF
import net.wizardfactory.todayweather.ui.forecast.LOCATION_ON
import net.wizardfactory.todayweather.ui.forecast.SourceDialog
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.WeatherTabTags
import net.wizardfactory.todayweather.ui.forecast.hasPushInfo
import net.wizardfactory.todayweather.ui.forecast.rememberScreenMetrics
import net.wizardfactory.todayweather.ui.shell.BarButton
import net.wizardfactory.todayweather.ui.shell.Glyphs
import net.wizardfactory.todayweather.ui.shell.Icon
import net.wizardfactory.todayweather.ui.shell.OutlinedText
import net.wizardfactory.todayweather.ui.shell.TabContent
import net.wizardfactory.todayweather.ui.shell.line

/**
 * The Air tab, S05 (#2888): a visit of AirCtrl's scope, new each time the tab opens, on the pollutant of the link
 * ([code], `?code=`, else the overall index). It applies the selected place's record whenever it changes, and on each
 * of TabCtrl's `applyEvent`s ([applies]: a load starting, the gate included, or a response applied) it returns to
 * the first station first. A detail or station cell selects its pollutant or station and brings the page to the top;
 * the current weather opens S03 ([onWeather]); the standard opens the units page ([onUnits], `goUnitsPage`) and the
 * forecast source its popup (O08). The title, location glyph (inert on S05, A10), refresh indicator, bell and share are the
 * weather pages'. A new air standard chosen on S08 goes to the visit as it is (`changeAirUnitEvent`).
 */
@Composable
internal fun rememberAirTab(state: AppState, entries: Map<String, WeatherEntry>, loading: Set<String>, theme: Theme, host: WeatherTabHost,
                   code: String?, applies: Int, onWeather: () -> Unit, onUnits: () -> Unit = {}, locating: Boolean = false,
                   /** The pollutant shown ([AirScope.aqiCode]) after each apply or tap: what a share from S05 sends. */
                   onShown: (String?) -> Unit = {}, regional: RegionalForecast? = null, regionalAir: RegionalEntry.Air? = null,
                   retainMetric: Boolean = false, explicitReady: Boolean = false, explicitPending: Boolean = false): TabContent {
    val metrics = rememberScreenMetrics()
    val texts = host.texts
    val airUnit = state.units.airUnit
    val visit = remember(metrics, regionalAir, retainMetric, code) { AirScope(metrics, airUnit) }
    var chosenMetric by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf<String?>(null) }
    visit.airUnit = airUnit
    val index = state.placeIndex
    val place = state.places.getOrNull(index)
    LaunchedEffect(place) { place?.let { host.readCache(it) } }
    val entry = place?.let { entries[WeatherRepository.key(it)] }
    val record = remember(place, entry) { place?.let { cityRecord(it, entry) } }
    val hasPush = remember(state.push, state.pushPlaces, index) { hasPushInfo(state, index) }
    val enabled = PlaceIndex.enabledCount(state.places.map { it.disable })
    // The `applyEvent` count the visit has seen; null until it opened.
    val seen = remember(visit) { arrayOfNulls<Int>(1) }
    // The apply is the visit's own state, so it runs while composing, before the page reads it.
    val applied = remember(visit, record, hasPush, enabled, applies) {
        val last = seen[0]
        seen[0] = applies
        when {
            last == null -> visit.open(record, chosenMetric ?: code, enabled, hasPush, retainMetric = regionalAir != null || retainMetric)
            last != applies -> visit.applyEvent(record, enabled, hasPush)
            else -> visit.apply(record, enabled, hasPush)
        }
        Any()
    }
    var taps by remember(visit) { mutableIntStateOf(0) }
    val shown = visit.aqiCode
    SideEffect { onShown(shown) }
    val page = remember(applied, taps, texts, airUnit) { AirPage(visit, texts) }
    val content = remember(page, metrics, regionalAir) { AirContent(page, metrics, visit.airChart, visit.standard, texts["LOC_HOUR"], regionalAir?.reading) }
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    var source by remember(visit) { mutableStateOf<String?>(null) }
    val loadingSelected = place != null && (WeatherRepository.key(place) in loading || place.currentPosition && locating)
    // `$ionicScrollDelegate.scrollTop()`: at once, without animation.
    fun toTop() {
        taps++
        scope.launch { scroll.scrollTo(0) }
    }
    return TabContent(
        title = page.title,
        refreshing = if (place != null && !place.disable) loadingSelected else null,
        // As on the weather pages (#3180): the current position's glyph before the name, the search button after it.
        beforeTitle = { colors ->
            if (page.currentPosition && !loadingSelected) {
                // `switchToLocationSettings()` is not defined on S05: the glyph does nothing (A10).
                val glyph = if (host.locationEnabled()) LOCATION_ON else LOCATION_OFF
                Icon {
                    OutlinedText("$glyph ", line(19.sp, TextUnit.Unspecified, colors.headerText, family = Glyphs.materialIcons), colors.headerOutline,
                        Modifier.testTag(WeatherTabTags.LOCATION))
                }
            }
        },
        afterTitle = { colors -> HeaderSearch(colors, host) },
        actions = { colors -> HeaderActions(colors, host, page.hasPush) },
        page = {
            AirScreen(content, theme, onPrevious = host.onPrevious, onNext = host.onNext,
                onCode = { c ->
                    chosenMetric = c
                    visit.setCode(c)
                    toTop()
                },
                onStation = { i ->
                    visit.setStation(i)
                    toTop()
                },
                onWeather = onWeather,
                onAction = { action ->
                    when (action) {
                        PageAction.Units -> onUnits()
                        is PageAction.AirForecastInfo -> if (action.source == "kaq" || action.source == "airkorea") source = action.source
                        else -> {}
                    }
                },
                scrollState = scroll,
                regionalDetails = {
                    if (regional != null && place?.disable == false) {
                        val color = ForecastColors.of(theme, daily = false).text
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (retainMetric && explicitReady) RegionalAirLinkStatus(
                                regional, shown ?: "aqi", regionalAir?.reading, explicitPending, color, visit.stnIndex)
                            if (regional.hasAir || retainMetric) RegionalAirContent(regional, shown ?: "aqi", color,
                                visit.stnIndex.takeIf { retainMetric }, explicit = retainMetric)
                            else if (!retainMetric) RegionalText(stringResource(R.string.regional_air_unavailable), color)
                        }
                    }
                })
        },
        popups = { source?.let { s -> SourceDialog(s, texts) { source = null } } },
    )
}
