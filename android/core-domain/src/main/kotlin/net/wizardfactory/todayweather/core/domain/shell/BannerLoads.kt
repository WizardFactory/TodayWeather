package net.wizardfactory.todayweather.core.domain.shell

/**
 * The anchored banner's requests against its strip (specs/issue-3246.md BA-3, BA-4, BA-7, BA-9; #3259): a banner is
 * requested only for a reserved strip and at that strip's width ([next] with the reserved width), so never during
 * `tw_banner_delay_seconds` (the strip is not wanted then), and at least [spacingMs] after the previous request
 * ([Action.Wait]). A request still waiting when the strip goes is dropped; one waiting when the width changes follows the
 * new width. A load that fails (no fill) is not retried at its width, so the banner no longer [wantsStrip] of that width;
 * a strip of another width may request again. Lost eligibility discards everything and forgets the failure. Answers for
 * another width or after a discard count for nothing.
 */
class BannerLoads(private val spacingMs: Long) {
    sealed interface State {
        data object Idle : State
        data class Waiting(val widthDp: Int) : State
        data class Loading(val widthDp: Int) : State
        data class Loaded(val widthDp: Int) : State
    }

    sealed interface Action {
        data object None : Action
        /** Request a banner of this width now, destroying any other. */
        data class Request(val widthDp: Int) : Action
        /** Destroy any banner and call [next] again after [ms]; a banner of [widthDp] is due then. */
        data class Wait(val widthDp: Int, val ms: Long) : Action
        /** Drop the waiting request's timer. */
        data object Cancel : Action
        /** Destroy the banner and any waiting request. */
        data object Discard : Action
    }

    var state: State = State.Idle
        private set
    private var failedWidth: Int? = null
    private var lastRequestAt: Long? = null

    /** The banner wants a strip [slot] wide: any but one whose load failed. */
    fun wantsStrip(slot: Int?): Boolean = failedWidth == null || slot != failedWidth

    /** What to do now with the strip [reserved] (null: none), while the banner is [eligible]. */
    fun next(reserved: Int?, eligible: Boolean, now: Long): Action {
        if (!eligible) {
            val had = state != State.Idle || failedWidth != null
            state = State.Idle
            failedWidth = null
            return if (had) Action.Discard else Action.None
        }
        return when (val current = state) {
            State.Idle -> if (reserved == null || reserved == failedWidth) Action.None else start(reserved, now)
            is State.Waiting -> if (reserved == null || reserved == failedWidth) {
                state = State.Idle
                Action.Cancel
            } else {
                start(reserved, now)
            }
            is State.Loading -> if (reserved == null || reserved == current.widthDp) Action.None else start(reserved, now)
            is State.Loaded -> if (reserved == null || reserved == current.widthDp) Action.None else start(reserved, now)
        }
    }

    fun loaded(widthDp: Int) {
        if (state == State.Loading(widthDp)) state = State.Loaded(widthDp)
    }

    fun failed(widthDp: Int) {
        if (state != State.Loading(widthDp)) return
        state = State.Idle
        failedWidth = widthDp
    }

    /** A new activity: no banner and no failure; the spacing stays. */
    fun reset() {
        state = State.Idle
        failedWidth = null
    }

    private fun start(widthDp: Int, now: Long): Action {
        val wait = lastRequestAt?.let { spacingMs - (now - it) } ?: 0
        if (wait > 0) {
            state = State.Waiting(widthDp)
            return Action.Wait(widthDp, wait)
        }
        state = State.Loading(widthDp)
        lastRequestAt = now
        return Action.Request(widthDp)
    }
}
