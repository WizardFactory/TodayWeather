package net.wizardfactory.todayweather.core.data

import java.io.File
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import net.wizardfactory.todayweather.core.domain.forecast.RankedForecast
import net.wizardfactory.todayweather.core.domain.WeatherConverter
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings

/** A place's weather fields as `updateCity` keeps them (`currentWeather`, `timeChart`, `dayChart`, …) and when they came. */
data class WeatherEntry(
    val weather: JsonObject, val loadedAt: Long, val temperatureUnit: String? = null,
    /** Original coordinate/address of a current-position request. Absent in older cache files. */
    val currentLocationKey: String? = null,
    val timeZoneId: String? = null,
    val coordinateAirForecastAvailable: Boolean = false,
    val coordinatePollenForecastAvailable: Boolean = false,
    val summaryRequest: String? = null,
    val responseCountry: String? = null,
    val responseLocation: Location? = null,
    val warningLocation: Location? = null,
    val windSpeedUnit: String? = null,
    val precipitationUnit: String? = null,
    /** Exact response fields for regional UI. Legacy rendering still uses the merged weather. */
    val liveWeather: JsonObject? = null,
    val selectionEvidence: ForecastWireEvidence? = null,
    val preciseHours: List<JsonObject> = emptyList(),
)

/** An optional short-lived server1 response. Keep it out of the place weather cache. */
data class CoordinateAirForecast(
    val source: String,
    val attribution: String,
    val validUntilMillis: Long,
    val timeZoneId: String?,
    val rows: JsonArray,
    val selectionPayload: JsonObject? = null,
)

/** Daily pollen forecast rows (`google` UTC dates or `cams_europe` local civil dates). */
data class CoordinatePollenForecast(
    val attribution: String,
    val region: String,
    val days: JsonArray,
    val validUntilMillis: Long,
    val source: String = "google",
    val timeZone: String? = null,
    val unit: String? = null,
    val aggregation: String? = null,
    val referenceTime: String? = null,
    val selectionPayload: JsonObject? = null,
)

sealed interface LoadResult {
    /** The response applied to the place that requested it; [place] carries what the response changed in it. */
    data class Loaded(val key: String, val entry: WeatherEntry, val place: Place) : LoadResult

    /** Loaded less than ten minutes ago in this process (`canLoadCity`), or disabled. */
    data object Skipped : LoadResult

    /** A later request for the same place was sent; its answer counts. */
    data object Superseded : LoadResult

    /**
     * No weather: the place has neither coordinates nor address, the request failed, or the body did not convert.
     * [network]: the request failed (an error with a status for `updateWeatherData`). [unconvertible]: the body was JSON
     * that `convertWeatherData` could not convert, which the start page reports as an existing place.
     */
    data class Failed(val error: Throwable?, val network: Boolean = false, val unconvertible: Boolean = false) : LoadResult
}

/**
 * The weather of the saved places (#2887): the requests of `getWeatherByGeoInfo`, the response conversion and the
 * city updates of `WeatherInfo`. A response applies to the place that requested it, whichever place is selected when
 * it arrives (the A01 fix): entries are keyed by the place ([key]) and only the latest request of a key applies; an
 * answer to an older request, a failure included, is [LoadResult.Superseded], and answers are stored one at a time.
 * The rest is the Cordova behavior: fields a response leaves out keep their old value (A02), the ten-minute gate
 * lives in memory only, and a failure keeps what was there. Entries are cached in [cacheDir] as Cordova saved the
 * weather with the city, so a cold start shows them while it loads.
 */
class WeatherRepository(
    private val baseUrl: String,
    private val cacheDir: File?,
    private val http: HttpGet = OkHttpGet(WeatherRequests.TIMEOUT_MS),
    private val clock: () -> Long = System::currentTimeMillis,
    /** Where the file cache is read and written. */
    private val io: CoroutineDispatcher = Dispatchers.IO,
    /** Where JSON responses are parsed and converted. */
    private val compute: CoroutineDispatcher = Dispatchers.Default,
    /** `weather_fetch`, as `getWeatherByGeoInfo` reports each foreground request (`loadFromWidget` does not emit it). */
    private val telemetry: Telemetry = Telemetry.NONE,
    /** Whether the device reports an active internet-capable network; avoids retrying fast I/O errors while offline (#3405). */
    private val isOnline: () -> Boolean = { true },
) {
    private val entries = MutableStateFlow<Map<String, WeatherEntry>>(emptyMap())
    private val running = MutableStateFlow<Set<String>>(emptySet())
    private data class RequestSettings(val units: UnitSettings, val language: String)
    private data class RequestAttempt(val id: Long, val settings: RequestSettings)
    private data class LoadStamp(val time: Long, val settings: RequestSettings, val locations: Set<String>)

    private val loadStamps = HashMap<String, LoadStamp>()
    private val latestRequest = HashMap<String, RequestAttempt>()
    private val latestLocationRequest = HashMap<String, RequestAttempt>()
    // Widget duplicate suppression covers each request until its parse and cache work have also ended.
    private val activeRequestLocations = HashMap<Long, Set<String>>()
    private var requests = 0L
    private val commits = Mutex()

    /** Entries by place key, as loaded or read from the cache in this process. */
    val weather: StateFlow<Map<String, WeatherEntry>> = entries.asStateFlow()

    /** Keys of the places awaiting HTTP (the title's spinner). */
    val loading: StateFlow<Set<String>> = running.asStateFlow()

    enum class PresentationLoad { UNDECIDED, RUNNING, PUBLISHED, FAILED, NO_ATTEMPT }

    private data class PresentationTarget(val place: String, val location: String, val settings: RequestSettings)
    private val settledPresentation = mutableMapOf<PresentationTarget, PresentationLoad>()
    private val pendingPresentation = mutableMapOf<PresentationTarget, Long>()
    private val presentationRevision = MutableStateFlow(0L)
    val presentationChanges: StateFlow<Long> = presentationRevision.asStateFlow()

    fun presentationLoad(place: Place, units: UnitSettings, language: String): PresentationLoad = synchronized(this) {
        val target = PresentationTarget(key(place), locationKey(place), RequestSettings(units, language))
        val settled = settledPresentation[target]
        when {
            settled == PresentationLoad.FAILED -> PresentationLoad.FAILED
            target in pendingPresentation -> PresentationLoad.RUNNING
            else -> settled ?: PresentationLoad.UNDECIDED
        }
    }

    internal fun noPresentationAttempt(place: Place, units: UnitSettings, languages: List<String>) = synchronized(this) {
        val target = PresentationTarget(key(place), locationKey(place), RequestSettings(units, WeatherRequests.acceptLanguage(languages)))
        if (target !in pendingPresentation && settledPresentation.putIfAbsent(target, PresentationLoad.NO_ATTEMPT) == null) {
            presentationRevision.update { it + 1 }
        }
    }

    /**
     * The ten-minute gate applies to the place's most recent load in the same language and units.
     * A foreground return to a fresh cached result also retires a request for the previous settings.
     */
    fun canLoad(place: Place, units: UnitSettings, languages: List<String>): Boolean =
        canLoad(place, RequestSettings(units, WeatherRequests.acceptLanguage(languages)), foreground = true)

    private fun canLoad(place: Place, settings: RequestSettings, foreground: Boolean): Boolean {
        if (place.disable) return false
        val key = key(place)
        val location = locationKey(place)
        return synchronized(this) {
            val cached = freshStamp(key, location, settings)
            if (foreground) {
                if (latestRequest[key]?.let { it.settings != settings } == true) {
                    latestRequest.remove(key)
                    running.update { it - key }
                }
                // A cache hit owns both the requested and server-resolved locations of the selected response.
                for (alias in cached?.locations ?: setOf(location)) {
                    if (latestLocationRequest[alias]?.let { it.settings != settings } == true) {
                        latestLocationRequest[alias] = RequestAttempt(++requests, settings)
                    }
                }
            }
            cached == null
        }
    }

    /** The caller holds the repository monitor. The stamp and its selected entry must describe the same request. */
    private fun freshStamp(key: String, location: String, settings: RequestSettings): LoadStamp? {
        val loaded = loadStamps[key] ?: return null
        val now = clock()
        if (loaded.settings != settings || location !in loaded.locations || now - loaded.time > GATE_MS) return null
        if (entries.value[key]?.summaryRequest == null) return loaded
        val kst = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("Asia/Seoul"), java.util.Locale.US)
        kst.timeInMillis = loaded.time
        val day = kst.get(java.util.Calendar.DAY_OF_YEAR)
        kst.timeInMillis = now
        return loaded.takeIf { day == kst.get(java.util.Calendar.DAY_OF_YEAR) }
    }

    /** Complete a foreground cache hit by publishing to the aliases proven by that response. */
    internal suspend fun selectCached(place: Place, units: UnitSettings, languages: List<String>) =
        selectCached(place, RequestSettings(units, WeatherRequests.acceptLanguage(languages)))

    private suspend fun selectCached(place: Place, settings: RequestSettings) {
        if (place.disable) return
        val key = key(place)
        val location = locationKey(place)
        commits.withLock {
            val (keys, entry) = synchronized(this) {
                val stamp = freshStamp(key, location, settings) ?: return
                val entry = entries.value[key] ?: return
                // Leave a newer incompatible request alone if it began while we waited for the commit lock.
                if (stamp.locations.any { latestLocationRequest[it]?.let { it.settings != settings } == true }) return
                val (keys, selected) = publicationAliases(key, stamp.locations, entry, shareCurrent = true)
                if (keys.all { loadStamps[it] === stamp }) return
                keys.forEach { loadStamps[it] = stamp }
                entries.update { it + keys.associateWith { selected } }
                keys to selected
            }
            writeAliases(keys, entry)
        }
    }

    /** The caller holds the repository monitor. Share only a proven current-position alias. */
    private fun publicationAliases(
        key: String, locations: Set<String>, entry: WeatherEntry, shareCurrent: Boolean,
    ): Pair<Set<String>, WeatherEntry> {
        val keys = locations + key
        if (!shareCurrent || key == "current") return keys to entry
        val currentLocation = entries.value["current"]?.currentLocationKey
        val matchingLocation = currentLocation != null &&
            (currentLocation in locations || loadStamps["current"]?.locations?.any { it in locations } == true)
        val moving = activeRequestLocations.values.any { active -> "current" in active && active.none { it in locations } }
        return if (matchingLocation && !moving) {
            (keys + "current") to entry.copy(currentLocationKey = currentLocation)
        } else {
            keys to entry
        }
    }

    /** `reloadCity`: the next gated load of [place] runs. */
    fun invalidate(place: Place) {
        synchronized(this) { loadStamps.remove(key(place)) }
    }

    /** Every place's next gated load runs (S08 changes reset `loadTime` of every city). */
    fun invalidateAll() = synchronized(this) { loadStamps.clear() }

    /** The weather [place] has: from this process, else from the cache. */
    suspend fun cached(place: Place): WeatherEntry? = cached(key(place))

    /** A current-position and a pinned widget at the same request coordinates can show either response. */
    suspend fun cachedForWidget(place: Place): WeatherEntry? {
        val location = locationKey(place)
        val saved = cached(location)
        val current = cached("current")?.takeIf {
            it.currentLocationKey == location || (place.currentPosition && it.currentLocationKey == null)
        }
        return if (saved == null || (current != null && current.loadedAt > saved.loadedAt)) current else saved
    }

    private suspend fun cached(key: String): WeatherEntry? {
        entries.value[key]?.let { return it }
        val entry = readCache(key) ?: return null
        entries.update { if (key in it) it else it + (key to entry) }
        return entries.value[key]
    }

    /**
     * Loads [place] unless the gate stops it ([force] bypasses the gate, as a tab tap, the retry button and the timer
     * do). [languages] are the app's language tags for `Accept-Language`.
     */
    suspend fun load(place: Place, units: UnitSettings, languages: List<String>, force: Boolean): LoadResult =
        load(place, units, languages, force, reserveWidgetAttempt = null)

    /** Reserve the widget budget only after excluding invalid input and requests already in flight. */
    suspend fun loadFromWidget(place: Place, units: UnitSettings, languages: List<String>, reserveAttempt: () -> Boolean): LoadResult =
        load(place, units, languages, force = false, reserveWidgetAttempt = reserveAttempt)

    private suspend fun load(
        place: Place, units: UnitSettings, languages: List<String>, force: Boolean, reserveWidgetAttempt: (() -> Boolean)?,
    ): LoadResult {
        val settings = RequestSettings(units, WeatherRequests.acceptLanguage(languages))
        val target = PresentationTarget(key(place), locationKey(place), settings)
        // Widget admission only checks the cache until the duplicate and budget checks allow it to start.
        if (place.disable) return LoadResult.Skipped
        val foreground = reserveWidgetAttempt == null
        if (!force && !canLoad(place, settings, foreground)) {
            if (foreground) {
                noPresentationAttempt(place, units, languages)
                selectCached(place, settings)
            }
            return LoadResult.Skipped
        }
        val started = clock()
        val url = WeatherRequests.url(baseUrl, place, units) ?: run {
            if (foreground) {
                fetched("invalid_input", started)
                synchronized(this) {
                    settledPresentation[target] = PresentationLoad.FAILED
                    presentationRevision.update { it + 1 }
                }
            }
            return LoadResult.Failed(IllegalArgumentException("no location or address"))
        }
        val key = key(place)
        val location = locationKey(place)
        val generationBefore = if (reserveWidgetAttempt != null) {
            val snapshot = synchronized(this) {
                if (hasActiveRequest(key, location)) return LoadResult.Skipped
                latestRequest[key] to latestLocationRequest[location]
            }
            if (!reserveWidgetAttempt()) return LoadResult.Skipped
            snapshot
        } else {
            null
        }
        val request = synchronized(this) {
            if (reserveWidgetAttempt != null) {
                val (placeBefore, locationBefore) = generationBefore!!
                if (hasActiveRequest(key, location) ||
                    latestRequest[key] != placeBefore || latestLocationRequest[location] != locationBefore
                ) {
                    return LoadResult.Skipped
                }
            }
            (++requests).also {
                val attempt = RequestAttempt(it, settings)
                latestRequest[key] = attempt
                latestLocationRequest[location] = attempt
                activeRequestLocations[it] = setOf(key, location)
                running.update { it + key }
                if (foreground) {
                    pendingPresentation[target] = it
                    presentationRevision.update { revision -> revision + 1 }
                }
            }
        }
        return try {
            val headers = mapOf("Accept-Language" to settings.language)
            val body = try {
                if (reserveWidgetAttempt != null) {
                    firstSettled(1, 0) { http.getOnce(url, headers) }
                } else {
                    firstSettled(
                        attempts = WeatherPhotoFeed.ATTEMPTS,
                        gapMs = WeatherPhotoFeed.ATTEMPT_GAP_MS,
                        retryDelayMs = TRANSIENT_RETRY_DELAY_MS,
                        maxTransientRetries = MAX_TRANSIENT_RETRIES,
                        shouldRetry = { isTransientIoFailure(it) && isOnline() },
                    ) { http.get(url, headers) }
                }
            } finally {
                synchronized(this) {
                    if (latestRequest[key]?.id == request) running.update { it - key }
                }
            }
            // `$http` parses the body as `JSON.parse` does (the server answers with a JSON content type) and rejects it when it
            // cannot.
            val parsed = body.mapCatching { withContext(compute) { NationSource.strictJson(it) } }
                .onFailure { if (it is CancellationException) throw it }
            if (reserveWidgetAttempt == null) fetched(if (parsed.isFailure) "network_error" else "success", started)
            // An answer to a request a later one replaced counts for nothing, a failure included.
            if (!latest(key, location, request)) return LoadResult.Superseded
            val converted = parsed.mapCatching { withContext(compute) { WeatherConverter.convert(it) } }
                .onFailure { if (it is CancellationException) throw it }
            if (!latest(key, location, request)) return LoadResult.Superseded
            val city = converted.getOrNull() ?: run {
                synchronized(this) {
                    if (foreground && ownsRequest(key, location, request)) {
                        settledPresentation[target] = PresentationLoad.FAILED
                        presentationRevision.update { it + 1 }
                    }
                }
                return LoadResult.Failed(converted.exceptionOrNull() ?: body.exceptionOrNull(), network = body.isFailure,
                    unconvertible = parsed.isSuccess)
            }
            // One answer at a time is stored, and only while it is the latest of its place, so a slower write of an
            // older answer cannot follow a newer one in memory or in the cache.
            commits.withLock {
                if (!latest(key, location, request)) return@withLock LoadResult.Superseded
                val previous = cached(place)
                val response = parsed.getOrNull() as? JsonObject
                val responseUnits = response?.get("units") as? JsonObject
                val temperatureUnit = (responseUnits?.get("temperatureUnit") as? JsonPrimitive)?.contentOrNull ?: units.temperatureUnit
                val updated = updatePlace(place, city)
                val country = city.text("country") ?: place.country ?: "KR"
                val marked = country == "KR" && city.text("source") == "KMA" &&
                    (city["currentWeather"] as? JsonObject)?.let(::hasRequestSummary) == true
                val entry = WeatherEntry(merge(previous?.weather, city), clock(), temperatureUnit.takeIf { it == "C" || it == "F" },
                    currentLocationKey = location.takeIf { place.currentPosition }, timeZoneId = when (response?.text("source")) {
                        "KMA" -> "Asia/Seoul"
                        else -> knownZone((response?.get("timezone") as? JsonObject)?.text("timezoneId"))
                    },
                    // The session saves the response's normalized location for subsequent cache reads.
                    summaryRequest = if (marked) summaryRequest(updated, units, languages) else null,
                    coordinateAirForecastAvailable = (response?.get("airForecastAvailable") as? JsonPrimitive)?.booleanOrNull == true,
                    coordinatePollenForecastAvailable = (response?.get("pollenForecastAvailable") as? JsonPrimitive)?.booleanOrNull == true,
                    responseCountry = "KR".takeIf { response?.text("source") == "KMA" }
                        ?: city.text("country") ?: place.country.takeUnless { place.currentPosition },
                    responseLocation = updated.location,
                    warningLocation = (response?.get("warningLocation") as? JsonObject)?.let { point ->
                        val lat = (point["lat"] as? JsonPrimitive)?.doubleOrNull
                        val lon = ((point["lon"] ?: point["long"]) as? JsonPrimitive)?.doubleOrNull
                        if (lat != null && lat in -90.0..90.0 && lon != null && lon in -180.0..180.0) Location(lat, lon) else null
                    },
                    windSpeedUnit = responseUnits?.text("windSpeedUnit") ?: units.windSpeedUnit,
                    precipitationUnit = responseUnits?.text("precipitationUnit") ?: units.precipitationUnit,
                    liveWeather = city,
                    selectionEvidence = response?.let { ForecastWireEvidence(it, request.toString(), key(updated), units.airUnit,
                        settings.language, version = WeatherRequests.VERSION) },
                    preciseHours = if (country == "KR") (response?.get("shortest") as? JsonArray)
                        ?.filterIsInstance<JsonObject>().orEmpty() else emptyList(),
                )
                val newKey = key(updated)
                val resolvedLocation = locationKey(updated)
                val locations = setOf(location, resolvedLocation)
                val (cacheKeys, published) = synchronized(this) {
                    // Recheck the place and both coordinate identities immediately before publishing.
                    val resolvedRequest = latestLocationRequest[resolvedLocation]
                    if (!ownsRequest(key, location, request) || (resolvedRequest != null && resolvedRequest.id > request)) {
                        return@withLock LoadResult.Superseded
                    }
                    // A widget using older settings may update its own slot without replacing the foreground cache.
                    val shareCurrent = foreground || loadStamps["current"]?.settings == settings
                    val (aliases, published) = publicationAliases(key, locations, entry, shareCurrent)
                    val cacheKeys = aliases + newKey
                    activeRequestLocations[request] = cacheKeys
                    latestLocationRequest[resolvedLocation] = latestLocationRequest.getValue(location)
                    val stamp = LoadStamp(entry.loadedAt, settings, locations)
                    cacheKeys.forEach { loadStamps[it] = stamp }
                    val widgetRecoversTarget = !foreground && settledPresentation[target] == PresentationLoad.FAILED &&
                        key == newKey && location == resolvedLocation && entry.selectionEvidence?.placeId == target.place
                    if (widgetRecoversTarget) settledPresentation[target] = PresentationLoad.PUBLISHED
                    if (foreground) {
                        settledPresentation[target] = PresentationLoad.PUBLISHED
                        settledPresentation[PresentationTarget(newKey, resolvedLocation, settings)] = PresentationLoad.PUBLISHED
                        pendingPresentation.remove(target, request)
                    }
                    entries.update { it + cacheKeys.associateWith { published } }
                    if (foreground || widgetRecoversTarget) presentationRevision.update { it + 1 }
                    cacheKeys to published
                }
                writeAliases(cacheKeys, published)
                currentCoroutineContext().ensureActive()
                LoadResult.Loaded(key, published, updated)
            }
        } finally {
            synchronized(this) {
                activeRequestLocations.remove(request)
                if (pendingPresentation.remove(target, request)) {
                    settledPresentation.putIfAbsent(target, PresentationLoad.NO_ATTEMPT)
                    presentationRevision.update { it + 1 }
                }
            }
        }
    }

    /** Load at the same coordinates as the displayed live weather, with one bounded request. */
    suspend fun coordinateAirForecast(loaded: LoadResult.Loaded, languages: List<String>): CoordinateAirForecast? {
        if (!loaded.entry.coordinateAirForecastAvailable) return null
        val json = readCoordinateForecast(loaded.place, "air-forecast", languages) ?: return null
        val source = json.text("source")?.takeIf { it == "google" || it == "openweather" } ?: return null
        val attribution = json.text("attribution")?.takeIf(String::isNotBlank) ?: return null
        val parser = forecastTimeParser()
        val retrievedAt = parser.forecastTime(json.text("retrievedAt")) ?: return null
        val now = clock()
        if (now - retrievedAt !in -60_000L until 3_600_000L) return null
        val received = json["rows"] as? JsonArray ?: return null
        val futureRows = received.filter { row ->
            val at = (row as? JsonObject)?.text("at")
            (parser.forecastTime(at) ?: Long.MIN_VALUE) > now
        }
        if (futureRows.isEmpty()) return null
        return CoordinateAirForecast(source, attribution, retrievedAt + 3_600_000L, loaded.entry.timeZoneId, JsonArray(futureRows), selectionPayload = json)
    }

    suspend fun coordinatePollenForecast(loaded: LoadResult.Loaded, languages: List<String>): CoordinatePollenForecast? {
        if (!loaded.entry.coordinatePollenForecastAvailable) return null
        val json = readCoordinateForecast(loaded.place, "pollen-forecast", languages) ?: return null
        val source = json.text("source") ?: return null
        val attribution = json.text("attribution")?.takeIf(String::isNotBlank) ?: return null
        val region = json.text("region")?.takeIf { it.matches(Regex("[A-Z]{2}")) } ?: return null
        val days = (json["days"] as? JsonArray)?.takeIf { it.isNotEmpty() } ?: return null
        val parser = forecastTimeParser()
        val retrievedAt = parser.forecastTime(json.text("retrievedAt")) ?: return null
        if (clock() - retrievedAt !in -60_000L until 86_400_000L) return null
        val isoDate = Regex("^\\d{4}-\\d{2}-\\d{2}$")
        return when (source) {
            "google" -> {
                val ok = days.all { elem ->
                    (elem as? JsonObject)?.text("dateUtc")?.matches(isoDate) == true
                }
                if (!ok) return null
                CoordinatePollenForecast(attribution, region, days, retrievedAt + 86_400_000L, source = source, selectionPayload = json)
            }
            "cams_europe" -> {
                val responseTimeZone = json.text("timeZone")?.takeIf(String::isNotBlank) ?: return null
                val unit = json.text("unit")?.takeIf { it == "grains/m3" } ?: return null
                val aggregation = json.text("aggregation")?.takeIf { it == "daily-max" } ?: return null
                val referenceTime = json.text("referenceTime") ?: return null
                val basicParser = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT).apply {
                    this.timeZone = TimeZone.getTimeZone("UTC")
                    isLenient = false
                }
                if ((parser.forecastTime(referenceTime) ?: basicParser.forecastTime(referenceTime)) == null) return null
                val ok = days.all { elem ->
                    val obj = elem as? JsonObject ?: return@all false
                    val dateOk = obj.text("dateLocal")?.matches(isoDate) == true
                    val hoursPrim = obj["hours"] as? JsonPrimitive
                    val hours = hoursPrim?.takeIf { !it.isString }?.intOrNull
                    val hoursOk = hours != null && hours in 23..25 && hoursPrim.doubleOrNull == hours.toDouble()
                    dateOk && hoursOk
                }
                if (!ok) return null
                CoordinatePollenForecast(
                    attribution, region, days, retrievedAt + 86_400_000L,
                    source = source, timeZone = responseTimeZone, unit = unit, aggregation = aggregation, referenceTime = referenceTime,
                    selectionPayload = json,
                )
            }
            else -> null
        }
    }

    /** Official warning status belongs to the viewed location and is never stored in the weather cache. */
    suspend fun coordinateWarnings(place: Place, languages: List<String>, units: UnitSettings? = null): CoordinateWarnings? {
        val point = place.location ?: return null
        val json = readCoordinateForecast(place, "warnings", languages, timeoutMillis = 8000, units = units) ?: return null
        val parser = forecastTimeParser()
        return CoordinateWarnings.decode(json, point.lat, point.long) { parser.forecastTime(it) }
    }

    private suspend fun readCoordinateForecast(
        place: Place, product: String, languages: List<String>, timeoutMillis: Long = 2500, units: UnitSettings? = null,
    ): JsonObject? {
        val url = WeatherRequests.coordinateForecastUrl(baseUrl, place, product, units) ?: return null
        val headers = mapOf("Accept-Language" to WeatherRequests.acceptLanguage(languages), "Cache-Control" to "no-store")
        return try {
            withTimeoutOrNull(timeoutMillis) { NationSource.strictJson(http.getOnce(url, headers)) } as? JsonObject
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        }
    }

    private fun forecastTimeParser() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply {
        timeZone = TimeZone.getTimeZone("UTC")
        isLenient = false
    }

    private fun SimpleDateFormat.forecastTime(time: String?) =
        time?.let { runCatching { parse(it)?.time }.getOrNull() }

    private fun latest(key: String, location: String, request: Long) =
        synchronized(this) { ownsRequest(key, location, request) }

    /** The caller holds this repository's monitor. Both the place and its location must still belong to this request. */
    private fun ownsRequest(key: String, location: String, request: Long): Boolean =
        latestRequest[key]?.id == request && latestLocationRequest[location]?.id == request

    /** The caller holds this repository's monitor. The current position and its pinned widget may use different keys. */
    private fun hasActiveRequest(key: String, location: String): Boolean =
        activeRequestLocations.values.any { key in it || location in it }

    private fun fetched(outcome: String, started: Long) = telemetry.track("weather_fetch", mapOf("outcome" to outcome, "duration_ms" to clock() - started))

    private suspend fun readCache(key: String): WeatherEntry? = withContext(io) {
        val file = cacheFile(key) ?: return@withContext null
        if (!file.isFile) return@withContext null
        runCatching {
            val o = Json.parseToJsonElement(file.readText()) as JsonObject
            WeatherEntry(o["weather"] as JsonObject, (o["loadedAt"] as JsonPrimitive).content.toLong(),
                (o["temperatureUnit"] as? JsonPrimitive)?.contentOrNull, (o["currentLocationKey"] as? JsonPrimitive)?.contentOrNull,
                if ("timeZoneId" in o) knownZone(o.text("timeZoneId"))
                else "Asia/Seoul".takeIf { (o["weather"] as? JsonObject)?.text("source") == "KMA" },
                summaryRequest = o.text("summaryRequest"),
                responseCountry = o.text("responseCountry"),
                responseLocation = o["responseLocation"]?.let(::location),
                windSpeedUnit = o.text("windSpeedUnit"),
                precipitationUnit = o.text("precipitationUnit"))
        }.getOrNull()
    }

    private suspend fun writeCache(key: String, entry: WeatherEntry) = withContext(io) {
        val file = cacheFile(key) ?: return@withContext
        runCatching {
            file.parentFile?.mkdirs()
            // A file of its own, renamed over the entry: a reader sees the old entry or the new one, never half.
            val temp = File.createTempFile(file.nameWithoutExtension, ".tmp", file.parentFile)
            try {
                temp.writeText(buildJsonObject {
                    put("loadedAt", JsonPrimitive(entry.loadedAt))
                    put("weather", entry.weather)
                    entry.summaryRequest?.let { put("summaryRequest", JsonPrimitive(it)) }
                    put("timeZoneId", JsonPrimitive(entry.timeZoneId))
                    entry.currentLocationKey?.let { put("currentLocationKey", JsonPrimitive(it)) }
                    entry.temperatureUnit?.let { put("temperatureUnit", JsonPrimitive(it)) }
                    entry.responseCountry?.let { put("responseCountry", JsonPrimitive(it)) }
                    entry.responseLocation?.let { point -> put("responseLocation", buildJsonObject {
                        put("lat", JsonPrimitive(point.lat))
                        put("long", JsonPrimitive(point.long))
                    }) }
                    entry.windSpeedUnit?.let { put("windSpeedUnit", JsonPrimitive(it)) }
                    entry.precipitationUnit?.let { put("precipitationUnit", JsonPrimitive(it)) }
                }.toString())
                if (!temp.renameTo(file)) temp.delete()
            } finally {
                if (temp.exists()) temp.delete()
            }
        }
    }

    // Once memory is published, finish the paired cache writes before releasing the commit lock.
    private suspend fun writeAliases(keys: Set<String>, entry: WeatherEntry) = withContext(NonCancellable) {
        keys.forEach { writeCache(it, entry) }
    }

    private fun cacheFile(key: String): File? = cacheDir?.let { dir ->
        val name = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        File(dir, "$name.json")
    }

    companion object {
        const val GATE_MS = 10 * 60 * 1000L
        /** Backoff before retrying a fast transient non-HTTP [java.io.IOException] on foreground weather loads (#3405). */
        const val TRANSIENT_RETRY_DELAY_MS = 500L
        /** Maximum number of fast transient I/O retries within the foreground attempt budget (#3405). */
        const val MAX_TRANSIENT_RETRIES = 1

        /** The weather fields `updateCity` replaces, each only when the response's value is truthy (A02). */
        private val WEATHER_FIELDS = listOf("currentWeather", "timeTable", "timeChart", "dayTable", "dayChart", "source", "airInfo", "airInfoList")

        /** Which place a request and its entry belong to: the current position, else its coordinates, else its address. */
        fun key(place: Place): String = if (place.currentPosition) "current" else locationKey(place)

        /** Exact forecast request represented by a request-scoped summary, including the current-position coordinates. */
        fun summaryRequest(place: Place, units: UnitSettings, languages: List<String>): String? =
            WeatherRequests.url("", place, units)?.let { it + "\n" + WeatherRequests.acceptLanguage(languages) }

        /**
         * The coordinates when the request uses them ([WeatherRequests.url]: not at latitude 0 with an address), else
         * the address, so places with different requests never share a key (CODEX-3164-11).
         */
        fun locationKey(place: Place): String {
            val location = place.location
            return when {
                location != null && WeatherRequests.usesCoordinates(place) ->
                    "coord:${WeatherRequests.jsNumber(location.lat)},${WeatherRequests.jsNumber(location.long)}"
                else -> "addr:${place.address.orEmpty()}"
            }
        }

        /** `updateCity`'s weather fields: the previous ones, replaced by the converted response's truthy values. */
        fun merge(previous: JsonObject?, converted: JsonObject): JsonObject {
            val fields = LinkedHashMap<String, JsonElement>()
            previous?.forEach { (k, v) -> if (k in WEATHER_FIELDS) fields[k] = v }
            for (field in WEATHER_FIELDS) converted[field]?.takeIf(::truthy)?.let { fields[field] = it }
            // This optional dimension belongs to each response. A provider can remove it.
            (converted["hourlyDetails"] as? JsonArray)?.let { fields["hourlyDetails"] = it }
            val current = fields["currentWeather"] as? JsonObject
            if (converted["currentWeather"]?.let(::truthy) != true && current != null && hasRequestSummary(current)) {
                fields["currentWeather"] = withoutRequestSummary(current)
            }
            return JsonObject(fields)
        }

        /**
         * `updateCity`'s place fields: the current position takes the response's name, country, address and location;
         * a saved place without a usable location takes the response's (old saved cities, #1971).
         */
        fun updatePlace(place: Place, converted: JsonObject): Place {
            val location = converted["location"]?.takeIf(::truthy)?.let(::location)
            if (place.currentPosition) {
                return place.copy(
                    name = converted.text("name") ?: place.name,
                    country = converted.text("country") ?: place.country,
                    address = converted.text("address") ?: place.address,
                    location = location ?: place.location,
                )
            }
            return if (!WeatherRequests.usesCoordinates(place) && location != null && location.lat != 0.0) place.copy(location = location) else place
        }

        private val zoneIds by lazy { java.util.TimeZone.getAvailableIDs().toHashSet() }
        private fun knownZone(id: String?): String? = id?.takeIf { it in zoneIds }

        private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { truthy(it) }?.contentOrNull

        private fun location(value: JsonElement): Location? {
            val o = value as? JsonObject ?: return null
            val lat = (o["lat"] as? JsonPrimitive)?.doubleOrNull ?: return null
            val long = (o["long"] as? JsonPrimitive)?.doubleOrNull ?: return null
            return Location(lat, long)
        }

        /** JavaScript truthiness of a JSON value: not null, false, 0, NaN or "". */
        fun truthy(value: JsonElement): Boolean = when (value) {
            is JsonNull -> false
            is JsonPrimitive -> when {
                value.isString -> value.content.isNotEmpty()
                value.booleanOrNull != null -> value.booleanOrNull!!
                else -> value.doubleOrNull.let { it != null && it != 0.0 && !it.isNaN() }
            }
            else -> true
        }
    }
}

private fun hasRequestSummary(current: JsonObject): Boolean =
    "summaryForDate" in current || RankedForecast.keys.any { it in current }

private fun withoutRequestSummary(current: JsonObject): JsonObject {
    val fields = current - RankedForecast.keys
    return JsonObject(if ("summaryForDate" in current) fields - "summary" else fields)
}

/** The weather a place shows: its entry's fields with the place's own (`cities[index]` of the Cordova app). */
fun cityRecord(place: Place, entry: WeatherEntry?, summaryRequest: String? = null): JsonObject {
    val fields = LinkedHashMap<String, JsonElement>()
    entry?.weather?.forEach { (k, v) -> fields[k] = v }
    val current = fields["currentWeather"] as? JsonObject
    if (current != null && hasRequestSummary(current)) {
        if (summaryRequest != null && entry?.summaryRequest == summaryRequest &&
            fields["source"] == JsonPrimitive("KMA") &&
            (place.country == null || place.country == "KR") &&
            (fields["country"] == null || fields["country"] == JsonPrimitive("KR"))
        ) {
            fields["country"] = JsonPrimitive("KR") // A matching domestic response verifies a saved place without a country.
        } else {
            fields["currentWeather"] = withoutRequestSummary(current)
        }
    }
    place.name?.let { fields["name"] = JsonPrimitive(it) }
    place.address?.let { fields["address"] = JsonPrimitive(it) }
    place.country?.let { fields["country"] = JsonPrimitive(it) }
    place.location?.let { fields["location"] = JsonObject(mapOf("lat" to JsonPrimitive(it.lat), "long" to JsonPrimitive(it.long))) }
    fields["currentPosition"] = JsonPrimitive(place.currentPosition)
    place.photo?.let { fields["photo"] = JsonPrimitive(it) }
    return JsonObject(fields)
}
