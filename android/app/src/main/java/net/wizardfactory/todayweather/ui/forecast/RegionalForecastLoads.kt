package net.wizardfactory.todayweather.ui.forecast

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.core.data.ForecastPresentation
import net.wizardfactory.todayweather.core.data.SelectionProduct
import net.wizardfactory.todayweather.core.data.SelectionProducts
import net.wizardfactory.todayweather.core.data.SelectionTarget
import net.wizardfactory.todayweather.core.domain.ForecastSelectionInput
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.domain.ForecastSelector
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
    retryShown: Boolean,
    units: UnitSettings,
    now: () -> Long = System::currentTimeMillis,
    linkedAirAt: Long? = null,
): RegionalForecast {
    val context = LocalContext.current
    // The resource context contains the catalog language. Network negotiation also needs the raw device region.
    val language = WeatherRequests.acceptLanguage(AppLocale.systemTags())
    val lifecycleOwner = LocalLifecycleOwner.current
    val lifecycle by lifecycleOwner.lifecycle.currentStateAsState()
    val foreground = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    val manager = remember(context) { context.getSystemService(ConnectivityManager::class.java) }
    var online by remember(manager) { mutableStateOf(manager?.isOnline() == true) }
    LaunchedEffect(manager) {
        if (manager != null) manager.onlineStates().collect { online = it }
    }

    val key = place?.let(WeatherRepository::locationKey)
    val point = entry?.warningLocation ?: place?.location
    val requestPoint = place?.copy(location = point)
    val connectedVisit = online && active
    val network = connectedVisit && !retryShown
    val revision by repository.presentationChanges.collectAsState()
    val load = remember(repository, place, units, language, revision) {
        place?.let { repository.presentationLoad(it, units, language) } ?: WeatherRepository.PresentationLoad.NO_ATTEMPT
    }
    val weatherFailed = load == WeatherRepository.PresentationLoad.FAILED
    val cacheOnly = load == WeatherRepository.PresentationLoad.NO_ATTEMPT && entry?.selectionEvidence == null
    val showWarnings = active && (entry == null || entry.liveWeather != null || country != "KR")
    var warnings by remember(repository, key, point, country, language, units) { mutableStateOf<CoordinateWarnings?>(null) }
    var air by remember(repository, key, entry?.selectionEvidence?.generation, language) { mutableStateOf<CoordinateAirForecast?>(null) }
    var pollen by remember(repository, key, entry?.selectionEvidence?.generation, language) { mutableStateOf<CoordinatePollenForecast?>(null) }
    val products = remember(repository) { SelectionProducts() }
    var acceptedWeather by remember(repository, key, point, country, language, units) { mutableStateOf<WeatherEntry?>(null) }
    val liveEntry = entry?.takeIf { it.selectionEvidence != null } ?: acceptedWeather
    val evidence = liveEntry?.selectionEvidence
    val scope = ForecastSelectionScope(place?.let(WeatherRepository::key).orEmpty(), country,
        evidence?.generation.orEmpty(), language, units.airUnit, WeatherRequests.VERSION,
        when {
            !online -> "offline"
            weatherFailed -> "failed"
            cacheOnly -> "cache"
            else -> "live"
        })
    val targets = buildList {
        if (connectedVisit && !cacheOnly) {
            if (point != null && country != "KR") add(SelectionTarget(SelectionProduct.WARNINGS, point.lat, point.long,
                language, WeatherRequests.warningUnitsQuery(units), "warnings"))
            val weatherPoint = liveEntry?.responseLocation ?: place?.location
            if (weatherPoint != null && evidence != null) {
                if (liveEntry?.coordinateAirForecastAvailable == true) add(SelectionTarget(
                    SelectionProduct.AIR, weatherPoint.lat, weatherPoint.long, language, "", evidence.generation))
                if (liveEntry?.coordinatePollenForecastAvailable == true && country != null && country !in listOf("CO", "UY"))
                    add(SelectionTarget(SelectionProduct.POLLEN, weatherPoint.lat, weatherPoint.long, language, "", evidence.generation))
            }
        }
    }
    val visit = remember(repository, key, point, country, language, units, active, online, scope.status == "cache") { Any() }
    val receiptBook = remember(repository) { RegionalReceipts() }
    val synchronization = Triple(visit, scope, targets)
    var synchronized by remember(repository) { mutableStateOf<Triple<Any, ForecastSelectionScope, List<SelectionTarget>>?>(null) }
    var proof by remember(visit) { mutableStateOf<CoordinateWarnings?>(null) }
    val synchronizeProducts by rememberUpdatedState(newValue = {
        if (entry?.selectionEvidence != null && online) acceptedWeather = entry
        if (!online) acceptedWeather = null
        if (receiptBook.visit !== visit) {
            receiptBook.visit = visit
            products.enter(scope, targets)
            if (!online || cacheOnly) receiptBook.clear()
            receiptBook.air.entries.removeAll { it.value.second.validUntilMillis <= now() }
            receiptBook.pollen.entries.removeAll { it.value.second.validUntilMillis <= now() }
            for (target in targets) {
                receiptBook.air[target]?.let { if (products.reuse(it.first, now())) air = it.second }
                receiptBook.pollen[target]?.let { if (products.reuse(it.first, now(), liveEntry?.timeZoneId)) pollen = it.second }
            }
            val at = now()
            receiptBook.warnings.entries.removeAll { !ForecastPresentation.authoritative(it.value.second,
                (it.value.second.selectionPayload?.get("location") as? JsonObject)?.get("country")?.toString()?.trim('"'), at) }
            targets.firstOrNull { it.product == SelectionProduct.WARNINGS }?.let { target ->
                val receipt = receiptBook.warnings[target]
                if (receipt != null && ForecastPresentation.authoritative(receipt.second, country, at) &&
                    products.reuse(receipt.first, at, entry?.timeZoneId)) {
                    proof = receipt.second
                    warnings = receipt.second
                }
            }
        } else if (synchronized != synchronization) products.resolve(scope, targets)
        synchronized = synchronization
    })
    val warningRetry = remember(repository, key, point, country, language, connectedVisit, foreground, units) {
        MutableStateFlow(WarningRetryWindow(visit, retryShown))
    }
    val warningVisit by rememberUpdatedState(visit)
    val warningNow by rememberUpdatedState(now)
    val warningConnected by rememberUpdatedState(newValue = {
        online && manager?.isOnline() == true &&
            lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
    })
    SideEffect {
        synchronizeProducts()
        val previous = warningRetry.value
        if (previous.visit !== visit) {
            warningRetry.value = WarningRetryWindow(visit, retryShown)
        } else if (previous.open != retryShown) {
            warningRetry.value = if (retryShown) previous.copy(open = true)
                else WarningRetryWindow(visit, false, WarningDismissal(now(), proof))
        }
    }
    val acceptWarning by rememberUpdatedState(newValue = { ticket: SelectionProducts.Dispatch?, result: CoordinateWarnings ->
        val at = now()
        if (ticket != null && ForecastPresentation.authoritative(result, country, at)) {
            if (result.warnings.isEmpty() && products.empty(ticket)) {
                receiptBook.warnings.remove(ticket.target)
                proof = null
                warnings = result
            } else if (ForecastPresentation.canReplace(result.selectionPayload, ticket.target, scope, at) &&
                products.accept(ticket, result, at)) {
                receiptBook.warnings[ticket.target] = ticket to result
                proof = result
                warnings = result
            }
        } else if (proof == null) warnings = result
    })
    LaunchedEffect(warningRetry) {
        if (!connectedVisit || !foreground || country == "KR" || requestPoint == null) return@LaunchedEffect

        var lastAnswer: WarningAnswer? = null
        suspend fun requestWarning(targetVisit: Any, restoring: Boolean) {
            ensureActive()
            if (warningVisit !== targetVisit || !warningConnected() || warningRetry.value.open) return
            // The first effect can start before its SideEffect. Restore with the current context and a new ticket.
            synchronizeProducts()
            val ticket = products.dispatch(SelectionProduct.WARNINGS)
            if (restoring && ticket == null) return
            val result = repository.coordinateWarnings(requestPoint, listOf(language), units)
            ensureActive()
            if (warningVisit !== targetVisit || receiptBook.visit !== targetVisit || !warningConnected() || result == null) return
            acceptWarning(ticket, result)
            val receivedAt = warningNow()
            if (result.satisfiesWarningOpportunity(country, receivedAt)) {
                lastAnswer = WarningAnswer(targetVisit, result, receivedAt)
            }
        }

        // B reopened the effect on each dismissal. Consume each observed close once, keeping an
        // in-flight request through the prompt and settling that close when the answer arrives.
        val initial = warningRetry.value
        if (!initial.open) requestWarning(initial.visit, restoring = false)
        var handled = initial.dismissal
        while (true) {
            val reopened = warningRetry.first { !it.open && it.dismissal != null && it.dismissal !== handled }
            val dismissal = checkNotNull(reopened.dismissal)
            handled = dismissal
            if (reopened.visit !== warningVisit) continue
            val answer = lastAnswer?.takeIf { it.visit === reopened.visit }
            if (answer?.response?.satisfiesWarningOpportunity(country, maxOf(dismissal.at, answer.receivedAt)) == true ||
                dismissal.proof?.satisfiesWarningOpportunity(country, dismissal.at) == true) continue
            requestWarning(reopened.visit, restoring = true)
        }
    }
    val hasAirFeed = entry?.coordinateAirForecastAvailable == true
    val hasPollenFeed = entry?.coordinatePollenForecastAvailable == true && country != null && country !in listOf("CO", "UY")
    var airSettled by remember(repository, key, entry, language, network) { mutableStateOf(false) }
    var pollenSettled by remember(repository, key, entry, language, network, hasPollenFeed) { mutableStateOf(false) }
    LaunchedEffect(repository, key, entry, language, network, foreground, hasPollenFeed) {
        if (!network || !foreground || place == null || entry?.liveWeather == null || key == null) return@LaunchedEffect
        synchronizeProducts()
        val loaded = LoadResult.Loaded(key, entry, place)
        if (hasAirFeed && !airSettled) launch {
            val ticket = products.dispatch(SelectionProduct.AIR)
            val result = repository.coordinateAirForecast(loaded, listOf(language))
            ensureActive()
            if (result != null && receiptBook.visit === visit) {
                val at = now()
                if (ticket != null && ForecastPresentation.canReplace(result.selectionPayload, ticket.target, scope, at) &&
                    products.accept(ticket, result, at)) {
                    receiptBook.air[ticket.target] = ticket to result
                    air = result
                } else if (air == null) {
                    air = result
                }
            }
            airSettled = true
        }
        if (hasPollenFeed && !pollenSettled) launch {
            val ticket = products.dispatch(SelectionProduct.POLLEN)
            val result = repository.coordinatePollenForecast(loaded, listOf(language))
            ensureActive()
            if (result != null && receiptBook.visit === visit) {
                val at = now()
                if (ticket != null && ForecastPresentation.canReplace(result.selectionPayload, ticket.target, scope, at, entry.timeZoneId) &&
                    products.accept(ticket, result, at, entry.timeZoneId)) {
                    receiptBook.pollen[ticket.target] = ticket to result
                    pollen = result
                } else if (pollen == null) {
                    pollen = result
                }
            }
            pollenSettled = true
        }
    }

    val zone = entry?.timeZoneId?.takeIf { it in TimeZone.getAvailableIDs() }?.let(TimeZone::getTimeZone)
        ?: TimeZone.getTimeZone("Asia/Seoul").takeIf { (entry?.liveWeather?.get("source") as? JsonPrimitive)?.content == "KMA" }
    val locale = context.resources.configuration.locales[0] ?: Locale.ENGLISH
    val evaluate: (Long) -> ForecastPresentation = { at ->
        val matched = synchronized == synchronization && receiptBook.visit === visit
        val input = if (matched) products.input(scope, at, evidence, zone?.id)
            else ForecastSelectionInput()
        val result = ForecastSelector.select(scope, input, at)
        val current = liveEntry?.liveWeather?.get("currentWeather") as? JsonObject
        val domestic = ((current?.get("specialInfo") ?: current?.get("special")) as? JsonArray)?.filterIsInstance<JsonObject>().orEmpty()
        ForecastPresentation.build(result, proof?.takeIf { matched }?.current(at)?.warnings.orEmpty(), domestic, at, zone, units, locale) {
            forecastMessageText(context, it)
        }
    }
    var time by remember(visit, entry, warnings, proof, air, pollen, foreground, active) { mutableLongStateOf(now()) }
    LaunchedEffect(visit, entry, warnings, proof, air, pollen, foreground, active, scope.status, linkedAirAt) {
        if (!foreground || !active) return@LaunchedEffect
        while (true) {
            val instant = now()
            time = instant
            val clockZone = zone ?: TimeZone.getTimeZone("UTC")
            val local = Calendar.getInstance(clockZone).apply { timeInMillis = instant }
            val stationDeadline = regionalStationDeadlines(entry?.weather, clockZone, instant)
                .filter { it > instant }.minOrNull()
            val boundary = (instant / 60_000 + 60 - local.get(Calendar.MINUTE)) * 60_000
            val next = sequenceOf(
                evaluate(instant).nextChangeMs,
                warnings?.nextBoundary(instant),
                air?.validUntilMillis,
                pollen?.validUntilMillis,
                entry?.let { it.loadedAt + WeatherRepository.GATE_MS },
                stationDeadline,
                linkedAirAt?.plus(10_800_001),
                boundary,
            ).filterNotNull().filter { it > instant }.min()
            delay(next - instant)
        }
    }

    val feedsPending = network && ((hasAirFeed && !airSettled) || (hasPollenFeed && !pollenSettled))
    val presentation = evaluate(time)
    return RegionalForecast.of(entry, country, units, time, allowWarnings = showWarnings,
        warnings = warnings, air = air, pollen = pollen, feedsPending = feedsPending,
        presentation = presentation, presentAt = evaluate, weatherFailed = weatherFailed || !online,
        allowsCompatibility = !weatherFailed && (!connectedVisit || cacheOnly || evidence != null),
        airLoading = network && foreground && entry?.liveWeather != null && hasAirFeed && !airSettled)
}

private data class WarningRetryWindow(val visit: Any, val open: Boolean, val dismissal: WarningDismissal? = null)
private class WarningDismissal(val at: Long, val proof: CoordinateWarnings?)
private data class WarningAnswer(val visit: Any, val response: CoordinateWarnings, val receivedAt: Long)

private fun CoordinateWarnings.satisfiesWarningOpportunity(country: String?, at: Long): Boolean {
    if (warnings.isEmpty()) return ForecastPresentation.authoritative(this, country, at)
    return warnings.any { row ->
        row.effectiveEnd > at &&
            ForecastPresentation.authoritative(copy(sources = sources.filter { it.issuer == row.issuer }), country, at)
    }
}

private class RegionalReceipts {
    var visit: Any? = null
    val warnings = mutableMapOf<SelectionTarget, Pair<SelectionProducts.Dispatch, CoordinateWarnings>>()
    val air = mutableMapOf<SelectionTarget, Pair<SelectionProducts.Dispatch, CoordinateAirForecast>>()
    val pollen = mutableMapOf<SelectionTarget, Pair<SelectionProducts.Dispatch, CoordinatePollenForecast>>()

    fun clear() {
        warnings.clear()
        air.clear()
        pollen.clear()
    }
}

private fun ConnectivityManager.isOnline(): Boolean =
    getNetworkCapabilities(activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

internal fun ConnectivityManager.onlineStates() = callbackFlow {
    val registration = Any()
    var receivedDefaultEvent = false
    val listener = object : ConnectivityManager.NetworkCallback() {
        private var observedDefault: Network? = null

        override fun onAvailable(network: Network) {
            synchronized(registration) {
                receivedDefaultEvent = true
                observedDefault = network
                // On Nougat the default Internet network may arrive without a capabilities event.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) trySend(true)
            }
        }

        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            synchronized(registration) {
                if (observedDefault != null && observedDefault != network) return
                receivedDefaultEvent = true
                observedDefault = network
                trySend(capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET))
            }
        }

        override fun onLost(network: Network) {
            synchronized(registration) {
                if (observedDefault != null && observedDefault != network) return
                receivedDefaultEvent = true
                observedDefault = null
                // The synchronous active-network snapshot can still point to the network just lost.
                trySend(false)
            }
        }
    }
    registerDefaultNetworkCallback(listener)
    val onlineAtRegistration = isOnline()
    synchronized(registration) {
        // Sample after registering in case loss before registration did not produce a callback.
        if (!receivedDefaultEvent) trySend(onlineAtRegistration)
    }
    awaitClose { unregisterNetworkCallback(listener) }
}.distinctUntilChanged()
