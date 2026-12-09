package net.wizardfactory.todayweather.core.domain.shell

/**
 * The anchored banner's one decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; #3259,
 * #3270): a pure function of every current input, evaluated on each change, whose [Action] the banner's owner executes.
 *
 * A request needs all of: [Inputs.eligible] and [Inputs.wanted], not [Inputs.covered], a reserved strip laid out on
 * screen whose size the window has a slot of now ([Inputs.slotMatches]), its width without a no-fill in this activity
 * ([Inputs.noFillWidths]), the spacing deadline passed ([Inputs.requestNotBefore]) and the activity resumed
 * ([Inputs.resumed]). A loaded banner shows only while the same conditions (spacing and resume excepted) hold for its
 * strip; otherwise it is hidden and kept. A banner loading for the
 * reserved strip keeps it inert. Lost eligibility discards the banner and forgets the no-fills. A loading or loaded
 * banner is matched by width and height: the adaptive height can change at the same width (the window's height changed,
 * CODEX-3271-3), and a banner of the old size does not show in the new strip. The no-fill history is kept by width
 * (BA-4): a width that got no fill is not requested again at another height (as iOS, CODEX-3269-12).
 */
object BannerDecision {
    /** The banner's load: none, loading for a strip, or loaded for a strip. */
    sealed interface Load {
        data object None : Load
        data class Loading(val strip: Strip) : Load
        data class Loaded(val strip: Strip) : Load
    }

    data class Inputs(
        /** The strip the shell reserved and laid out (null: none). */
        val reserved: Strip?,
        /** The window has a slot of exactly the reserved strip now (a fling can keep a strip whose slot went, BA-5). */
        val slotMatches: Boolean,
        /** Consent permits requests and the switches are on; false discards. */
        val eligible: Boolean,
        /** The delay has passed and no page hides the banner (a full-screen ad's hold is [held], not this). */
        val wanted: Boolean,
        /** A keyboard, dialog, sheet, menu or editing covers the strip (BA-6). */
        val covered: Boolean,
        /** Widths whose load got no fill in this activity (BA-4). */
        val noFillWidths: Set<Int>,
        val load: Load,
        /** The previous request's time plus the spacing; null: no previous request. */
        val requestNotBefore: Long?,
        val now: Long,
        /**
         * The banner's activity is resumed (CODEX-3375-1): the Ads SDK gets a new request, and a spacing wait its timer,
         * only then; a paused activity's views were paused (`AdView.pause`), and its resume decides again. Showing or
         * hiding a loaded banner does not depend on it.
         */
        val resumed: Boolean,
        /** A full-screen ad holds the banner (PR-4): from its presentation to its end, closed or failed to show (#3372). */
        val held: Boolean = false,
    )

    sealed interface Action {
        /** Hide any banner (keeping a loaded one) and request one for [strip]. */
        data class Request(val strip: Strip) : Action
        /** Hide; decide again at [at] (the spacing deadline). */
        data class Wait(val at: Long) : Action
        /** Show the banner loaded for [strip]. */
        data class Show(val strip: Strip) : Action
        /** Hide; keep whatever is loaded or loading. */
        data object Hide : Action
        /** Hide, destroy the banner and forget the no-fills. */
        data object Discard : Action
        /** Hide while a full-screen ad holds the banner; keep the strip's plan and whatever is loaded or loading. */
        data object Held : Action
    }

    fun decide(inputs: Inputs): Action = with(inputs) {
        if (!eligible) return if (load != Load.None || noFillWidths.isNotEmpty()) Action.Discard else Action.Hide
        // PR-4, #3297 design F: the hold hides the view and requests nothing; the strip's plan (wantsStrip) and whatever
        // is loaded or loading stay, so the shell keeps the strip as for any wanted banner.
        if (held) return Action.Held
        val strip = reserved
        if (strip == null || !slotMatches || !wanted || covered || strip.widthDp in noFillWidths) return Action.Hide
        when (load) {
            Load.Loaded(strip) -> Action.Show(strip)
            Load.Loading(strip) -> Action.Hide
            // CODEX-3375-1: a request, or a wait for one, only from a resumed activity; until then whatever is loaded or
            // loading is kept, and no timer runs (the resume is an input of its own).
            else -> if (!resumed) Action.Hide
            else requestNotBefore?.takeIf { now < it }?.let { Action.Wait(it) } ?: Action.Request(strip)
        }
    }

    /** The banner wants the window's [slot]: while [wanted], any but a strip whose width got no fill. */
    fun wantsStrip(wanted: Boolean, slot: Strip?, noFillWidths: Set<Int>): Boolean =
        wanted && (slot == null || slot.widthDp !in noFillWidths)
}
