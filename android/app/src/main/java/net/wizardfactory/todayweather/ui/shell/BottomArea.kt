package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.statusBarsIgnoringVisibility
import androidx.compose.foundation.layout.navigationBarsIgnoringVisibility
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Velocity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import android.view.ViewTreeObserver
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.core.domain.shell.BannerStrip
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
import net.wizardfactory.todayweather.core.domain.shell.Strip

/**
 * The anchored banner the shell hosts in its strip directly above the menu (#3259, #3270, specs/issue-3246.md BA-1 to BA-12), as the
 * app's [net.wizardfactory.todayweather.ads.TwAds] reports it: whether it [wanted]s a strip, whether it is [shown] in
 * the reserved one (then [content] is drawn), the adaptive banner's height for a strip width ([heightDp], both dp), and
 * [place], which hears the layout's strip: the width that fits (null: omitted, BA-7), the reserved width (null: none)
 * and whether something covers it (BA-6). [presented]: a full-screen ad covers the app, during which the shell reserves
 * or releases no strip but for a new window (#3297).
 */
class ShellBanner(
    val wanted: Boolean,
    val shown: Boolean,
    val heightDp: (Int) -> Int,
    val place: (slot: Strip?, reserved: Strip?, covered: Boolean) -> Unit,
    /**
     * Whether a full-screen ad is presented over the app now (from its presentation to its dismissal; #3297), read at the
     * moment the strip's reservation decides; a read in composition also follows its changes.
     */
    val presented: () -> Boolean = { false },
    /** The full-screen ad's presentation, delivered as it starts and ends (#3297); null: none. */
    val presentation: FullScreenPresentation? = null,
    val content: @Composable () -> Unit,
)

/**
 * The strip the shell has reserved (BA-3 to BA-6): it follows the layout's target only at a stable transition, with no
 * finger down and no scroll for [QUIET_MS] (the lift of a tap that opened a dialog, the end of a fling), through
 * [BannerStrip]. Touches come from [observeTouches] on the shell's root, scrolls from [scrolls] around the pages.
 */
@Stable
internal class StripReservation(
    private val scope: CoroutineScope,
    initial: Strip? = null,
    /** Whether a full-screen ad is presented over the app now, read at the moment of each decision (#3297). */
    private val presented: () -> Boolean = { false },
) : FullScreenPresentation.Listener {
    override fun presentationStarted() {}

    override fun presentationEnded() {}

    /** A presentation began before this reservation (a recreation under the ad). */
    fun presentationOngoing() {}

    private val machine = BannerStrip(initial) { protecting() }
    private var quietJob: Job? = null

    /** The reserved strip; null: none, the page's content padding covers the menu only (BA-10). */
    var reserved: Strip? by mutableStateOf(initial)
        private set

    /** The window of the last plan; the window the ad was presented over; whether the plans left it during the presentation. */
    private var window: Any? = null
    private var shownOver: Any? = null
    private var leftIt = false
    private var wasPresented = false

    /**
     * Whether the ad presented now covers the window it was presented over (#3297, CODEX-3348-4, -14): then no moment is
     * stable, so nothing is reserved or released. It is read when a decision is taken (the quiet timer included), not
     * from a value composition delivers. The presentation's window is the window of the last plan when it is first seen.
     * Once a plan is for another window, or the presentation began before this reservation's first plan (a recreation),
     * the viewport has changed anyway: plans apply as they normally do until the presentation ends.
     */
    private fun protecting(): Boolean {
        if (!presented() || leftIt) return false
        if (shownOver == null) {
            if (window == null) {
                leftIt = true
                return false
            }
            shownOver = window
        }
        return true
    }

    /**
     * The layout's plan: [strip] (null: none) for [window] (the real window: its size, insets and menu). It follows at a
     * stable transition ([BannerStrip]); the end of a presentation is like a lift, so the plan applies at the quiet moment
     * after it.
     */
    fun target(strip: Strip?, window: Any) {
        val now = presented()
        if (now) protecting()
        if (shownOver != null && window != shownOver) leftIt = true
        this.window = window
        if (wasPresented && !now) {
            shownOver = null
            leftIt = false
            machine.scrolled()
            restartQuiet()
        }
        wasPresented = now
        reserved = machine.target(strip)
    }

    fun touchDown() {
        quietJob?.cancel()
        machine.touchDown()
    }

    fun touchUp() {
        machine.touchUp()
        restartQuiet()
    }

    fun scrolled() {
        machine.scrolled()
        restartQuiet()
    }

    private fun restartQuiet() {
        quietJob?.cancel()
        quietJob = scope.launch {
            delay(QUIET_MS)
            reserved = machine.quiet()
        }
    }

    /** Every scroll of the content below, from a drag or a fling, without consuming any. */
    val scrolls = object : NestedScrollConnection {
        override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
            if (available != Offset.Zero) scrolled()
            return Offset.Zero
        }

        override suspend fun onPreFling(available: Velocity): Velocity {
            scrolled()
            return Velocity.Zero
        }

        override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
            scrolled()
            return Velocity.Zero
        }
    }

    companion object {
        /** How long nothing may move before the strip is reserved or released (a fling's start, a tap's dialog). */
        const val QUIET_MS = 300L
    }
}

/**
 * The shell's [StripReservation], whose strip survives the activity's recreation (#3270): the restored page then ends
 * with the same padding at its first frame, so its saved reading position is not cut short.
 */
@Composable
internal fun rememberStripReservation(presented: () -> Boolean = { false }): StripReservation {
    val scope = rememberCoroutineScope()
    val saved = rememberSaveable { mutableStateOf<IntArray?>(null) }
    val latest by rememberUpdatedState(presented)
    val reservation = remember(scope) { StripReservation(scope, saved.value?.let { Strip(it[0], it[1]) }) { latest() } }
    SideEffect { saved.value = reservation.reserved?.let { intArrayOf(it.widthDp, it.heightDp) } }
    return reservation
}

/** The system bars' insets the shell lays out with, in pixels: the status bar's top, the navigation bar's bottom and the sides. */
@Immutable
internal data class ShellBars(val top: Int, val bottom: Int, val left: Int, val right: Int)

/**
 * The [ShellBars] (#3297): the system bars' insets ignoring their visibility, so a window whose bars are hidden (a
 * full-screen ad over the app hides them) lays out as with them shown, while a real change (rotation, navigation mode,
 * a resize) applies at once. Compose reports a new activity's insets only after its first composition: after a
 * recreation that one composition takes the bars saved before it, as the menu's height and the reserved strip are, so the
 * restored page ends where it ended and its reading position at the end is not cut short.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun rememberShellBars(): ShellBars {
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val sides = WindowInsets.sides
    val now = ShellBars(WindowInsets.statusBarsIgnoringVisibility.getTop(density), WindowInsets.navigationBarsIgnoringVisibility.getBottom(density),
        sides.getLeft(density, direction), sides.getRight(density, direction))
    val kept = rememberSaveable(saver = KeptBars.Saver) { KeptBars(restored = null) }
    val bars = kept.restored ?: now
    SideEffect {
        kept.restored = null
        kept.used = bars
    }
    return bars
}

/** What [rememberShellBars] keeps: the bars saved before a recreation, for its first composition, and the last used. */
private class KeptBars(var restored: ShellBars?) {
    var used: ShellBars? = null

    companion object {
        val Saver: Saver<KeptBars, IntArray> = Saver(
            save = { kept -> kept.used?.let { intArrayOf(it.top, it.bottom, it.left, it.right) } },
            restore = { KeptBars(ShellBars(it[0], it[1], it[2], it[3])) },
        )
    }
}

/** Every finger on the shell, seen before any child handles it and never consumed: a touch in progress holds the strip. */
internal fun Modifier.observeTouches(reservation: StripReservation) = pointerInput(reservation) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        reservation.touchDown()
        try {
            do {
                val event = awaitPointerEvent(PointerEventPass.Initial)
            } while (event.changes.any { it.pressed })
        } finally {
            reservation.touchUp()
        }
    }
}

/** The dialogs, sheets and loading overlays drawn over the shell now; while any shows the banner is hidden (BA-6). */
@Stable
class BannerCovers {
    private var count by mutableIntStateOf(0)
    val any: Boolean get() = count > 0

    internal fun add() {
        count++
    }

    internal fun remove() {
        count--
    }
}

/** The shell's [BannerCovers]; null outside the shell (the start page has no banner). */
val LocalBannerCovers = compositionLocalOf<BannerCovers?> { null }

/** A dialog, sheet or loading overlay calls this while it shows: the banner is hidden under it and its strip released (BA-6). */
@Composable
fun CoverBanner() {
    val covers = LocalBannerCovers.current ?: return
    DisposableEffect(covers) {
        covers.add()
        onDispose { covers.remove() }
    }
}

/**
 * The keyboard's height from the window's bottom in pixels, from the root view's insets at each layout (0: none). On
 * API 24 to 29 Compose's `WindowInsets.ime` can stay empty while the window reports the keyboard (#3259, BA-11 on API
 * 24); the shell takes whichever is larger.
 */
@Composable
internal fun rememberWindowKeyboardPx(): Int {
    val view = LocalView.current
    var height by remember { mutableIntStateOf(0) }
    DisposableEffect(view) {
        fun read() {
            val insets = ViewCompat.getRootWindowInsets(view)
            height = if (insets?.isVisible(WindowInsetsCompat.Type.ime()) == true) insets.getInsets(WindowInsetsCompat.Type.ime()).bottom else 0
        }
        val listener = ViewTreeObserver.OnGlobalLayoutListener { read() }
        view.viewTreeObserver.addOnGlobalLayoutListener(listener)
        read()
        onDispose { view.viewTreeObserver.removeOnGlobalLayoutListener(listener) }
    }
    return height
}

/**
 * Whether the soft keyboard is up, the one answer the shell and its pages share (#3259, CODEX-3266-5): Compose's
 * `WindowInsets.isImeVisible`, or the window's own IME insets where Compose reports none (API 24 to 29).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun rememberKeyboardOpen(): Boolean = WindowInsets.isImeVisible || rememberWindowKeyboardPx() > 0
