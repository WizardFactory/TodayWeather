package net.wizardfactory.todayweather.core.domain.shell

import kotlin.math.max
import kotlin.math.roundToInt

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
 *
 * Lengths are counted once in the pixels the layout gives them at the window's density (CODEX-3393-1, -3): the window,
 * its bars and the measured menu block are whole pixels, which their dp carry; the strip is [stripPx] high, the gap and
 * the banner rounded together as the layout rounds a dp length; the request's width is the widest whole dp whose ad the
 * Ads SDK lays out within the strip's pixels ([stripWidthDp]). BA-7, the stack's height and the layout use these pixels,
 * so the viewport BA-7 keeps is the one on screen.
 */
object BottomArea {
    /** The shortest page viewport (status bar excluded, header included) that keeps a banner (BA-7); tunable on device. */
    const val MIN_VIEWPORT_DP = 360f

    /**
     * Non-interactive space between the banner and the tab bar (BA-2; AK, 2026-12-10: tightened from 8 dp to 4 dp to
     * match the AdMob iOS reference screenshot), part of the strip: without a banner the bar meets the page.
     */
    const val GAP_DP = 4f

    /** A tab's least width and height (BA-8). */
    const val TAB_TARGET_DP = 48f

    /** The whole pixels the layout gives a [dp] length at [density] (Compose's `Dp.roundToPx`: the product, rounded). */
    fun px(dp: Float, density: Float): Int = (dp * density).roundToInt()

    /**
     * The pixels the Ads SDK lays an ad of [dp] out at (AdMob 25.3.0, `AdSize.getWidthInPixels`/`getHeightInPixels`:
     * `(int) TypedValue.applyDimension(COMPLEX_UNIT_DIP, dp, metrics)`, the float product with the density, truncated).
     */
    fun adPx(dp: Int, density: Float): Int = (dp.toFloat() * density).toInt()

    /**
     * The width the banner is requested at, which its adaptive height and BA-7 use (#3392, CODEX-3393-1): the widest whole
     * dp whose ad the Ads SDK lays out ([adPx]) no wider than the strip's pixels, the window without its side insets, the
     * tab bar's width. One dp more would be wider than the strip. The SDK centers the ad in its view, which fills the
     * strip (BaseAdView.onLayout), so the pixels left over, fewer than one dp's, lie at its sides, the odd one on the right.
     */
    fun stripWidthDp(window: WindowSize, density: Float = 1f): Int {
        val pixels = px(window.widthDp - window.sideInsetsDp, density)
        if (pixels <= 0) return 0
        var dp = ((pixels + 1) / density).toInt() + 1
        while (dp > 0 && adPx(dp, density) > pixels) dp--
        return dp
    }

    /**
     * The strip's height in the layout's pixels (CODEX-3393-3): the gap and a banner [bannerHeightDp] high, rounded together
     * as the layout rounds the strip's dp. The strip is laid out at these pixels and BA-7 counts them.
     */
    fun stripPx(bannerHeightDp: Int, density: Float = 1f): Int = px(GAP_DP + bannerHeightDp, density)

    /** What a reserved strip adds to the stack above the menu block, the gap and the banner: [stripPx] in dp. */
    fun stripDp(bannerHeightDp: Int, density: Float = 1f): Float = stripPx(bannerHeightDp, density) / density

    /**
     * The strip's area (BA-2): from the banner's top down to the tab bar, the window's inner width, [stripPx] high. A fixed
     * space on Android (design E): no page lies under it, so a touch beside or below the ad reaches nothing; the ad keeps
     * its own.
     */
    fun guardDp(bannerHeightDp: Int, density: Float = 1f): Float = stripDp(bannerHeightDp, density)

    /** The stack's height in pixels: the menu block, the strip of a banner [bannerHeightDp] high (null: none, BA-10) and the inset. */
    fun heightPx(menuBlockDp: Float, bannerHeightDp: Int?, bottomInsetDp: Float, density: Float = 1f): Int =
        px(menuBlockDp, density) + (bannerHeightDp?.let { stripPx(it, density) } ?: 0) + px(bottomInsetDp, density)

    /** [heightPx] in dp, which the layout turns back into the same pixels. */
    fun heightDp(menuBlockDp: Float, bannerHeightDp: Int?, bottomInsetDp: Float, density: Float = 1f): Float =
        heightPx(menuBlockDp, bannerHeightDp, bottomInsetDp, density) / density

    /** The visible page viewport (BA-7) in pixels: the window under the status bar and above the stack. */
    fun viewportPx(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int?, density: Float = 1f): Int =
        px(window.heightDp, density) - px(window.topInsetDp, density) - heightPx(menuBlockDp, bannerHeightDp, window.bottomInsetDp, density)

    /** [viewportPx] in dp. */
    fun viewportDp(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int?, density: Float = 1f): Float =
        viewportPx(window, menuBlockDp, bannerHeightDp, density) / density

    /** BA-7: the banner stays only while the viewport keeps at least [MIN_VIEWPORT_DP] with it, in the layout's pixels. */
    fun fits(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int, density: Float = 1f): Boolean =
        viewportPx(window, menuBlockDp, bannerHeightDp, density) + EPSILON >= MIN_VIEWPORT_DP * density

    /**
     * BA-7 as a layout pass sees it (CODEX-3396-7): [areaPx] is the height under the status bar down to the window's bottom,
     * [menuBlockPx] the bar as that pass measures it; the same pixels as [fits] for the window they come from.
     */
    fun fitsAbove(areaPx: Int, menuBlockPx: Int, bannerHeightDp: Int, bottomInsetDp: Float, density: Float = 1f): Boolean =
        areaPx - heightPx(menuBlockPx / density, bannerHeightDp, bottomInsetDp, density) + EPSILON >= MIN_VIEWPORT_DP * density

    /** Float error tolerated when pixels are compared with a length in dp. */
    private const val EPSILON = 0.001f

    /**
     * The strips of a [window] whose menu block measured [menuBlockDp] (0: not measured yet), with the adaptive banner's
     * height for a width ([bannerHeightDp]), while the banner is [wanted] and while something [hidden] it (BA-6).
     */
    fun plan(window: WindowSize, menuBlockDp: Float, bannerHeightDp: (Int) -> Int, wanted: Boolean, hidden: Boolean, density: Float = 1f): StripPlan {
        val width = stripWidthDp(window, density)
        if (width <= 0 || menuBlockDp <= 0f) return StripPlan(null, null)
        val height = bannerHeightDp(width)
        val slot = Strip(width, height).takeIf { height > 0 && fits(window, menuBlockDp, height, density) }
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
