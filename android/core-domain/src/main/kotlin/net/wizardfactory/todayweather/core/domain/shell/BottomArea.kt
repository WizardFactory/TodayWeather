package net.wizardfactory.todayweather.core.domain.shell

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlin.math.max
import kotlin.math.min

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
 * The floating bottom stack of the shell (specs/issue-3246.md BA-1, BA-2, BA-7, BA-10, BA-11; #3270, AK 2026-12-02,
 * design E: the banner in a fixed space and an opaque menu, as AdMob's banner guidance asks). From the window's bottom:
 * the navigation bar's inset (counted once), the menu block (the opaque rounded menu with [MENU_PADDING_DP] above and
 * below it) and, while a banner strip is reserved, the banner directly above the menu, the menu block's top padding being
 * the [GAP_DP] between them. Menu and banner keep [MARGIN_DP] from the sides of the window without its side insets and
 * are at most [MENU_MAX_WIDTH_DP] wide. Every page's viewport ends at the stack's top, padded at its bottom by the
 * stack's height less the keyboard ([contentPaddingDp]); nothing of the page lies under the stack.
 */
object BottomArea {
    /** The shortest page viewport (status bar excluded, header included) that keeps a banner (BA-7); tunable on device. */
    const val MIN_VIEWPORT_DP = 360f

    /** The shell's horizontal margins around the menu and the strip (BA-2 starting value). */
    const val MARGIN_DP = 16f

    /** The rounded menu's widest surface (BA-8), which the banner matches: on a wider window both stay centered at this width. */
    const val MENU_MAX_WIDTH_DP = 600f

    /** Space above and below the menu's surface in the stack. */
    const val MENU_PADDING_DP = 8f

    /**
     * Non-interactive space between the banner and the menu's surface (BA-2; AK, 2026-12-01: about 8 as in the
     * reference): the menu block's top padding.
     */
    const val GAP_DP = 8f

    /** A tab's least width (BA-8), the space between tabs and the menu surface's inset at each side, as the menu lays them out. */
    const val TAB_TARGET_DP = 48f
    const val TAB_SPACING_DP = 2f
    const val MENU_INSET_DP = 4f

    /** The narrowest menu: four 48 dp targets, 2 dp between them and the surface's 4 dp inset at each side (BA-8). */
    const val MENU_LEAST_DP = 4 * TAB_TARGET_DP + 3 * TAB_SPACING_DP + 2 * MENU_INSET_DP

    /**
     * [MENU_LEAST_DP] in whole pixels at [density], from the parts the menu's row lays out (CODEX-3271-5, round 3): the two
     * insets and the three spaces rounded as Compose rounds a dp to pixels, and four tabs of 48 dp rounded up, so the row's
     * weights give each tab at least 48 dp.
     */
    fun menuLeastPx(density: Float): Int =
        2 * (MENU_INSET_DP * density).roundToInt() + 3 * (TAB_SPACING_DP * density).roundToInt() + 4 * ceil(TAB_TARGET_DP * density - EPSILON).toInt()

    /**
     * The margin at each side of the menu and the banner: [MARGIN_DP], less in a window too narrow for [MENU_LEAST_DP]
     * with it (CODEX-3271-5), never below 0. In dp, for the model; the layout uses [menuPixels].
     */
    fun menuMarginDp(window: WindowSize): Float =
        ((window.widthDp - window.sideInsetsDp - MENU_LEAST_DP) / 2).coerceIn(0f, MARGIN_DP)

    /** The menu's width: the window without its side insets and both margins, up to [MENU_MAX_WIDTH_DP]. */
    fun menuWidthDp(window: WindowSize): Float =
        max(0f, min(MENU_MAX_WIDTH_DP, window.widthDp - window.sideInsetsDp - 2 * menuMarginDp(window)))

    /** The menu's and the banner's box in the pixels of the space beside the side insets: left edge and width. */
    data class MenuPixels(val leftPx: Int, val widthPx: Int)

    /**
     * The one pixel computation of the menu's and the banner's box (CODEX-3271-5, round 2), in [availablePx] (the window
     * without its side insets) at [density]: the [MARGIN_DP] margins rounded to whole pixels while the menu keeps at least
     * [MENU_LEAST_DP] rounded up (so each of the four tabs keeps 48 dp), at most [MENU_MAX_WIDTH_DP]; in a narrower window
     * the menu takes [MENU_LEAST_DP] and the margins share the rest, the odd pixel going to the right one. The menu and the
     * banner are laid out in this box, so their edges are the same pixels.
     */
    fun menuPixels(availablePx: Int, density: Float): MenuPixels {
        val least = menuLeastPx(density)
        val margin = (MARGIN_DP * density).roundToInt()
        val cap = (MENU_MAX_WIDTH_DP * density).roundToInt()
        val width = if (availablePx - 2 * margin >= least) min(cap, availablePx - 2 * margin) else min(availablePx, least)
        val box = max(0, width)
        return MenuPixels((availablePx - box) / 2, box)
    }

    /**
     * The strip's inner width, which the banner is requested at and its adaptive height and BA-7 use: the menu's width
     * ([menuPixels], the one computation for both) at [density], whole dp rounded down.
     */
    fun stripWidthDp(window: WindowSize, density: Float = 1f): Int {
        val available = floor((window.widthDp - window.sideInsetsDp) * density + EPSILON).toInt()
        return floor(menuPixels(available, density).widthPx / density + EPSILON).toInt()
    }

    /** Float error tolerated when pixels are turned back into dp. */
    private const val EPSILON = 0.001f

    /** What a reserved strip adds to the stack above the menu block: the rest of the gap (none) and the banner. */
    fun stripDp(bannerHeightDp: Int): Float = GAP_DP - MENU_PADDING_DP + bannerHeightDp

    /**
     * The strip's area (BA-2): from the banner's top down to the menu's surface, the window's width. A fixed space on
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
 * A new width or height is a transition like any other. The action that covers the whole stack (a page over the tabs
 * opens, [target]'s `covered` turning true, #3383) releases the strip with it, touch or not: the page hides the change
 * (BA-5's release with the user action that hides the banner). A release the action could not make (a full-screen ad
 * [held] the window) waits like any other for a stable transition, after the ad's quiet period. [initial] is the strip an earlier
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
    private var covered = false

    /** No touch is down and nothing has moved since the last quiet period. */
    val stable: Boolean get() = !touching && !moving && !held()

    /**
     * The layout asks for [strip] (null: none); returns the reservation. [covered]: a page covers the whole stack. The
     * call where it turns true is the covering action, whose release (null) applies at once, without a stable
     * transition, unless [held]; later calls while covered follow the stable rule.
     */
    fun target(strip: Strip?, covered: Boolean = false): Strip? {
        wanted = strip
        val covering = covered && !this.covered
        this.covered = covered
        if (covering && strip == null && !held()) reserved = null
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
