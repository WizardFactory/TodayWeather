package net.wizardfactory.todayweather.core.domain.shell

/**
 * The anchored banner's one decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; #3259):
 * a pure function of every current input, evaluated on each change, whose [Action] the banner's owner executes.
 *
 * A request needs all of: [Inputs.eligible] and [Inputs.wanted], not [Inputs.covered], a reserved strip whose width the
 * window has a slot of now ([Inputs.slotMatches]), that width without a no-fill in this activity
 * ([Inputs.noFillWidths]), and the spacing deadline passed ([Inputs.requestNotBefore]). A loaded banner shows only while
 * the same conditions (spacing excepted) hold for its width; otherwise it is hidden and kept. A banner loading at the
 * reserved width keeps the strip inert. Lost eligibility discards the banner and forgets the no-fills.
 */
object BannerDecision {
    /** The banner's load: none, loading at a width, or loaded at a width. */
    sealed interface Load {
        data object None : Load
        data class Loading(val widthDp: Int) : Load
        data class Loaded(val widthDp: Int) : Load
    }

    data class Inputs(
        /** The strip the shell reserved (null: none). */
        val reservedWidthDp: Int?,
        /** The window has a slot of exactly the reserved width now (a fling can keep a strip whose slot went, BA-5). */
        val slotMatches: Boolean,
        /** Consent permits requests and the switches are on; false discards. */
        val eligible: Boolean,
        /** The delay has passed, no page hides the banner and no full-screen ad covers the app. */
        val wanted: Boolean,
        /** A keyboard, dialog, menu or editing covers the strip (BA-6). */
        val covered: Boolean,
        /** Widths whose load got no fill in this activity (BA-4). */
        val noFillWidths: Set<Int>,
        val load: Load,
        /** The previous request's time plus the spacing; null: no previous request. */
        val requestNotBefore: Long?,
        val now: Long,
    )

    sealed interface Action {
        /** Hide any banner (keeping a loaded one) and request one of [widthDp]. */
        data class Request(val widthDp: Int) : Action
        /** Hide; decide again at [at] (the spacing deadline). */
        data class Wait(val at: Long) : Action
        /** Show the banner loaded at [widthDp]. */
        data class Show(val widthDp: Int) : Action
        /** Hide; keep whatever is loaded or loading. */
        data object Hide : Action
        /** Hide, destroy the banner and forget the no-fills. */
        data object Discard : Action
    }

    fun decide(inputs: Inputs): Action = with(inputs) {
        if (!eligible) return if (load != Load.None || noFillWidths.isNotEmpty()) Action.Discard else Action.Hide
        val width = reservedWidthDp
        if (width == null || !slotMatches || !wanted || covered || width in noFillWidths) return Action.Hide
        when (load) {
            Load.Loaded(width) -> Action.Show(width)
            Load.Loading(width) -> Action.Hide
            else -> requestNotBefore?.takeIf { now < it }?.let { Action.Wait(it) } ?: Action.Request(width)
        }
    }

    /** The banner wants a strip [slotWidthDp] wide: while [wanted], any but a width whose load got no fill. */
    fun wantsStrip(wanted: Boolean, slotWidthDp: Int?, noFillWidths: Set<Int>): Boolean =
        wanted && (slotWidthDp == null || slotWidthDp !in noFillWidths)
}
