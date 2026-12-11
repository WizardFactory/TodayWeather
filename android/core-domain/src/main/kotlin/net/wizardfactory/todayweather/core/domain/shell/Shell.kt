package net.wizardfactory.todayweather.core.domain.shell

import net.wizardfactory.todayweather.core.domain.RegionalPolicy
/** Themes of the Cordova app (`settingsInfo.theme`) with their image folders (client/www/data/theme.js). */
enum class Theme(val key: String, val icons: String, val weather: String) {
    PHOTO("photo", "img/icons_default", "img/weather_default"),
    LIGHT("light", "img/icons_default", "img/weather_default"),
    DARK("dark", "img/icons_dark", "img/weather_default"),
    OLD("old", "img/icons_old", "img/weather_old");

    companion object {
        /** Unknown values: light, the Cordova default (service.storage.js). */
        fun of(key: String?): Theme = entries.firstOrNull { it.key == key } ?: LIGHT
    }
}

/** The bottom tabs in Cordova order (client/www/templates/tabs-android.html). */
enum class Tab(val state: String) { LOCATIONS("search"), HOURLY("forecast"), DAILY("dailyforecast"), AIR("air") }

/** `settingsInfo.startupPage` to the first tab (app.js L369-L390): "0" hourly, "1" daily, "2" locations, "3" air. */
object StartupPage {
    val values = listOf("0", "1", "2", "3")

    fun tab(value: String?): Tab = when (value) {
        "1" -> Tab.DAILY
        "2" -> Tab.LOCATIONS
        "3" -> Tab.AIR
        else -> Tab.HOURLY
    }
}

data class OfficialWarningLinks(val side: String?, val footer: String?)

/** Regional shell policy for raw device tags. The legacy shell APIs remain available to existing callers. */
class ShellCapabilities(private val region: String?) {
    val hasAirTab get() = region == "KR"
    val visibleTabs get() = Tab.entries.filter { hasAirTab || it != Tab.AIR }
    val startupOptions get() = StartupPage.values.filter { hasAirTab || it != "3" }

    fun resolveStartupTab(stored: String?): Tab {
        val tab = StartupPage.tab(stored)
        return if (tab == Tab.AIR && !hasAirTab) Tab.HOURLY else tab
    }

    /** Settings represents the platform's existing settings entries. */
    fun visibleMenuRows(country: String?): List<String> = buildList {
        if (hasAirTab) addAll(listOf("specialWeather", "nationalWeather", "nationalAir"))
        add("nullschoolWind")
        if (officialWarningLinks(country, activeWarning = false).side != null) add("officialWarningsLink")
        addAll(listOf("settings", "about", "privacyPolicy"))
    }

    fun officialWarningLinks(country: String?, activeWarning: Boolean): OfficialWarningLinks {
        val portal = if (country == "KR") null else RegionalPolicy.officialWarningPortal(country)
        return OfficialWarningLinks(if (hasAirTab) null else portal, if (activeWarning) null else portal)
    }
}
