package net.wizardfactory.todayweather.core.domain.nation

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.core.domain.AirQuality
import net.wizardfactory.todayweather.core.domain.Js
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.share.DeepLinkCatalog
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.model.NationResponse

/** Local entry contract used by the nationwide pages and their destination tabs. */
sealed interface RegionalEntry {
    data class Forecast(val region: String, val view: WeatherView? = null, val date: String? = null) : RegionalEntry
    data class Air(val region: String, val metric: String, val reading: RegionalReading? = null) : RegionalEntry
    data class Warning(val notice: WarningSelection) : RegionalEntry
}

data class RegionalReading(
    val region: String, val metric: String, val value: String, val observedAt: String?, val scope: String?, val city: String,
) {
    val unit: String get() = AirQuality.codeUnit(metric)
}

/** One section of a warning, or one line of it when [location] is set, as a later answer can find it again. */
data class WarningKey(val source: WarningSource, val location: WarningLocation? = null)

data class WarningSelection(
    val card: WarningCard, val section: WarningSituation, val area: String?, val status: Status = Status.UNVERIFIED,
    val issuedAt: String? = null, val origin: Origin = Origin.List(null),
) {
    enum class Status { UNVERIFIED, ENDED, UNAVAILABLE }

    /** Where a detail came from, which decides what a later answer or a later time does to it (issue 2613, A1). */
    sealed interface Origin {
        /**
         * A section or line the reader chose in the list. Its key finds the same notice in the next answer; without one
         * (an answer that does not prove which notice it is, or an older build's saved state) the selection ends with the
         * answer it was made in.
         */
        data class List(val key: WarningKey?) : Origin

        /** The area of a weather summary: a hint, looked up again in each answer. */
        data object Summary : Origin

        /**
         * A delivered notification: the snapshot that was delivered, with its own [reference] (KMA's area code, issue
         * minute, sequence, hazard, level and command, joined by `/`). No list answer replaces or confirms it; its known
         * [end], when it has one, ends it.
         */
        data class Notification(val reference: String, val end: Long?) : Origin
    }

    /**
     * The selection as it stands at [now]: a delivered notice has ended once its known end has come (`end <= now`).
     * Nothing else changes, and an ended notice does not become current again.
     */
    fun at(now: Long): WarningSelection {
        val end = (origin as? Origin.Notification)?.end ?: return this
        return if (end <= now && status != Status.ENDED) copy(status = Status.ENDED) else this
    }
}

/** What the warnings page shows for the reader's selection and the page's answer. */
sealed interface WarningView {
    /** The detail of [selection], which replaces the saved selection when it is not the same. */
    data class Detail(val selection: WarningSelection) : WarningView

    /** The reader's choice waits for the page's answer: nothing of an earlier answer shows. */
    data object Waiting : WarningView

    /** The list. With [lost], the reader's choice was not found in the answer that replaced its own. */
    data class Cards(val lost: Boolean = false) : WarningView
}

object RegionalNavigation {
    private data class Anchor(val name: String, val slug: String?, val lat: Double, val lon: Double)

    // Fixed representative points from server/lib/air/nationAir.js.
    private val air = mapOf(
        "서울" to Anchor("서울", "seoul", 37.5665, 126.9780), "부산" to Anchor("부산", "busan", 35.1796, 129.0756),
        "대구" to Anchor("대구", "daegu", 35.8714, 128.6014), "인천" to Anchor("인천", "incheon", 37.4563, 126.7052),
        "광주" to Anchor("광주", "gwangju", 35.1595, 126.8526), "대전" to Anchor("대전", "daejeon", 36.3504, 127.3845),
        "울산" to Anchor("울산", "ulsan", 35.5384, 129.3114), "경기" to Anchor("수원", "suwon", 37.2636, 127.0286),
        "강원" to Anchor("춘천", "chuncheon", 37.8813, 127.7298), "충북" to Anchor("청주", "cheongju", 36.6424, 127.4890),
        "충남" to Anchor("홍성", null, 36.6012, 126.6608), "전북" to Anchor("전주", "jeonju", 35.8242, 127.1480),
        "전남" to Anchor("목포", "mokpo", 34.8118, 126.3922), "경북" to Anchor("안동", "andong", 36.5684, 128.7294),
        "경남" to Anchor("창원", null, 35.2280, 128.6811), "제주" to Anchor("제주", "jeju", 33.4996, 126.5312),
        "세종" to Anchor("세종", null, 36.4800, 127.2890),
    )

    fun metric(code: String): String? =
        when {
            code == "pm2.5" || code == "pm25" -> "pm25"
            code in Nationwide.AIR_TYPES -> code
            else -> null
        }

    fun weatherTarget(region: String, view: WeatherView): DeepLinkTarget.Place? {
        if (Nationwide.WEATHER_CITIES.none { it.name == region }) return null
        return DeepLinkCatalog.PLACES.firstOrNull { it.name == region }?.let { DeepLinkTarget.Place(it.id, view, null) }
    }

    fun airTarget(region: String, code: String): DeepLinkTarget? {
        val anchor = air[region] ?: return null
        val metric = metric(code) ?: return null
        return anchor.slug?.let { DeepLinkTarget.Place(it, WeatherView.AIR, metric) }
            ?: DeepLinkTarget.Coordinate(anchor.lat, anchor.lon, anchor.name, WeatherView.AIR, metric)
    }

    fun isValid(entry: RegionalEntry): Boolean = when (entry) {
        is RegionalEntry.Forecast -> weatherTarget(entry.region, entry.view ?: WeatherView.HOURLY) != null
        is RegionalEntry.Air -> airTarget(entry.region, entry.metric) != null
        is RegionalEntry.Warning -> true
    }

    fun reading(region: String, code: String, nation: NationResponse?): RegionalReading? {
        val anchor = air[region] ?: return null
        val metric = metric(code) ?: return null
        val row = nation?.air?.firstOrNull { Js.display(it.raw("sidoName")) == region }
        val value = row?.value(metric)
        return RegionalReading(region, metric, if (Js.present(value)) Js.display(value) else "—",
            row?.raw("dataTime")?.let(Js::display), row?.raw("coverage")?.let(Js::display), anchor.name)
    }

    private val warningSuffixes = listOf("", "시", "도", "광역시", "특별시", "특별자치시", "특별자치도")
    private val areaTokens = Regex("""[(),]|[^(),\s]+""")

    /** A subordinate occurrence makes the hint ambiguous, even with one top-level match. */
    fun warningForSummary(hint: String, cards: List<WarningCard>): WarningSelection? {
        val names = warningSuffixes.map { hint + it }.toSet()
        val candidates = cards.flatMap { card ->
            card.situations.flatMap { section ->
                section.locations.zip(section.lines).mapNotNull { (area, line) ->
                    val weight = warningAreaWeight(hint, names, area)
                    if (weight == 0) null else WarningSelection(card, section, line, origin = WarningSelection.Origin.Summary) to weight
                }
            }
        }
        return candidates.singleOrNull()?.takeIf { it.second == 1 }?.first
    }

    /** What a tap on [section], or on its line [row], selects; null when the answer does not prove which notice it is. */
    fun warningKey(section: WarningSituation, row: Int? = null): WarningKey? {
        val source = section.source ?: return null
        if (row == null) return WarningKey(source)
        return section.rawLocations.getOrNull(row)?.let { WarningKey(source, it) }
    }

    /**
     * The selected notice in another answer: exactly one section with the same raw fields and, for a line, exactly one
     * line of it with the same raw location. Anything else is null, and the caller returns to the list.
     */
    fun warningForKey(key: WarningKey, cards: List<WarningCard>): WarningSelection? {
        val (card, section) = cards.flatMap { card -> card.situations.filter { it.source == key.source }.map { card to it } }
            .singleOrNull() ?: return null
        val origin = WarningSelection.Origin.List(key)
        val location = key.location ?: return WarningSelection(card, section, null, origin = origin)
        val row = section.rawLocations.indices.singleOrNull { section.rawLocations[it] == location } ?: return null
        return section.lines.getOrNull(row)?.let { WarningSelection(card, section, it, origin = origin) }
    }

    /**
     * What a tap on the section [section] of the card [card] of [cards], or on its line [row], selects: what was tapped,
     * as the answer on screen has it. It carries a key only when [warningForKey] finds exactly that section, and that
     * line, by it in the whole answer. A notice the answer cannot tell from another is read only in this answer, so the
     * one of them a later answer has left is never taken for it. Null for a position the answer does not have.
     */
    fun tappedWarning(cards: List<WarningCard>, card: Int, section: Int, row: Int? = null): WarningSelection? {
        val chosen = cards.getOrNull(card) ?: return null
        val tapped = chosen.situations.getOrNull(section) ?: return null
        val area = if (row == null) null else tapped.lines.getOrNull(row) ?: return null
        val key = warningKey(tapped, row)?.takeIf { key ->
            warningForKey(key, cards)?.let { it.card === chosen && it.section === tapped && it.area == area } == true
        }
        return WarningSelection(chosen, tapped, area, origin = WarningSelection.Origin.List(key))
    }

    /**
     * What the warnings page shows.
     * - [selection]: the reader's choice or a delivered notification, as saved; null without one.
     * - [answer]: the cards [selection] was chosen in, while the page remembers them (not after a restoration).
     * - [cards]: the page's answer; null while it loads.
     * - [hint]: the area of the summary the page was opened from, used only without a selection.
     */
    fun warningView(selection: WarningSelection?, answer: List<WarningCard>?, cards: List<WarningCard>?, hint: String?,
                    now: Long): WarningView {
        if (selection == null) {
            return hint?.let { area -> cards?.let { warningForSummary(area, it) } }?.let(WarningView::Detail) ?: WarningView.Cards()
        }
        return when (val origin = selection.origin) {
            // The delivered snapshot, whatever the list says: an empty or failed list cancels nothing.
            is WarningSelection.Origin.Notification -> WarningView.Detail(selection.at(now))
            WarningSelection.Origin.Summary ->
                if (cards != null && answer == cards) WarningView.Detail(selection) else WarningView.Cards()
            is WarningSelection.Origin.List -> when {
                cards == null -> WarningView.Waiting
                // The raw key finds the notice in any answer, and the answer's own card shows (a restored selection has
                // words cut to a bound). Where the key names nothing, the choice is read only in its own answer, which
                // the same answer again is: words, position and time prove nothing.
                else -> origin.key?.let { warningForKey(it, cards) }?.let(WarningView::Detail)
                    ?: if (answer == cards) WarningView.Detail(selection) else WarningView.Cards(lost = true)
            }
        }
    }

    private fun warningAreaWeight(hint: String, names: Set<String>, area: String): Int {
        var depth = 0
        var first = true
        var weight = 0
        for (match in areaTokens.findAll(area)) {
            when (val token = match.value) {
                "(" -> depth++
                ")" -> { depth--; first = false }
                "," -> first = depth == 0
                else -> {
                    if (token in names) {
                        val ambiguousCity = hint == "광주" && token == "광주시"
                        weight += if (depth == 0 && first && !ambiguousCity) 1 else 2
                    }
                    first = false
                }
            }
        }
        return if (weight > 0 && depth != 0) 2 else weight
    }

    private fun koreanDay() = SimpleDateFormat("yyyyMMdd", Locale.ROOT).apply {
        timeZone = TimeZone.getTimeZone("Asia/Seoul")
        isLenient = false
    }

    fun tomorrow(now: Long): String = koreanDay().format(Date(now + 86_400_000))

    fun forecastDate(row: JsonObject): String? {
        val date = Js.display(row["date"]).takeIf { it.length == 8 && it.all(Char::isDigit) } ?: return null
        return if (Js.number(row["time"]) == 24.0) koreanDay().parse(date)?.time?.let(::tomorrow) else date
    }
}
