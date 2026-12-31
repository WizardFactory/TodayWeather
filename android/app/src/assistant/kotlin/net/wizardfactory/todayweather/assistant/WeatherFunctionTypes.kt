package net.wizardfactory.todayweather.assistant

import android.app.PendingIntent
import androidx.appfunctions.AppFunctionSerializable
import net.wizardfactory.todayweather.core.domain.assistant.AssistantPlace
import net.wizardfactory.todayweather.core.domain.assistant.AssistantTime

/** A public name, a public selection reference, or a private in-app location choice. */
@AppFunctionSerializable(isDescribedByKDoc = true)
data class FunctionPlace(
    /** Public place name. */
    val name: String? = null,
    /** Optional two-letter uppercase country code. */
    val country: String? = null,
    /** Optional public city or region hint. */
    val locality: String? = null,
    /** Short-lived reference issued by a public lookup. */
    val ref: String? = null,
    /** Use current or saved only when the user explicitly requests this location. Opens an authenticated app preview. */
    val device: String? = null,
) {
    internal fun domain() = AssistantPlace(name, country, locality, ref, device)
}

/** A now, instant, interval, or civil request. Civil times use the viewed site's zone unless zone is supplied. */
@AppFunctionSerializable(isDescribedByKDoc = true)
data class FunctionTime(
    val kind: String,
    /** Offset-bearing ISO instant for kind instant. */
    val at: String? = null,
    /** Inclusive ISO start for kind interval. */
    val from: String? = null,
    /** Exclusive ISO end for kind interval. */
    val until: String? = null,
    /** today, tomorrow, weekend or YYYY-MM-DD. */
    val day: String? = null,
    /** HH:mm for the civil start. */
    val clock: String? = null,
    /** Optional explicit IANA time zone. */
    val zone: String? = null,
    /** Exclusive civil end day at midnight unless endClock is supplied. */
    val endDay: String? = null,
    /** HH:mm for the exclusive end, with endDay. */
    val endClock: String? = null,
    /** earlier or later, only for a repeated civil clock. */
    val fold: String? = null,
) {
    internal fun domain() = AssistantTime(kind, at, from, until, day, clock, zone, endDay, endClock, fold)
}

/** Explicit display units override the app's local unit preferences. */
@AppFunctionSerializable(isDescribedByKDoc = true)
data class FunctionUnits(
    /** C or F. */
    val temperature: String? = null,
    /** m/s, km/h or mph. */
    val speed: String? = null,
    /** mm or in. */
    val precipitation: String? = null,
    /** airkorea, airkorea_who, airnow or aqicn. */
    val air: String? = null,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionChoice(
    val inputIndex: Int, val label: String, val ref: String, val expiresAt: String,
    val country: String? = null, val locality: String? = null,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionWindow(val zone: String, val from: String, val until: String, val localDate: String, val endLocalDate: String)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionSite(
    val inputIndex: Int, val label: String, val zone: String, val resolution: String,
    val window: FunctionWindow? = null, val ref: String? = null, val expiresAt: String? = null,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionTimeOption(val at: String, val offset: String)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionTimeChoice(
    val inputIndex: Int, val zone: String, val localDate: String, val clock: String, val options: List<FunctionTimeOption>,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionFact(
    val id: String, val inputIndex: Int, val metric: String, val unit: String, val coverage: String,
    val source: String, val credit: String, val basis: String, val from: String, val until: String,
    val retrievedAt: String, val expiresAt: String, val issuedAt: String? = null, val observedAt: String? = null,
    val value: Double? = null, val text: String? = null, val standard: String? = null, val statistic: String? = null,
    val pollutant: String? = null,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionGap(
    val reason: String, val essential: Boolean, val metric: String? = null, val inputIndex: Int? = null,
    val from: String? = null, val until: String? = null,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionDecision(
    val kind: String, val reason: String, val facts: List<String>, val action: String? = null, val winnerIndex: Int? = null,
)

@AppFunctionSerializable(isDescribedByKDoc = false)
data class FunctionPrecipitation(val state: String, val firstWetAt: String? = null, val onsetAt: String? = null)

/** Localized summary and provenance for a read. Preview destinations require a user action. */
@AppFunctionSerializable(isDescribedByKDoc = true)
data class FunctionAnswer(
    val status: String,
    val summary: String,
    val sites: List<FunctionSite>,
    val facts: List<FunctionFact>,
    val gaps: List<FunctionGap>,
    val choices: List<FunctionChoice>,
    val timeChoices: List<FunctionTimeChoice>,
    val policyVersion: String? = null,
    val decision: FunctionDecision? = null,
    val precipitation: FunctionPrecipitation? = null,
    /** Approved public link on link.todayweather.ai. */
    val detailUrl: String? = null,
    /** One-time user action. May request device credentials before showing weather in the app. */
    val privatePreview: PendingIntent? = null,
)

internal fun net.wizardfactory.todayweather.core.domain.assistant.AssistantAnswer.toFunctionAnswer(
    phrases: net.wizardfactory.todayweather.core.domain.assistant.AssistantPhrases, language: String, preview: PendingIntent?,
) = FunctionAnswer(status, phrases.summary(this, language),
    sites.map { site ->
        val window = site.window?.let { FunctionWindow(it.zone.id, it.from.toString(), it.until.toString(),
            it.localDate.toString(), it.endLocalDate.toString()) }
        FunctionSite(site.inputIndex, site.label, site.zone, site.resolution, window, site.publicSelection?.ref,
            site.publicSelection?.expiresAt?.toString())
    },
    facts.map { FunctionFact(it.id, it.inputIndex, it.metric, it.unit, it.coverage, it.source, it.credit, it.basis,
        it.from.toString(), it.until.toString(), it.retrievedAt.toString(), it.expiresAt.toString(), it.issuedAt?.toString(),
        it.observedAt?.toString(), it.value, it.text, it.standard, it.statistic, it.pollutant) },
    gaps.map { FunctionGap(it.reason, it.essential, it.metric, it.inputIndex, it.from?.toString(), it.until?.toString()) },
    choices.map { FunctionChoice(it.inputIndex, it.value.label, it.value.ref, it.value.expiresAt.toString(), it.value.country, it.value.locality) },
    timeChoices.map { choice ->
        val value = choice.value
        FunctionTimeChoice(choice.inputIndex, checkNotNull(value.zone), checkNotNull(value.day), checkNotNull(value.clock),
            value.options.map { FunctionTimeOption(it.at, it.offset) })
    },
    policyVersion,
    decision?.takeIf { status != "unavailable" || it.kind == "abstain" }
        ?.let { FunctionDecision(it.kind, it.reason, it.facts, it.action, it.winnerIndex) },
    precipitation?.takeIf { status != "unavailable" && facts.isNotEmpty() }
        ?.let { FunctionPrecipitation(it.state, it.firstWetAt?.toString(), it.onsetAt?.toString()) },
    detailUrl.takeUnless { status == "unavailable" }, preview.takeUnless { status == "unavailable" },
)
