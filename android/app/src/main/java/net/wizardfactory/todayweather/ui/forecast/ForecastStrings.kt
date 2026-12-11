package net.wizardfactory.todayweather.ui.forecast

import android.content.Context
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.air.AirPage
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.nation.NationPages
import net.wizardfactory.todayweather.core.domain.settings.SettingLists

/**
 * The `LOC_*` strings from the imported Cordova catalogs (client_strings.xml) that these screens show:
 * - the weather pages and their charts, and S05;
 * - the settings pages, and the menu's values and popup;
 * - the nationwide and warning pages.
 * `LOC_SAVED_LOCATIONS` (the startup page's value) reads the native `saved_locations`, the tab's label (#3395: German
 * "Favoriten"; the imported catalog keeps the Cordova text).
 */
fun forecastTexts(context: Context): ChartTexts = ChartTexts(forecastKeys().mapNotNull { key ->
    val id = if (key == "LOC_SAVED_LOCATIONS") R.string.saved_locations else context.resources.getIdentifier(key, "string", context.packageName)
    if (id == 0) null else key to context.getString(id)
}.toMap(), DeviceWeatherFormats())

/** Looked up by name: src/release/res/raw/keep.xml keeps them in the shrunk release (ResourceKeepTest). */
internal fun forecastKeys(): List<String> = (ForecastPage.KEYS + AirPage.KEYS + SettingLists.KEYS + NationPages.KEYS).distinct()
