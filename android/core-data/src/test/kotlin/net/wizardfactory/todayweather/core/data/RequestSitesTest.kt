package net.wizardfactory.todayweather.core.data

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Keeps [RequestPathsTest] complete (AC3 of #2897). The main sources of the app and the core modules send HTTP
 * requests only through the transports of the clients that test runs, write server paths only in their request
 * builders, and reach other hosts only as the register's E3 through E5 (`server-routes/exceptions.json`). A new request
 * site, path, SDK or library fails here until its requests are enumerated there and it is listed here.
 */
class RequestSitesTest {
    private val modules = listOf("app", "core-data", "core-storage", "core-domain", "core-model", "assistant-domain")
    private val register = Json.parseToJsonElement(File(javaClass.getResource("/server-routes/exceptions.json")!!.toURI()).readText())
        .jsonObject["exceptions"]!!.jsonArray.map { it.jsonObject }

    /** Production Kotlin and Java sources, including the optional AppFunctions source set. */
    private val sources: Map<String, String> = (modules.map { "$it/src/main" } + "app/src/assistant").flatMap { root ->
        val android = File("..")
        android.resolve(root).walk().filter { it.isFile && it.extension in setOf("kt", "java") }.map { file ->
            file.relativeTo(android).invariantSeparatorsPath to
                file.readLines().filterNot { line -> line.trimStart().let { it.startsWith("//") || it.startsWith("*") || it.startsWith("/*") } }
                    .joinToString("\n")
        }.toList()
    }.toMap()

    /** The sources where [pattern] occurs in code. */
    private fun filesMatching(pattern: Regex) =
        sources.filterValues { pattern.containsMatchIn(it.replace(STRING, "\"\"")) }.keys.sorted()

    private fun entry(id: String) = register.single { it.text("id") == id }

    @Test
    fun httpRequestsGoThroughTheKnownTransports() {
        assertEquals(
            listOf(
                ASSISTANT_PLACES_HTTPS,
                "app/src/main/java/net/wizardfactory/todayweather/ui/forecast/PhotoLoader.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/Http.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/PushTransport.kt",
            ),
            filesMatching(NETWORK),
            "the sources using a network API",
        )
        val independent = listOf("E3", "E5").flatMap { id -> entry(id)["sites"]!!.jsonArray.map { it.jsonPrimitive.content } }
        assertEquals(independent.sorted(), filesMatching(NETWORK).filter { it.startsWith("app/") },
            "E3 and E5: the only direct app network sites")
        assertEquals(
            listOf(
                ANDROID_ASSISTANT,
                "app/src/main/java/net/wizardfactory/todayweather/TodayWeatherApp.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/GeocodeClient.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/Http.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/NationSource.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/PushSync.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/PushTransport.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/WeatherPhotoFeed.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/WeatherRepository.kt",
            ),
            filesMatching(TRANSPORTS),
            "the sources using the transports: the clients RequestPathsTest runs, and the app's wiring",
        )
    }

    @Test
    fun assistantWeatherUsesTheExistingCoordinateGet() {
        val call = Regex("""\bWeatherRequests\.url\(""")
        assertEquals(listOf(ANDROID_ASSISTANT),
            filesMatching(call).filter { it.startsWith("app/src/assistant/") || it.startsWith("assistant-domain/") })
        val assistant = sources.getValue(ANDROID_ASSISTANT)
        assertEquals(1, call.findAll(assistant).count())
        assertTrue("Place(false, false, location = point)" in assistant)
        assertTrue("transport.getOnce(url," in assistant)
    }

    @Test
    fun onlyTheRegisteredPublicResolverUsesTheAssistantPost() {
        val resolver = entry("E5")
        val path = "/v1/places/resolve"
        assertEquals("POST {approved HTTPS origin}$path", resolver.text("request"))
        assertEquals("RequestSitesTest", resolver.text("observedBy"))
        assertEquals(listOf(ASSISTANT_PLACES_HTTPS), resolver["sites"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(PLACES_REQUEST_BUILDER, resolver.text("builder"))
        val match = resolver["match"]!!.jsonObject
        assertEquals("POST", match.text("method"))
        assertEquals("^$path$", match.text("path"))
        val routes = sources.flatMap { (file, code) -> SERVER_PATH.findAll(code)
            .filter { it.value.contains("/v1/places") }.map { file to it.value }.toList() }
        val endpoint = "${'$'}origin$path"
        val argument = "\"$endpoint\""
        assertEquals(listOf(PLACES_REQUEST_BUILDER to argument), routes)
        val builder = sources.getValue(PLACES_REQUEST_BUILDER)
        assertTrue("transport.post($argument, grant.bearer, body.toString())" in builder)
        val transport = sources.getValue(ASSISTANT_PLACES_HTTPS)
        val post = Regex("""\.post\(""")
        assertEquals(listOf(ASSISTANT_PLACES_HTTPS, PLACES_REQUEST_BUILDER), filesMatching(post)
            .filter { it.startsWith("app/src/assistant/") || it.startsWith("assistant-domain/") })
        assertEquals(1, post.findAll(builder).count())
        assertEquals(1, post.findAll(transport).count())
        assertTrue(".url(endpoint)" in transport)
        assertTrue(".header(\"Authorization\", \"Bearer ${'$'}bearer\")" in transport)
        assertTrue(".followRedirects(false)" in transport)
        assertTrue(".followSslRedirects(false)" in transport)
    }

    @Test
    fun serverPathsAreWrittenOnlyInTheRequestBuilders() {
        assertEquals(
            listOf(
                PLACES_REQUEST_BUILDER,
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/GeocodeClient.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/NationSource.kt",
                "core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/WeatherRequests.kt",
                "core-storage/src/main/kotlin/net/wizardfactory/todayweather/core/storage/PushRegistration.kt",
            ),
            sources.filter { (path, code) -> hasServerPath(path, code) }.keys.sorted(),
        )
    }

    @Test
    fun onlyExactWarningPortalsAreExemptFromTheServerPathGuard() {
        for (portal in WARNING_PORTAL_LITERALS) assertFalse(hasServerPath(REGIONAL_PROFILE, portal), portal)

        val portal = WARNING_PORTAL_LITERALS.first()
        assertTrue(hasServerPath(REGIONAL_PROFILE, "$portal\n\"/weather/v000903/coord/0,0\""))
        assertTrue(hasServerPath(REGIONAL_PROFILE, "\"https://api.todayweather.ai/geocode/v000903/coord/0,0\""))
        assertTrue(hasServerPath(REGIONAL_PROFILE, "\"/push/registration\""))
        assertTrue(hasServerPath("core-domain/Other.kt", portal))
    }

    private fun hasServerPath(path: String, code: String): Boolean =
        SERVER_PATH.findAll(code).any { match ->
            path != REGIONAL_PROFILE || match.value !in WARNING_PORTAL_LITERALS
        }

    @Test
    fun sdksAreUsedWhereTheRegisterSays() {
        assertEquals(
            entry("E4")["sites"]!!.jsonArray.map { it.jsonPrimitive.content },
            filesMatching(SDK),
            "the sources using an E4 SDK",
        )
    }

    /** Every library of the main code is reviewed: it sends no request, it is OkHttp (the transports), or it is an E4 SDK. */
    @Test
    fun everyLibraryIsReviewed() {
        val catalog = File("../gradle/libs.versions.toml").readLines().mapNotNull { CATALOG.find(it) }
            .associate { it.groupValues[1].replace('-', '.').replace('_', '.') to it.groupValues[2] }
        val libraries = modules.flatMap { module ->
            File("../$module/build.gradle.kts").readLines().mapNotNull { line ->
                val dependency = DEPENDENCY.find(line) ?: KSP_DEPENDENCY.find(line) ?: return@mapNotNull null
                val notation = dependency.groupValues[1]
                when {
                    notation.startsWith("project(") -> null
                    else -> LIBRARY.find(notation)?.let { catalog[it.groupValues[1]] ?: error("$module: ${it.groupValues[1]} is not in the catalog") }
                        ?: COORDINATE.find(notation)?.let { "${it.groupValues[1]}:${it.groupValues[2]}" }
                        ?: error("$module: cannot read the dependency $notation")
                }
            }
        }.toSortedSet()
        val sdks = entry("E4")["sdks"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals((NO_REQUESTS.keys + "com.squareup.okhttp3:okhttp" + sdks).toSortedSet(), libraries)
    }

    private fun JsonObject.text(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    private companion object {
        const val ANDROID_ASSISTANT = "app/src/assistant/kotlin/net/wizardfactory/todayweather/assistant/AndroidAssistant.kt"
        const val ASSISTANT_PLACES_HTTPS = "app/src/assistant/kotlin/net/wizardfactory/todayweather/assistant/NativePlacesHttpsTransport.kt"
        const val PLACES_REQUEST_BUILDER =
            "assistant-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/assistant/NativePublicPlaces.kt"

        /** APIs that can send a request: OkHttp, `java.net` and `javax.net` connections, WebView, DownloadManager, other HTTP libraries. */
        val NETWORK = Regex(
            """\b(?:okhttp3\.|java\.net\.(?!URLEncoder\b|URLDecoder\b|URI\b)|javax\.net\.|android\.net\.http\.|android\.webkit\.WebView\b|""" +
                """android\.app\.DownloadManager\b|retrofit2\.|io\.ktor\.|com\.android\.volley\.|coil3?\.|com\.bumptech\.glide\.|com\.squareup\.picasso\.)""",
        )

        /** The transports of [RequestPathsTest]'s clients. */
        val TRANSPORTS = Regex("""\b(?:OkHttpGet|HttpGet|HttpPushTransport|PushTransport|firstSettled)\b""")

        /** A server path or the API version written in a string. */
        val SERVER_PATH = Regex(""""[^"\n]*(?:v0\d{5}|VERSION\}|/(?:weather|geocode|kma|nation|push|v1/places)\b)[^"\n]*"""")

        // User-facing official warning portals can contain a server-like path or host label.
        // Match the exact literal in the catalog so new request sites in that file still trigger the guard.
        const val REGIONAL_PROFILE =
            "core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/RegionalProfile.kt"
        val WARNING_PORTAL_LITERALS = setOf(
            "\"https://www.weather.go.kr/w/weather/warning.do\"",
            "\"https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings\"",
            "\"https://weather.gc.ca/?layers=alert\"",
            "\"https://www.bom.gov.au/weather-and-climate/warnings-and-alerts\"",
        )

        /** The SDKs of E4. */
        val SDK = Regex("""\bcom\.google\.(?:firebase|android\.gms|android\.libraries\.places|android\.play|android\.ump)\.""")

        val STRING = Regex(""""(?:[^"\\\n]|\\.)*"""")

        val CATALOG = Regex("""^([A-Za-z0-9_-]+)\s*=\s*\{\s*module\s*=\s*"([^"]+)"""")
        val DEPENDENCY = Regex("""^\s*(?:implementation|api|runtimeOnly|compileOnly|coreLibraryDesugaring|debugImplementation|releaseImplementation)\((.*)\)\s*$""")
        val KSP_DEPENDENCY = Regex("""^\s*add\("ksp",\s*(.*)\)\s*$""")
        val LIBRARY = Regex("""^(?:platform\()?libs\.([A-Za-z0-9.]+)\)?$""")
        val COORDINATE = Regex(""""([^":]+):([^":]+)(?::[^"]*)?"""")

        /** The libraries that send no request themselves, with what they are for. */
        val NO_REQUESTS = mapOf(
            "androidx.activity:activity-compose" to "the activity's Compose content",
            "androidx.appfunctions:appfunctions" to "Android AppSearch indexing and platform IPC",
            "androidx.appfunctions:appfunctions-compiler" to "build-time KSP inventory and IPC binding generation",
            "androidx.compose.material3:material3" to "UI",
            "androidx.compose.ui:ui" to "UI",
            "androidx.compose.ui:ui-test-manifest" to "the Compose test activity of debug builds",
            "androidx.compose.ui:ui-tooling-preview" to "previews",
            "androidx.compose:compose-bom" to "versions",
            "androidx.core:core-splashscreen" to "the splash screen",
            "androidx.datastore:datastore" to "the saved state",
            "androidx.glance:glance-appwidget" to "rendering cached widget content through Android RemoteViews",
            "androidx.profileinstaller:profileinstaller" to "writing the packaged baseline profile for ART on the device (#3224)",
            "androidx.work:work-runtime" to "background work",
            "com.android.tools:desugar_jdk_libs" to "Java APIs on old Android versions",
            "org.jetbrains.kotlinx:kotlinx-coroutines-android" to "coroutines",
            "org.jetbrains.kotlinx:kotlinx-coroutines-play-services" to "coroutine adapters for the SDKs' tasks",
            "org.jetbrains.kotlinx:kotlinx-serialization-json" to "JSON",
        )
    }
}
