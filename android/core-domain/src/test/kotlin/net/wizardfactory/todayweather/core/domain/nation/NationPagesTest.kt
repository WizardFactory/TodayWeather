package net.wizardfactory.todayweather.core.domain.nation

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import net.wizardfactory.todayweather.core.domain.Nationwide
import net.wizardfactory.todayweather.core.domain.Warnings
import net.wizardfactory.todayweather.core.model.NationResponse

/**
 * What S10, S11 and S12 show (#2892 AC1), against the pages the Cordova build drew from the same answers
 * (nation-reference/<lang>/<state>.json: every label's name, icon and values, every card's parts); the empty and
 * failed answers; and `ng-bind-html` of the comments.
 */
class NationPagesTest {
    private val corpus = File(javaClass.getResource("/corpus")!!.toURI())
    private val nation = NationResponse(Json.parseToJsonElement(File(corpus, "inputs/nation.json").readText()).jsonObject)
    private val special = Json.parseToJsonElement(File(corpus, "inputs/special.json").readText())
    private val references = File("../app/src/test/resources/nation-reference")
    private val kr = mapOf("temperatureUnit" to "C", "windSpeedUnit" to "m/s", "precipitationUnit" to "mm", "airUnit" to "airkorea")

    private fun capture(state: String) = Json.parseToJsonElement(File(references, "$state.json").readText()).jsonObject

    /** A captured label: its name, icon file and the text of each value line (value and unit). */
    private data class Drawn(val name: String, val icon: String?, val lines: List<String>, val background: String)

    private fun drawn(state: String): List<Drawn> = capture(state)["labels"]!!.jsonArray.map { it.jsonObject }.map { l ->
        val parts = l["parts"]!!.jsonArray.map { it.jsonObject }
        val name = l["name"]!!.jsonPrimitive.content
        // The value lines are the label's inner divs with their own text (the outer div has none); a unit is its span.
        val values = parts.drop(2).filter { it["tag"]!!.jsonPrimitive.content == "div" }.map { div ->
            val text = div["text"]!!.jsonPrimitive.content
            val span = parts.firstOrNull { it["tag"]!!.jsonPrimitive.content == "span" && it["rect"]!!.jsonObject["y"]!!.jsonPrimitive.content
                .toDouble() > div["rect"]!!.jsonObject["y"]!!.jsonPrimitive.content.toDouble() - 1 &&
                it["rect"]!!.jsonObject["y"]!!.jsonPrimitive.content.toDouble() < div["rect"]!!.jsonObject["y"]!!.jsonPrimitive.content.toDouble() +
                div["rect"]!!.jsonObject["h"]!!.jsonPrimitive.content.toDouble() }
            text + (span?.get("text")?.jsonPrimitive?.content ?: "")
        }
        val icon = parts.firstOrNull { it["tag"]!!.jsonPrimitive.content == "img" }?.get("src")?.jsonPrimitive?.content
        Drawn(name, icon?.substringAfterLast('/')?.removeSuffix(".png"), values, l["style"]!!.jsonObject["background"]!!.jsonPrimitive.content)
    }

    private fun native(labels: List<NationLabel>) = labels.map { l ->
        Drawn(l.name, l.icon, l.lines.map { it.text + it.unit }, css(l.background))
    }

    /** `rgba(50,161,255,0.8)` as the computed style writes it: `rgba(50, 161, 255, 0.8)`. */
    private fun css(color: String) = color.replace(Regex(""",\s*"""), ", ")

    @Test
    fun weatherLabelsAreTheCordovaOnes() {
        for ((state, mode, units) in listOf(Triple("nation-weather", Nationwide.Mode.SKY_TEMPERATURE, kr), Triple("nation-rain", Nationwide.Mode.RAIN, kr),
            Triple("nation-wind", Nationwide.Mode.WIND, kr), Triple("nation-wind-kph", Nationwide.Mode.WIND, kr + ("windSpeedUnit" to "km/h")))) {
            assertEquals(drawn("ko-KR/$state"), native(NationPages.weather(nation, mode) { units[it] }), state)
        }
        assertEquals(drawn("en-KR/nation-weather"), native(NationPages.weather(nation, Nationwide.Mode.SKY_TEMPERATURE) { kr[it] }))
    }

    @Test
    fun airLabelsAreTheCordovaOnes() {
        for (type in Nationwide.AIR_TYPES) {
            assertEquals(drawn("ko-KR/nation-air-$type"), native(NationPages.air(nation, type, "airkorea")), type)
        }
        assertEquals(drawn("ko-KR/nation-air-pm2.5-airnow"), native(NationPages.air(nation, "pm2.5", "airnow")))
        assertEquals(drawn("en-KR/nation-air-pm2.5"), native(NationPages.air(nation, "pm2.5", "airkorea")))
    }

    @Test
    fun withoutAnAnswerTheLabelsShowTheirNames() {
        // A failed request (the capture's 500) or an empty answer: names on translucent black, no icon or value.
        val empty = NationResponse(JsonObject(mapOf("nation" to JsonPrimitive("KR"), "weather" to JsonArray(emptyList()), "air" to JsonArray(emptyList()))))
        for (response in listOf(null, empty)) {
            assertEquals(drawn("ko-KR/nation-weather-failed"), native(NationPages.weather(response, Nationwide.Mode.SKY_TEMPERATURE) { kr[it] }))
            assertEquals(drawn("ko-KR/nation-air-failed"), native(NationPages.air(response, "pm2.5", "airkorea")))
        }
    }

    @Test
    fun theTitleIsTheRegionsName() {
        assertEquals("LOC_KOREA", NationPages.title("KR"))
        assertEquals("LOC_CHINA", NationPages.title("JP")) // as getNationName has it
        assertEquals(null, NationPages.title("FR"))
    }

    /**
     * A captured card: its heading, the bold lines and the other lines, in order. The comment span's own text is its
     * text nodes run together (the <br>s between them leave nothing), so it is compared without white space.
     */
    private fun drawnCard(lang: String, i: Int): List<Pair<String, String>> {
        val card = capture("$lang/warnings-$i")["card"]!!.jsonObject
        return card["parts"]!!.jsonArray.map { it.jsonObject }.filter { it["text"]!!.jsonPrimitive.content.isNotEmpty() }.map {
            val tag = it["tag"]!!.jsonPrimitive.content
            val text = it["text"]!!.jsonPrimitive.content
            tag to if (tag == "span") text.filterNot(Char::isWhitespace) else text
        }
    }

    /** The same parts from a native card: h2, then per situation its b and info divs, the note's b, the comment span. */
    private fun nativeCard(card: WarningCard, note: String): List<Pair<String, String>> = buildList {
        add("h2" to card.heading)
        card.situations.forEach { s -> add("b" to s.title); s.lines.forEach { add("div" to it) } }
        if (card.note) add("b" to note)
        if (card.comment.isNotEmpty()) add("span" to card.comment.joinToString("").filterNot(Char::isWhitespace))
    }

    @Test
    fun warningCardsAreTheCordovaOnes() {
        for ((lang, note) in listOf("ko-KR" to "<참고사항>", "en-KR" to "<Note>")) {
            val cards = WarningCards.cards(Warnings.parse(special, lang, "Asia/Seoul"))
            assertEquals(3, cards.size)
            cards.forEachIndexed { i, card -> assertEquals(drawnCard(lang, i), nativeCard(card, note), "$lang card $i") }
        }
    }

    @Test
    fun theNoteShowsForNumericTypesOneAndTwo() {
        fun note(type: kotlinx.serialization.json.JsonElement) =
            WarningCards.cards(JsonArray(listOf(JsonObject(mapOf("type" to type, "comment" to JsonPrimitive("c")))))).single().note
        assertTrue(note(JsonPrimitive(1)) && note(JsonPrimitive(2)) && note(JsonPrimitive(1.0)))
        // Strict equality: a string type, other types and a missing type hide it.
        assertTrue(listOf(JsonPrimitive("1"), JsonPrimitive(3), JsonPrimitive(4), JsonNull, JsonPrimitive(true)).none { note(it) })
    }

    @Test
    fun noCardForAnythingButAList() {
        for (answer in listOf(null, JsonNull, JsonPrimitive("x"), JsonObject(emptyMap()))) assertEquals(emptyList(), WarningCards.cards(answer))
        assertEquals(emptyList(), WarningCards.cards(JsonArray(emptyList())))
    }

    @Test
    fun missingFieldsShowNothing() {
        // `{{undefined}}` is empty; an item without info or situations has no lines; a missing comment no span.
        val card = WarningCards.cards(JsonArray(listOf(JsonObject(mapOf("situationList" to JsonArray(listOf(JsonObject(emptyMap())))))))).single()
        assertEquals("", card.heading)
        assertEquals(listOf(WarningSituation("", emptyList())), card.situations)
        assertEquals(emptyList(), card.comment)
        assertEquals(false, card.note)
    }

    // The raw identity of a notice (issue 2613, A1): the page parses the answer for display and reads the identity from
    // the answer as it was sent.

    private fun keyed(json: String, language: String = "ko-KR"): List<WarningCard> {
        val list = Json.parseToJsonElement(json)
        return WarningCards.cards(Warnings.parse(list, language, "Asia/Seoul"), source = list)
    }

    /** One bulletin with one section and one line; each argument is JSON text. */
    private fun notice(type: String = "1", announcement: String = "\"2026-11-07T15:00:00.000Z\"", weather: String = "5",
                       level: String = "1", location: String = "\"강원도\"") = """
        [{"name":"기상특보","type":$type,"announcement":$announcement,"comment":"c","situationList":[
          {"weather":$weather,"level":$level,"weatherStr":"건조","levelStr":"주의보",
           "info":[{"timeStr":"11월 06일","location":$location}]}]}]"""

    private fun section(json: String) = keyed(json).single().situations.single()

    @Test
    fun aSectionCarriesItsRawFieldsWhateverTheLanguage() {
        fun cards(language: String, keyed: Boolean = true) = Warnings.parse(special, language, "Asia/Seoul").let {
            if (keyed) WarningCards.cards(it, source = special) else WarningCards.cards(it)
        }
        val ko = cards("ko-KR")
        val en = cards("en-US")
        // The heading shows the announcement in the language's format; the identity keeps it as sent.
        assertTrue(ko.map { it.heading } != en.map { it.heading })
        assertEquals(ko.map { c -> c.situations.map { it.source } }, en.map { c -> c.situations.map { it.source } })
        assertEquals(ko.map { c -> c.situations.map { it.rawLocations } }, en.map { c -> c.situations.map { it.rawLocations } })
        val first = ko.first().situations.first()
        assertEquals(WarningSource(1, "2026-11-07T15:00:00.000Z", 5, 1), first.source)
        val sent = special.jsonArray[0].jsonObject["situationList"]!!.jsonArray[0].jsonObject["info"]!!.jsonArray[0]
            .jsonObject["location"]!!.jsonPrimitive.content
        assertEquals(listOf<WarningLocation?>(WarningLocation.Name(sent)), first.rawLocations)
        assertTrue(ko.all { c -> c.situations.all { it.source != null && null !in it.rawLocations } })
        // What the page shows is what it showed without the identity.
        val plain = cards("ko-KR", keyed = false)
        assertEquals(plain.map { it.heading }, ko.map { it.heading })
        assertEquals(plain.map { it.imageUrl }, ko.map { it.imageUrl })
        assertEquals(plain.map { it.note }, ko.map { it.note })
        assertEquals(plain.map { it.comment }, ko.map { it.comment })
        assertEquals(plain.map { c -> c.situations.map { Triple(it.title, it.lines, it.locations) } },
            ko.map { c -> c.situations.map { Triple(it.title, it.lines, it.locations) } })
        // The formatted list alone proves nothing: its announcement is display text.
        assertTrue(plain.all { c -> c.situations.all { s -> s.source == null && s.rawLocations.all { it == null } } })
    }

    @Test
    fun everyCodeTheServerDefinesIsAnIdentity() {
        for (type in 1..4) for (weather in 1..13) for (level in 1..4) {
            assertEquals(WarningSource(type, "2026-11-07T15:00:00.000Z", weather, level),
                section(notice(type = "$type", weather = "$weather", level = "$level")).source)
        }
        // JSON has one number type: 1.0 is the code 1.
        assertEquals(WarningSource(1, "2026-11-07T15:00:00.000Z", 5, 1),
            section(notice(type = "1.0", weather = "5.0", level = "1.0")).source)
    }

    /**
     * server/models/modelKmaSpecialWeatherSituation.js: hazard 0 is both 없음 and an unrecognized hazard, level 0 is none
     * and -1 is an unparsed line, so none of them says which notice this is. The row stays readable.
     */
    @Test
    fun aCodeTheServerDoesNotDefineIsNoIdentity() {
        for (type in listOf("0", "5", "-1", "1.5", "\"1\"", "null", "true", "[1]")) {
            val section = section(notice(type = type))
            assertEquals(null, section.source, "type $type")
            assertEquals(listOf<WarningLocation?>(null), section.rawLocations, "type $type")
            assertEquals(listOf("11월 06일 강원도"), section.lines, "type $type")
        }
        for (weather in listOf("0", "14", "-1", "2.5", "\"5\"", "null", "false")) {
            val section = section(notice(weather = weather))
            assertEquals(null, section.source, "hazard $weather")
            assertEquals("건조주의보" to listOf("11월 06일 강원도"), section.title to section.lines, "hazard $weather")
        }
        for (level in listOf("0", "5", "-1", "1.5", "\"1\"", "null")) {
            val section = section(notice(level = level))
            assertEquals(null, section.source, "level $level")
            assertEquals("건조주의보" to listOf("11월 06일 강원도"), section.title to section.lines, "level $level")
        }
    }

    @Test
    fun aMissingCodeIsNoIdentity() {
        val legacy = """
            [{"name":"기상특보","announcement":"2026-11-07T15:00:00.000Z","comment":"c","situationList":[
              {"weatherStr":"건조","levelStr":"주의보","info":[{"timeStr":"11월 06일","location":"강원도"}]}]}]"""
        val section = keyed(legacy).single().situations.single()
        assertEquals(null, section.source)
        assertEquals(listOf<WarningLocation?>(null), section.rawLocations)
        assertEquals(listOf("11월 06일 강원도"), section.lines)
        // The raw answer has to be a list of the same length as the cards'.
        val list = Json.parseToJsonElement(notice())
        val parsed = Warnings.parse(list, "ko-KR", "Asia/Seoul")
        for (other in listOf(JsonNull, JsonArray(emptyList()), JsonArray(listOf(list.jsonArray[0], list.jsonArray[0])), JsonPrimitive("x"))) {
            assertEquals(null, WarningCards.cards(parsed, source = other).single().situations.single().source, "$other")
        }
    }

    @Test
    fun anAnnouncementIsAnIdentityOnlyAsAnInstant() {
        for (sent in listOf("2026-11-07T15:00:00.000Z", "2026-11-07T15:00:00Z", "2026-11-07T15:00Z", "2026-11-08T00:00:00+09:00",
            "2026-11-07T10:30:00.5-04:30", "2024-02-29T23:59:59Z")) {
            assertEquals(sent, section(notice(announcement = "\"$sent\"")).source?.announcement, sent)
        }
        for (other in listOf("1762527600000", "null", "\"\"", "\"Invalid Date\"", "\"2026-11-07\"", "\"2026-11-07T15:00:00\"",
            "\"2026-11-07T15:00:00+0900\"", "\"2026-11-07 15:00:00Z\"", "\"2026-11-07T15:00:00z\"", "\"2026-13-07T15:00:00Z\"",
            "\"2026-00-07T15:00:00Z\"", "\"2026-11-31T15:00:00Z\"", "\"2026-02-29T15:00:00Z\"", "\"2026-11-07T24:00:00Z\"",
            "\"2026-11-07T25:00:00Z\"", "\"2026-11-07T15:60:00Z\"", "\"2026-11-07T15:00:60Z\"", "\"2026-11-07T15:00:00+24:00\"",
            "\"2026-11-07T15:00:00.Z\"", "\" 2026-11-07T15:00:00Z\"", "\"2026-11-07T15:00:00Z\\n\"", "\"２０２６-11-07T15:00:00Z\"")) {
            val section = section(notice(announcement = other))
            assertEquals(null, section.source, other)
            assertEquals(listOf("11월 06일 강원도"), section.lines, "$other: the row stays readable")
        }
    }

    @Test
    fun aLocationIsOneNameOrAListOfNames() {
        fun raw(location: String) = section(notice(location = location)).rawLocations
        assertEquals(listOf<WarningLocation?>(WarningLocation.Name("강원도(동해평지, 삼척평지)")), raw("\"강원도(동해평지, 삼척평지)\""))
        assertEquals(listOf<WarningLocation?>(WarningLocation.Names(listOf("동해평지", "삼척평지"))), raw("[\"동해평지\",\"삼척평지\"]"))
        // A list never equals one name that reads the same.
        assertTrue(WarningLocation.Names(listOf("동해평지, 삼척평지")) != (WarningLocation.Name("동해평지, 삼척평지") as WarningLocation))
        assertEquals(listOf<WarningLocation?>(WarningLocation.Name(" 강원도 ")), raw("\" 강원도 \""), "kept as sent")
        for (blank in listOf("\"\"", "\"   \"", "\"\\t\\n\"", "\"\\u00a0\\u3000\"", "null", "7", "true", "{}", "[]", "[\"동해평지\",\"\"]",
            "[\"동해평지\",\" \"]", "[\"동해평지\",3]", "[[\"동해평지\"]]")) {
            val section = section(notice(location = blank))
            assertEquals(listOf<WarningLocation?>(null), section.rawLocations, blank)
            assertTrue(section.source != null, "$blank: the section is still the notice's")
            assertEquals(1, section.lines.size, "$blank: the line stays")
        }
    }

    @Test
    fun numericEntitiesDecodeAsTheHtmlParserDoes() {
        fun lines(html: String) = BoundHtml.lines(JsonPrimitive(html))
        // Outside Unicode, zero, a surrogate and an overflowing number become U+FFFD (review F1: they threw).
        assertEquals(listOf("a \uFFFD b \uFFFD c \uFFFD d \uFFFD e \uFFFD"), lines("a &#1114112; b &#x110000; c &#0; d &#xD800; e &#99999999999;"))
        // 0x80-0x9F follow windows-1252 where it has a character, as the HTML parser's table does.
        assertEquals(listOf("\u20AC \u201A \u0178 \u0081"), lines("&#128; &#x82; &#159; &#129;"))
        assertEquals(listOf("\uAC00 \uD83D\uDE00"), lines("&#xAC00; &#128512;"))
    }

    @Test
    fun boundHtmlIsWhatSanitizeLeaves() {
        fun lines(html: String) = BoundHtml.lines(JsonPrimitive(html))
        assertEquals(listOf("a", "b"), lines("a<br>b"))
        assertEquals(listOf("a", "", "b"), lines("a<br><br>b"))
        assertEquals(listOf("a"), lines("a<br>"), "a final <br> makes no empty line")
        assertEquals(listOf("a", ""), lines("a<br><br>"))
        assertEquals(listOf("a b"), lines("  a \t\n b  "), "white space collapses")
        assertEquals(listOf("<참고사항> & \"x\""), lines("&lt;참고사항&gt; &amp; &quot;x&quot;"))
        assertEquals(listOf("bold"), lines("<b>bold</b><script>alert(1)</script><!-- c -->"))
        assertEquals(listOf("<기온 현황과 전망>"), lines("<기온 현황과 전망>"), "a < before Korean is text")
        assertEquals(listOf("a  b"), lines("a&nbsp; b"), "a no-break space stays")
        assertEquals(listOf("x", "y"), lines("x<BR/>y"))
        assertEquals(emptyList(), BoundHtml.lines(null))
        assertEquals(emptyList(), BoundHtml.lines(JsonNull))
    }
}
