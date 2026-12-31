package net.wizardfactory.todayweather.core.domain.nation

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import net.wizardfactory.todayweather.core.domain.Js
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.model.NationResponse

/** A value line of a map label: the value and the unit in its 12 px span (S10), or the value alone (S11). */
data class LabelLine(val text: String, val unit: String = "")

/** A label of the S10 or S11 map as nation.html and nation-air.html draw it, at its CSS px position on the map. */
data class NationLabel(
    val name: String,
    val top: Int,
    val left: Int,
    /** S10: the sky icon's file name in the theme's weather folder, when `getIcon` returns one. */
    val icon: String? = null,
    val lines: List<LabelLine> = emptyList(),
    /** S11: `grade2Color`, `rgba(r,g,b,a)`; S10 keeps the stylesheet's `rgba(0, 0, 0, 0.4)`. */
    val background: String = Nationwide.NO_GRADE,
)

/** What the nationwide pages show: the labels of nation.html (S10) and nation-air.html (S11), and the S12 cards. */
object NationPages {
    /** The catalog strings S10, S11 and S12 show. */
    val KEYS = listOf("LOC_KOREA", "LOC_CHINA", "LOC_USA", "LOC_UK", "LOC_TYPE_SPECIAL_WEATHER", "LOC_SPECIAL_WEATHER_NOTE", "LOC_WEATHER",
        "LOC_TEMP", "LOC_PRECIPITATION", "LOC_WIND_DIRECTION", "LOC_WIND_SPEED")

    /** `getNationName` for the region; null leaves the title empty, as the Cordova filter of undefined does. */
    fun title(region: String?): String? = when (region) {
        "KR" -> "LOC_KOREA"
        "JP", "CN" -> "LOC_CHINA" // JP shows China in the Cordova app too
        "US" -> "LOC_USA"
        "GB" -> "LOC_UK"
        else -> null
    }

    /** The S10 mode buttons' texts (`changeWeatherType(0/1/2)`), as catalog keys joined by "/". */
    val MODE_KEYS = listOf(listOf("LOC_WEATHER", "LOC_TEMP"), listOf("LOC_PRECIPITATION"), listOf("LOC_WIND_DIRECTION", "LOC_WIND_SPEED"))

    /**
     * nation.html in [mode]: each city of NationCtrl's list with its icon and values. Without a response (while
     * loading, after a failure), only the names. [unit] is `Units.getUnit` (the stored unit value); [decimal] writes a
     * value with the locale's decimal separator.
     */
    fun weather(nation: NationResponse?, mode: Nationwide.Mode, decimal: (String) -> String = { it }, unit: (String) -> String?): List<NationLabel> {
        val (unit1, unit2) = Nationwide.unitKeys(mode)
        return Nationwide.WEATHER_CITIES.map { city ->
            val label = nation?.let { Nationwide.weatherLabel(it, mode, city.name) }
            NationLabel(
                name = city.name, top = city.top, left = city.left,
                icon = label?.icon,
                lines = listOfNotNull(
                    label?.text1?.let { LabelLine(decimal(Js.display(it)), unit1?.let(unit) ?: "") },
                    label?.text2?.let { LabelLine(decimal(Js.display(it)), unit2?.let(unit) ?: "") },
                ),
            )
        }
    }

    /**
     * nation-air.html for the pollutant [type] (`pm2.5`, `pm10`, `o3`, `no2`, `so2`, `co`) in the air standard [airUnit];
     * [decimal] writes a value with the locale's decimal separator.
     */
    fun air(nation: NationResponse?, type: String, airUnit: String?, decimal: (String) -> String = { it }): List<NationLabel> = Nationwide.AIR_CITIES.map { city ->
        NationLabel(
            name = city.name, top = city.top, left = city.left,
            lines = listOfNotNull(nation?.let { Nationwide.airValue(it, type, city.name) }?.let { LabelLine(decimal(Js.display(it))) }),
            background = nation?.let { Nationwide.airColor(it, type, city.name, airUnit) } ?: Nationwide.NO_GRADE,
        )
    }
}

/**
 * The fields of a warning section that no language, unit or number format changes (issue 2613, A1): the bulletin's type
 * and its announcement exactly as sent, and the section's hazard and level codes. A detail screen follows a notice from
 * one answer to the next through these only, never through its words or its position.
 */
data class WarningSource(val type: Int, val announcement: String, val weather: Int, val level: Int)

/** The location of a line as sent: one name or a list of names. A list never equals one name that reads the same. */
sealed interface WarningLocation {
    data class Name(val value: String) : WarningLocation
    data class Names(val values: List<String>) : WarningLocation
}

/** A situation of an S12 card: the bold hazard and level, then a line per `info`. */
data class WarningSituation(
    val title: String,
    val lines: List<String>,
    val locations: List<String> = lines,
    /** Null when the answer does not prove which notice this is: an old or malformed row, or a delivered notification. */
    val source: WarningSource? = null,
    /** The location of each line as sent; null for a line without a name and for every line of a section without a source. */
    val rawLocations: List<WarningLocation?> = List(lines.size) { null },
)

/** A card of kma-special.html: `name announcement`, the image, the situations, the note heading and the comment's lines. */
data class WarningCard(
    val heading: String,
    val imageUrl: String?,
    val situations: List<WarningSituation>,
    /** `special.type === 1 || special.type === 2`: the LOC_SPECIAL_WEATHER_NOTE heading. */
    val note: Boolean,
    val comment: List<String>,
)

object WarningCards {
    /**
     * The cards of kma-special.html for a list [Warnings.parse][net.wizardfactory.todayweather.core.domain.Warnings.parse]
     * returned; no card for anything but a list (`ng-if="specialList"` with a failed request, or a body that is not a
     * list). Texts are as the WebView renders them: AngularJS interpolation, then HTML white-space collapsing.
     *
     * [source] is the answer as it was sent, before `Warnings.parse` replaced each announcement with display text: with
     * it a section carries its raw identity ([WarningSource]). Without it, or with anything but a list of the same
     * length, no section has one.
     */
    fun cards(list: JsonElement?, source: JsonElement? = null): List<WarningCard> {
        if (list !is JsonArray) return emptyList()
        val sent = (source as? JsonArray)?.takeIf { it.size == list.size }
        return list.mapIndexed { index, special ->
            val o = special as? JsonObject
            val bulletin = sent?.get(index) as? JsonObject
            val type = code(bulletin?.get("type"), 4)
            val announcement = instant(bulletin?.get("announcement"))
            WarningCard(
                heading = ForecastPage.collapse(Js.display(o?.get("name")) + " " + Js.display(o?.get("announcement"))),
                imageUrl = Js.display(o?.get("imageUrl")).takeIf { it.isNotEmpty() },
                situations = repeated(o?.get("situationList")).takeIf { Js.truthy(o?.get("situationList")) }.orEmpty().map { s ->
                    val so = s as? JsonObject
                    val info = repeated(so?.get("info")).takeIf { Js.truthy(so?.get("info")) }.orEmpty()
                    val weather = code(so?.get("weather"), 13)
                    val level = code(so?.get("level"), 4)
                    val identity = if (type != null && announcement != null && weather != null && level != null) {
                        WarningSource(type, announcement, weather, level)
                    } else null
                    val lines = info.map { info ->
                        val io = info as? JsonObject
                        ForecastPage.collapse(Js.display(io?.get("timeStr")) + " " + Js.display(io?.get("location")))
                    }
                    WarningSituation(
                        title = ForecastPage.collapse(Js.display(so?.get("weatherStr")) + Js.display(so?.get("levelStr"))),
                        lines = lines,
                        locations = info.map { Js.display((it as? JsonObject)?.get("location")) },
                        source = identity,
                        rawLocations = info.map { if (identity == null) null else rawLocation((it as? JsonObject)?.get("location")) },
                    )
                },
                // Strict equality with the numbers 1 and 2: not a string, a boolean or null.
                note = o?.get("type").let { it is JsonPrimitive && !it.isString && it != JsonNull && it.booleanOrNull == null &&
                    (it.doubleOrNull == 1.0 || it.doubleOrNull == 2.0) },
                comment = BoundHtml.lines(o?.get("comment")),
            )
        }
    }

    /**
     * A code the server defines (server/models/modelKmaSpecialWeatherSituation.js): bulletin types 1 to 4, hazards 1 to
     * 13 and levels 1 to 4. Hazard 0 is both 없음 and an unrecognized hazard, level 0 is none and -1 is an unparsed line,
     * so none of them identifies a notice.
     */
    private fun code(value: JsonElement?, last: Int): Int? {
        val number = (value as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: return null
        return if (number >= 1 && number <= last && number == Math.rint(number)) number.toInt() else null
    }

    private val INSTANT = Regex(
        """([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]+)?)?""" +
            """(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])""",
    )

    /**
     * The announcement when it is an instant as the server writes a date: an ISO 8601 date that exists, a time from
     * 00:00 to 23:59:59 and `Z` or an offset. The same rule as the Web app's and the iOS app's.
     */
    private fun instant(value: JsonElement?): String? {
        val text = (value as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        val (year, month, day) = INSTANT.matchEntire(text)?.destructured?.toList()?.map(String::toInt) ?: return null
        val leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
        val days = if (month == 2) (if (leap) 29 else 28) else if (month in listOf(4, 6, 9, 11)) 30 else 31
        return text.takeIf { day <= days }
    }

    /** One name, or a list of names, each with something other than white space; null for anything else. */
    private fun rawLocation(value: JsonElement?): WarningLocation? {
        fun name(element: JsonElement) = (element as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
        return when (value) {
            is JsonPrimitive -> name(value)?.let(WarningLocation::Name)
            is JsonArray -> value.map(::name).takeIf { it.isNotEmpty() && null !in it }?.let { WarningLocation.Names(it.filterNotNull()) }
            else -> null
        }
    }

    /** What `ng-repeat` walks: a list's items, an object's values; nothing for anything else. */
    private fun repeated(value: JsonElement?): List<JsonElement> = when (value) {
        is JsonArray -> value
        is JsonObject -> value.values.toList()
        else -> emptyList()
    }
}

/**
 * `ng-bind-html`: the comment through `$sanitize`, as lines. `<br>` ends a line; other tags go, keeping their text,
 * except `script` and `style`, whose content goes too; comments go; entities become their characters, numeric ones as
 * the HTML parser reads them. White space collapses as in HTML: each run becomes one space, none at the start or end
 * of a line. A final `<br>` makes no empty line; two in a row make one.
 */
object BoundHtml {
    private val BR = Regex("""<br\s*/?>""", RegexOption.IGNORE_CASE)
    private val BLOCKED = Regex("""<(script|style)\b[^>]*>.*?</\1\s*>""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private val COMMENT = Regex("""<!--.*?-->""", RegexOption.DOT_MATCHES_ALL)
    private val TAG = Regex("""</?[A-Za-z][^>]*>""")
    private val ENTITY = Regex("""&(#[0-9]+|#[xX][0-9A-Fa-f]+|[A-Za-z]+);""")
    private val NAMED = mapOf("lt" to "<", "gt" to ">", "amp" to "&", "quot" to "\"", "apos" to "'", "nbsp" to " ")

    fun lines(value: JsonElement?): List<String> {
        val html = Js.display(value)
        if (html.isEmpty()) return emptyList()
        val parts = html.replace(COMMENT, "").replace(BLOCKED, "").split(BR).map { part ->
            ForecastPage.collapse(decode(part.replace(TAG, "")))
        }
        return if (parts.size > 1 && parts.last().isEmpty()) parts.dropLast(1) else parts
    }

    /** The HTML parser's table for numeric references 0x80-0x9F (windows-1252 where it has a character). */
    private val C1 = mapOf(0x80 to 0x20AC, 0x82 to 0x201A, 0x83 to 0x0192, 0x84 to 0x201E, 0x85 to 0x2026, 0x86 to 0x2020, 0x87 to 0x2021,
        0x88 to 0x02C6, 0x89 to 0x2030, 0x8A to 0x0160, 0x8B to 0x2039, 0x8C to 0x0152, 0x8E to 0x017D, 0x91 to 0x2018, 0x92 to 0x2019,
        0x93 to 0x201C, 0x94 to 0x201D, 0x95 to 0x2022, 0x96 to 0x2013, 0x97 to 0x2014, 0x98 to 0x02DC, 0x99 to 0x2122, 0x9A to 0x0161,
        0x9B to 0x203A, 0x9C to 0x0153, 0x9E to 0x017E, 0x9F to 0x0178)

    private fun decode(text: String): String = ENTITY.replace(text) { m ->
        val e = m.groupValues[1]
        when {
            e.startsWith("#x") || e.startsWith("#X") -> codePoint(e.substring(2).toLongOrNull(16))
            e.startsWith("#") -> codePoint(e.substring(1).toLongOrNull())
            else -> NAMED[e]
        } ?: m.value
    }

    /**
     * A numeric reference as the HTML parser reads it: U+FFFD for 0, a surrogate, a value past U+10FFFF or one too long
     * to read, and the windows-1252 character for 0x80-0x9F where it has one.
     */
    private fun codePoint(n: Long?): String {
        val c = when {
            n == null || n == 0L || n > 0x10FFFF || n in 0xD800L..0xDFFFL -> 0xFFFD
            else -> C1[n.toInt()] ?: n.toInt()
        }
        return String(Character.toChars(c))
    }
}
