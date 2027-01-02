package net.wizardfactory.todayweather.core.domain.share

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import net.wizardfactory.todayweather.core.domain.AddressFormat
import net.wizardfactory.todayweather.core.domain.ForecastText
import net.wizardfactory.todayweather.core.domain.Js
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecast
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecastKind
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecastRow

/**
 * The share message of TabCtrl's `doTabShare` for TodayWeather (O16, V20). It ends with the `link.todayweather.ai` link
 * of the shared place and tab ([DeepLink.shareUrl]) where the Cordova app ended with a Branch link per language (D35).
 */
object ShareMessage {

    /** The translations it uses: LOC_CURRENT, LOC_HIGHEST, LOC_LOWEST and the app name (`$rootScope.title`). */
    class Texts(val current: String, val highest: String, val lowest: String, val app: String)

    /**
     * The message for the selected [city] record (`WeatherInfo.getCityOfIndex`: the place with its weather), or null
     * when there is none or it has no location (`startPopup` instead). [view] and [pollutant] are the tab shared from.
     * Values are joined as JavaScript joins them; when building the weather lines throws (no `currentWeather`, a
     * `skyIcon` without `indexOf`), the message is the city line alone, as `.finally` shares it.
     */
    fun build(
        city: JsonObject?, texts: Texts, view: WeatherView = WeatherView.HOURLY, pollutant: String? = null,
        now: Long = System.currentTimeMillis(), forecastMessages: List<String>? = null,
    ): String? {
        if (city == null || !Js.present(city["location"])) return null
        val name = city["name"]
        val cityName = if (Js.truthy(name)) Js.string(name) else AddressFormat.shorten((city["address"] as? JsonPrimitive)?.takeIf { it.isString }?.content)
        val head = cityName + "\n"
        val current = city["currentWeather"] as? JsonObject
        val ranked = if (view == WeatherView.AIR) emptyList() else RankedForecast.select(city, now).rows
        val allowMarkedLegacy = view == WeatherView.AIR || ForecastScope.summaryExpiry(current?.get("summaryForDate"), now) != null
        val presented = forecastMessages.takeUnless { view == WeatherView.AIR }
        val weather = current?.let { weatherLines(it, texts, ranked, allowMarkedLegacy, presented) }
            ?: presented?.takeIf { it.isNotEmpty() }?.take(2)?.joinToString(separator = "\n", postfix = "\n")
            ?: return head
        return head + weather + "\n" + texts.app + " " + link(city, cityName, view, pollutant)
    }

    /** The link for [city]'s saved coordinates (`location.lat`, `location.long`) and its display name. */
    private fun link(city: JsonObject, name: String, view: WeatherView, pollutant: String?): String {
        val location = city["location"] as? JsonObject
        fun coordinate(key: String) = (location?.get(key) as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toDoubleOrNull()
        return DeepLink.shareUrl(coordinate("lat"), coordinate("long"), name, view, pollutant)
    }

    /** `getWeatherEmoji`. */
    fun emoji(skyIcon: String): String = ForecastText.weatherEmoji(skyIcon)

    /** `_makeMessageForTodayWeather`, or null where it throws. */
    private fun weatherLines(
        current: JsonObject, texts: Texts, ranked: List<RankedForecastRow>, allowMarkedLegacy: Boolean,
        presented: List<String>?,
    ): String? {
        val skyIcon = (current["skyIcon"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        val today = current["today"]
        val tmx = if (Js.truthy(today)) (today as? JsonObject)?.get("tmx") else null
        val tmn = if (Js.truthy(today)) (today as? JsonObject)?.get("tmn") else null
        val head = texts.current + " " + Js.string(current["t1h"]) + "˚ " + emoji(skyIcon) + "\n"
        if (presented != null) return head + presented.take(2).joinToString("") { it + "\n" }
        val range = if (ranked.isEmpty() ||
            (Js.present(tmx) && Js.present(tmn) && ranked.none { it.kind == RankedForecastKind.RANGE })
        ) {
            texts.highest + " " + Js.string(tmx) + "˚, " + texts.lowest + " " + Js.string(tmn) + "˚\n"
        } else ""
        if (ranked.isNotEmpty()) return head + range + ranked.joinToString("\n", postfix = "\n") { it.text }
        // `summary` keeps its JavaScript value: `summaryWeather` with "\n" + `summaryAir` (strings joined), else `summary`.
        val summary: JsonElement? = when {
            "summaryWeather" in current ->
                if ("summaryAir" in current) JsonPrimitive(Js.string(current["summaryWeather"]) + "\n" + Js.string(current["summaryAir"]))
                else current["summaryWeather"] ?: JsonNull
            "summary" in current && ("summaryForDate" !in current || allowMarkedLegacy) -> current["summary"] ?: JsonNull
            else -> null
        }
        return head + range + if (Js.truthy(summary)) Js.string(summary) + "\n" else ""
    }
}

/** `todayweather://N`, the entry link of the TodayWeather widget, as `branchInit` reads it (A20). */
object EntryLink {
    const val SCHEME = "todayweather"
    private const val PREFIX = "todayweather://"

    /**
     * The place index of [link]: the first `todayweather://` removed, then JavaScript's `parseInt`; null when the rest is
     * empty or no number. The index may be outside the place list; the caller checks it (`setCityIndex`).
     */
    fun placeIndex(link: String): Double? {
        val fav = link.replaceFirst(PREFIX, "")
        if (fav.isEmpty()) return null
        return parseInt(fav).takeUnless { it.isNaN() }
    }

    /** JavaScript `parseInt(s)` without a radix: leading white space, a sign, `0x` for hexadecimal, then digits. */
    internal fun parseInt(s: String): Double {
        var i = 0
        while (i < s.length && (s[i].isWhitespace() || s[i] == ' ' || s[i] == '﻿')) i++
        var sign = 1.0
        if (i < s.length && (s[i] == '+' || s[i] == '-')) {
            if (s[i] == '-') sign = -1.0
            i++
        }
        var radix = 10
        if (i + 1 < s.length && s[i] == '0' && (s[i + 1] == 'x' || s[i + 1] == 'X')) {
            radix = 16
            i += 2
        }
        val start = i
        while (i < s.length && Character.digit(s[i], radix) >= 0 && s[i].code < 128) i++
        if (i == start) return Double.NaN
        return sign * s.substring(start, i).toBigInteger(radix).toDouble()
    }
}
