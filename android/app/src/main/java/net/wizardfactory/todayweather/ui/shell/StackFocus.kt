package net.wizardfactory.todayweather.ui.shell

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat.AccessibilityActionCompat
import androidx.core.view.accessibility.AccessibilityNodeProviderCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Keeps the node a reader is on above the floating stack (#3270, review rounds 5 and 6), where the page's own scroll
 * does not: its viewport runs under the stack. One correction at a time scrolls the nearest vertical scroll inside the
 * shell's page box ([StackPage]) by however much the node runs under the stack, at most until the node's top reaches
 * that scroll's top:
 *
 * - **Show-on-screen (CODEX-3271-11, -18).** The shell wraps the compose view's accessibility delegate: every call goes
 *   to Compose's own delegate and node provider unchanged. After Compose has handled `ACTION_SHOW_ON_SCREEN`, the node
 *   is corrected from the next frame, from where it is then (the correction supersedes Compose's scroll of the same
 *   page). Only the latest request is corrected.
 * - **The stack grows (CODEX-3271-12, -19, -20).** When the stack's padding grows with the keyboard unchanged (a banner
 *   reserved late), the input-focused node and the accessibility-focused node are each corrected by the overlap only if
 *   it showed whole between its scroll's top and the old stack's top before the growth, and the new stack covers it. A
 *   node the reader had scrolled away from is left where it is. "Before" is read when the shell composes the new
 *   padding, before it is laid out, from the nodes' unclipped layout.
 *
 * A new request, or any pointer press or scroll on the page, cancels a correction that is pending or in progress. A
 * node above the stack, a node outside the page and every other accessibility action are left as Compose leaves them.
 */
internal class StackFocus(private val view: View, private val scope: CoroutineScope) {
    /** The page box's bottom in the root's pixels. */
    var pageBottomPx = 0f

    /** The page's end padding in pixels (the stack over the page, less the keyboard), and the keyboard's height. */
    private var paddingPx = 0f
    private var imePx = 0f

    /** The node with the platform's accessibility focus, as the node provider set it. */
    private var accessibilityFocused: Int? = null

    private var correction: Job? = null
    private var original: AccessibilityDelegateCompat? = null
    private var wrapper: AccessibilityDelegateCompat? = null

    private fun stackTop(padding: Float = paddingPx) = pageBottomPx - padding

    /** Wraps the view's current delegate (Compose's); false: the view has none, and nothing changes. */
    fun install(): Boolean {
        val compose = ViewCompat.getAccessibilityDelegate(view) ?: return false
        if (compose is Wrapper) return true
        val wrapped = Wrapper(compose)
        ViewCompat.setAccessibilityDelegate(view, wrapped)
        original = compose
        wrapper = wrapped
        return true
    }

    /** Puts Compose's delegate back, unless something else replaced the wrapper since, and drops a pending correction. */
    fun remove() {
        cancel()
        val wrapped = wrapper ?: return
        if (ViewCompat.getAccessibilityDelegate(view) === wrapped) ViewCompat.setAccessibilityDelegate(view, original)
        wrapper = null
        original = null
    }

    /** A pointer pressed or scrolled on the page: the reader moves it, so no correction follows. */
    fun cancel() {
        correction?.cancel()
        correction = null
    }

    /**
     * The shell composed [padding] with the keyboard at [ime] (pixels); the page still has the old layout. A growth with
     * the keyboard unchanged keeps the focused nodes that showed above the old stack above the new one.
     */
    fun padding(padding: Float, ime: Float) {
        val old = paddingPx
        val grew = padding > old + 0.5f && ime == imePx && pageBottomPx > 0f
        paddingPx = padding
        imePx = ime
        if (grew) grew(stackTop(old), stackTop(padding))
    }

    private fun grew(oldTop: Float, newTop: Float) {
        val nodes = nodes() ?: return
        val focused = nodes.lastOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }
        val accessibility = accessibilityFocused?.let { id -> nodes.firstOrNull { it.id == id } }
        val moves = listOfNotNull(focused, accessibility).distinctBy { it.id }.mapNotNull { node ->
            val scroller = scroller(node) ?: return@mapNotNull null
            val top = node.positionInRoot.y
            val bottom = top + node.size.height
            val viewTop = viewportTop(scroller)
            val shown = top >= viewTop - 0.5f && bottom <= oldTop + 0.5f
            if (!shown || bottom <= newTop + 0.5f) null else scroller.id to minOf(bottom - newTop, top - viewTop)
        }
        val (scroller, by) = moves.maxByOrNull { it.second } ?: return
        if (by > 0.5f) correct { scroll(scroller, by) }
    }

    /** After Compose's show-on-screen for [virtualViewId]: the rest of the way above the stack, from the next frame. */
    private fun shown(virtualViewId: Int) {
        correct {
            val node = nodes()?.firstOrNull { it.id == virtualViewId } ?: return@correct
            val scroller = scroller(node) ?: return@correct
            val below = node.positionInRoot.y + node.size.height - stackTop()
            val room = node.positionInRoot.y - viewportTop(scroller)
            val by = minOf(below, room)
            if (by > 0.5f) scroll(scroller.id, by)
        }
    }

    /** The one correction: replaces a pending or running one, and runs from the next frame (the new layout). */
    private fun correct(block: suspend () -> Unit) {
        cancel()
        correction = scope.launch {
            withFrameNanos { }
            block()
        }
    }

    private suspend fun scroll(scroller: Int, by: Float) {
        val node = nodes()?.firstOrNull { it.id == scroller } ?: return
        node.config.getOrNull(SemanticsActions.ScrollByOffset)?.invoke(Offset(0f, by))
    }

    /**
     * The composition's nodes with their layout, from the view's semantics owner (`RootForTest`, the public way to it):
     * the provider's node info cannot say where a node ends, as its bounds leave out what the stack's nodes cover.
     */
    private fun nodes(): List<SemanticsNode>? =
        (view as? RootForTest)?.semanticsOwner?.getAllSemanticsNodes(mergingEnabled = false)

    /**
     * The top of [scroller]'s viewport in the root, as Compose's show-on-screen reads it: the scroll's layout in its
     * parent, not its semantics position (which moves with the content).
     */
    private fun viewportTop(scroller: SemanticsNode): Float {
        val coordinates = scroller.layoutInfo.coordinates
        return (coordinates.parentLayoutCoordinates?.positionInRoot()?.y ?: 0f) + coordinates.boundsInParent().top
    }

    /** The nearest vertical scroll around [node] inside the page box; null outside the page. */
    private fun scroller(node: SemanticsNode): SemanticsNode? {
        val ancestors = generateSequence(node.parent, SemanticsNode::parent).toList()
        val page = ancestors.indexOfFirst { it.config.getOrNull(StackPage) != null }
        if (page < 0) return null
        // The page's own vertical scroll, not a horizontal scroller around the node.
        return ancestors.subList(0, page).firstOrNull {
            it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null &&
                it.config.getOrNull(SemanticsActions.ScrollByOffset) != null
        }
    }

    /** Compose's delegate, unchanged, with its node provider wrapped. */
    private inner class Wrapper(private val compose: AccessibilityDelegateCompat) : AccessibilityDelegateCompat() {
        private var provider: Provider? = null

        override fun getAccessibilityNodeProvider(host: View): AccessibilityNodeProviderCompat? {
            val inner = compose.getAccessibilityNodeProvider(host) ?: return null
            provider?.let { if (it.inner === inner) return it }
            return Provider(inner).also { provider = it }
        }

        override fun sendAccessibilityEvent(host: View, eventType: Int) = compose.sendAccessibilityEvent(host, eventType)
        override fun sendAccessibilityEventUnchecked(host: View, event: AccessibilityEvent) = compose.sendAccessibilityEventUnchecked(host, event)
        override fun dispatchPopulateAccessibilityEvent(host: View, event: AccessibilityEvent) = compose.dispatchPopulateAccessibilityEvent(host, event)
        override fun onPopulateAccessibilityEvent(host: View, event: AccessibilityEvent) = compose.onPopulateAccessibilityEvent(host, event)
        override fun onInitializeAccessibilityEvent(host: View, event: AccessibilityEvent) = compose.onInitializeAccessibilityEvent(host, event)
        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) = compose.onInitializeAccessibilityNodeInfo(host, info)
        override fun onRequestSendAccessibilityEvent(host: ViewGroup, child: View, event: AccessibilityEvent) =
            compose.onRequestSendAccessibilityEvent(host, child, event)
        override fun performAccessibilityAction(host: View, action: Int, args: Bundle?) = compose.performAccessibilityAction(host, action, args)
    }

    /**
     * Compose's node provider, unchanged; it notes where the platform's accessibility focus is and corrects a handled
     * show-on-screen ([shown]).
     */
    private inner class Provider(val inner: AccessibilityNodeProviderCompat) : AccessibilityNodeProviderCompat() {
        override fun createAccessibilityNodeInfo(virtualViewId: Int) = inner.createAccessibilityNodeInfo(virtualViewId)
        override fun findAccessibilityNodeInfosByText(text: String, virtualViewId: Int) = inner.findAccessibilityNodeInfosByText(text, virtualViewId)
        override fun findFocus(focus: Int) = inner.findFocus(focus)
        override fun addExtraDataToAccessibilityNodeInfo(virtualViewId: Int, info: AccessibilityNodeInfoCompat, extraDataKey: String, arguments: Bundle?) =
            inner.addExtraDataToAccessibilityNodeInfo(virtualViewId, info, extraDataKey, arguments)

        override fun performAction(virtualViewId: Int, action: Int, arguments: Bundle?): Boolean {
            val handled = inner.performAction(virtualViewId, action, arguments)
            if (handled) when (action) {
                AccessibilityActionCompat.ACTION_SHOW_ON_SCREEN.id -> shown(virtualViewId)
                AccessibilityNodeInfoCompat.ACTION_ACCESSIBILITY_FOCUS -> accessibilityFocused = virtualViewId
                AccessibilityNodeInfoCompat.ACTION_CLEAR_ACCESSIBILITY_FOCUS ->
                    if (accessibilityFocused == virtualViewId) accessibilityFocused = null
            }
            return handled
        }
    }
}

/** Marks the shell's page box: [StackFocus] corrects only nodes inside it. Not exported to accessibility. */
internal val StackPage = SemanticsPropertyKey<Unit>("StackPage")

/** The shell's [StackFocus] on this composition's view, installed while it is composed. */
@Composable
internal fun rememberStackFocus(): StackFocus {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val focus = remember(view, scope) { StackFocus(view, scope) }
    DisposableEffect(focus) {
        focus.install()
        onDispose { focus.remove() }
    }
    return focus
}

/**
 * On the shell's page box: marks it ([StackPage]), records its bottom, and cancels a correction when a pointer presses
 * or scrolls on the page (seen before the page handles it).
 */
internal fun Modifier.stackPage(focus: StackFocus): Modifier =
    semantics { this[StackPage] = Unit }
        .onPlaced { focus.pageBottomPx = it.positionInRoot().y + it.size.height }
        .pointerInput(focus) {
            awaitPointerEventScope {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    if (event.type == PointerEventType.Press || event.type == PointerEventType.Scroll) focus.cancel()
                }
            }
        }
