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
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.focus.onFocusEvent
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
 * Keeps the node a reader is on above the floating stack (#3270, review rounds 5 to 7), where the page's own scroll
 * does not: its viewport runs under the stack. The shell wraps the compose view's accessibility delegate: every call
 * goes to Compose's own delegate and node provider unchanged; it notes the latest show-on-screen request and where the
 * platform's accessibility focus is.
 *
 * A correction is pending for at most one moment, and it stores only its targets: a node id and its kind ([Kind]),
 * never an amount. It is scheduled
 * - after Compose has handled `ACTION_SHOW_ON_SCREEN` (CODEX-3271-11): that node, as the latest request;
 * - when the stack's padding grows with the keyboard unchanged, a banner reserved late (CODEX-3271-12, -19, -20): the
 *   input-focused node and the accessibility-focused node, each only if it showed whole between its scroll's top and
 *   the old stack's top, read from the nodes' unclipped layout when the shell composes the new padding (before it is
 *   laid out). A node the reader had scrolled away from is never a target.
 *
 * It runs from the next frame and computes everything then, from the current state (CODEX-3271-22, -23): a target counts
 * only while it is still the latest show-on-screen request, or still the input-focused or accessibility-focused node
 * for its kind, is still attached and overlaps the current stack. The nearest vertical scroll inside the shell's page
 * box ([StackPage]) moves by however much the target runs under the stack, at most until its top reaches that scroll's
 * top; with no target left, nothing moves. A new request, an accessibility focus moved or cleared, an input focus
 * change (focus entering or leaving the page at once; a move inside it when the correction runs), the stack shrinking
 * or released, and a pointer press or scroll on the page cancel a correction that is pending or running. A node above the stack, a node outside the page and every other accessibility action are left
 * as Compose leaves them.
 */
internal class StackFocus(private val view: View, private val scope: CoroutineScope) {
    /** What a target is to the reader. */
    private enum class Kind { SHOW_ON_SCREEN, INPUT_FOCUS, ACCESSIBILITY_FOCUS }

    private data class Target(val id: Int, val kind: Kind)

    /** The page box's bottom in the root's pixels. */
    var pageBottomPx = 0f

    /** The page's end padding in pixels (the stack over the page, less the keyboard), and the keyboard's height. */
    private var paddingPx = 0f
    private var imePx = 0f

    /** The latest handled show-on-screen request, and the node with the platform's accessibility focus. */
    private var latestShown: Int? = null
    private var accessibilityFocused: Int? = null

    private var correction: Job? = null
    private var original: AccessibilityDelegateCompat? = null
    private var wrapper: AccessibilityDelegateCompat? = null

    private fun stackTop() = pageBottomPx - paddingPx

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

    /** The page box's focus state, as last seen. */
    private var pageFocus: FocusState? = null

    /**
     * The page box's focus event: a change of its state (focus entering or leaving the page) drops a correction. The
     * event also repeats when the shell recomposes; that changes nothing. A move between two nodes inside the page keeps
     * the state, and the correction finds it when it runs ([inputFocused]).
     */
    fun focusEvent(state: FocusState) {
        if (pageFocus != null && state != pageFocus) cancel()
        pageFocus = state
    }

    /** The input-focused node's id, if any. */
    private fun inputFocused(nodes: List<SemanticsNode>) = nodes.lastOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }?.id

    /** Drops a pending or running correction: a pointer press or scroll on the page, a focus change. */
    fun cancel() {
        correction?.cancel()
        correction = null
    }

    /**
     * The shell composed [padding] with the keyboard at [ime] (pixels); the page still has the old layout. A growth with
     * the keyboard unchanged keeps the focused nodes that showed above the old stack above the new one; a shrink drops a
     * correction.
     */
    fun padding(padding: Float, ime: Float) {
        val old = paddingPx
        val oldTop = stackTop()
        paddingPx = padding
        val keyboard = ime == imePx
        imePx = ime
        when {
            padding < old - 0.5f -> cancel()
            padding > old + 0.5f && keyboard && pageBottomPx > 0f -> grew(oldTop)
        }
    }

    /** The focused nodes that showed whole above [oldTop], the stack's top before it grew, are the targets. */
    private fun grew(oldTop: Float) {
        val nodes = nodes() ?: return
        val focused = nodes.lastOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }
        val accessibility = accessibilityFocused?.let { id -> nodes.firstOrNull { it.id == id } }
        val targets = listOfNotNull(focused?.let { it to Kind.INPUT_FOCUS }, accessibility?.let { it to Kind.ACCESSIBILITY_FOCUS })
            .filter { (node, _) ->
                val scroller = scroller(node) ?: return@filter false
                node.positionInRoot.y >= viewportTop(scroller) - 0.5f && node.positionInRoot.y + node.size.height <= oldTop + 0.5f
            }
            .map { (node, kind) -> Target(node.id, kind) }
        if (targets.isEmpty()) cancel() else correct(targets)
    }

    /** The one correction: replaces a pending or running one, and runs from the next frame (the new layout). */
    private fun correct(targets: List<Target>) {
        cancel()
        // The input focus when the correction is scheduled: if it moved by the time it runs, nothing moves.
        val input = nodes()?.let(::inputFocused)
        correction = scope.launch {
            withFrameNanos { }
            val nodes = nodes() ?: return@launch
            if (inputFocused(nodes) != input) return@launch
            val top = stackTop()
            val moves = targets.mapNotNull { target ->
                val node = nodes.firstOrNull { it.id == target.id } ?: return@mapNotNull null
                val current = when (target.kind) {
                    Kind.SHOW_ON_SCREEN -> latestShown == target.id
                    Kind.ACCESSIBILITY_FOCUS -> accessibilityFocused == target.id
                    Kind.INPUT_FOCUS -> node.config.getOrNull(SemanticsProperties.Focused) == true
                }
                if (!current || !node.layoutInfo.isAttached) return@mapNotNull null
                val scroller = scroller(node) ?: return@mapNotNull null
                val bottom = node.positionInRoot.y + node.size.height
                if (bottom <= top + 0.5f) return@mapNotNull null
                scroller to minOf(bottom - top, node.positionInRoot.y - viewportTop(scroller))
            }
            val (scroller, by) = moves.maxByOrNull { it.second } ?: return@launch
            if (by > 0.5f) scroller.config.getOrNull(SemanticsActions.ScrollByOffset)?.invoke(Offset(0f, by))
        }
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
     * Compose's node provider, unchanged; it notes the latest handled show-on-screen and where the platform's
     * accessibility focus is, and schedules or cancels the correction.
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
                AccessibilityActionCompat.ACTION_SHOW_ON_SCREEN.id -> {
                    latestShown = virtualViewId
                    correct(listOf(Target(virtualViewId, Kind.SHOW_ON_SCREEN)))
                }
                AccessibilityNodeInfoCompat.ACTION_ACCESSIBILITY_FOCUS -> {
                    if (accessibilityFocused != virtualViewId) cancel()
                    accessibilityFocused = virtualViewId
                }
                AccessibilityNodeInfoCompat.ACTION_CLEAR_ACCESSIBILITY_FOCUS -> {
                    cancel()
                    if (accessibilityFocused == virtualViewId) accessibilityFocused = null
                }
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
 * On the shell's page box: marks it ([StackPage]), records its bottom, and cancels a correction when the input focus
 * inside changes or a pointer presses or scrolls on the page (seen before the page handles it).
 */
internal fun Modifier.stackPage(focus: StackFocus): Modifier =
    semantics { this[StackPage] = Unit }
        .onFocusEvent(focus::focusEvent)
        .onPlaced { focus.pageBottomPx = it.positionInRoot().y + it.size.height }
        .pointerInput(focus) {
            awaitPointerEventScope {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    if (event.type == PointerEventType.Press || event.type == PointerEventType.Scroll) focus.cancel()
                }
            }
        }
