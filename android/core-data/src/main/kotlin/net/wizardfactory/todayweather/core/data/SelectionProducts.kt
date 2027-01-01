package net.wizardfactory.todayweather.core.data

import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.core.domain.ForecastSelectionInput
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope

enum class SelectionProduct { WARNINGS, AIR, POLLEN }

/** Exact request arguments. Include every product-specific key, independently of the weather generation. */
data class SelectionTarget(
    val product: SelectionProduct, val lat: Double, val lon: Double, val language: String, val units: String, val key: String,
)

/** Screen-owned, single-threaded, in memory only. Each dispatch is a distinct token. */
class SelectionProducts {
    internal data class Identity(val place: String, val country: String?, val language: String, val airUnit: String,
                                 val version: String, val target: SelectionTarget)
    class Dispatch internal constructor(
        internal val visit: Any, internal val scope: ForecastSelectionScope, internal val identity: Identity,
    ) {
        val target get() = identity.target
    }
    private class Receipt(val ticket: Dispatch, val reply: ForecastSelectionSupplement)
    private var visit = Any()
    private var scope: ForecastSelectionScope? = null
    private var targets = emptyMap<SelectionProduct, SelectionTarget>()
    private val pending = mutableMapOf<SelectionProduct, Dispatch>()
    private val accepted = mutableMapOf<SelectionProduct, Receipt>()
    private val memory = mutableMapOf<Identity, Receipt>()

    private fun ForecastSelectionScope.identity(target: SelectionTarget) =
        Identity(placeId, country, language, airUnit, version, target)

    fun enter(scope: ForecastSelectionScope, targets: List<SelectionTarget>) {
        visit = Any()
        pending.clear()
        accepted.clear()
        this.scope = scope
        this.targets = targets.associateBy { it.product }
        if (scope.status !in setOf("live", "failed")) memory.clear()
    }

    /** Resolve newly available products while keeping a compatible warning from first load. */
    fun resolve(current: ForecastSelectionScope, available: List<SelectionTarget>) {
        if (scope?.copy(generation = current.generation, status = current.status) != current ||
            scope?.status !in setOf("live", "failed") || current.status !in setOf("live", "failed")) return enter(current, available)
        val updated = available.associateBy { it.product }
        for ((product, target) in targets) if (target != updated[product]) {
            pending.remove(product)
            accepted.remove(product)
        }
        scope = current
        targets = updated
    }

    fun dispatch(product: SelectionProduct): Dispatch? {
        val current = scope ?: return null
        val target = targets[product] ?: return null
        if (current.status !in setOf("live", "failed") || current.version != WeatherRequests.VERSION) return null
        if (product == SelectionProduct.WARNINGS && current.country == "KR") return null
        return Dispatch(visit, current, current.identity(target)).also { pending[product] = it }
    }

    fun invalidate(product: SelectionProduct) {
        pending.remove(product)
        accepted.remove(product)
        targets[product]?.let { target -> scope?.identity(target)?.let(memory::remove) }
    }

    fun accept(ticket: Dispatch, warnings: CoordinateWarnings, now: Long) =
        ticket.target.product == SelectionProduct.WARNINGS && ticket.target.lat == warnings.lat && ticket.target.lon == warnings.lon &&
            complete(ticket, warnings.selectionPayload, now)

    fun accept(ticket: Dispatch, air: CoordinateAirForecast, now: Long) =
        ticket.target.product == SelectionProduct.AIR && complete(ticket, air.selectionPayload, now)

    fun accept(ticket: Dispatch, pollen: CoordinatePollenForecast, now: Long, timeZone: String?) =
        ticket.target.product == SelectionProduct.POLLEN && complete(ticket, pollen.selectionPayload, now, timeZone)

    fun empty(ticket: Dispatch) = complete(ticket, null, 0)

    internal fun complete(ticket: Dispatch, payload: JsonObject?, now: Long, zone: String? = null): Boolean {
        val target = ticket.target
        if (pending[target.product] !== ticket) return false
        invalidate(target.product)
        if (payload == null) return true
        val original = ticket.scope
        val receipt = Receipt(ticket, ForecastSelectionSupplement(payload, original.generation, original.placeId, target.lat, target.lon))
        if (read(receipt, now, zone).isEmpty()) return false
        accepted[target.product] = receipt
        memory[ticket.identity] = receipt
        return true
    }

    fun reuse(ticket: Dispatch, now: Long, zone: String? = null): Boolean {
        val product = ticket.target.product
        val target = targets[product] ?: return false
        val receipt = memory[ticket.identity] ?: return false
        if (ticket.visit === visit || ticket !== receipt.ticket || product in pending ||
            scope?.identity(target) != ticket.identity || read(receipt, now, zone).isEmpty()) return false
        accepted[product] = receipt
        return true
    }

    private fun read(receipt: Receipt, now: Long, zone: String?) =
        ForecastSelectionWire.productFacts(receipt.ticket.target, receipt.reply, receipt.ticket.scope, now, zone)
            .takeIf { facts -> facts.any { now < (it.eligibleUntilMs ?: Long.MAX_VALUE) && (it.kind != "forecast" || now <= it.atMs) } }
            .orEmpty()

    /** Pass no evidence while waiting for first weather. Only verified warnings may be considered then. */
    fun input(current: ForecastSelectionScope, now: Long, weather: ForecastWireEvidence? = null, zone: String? = null): ForecastSelectionInput {
        if (current.status !in setOf("live", "failed")) return ForecastSelectionInput()
        val base = weather?.input(current, now) ?: ForecastSelectionInput()
        val facts = base.facts.toMutableList()
        for ((product, receipt) in accepted.toMap()) {
            if (current.identity(receipt.ticket.target) != receipt.ticket.identity || weather == null && product != SelectionProduct.WARNINGS) continue
            val rows = read(receipt, now, zone)
            if (rows.isEmpty()) {
                accepted.remove(product)
                memory.remove(receipt.ticket.identity)
            }
            facts.addAll(rows)
        }
        return base.copy(facts = facts)
    }
}
