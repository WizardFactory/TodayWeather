package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NativePublicPlacesTest {
    private val now = Instant.parse("2026-04-15T04:00:00Z")
    private val origin = "https://places.test.invalid"
    private val units = AssistantUnits("C", "m/s", "mm", "airkorea")
    private val native = (Json.parseToJsonElement(checkNotNull(javaClass.getResource("/locations.json")).readText()) as JsonObject)
        .obj("native")
    private val request = AssistantRead(ReadOperation.LOCATION, "en", listOf(AssistantPlace(name = "Gwangju", country = "KR")), units = units)

    @Test
    fun sharedPrivacyVectorsRunBeforeGrantAndTransport() = runTest {
        val vectors = Json.parseToJsonElement(checkNotNull(javaClass.getResource("/public-lookup-privacy.json")).readText()) as JsonObject
        val labels = vectors.rows("savedPlaces").flatMap { listOfNotNull(it.text("name"), it.text("address")) }
        var grants = 0
        var exchanges = 0
        val client = NativePublicPlaces(origin, { grants++; grant() }, NativePlacesTransport { _, _, _ ->
            exchanges++
            null
        }, { true }, { now }, savedLabels = { labels })
        val engine = engine(client)
        for (group in listOf("saved", "aliases", "coordinates", "public")) {
            val expected = if (group == "public") 1 else 0
            for (row in vectors.rows(group)) {
                val beforeGrant = grants
                val beforeExchange = exchanges
                val place = AssistantPlace(name = row.text("name"), locality = row.text("locality"))
                engine.read(request.copy(places = listOf(place)))
                assertEquals(expected, grants - beforeGrant, row.toString())
                assertEquals(expected, exchanges - beforeExchange, row.toString())
            }
        }
    }

    @Test
    fun anExplicitCatalogMissUsesOneAuthenticatedPublicRequestAndProjectsOnlyValidatedMetadata() = runTest {
        var calls = 0
        val client = NativePublicPlaces(origin, { grant() }, NativePlacesTransport { endpoint, bearer, body ->
            calls++
            assertEquals("$origin/v1/places/resolve", endpoint)
            assertEquals("synthetic-bearer", bearer)
            assertEquals(native.obj("query"), Json.parseToJsonElement(body))
            matched()
        }, enabled = { true }, clock = { now }, savedLabels = { emptyList() })
        val engine = engine(client)
        val resolved = engine.read(request)
        assertEquals("ok", resolved.status)
        assertEquals("Gwangju-si", resolved.sites.single().label)
        assertEquals("Asia/Seoul", resolved.sites.single().zone)
        assertNull(resolved.detailUrl)
        assertTrue(resolved.sites.single().publicSelection!!.ref != "server_match_123")
        assertEquals(1, calls)
    }

    @Test
    fun privateAliasesClarifyBeforeAnyExternalLookup() = runTest {
        val client = NativePublicPlaces(origin, { error("Alias must not load an external lookup grant") },
            NativePlacesTransport { _, _, _ -> error("Alias must not reach external lookup") }, { true }, { now })
        val engine = engine(client)
        for (alias in listOf("office", "사무실", "학교", "casa", "maison", "BÜRO", "学校", "escritório", "bureau",
            "home", "ＨＯＭＥ", "우리집", "우리 집")) {
            val answer = engine.read(request.copy(places = listOf(AssistantPlace(name = alias))))
            assertEquals("needs_location", answer.status)
            assertEquals(AssistantGap("unknown_name", inputIndex = 0), answer.gaps.single())
            assertTrue(answer.sites.isEmpty())
            assertTrue(answer.choices.isEmpty())
        }
        assertTrue(isPublicName("Tokyo School of Music"))
        val comparison = engine.read(AssistantRead(ReadOperation.COMPARE, "en",
            listOf(AssistantPlace(name = "Unlisted place"), AssistantPlace(name = "home")),
            AssistantTime("now"), "temperature", direction = "higher", units = request.units))
        assertEquals("needs_location", comparison.status)
        assertEquals(AssistantGap("unknown_name", inputIndex = 1), comparison.gaps.single())
    }

    @Test
    fun missingSavedStateFailsClosedBeforeGrantOrExchange() = runTest {
        var calls = 0
        val client = NativePublicPlaces(origin, { calls++; grant() },
            NativePlacesTransport { _, _, _ -> calls++; matched() }, { true }, { now })
        assertEquals("needs_location", engine(client).read(request).status)
        assertEquals(0, calls)
    }

    @Test
    fun savedNamesAndLocalityComponentsStayLocalAcrossSnapshotChanges() = runTest {
        var snapshot: Collection<String>? = listOf("  Ｍy   Garden  ", "Private road")
        var grants = 0
        var exchanges = 0
        val client = NativePublicPlaces(origin, { grants++; grant() }, NativePlacesTransport { _, _, _ ->
            exchanges++
            matched()
        }, { true }, { now }, savedLabels = { snapshot })
        val engine = engine(client)
        for (place in listOf(AssistantPlace(name = "MY garden"), AssistantPlace(name = "Gwangju", locality = "Jeolla, Private road"),
            AssistantPlace(name = "Gwangju", locality = "Jeolla、학교"))) {
            val answer = engine.read(request.copy(places = listOf(place)))
            assertEquals("needs_location", answer.status)
            assertEquals("unknown_name", answer.gaps.single().reason)
            assertTrue(answer.choices.isEmpty() && answer.sites.isEmpty())
        }
        assertEquals(0, grants)
        assertEquals(0, exchanges)
        snapshot = null
        assertEquals("needs_location", engine.read(request).status)
        assertEquals(0, grants)
        snapshot = emptyList()
        assertEquals("ok", engine.read(request).status)
        assertEquals(1, grants)
        assertEquals(1, exchanges)
    }

    @Test
    fun unicodeWhitespaceResolvesPublicNamesAndKeepsPrivateNamesLocal() = runTest {
        var grants = 0
        var exchanges = 0
        val client = NativePublicPlaces(origin, { grants++; grant() }, NativePlacesTransport { _, _, _ ->
            exchanges++
            matched()
        }, { true }, { now }, savedLabels = { listOf("\u0085My Garden\u0085") })
        val engine = engine(client, catalog = AssistantCatalog())

        val public = engine.read(request.copy(places = listOf(AssistantPlace(name = "ＮＥＷ\u00a0\u3000\u2028\u2029ＹＯＲＫ"))))
        assertEquals("ok", public.status)
        assertEquals("New York", public.sites.single().label)

        for (separator in listOf('\t', '\u0085', '\u001c', '\u200b')) {
            val invalid = engine.read(request.copy(places = listOf(AssistantPlace(name = "New${separator}York"))))
            assertEquals("unsupported", invalid.status, "Raw U+%04X".format(separator.code))
        }
        for (name in listOf("우리\u2029집", "My Garden")) {
            val private = engine.read(request.copy(places = listOf(AssistantPlace(name = name))))
            assertEquals("needs_location", private.status, name)
            assertEquals(AssistantGap("unknown_name", inputIndex = 0), private.gaps.single())
            assertTrue(private.sites.isEmpty() && private.choices.isEmpty())
        }
        assertEquals(0, grants)
        assertEquals(0, exchanges)
    }

    @Test
    fun lookupRevokedWhileReadingSavedLabelsStopsBeforeGrant() = runTest {
        var enabled = true
        var calls = 0
        val client = NativePublicPlaces(origin, { calls++; grant() },
            NativePlacesTransport { _, _, _ -> calls++; matched() }, { enabled }, { now }, savedLabels = {
                enabled = false
                emptyList()
            })
        assertEquals("needs_location", engine(client).read(request).status)
        assertEquals(0, calls)
    }

    @Test
    fun localCatalogWinsAndOnlyAnExplicitPublicResolveCanSendAName() = runTest {
        val noExchange = NativePlacesTransport { _, _, _ -> throw AssertionError("Must not send a name or reference") }
        val client = NativePublicPlaces(origin, { grant() }, noExchange, { true }, { now }, savedLabels = { emptyList() })
        val local = engine(client, catalog = AssistantCatalog())
        val localResult = local.read(request)
        assertEquals("needs_location", localResult.status)
        assertEquals(2, localResult.choices.size)
        assertEquals("ok", local.read(request.copy(places = listOf(AssistantPlace(name = "Seoul")))).status)

        val empty = engine(client)
        val unsafeInputs = listOf(
            AssistantPlace(name = "my home"), AssistantPlace(name = "내 집"), AssistantPlace(name = "home!"),
            AssistantPlace(name = "Seoul", locality = "職場"), AssistantPlace(device = "current"),
            AssistantPlace(device = "saved"), AssistantPlace(name = "Seoul", device = "saved"),
            AssistantPlace(name = "New York", ref = "unknown_ref_123"),
            AssistantPlace(name = "Point 37.5, 127.0"), AssistantPlace(name = "N37.5 E127.0"),
            AssistantPlace(name = "Point ３７．５，１２７．０"), AssistantPlace(name = "Point 37.5/127.0"),
            AssistantPlace(ref = "unrecognized_ref"),
        )
        for (place in unsafeInputs) {
            assertTrue(empty.read(request.copy(places = listOf(place))).status != "ok")
        }
        val weather = request.copy(operation = ReadOperation.WEATHER, time = AssistantTime("now"), selection = "hourly")
        assertEquals("needs_location", empty.read(weather).status)
    }

    @Test
    fun disabledOriginAndInvalidGrantFailBeforeTheTransport() = runTest {
        val noExchange = NativePlacesTransport { _, _, _ -> throw AssertionError("No granted exchange") }
        val defaultOff = NativePublicPlaces(origin, { throw AssertionError("The gate is off before grant lookup") }, noExchange, clock = { now })
        assertEquals("needs_location", engine(defaultOff).read(request).status)
        for (address in listOf("http://places.test.invalid", "$origin/redirect", "$origin?x=1", "$origin#fragment",
            "https://name:secret@places.test.invalid", "$origin/")) {
            val badOrigin = NativePublicPlaces(address, { throw AssertionError("Invalid fixed origin") }, noExchange, { true }, { now }, savedLabels = { emptyList() })
            assertEquals("needs_location", engine(badOrigin).read(request).status, address)
        }
        for (authorization in listOf(null, grant(audience = "https://other.test.invalid"), grant(expiry = now),
            grant(issued = now.plusSeconds(1)), grant(expiry = now.plusSeconds(301)), grant(caller = ""), grant(bearer = "with spaces"))) {
            val client = NativePublicPlaces(origin, { authorization }, noExchange, { true }, { now }, savedLabels = { emptyList() })
            val result = engine(client).read(request)
            assertEquals("needs_location", result.status)
            assertEquals("unknown_name", result.gaps.single().reason)
        }
    }

    @Test
    fun choicesUseScopedExpiringAliasesAndASelectedPointCanBeReadLocally() = runTest {
        var at = now
        var caller = "test-caller"
        var flow = "test-flow"
        val bodies = mutableListOf<JsonObject>()
        val client = NativePublicPlaces(origin, { grant(caller = caller, flow = flow) }, NativePlacesTransport { _, _, body ->
            val json = Json.parseToJsonElement(body) as JsonObject
            bodies += json
            if ("ref" in json) matched() else choices()
        }, { true }, { at }, savedLabels = { emptyList() })
        var reads = 0
        val engine = engine(client, AssistantReader { target, _, _, _, _ ->
            reads++
            assertEquals(37.43, target.latitude)
            assertEquals(127.26, target.longitude)
            assertEquals("KR", target.country)
            assertTrue(!target.isPrivate)
            ReadEvidence(emptyList(), emptyList())
        })
        val first = engine.read(request)
        assertEquals("needs_location", first.status)
        assertEquals(listOf("Gwangju Metropolitan City", "Gwangju-si"), first.choices.map { it.value.label })
        assertTrue(first.choices.all { it.inputIndex == 0 && !it.value.ref.startsWith("server_") })
        val chosen = request.copy(places = listOf(AssistantPlace(ref = first.choices.last().value.ref)))
        val weather = chosen.copy(operation = ReadOperation.WEATHER, time = AssistantTime("now"), selection = "hourly")
        assertEquals("needs_location", engine.read(weather).status)
        caller = "other-caller"
        assertEquals("needs_location", engine.read(chosen).status)
        caller = "test-caller"
        flow = "other-flow"
        assertEquals("needs_location", engine.read(chosen).status)
        flow = "test-flow"
        assertEquals("needs_location", engine.read(chosen.copy(language = "fr")).status)
        assertEquals(1, bodies.size)

        val resolved = engine.read(chosen)
        assertEquals("ok", resolved.status)
        assertEquals(Json.parseToJsonElement("""{"language":"en","ref":"server_choice_1"}"""), bodies.last())
        assertEquals(2, bodies.size)

        val resolvedWeather = weather.copy(places = listOf(AssistantPlace(ref = resolved.sites.single().publicSelection!!.ref)))
        assertEquals("unavailable", engine.read(resolvedWeather).status)
        assertEquals(1, reads)
        assertEquals(2, bodies.size)
        at = now.plusSeconds(120)
        assertEquals("needs_location", engine.read(resolvedWeather).status)
        assertEquals("needs_location", engine.read(chosen).status)
        assertEquals(2, bodies.size)
        assertEquals(1, reads)
    }

    @Test
    fun providerOnlyAndMalformedEnvelopesClarifyWithoutRetryingOrReadingWeather() = runTest {
        val invalidBodies = listOf(
            null, "garbage", " ".repeat(NativePublicPlaces.MAX_RESPONSE_BYTES + 1), matched(extra = ""), matched().replace("37.43", "91.0"), matched().replace("127.26", "181.0"),
            matched().replace("Asia/Seoul", "Mars/Seoul"), matched().replace("Gwangju-si", "my home"),
            matched().replace("public-places-1", "unknown-revision"), matched().replace("\"language\": \"en\"", "\"language\": \"ko\""),
            matched().replace("\"inputIndex\":0", "\"inputIndex\":1"), matched().replace("04:02:00Z", "04:00:00Z"),
            matched().replace("04:02:00Z", "04:03:00Z"), matched().replace("\"country\":\"KR\"", "\"country\":\"JP\""),
            choices().replace("server_choice_1", "server_choice_0"), choices().replace("\"inputIndex\":0", "\"inputIndex\":1"),
        )
        for (response in invalidBodies) {
            var exchanges = 0
            val client = NativePublicPlaces(origin, { grant() }, NativePlacesTransport { _, _, _ ->
                exchanges++
                response
            }, { true }, { now }, savedLabels = { emptyList() })
            val rejected = engine(client).read(request)
            assertEquals("needs_location", rejected.status, response)
            assertTrue(rejected.sites.isEmpty() && rejected.choices.isEmpty(), response)
            assertEquals(1, exchanges, response)
        }
    }

    @Test
    fun authorizationMustStillBeFreshWhenTheResponseArrives() = runTest {
        var at = now
        val client = NativePublicPlaces(origin, { grant(expiry = now.plusSeconds(1)) }, NativePlacesTransport { _, _, _ ->
            at = now.plusSeconds(1)
            matched()
        }, { true }, { at }, savedLabels = { emptyList() })
        assertEquals("needs_location", engine(client).read(request).status)
    }

    private fun grant(
        audience: String = origin,
        caller: String = "test-caller",
        flow: String = "test-flow",
        issued: Instant = now.minusSeconds(1),
        expiry: Instant = now.plusSeconds(180),
        bearer: String = "synthetic-bearer",
    ) = VerifiedNativePlaceGrant(bearer, audience, caller, flow, issued, expiry)

    private fun engine(
        client: NativePublicPlaces,
        reader: AssistantReader = AssistantReader { _, _, _, _, _ -> error("A location lookup must not read weather") },
        catalog: AssistantCatalog = AssistantCatalog("[]"),
    ) = AssistantEngine(reader, clock = { now }, catalog = catalog, nativePlaces = client)

    private fun choices(): String {
        val rows = native.rows("choices").mapIndexed { index, choice ->
            JsonObject(choice + ("ref" to JsonPrimitive("server_choice_$index")) +
                ("expiresAt" to JsonPrimitive("2026-04-15T04:02:00Z")) +
                ("inputIndex" to JsonPrimitive(0)))
        }.joinToString(",")
        return """{"result": {"contractVersion":"1.0","policyVersion":"public-places-1","language":"en",
            "status":"needs_location","summary":"Choose a public place.","gaps":[{"reason":"ambiguous"}],"choices":[$rows]}}"""
    }

    private fun matched(extra: String = """, "catalogPoint": ${native.obj("catalogPoint")}""") = """{
        "result": {
            "contractVersion": "1.0", "policyVersion": "public-places-1", "language": "en",
            "summary": "Gwangju-si", "status": "ok",
            "places": [{"id":"public_site_123", "label":"Gwangju-si", "zone":"Asia/Seoul","resolution":"exact",
                        "inputIndex":0, "ref":"server_match_123", "expiresAt":"2026-04-15T04:02:00Z"}]
        }$extra
    }"""
}
