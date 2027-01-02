package net.wizardfactory.todayweather.ui.forecast

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.math.BigDecimal
import java.text.DateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.ui.chart.ForecastGustMarker
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.data.ForecastPresentation
import net.wizardfactory.todayweather.core.domain.AirQuality
import net.wizardfactory.todayweather.core.domain.forecast.ForecastFormat
import net.wizardfactory.todayweather.core.domain.HourlyPill
import net.wizardfactory.todayweather.core.domain.RegionalPollen
import net.wizardfactory.todayweather.core.domain.Tier1Key
import net.wizardfactory.todayweather.core.domain.WindKind
import net.wizardfactory.todayweather.core.domain.nation.RegionalReading

private val sectionShape = RoundedCornerShape(12.dp)
private val pollenInk = Color(0xFF2D5939)
private val pollenSurface = Color(0xFFE7F3E9)

@Composable
internal fun RegionalHighlights(
    forecast: RegionalForecast, colors: ForecastColors,
    onWarning: () -> Unit, onAir: () -> Unit, onMetric: (HourlyPill) -> Unit,
) {
    val keys = forecast.policy.tier1Keys
    if (keys.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        keys.forEach { key ->
            val warning = forecast.warnings.firstOrNull()
            if (key == Tier1Key.WARNING && warning != null) {
                val (ink, background) = warningColors(warning.severity)
                val label = listOfNotNull(warning.event, warning.severity, warning.issuer, forecast.validity(warning)).joinToString(" · ")
                RegionalAction(label, ink, background, Modifier.fillMaxWidth().testTag("regional-warning"), onClick = onWarning)
            } else {
                val label = forecast.highlightLabel(key)
                val (ink, background) = if (key == Tier1Key.POLLEN) pollenInk to pollenSurface else colors.text to colors.page
                RegionalAction(label, ink, background, Modifier.testTag("regional-highlight-${key.id}")) {
                    when (key) {
                        Tier1Key.AQI -> onAir()
                        Tier1Key.WIND_GUST -> onMetric(HourlyPill.WIND)
                        Tier1Key.POLLEN -> onMetric(HourlyPill.AIR_POLLEN)
                        else -> onMetric(HourlyPill.FEELS)
                    }
                }
            }
        }
    }
}

@Composable
internal fun forecastGustMarkers(forecast: RegionalForecast, chartRows: List<Long?>): List<ForecastGustMarker> {
    val clock = displayFormats().minuteDateTime(forecast.zone)
    return forecast.hours.mapNotNull { hour ->
        val at = hour.metrics.atMs?.toLong() ?: return@mapNotNull null
        val gust = hour.metrics.windGustMps ?: return@mapNotNull null
        val column = chartRows.indexOfFirst { it != null && it >= at }
        val next = chartRows.getOrNull(column) ?: return@mapNotNull null
        val position = if (next == at) column.toDouble() else {
            val previous = chartRows.getOrNull(column - 1)?.takeIf { it < at && it < next } ?: return@mapNotNull null
            column - 1 + (at - previous).toDouble() / (next - previous)
        }
        val value = wind(gust, forecast.units.windSpeedUnit)
        val label = stringResource(R.string.regional_gust_value, value) + " · " + clock.format(Date(at))
        ForecastGustMarker(at, position, value, label)
    }
}

@Composable
internal fun ForecastReadingRoutes(
    forecast: RegionalForecast, colors: ForecastColors, daily: Boolean, selected: Long?, requestedDate: String?,
    focusModifier: (String) -> Modifier, select: (Long, String) -> Unit,
) {
    var expanded by remember(forecast.zone, daily) { mutableStateOf(false) }
    val date = displayFormats().date(forecast.zone)
    val clock = displayFormats().minuteDateTime(forecast.zone)
    val dayFormat = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).apply { timeZone = forecast.zone }
    val container = Modifier.fillMaxWidth().padding(12.dp)
    Column(if (daily) container.testTag(ForecastTags.DATED_ROWS) else container, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (daily) {
            val local = java.util.Calendar.getInstance(forecast.zone)
            val comparisonDates = mutableSetOf<String>()
            val requested = forecast.days.firstOrNull { it.date.replace("-", "") == requestedDate }
            for (shift in -1..1) {
                local.timeInMillis = forecast.now
                local.add(java.util.Calendar.DAY_OF_MONTH, shift)
                val key = dayFormat.format(local.time)
                comparisonDates.add(key)
                val day = forecast.days.firstOrNull { it.date == key }
                val fallback = local.timeInMillis
                val tag = if (day != null && day == requested) "regional-day-$requestedDate" else "forecast-day-$key"
                RegionalAction(date.format(local.time), colors.link, colors.card,
                    Modifier.testTag(tag).then(focusModifier(tag)).semantics {
                        this.selected = (selected ?: requested?.startMillis) == (day?.startMillis ?: fallback)
                    }) {
                    select(day?.startMillis ?: fallback, tag)
                }
                if (day == null) RegionalText(stringResource(R.string.LOC_FORECAST_UNAVAILABLE), colors.text)
                else ForecastDayText(day, forecast, colors.text)
            }
            if (requested != null && requested.date !in comparisonDates) {
                val tag = "regional-day-$requestedDate"
                RegionalAction(date.format(Date(requested.startMillis)), colors.link, colors.card,
                    Modifier.testTag(tag).then(focusModifier(tag)).semantics {
                        this.selected = (selected ?: requested.startMillis) == requested.startMillis
                    }) { select(requested.startMillis, tag) }
            }
        }
        val hourTimes = forecast.readingHours.mapNotNull { it.metrics.atMs?.toLong() }.distinct()
        val choices = if (daily) forecast.days.map { it.startMillis } else hourTimes
        val hourLabels = forecastHourLabels(hourTimes, clock, forecast.zone)
        if (choices.isNotEmpty()) {
            val name = stringResource(if (daily) R.string.LOC_FORECAST_CHOOSE_DATE else R.string.LOC_FORECAST_CHOOSE_TIME)
            val tag = if (daily) "forecast-date-list" else "forecast-hour-list"
            RegionalAction(name, colors.link, colors.card, Modifier.testTag(tag).then(focusModifier(tag))) { expanded = !expanded }
            if (expanded) for (at in choices.distinct()) {
                val tag = "forecast-choice-$at"
                RegionalAction(if (daily) date.format(Date(at)) else hourLabels.getValue(at), colors.link, colors.card,
                    Modifier.testTag(tag).then(focusModifier(tag)).semantics { this.selected = selected == at }) { select(at, tag) }
            }
        }
    }
}

@Composable
private fun ForecastDayText(day: RegionalDay, forecast: RegionalForecast, color: Color, details: Boolean = false) {
    val unit = forecast.units.temperatureUnit
    if (day.highC != null && day.lowC != null) RegionalText(stringResource(R.string.LOC_FORECAST_RANGE)
        .replace("{high}", temperature(day.highC, unit)).replace("{low}", temperature(day.lowC, unit)), color)
    day.humidity?.let { RegionalText(stringResource(R.string.regional_humidity_value, percent(it)), color) }
    day.wind?.let {
        val unit = forecast.units.windSpeedUnit.let { unit -> if (unit == "bft") "Bft" else unit }
        RegionalText(stringResource(R.string.LOC_WIND_SPEED) + " · " + number(it) + " " + unit, color)
    }
    day.rainChance?.let { RegionalText(stringResource(R.string.LOC_PROBABILITY_OF_PRECIPITATION) + " · " + percent(it), color) }
    day.rainMm?.let { value ->
        val unitOfRain = forecast.units.precipitationUnit
        val amount = number(if (unitOfRain == "in") value / 25.4 else value) + " " + unitOfRain
        val basis = when (day.rainBasis) {
            "observed" -> R.string.regional_precip_observed
            "partial" -> R.string.regional_precip_partial
            "approx" -> R.string.regional_precip_approx
            "forecast" -> R.string.regional_precip_forecast
            else -> null
        }
        val period = day.rainHours?.let { " · " + number(it) + " " + stringResource(R.string.LOC_HOUR) }.orEmpty()
        RegionalText((basis?.let { stringResource(it, amount) } ?: amount) + period, color)
    }
    if (details) {
        day.sunrise?.let { RegionalText(stringResource(R.string.LOC_SUNRISE) + " · " + it, color) }
        day.sunset?.let { RegionalText(stringResource(R.string.LOC_SUNSET) + " · " + it, color) }
        day.foodSafety?.let { RegionalText(it, color) }
        day.kmaPollenRows.forEach { pollen -> RegionalText(forecastMessageText(LocalContext.current, pollen.labelKey) + " · " + pollen.gradeLabel, color) }
        ForecastSnow(day.snowDepth, day.snowfall, day.snowHours, forecast.units.precipitationUnit, color)
        if (day.warning) {
            val calendar = java.util.Calendar.getInstance(forecast.zone).apply { timeInMillis = day.startMillis }
            calendar.add(java.util.Calendar.DATE, 1)
            forecast.warnings.filter { it.from?.let { from -> from < calendar.timeInMillis } == true &&
                it.end?.let { end -> end > day.startMillis } == true }.forEach { RegionalText(it.event, color) }
        }
    }
    day.uv?.let { RegionalText(stringResource(R.string.regional_uv_value, number(it)), color) }
    if (day.warning) RegionalText(stringResource(R.string.regional_warning), color)
    day.pollen?.let { PollenSummary(it) }
}

@Composable
internal fun ForecastReadingDetails(forecast: RegionalForecast, selected: Long, daily: Boolean, select: (Long) -> Unit, close: () -> Unit) {
    val dates = displayFormats().date(forecast.zone)
    val clock = displayFormats().minuteDateTime(forecast.zone)
    val calendar = java.util.Calendar.getInstance(forecast.zone).apply { timeInMillis = selected }
    val day = calendar.get(java.util.Calendar.DAY_OF_YEAR)
    val year = calendar.get(java.util.Calendar.YEAR)
    val hourTimes = forecast.readingHours.mapNotNull { it.metrics.atMs?.toLong() }.distinct()
    val hoursForDay = if (daily) hourTimes.filter {
        calendar.timeInMillis = it
        day == calendar.get(java.util.Calendar.DAY_OF_YEAR) && year == calendar.get(java.util.Calendar.YEAR)
    } else emptyList()
    var subHour by remember(selected, daily) { mutableStateOf<Long?>(null) }
    var picker by remember { mutableStateOf(false) }
    val showDay = daily && subHour == null
    val shown = subHour ?: selected
    val options = if (showDay) forecast.days.map { it.startMillis } else if (daily) hoursForDay else hourTimes
    val index = options.indexOf(shown)
    val hourLabels = forecastHourLabels(hourTimes, clock, forecast.zone)
    fun choose(at: Long) { if (subHour == null) select(at) else subHour = at }
    RegionalPopup(R.string.LOC_FORECAST_DETAIL, "forecast-reading-details", { if (subHour == null) close() else subHour = null }) {
        RegionalText(if (showDay) dates.format(Date(shown)) else hourLabels[shown] ?: clock.format(Date(shown)), Color.Black, strong = true)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (index > 0) RegionalAction(stringResource(R.string.LOC_FORECAST_PREVIOUS), Color.Black, Color.White) { choose(options[index - 1]) }
            if (index in 0 until options.lastIndex) RegionalAction(stringResource(R.string.LOC_FORECAST_NEXT), Color.Black, Color.White) { choose(options[index + 1]) }
        }
        if (options.isNotEmpty()) {
            val name = stringResource(if (showDay) R.string.LOC_FORECAST_CHOOSE_DATE else R.string.LOC_FORECAST_CHOOSE_TIME)
            RegionalAction(name, Color.Black, Color.White, Modifier.testTag("forecast-reading-picker")) { picker = true }
            DropdownMenu(expanded = picker, onDismissRequest = { picker = false }) {
                options.forEach { at ->
                    DropdownMenuItem(text = { Text(if (showDay) dates.format(Date(at)) else hourLabels.getValue(at)) },
                        onClick = { picker = false; choose(at) })
                }
            }
        }
        if (showDay && hoursForDay.isNotEmpty()) {
            RegionalAction(stringResource(R.string.LOC_HOURLY_FORECAST), Color.Black, Color.White, Modifier.testTag("forecast-day-hours")) {
                subHour = hoursForDay.first()
            }
        } else if (subHour != null) {
            RegionalAction(stringResource(R.string.LOC_FORECAST_BACK), Color.Black, Color.White) { subHour = null }
        } else if (!daily) {
            options.firstOrNull { it >= forecast.now }?.let { next ->
                RegionalAction(stringResource(R.string.LOC_FORECAST_NOW), Color.Black, Color.White) { choose(next) }
            }
        }
        if (showDay) forecast.days.firstOrNull { it.startMillis == shown }?.let { ForecastDayText(it, forecast, Color.Black, details = true) }
        else forecast.readingHours.firstOrNull { it.metrics.atMs?.toLong() == shown }?.let { hour ->
            val sample = hour.metrics
            sample.tempC?.let { RegionalText(temperature(it, forecast.units.temperatureUnit), Color.Black) }
            sample.feelsLikeC?.let { RegionalText(stringResource(R.string.regional_feels_value, temperature(it, forecast.units.temperatureUnit)), Color.Black) }
            sample.windGustMps?.let { RegionalText(stringResource(R.string.regional_gust_value, wind(it, forecast.units.windSpeedUnit)), Color.Black) }
            sample.wbgtC?.let { RegionalText(stringResource(R.string.regional_wbgt_value, temperature(it, forecast.units.temperatureUnit)), Color.Black) }
            sample.uvIndex?.let { RegionalText(stringResource(R.string.regional_uv_value, number(it)), Color.Black) }
            sample.humidity?.let { RegionalText(stringResource(R.string.regional_humidity_value, percent(it)), Color.Black) }
            val speed = sample.windMps?.let { wind(it, forecast.units.windSpeedUnit) } ?: hour.displayWind?.let {
                number(it) + " " + (if (forecast.units.windSpeedUnit == "bft") "Bft" else forecast.units.windSpeedUnit)
            }
            speed?.let { RegionalText(stringResource(R.string.LOC_WIND_SPEED) + " · " + it, Color.Black) }
            sample.windDegrees?.let { RegionalText(stringResource(R.string.LOC_WIND_DIRECTION) + " · " + number(it) + "°", Color.Black) }
            ForecastSnow(hour.snowDepth, hour.snowfall, hour.snowHours, forecast.units.precipitationUnit, Color.Black)
            val previous = forecast.priorSameHour(shown)?.metrics
            previous?.tempC?.let { earlier ->
                val value = temperature(earlier, forecast.units.temperatureUnit)
                val delta = sample.tempC?.let { (it - earlier) * if (forecast.units.temperatureUnit == "F") 1.8 else 1.0 }
                val change = delta?.let { (if (it > 0) "+" else "") + number(it) + "°" + forecast.units.temperatureUnit }
                RegionalText(listOfNotNull(stringResource(R.string.LOC_FORECAST_PRIOR_HOUR), value, change).joinToString(" · "),
                    Color.Black, modifier = Modifier.testTag("forecast-prior-hour"))
            }
            hour.rainChance?.let {
                RegionalText(stringResource(R.string.LOC_PROBABILITY_OF_PRECIPITATION) + " · " + percent(it), Color.Black)
            }
            hour.precipitation?.let {
                val amount = number(it) + " " + forecast.units.precipitationUnit
                val basis = when (hour.precipitationBasis) {
                    "observed" -> R.string.regional_precip_observed
                    "forecast" -> R.string.regional_precip_forecast
                    "approx" -> R.string.regional_precip_approx
                    "partial" -> R.string.regional_precip_partial
                    else -> null
                }
                val period = hour.rainHours?.let { hours -> " · " + number(hours) + " " + stringResource(R.string.LOC_HOUR) }.orEmpty()
                RegionalText(stringResource(R.string.LOC_PRECIPITATION) + " · " + (basis?.let { key -> stringResource(key, amount) } ?: amount) + period,
                    Color.Black)
            }
        }
        if (index == -1) RegionalText(stringResource(R.string.LOC_FORECAST_UNAVAILABLE), Color.Black)
    }
}

@Composable
private fun ForecastSnow(depth: Double?, accumulation: Double?, hours: Double?, unit: String, color: Color) {
    depth?.let { RegionalText(stringResource(R.string.LOC_FORECAST_SNOW_DEPTH) + " · " + number(it) + " " + unit, color) }
    accumulation?.let {
        val period = hours?.let { length -> " · " + number(length) + " " + stringResource(R.string.LOC_HOUR) }.orEmpty()
        RegionalText(stringResource(R.string.LOC_SNOWFALL) + " · " + number(it) + " " + unit + period, color)
    }
}

internal fun forecastHourLabels(times: List<Long>, clock: java.text.DateFormat, zone: java.util.TimeZone): Map<Long, String> {
    val labels = times.associateWith { clock.format(Date(it)) }
    val counts = labels.values.groupingBy { it }.eachCount()
    val offset = java.text.SimpleDateFormat("'UTC'XXX", java.util.Locale.ROOT).apply { timeZone = zone }
    return labels.mapValues { (at, label) -> if (counts[label] == 1) label else "$label · ${offset.format(Date(at))}" }
}

@Composable
internal fun RegionalWarningDetails(forecast: RegionalForecast, onClose: () -> Unit, onExternal: (String) -> Unit) {
    RegionalPopup(R.string.regional_warning, "regional-warning-details", onClose) {
        forecast.warnings.forEach { warning ->
            val (ink, surface) = warningColors(warning.severity)
            val context = LocalContext.current
            val title = ForecastPresentation.kmaWarningName(warning.event, warning.hazard, warning.level,
                context.resources.configuration.locales[0]) { forecastMessageText(context, it) }
            RegionalText(title, ink, strong = true, modifier = Modifier.testTag("regional-warning-event")
                .background(surface, sectionShape).padding(8.dp))
            val coverage = forecast.validity(warning)?.let { validity ->
                if (warning.french) stringResource(if (warning.maximum) R.string.LOC_FORECAST_PERIOD_MAX else R.string.LOC_FORECAST_COVERAGE) + " · " + validity
                else validity
            }
            val published = warning.publication?.let { stringResource(R.string.LOC_FORECAST_PUBLISHED) + " · " + forecast.warningTime(it) }
            listOfNotNull(warning.issuer, warning.severity, warning.area, coverage, published,
                warning.event.takeIf { it != title }, warning.description, warning.instruction)
                .forEach { RegionalText(it, Color.Black) }
            if (warning.id in forecast.presentation?.continuationIds.orEmpty())
                RegionalText(stringResource(R.string.LOC_FORECAST_CONTINUATION), Color.Black)
            warning.url?.let { url ->
                RegionalAction(stringResource(R.string.regional_official_warnings), Color(0xFF154C7A), Color.White) { onExternal(url) }
            }
        }
    }
}

/** The reading of the region that opened this air view (#3486): where it is from, the pollutant, its value and its time. */
@Composable
internal fun RegionalReadingText(reading: RegionalReading, color: Color, modifier: Modifier = Modifier) {
    val scope = when (reading.scope) {
        "province-average" -> stringResource(R.string.regional_province_average)
        "representative-point" -> stringResource(R.string.regional_representative, reading.city)
        else -> stringResource(R.string.regional_observation)
    }
    val metric = if (reading.metric == "pm25") "PM2.5" else reading.metric.uppercase(java.util.Locale.ROOT)
    Text(listOfNotNull(reading.region, scope, metric, "${reading.value} ${reading.unit}", reading.observedAt).joinToString(" · "),
        color = color, modifier = modifier.testTag("regional-air-reading"))
}

@Composable
internal fun RegionalAirDetails(forecast: RegionalForecast, code: String, reading: RegionalReading? = null,
                                explicit: Boolean = false, pending: Boolean = false, covered: Boolean = false,
                                onClose: () -> Unit) {
    val cover = if (covered) Modifier.semantics { hideFromAccessibility() } else Modifier
    RegionalPopup(R.string.regional_air_details, "regional-air-details", onClose, modifier = cover) {
        reading?.let { RegionalReadingText(it, Color.Black) }
        if (explicit && !covered) RegionalAirLinkStatus(forecast, code, reading, pending, Color.Black)
        RegionalAirContent(forecast, code, Color.Black, explicit = explicit)
    }
}

@Composable
internal fun CompactForecastAir(forecast: RegionalForecast, color: Color) {
    val station = forecast.airStations.firstOrNull { it.hasObservation }
    val reading = station?.last
    if (station != null && reading != null) {
        val source = when (reading.text("source")) {
            "airkorea", "airkorea_who" -> "AirKorea"
            "airnow", "aqicn", "waqi" -> "US EPA"
            "openweather", "owm" -> "OpenWeather"
            "google" -> "Google Maps"
            else -> forecast.units.airUnit
        }
        val gradeLabels = listOf(R.string.LOC_FORECAST_GRADE_GOOD, R.string.LOC_FORECAST_GRADE_MODERATE,
            R.string.LOC_FORECAST_GRADE_UNHEALTHY, R.string.LOC_FORECAST_GRADE_VERY_UNHEALTHY)
        val grade = reading.number("aqiGrade")?.toInt()?.let { gradeLabels.getOrNull(it - 1) }
        val value = if (source == "AirKorea" && grade != null) stringResource(grade)
            else reading.number("aqiValue")?.let { stringResource(R.string.LOC_AQI) + " " + number(it) }
        val at = station.readingAt?.let { displayFormats().minuteDateTime(forecast.zone).format(Date(it)) }
        RegionalText(listOfNotNull(value, source, reading.text("stationName"), at, reading.text("attribution")).joinToString(" · "), color,
            modifier = Modifier.padding(horizontal = 12.dp).testTag("forecast-compact-air"))
    } else {
        val text = forecast.airForecast?.let { stringResource(R.string.LOC_FORECAST_AIR_FORECAST) + " · " + it.attribution }
            ?: forecast.airSummary
        if (text != null) RegionalText(text, color, modifier = Modifier.padding(horizontal = 12.dp).testTag("forecast-compact-air"))
    }
}

internal fun regionalAirAvailable(
    forecast: RegionalForecast, code: String, reading: RegionalReading?, stationIndex: Int? = null,
    allowCoordinate: Boolean = true,
): Boolean {
    val regionalAt = reading?.observedAt?.let(::regionalAirTimestamp)
    if (reading?.metric == code && reading.value.toDoubleOrNull()?.let { it.isFinite() && it >= 0 } == true &&
        regionalAt != null && regionalAt >= forecast.now - 10_800_000) return true
    val stations = forecast.airStations.filter { stationIndex == null || it.sourceIndex == stationIndex }
    val hasStationReading = stations.any { station ->
        val fresh = station.readingAt?.let { it >= forecast.now - 10_800_000 } == true
        fresh && (station.last.nonnegative(code + "Value") != null || code == "aqi" && AirQuality.explicitGrade(station.last.number("aqiGrade"), forecast.units.airUnit) != null) ||
            station.forecastHours.any { it.at >= forecast.now && code in it.values }
    }
    if (hasStationReading) return true
    return allowCoordinate && forecast.airForecast?.rows?.filterIsInstance<JsonObject>()?.any { row ->
        if (code == "aqi") row.obj("indexes")?.let { indexes ->
            listOf("uaqi", "us", "owm").any { indexes.nonnegative(it) != null } ||
                indexes.obj("local")?.nonnegative("aqi") != null
        } == true else row.obj("pollutants")?.nonnegative(code) != null
    } == true
}

@Composable
internal fun RegionalAirLinkStatus(forecast: RegionalForecast, code: String, reading: RegionalReading?,
                                    pending: Boolean, color: Color, stationIndex: Int? = null) {
    if (!regionalAirAvailable(forecast, code, reading, stationIndex)) {
        val resource = if (pending) R.string.regional_air_link_loading else R.string.regional_air_link_unavailable
        RegionalText(stringResource(resource, pollutantLabels[code] ?: code), color,
            modifier = Modifier.testTag(if (pending) "regional-air-loading" else "regional-air-unavailable")
                .semantics { liveRegion = LiveRegionMode.Polite })
    }
}

@Composable
internal fun RegionalAirContent(
    forecast: RegionalForecast, code: String, color: Color, stationIndex: Int? = null, explicit: Boolean = false,
) {
    // One locale date and time to the minute for the station reading and every hour row (AND-AIRTIME-01).
    val timeFormat = displayFormats().minuteDateTime(forecast.zone)
    val stations = forecast.airStations.filter { stationIndex == null || it.sourceIndex == stationIndex }
    fun grade(station: RegionalAirStation) = if (explicit && code == "aqi" &&
        station.readingAt?.let { it >= forecast.now - 10_800_000 } == true)
        AirQuality.explicitGrade(station.last.number("aqiGrade"), forecast.units.airUnit) else null
    val observed = stations.filter { it.hasObservation || grade(it) != null }
    if (observed.isNotEmpty() || !forecast.airSummary.isNullOrBlank()) {
        val title = if (observed.any { it.observedHours.isNotEmpty() || it.last.text("stationName") != null }) {
            R.string.regional_air_observed
        } else R.string.regional_air_current
        RegionalText(stringResource(title), color, strong = true, modifier = Modifier.semantics { heading() })
        forecast.airSummary?.let { RegionalText(it, color) }
        for (station in observed) {
            val reading = station.last
            val name = reading.text("stationName") ?: reading.text("sidoName")
            val time = station.readingAt?.let { timeFormat.format(Date(it)) }
                ?: reading.text("observedAt") ?: reading.text("dataTime") ?: reading.text("date")
            val source = when (val provider = reading.text("source")) {
                "airkorea", "airkorea_who" -> "AirKorea"
                "airnow", "aqicn", "waqi" -> "US EPA"
                "owm", "openweather" -> "OpenWeather"
                else -> provider.takeIf { explicit } ?: forecast.units.airUnit
            }
            val context = LocalContext.current
            val standard = if (explicit && code == "aqi") ForecastFormat.airUnitKey(forecast.units.airUnit)
                ?.let { forecastMessageText(context, it) } else null
            val gradeText = grade(station)?.let {
                AirQuality.usableGradeText(reading.text("aqiStr")) ?: forecastMessageText(context, it.str)
            }
            val values = listOfNotNull(name, time, source, standard, reading.observedValues(code).takeIf(String::isNotBlank),
                gradeText, reading.text("attribution"))
            val labels = if (explicit && code == "aqi") values.distinct() else values
            RegionalText(labels.joinToString(" · "), color)
            for (row in station.observedHours) RegionalAirHourRow(row, code, timeFormat, color)
        }
    }
    val stationsWithForecast = stations.filter { it.forecastHours.isNotEmpty() }
    if (stationsWithForecast.isNotEmpty()) {
        RegionalText(stringResource(R.string.regional_air_model_forecast), color, strong = true, modifier = Modifier.semantics { heading() })
        for (station in stationsWithForecast) {
            val name = station.last.text("stationName") ?: station.last.text("sidoName")
            val source = listOfNotNull(name, station.forecastSource).joinToString(" · ")
            if (source.isNotEmpty()) RegionalText(source, color)
            for (row in station.forecastHours) RegionalAirHourRow(row, code, timeFormat, color)
        }
    }
    forecast.airForecast?.let { air ->
        val provider = if (air.source == "openweather") "OpenWeather" else "Google"
        val title = stringResource(R.string.regional_air_forecast, provider)
        RegionalText(title, color, strong = true, modifier = Modifier.semantics { heading() })
        for (row in air.rows.filterIsInstance<JsonObject>()) {
            val at = row.at() ?: continue
            val values = row.forecastValues(code)
            if (values.isNotEmpty()) {
                RegionalText(timeFormat.format(Date(at.toLong())) + " · " + values, color)
            }
        }
        RegionalText(air.attribution, color)
    }
}

@Composable
private fun RegionalAirHourRow(row: RegionalAirHour, code: String, timeFormat: DateFormat, color: Color) {
    val values = (listOf(code) + airCodes).distinct().mapNotNull { key -> row.values[key]?.let { stationAirValue(key, it) } }
    RegionalText((listOf(timeFormat.format(Date(row.at))) + values).joinToString(" · "), color)
}

@Composable
internal fun RegionalAction(label: String, ink: Color, background: Color, modifier: Modifier = Modifier, onClick: () -> Unit) {
    BasicText(label, modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clip(sectionShape).background(background)
        .border(1.dp, ink.copy(alpha = 0.5f), sectionShape).clickable(role = Role.Button, onClick = onClick)
        .padding(horizontal = 12.dp, vertical = 12.dp), style = TextStyle(color = ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold))
}

@Composable
internal fun RegionalText(text: String, color: Color, strong: Boolean = false, modifier: Modifier = Modifier) {
    BasicText(text, modifier, style = TextStyle(color = color, fontSize = 15.sp,
        fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal))
}

@Composable
private fun RegionalPopup(@StringRes title: Int, tag: String, onClose: () -> Unit,
                          modifier: Modifier = Modifier, body: @Composable () -> Unit) {
    net.wizardfactory.todayweather.ui.shell.IonicPopup(stringResource(title), emptyList(),
        listOf(net.wizardfactory.todayweather.ui.shell.PopupButton(stringResource(R.string.LOC_CLOSE), onTap = onClose)),
        onBack = onClose, modifier = modifier.testTag(tag), width = 460.dp, widthFraction = 0.94f, background = Color.White,
        bodyHeightFraction = 0.68f) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) { body() }
    }
}

@Composable
private fun PollenSummary(pollen: RegionalPollen) {
    val entries = (pollen.plants + pollen.types).map { plant ->
        val nameResource = when (plant.code) {
            "ALDER" -> R.string.regional_pollen_alder
            "BIRCH" -> R.string.regional_pollen_birch
            "GRASS" -> R.string.regional_pollen_grass
            "JAPANESE_CEDAR" -> R.string.regional_pollen_japanese_cedar
            "MUGWORT" -> R.string.regional_pollen_mugwort
            "OLIVE" -> R.string.regional_pollen_olive
            "RAGWEED" -> R.string.regional_pollen_ragweed
            "TREE" -> R.string.regional_pollen_tree
            "WEED" -> R.string.LOC_POLLEN_WEEDS
            "OAK" -> R.string.LOC_POLLEN_OAK
            "PINE" -> R.string.LOC_POLLEN_PINE
            else -> null
        }
        val name = if (nameResource == null) plant.code else stringResource(nameResource)
        val value = plant.concentration?.let { stringResource(R.string.regional_pollen_concentration, number(it)) }
            ?: plant.index?.let { stringResource(R.string.regional_pollen_index, number(it)) }.orEmpty()
        val season = when (plant.inSeason) {
            true -> stringResource(R.string.regional_pollen_in_season)
            false -> stringResource(R.string.regional_pollen_out_of_season)
            null -> ""
        }
        listOf(name, value, season).filter(String::isNotEmpty).joinToString(" ")
    }.joinToString(" · ")
    val date = if (pollen.source == "cams_europe") {
        stringResource(R.string.regional_pollen_local_date, pollen.date)
    } else stringResource(R.string.regional_pollen_utc_date, pollen.date)
    val reference = pollen.referenceTime?.let { stringResource(R.string.regional_pollen_reference, it) }
    val text = listOfNotNull(date, entries, reference, pollen.attribution).joinToString("\n")
    RegionalText(text, pollenInk, modifier = Modifier.fillMaxWidth().background(pollenSurface, sectionShape).padding(8.dp))
}

@Composable
private fun RegionalForecast.validity(warning: RegionalWarning): String? {
    val start = warning.from ?: return null
    val end = warning.end ?: return null
    return "${warningTime(start)} – ${warningTime(end)}"
}

@Composable
private fun RegionalForecast.warningTime(at: Long): String {
    return displayFormats().dateTime(warningZone ?: zone).format(Date(at)) + if (warningZone == null) " UTC" else ""
}

internal fun warningColors(severity: String?): Pair<Color, Color> = when (severity?.trim()?.lowercase(Locale.ROOT)) {
    "red", "rojo", "rouge", "extreme" -> Color(0xFF83141A) to Color(0xFFFCE5E5)
    "orange", "naranja", "severe" -> Color(0xFF732D00) to Color(0xFFFFE6CC)
    "green", "vert" -> Color(0xFF135020) to Color(0xFFE5F5E5)
    else -> Color(0xFF5F4000) to Color(0xFFFFF1C8)
}

@Composable
private fun RegionalForecast.highlightLabel(key: Tier1Key): String = when (key) {
    Tier1Key.WARNING -> stringResource(R.string.regional_warning)
    Tier1Key.AQI -> stringResource(R.string.regional_aqi_elevated)
    Tier1Key.WBGT_HEAT -> {
        val peak = checkNotNull(wbgtPeak)
        val tier = when {
            peak >= 31 -> R.string.regional_wbgt_danger
            peak >= 28 -> R.string.regional_wbgt_severe_warning
            else -> R.string.regional_wbgt_warning
        }
        stringResource(R.string.regional_wbgt_peak, temperature(peak, units.temperatureUnit), stringResource(tier))
    }
    Tier1Key.HEAT_FEELS -> feelsPeak?.let { stringResource(R.string.regional_feels_value, temperature(it, units.temperatureUnit)) }
        ?: stringResource(R.string.regional_feels)
    Tier1Key.UV -> policy.uvWindow?.let { window ->
        val clock = displayFormats().time(zone)
        val range = "${clock.format(Date(window.startMs.toLong()))}–${clock.format(Date(window.endMs.toLong()))}"
        stringResource(R.string.regional_uv_window, range) +
            if (window.peak >= 6) " · " + stringResource(R.string.regional_uv_peak, number(window.peak)) else ""
    } ?: stringResource(R.string.regional_uv_value, number(uvPeak ?: 6.0))
    Tier1Key.WIND_GUST -> {
        val gust = policy.windKind == WindKind.GUST
        val speeds = hours.mapNotNull { row ->
            row.metrics.takeIf { (it.atMs ?: 0.0) >= now }?.let {
                if (gust) it.windGustMps else it.windMps.takeIf { _ -> it.windGustMps == null }
            }
        }
        val value = wind(speeds.maxOrNull() ?: 10.8, units.windSpeedUnit)
        stringResource(if (gust) R.string.regional_gust_value else R.string.regional_strong_wind, value)
    }
    Tier1Key.POLLEN -> stringResource(R.string.LOC_POLLEN_RISK)
    Tier1Key.NIGHT_HEAT -> stringResource(R.string.regional_night_heat)
}

@Composable
private fun displayFormats(): DeviceWeatherFormats {
    val tags = AppLocale.systemTags()
    return remember(tags) { DeviceWeatherFormats(tags) }
}

@Composable private fun number(value: Double, digits: Int = 1): String =
    displayFormats().number(value, digits)

@Composable private fun percent(value: Double): String = displayFormats().percent(value)
@Composable private fun temperature(celsius: Double, unit: String): String =
    if (unit == "F") "${number(celsius * 1.8 + 32)} °F" else "${number(celsius)} °C"

@Composable
private fun wind(mps: Double, unit: String): String {
    val (value, label) = net.wizardfactory.todayweather.core.data.ForecastPresentation.windMeasurement(mps, unit)
    return "${number(value)} $label"
}

private val pollutantLabels = mapOf("aqi" to "AQI", "khai" to "KHAI", "pm25" to "PM₂.₅", "pm10" to "PM₁₀",
    "o3" to "O₃", "no2" to "NO₂", "so2" to "SO₂", "co" to "CO")

@Composable
private fun JsonObject.observedValues(code: String): String = (listOf(code) + airCodes).distinct().mapNotNull { key ->
    nonnegative(key + "Value")?.let { stationAirValue(key, it) }
}.joinToString(" · ")

@Composable
private fun stationAirValue(code: String, value: Double): String {
    val digits = BigDecimal.valueOf(value).stripTrailingZeros().scale().coerceAtLeast(0)
    val unit = AirQuality.codeUnit(code).replace("㎍/㎥", "µg/m³")
    return listOf(pollutantLabels[code] ?: code, number(value, digits), unit).filter(String::isNotEmpty).joinToString(" ")
}

@Composable
private fun JsonObject.forecastValues(code: String): String {
    val indexes = obj("indexes")
    val local = indexes?.obj("local")
    val values = buildList {
        indexes?.nonnegative("uaqi")?.let { add("UAQI ${number(it)}") }
        indexes?.nonnegative("us")?.let { add("US EPA AQI ${number(it)}") }
        indexes?.nonnegative("owm")?.let { add("OpenWeather AQI ${number(it)}") }
        local?.nonnegative("aqi")?.let { add("${local.text("code") ?: "AQI"} ${number(it)}") }
    }
    val pollutants = obj("pollutants")
    val amounts = (listOf(code) + listOf("pm25", "o3", "pm10")).distinct().mapNotNull { key ->
        pollutants?.nonnegative(key)?.let { "${pollutantLabels[key] ?: key} ${number(it)} µg/m³" }
    }
    return (if (code == "aqi") values + amounts else amounts + values).joinToString(" · ")
}
