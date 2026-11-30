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
 * The bottom area the shell owns below the page viewport (specs/issue-3246.md BA-1, BA-2, BA-7, BA-10, BA-11; #3259):
 * the menu block (the rounded menu with [MENU_PADDING_DP] above and below it), then, while a banner strip is reserved,
 * the rest of the [GAP_DP] gap, the banner and [STRIP_BOTTOM_DP], then the navigation bar's inset, counted once. Menu and
 * strip keep [MARGIN_DP] from the sides of the window without its side insets. Pages add no spacer of their own.
 */
object BottomArea {
    /** The shortest page viewport (status bar excluded, header included) that keeps a banner (BA-7); tunable on device. */
    const val MIN_VIEWPORT_DP = 360f

    /** The shell's horizontal margins around the menu and the strip (BA-2 starting value). */
    const val MARGIN_DP = 16f

    /** Space above and below the menu's surface inside the bottom area. */
    const val MENU_PADDING_DP = 8f

    /** Non-interactive space between the menu's surface and the banner (BA-2 starting value). */
    const val GAP_DP = 16f

    /** Non-interactive space between the banner and the navigation bar. */
    const val STRIP_BOTTOM_DP = 8f

    /** The strip's inner width, which the banner is requested at: the window without its side insets and both margins, whole dp. */
    fun stripWidthDp(window: WindowSize): Int = max(0, floor(window.widthDp - window.sideInsetsDp - 2 * MARGIN_DP).toInt())

    /** What a reserved strip adds under the menu block: the rest of the gap, the banner and its bottom margin. */
    fun stripDp(bannerHeightDp: Int): Float = GAP_DP - MENU_PADDING_DP + bannerHeightDp + STRIP_BOTTOM_DP

    /** The bottom area's height: the menu block, the strip of a banner [bannerHeightDp] high (null: none, BA-10) and the inset. */
    fun heightDp(menuBlockDp: Float, bannerHeightDp: Int?, bottomInsetDp: Float): Float =
        menuBlockDp + (bannerHeightDp?.let(::stripDp) ?: 0f) + bottomInsetDp

    /** The page viewport: the window under the status bar and above the bottom area. */
    fun viewportDp(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int?): Float =
        window.heightDp - window.topInsetDp - heightDp(menuBlockDp, bannerHeightDp, window.bottomInsetDp)

    /** BA-7: the banner stays only while the viewport keeps at least [MIN_VIEWPORT_DP] with it. */
    fun fits(window: WindowSize, menuBlockDp: Float, bannerHeightDp: Int): Boolean =
        viewportDp(window, menuBlockDp, bannerHeightDp) >= MIN_VIEWPORT_DP

    /**
     * The strips of a [window] whose menu block measured [menuBlockDp] (0: not measured yet), with the adaptive banner's
     * height for a width ([bannerHeightDp]), while the banner is [wanted] and while something [hidden] it (BA-6).
     */
    fun plan(window: WindowSize, menuBlockDp: Float, bannerHeightDp: (Int) -> Int, wanted: Boolean, hidden: Boolean): StripPlan {
        val width = stripWidthDp(window)
        if (width <= 0 || menuBlockDp <= 0f) return StripPlan(null, null)
        val height = bannerHeightDp(width)
        val slot = Strip(width, height).takeIf { height > 0 && fits(window, menuBlockDp, height) }
        return StripPlan(slot, slot.takeIf { wanted && !hidden })
    }

    /**
     * BA-11: the padding that ends the viewport at the keyboard's top, given the keyboard's height from the window's
     * bottom ([imeDp]) and what lies under the page already ([belowPageDp]: the bottom area). The bottom area stays put
     * under the keyboard.
     */
    fun keyboardPaddingDp(imeDp: Float, belowPageDp: Float): Float = max(0f, imeDp - belowPageDp)
}

/**
 * Whether the layout reserves a banner strip (BA-3 to BA-6, BA-9, BA-10): [target] is what the layout asks for, the
 * reservation follows it only at a stable transition, when no touch is down and no scroll moved since the last quiet
 * period ([quiet], which the caller reports a fixed time after the last [touchUp] or [scrolled]). So a fill, a failure
 * or a hide inside a reserved strip never moves the menu under a finger or a fling, and a strip comes back only at such a
 * moment. A new width or height is a transition like any other.
 */
class BannerStrip {
    /** The strip the layout has now; null: none, the viewport extends to the menu. */
    var reserved: Strip? = null
        private set
    private var wanted: Strip? = null
    private var touching = false
    private var moving = false

    /** No touch is down and nothing has moved since the last quiet period. */
    val stable: Boolean get() = !touching && !moving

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
