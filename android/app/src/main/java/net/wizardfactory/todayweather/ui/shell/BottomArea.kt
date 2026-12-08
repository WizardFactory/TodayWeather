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
 * and whether something covers it (BA-6). [presentation]: a full-screen ad's, during which the shell reserves or releases
 * no strip over the window it covers (#3297).
 */
class ShellBanner(
    val wanted: Boolean,
    val shown: Boolean,
    val heightDp: (Int) -> Int,
    val place: (slot: Strip?, reserved: Strip?, covered: Boolean) -> Unit,
    /**
     * The presentation of a full-screen ad that covers this shell's activity (#3297, CODEX-3348-21), from its owner (App
     * Open's `AppOpenService`, for the activity's view model token): the shell's strip reservation listens to its start
     * and end, delivered at once, and reads whether one is under way when it is created; null: none.
     */
    val presentation: FullScreenPresentation? = null,
    val content: @Composable () -> Unit,
)

/**
 * The strip the shell has reserved (BA-3 to BA-6): it follows the layout's target only at a stable transition, with no
 * finger down and no scroll for [QUIET_MS] (the lift of a tap that opened a dialog, the end of a fling), through
 * [BannerStrip]. Touches come from [observeTouches] on the shell's root, scrolls from [scrolls] around the pages.
 *
 * The tab layer can be covered, and while it is covered over the window of the plans nothing is reserved or released
 * ([BannerStrip]'s hold), so the tab is found as it was left (its padding, so its reading position): a full-screen ad
 * presented over the activity (#3297) and a page over the tabs (BA-6, #3383, CODEX-3386-7). Each cover is held for the
 * window it began over: a plan for another window ends that cover's protection (the viewport changed anyway), and the
 * plans follow the rules as without it until the cover ends. A reservation created under a cover (a recreation) is not
 * protected by it: its saved strip was laid out in the window before. The two covers are independent; the strip changes
 * only when neither holds. Each end, an ad's or a page's (by a tap, Android back or a link), is followed by a quiet
 * period, so a plan that changed under the cover applies [QUIET_MS] after the tab shows again, never sooner; an
 * unchanged plan changes nothing. After a page's close that period protects the window the page was left in only: a
 * plan for another window applies as without a page (CODEX-3386-8, -9).
 */
@Stable
internal class StripReservation(private val scope: CoroutineScope, initial: Strip? = null) : FullScreenPresentation.Listener {
    /** The window of the last plan (its size, insets and menu). */
    private var window: Any? = null

    /**
     * The one state of a full-screen ad's presentation (#3297): the window it is presented over, [ELSEWHERE] while one is
     * presented but the plans are for another window (they changed during it, or this reservation was created under it),
     * or null: none. While it is the window of the plans nothing is reserved or released (BA-6).
     */
    private var presentedOver: Any? = null

    /**
     * The page over the tabs (#3383): the window it began over, [ELSEWHERE] once the plans are for another window (they
     * changed under it, or this reservation was created under it, a recreation), or null: none. While it is the window
     * of the plans nothing is reserved or released, as under an ad. After the page's close it stays, [pageClosed], for
     * the close's quiet period: the tab is found as it was left in that window, and only in that one.
     */
    private var pageOver: Any? = null

    /** The page has closed and [pageOver] holds the window it was left in until the next quiet moment. */
    private var pageClosed = false

    private val machine = BannerStrip(initial) { covers(presentedOver) || covers(pageOver) }

    /** [over] (an ad's or a page's cover) is over the window of the plans. */
    private fun covers(over: Any?) = over != null && over == window
    private var quietJob: Job? = null

    /** The reserved strip; null: none, the page's content padding covers the menu only (BA-10). */
    var reserved: Strip? by mutableStateOf(initial)
        private set

    /**
     * A presentation started, delivered at once by its owner (CODEX-3348-4, -17, -18, -19, -21): it covers the window
     * of the last plan, so nothing is reserved or released there until its end ([BannerStrip]'s hold). Timers keep their
     * deadlines (CODEX-3348-20).
     */
    override fun presentationStarted() {
        presentedOver = window ?: ELSEWHERE
    }

    /** It ended, dismissed or failed: a fresh quiet period starts, so the pending plan applies 300 ms after the end, never sooner. */
    override fun presentationEnded() {
        presentedOver = null
        scrolled()
    }

    /** A presentation began before this reservation's plans (a recreation under the ad): the viewport has changed anyway. */
    fun presentationOngoing() {
        presentedOver = ELSEWHERE
    }

    /**
     * The layout's plan: [strip] (null: none) for [window], with a page over the tabs shown or not ([overTabs]). It
     * follows at a stable transition ([BannerStrip]). The first plan with a page starts the page's cover over [window],
     * unless it is this reservation's first plan: then the page was shown before it (a recreation with the saved route)
     * and its strip was laid out in the window before, so the page protects nothing, as under an ad
     * ([presentationOngoing], CODEX-3386-8). The first plan without the page closes it: its cover goes on over the window
     * it was left in until the next quiet moment, [QUIET_MS] from the close or later (a touch, a scroll). A plan for
     * another window than the one an ad is presented over, or a page shown or just closed over, ends that cover's
     * protection: it and later ones follow the rules as without it, pending timers with their deadlines, until the cover
     * ends (CODEX-3348-14, -20, CODEX-3386-9).
     */
    fun target(strip: Strip?, window: Any, overTabs: Boolean = false) {
        if (presentedOver != null && presentedOver !== ELSEWHERE && presentedOver != window) presentedOver = ELSEWHERE
        if (pageOver != null && pageOver !== ELSEWHERE && pageOver != window) pageOver = ELSEWHERE
        if (overTabs) {
            pageClosed = false
            if (pageOver == null) pageOver = if (this.window == null) ELSEWHERE else window
        } else if (pageOver === ELSEWHERE) {
            pageOver = null
            pageClosed = false
        } else if (pageOver != null && !pageClosed) {
            pageClosed = true
            restartQuiet()
        }
        this.window = window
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
            if (pageClosed) {
                pageClosed = false
                pageOver = null
            }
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

        /** [presentedOver], [pageOver]: an ad is presented, or a page shown, but over another window than the plans'. */
        private val ELSEWHERE = Any()
    }
}

/**
 * The shell's [StripReservation], whose strip survives the activity's recreation (#3270): the restored page then ends
 * with the same padding at its first frame, so its saved reading position is not cut short.
 */
@Composable
internal fun rememberStripReservation(): StripReservation {
    val scope = rememberCoroutineScope()
    val saved = rememberSaveable { mutableStateOf<IntArray?>(null) }
    val reservation = remember(scope) { StripReservation(scope, saved.value?.let { Strip(it[0], it[1]) }) }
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
