package net.wizardfactory.todayweather.ui.shell

import android.graphics.Rect
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.runtime.Stable
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import kotlin.math.roundToInt

/**
 * The selected page's viewport (#3270, design E): it ends at the stack's top. When a strip is reserved the viewport, and
 * a page over the tabs, shrink at a stable transition; Compose keeps the input-focused child in view, and this keeps the
 * node with the platform's accessibility focus shown (round 10 and 11, CODEX-3271-20, -34). At the padding change, before
 * the new layout, the node is read from the compose view's `AccessibilityNodeProvider.findFocus(FOCUS_ACCESSIBILITY)`;
 * if it shows whole (its bottom at or above its scroll's end) and the new stack would cut it, the vertical scroll that
 * owns it (its nearest ancestor with a vertical scroll range, in the semantics tree) is scrolled by the overlap through
 * that scroll's own `ScrollBy` action. Nothing is stored: without an owner nothing moves.
 */
@Stable
internal class PageViewport {
    private var bottom = 0f
    private var paddingPx = 0f
    private var imePx = 0f

    /** The viewport is laid out: where it ends in the root. */
    fun placed(coordinates: LayoutCoordinates) {
        bottom = coordinates.positionInRoot().y + coordinates.size.height
    }

    /**
     * The shell composed the viewport's bottom padding [padding] with the keyboard at [ime] (pixels); the pages still have
     * the old layout. A growth with the keyboard unchanged (a strip reserved) keeps the accessibility focus shown.
     */
    fun padding(view: View, padding: Float, ime: Float) {
        val grew = padding - paddingPx
        val keyboard = ime == imePx
        paddingPx = padding
        imePx = ime
        if (grew > 0.5f && keyboard && bottom > 0f) keepAccessibilityFocus(view, newBottom = bottom - grew)
    }

    /** Scrolls the accessibility-focused node's own scroll so the node, shown whole now, ends above [newBottom]. */
    private fun keepAccessibilityFocus(view: View, newBottom: Float) {
        val provider = view.accessibilityNodeProvider ?: return
        val focus = provider.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY) ?: return
        val bounds = Rect().also(focus::getBoundsInScreen)
        if (bounds.isEmpty) return
        val origin = IntArray(2).also(view::getLocationOnScreen)
        bounds.offset(-origin[0], -origin[1])
        // The semantics node the provider focused: among those at its bounds, the one the provider reports as focused.
        val nodes = (view as? RootForTest)?.semanticsOwner?.getAllSemanticsNodes(mergingEnabled = false) ?: return
        val node = nodes.firstOrNull { node ->
            node.boundsInRoot.let { it.left.roundToInt() < bounds.right && it.right.roundToInt() > bounds.left &&
                it.top.roundToInt() < bounds.bottom && it.bottom.roundToInt() > bounds.top } &&
                provider.createAccessibilityNodeInfo(node.id)?.isAccessibilityFocused == true
        } ?: return
        val owner = generateSequence(node.parent, SemanticsNode::parent).firstOrNull {
            it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null && it.config.getOrNull(SemanticsActions.ScrollBy) != null
        } ?: return
        val viewport = viewport(owner)
        // Shown whole: inside its scroll's viewport. Its reported bottom is rounded to whole pixels; one pixel past the
        // viewport's end is rounding. A node the end cuts also reports the end as its bottom; scrolling it by the overlap
        // keeps what showed of it shown.
        if (bounds.top < viewport.first - 1f || bounds.bottom > viewport.second + 1f) return
        val by = minOf(bounds.bottom - newBottom, bounds.top - viewport.first)
        if (by > 0.5f) owner.config[SemanticsActions.ScrollBy].action?.invoke(0f, by)
    }

    /** The top and the bottom of [scroller]'s viewport in the root (its layout, not its semantics position, which scrolls). */
    private fun viewport(scroller: SemanticsNode): Pair<Float, Float> {
        val coordinates = scroller.layoutInfo.coordinates
        val top = (coordinates.parentLayoutCoordinates?.positionInRoot()?.y ?: 0f) + coordinates.boundsInParent().top
        return top to top + coordinates.size.height
    }
}
