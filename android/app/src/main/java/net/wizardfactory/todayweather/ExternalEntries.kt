package net.wizardfactory.todayweather

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import net.wizardfactory.todayweather.core.data.PushEntry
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
    private val consumed = linkedSetOf<String>()
    private val pending = MutableStateFlow<Action?>(null)
    val entries = pending.asStateFlow()

    @Synchronized
    fun submit(target: ExternalTarget) {
        if (target is ExternalTarget.Push) {
            if (!consumed.add(target.entry.receipt)) return
            if (consumed.size > 128) consumed.remove(consumed.first())
        }
        if (target is ExternalTarget.Widget && target.target.placeKey == null && pending.value != null) return
        pending.value = Action(++sequence, target)
    }

    @Synchronized
    fun wasAccepted(receipt: String): Boolean = receipt in consumed

    fun consume(action: Action): Boolean = pending.compareAndSet(action, null)
}
