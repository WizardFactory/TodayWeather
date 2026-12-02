package net.wizardfactory.todayweather.ui.shell

import android.graphics.Rect
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionInRoot

/**
 * The selected page's viewport (#3270, design E): it ends at the stack's top. When a strip is reserved the viewport
 * shrinks at a stable transition; Compose keeps the input-focused child in view, and this keeps the node with the
 * platform's accessibility focus shown (round 10, CODEX-3271-20): read before the shrink from the compose view's
 * `AccessibilityNodeProvider.findFocus(FOCUS_ACCESSIBILITY)`, a node shown whole until now that the new viewport would
 * cut is scrolled up by the overlap in the same frame, as the viewport is laid out with the new padding. Nothing is
 * stored beyond that frame.
 */
@Stable
internal class PageViewport {
    /** The selected page's own vertical scroll ([pageScroll]); null without one. */
    var scroll: ScrollState? = null

    private var top = 0f
    private var bottom = 0f
    private var paddingPx = 0f
    private var imePx = 0f
    private var keep = 0f

    /** The viewport is laid out: where it lies in the root; a scroll the padding change asked for is made now. */
    fun placed(coordinates: LayoutCoordinates) {
        top = coordinates.positionInRoot().y
        bottom = top + coordinates.size.height
        val by = keep
        keep = 0f
        if (by > 0f) scroll?.dispatchRawDelta(by)
    }

    /**
     * The shell composed the viewport's bottom padding [padding] with the keyboard at [ime] (pixels); the page still has
     * the old layout. A growth with the keyboard unchanged (a strip reserved) keeps the accessibility focus shown.
     */
    fun padding(view: View, padding: Float, ime: Float) {
        val grew = padding - paddingPx
        val keyboard = ime == imePx
        paddingPx = padding
        imePx = ime
        keep = if (grew > 0.5f && keyboard && bottom > top) overlap(view, grew) else 0f
    }

    /** How far the accessibility-focused node, shown whole now, would run past the viewport shrunk by [by]; 0 if not. */
    private fun overlap(view: View, by: Float): Float {
        if (scroll == null) return 0f
        val node = view.accessibilityNodeProvider?.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY) ?: return 0f
        val bounds = Rect().also(node::getBoundsInScreen)
        val origin = IntArray(2).also(view::getLocationOnScreen)
        val nodeTop = bounds.top - origin[1].toFloat()
        val nodeBottom = bounds.bottom - origin[1].toFloat()
        // Shown whole: inside the viewport and clear of its end (a node the end cuts reports the end as its bottom). A node
        // outside the viewport (the header's, the menu's) is left alone.
        if (bounds.isEmpty || nodeTop < top - 0.5f || nodeBottom >= bottom - 0.5f) return 0f
        val newBottom = bottom - by
        if (nodeBottom <= newBottom + 0.5f) return 0f
        return minOf(nodeBottom - newBottom, nodeTop - top).coerceAtLeast(0f)
    }
}

/** The shell's [PageViewport] for the selected page; null outside the shell. */
internal val LocalPageViewport = staticCompositionLocalOf<PageViewport?> { null }

/** On a page's content, after `verticalScroll(scroll)`: gives the shell the page's scroll ([PageViewport]). */
@Composable
fun Modifier.pageScroll(scroll: ScrollState): Modifier {
    val viewport = LocalPageViewport.current ?: return this
    DisposableEffect(viewport, scroll) {
        viewport.scroll = scroll
        onDispose { if (viewport.scroll === scroll) viewport.scroll = null }
    }
    return this
}
