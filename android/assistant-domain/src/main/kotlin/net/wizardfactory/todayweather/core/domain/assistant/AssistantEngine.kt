package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant

enum class ReadOperation(val wire: String) {
    LOCATION("resolve_location"), WEATHER("get_weather"), PRECIPITATION("get_precipitation"),
    AIR("get_air_quality"), ADVICE("get_activity_advice"), COMPARE("compare_locations"),
}

data class AssistantUnits(val temperature: String, val speed: String, val precipitation: String, val air: String) {
    fun valid() = temperature in setOf("C", "F") && speed in setOf("m/s", "mph", "km/h") &&
        precipitation in setOf("mm", "in") && air in setOf("airkorea", "airkorea_who", "aqicn", "airnow")
}

private val weatherMetrics = setOf(
    "temperature", "feels_like", "yesterday_delta", "wind", "uv", "pollen", "food_safety", "sky", "warning", "precipitation",
)
private val precipitationMetrics = setOf("precipitation_type", "precipitation_probability", "precipitation_amount")
private val activities = setOf("umbrella", "clothing", "outdoors", "travel", "hiking", "camping", "golf", "laundry", "car_wash")
private val numericCriteria = setOf("temperature", "precipitation", "air_quality")

data class AssistantRead(
    val operation: ReadOperation,
    val language: String,
    val places: List<AssistantPlace>,
    val time: AssistantTime? = null,
    val selection: String? = null,
    val metrics: List<String> = emptyList(),
    val direction: String? = null,
    val units: AssistantUnits,
) {
    fun valid(): Boolean {
        val count = if (operation == ReadOperation.COMPARE) 2..5 else 1..1
        return language in languages && places.size in count && places.toSet().size == places.size &&
            places.all { it.valid() } && units.valid() &&
            (if (operation == ReadOperation.LOCATION) time == null else time?.validShape() == true) &&
            (direction == null || operation == ReadOperation.COMPARE && direction in setOf("higher", "lower")) &&
            (metrics.isEmpty() || operation == ReadOperation.WEATHER && metrics.toSet().size == metrics.size &&
                metrics.all { it in weatherMetrics }) &&
            when (operation) {
                ReadOperation.LOCATION, ReadOperation.PRECIPITATION -> selection == null
                ReadOperation.WEATHER -> selection in setOf("briefing", "hourly", "daily", "life")
                ReadOperation.AIR -> selection in pollutants
                ReadOperation.ADVICE -> selection in activities
                ReadOperation.COMPARE -> selection in activities || selection in numericCriteria
            }
    }

    fun wanted(policy: AssistantPolicy): Set<String> = when (operation) {
        ReadOperation.LOCATION -> emptySet()
        ReadOperation.WEATHER -> {
            val selected = metrics.ifEmpty {
                when (selection) {
                    "life" -> listOf("uv", "pollen", "food_safety")
                    "daily" -> listOf("temperature")
                    "briefing" -> listOf("temperature", "feels_like", "wind", "sky", "ranked_summary")
                    else -> listOf("temperature", "feels_like", "wind", "sky")
                }
            }.toSet()
            if ("precipitation" in selected) selected - "precipitation" + precipitationMetrics else selected
        }
        ReadOperation.PRECIPITATION -> precipitationMetrics
        ReadOperation.AIR -> setOf(checkNotNull(selection), "air_grade")
        ReadOperation.ADVICE, ReadOperation.COMPARE -> policy.inputs(checkNotNull(selection))
    }
}

data class AssistantFact(
    val metric: String,
    val unit: String,
    val coverage: String,
    val source: String,
    val credit: String,
    val basis: String,
    val from: Instant,
    val until: Instant,
    val retrievedAt: Instant,
    val expiresAt: Instant,
    val issuedAt: Instant? = null,
    val observedAt: Instant? = null,
    val value: Double? = null,
    val text: String? = null,
    val standard: String? = null,
    val statistic: String? = null,
    val inputIndex: Int = 0,
    val id: String = "",
    val pollutant: String? = null,
    internal val stationId: String? = null,
) {
    internal fun overlaps(window: TimeResolution.Window) =
        if (coverage == "instant") window.contains(from) else from < window.until && until > window.from
}

data class AssistantGap(
    val reason: String, val metric: String? = null, val inputIndex: Int? = null, val essential: Boolean = true,
    val from: Instant? = null, val until: Instant? = null,
)
data class AssistantSite(
    val inputIndex: Int,
    val label: String,
    val zone: String,
    val resolution: String,
    val window: TimeResolution.Window? = null,
    val publicSelection: PublicChoice? = null,
)
data class IndexedChoice(val inputIndex: Int, val value: PublicChoice)
data class IndexedTimeChoice(val inputIndex: Int, val value: TimeResolution.Clarification)
data class AssistantDecision(
    val kind: String,
    val reason: String,
    val action: String? = null,
    val winnerIndex: Int? = null,
    val facts: List<String> = emptyList(),
)
data class PrecipitationState(val state: String, val firstWetAt: Instant? = null, val onsetAt: Instant? = null)
data class AssistantAnswer(
    val status: String,
    val sites: List<AssistantSite> = emptyList(),
    val facts: List<AssistantFact> = emptyList(),
    val gaps: List<AssistantGap> = emptyList(),
    val choices: List<IndexedChoice> = emptyList(),
    val timeChoices: List<IndexedTimeChoice> = emptyList(),
    val decision: AssistantDecision? = null,
    val policyVersion: String? = null,
    val precipitation: PrecipitationState? = null,
    val detailUrl: String? = null,
)
data class ReadEvidence(val facts: List<AssistantFact>, val gaps: List<AssistantGap>)

fun interface AssistantReader {
    suspend fun read(
        target: AssistantTarget,
        request: AssistantRead,
        window: TimeResolution.Window,
        metrics: Set<String>,
        requestAt: Instant,
    ): ReadEvidence
}

class AssistantEngine(
    private val reader: AssistantReader,
    private val clock: () -> Instant = Instant::now,
    private val catalog: AssistantCatalog = AssistantCatalog(),
    private val policy: AssistantPolicy = AssistantPolicy(),
    private val phrases: AssistantPhrases = AssistantPhrases(),
    private val nativePlaces: NativePublicPlaces? = null,
) {
    suspend fun read(request: AssistantRead): AssistantAnswer = execute(request, null)

    /**
     * Entry for the authenticated, in-app preview. The provider rechecks local identity or permission
     * immediately before the read. The target and the resulting answer remain in the app.
     */
    suspend fun readPrivate(request: AssistantRead, authorizedTarget: suspend () -> AssistantTarget?): AssistantAnswer =
        execute(request, authorizedTarget)

    private suspend fun execute(request: AssistantRead, authorizedTarget: (suspend () -> AssistantTarget?)?): AssistantAnswer {
        if (!request.valid()) return failure(request, "unsupported", "insufficient")
        val aliasGaps = request.places.mapIndexedNotNull { index, place ->
            if (place.name?.let(::isPrivateAlias) == true || place.locality?.let(::isPrivateLocality) == true) {
                AssistantGap("unknown_name", inputIndex = index)
            } else null
        }
        if (aliasGaps.isNotEmpty()) return failure(request, "needs_location", "unknown_name").copy(gaps = aliasGaps)
        val now = clock()
        val targets = mutableListOf<AssistantTarget>()
        val choices = mutableListOf<IndexedChoice>()
        val placeGaps = mutableListOf<AssistantGap>()
        var matched: PublicChoice? = null
        val physicalKeys = mutableSetOf<Triple<Double, Double, String>>()
        request.places.forEachIndexed { index, place ->
            val target = if (place.device != null) {
                if (request.places.size != 1 || authorizedTarget == null) return failure(request, "permission_required", "no_permission")
                authorizedTarget()?.takeIf { it.isPrivate }
                    ?: return failure(request, "permission_required", "unavailable_position")
            } else {
                val local = catalog.resolve(place, request.language, now)
                val selection = if (local.reason == "unknown_name" || local.reason == "expired_ref") {
                    nativePlaces?.onCatalogMiss(place, request.language, request.operation == ReadOperation.LOCATION) ?: local
                } else local
                matched = selection.matched
                choices += selection.choices.map { IndexedChoice(index, it) }
                selection.reason?.let { placeGaps += AssistantGap(it, inputIndex = index) }
                selection.target ?: return@forEachIndexed
            }
            if (!physicalKeys.add(Triple(target.latitude, target.longitude, target.zone))) {
                placeGaps += AssistantGap("ambiguous", inputIndex = index)
            }
            targets += target
        }
        if (placeGaps.isNotEmpty()) return failure(request, "needs_location", placeGaps.first().reason)
            .copy(choices = choices, gaps = placeGaps)
        if (request.operation == ReadOperation.LOCATION) {
            val target = targets.single()
            val label = target.displayLabel(request.language)
            val selection = if (target.isPrivate) null else matched ?: catalog.choice(target, now)
            return AssistantAnswer("ok", sites = listOf(AssistantSite(0, label, target.zone, target.resolution, publicSelection = selection)),
                detailUrl = detailUrl(target, request.operation.wire, null))
        }

        val time = checkNotNull(request.time)
        val results = targets.map { resolveTime(time, it.zone, now) }
        if (results.any { it == TimeResolution.Invalid }) return failure(request, "unsupported", "coverage_mismatch")
        val timeGaps = results.mapIndexedNotNull { index, result ->
            (result as? TimeResolution.Clarification)?.let { IndexedTimeChoice(index, it) }
        }
        if (timeGaps.isNotEmpty()) return failure(request, "needs_time", timeGaps.first().value.reason).copy(
            gaps = timeGaps.map { AssistantGap(it.value.reason, inputIndex = it.inputIndex) },
            timeChoices = timeGaps.filter { it.value.options.isNotEmpty() },
        )
        val sites = targets.mapIndexed { index, target ->
            AssistantSite(index, target.displayLabel(request.language), target.zone, target.resolution, results[index] as TimeResolution.Window)
        }
        val wanted = request.wanted(policy)
        if (wanted.isEmpty()) return failure(request, "unsupported", "approval_missing").copy(sites = sites)
        val data = sites.map { site -> reader.read(targets[site.inputIndex], request, checkNotNull(site.window), wanted, now) }
        val completedAt = clock()
        val airMetrics = wanted.intersect(pollutants)
        val facts = mutableListOf<AssistantFact>()
        val gaps = mutableListOf<AssistantGap>()
        data.forEachIndexed { index, result ->
            gaps += result.gaps.map { it.copy(inputIndex = index) }
            val window = checkNotNull(sites[index].window)
            val futureAir = window.takeIf { airMetrics.isNotEmpty() && time.kind != "now" && window.until > now }
                ?.copy(from = maxOf(now, window.from))
            val usable = result.facts.filter {
                val isAir = it.metric in pollutants || it.metric == "air_grade"
                val forecastWindow = if (isAir && futureAir != null) futureAir else window
                if (it.basis == "forecast" && !it.overlaps(forecastWindow) &&
                    !(request.operation == ReadOperation.PRECIPITATION && it.isPrecedingDry(window))) return@filter false
                if (isAir && request.operation == ReadOperation.COMPARE && time.kind != "now" &&
                    it.basis == "observed" && !it.overlaps(window)) return@filter false
                if (it.expiresAt > completedAt) true else {
                    gaps += AssistantGap("expired", it.metric, index)
                    false
                }
            }
            val remaining = 100 - facts.size
            if (usable.size > remaining) gaps += AssistantGap("budget", inputIndex = index)
            val retained = usable.take(remaining)
            if (futureAir != null) for (metric in airMetrics) {
                val covered = retained.any { fact ->
                    fact.metric == metric && fact.basis == "forecast" && fact.credit.isNotBlank() &&
                        fact.value?.let { it.isFinite() && it >= 0 } == true
                }
                val explained = gaps.any { it.essential && (it.inputIndex == index || it.inputIndex == null) &&
                    (it.metric == metric || it.metric == null) }
                if (!covered && !explained) gaps += AssistantGap("missing_field", metric, index)
            }
            facts += retained.mapIndexed { i, fact -> fact.copy(id = "fact_${index}_${i}", inputIndex = index) }
        }
        val precipitation = if (request.operation == ReadOperation.PRECIPITATION) {
            val window = checkNotNull(sites.single().window)
            val (state, coverageGaps) = precipitationEvidence(facts, window)
            gaps += coverageGaps
            if (state.onsetAt == null) facts.removeAll { it.isPrecedingDry(window) }
            state
        } else null
        val decision = if (request.operation == ReadOperation.ADVICE || request.operation == ReadOperation.COMPARE) {
            policy.evaluate(request, sites, facts, gaps, now)
        } else null
        if (decision?.kind == "abstain" && gaps.none { it.reason == decision.reason }) gaps += AssistantGap(decision.reason)
        val status = when {
            facts.isEmpty() -> "unavailable"
            gaps.isNotEmpty() -> "partial"
            else -> "ok"
        }
        return AssistantAnswer(status, sites, facts, gaps.distinct(), decision = decision,
            policyVersion = decision?.let { policy.version }, precipitation = precipitation.takeIf { facts.isNotEmpty() },
            detailUrl = if (facts.isEmpty()) null else targets.singleOrNull()?.let { detailUrl(it, request.operation.wire, request.selection) })
    }

    private fun AssistantTarget.displayLabel(language: String) =
        if (isPrivate) phrases.phrase(language, "labels", "privateLocation") else label

    private fun failure(request: AssistantRead, status: String, reason: String): AssistantAnswer {
        val decision = if (request.operation == ReadOperation.ADVICE || request.operation == ReadOperation.COMPARE) {
            AssistantDecision("abstain", reason, "abstain")
        } else null
        return AssistantAnswer(status, gaps = listOf(AssistantGap(reason)), decision = decision, policyVersion = decision?.let { policy.version })
    }
}
