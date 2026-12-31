package net.wizardfactory.todayweather.core.domain.forecast

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.floor

enum class RankedForecastKind(val wire: String) {
    AIR("air"), WARNING("warning"), WEATHER("weather"), THERMAL("thermal"), UV("uv"),
    TERM("term"), RANGE("range"), COMPARISON("comparison"),
}

data class RankedForecastRow(val text: String, val kind: RankedForecastKind, val id: String) {
    val action: PageAction?
        get() = when (kind) {
            RankedForecastKind.AIR -> PageAction.AirInfo("aqi")
            RankedForecastKind.WARNING -> PageAction.Warnings
            else -> null
        }
}

/** The server's ordered forecast rows from a request-matched cityRecord. */
data class RankedForecast private constructor(
    val rows: List<RankedForecastRow>,
    /** The next presentation boundary in milliseconds, including the start of a future-dated first row. */
    val changesAt: Long?,
) {
    private data class Candidate(val row: RankedForecastRow, val start: Long, val end: Long)

    companion object {
        val keys = setOf("summary1st", "summary1stMeta", "summary2nd", "summary2ndMeta")
        private val empty = RankedForecast(emptyList(), null)

        fun select(city: JsonObject?, now: Long): RankedForecast {
            if (city?.get("country").text() != "KR" || city?.get("source").text() != "KMA") return empty
            val current = city?.get("currentWeather") as? JsonObject ?: return empty
            val first = candidate("summary1st", current) ?: return empty
            if (now < first.start) {
                val next = first.start.takeIf { it / 1000 - now / 1000 <= 600 }
                return RankedForecast(emptyList(), next)
            }
            // Server1 computes KST dates at UTC+09:00 and also caps freshness at local midnight.
            val millisInKstDay = ((first.start % 86_400_000) + 32_400_000) % 86_400_000
            val expiry = minOf(first.end, first.start + 86_400_000 - millisInKstDay)
            if (now >= expiry) return empty

            val second = candidate("summary2nd", current)?.takeIf {
                it.start == first.start && it.end == first.end && it.row.id != first.row.id && it.row.text != first.row.text
            }
            return RankedForecast(listOfNotNull(first.row, second?.row), expiry)
        }

        private fun candidate(key: String, current: JsonObject): Candidate? {
            val text = current[key].text() ?: return null
            val meta = current[key + "Meta"] as? JsonObject ?: return null
            val kind = RankedForecastKind.entries.firstOrNull { it.wire == meta["kind"].text() } ?: return null
            val id = meta["id"].text() ?: return null
            val start = meta["validFrom"].epochMillis() ?: return null
            val end = meta["expiresAt"].epochMillis() ?: return null
            if (end <= start || end - start > 600_000) return null
            return Candidate(RankedForecastRow(text, kind, id), start, end)
        }

        private fun JsonElement?.text(): String? =
            (this as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotBlank() }?.content

        private fun JsonElement?.epochMillis(): Long? {
            val time = (this as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull ?: return null
            if (time !in 0.0..9_007_199_254_740_991.0 || floor(time) != time) return null
            return time.toLong() * 1000
        }
    }
}
