package net.wizardfactory.todayweather.ui.forecast

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.core.data.CoordinateAirForecast
import net.wizardfactory.todayweather.core.data.CoordinatePollenForecast
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
import net.wizardfactory.todayweather.core.data.LoadResult
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherRequests
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings

internal fun regionalEntry(place: Place?, entries: Map<String, WeatherEntry>): WeatherEntry? {
    if (place == null) return null
    val entry = entries[WeatherRepository.key(place)] ?: return null
    return entry.takeIf {
        when {
            it.responseLocation != null -> it.responseLocation == place.location
            place.currentPosition -> it.currentLocationKey == WeatherRepository.locationKey(place)
            else -> true
        }
    }
}

/** A response and its timer live at the shell, so toggling metrics or moving between forecast tabs sends no request. */
@Composable
internal fun rememberRegionalForecast(
    repository: WeatherRepository,
    place: Place?,
    entry: WeatherEntry?,
    country: String?,
    active: Boolean,
    weatherFailed: Boolean,
    units: UnitSettings,
): RegionalForecast {
    val context = LocalContext.current
    // The resource context contains the catalog language. Network negotiation also needs the raw device region.
    val language = WeatherRequests.acceptLanguage(AppLocale.systemTags())
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val foreground = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    val manager = remember(context) { context.getSystemService(ConnectivityManager::class.java) }
    var online by remember(manager) { mutableStateOf(manager?.isOnline() == true) }
    LaunchedEffect(manager) {
        if (manager != null) manager.onlineStates().collect { online = it }
    }

    val key = place?.let(WeatherRepository::locationKey)
    val point = entry?.warningLocation ?: place?.location
    val requestPoint = place?.copy(location = point)
    val network = online && !weatherFailed && active
    val showWarnings = network && (entry == null || entry.liveWeather != null)
    var warnings by remember(repository, key, point, country, language, network, units) { mutableStateOf<CoordinateWarnings?>(null) }
    var air by remember(repository, key, entry, language, network) { mutableStateOf<CoordinateAirForecast?>(null) }
    var pollen by remember(repository, key, entry, language, network) { mutableStateOf<CoordinatePollenForecast?>(null) }
    LaunchedEffect(repository, key, point, country, language, network, foreground, units) {
        if (network && foreground && country != "KR" && point != null && requestPoint != null) {
            val result = repository.coordinateWarnings(requestPoint, listOf(language), units)
            ensureActive()
            warnings = result
        }
    }
    val hasAirFeed = entry?.coordinateAirForecastAvailable == true
    val hasPollenFeed = entry?.coordinatePollenForecastAvailable == true && country != null && country !in listOf("CO", "UY")
    var airSettled by remember(repository, key, entry, language, network) { mutableStateOf(false) }
    var pollenSettled by remember(repository, key, entry, language, network, hasPollenFeed) { mutableStateOf(false) }
    LaunchedEffect(repository, key, entry, language, network, foreground, hasPollenFeed) {
        if (!network || !foreground || place == null || entry?.liveWeather == null || key == null) return@LaunchedEffect
        val loaded = LoadResult.Loaded(key, entry, place)
        if (hasAirFeed && !airSettled) launch {
            val result = repository.coordinateAirForecast(loaded, listOf(language))
            ensureActive()
            air = result
            airSettled = true
        }
        if (hasPollenFeed && !pollenSettled) launch {
            val result = repository.coordinatePollenForecast(loaded, listOf(language))
            ensureActive()
            pollen = result
            pollenSettled = true
        }
    }

    var time by remember(key, entry, warnings, air, pollen, foreground, active) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(key, entry, warnings, air, pollen, foreground, active) {
        if (!foreground || !active) return@LaunchedEffect
        while (true) {
            val now = System.currentTimeMillis()
            time = now
            val next = sequenceOf(
                warnings?.nextBoundary(now),
                air?.validUntilMillis,
                pollen?.validUntilMillis,
                entry?.let { it.loadedAt + WeatherRepository.GATE_MS },
                (now / 60_000L + 1) * 60_000L,
            ).filterNotNull().filter { it > now }.min()
            delay(next - now)
        }
    }

    val feedsPending = network && ((hasAirFeed && !airSettled) || (hasPollenFeed && !pollenSettled))
    return remember(entry, country, units, warnings, air, pollen, time, showWarnings, feedsPending) {
        RegionalForecast.of(entry, country, units, time, allowWarnings = showWarnings,
            warnings = warnings, air = air, pollen = pollen, feedsPending = feedsPending)
    }
}

private fun ConnectivityManager.isOnline(): Boolean =
    getNetworkCapabilities(activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

private fun ConnectivityManager.onlineStates() = callbackFlow {
    val listener = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            trySend(isOnline())
        }

        override fun onLost(network: Network) {
            trySend(isOnline())
        }
    }
    registerDefaultNetworkCallback(listener)
    trySend(isOnline())
    awaitClose { unregisterNetworkCallback(listener) }
}
