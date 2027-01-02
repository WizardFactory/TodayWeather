package net.wizardfactory.todayweather.core.domain.assistant

import java.net.URI
import java.text.Normalizer
import java.util.Locale
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Claims supplied by the host's trusted, in-process grant provider. */
class VerifiedNativePlaceGrant(
    val bearer: String,
    val audience: String,
    val callerId: String,
    val selectionScope: String,
    val issuedAt: Instant,
    val expiresAt: Instant,
)

/** One HTTPS exchange. The production transport drops failures, redirects and cacheable responses. */
fun interface NativePlacesTransport {
    suspend fun post(endpoint: String, bearer: String, body: String): String?
}

/** An opt-in fallback for explicit public location lookups. The grant callback reads verified authorization locally. */
class NativePublicPlaces(
    origin: String,
    private val verifiedGrant: (audience: String) -> VerifiedNativePlaceGrant?,
    private val transport: NativePlacesTransport,
    private val enabled: () -> Boolean = { false },
    private val clock: () -> Instant = Instant::now,
    private val savedLabels: suspend () -> Collection<String>? = { null },
) {
    private val audience = canonicalOrigin(origin)

    private data class Scope(val caller: String, val flow: String, val language: String)
    private sealed interface Selection {
        data class Choice(val serverRef: String) : Selection
        class Match(val target: AssistantTarget) : Selection
    }
    private data class Entry(val scope: Scope, val choice: PublicChoice, val selection: Selection)
    // These ephemeral handles allow a user to pick a result. There is no name-result cache.
    private val references = linkedMapOf<String, Entry>()

    internal suspend fun onCatalogMiss(
        place: AssistantPlace, language: String, explicitResolve: Boolean,
    ): CatalogSelection? {
        val origin = audience ?: return null
        if (!available()) return null
        if (language !in languages || !place.valid() || place.device != null) return null
        val fromSelection = place.ref?.let { ref ->
            find(ref, clock()) ?: return null
        }
        if (fromSelection != null && fromSelection.scope.language != language) return null
        val name = place.name
        val selection = fromSelection?.selection
        if (selection is Selection.Choice && !explicitResolve) return null
        if (fromSelection == null &&
            (!explicitResolve || name == null ||
                !canSendPublicText(listOfNotNull(name, place.locality)) || !available())) return null

        val grant = try {
            verifiedGrant(origin)?.takeIf { it.validFor(origin, clock()) }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        } ?: return null
        val scope = Scope(grant.callerId, grant.selectionScope, language)
        if (fromSelection != null &&
            (fromSelection.scope != scope || find(fromSelection.choice.ref, clock()) !== fromSelection)) return null
        if (selection is Selection.Match) {
            return CatalogSelection(selection.target, emptyList(), null, fromSelection.choice)
        }

        val body = buildJsonObject {
            put("language", language)
            if (selection is Selection.Choice) put("ref", selection.serverRef)
            else {
                put("query", checkNotNull(name))
                place.country?.let { put("country", it) }
                place.locality?.let { put("locality", it) }
            }
        }
        val response = try {
            transport.post("$origin/v1/places/resolve", grant.bearer, body.toString())
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        } ?: return null
        val at = clock()
        if (!available() || !grant.validFor(origin, at) ||
            fromSelection != null && find(fromSelection.choice.ref, at) !== fromSelection) return null
        if (response.length > MAX_RESPONSE_BYTES || response.toByteArray(Charsets.UTF_8).size > MAX_RESPONSE_BYTES) return null
        val envelope = try {
            Json.parseToJsonElement(response) as? JsonObject
        } catch (_: IllegalArgumentException) {
            null
        } ?: return null
        if (!envelope.only("result", "catalogPoint")) return null
        val result = envelope.obj("result")
        if (!result.only("status", "contractVersion", "policyVersion", "summary", "language", "places", "choices", "gaps", "detailUrl") ||
            result.text("contractVersion") != "1.0" || result.text("policyVersion") != "public-places-1" ||
            result.text("language") != language || result.text("summary")?.let { it.isNotBlank() && it.length <= 2048 } != true) return null

        return when (result.text("status")) {
            "ok" -> readMatch(result, envelope.obj("catalogPoint"), scope, place.country, fromSelection, at)
            "needs_location" -> if (fromSelection == null || !result.containsKey("choices")) {
                readChoices(result, envelope, scope, place.country, at)
            } else null
            else -> null
        }
    }

    private suspend fun canSendPublicText(fields: List<String>): Boolean {
        if (fields.any { !publicName(it) || coordinate.containsMatchIn(normalized(it)) }) return false
        val labels = try {
            savedLabels()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        } ?: return false
        return !matchesPrivateText(fields, labels)
    }

    private fun readMatch(
        result: JsonObject, point: JsonObject, scope: Scope, countryHint: String?, chosen: Entry?, at: Instant,
    ): CatalogSelection? {
        if (result.containsKey("choices") || result.containsKey("gaps") || !point.only("id", "lat", "lon", "country")) return null
        val site = (result["places"] as? JsonArray)?.singleOrNull() as? JsonObject ?: return null
        if (!site.only("id", "label", "zone", "resolution", "inputIndex", "ref", "expiresAt", "limitations") ||
            site.text("id")?.let(refPattern::matches) != true || site["inputIndex"] != JsonPrimitive(0) ||
            site.text("resolution") != "exact") return null
        val id = point.text("id")?.takeIf(placeIdPattern::matches) ?: return null
        val label = site.text("label")?.takeIf(::publicName) ?: return null
        val zone = verifiedZone(site.text("zone"))?.id ?: return null
        val country = point.text("country")?.takeIf(countryPattern::matches) ?: return null
        if (countryHint != null && country != countryHint ||
            chosen != null && (label != chosen.choice.label || chosen.choice.country?.let { country != it } == true)) return null
        val lat = point.number("lat")?.takeIf { it in -90.0..90.0 } ?: return null
        val lon = point.number("lon")?.takeIf { it in -180.0..180.0 } ?: return null
        val expiry = site.validExpiry(at) ?: return null
        val target = AssistantTarget(id, label, lat, lon, zone, country)
        val choice = PublicChoice(label, country, chosen?.choice?.locality, UUID.randomUUID().toString(), expiry)
        remember(listOf(Entry(scope, choice, Selection.Match(target))), at)
        return CatalogSelection(target, emptyList(), null, choice)
    }

    private fun readChoices(
        result: JsonObject, envelope: JsonObject, scope: Scope, countryHint: String?, at: Instant,
    ): CatalogSelection? {
        if (envelope.containsKey("catalogPoint") || result.containsKey("places") || result.containsKey("detailUrl")) return null
        val gaps = result["gaps"] as? JsonArray ?: return null
        val gap = gaps.singleOrNull() as? JsonObject ?: return null
        val reason = gap.text("reason")?.takeIf { it in setOf("unknown_name", "expired_ref", "ambiguous") } ?: return null
        if (!gap.only("reason")) return null
        if (reason != "ambiguous") return if (!result.containsKey("choices")) CatalogSelection(null, emptyList(), reason) else null
        val choices = (result["choices"] as? JsonArray)?.takeIf { it.size in 2..25 } ?: return null
        val serverRefs = mutableSetOf<String>()
        val entries = choices.map { value ->
            val row = value as? JsonObject ?: return null
            if (!row.only("label", "country", "locality", "ref", "expiresAt", "inputIndex") || row["inputIndex"] != JsonPrimitive(0)) return null
            val label = row.text("label")?.takeIf(::publicName) ?: return null
            val expiry = row.validExpiry(at) ?: return null
            val serverRef = checkNotNull(row.text("ref"))
            if (!serverRefs.add(serverRef)) return null
            val country = row.text("country")?.takeIf(countryPattern::matches)
            val locality = row.text("locality")?.takeIf(::publicName)
            if ("country" in row && country == null || "locality" in row && locality == null ||
                countryHint != null && country != countryHint) return null
            val choice = PublicChoice(label, country, locality, UUID.randomUUID().toString(), expiry)
            Entry(scope, choice, Selection.Choice(serverRef))
        }
        remember(entries, at)
        return CatalogSelection(null, entries.map { it.choice }, reason)
    }

    @Synchronized
    private fun available(): Boolean {
        val on = runCatching(enabled).getOrDefault(false)
        if (!on) references.clear()
        return on
    }

    @Synchronized
    private fun find(ref: String, at: Instant): Entry? {
        references.entries.removeAll { it.value.choice.expiresAt <= at }
        return references[ref]
    }

    companion object {
        const val MAX_RESPONSE_BYTES = 16_384
    }

    @Synchronized
    private fun remember(entries: List<Entry>, at: Instant) {
        references.entries.removeAll { it.value.choice.expiresAt <= at }
        while (references.size + entries.size > 128) references.remove(references.keys.first())
        entries.forEach { references[it.choice.ref] = it }
    }
}

private fun canonicalOrigin(value: String): String? {
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    val host = uri.host?.lowercase(Locale.ROOT) ?: return null
    if (uri.scheme != "https" || uri.port !in -1..65535 || uri.port == 0) return null
    val port = if (uri.port in setOf(-1, 443)) "" else ":${uri.port}"
    return value.takeIf { it == "https://$host$port" }
}

private val refPattern = Regex("[A-Za-z0-9_-]{8,128}")
private val placeIdPattern = Regex("[a-z0-9-]{1,64}")
private val countryPattern = Regex("[A-Z]{2}")
private val scopePattern = Regex("[A-Za-z0-9._:-]{1,160}")
private val bearerPattern = Regex("[A-Za-z0-9._~+/=-]{1,2048}")
private val rawPoint = Regex("""[+-]?\d+(?:\.\d+)?\s*[,;/ ]\s*[+-]?\d+(?:\.\d+)?|(?:^|\s)[NSEW]\s*[+-]?\d+(?:\.\d+)?""", RegexOption.IGNORE_CASE)

private const val coordinateSign = "[-+−]?"
private const val coordinateDigits = """\p{Nd}+"""
private const val coordinateDecimal = """(?:\p{Nd}+|(?<![\p{L}\p{M}\p{Nd}]))[.٫]\p{Nd}+"""
private const val coordinateNumber = "${coordinateSign}(?:$coordinateDecimal|$coordinateDigits)"
private const val coordinateSeparators = " *[,;/、،؛ ] *"
private val coordinate = Regex(listOf(
    "$coordinateDigits *°",
    "$coordinateNumber *[,;] *$coordinateNumber",
    "$coordinateSign$coordinateDecimal$coordinateSeparators$coordinateNumber",
    "$coordinateNumber$coordinateSeparators$coordinateSign$coordinateDecimal",
).joinToString("|"))

private fun publicName(value: String): Boolean {
    val normalized = Normalizer.normalize(value, Normalizer.Form.NFKC).trim()
    return isPublicName(value) && isPublicName(normalized.trimEnd('.', '!', '。')) && !rawPoint.containsMatchIn(normalized)
}

private fun VerifiedNativePlaceGrant.validFor(origin: String, now: Instant): Boolean =
    audience == origin && bearerPattern.matches(bearer) && scopePattern.matches(callerId) && scopePattern.matches(selectionScope) &&
        issuedAt <= now && now < expiresAt && Duration.between(issuedAt, expiresAt) <= Duration.ofMinutes(5)

private fun JsonObject.only(vararg keys: String) = this.keys.all { it in keys }
private fun JsonObject.validExpiry(at: Instant): Instant? =
    text("ref")?.takeIf(refPattern::matches)?.let { parseInstant(text("expiresAt")) }?.takeIf { it > at && it <= at.plusSeconds(120) }
