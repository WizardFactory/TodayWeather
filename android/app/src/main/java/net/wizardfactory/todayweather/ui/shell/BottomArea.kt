package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.statusBarsIgnoringVisibility
import androidx.compose.foundation.layout.navigationBarsIgnoringVisibility
import androidx.compose.foundation.layout.tappableElementIgnoringVisibility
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

    private val machine = BannerStrip(initial) { presentedOver != null && presentedOver == window }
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
     * The layout's plan: [strip] (null: none) for [window]. It follows at a stable transition ([BannerStrip]). A plan for
     * another window than the one an ad is presented over only ends the protection: it and later ones follow the rules
     * as without an ad, pending timers with their deadlines, until the presentation ends (CODEX-3348-14, -20).
     */
    fun target(strip: Strip?, window: Any) {
        if (presentedOver != null && presentedOver !== ELSEWHERE && presentedOver != window) presentedOver = ELSEWHERE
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

        /** [presentedOver]: an ad is presented, but over another window than the plans'. */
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

/**
 * The system bars' insets the shell lays out with, in pixels: the status bar's top, the navigation bar's bottom and the
 * sides, and the bottom of what takes touches there ([tappableBottom]: the three-button navigation bar's height; 0 with
 * gesture navigation, whose handle leaves touches to the app).
 */
@Immutable
internal data class ShellBars(val top: Int, val bottom: Int, val left: Int, val right: Int, val tappableBottom: Int = bottom) {
    /** Gesture navigation: a navigation inset that takes no touches, under which the tab bar's color runs (#3392). */
    val gestures: Boolean get() = bottom > 0 && tappableBottom == 0
}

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
        sides.getLeft(density, direction), sides.getRight(density, direction), WindowInsets.tappableElementIgnoringVisibility.getBottom(density))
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
            save = { kept -> kept.used?.let { intArrayOf(it.top, it.bottom, it.left, it.right, it.tappableBottom) } },
            restore = { KeptBars(ShellBars(it[0], it[1], it[2], it[3], it.getOrElse(4) { _ -> it[1] })) },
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

/**
 * The dialogs, sheets and loading overlays drawn over the shell now, by where they are composed (#3383). Those of the
 * tabs ([any]: the app's popups, the tab's, the exit question) hide the banner and release the tab's strip (BA-6), also
 * while a page shows over the tabs. Those inside a page over the tabs ([inPage]: the alarm page's time picker, the
 * nationwide pages' loading) are the page's: the page already hides the banner and is no input of the tab's strip, so
 * neither reads them (CODEX-3386-12, -15); only the accessibility focus does, for what covers the page's layer.
 */
@Stable
class BannerCovers {
    private var tabs by mutableIntStateOf(0)
    private var page by mutableIntStateOf(0)

    /** A cover composed outside every page over the tabs shows: the banner is hidden. */
    val any: Boolean get() = tabs > 0

    /** A cover composed inside a page over the tabs shows. */
    val inPage: Boolean get() = page > 0

    internal fun add(inPage: Boolean) {
        if (inPage) page++ else tabs++
    }

    internal fun remove(inPage: Boolean) {
        if (inPage) page-- else tabs--
    }
}

/** The shell's [BannerCovers]; null outside the shell (the start page has no banner). */
val LocalBannerCovers = compositionLocalOf<BannerCovers?> { null }

/**
 * A dialog, sheet or loading overlay calls this while it shows: the banner is hidden under it and its strip released
 * (BA-6). Composed inside a page over the tabs ([LocalInOverlay], fixed where the shell composes the page) it is the
 * page's and hides nothing more than the page does ([BannerCovers]); which it is follows its place in the composition,
 * which does not change while it shows.
 */
@Composable
fun CoverBanner() {
    val covers = LocalBannerCovers.current ?: return
    val inPage = LocalInOverlay.current
    DisposableEffect(covers, inPage) {
        covers.add(inPage)
        onDispose { covers.remove(inPage) }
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
