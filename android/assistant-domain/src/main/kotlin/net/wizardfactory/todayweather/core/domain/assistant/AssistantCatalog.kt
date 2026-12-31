package net.wizardfactory.todayweather.core.domain.assistant

import java.net.URI
import java.text.Normalizer
import java.time.Instant
import java.util.Locale
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

internal fun resource(name: String): String =
    checkNotNull(AssistantCatalog::class.java.getResourceAsStream("/tw-assistant/$name.json"))
        .bufferedReader().use { it.readText() }

internal fun JsonObject.text(key: String): String? = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
internal fun JsonObject.number(key: String): Double? = (get(key) as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
    ?.takeIf { it.isFinite() }
internal fun JsonObject.obj(key: String) = get(key) as? JsonObject ?: JsonObject(emptyMap())
internal fun JsonObject.rows(key: String) = (get(key) as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
internal fun JsonObject.strings(key: String) = (get(key) as? JsonArray).orEmpty()
    .filterIsInstance<JsonPrimitive>().filter { it.isString }.map { it.content }

data class AssistantPlace(
    val name: String? = null,
    val country: String? = null,
    val locality: String? = null,
    val ref: String? = null,
    val device: String? = null,
) {
    internal fun valid(): Boolean = when {
        device != null -> device in setOf("current", "saved") && listOf(name, country, locality, ref).all { it == null }
        ref != null -> Regex("[A-Za-z0-9_-]{8,128}").matches(ref) && listOf(name, country, locality).all { it == null }
        name != null -> (isPrivateAlias(name) || isPublicName(name)) &&
            (locality == null || isPrivateAlias(locality) || isPublicName(locality)) &&
            (country == null || Regex("[A-Z]{2}").matches(country))
        else -> false
    }
}

/** Internal forecast target. Keep coordinates and private identifiers out of response objects. */
class AssistantTarget(
    val id: String,
    val label: String,
    val latitude: Double,
    val longitude: Double,
    val zone: String,
    val country: String?,
    val isPrivate: Boolean = false,
    internal val slug: String? = null,
    internal val pointPreview: Boolean = false,
    val resolution: String = "exact",
    internal val locality: String? = null,
    internal val names: List<String> = emptyList(),
    internal val localityNames: List<String> = emptyList(),
)

data class PublicChoice(val label: String, val country: String?, val locality: String?, val ref: String, val expiresAt: Instant)
internal data class CatalogSelection(
    val target: AssistantTarget?, val choices: List<PublicChoice>, val reason: String?, val matched: PublicChoice? = null,
)
private data class Reference(val id: String, val expiresAt: Instant)

private fun normalized(text: String): String =
    Normalizer.normalize(text, Normalizer.Form.NFKC).trim().replace(Regex("\\s+"), " ").lowercase(Locale.ROOT)

private val privateAliases = setOf(
    "home", "my home", "my house", "work", "my work", "my office", "current location", "here",
    "집", "우리 집", "우리집", "내 집", "직장", "회사", "우리 회사", "여기", "현재 위치", "내 위치",
    "自宅", "家", "職場", "会社", "現在地", "ここ", "mi casa", "mi trabajo", "aquí",
    "zuhause", "mein zuhause", "meine arbeit", "hier", "minha casa", "meu trabalho", "aqui",
    "chez moi", "mon domicile", "mon travail", "ici",
)
private val unsafe = Regex("""[\p{Cc}\p{Cf}]|:|[?=&]|\d\s*°|[+-]?\d+(?:\.\d+)?\s*[,;]\s*[+-]?\d+(?:\.\d+)?""")

internal fun isPrivateAlias(text: String): Boolean = normalized(text) in privateAliases

internal fun isPublicName(text: String): Boolean {
    val name = normalized(text)
    return text.length <= 160 && name.any(Char::isLetter) && !name.startsWith("//") &&
        name !in privateAliases && !unsafe.containsMatchIn(text)
}

/** Public choices contain only catalog labels. References expire and contain no location data. */
class AssistantCatalog(private val file: String = resource("catalog")) {
    private val catalog = (Json.parseToJsonElement(file) as JsonArray).filterIsInstance<JsonObject>()
    private val references = linkedMapOf<String, Reference>()

    @Synchronized
    internal fun resolve(place: AssistantPlace, language: String, now: Instant): CatalogSelection {
        references.entries.removeAll { it.value.expiresAt <= now }
        val matches = if (place.ref != null) {
            val known = references[place.ref]
                ?: return CatalogSelection(null, emptyList(), "expired_ref")
            catalog.filter { it.text("id") == known.id }.map { target(it, language) }
        } else {
            val name = normalized(checkNotNull(place.name))
            val locality = place.locality?.let(::normalized)
            catalog.map { target(it, language) }.filter {
                (place.country == null || place.country == it.country) &&
                    (locality == null || locality in it.localityNames) && name in it.names
            }
        }
        return when (matches.size) {
            0 -> CatalogSelection(null, emptyList(), "unknown_name")
            1 -> CatalogSelection(matches.single(), emptyList(), null)
            else -> CatalogSelection(null, matches.take(8).map { choice(it, now) }, "ambiguous")
        }
    }

    @Synchronized
    internal fun choice(target: AssistantTarget, now: Instant): PublicChoice {
        while (references.size >= 128) references.remove(references.keys.first())
        val ref = UUID.randomUUID().toString()
        val expiration = now.plusSeconds(120)
        references[ref] = Reference(target.id, expiration)
        return PublicChoice(target.label, target.country, target.locality, ref, expiration)
    }

    private fun target(row: JsonObject, language: String): AssistantTarget {
        val names = row.obj("names")
        val locality = checkNotNull(row.text("locality"))
        val label = checkNotNull(row.text("label"))
        val id = checkNotNull(row.text("id"))
        val slug = row.text("slug")?.takeIf { Regex("[a-z0-9-]{1,64}").matches(it) }
        return AssistantTarget(
            id, names.text(language) ?: label, checkNotNull(row.number("lat")), checkNotNull(row.number("lon")),
            checkNotNull(row.text("zone")), checkNotNull(row.text("country")),
            slug = slug, pointPreview = id.startsWith("disneyland-") || id.endsWith("-disneyland"),
            resolution = checkNotNull(row.text("resolution")), locality = locality,
            names = (names.values.filterIsInstance<JsonPrimitive>().map { it.content } + row.strings("aliases") + label).map(::normalized),
            localityNames = (row.strings("localityAliases") + locality).map(::normalized),
        )
    }
}

fun detailUrl(target: AssistantTarget, operation: String, selection: String?): String? {
    if (target.isPrivate || target.resolution != "exact" || selection == "life" ||
        operation in setOf("get_activity_advice", "compare_locations")) return null
    val slug = target.slug
    val pollutant = selection?.takeIf { it in pollutants }?.takeUnless { it == "aqi" }
    val view = selection?.takeIf { it == "daily" }
    val path = when {
        slug != null && operation == "get_air_quality" -> "/air/$slug" + (pollutant?.let { "?pollutant=$it" } ?: "")
        slug != null -> "/place/$slug" + (view?.let { "?view=$it" } ?: "")
        target.pointPreview -> {
            val selectedView = if (operation == "get_air_quality") "air" else view
            "/loc?lat=${previewCoordinate(target.latitude)}&lon=${previewCoordinate(target.longitude)}" +
                (selectedView?.let { "&view=$it" } ?: "") + (pollutant?.let { "&pollutant=$it" } ?: "")
        }
        else -> return null
    }
    return URI("https://link.todayweather.ai$path").toASCIIString()
}

private fun previewCoordinate(value: Double): String =
    java.math.BigDecimal.valueOf(kotlin.math.floor(value * 1000 + 0.5) / 1000).stripTrailingZeros().toPlainString()

val languages = setOf("en", "es", "ja", "de", "pt", "fr", "ko")
val pollutants = setOf("pm25", "pm10", "aqi", "o3", "co", "no2", "so2")

class AssistantPhrases(json: String = resource("phrases")) {
    private val catalogs = Json.parseToJsonElement(json) as JsonObject

    fun phrase(language: String, section: String, key: String): String =
        checkNotNull(catalogs.obj(language).obj(section).text(key))

    fun summary(answer: AssistantAnswer, language: String): String {
        val shared = catalogs.obj(language)
        val local = summaryCatalogs.obj(language)
        return AssistantSummary(language) { section, key ->
            shared.obj(section).text(key) ?: local.obj(section).text(key)
        }.render(answer)
    }

    private companion object {
        val summaryCatalogs by lazy { Json.parseToJsonElement(resource("android-summary-phrases")) as JsonObject }
    }
}
