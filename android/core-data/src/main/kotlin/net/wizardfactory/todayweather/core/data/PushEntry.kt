package net.wizardfactory.todayweather.core.data

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import net.wizardfactory.todayweather.core.domain.nation.WarningCard
import net.wizardfactory.todayweather.core.domain.nation.WarningSelection
import net.wizardfactory.todayweather.core.domain.nation.WarningSituation
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.PushPlace

/** A validated notification input for the local entry owner. */
data class PushEntry private constructor(val receipt: String, val key: String?, val movingVersion: String?, val kind: Kind?) {
    sealed interface Kind {
        data object Weather : Kind
        data class Air(val metric: String) : Kind
        data class Notice(val reference: Reference, val end: Long?, val title: String, val body: String) : Kind {
            fun selection(now: Long, cancelled: Reference? = null): WarningSelection {
                val status = if (cancelled == reference || end?.let { it <= now } == true) WarningSelection.Status.ENDED
                    else WarningSelection.Status.UNVERIFIED
                val area = body.ifEmpty { reference.areaCode }
                val section = WarningSituation(title, listOf(area))
                val minute = SimpleDateFormat("yyyy-MM-dd HH:mm 'KST'", Locale.ROOT).apply {
                    timeZone = TimeZone.getTimeZone("GMT+09:00")
                }.format(Date(requireNotNull(parseMinute(reference.issue))))
                val delivered = with(reference) { listOf(areaCode, issue, sequence, type, level, command) }.joinToString("/")
                return WarningSelection(WarningCard(title, null, listOf(section), false, emptyList()), section, area, status, minute,
                    WarningSelection.Origin.Notification(delivered, end))
            }
        }
    }

    data class Reference(val areaCode: String, val issue: String, val sequence: String, val type: String, val level: String, val command: String)

    fun index(state: AppState): Int? {
        if (kind == null || key == null) return null
        val rows = state.pushPlaces ?: return null
        return state.places.indices.singleOrNull { index ->
            val row = rows.getOrNull(index)
            val place = state.places[index]
            !place.disable && row?.key == key && row.slot != null &&
                if (place.currentPosition) movingVersion != null && movingVersion == row.movingVersion else movingVersion == null
        }
    }

    companion object {
        fun parse(data: Map<String, String>, title: String?, body: String?, platformId: String?, localId: () -> String = { UUID.randomUUID().toString() }): PushEntry? {
            val legacy = data["cityIndex"]?.takeIf { it.matches(Regex("[0-9]{1,10}")) }
            if (legacy == null && listOf("navVersion", "placeKey", "navKind").none(data::containsKey)) return null
            val key = data["placeKey"]?.takeIf(PushPlace::validKey)
            val event = data["eventId"]
            val eventValid = event == null || event.matches(Regex("[A-Za-z0-9_.:-]{1,128}"))
            val receipt = when {
                event != null && eventValid -> "event:$event:${key ?: legacy ?: "unresolved"}"
                !platformId.isNullOrEmpty() && platformId.toByteArray().size <= 256 -> "platform:$platformId"
                else -> "local:${localId()}"
            }
            val version = data["currentLocationVersion"]
            val kind = if (data["navVersion"] != "1" || key == null || !eventValid || version != null && !PushPlace.validKey(version)) null
            else when (data["navKind"]) {
                "weather" -> Kind.Weather
                "air" -> data["navMetric"]?.takeIf { it in setOf("pm25", "pm10", "o3", "no2", "so2", "co") }?.let(Kind::Air)
                "warning" -> notice(data, title, body)
                else -> null
            }
            return PushEntry(receipt, key, version, kind)
        }

        private fun notice(data: Map<String, String>, title: String?, body: String?): Kind.Notice? {
            if (data["issuer"] != "KMA") return null
            val area = data["areaCode"]?.takeIf { it.matches(Regex("[A-Za-z0-9-]{1,16}")) } ?: return null
            val issue = data["tmFc"] ?: return null
            val issuedAt = parseMinute(issue) ?: return null
            val sequence = data["tmSeq"]?.takeIf { it.matches(Regex("[0-9]{1,10}")) } ?: return null
            val type = data["warnVar"]?.takeIf { it in setOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "12", "13") } ?: return null
            val level = data["warnStress"]?.takeIf { it in setOf("0", "1", "2") } ?: return null
            val command = data["command"]?.takeIf { it in setOf("1", "3", "6", "7") } ?: return null
            val end = data["endTime"]?.let { text -> parseMinute(text)?.takeIf { it >= issuedAt } ?: return null }
            return Kind.Notice(Reference(area, issue, sequence, type, level, command), end, (title ?: "KMA").take(200), body.orEmpty().take(500))
        }

        private fun parseMinute(text: String): Long? {
            if (!text.matches(Regex("[0-9]{12}")) || text.take(4).toInt() < 1900) return null
            val format = SimpleDateFormat("yyyyMMddHHmm", Locale.ROOT).apply {
                isLenient = false
                timeZone = TimeZone.getTimeZone("GMT+09:00")
            }
            return runCatching { format.parse(text)?.time }.getOrNull()
        }
    }
}
