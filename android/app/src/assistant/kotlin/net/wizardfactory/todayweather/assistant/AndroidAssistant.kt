package net.wizardfactory.todayweather.assistant

import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import net.wizardfactory.todayweather.BuildConfig
import net.wizardfactory.todayweather.TodayWeatherApp
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.WeatherRequests
import net.wizardfactory.todayweather.core.domain.assistant.AssistantAnswer
import net.wizardfactory.todayweather.core.domain.assistant.AssistantEngine
import net.wizardfactory.todayweather.core.domain.assistant.AssistantEvidence
import net.wizardfactory.todayweather.core.domain.assistant.AssistantGap
import net.wizardfactory.todayweather.core.domain.assistant.AssistantPhrases
import net.wizardfactory.todayweather.core.domain.assistant.AssistantRead
import net.wizardfactory.todayweather.core.domain.assistant.AssistantReader
import net.wizardfactory.todayweather.core.domain.assistant.AssistantTarget
import net.wizardfactory.todayweather.core.domain.assistant.AssistantUnits
import net.wizardfactory.todayweather.core.domain.assistant.ReadEvidence
import net.wizardfactory.todayweather.core.domain.assistant.IndexedTimeChoice
import net.wizardfactory.todayweather.core.domain.assistant.TimeResolution
import net.wizardfactory.todayweather.core.domain.assistant.resolveTime
import net.wizardfactory.todayweather.core.storage.AppStateStore
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal class AndroidAssistant(
    private val app: TodayWeatherApp,
    private val transport: HttpGet = app.weatherHttp(),
    private val approvals: Set<String> = BuildConfig.ASSISTANT_WEATHER_SOURCES.split(',').filter(String::isNotEmpty).toSet(),
    private val clock: () -> Instant = { Instant.ofEpochMilli(app.forecastNow()) },
    nativePlaceAccess: AndroidNativePlaceAccess? = null,
) {
    val phrases = AssistantPhrases()
    private val evidence = AssistantEvidence(approvals)
    val engine = AssistantEngine(AssistantReader { target, request, window, metrics, at ->
        val primary = if (target.country == "KR") "KMA" else "VC"
        if (primary !in approvals) return@AssistantReader ReadEvidence(emptyList(), listOf(AssistantGap("approval_missing")))
        val raw = weather(Location(target.latitude, target.longitude), request)
        if (raw == null) ReadEvidence(emptyList(), listOf(AssistantGap("provider_unavailable")))
        else evidence.read(raw, target, request, window, metrics, at)
    }, clock = clock, phrases = phrases, nativePlaces = nativePlaceAccess?.client(clock))

    suspend fun units(explicit: FunctionUnits?): AssistantUnits {
        val defaults = UnitSettings.defaults(app.deviceRegion())
        val saved = AppStateStore.readSnapshot(app)?.units ?: defaults
        return AssistantUnits(
            explicit?.temperature ?: saved.temperatureUnit.takeIf { it in setOf("C", "F") } ?: defaults.temperatureUnit,
            explicit?.speed ?: saved.windSpeedUnit.takeIf { it in setOf("m/s", "km/h", "mph") } ?: defaults.windSpeedUnit,
            explicit?.precipitation ?: saved.precipitationUnit.takeIf { it in setOf("mm", "in") } ?: defaults.precipitationUnit,
            explicit?.air ?: saved.airUnit.takeIf { it in setOf("airkorea", "airkorea_who", "airnow", "aqicn") } ?: defaults.airUnit,
        )
    }

    /** The preview owns its local authorization. Use one fetch for zone verification and evidence. */
    suspend fun privateRead(request: AssistantRead, place: Place, authorized: suspend () -> Boolean): AssistantAnswer {
        if (!request.valid() || !authorized()) return denied()
        val point = place.location?.takeIf { it.lat in -90.0..90.0 && it.long in -180.0..180.0 } ?: return denied()
        val primary = when (place.country) { "KR" -> "KMA"; null -> null; else -> "VC" }
        if (primary != null && primary !in approvals || primary == null && !approvals.containsAll(setOf("KMA", "VC"))) {
            return AssistantAnswer("unavailable", gaps = listOf(AssistantGap("approval_missing")))
        }
        val at = clock()
        val time = request.time
        val savedZone = if (!place.currentPosition && WeatherRequests.usesCoordinates(place)) {
            app.weather.cached(place)?.timeZoneId
        } else null
        if (time?.kind == "civil") {
            val civilZone = time.zone ?: "Asia/Seoul".takeIf { place.country == "KR" } ?: savedZone
                ?: return AssistantAnswer("needs_time", gaps = listOf(AssistantGap("unknown_zone")))
            when (val resolved = resolveTime(time, civilZone, at)) {
                is TimeResolution.Clarification -> return AssistantAnswer("needs_time", gaps = listOf(AssistantGap(resolved.reason)),
                    timeChoices = resolved.takeIf { it.options.isNotEmpty() }?.let {
                        listOf(IndexedTimeChoice(0, it))
                    }.orEmpty())
                TimeResolution.Invalid -> return AssistantAnswer("unsupported", gaps = listOf(AssistantGap("coverage_mismatch")))
                is TimeResolution.Window -> Unit
            }
        }
        if (!authorized()) return denied()
        val raw = weather(point, request) ?: return AssistantAnswer("unavailable", gaps = listOf(AssistantGap("provider_unavailable")))
        if (!authorized()) return denied()
        val domestic = raw.string("source") == "KMA"
        if (primary != null && (primary == "KMA") != domestic) return denied()
        val wirePoint = raw["location"] as? JsonObject
        val lat = wirePoint?.string("lat")?.toDoubleOrNull()
        val lon = (wirePoint?.string("lon") ?: wirePoint?.string("long"))?.toDoubleOrNull()
        if (lat == null || lon == null || !lat.isFinite() || !lon.isFinite() ||
            kotlin.math.abs(lat - point.lat) > 0.005001 || kotlin.math.abs(lon - point.long) > 0.005001) return denied()
        val zone = if (domestic) "Asia/Seoul" else savedZone ?: (raw["timezone"] as? JsonObject)?.string("timezoneId")
        if (zone == null || zone !in java.time.ZoneId.getAvailableZoneIds()) {
            return AssistantAnswer("needs_time", gaps = listOf(AssistantGap("unknown_zone")))
        }
        val selected = AssistantTarget("private", "", point.lat, point.long, zone, if (domestic) "KR" else place.country, isPrivate = true)
        val local = AssistantEngine(AssistantReader { target, call, window, metrics, readAt ->
            evidence.read(raw, target, call, window, metrics, readAt)
        }, clock = { at }, phrases = phrases)
        val result = local.readPrivate(request) { selected }
        if (!authorized()) return denied()
        val expired = result.facts.filter { it.expiresAt <= clock() }
        if (expired.isNotEmpty()) return AssistantAnswer("unavailable", gaps = listOf(AssistantGap("expired")))
        return result
    }

    private fun denied() = AssistantAnswer("permission_required", gaps = listOf(AssistantGap("no_permission")))

    private suspend fun weather(point: Location, request: AssistantRead): JsonObject? {
        val origin = app.serverUrl().toHttpUrlOrNull()?.takeIf {
            it.isHttps && it.username.isEmpty() && it.password.isEmpty() &&
                it.encodedPath == "/" && it.query == null && it.fragment == null
        } ?: return null
        val units = UnitSettings.defaults(null).copy(temperatureUnit = "C", windSpeedUnit = "m/s",
            precipitationUnit = "mm", airUnit = request.units.air)
        val url = WeatherRequests.url(origin.toString().trimEnd('/'), Place(false, false, location = point), units) ?: return null
        return try {
            val response = transport.getOnce(url, mapOf("Accept-Language" to request.language, "Cache-Control" to "no-store"))
            Json.parseToJsonElement(response) as? JsonObject
        } catch (error: CancellationException) {
            throw error
        } catch (_: IOException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    companion object {
        private var instance: AndroidAssistant? = null

        @Synchronized
        fun forApp(app: TodayWeatherApp): AndroidAssistant =
            instance ?: AndroidAssistant(app).also { instance = it }
    }

    private fun JsonObject.string(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull
}
