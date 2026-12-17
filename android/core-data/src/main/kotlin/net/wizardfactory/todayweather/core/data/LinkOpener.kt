package net.wizardfactory.todayweather.core.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import java.util.concurrent.atomic.AtomicLong
import net.wizardfactory.todayweather.core.domain.nation.RegionalEntry
import net.wizardfactory.todayweather.core.domain.nation.RegionalNavigation
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.startShows

/**
 * A link for the screens to apply once: [id] tells the same link opened twice apart. A [widget] tap (#3487) keeps its Air
 * pollutant selected while the place loads, as a regional Air reading does.
 */
data class LinkRequest(val id: Long, val route: LinkRoute, val regional: RegionalEntry? = null, val widget: Boolean = false)

/**
 * Applies `link.todayweather.ai` links in order (specs/deeplink.md §6.2) over the saved [state], which is null until it
 * has been read after the migration. A saved place within 0.01° is selected and loaded ([openPlace], `reloadEvent
 * 'deeplink'`); another place shows as a [preview] and loads ([reload]), replacing an unsaved place shown before. On the start page (S01) every place link is a
 * preview, which covers S01 without closing it, and page links and `/open` are ignored (§6.2.3 "defer or ignore"), so
 * no link waits and none holds back the next. An unknown catalog city changes nothing. The screens get each applied
 * link, `/open` included, as the [requests] value (menus and pages close, then the tab or the page opens) and report
 * it [handled]; the next one follows then, so a link not yet applied is never replaced (CODEX-3164-12).
 */
class LinkOpener(
    private val state: StateFlow<AppState?>,
    private val preview: LinkPreview,
    private val openPlace: (Int) -> Unit,
    private val reload: () -> Unit,
    /**
     * Closes what would stop the linked place's load: an open retry confirmation (O03) refuses every reload
     * (CODEX-3195-3, found on iOS).
     */
    private val unblock: () -> Unit = {},
    private val openPushedPlace: (Int) -> Unit = openPlace,
) {
    /** The requests the screens have not applied yet, oldest first; [pending] is its head. */
    private val queue = ArrayDeque<LinkRequest>()
    private val pending = MutableStateFlow<LinkRequest?>(null)
    private var next = 0L
    private val latestRegionalTap = AtomicLong()

    val requests: StateFlow<LinkRequest?> = pending.asStateFlow()

    suspend fun open(target: DeepLinkTarget, replacePending: Boolean = false) {
        val saved = state.first { it != null }!!
        val start = saved.startShows
        val route = LinkRoutes.of(target, saved, matchSaved = !start) ?: return
        apply(route, start, null, replacePending)
    }

    suspend fun openRegional(entry: RegionalEntry) {
        if (!RegionalNavigation.isValid(entry)) return
        val tap = latestRegionalTap.incrementAndGet()
        val saved = state.first { it != null && !it.startShows }!!
        val route = when (entry) {
            is RegionalEntry.Forecast -> RegionalNavigation.weatherTarget(entry.region, entry.view ?:
                if (saved.settings.startupPage == "1") WeatherView.DAILY else WeatherView.HOURLY)
                ?.let { LinkRoutes.of(it, saved) }
            is RegionalEntry.Air -> RegionalNavigation.airTarget(entry.region, entry.metric)
                ?.let { LinkRoutes.of(it, saved) }
            is RegionalEntry.Warning -> LinkRoute.Page(LinkPage.WARNINGS)
        } ?: return
        if (latestRegionalTap.get() == tap) apply(route, false, entry)
    }

    private fun apply(route: LinkRoute, start: Boolean, regional: RegionalEntry?, replacePending: Boolean = false) {
        when (route) {
            LinkRoute.App, is LinkRoute.Page -> if (start) return
            is LinkRoute.Weather -> {
                unblock()
                val place = route.preview
                if (place != null) {
                    preview.show(place)
                    reload()
                } else {
                    // The saved place is selected; an unsaved place opened earlier stays in the list.
                    openPlace(route.index!!)
                }
            }
        }
        enqueue(LinkRequest(0, route, regional), external = replacePending)
    }

    /**
     * A widget's saved place (#3487), named by its key when the app took the tap: selected and loaded as a link's saved
     * place is, then the screens close what covers the tabs and open [view] (Air on [pollutant]); without a view the
     * tab stays. An older widget tap the screens have not applied yet gives way.
     */
    fun openSaved(index: Int, view: WeatherView?, pollutant: String?, replacePending: Boolean = false) {
        unblock()
        openPlace(index)
        val route = if (view == null) LinkRoute.App else LinkRoute.Weather(view, pollutant.takeIf { view == WeatherView.AIR }, index, null)
        enqueue(LinkRequest(0, route, widget = true), external = replacePending)
    }

    /** The app has already resolved a notification to an enabled saved row. */
    fun openPush(index: Int, view: WeatherView, metric: String?, warning: RegionalEntry.Warning? = null) {
        unblock()
        openPushedPlace(index)
        val route = if (warning == null) LinkRoute.Weather(view, metric, index, null) else LinkRoute.Page(LinkPage.WARNINGS)
        enqueue(LinkRequest(0, route, warning, widget = metric != null), external = true)
    }

    private fun enqueue(request: LinkRequest, external: Boolean) = synchronized(queue) {
        if (external) queue.clear()
        if (request.regional != null) queue.removeAll { it.regional != null }
        if (request.widget) queue.removeAll { it.widget }
        queue.addLast(request.copy(id = ++next))
        pending.value = queue.first()
    }

    /**
     * A place chosen in the search (#3180): the saved place within 0.01° is selected (the enabled current position
     * included), else the place shows without being saved. The search loads it and chooses the tab (`goPage`), so
     * nothing is asked of the screens here.
     */
    fun show(place: Place) {
        val saved = state.value ?: return
        val index = LinkRoutes.nearbySaved(saved, place, withCurrentPosition = true)
        if (index < 0) return preview.show(place)
        preview.change { it.copy(placeIndex = index) }
    }

    /** The screens applied the request [id], the oldest one: the next follows. Another id changes nothing. */
    fun handled(id: Long) = synchronized(queue) {
        if (queue.firstOrNull()?.id == id) queue.removeFirst()
        pending.value = queue.firstOrNull()
    }
}
