package net.wizardfactory.todayweather.core.domain.shell

import kotlin.math.floor
import kotlin.math.max

/** The window the shell lays out, in dp: its size, the status bar's height, the navigation bar's and the side insets together. */
data class WindowSize(val widthDp: Float, val heightDp: Float, val topInsetDp: Float, val bottomInsetDp: Float, val sideInsetsDp: Float)

/** A banner strip: the adaptive banner's width (the strip's inner width) and its height for that width, in whole dp. */
data class Strip(val widthDp: Int, val heightDp: Int)

/**
 * The strip the layout can host now ([slot]: the banner fits, BA-7; null: omitted) and the one it should reserve
 * ([target]: the slot while the banner is wanted and nothing hides it, BA-6).
 */
data class StripPlan(val slot: Strip?, val target: Strip?)

/**
 * The bottom stack of the shell (specs/issue-3246.md BA-1, BA-2, BA-7, BA-10, BA-11; #3270, design E: the banner in a fixed
 * space, as AdMob's banner guidance asks; #3392, AK 2026-12-09: a full-width tab bar, as YouTube Android). From the
 * window's bottom: the navigation bar's inset (counted once), the menu block (the opaque tab bar across the window's
 * inner width) and, while a banner strip is reserved, the [GAP_DP] above the bar and the banner above it, at the same
 * width. Every page's viewport ends at the stack's top, padded at its bottom by the stack's height less the keyboard
 * ([contentPaddingDp]); nothing of the page lies under the stack.
 */
object BottomArea {
    /** The shortest page viewport (status bar excluded, header included) that keeps a banner (BA-7); tunable on device. */
    const val MIN_VIEWPORT_DP = 360f

    /**
     * Non-interactive space between the banner and the tab bar (BA-2; AK, 2026-12-01: about 8 as in the reference),
     * part of the strip: without a banner the bar meets the page.
     */
    const val GAP_DP = 8f

    /** A tab's least width and height (BA-8). */
    const val TAB_TARGET_DP = 48f

    /**
     * The strip's inner width, which the banner is requested at and its adaptive height and BA-7 use (#3392): the window
     * without its side insets, the tab bar's width, in whole pixels at [density] as the layout gives it, whole dp
     * rounded down, so the banner never overflows the bar's edges.
     */
    fun stripWidthDp(window: WindowSize, density: Float = 1f): Int {
        val available = floor((window.widthDp - window.sideInsetsDp) * density + EPSILON).toInt()
        return max(0, floor(available / density + EPSILON).toInt())
    }

    /** Float error tolerated when pixels are turned back into dp. */
    private const val EPSILON = 0.001f

    /** What a reserved strip adds to the stack above the menu block: the gap and the banner. */
    fun stripDp(bannerHeightDp: Int): Float = GAP_DP + bannerHeightDp

    /**
     * The strip's area (BA-2): from the banner's top down to the tab bar, the window's inner width. A fixed space on
     * Android (design E): no page lies under it, so a touch beside or below the ad reaches nothing; the ad keeps its own.
     */
    fun guardDp(bannerHeightDp: Int): Float = bannerHeightDp + GAP_DP

    /** The stack's height: the menu block, the strip of a banner [bannerHeightDp] high (null: none, BA-10) and the inset. */
    fun heightDp(menuBlockDp: Float, bannerHeightDp: Int?, bottomInsetDp: Float): Float =
        menuBlockDp + (bannerHeightDp?.let(::stripDp) ?: 0f) + bottomInsetDp

    /** The visible page viewport (BA-7): the window under the status bar and above the stack. */
    fun viewportDp(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int?): Float =
        window.heightDp - window.topInsetDp - heightDp(menuBlockDp, bannerHeightDp, window.bottomInsetDp)

    /** BA-7: the banner stays only while the viewport keeps at least [MIN_VIEWPORT_DP] with it. */
    fun fits(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int): Boolean =
        viewportDp(window, menuBlockDp, bannerHeightDp) >= MIN_VIEWPORT_DP

    /**
     * The strips of a [window] whose menu block measured [menuBlockDp] (0: not measured yet), with the adaptive banner's
     * height for a width ([bannerHeightDp]), while the banner is [wanted] and while something [hidden] it (BA-6).
     */
    fun plan(window: WindowSize, menuBlockDp: Float, bannerHeightDp: (Int) -> Int, wanted: Boolean, hidden: Boolean, density: Float = 1f): StripPlan {
        val width = stripWidthDp(window, density)
        if (width <= 0 || menuBlockDp <= 0f) return StripPlan(null, null)
        val height = bannerHeightDp(width)
        val slot = Strip(width, height).takeIf { height > 0 && fits(window, menuBlockDp, height) }
        return StripPlan(slot, slot.takeIf { wanted && !hidden })
    }

    /**
     * BA-10, BA-11: the bottom content padding of every scrolling page, given the stack's height ([stackDp], with the
     * reserved strip, not the fill) and the keyboard's height from the window's bottom ([keyboardDp], 0: none). With the
     * keyboard up the page itself ends at the keyboard's top and the stack stays put under it, so only the part of the
     * stack above the keyboard needs padding.
     */
    fun contentPaddingDp(stackDp: Float, keyboardDp: Float): Float = max(0f, stackDp - max(0f, keyboardDp))
}

/**
 * Whether the layout reserves a banner strip (BA-3 to BA-6, BA-9, BA-10): [target] is what the layout asks for, the
 * reservation follows it only at a stable transition, when no touch is down and no scroll moved since the last quiet
 * period ([quiet], which the caller reports a fixed time after the last [touchUp] or [scrolled]). So a fill, a failure
 * or a hide inside a reserved strip never moves the content padding under a finger or a fling, and a strip comes back
 * only at such a moment. No moment is stable either while [held] answers true, read at the moment of each decision: a
 * full-screen ad presented over the window (#3297, CODEX-3348-4), so a change queued before it waits until after it.
 * A new width or height is a transition like any other. [initial] is the strip an earlier
 * instance had reserved (a recreated activity), kept until the layout asks for another, so a restored reading position is
 * not cut short by a page end without the strip's padding.
 */
class BannerStrip(initial: Strip? = null, private val held: () -> Boolean = { false }) {
    /** The strip the layout has now; null: none, the content padding covers the menu only. */
    var reserved: Strip? = initial
        private set
    private var wanted: Strip? = initial
    private var touching = false
    private var moving = false

    /** No touch is down and nothing has moved since the last quiet period. */
    val stable: Boolean get() = !touching && !moving && !held()

    /** The layout asks for [strip] (null: none); returns the reservation. */
    fun target(strip: Strip?): Strip? {
        wanted = strip
        return settle()
    }

    fun touchDown() {
        touching = true
    }

    /** The last finger lifted: a fling may follow, so the caller reports [quiet] after the quiet period. */
    fun touchUp() {
        touching = false
        moving = true
    }

    /** Content scrolled (a drag or a fling): the caller reports [quiet] after the quiet period. */
    fun scrolled() {
        moving = true
    }

    /** The quiet period after the last lift or scroll has passed; returns the reservation. */
    fun quiet(): Strip? {
        moving = false
        return settle()
    }

    private fun settle(): Strip? {
        if (stable && wanted != reserved) reserved = wanted
        return reserved
    }
}
