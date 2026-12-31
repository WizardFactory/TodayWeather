package net.wizardfactory.todayweather.ui.nation

import java.util.TimeZone
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.core.data.NationSource
import net.wizardfactory.todayweather.core.data.PageLoad
import net.wizardfactory.todayweather.core.domain.Warnings
import net.wizardfactory.todayweather.DeviceWeatherFormats
import net.wizardfactory.todayweather.core.domain.nation.WarningCard
import net.wizardfactory.todayweather.core.domain.nation.WarningCards
import net.wizardfactory.todayweather.core.model.NationResponse
import net.wizardfactory.todayweather.core.storage.UnitSettings

/** The menu pages of AN-13, by their Cordova state names; they open over the tabs like the settings pages. */
object NationRoutes {
    const val WARNINGS = "kma-special"
    const val NATION = "nation"
    const val NATION_AIR = "nation-air"
    fun known(route: String) = route == WARNINGS || route == NATION || route == NATION_AIR

    /**
     * Whether the device has left Korea since these pages were last shown (issue 2613, S17): [shown] is the device's
     * region recorded then and [device] its region now. Only Korea followed by another region, or by none, is a
     * departure; a region that was never recorded restores as the device's own, which is none.
     */
    fun leftKorea(shown: String?, device: String?) = shown == "KR" && device != "KR"
}

/** What an open nationwide or warnings page has. */
sealed interface NationPageState {
    /** Its request runs (`$ionicLoading` on S10 and S11). */
    data object Loading : NationPageState

    /** S10, S11: the response, or null after a failure (the labels show their names only). */
    data class Nation(val response: NationResponse?) : NationPageState

    /** S12: the cards; none after a failure. */
    data class Warnings(val cards: List<WarningCard>) : NationPageState {
        /**
         * The request failed, which is why there are no cards (issue 2613, A1). It is not part of equality: the page
         * shows a failed answer as one without cards, and the difference decides only what becomes of a reader's choice.
         */
        var failed: Boolean = false
            private set

        companion object {
            /** The page of a failed request. */
            fun failed() = Warnings(emptyList()).also { it.failed = true }
        }
    }
}

/**
 * The requests of the open nationwide and warning pages (#2892). A page sends its request when it opens, as the
 * Cordova states (`cache: false`) did. It keeps the answer while it stays open, across configuration changes, and
 * a locale or unit change reloads it and closing it drops the answer.
 * - [units]: the stored units, for the units query.
 * - [languages]: raw device tags used for request language, region and warning time formatting.
 * - [timeZone]: the device's time zone.
 */
class NationLoads(
    private val source: NationSource,
    private val scope: CoroutineScope,
    private val units: () -> UnitSettings?,
    private val languages: () -> List<String>,
    private val timeZone: () -> String = { TimeZone.getDefault().id },
    /** Where warning responses are parsed into cards. */
    private val compute: CoroutineDispatcher = Dispatchers.Default,
) {
    private val states = MutableStateFlow<Map<String, NationPageState>>(emptyMap())
    private val jobs = HashMap<String, Job>()
    private data class Preferences(val languages: List<String>, val units: UnitSettings?)
    private val pagePreferences = HashMap<String, Preferences>()

    /** The state of each open page by route. */
    val pages: StateFlow<Map<String, NationPageState>> = states.asStateFlow()

    /**
     * The cards a reader chose a warning in (issue 2613, A1). A choice its answer cannot name again is read only in that
     * same answer, so the page still has to know it after a configuration change; a new process starts without it.
     */
    var chosenIn: List<WarningCard>? = null

    /** The page [route] opens: its request starts, replacing an earlier one of the same route. */
    fun open(route: String) {
        val tags = languages()
        val selectedUnits = units()
        jobs.remove(route)?.cancel()
        pagePreferences[route] = Preferences(tags, selectedUnits)
        states.update { it + (route to NationPageState.Loading) }
        jobs[route] = scope.launch {
            val state = when (route) {
                NationRoutes.WARNINGS -> when (val load = source.special(tags, selectedUnits)) {
                    is PageLoad.Loaded -> {
                        val language = tags.firstOrNull() ?: "en"
                        val zone = timeZone()
                        val cards = withContext(compute) {
                            val formats = DeviceWeatherFormats(tags)
                            // The answer as sent names each notice by fields that no language changes.
                            WarningCards.cards(Warnings.parse(load.value, language, zone) { timestamp, localZone ->
                                formats.dateTime(localZone).format(java.util.Date(timestamp))
                            }, source = load.value)
                        }
                        NationPageState.Warnings(cards)
                    }
                    is PageLoad.Failed -> NationPageState.Warnings.failed()
                }
                else -> {
                    val stored = selectedUnits
                    val load = if (stored == null) PageLoad.Failed(null) else source.nation("KR", stored, tags)
                    NationPageState.Nation((load as? PageLoad.Loaded)?.value)
                }
            }
            ensureActive()
            states.update { it + (route to state) }
        }
    }

    /** Restore the page or reload an answer produced with earlier locale or unit settings. */
    fun ensure(route: String) {
        if (pagePreferences[route] != Preferences(languages(), units())) open(route)
    }

    /** The page [route] closed: its request stops and its answer goes. */
    fun close(route: String) {
        jobs.remove(route)?.cancel()
        pagePreferences.remove(route)
        if (route == NationRoutes.WARNINGS) chosenIn = null
        states.update { it - route }
    }
}
