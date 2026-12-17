package net.wizardfactory.todayweather

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import net.wizardfactory.todayweather.core.data.LinkRoute
import net.wizardfactory.todayweather.core.data.LinkRoutes
import net.wizardfactory.todayweather.core.data.PushEntry
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.startShows
import net.wizardfactory.todayweather.core.domain.share.DeepLinkTarget
import net.wizardfactory.todayweather.widget.WidgetTarget

internal sealed interface ExternalTarget {
    data class Public(val target: DeepLinkTarget) : ExternalTarget
    data class Widget(val target: WidgetTarget) : ExternalTarget
    data class Push(val entry: PushEntry) : ExternalTarget
}

/** One sequence for external actions, with notification receipt identity surviving Activity recreation. */
internal class ExternalEntries {
    data class Action(val id: Long, val target: ExternalTarget)

    private var sequence = 0L
    private val accepted = MutableStateFlow<Set<String>>(emptySet())
    val acceptedPushReceipts = accepted.asStateFlow()
    private val pending = MutableStateFlow<Action?>(null)
    val entries = pending.asStateFlow()

    fun submitPublic(target: DeepLinkTarget, state: AppState) {
        val starting = state.startShows
        val route = LinkRoutes.of(target, state, matchSaved = false) ?: return
        if (!starting || route is LinkRoute.Weather) submit(ExternalTarget.Public(target))
    }

    @Synchronized
    fun submit(target: ExternalTarget) {
        if (target is ExternalTarget.Push) {
            val receipts = accepted.value
            if (target.entry.receipt in receipts) return
            accepted.value = (if (receipts.size >= 128) receipts - receipts.first() else receipts) + target.entry.receipt
        }
        if (target is ExternalTarget.Widget && target.target.placeKey == null && pending.value != null) return
        pending.value = Action(++sequence, target)
    }

    fun wasAccepted(receipt: String): Boolean = receipt in accepted.value

    fun consume(action: Action): Boolean = pending.compareAndSet(action, null)
}
