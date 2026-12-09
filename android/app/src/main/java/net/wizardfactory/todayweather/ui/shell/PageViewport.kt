package net.wizardfactory.todayweather.ui.shell

import android.graphics.Rect
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot

/**
 * The shell's pages and their scrolls (#3270, design E). Each page's viewport ends at the stack's top; when a strip is
 * reserved it shrinks at a stable transition. Compose keeps the input-focused child in view; this keeps the node with the
 * platform's accessibility focus shown (rounds 10 to 12, CODEX-3271-20, -23, -34, -37, -39):
 *
 * - Every vertically scrolling page registers its [ScrollState] and its viewport while it is composed ([scrollOwner]):
 *   the tab's page on the tab layer, a page over the tabs on the layer above, which wins.
 * - At the padding change, in the shell's composition and before the shrunken viewport is laid out, the node is read from
 *   the compose view's public `AccessibilityNodeProvider.findFocus(FOCUS_ACCESSIBILITY)`. A layer under a surface the
 *   registry does not hold (the side menu while it is composed, also while it leaves; a dialog or popup in the shell; a
 *   page over the tabs for the tab layer) moves nothing: the node may be that surface's (CODEX-3271-42). The owner is the
 *   topmost registered scroll of an uncovered layer whose old viewport holds the node's centre; its new end is its own old
 *   end less its own layer's growth. That scroll alone moves by what the new end would cut of the node
 *   (`min(node bottom, old end) - new end`), at most until the node's top reaches its viewport's top, with
 *   `dispatchRawDelta`: no animation, nothing in flight.
 *   What the old scroll range can take moves at once; the rest, if the node lies at the content's end, moves as that
 *   scroll is laid out with the new viewport in the same frame. Nothing outlives the frame.
 * - The node info names no owner the app can read: its parent and child links need an accessibility service's connection
 *   (`getParent` refuses an unsealed info), and its node id and Compose's semantics tree are hidden or internal outside
 *   test APIs. So the shell names the surfaces over each layer instead. In a page's viewport only the header lies outside
 *   its registered scroll, at the top, which a shrinking end does not reach (the move is then negative).
 */
@Stable
internal class PageViewport {
    /** A registered page scroll: its state, its layer (0 the tab's page, 1 a page over the tabs), its focus node and its viewport. */
    internal class Owner(val state: ScrollState, val layer: Int, val focus: FocusRequester) {
        var top = 0f
        var bottom = 0f

        /** What this frame's padding change still has to move, taken as the scroll is laid out (same frame). */
        var rest = 0f
    }

    /** Non-scroll focus container registered on a shell layer (#3276) so nested focus targets survive covering. */
    internal class FocusContainer(val layer: Int, val focus: FocusRequester)

    private val owners = mutableListOf<Owner>()
    private val focusContainers = mutableListOf<FocusContainer>()

    /** Shell surfaces over both layers that hold nodes of their own, composed now ([CoversPages]). */
    private var surfaces = 0
    private var bottom = 0f
    /** The height each layer's viewport kept below its top as last laid out ([laidOut]); NaN before the first. */
    private val layerKept = floatArrayOf(Float.NaN, Float.NaN)
    private var imePx = 0f

    fun add(owner: Owner) {
        owners += owner
    }

    fun remove(owner: Owner) {
        owners -= owner
    }

    fun addFocusContainer(container: FocusContainer) {
        focusContainers += container
    }

    fun removeFocusContainer(container: FocusContainer) {
        focusContainers -= container
    }

    /**
     * Saves the focused child inside each registered scrollable or focus container on [layer] (#3276),
     * so `restoreFocusedChild()` on the covering layer can recurse back to the exact focused descendant.
     */
    fun saveLayerFocus(layer: Int) {
        owners.forEach { if (it.layer == layer) it.focus.saveFocusedChild() }
        focusContainers.forEach { if (it.layer == layer) it.focus.saveFocusedChild() }
    }

    fun addSurface() {
        surfaces++
    }

    fun removeSurface() {
        surfaces--
    }

    /** The tab's viewport is laid out: where it ends in the root. */
    fun placed(coordinates: LayoutCoordinates) {
        bottom = coordinates.positionInRoot().y + coordinates.size.height
    }

    /**
     * The tab's viewport is being measured (CODEX-3396-8): with [height] the height its box has in this pass, [tab] its
     * bottom padding (the stack less the keyboard) and [over] the bottom inset a page over the tabs ends at, with the
     * keyboard at [ime] (pixels). Called before the pages are laid out, so they still have the old layout. A page lies from
     * its viewport's top down, so each layer's end moves on its content by the change of the height it keeps under its top:
     * the box's height less the tab's padding, or plus the keyboard less the inset over the tabs. That change is the
     * window's and the stack's together (a window 40 px taller with a bar 16 px taller ends 24 px lower). [overTabs]: a
     * page over the tabs is shown; [dialog]: a dialog, sheet or popup is, the shell's or a page's. A layer that shrank with
     * the keyboard unchanged (a strip reserved, a taller bar or inset, a lower window) keeps the accessibility focus shown
     * in its pages, unless it is covered.
     */
    fun laidOut(view: View, height: Float, tab: Float, over: Float, ime: Float, overTabs: Boolean, dialog: Boolean) {
        val kept = floatArrayOf(height - tab, height + ime - over)
        val grew = FloatArray(2) { layer -> layerKept[layer].let { if (it.isNaN()) 0f else it - kept[layer] } }
        val keyboard = ime == imePx
        kept.copyInto(layerKept)
        imePx = ime
        val covered = when {
            surfaces > 0 || dialog -> OVER_LAYER
            overTabs -> TAB_LAYER
            else -> NO_LAYER
        }
        if (keyboard && bottom > 0f && grew.any { it > 0.5f }) keepAccessibilityFocus(view, grew, covered)
    }

    /**
     * The focused node's owner is the topmost registered scroll above the [covered] layers whose old viewport holds the
     * node's centre (the node's bounds may run past its layout: the provider reports a small control's minimum touch
     * target, CODEX-3271-20). Its new viewport end is its own old end less its own layer's growth (CODEX-3271-41). It
     * moves by what of the node the new end would cut, `min(node bottom, old end) - new end`, at most until the node's top
     * reaches its viewport's top.
     */
    private fun keepAccessibilityFocus(view: View, grew: FloatArray, covered: Int) {
        val focus = view.accessibilityNodeProvider?.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY) ?: return
        val bounds = Rect().also(focus::getBoundsInScreen)
        if (bounds.isEmpty) return
        val origin = IntArray(2).also(view::getLocationOnScreen)
        val top = bounds.top - origin[1].toFloat()
        val bottom = bounds.bottom - origin[1].toFloat()
        val centre = (top + bottom) / 2f
        val owner = owners.filter { it.layer > covered && top < it.bottom && bottom > it.top && centre >= it.top && centre <= it.bottom }
            .maxByOrNull { it.layer } ?: return
        val shrink = grew[owner.layer]
        if (shrink <= 0.5f) return
        val newBottom = owner.bottom - shrink
        val required = minOf(bottom, owner.bottom) - newBottom
        val by = minOf(required, top - owner.top)
        if (by <= 0.5f) return
        val now = minOf(by, (owner.state.maxValue - owner.state.value).toFloat())
        if (now > 0f) owner.state.dispatchRawDelta(now)
        owner.rest = by - now
    }

    internal companion object {
        /** No layer: nothing covers the pages. */
        const val NO_LAYER = -1
        const val TAB_LAYER = 0
        const val OVER_LAYER = 1
    }
}

/**
 * Composed in a shell surface that lies over the pages of both layers with nodes of its own (the side menu, through its
 * exit): while it is composed no page moves for the accessibility focus (CODEX-3271-42).
 */
@Composable
internal fun CoversPages(viewport: PageViewport) {
    DisposableEffect(viewport) {
        viewport.addSurface()
        onDispose { viewport.removeSurface() }
    }
}

/** The shell's [PageViewport] and the layer of the pages composed here; null outside the shell. */
internal class ScrollOwners(val viewport: PageViewport, val layer: Int)

internal val LocalScrollOwners = staticCompositionLocalOf<ScrollOwners?> { null }

/** Composes [content] as pages of [layer] of [viewport]. */
@Composable
internal fun ScrollLayer(viewport: PageViewport, layer: Int, content: @Composable () -> Unit) {
    val owners = remember(viewport, layer) { ScrollOwners(viewport, layer) }
    CompositionLocalProvider(LocalScrollOwners provides owners, content = content)
}

/**
 * On a page's scroll container, right before `verticalScroll(state)`: registers the scroll and its viewport with the shell
 * while composed ([PageViewport]); outside the shell it changes nothing.
 */
@Composable
fun Modifier.scrollOwner(state: ScrollState): Modifier {
    val owners = LocalScrollOwners.current ?: return this
    val focus = remember { FocusRequester() }
    val owner = remember(owners, state, focus) { PageViewport.Owner(state, owners.layer, focus) }
    DisposableEffect(owners, owner) {
        owners.viewport.add(owner)
        onDispose { owners.viewport.remove(owner) }
    }
    return this
        .focusRequester(focus)
        .onPlaced {
            owner.top = it.positionInRoot().y
            owner.bottom = owner.top + it.size.height
        }
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            layout(placeable.width, placeable.height) {
                // The scroll is measured with the new viewport: what the old range could not take moves now.
                val rest = owner.rest
                if (rest > 0f) {
                    owner.rest = 0f
                    state.dispatchRawDelta(rest)
                }
                placeable.place(0, 0)
            }
        }
}

/**
 * Registers a container on its current [ScrollOwners.layer] so nested focus targets (such as horizontal
 * scrollers on the tab layer or `AlarmsScreen`/`NationScreen` over the tabs) save and restore focus across
 * overlays and modal popups (#3276).
 */
@Composable
internal fun Modifier.layerFocusContainer(): Modifier {
    val owners = LocalScrollOwners.current ?: return this
    val focus = remember { FocusRequester() }
    val container = remember(owners, focus) { PageViewport.FocusContainer(owners.layer, focus) }
    DisposableEffect(owners, container) {
        owners.viewport.addFocusContainer(container)
        onDispose { owners.viewport.removeFocusContainer(container) }
    }
    return this.focusRequester(focus)
}
