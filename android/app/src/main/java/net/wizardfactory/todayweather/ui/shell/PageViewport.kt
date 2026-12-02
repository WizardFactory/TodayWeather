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
 *   the compose view's public `AccessibilityNodeProvider.findFocus(FOCUS_ACCESSIBILITY)`. The owner is the topmost
 *   registered scroll whose old viewport holds the node's centre; its new end is its own old end less its own layer's
 *   growth. That scroll alone moves by what the new end would cut of the node (`min(node bottom, old end) - new end`), at
 *   most until the node's top reaches its viewport's top, with `dispatchRawDelta`: no animation, nothing in flight.
 *   What the old scroll range can take moves at once; the rest, if the node lies at the content's end, moves as that
 *   scroll is laid out with the new viewport in the same frame. Nothing outlives the frame.
 */
@Stable
internal class PageViewport {
    /** A registered page scroll: its state, its layer (0 the tab's page, 1 a page over the tabs) and its viewport. */
    internal class Owner(val state: ScrollState, val layer: Int) {
        var top = 0f
        var bottom = 0f

        /** What this frame's padding change still has to move, taken as the scroll is laid out (same frame). */
        var rest = 0f
    }

    private val owners = mutableListOf<Owner>()
    private var bottom = 0f
    private val layerPadding = FloatArray(2)
    private var imePx = 0f

    fun add(owner: Owner) {
        owners += owner
    }

    fun remove(owner: Owner) {
        owners -= owner
    }

    /** The tab's viewport is laid out: where it ends in the root. */
    fun placed(coordinates: LayoutCoordinates) {
        bottom = coordinates.positionInRoot().y + coordinates.size.height
    }

    /**
     * The shell composed each layer's bottom padding above the shell's bottom, the tab's viewport [tab] and a page over
     * the tabs [over], with the keyboard at [ime] (pixels); the pages still have the old layout. A layer that grew with the
     * keyboard unchanged (a strip reserved, a larger navigation inset) keeps the accessibility focus shown in its pages.
     */
    fun padding(view: View, tab: Float, over: Float, ime: Float) {
        val grew = floatArrayOf(tab - layerPadding[TAB_LAYER], over - layerPadding[OVER_LAYER])
        val keyboard = ime == imePx
        layerPadding[TAB_LAYER] = tab
        layerPadding[OVER_LAYER] = over
        imePx = ime
        if (keyboard && bottom > 0f && grew.any { it > 0.5f }) keepAccessibilityFocus(view, grew)
    }

    /**
     * The focused node's owner is the topmost registered scroll whose old viewport holds the node's centre (the node's
     * bounds may run past its layout: the provider reports a small control's minimum touch target, CODEX-3271-20). Its
     * new viewport end is its own old end less its own layer's growth (CODEX-3271-41). It moves by what of the node the
     * new end would cut, `min(node bottom, old end) - new end`, at most until the node's top reaches its viewport's top.
     */
    private fun keepAccessibilityFocus(view: View, grew: FloatArray) {
        val focus = view.accessibilityNodeProvider?.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY) ?: return
        val bounds = Rect().also(focus::getBoundsInScreen)
        if (bounds.isEmpty) return
        val origin = IntArray(2).also(view::getLocationOnScreen)
        val top = bounds.top - origin[1].toFloat()
        val bottom = bounds.bottom - origin[1].toFloat()
        val centre = (top + bottom) / 2f
        val owner = owners.filter { top < it.bottom && bottom > it.top && centre >= it.top && centre <= it.bottom }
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
        const val TAB_LAYER = 0
        const val OVER_LAYER = 1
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
    val owner = remember(owners, state) { PageViewport.Owner(state, owners.layer) }
    DisposableEffect(owners, owner) {
        owners.viewport.add(owner)
        onDispose { owners.viewport.remove(owner) }
    }
    return this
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
