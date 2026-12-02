package net.wizardfactory.todayweather.ui.shell

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalView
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
 * Keeps the node a reader is on above the floating stack (#3270, review rounds 5 to 8), where the page's own scroll
 * does not: its viewport runs under the stack. The shell wraps the compose view's accessibility delegate: every call
 * goes to Compose's own delegate and node provider unchanged, and it hears show-on-screen requests and the platform's
 * accessibility focus there. The selected page's scroll ([page]) and its input focus moves come from
 * [stackBringIntoView].
 *
 * | Rule | |
 * | --- | --- |
 * | Correction | One immediate, non-animated `scrollBy` of the page, run two frames after the change that scheduled it (once that change and what it set off, such as a strip released in its own reservation, are composed and laid out), from the state of that moment: by however much the target runs under the stack, stopping where its top reaches the viewport's top. No animation, so nothing is in flight afterwards. |
 * | Explicit target | At most one: the latest node Compose handled `ACTION_SHOW_ON_SCREEN` for. It is dropped only by a new show-on-screen request, a different node gaining the accessibility focus or the input focus (the same node gaining it keeps it), the accessibility focus cleared from it, and a pointer press or scroll on the page. The stack growing or shrinking keeps it: it is measured against the stack of the moment it runs. |
 * | Grow targets | When the stack grows with the keyboard unchanged (a banner reserved late), the input-focused and the accessibility-focused node, each only if it showed whole between its scroll's top and the old stack's top when the growth started (read from the nodes' unclipped layout as the shell composes the new padding). Dropped by the focus moving away from it, the stack shrinking or released before the correction runs, and a pointer press or scroll on the page. |
 * | Runs | After a show-on-screen request and after a growth. A target counts if it is attached, inside the page's own scroll, still the explicit target or still the focused node of its kind, and runs under the current stack. An explicit target wins over grow targets; grow targets are used once. |
 *
 * A node above the stack, a node outside the page and every other accessibility action are left as Compose leaves them.
 */
internal class StackFocus(private val view: View, private val scope: CoroutineScope) {
    private enum class Kind { INPUT_FOCUS, ACCESSIBILITY_FOCUS }

    private data class Target(val id: Int, val kind: Kind)

    /** The page box's bottom in the root's pixels. */
    var pageBottomPx = 0f

    /** The selected page's own vertical scroll ([stackBringIntoView]); null without one. */
    var page: ScrollState? = null

    /** The page's end padding in pixels (the stack over the page, less the keyboard), and the keyboard's height. */
    private var paddingPx = 0f
    private var imePx = 0f

    private var explicit: Int? = null
    private val grow = mutableListOf<Target>()
    private var accessibilityFocused: Int? = null
    private var inputFocused: Int? = null

    /** Hears each correction made: the target's node id and the pixels scrolled (tests). */
    var onCorrection: ((target: Int, by: Float) -> Unit)? = null

    private var correction: Job? = null
    private var inputCheck: Job? = null
    private var original: AccessibilityDelegateCompat? = null
    private var wrapper: AccessibilityDelegateCompat? = null

    private fun stackTop() = pageBottomPx - paddingPx

    /**
     * The node the provider last focused for accessibility, if Compose still has the focus there: Compose can drop it
     * on its own (a node removed, a touch), without a provider call.
     */
    private fun accessibilityFocusedNow(): Int? = accessibilityFocused?.takeIf { id ->
        original?.getAccessibilityNodeProvider(view)?.createAccessibilityNodeInfo(id)?.isAccessibilityFocused == true
    }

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

    /** Puts Compose's delegate back, unless something else replaced the wrapper since, and drops every target. */
    fun remove() {
        userInput()
        val wrapped = wrapper ?: return
        if (ViewCompat.getAccessibilityDelegate(view) === wrapped) ViewCompat.setAccessibilityDelegate(view, original)
        wrapper = null
        original = null
    }

    /** A pointer pressed or scrolled on the page: the reader moves it, so every target and a pending correction go. */
    fun userInput() {
        explicit = null
        grow.clear()
        correction?.cancel()
        correction = null
    }

    /**
     * The shell composed [padding] with the keyboard at [ime] (pixels); the page still has the old layout. A shrink
     * drops the grow targets; a growth with the keyboard unchanged picks them and runs a correction.
     */
    fun padding(padding: Float, ime: Float) {
        val old = paddingPx
        val oldTop = stackTop()
        paddingPx = padding
        val keyboard = ime == imePx
        imePx = ime
        when {
            padding < old - 0.5f -> grow.clear()
            padding > old + 0.5f && keyboard && pageBottomPx > 0f -> grew(oldTop)
        }
    }

    private fun grew(oldTop: Float) {
        val nodes = nodes() ?: return
        syncInput(nodes)
        grow.clear()
        listOfNotNull(inputFocused?.let { Target(it, Kind.INPUT_FOCUS) }, accessibilityFocusedNow()?.let { Target(it, Kind.ACCESSIBILITY_FOCUS) })
            .filterTo(grow) { target ->
                val node = nodes.firstOrNull { it.id == target.id } ?: return@filterTo false
                val scroller = scroller(node) ?: return@filterTo false
                node.positionInRoot.y >= viewportTop(scroller) - 0.5f && node.positionInRoot.y + node.size.height <= oldTop + 0.5f
            }
        if (explicit != null || grow.isNotEmpty()) run()
    }

    /** The input focus moved inside the page ([stackBringIntoView]): read where it is once the frame is laid out. */
    fun inputFocusEvent() {
        if (inputCheck?.isActive == true) return
        inputCheck = scope.launch {
            withFrameNanos { }
            nodes()?.let(::syncInput)
        }
    }

    /** Notes the input-focused node; a different node gaining the focus drops the explicit target and other input targets. */
    private fun syncInput(nodes: List<SemanticsNode>) {
        val id = nodes.lastOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }?.id
        if (id == inputFocused) return
        inputFocused = id
        if (id != null && explicit != null && explicit != id) explicit = null
        grow.removeAll { it.kind == Kind.INPUT_FOCUS && it.id != id }
    }

    /**
     * The one correction: replaces a pending one. It runs once the change that scheduled it is composed and laid out and
     * the shell has applied what that change set off (a strip the banner released in its own reservation): two frames.
     */
    private fun run() {
        correction?.cancel()
        correction = scope.launch {
            withFrameNanos { }
            withFrameNanos { }
            val nodes = nodes() ?: return@launch
            syncInput(nodes)
            val explicitTarget = explicit
            var corrected: Int? = null
            val by = if (explicitTarget != null) {
                grow.clear()
                val node = nodes.firstOrNull { it.id == explicitTarget }
                if (node == null || !node.layoutInfo.isAttached) {
                    explicit = null
                    null
                } else {
                    overlap(node)
                }
            } else {
                val targets = grow.filter { target ->
                    when (target.kind) {
                        Kind.INPUT_FOCUS -> inputFocused == target.id
                        Kind.ACCESSIBILITY_FOCUS -> accessibilityFocusedNow() == target.id
                    }
                }
                grow.clear()
                targets.mapNotNull { target -> nodes.firstOrNull { it.id == target.id }?.takeIf { it.layoutInfo.isAttached }?.let(::overlap)?.let { target.id to it } }
                    .maxByOrNull { it.second }?.also { corrected = it.first }?.second
            }
            val scroll = page
            val target = explicitTarget ?: corrected
            if (by != null && by > 0.5f && scroll != null && target != null) {
                scroll.scrollBy(by)
                onCorrection?.invoke(target, by)
            }
        }
    }

    /**
     * How far the page's own scroll moves [node] up to end above the current stack, stopping where its top reaches the
     * viewport's top; null when it lies above the stack or outside the page's own scroll.
     */
    private fun overlap(node: SemanticsNode): Float? {
        val scroll = page ?: return null
        val scroller = scroller(node) ?: return null
        val range = scroller.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) ?: return null
        // The page's own scroll, not a vertical scroll nested inside it.
        if (range.maxValue() != scroll.maxValue.toFloat() || range.value() != scroll.value.toFloat()) return null
        val below = node.positionInRoot.y + node.size.height - stackTop()
        if (below <= 0.5f) return null
        return minOf(below, node.positionInRoot.y - viewportTop(scroller))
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
        return ancestors.subList(0, page).firstOrNull { it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null }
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

    /** Compose's node provider, unchanged; what it handled sets or drops the targets. */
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
                    // A focus move before the request does not drop it.
                    nodes()?.let(::syncInput)
                    explicit = virtualViewId
                    run()
                }
                AccessibilityNodeInfoCompat.ACTION_ACCESSIBILITY_FOCUS -> {
                    if (explicit != null && explicit != virtualViewId) explicit = null
                    grow.removeAll { it.kind == Kind.ACCESSIBILITY_FOCUS && it.id != virtualViewId }
                    accessibilityFocused = virtualViewId
                }
                AccessibilityNodeInfoCompat.ACTION_CLEAR_ACCESSIBILITY_FOCUS -> {
                    if (explicit == virtualViewId) explicit = null
                    grow.removeAll { it.kind == Kind.ACCESSIBILITY_FOCUS && it.id == virtualViewId }
                    if (accessibilityFocused == virtualViewId) accessibilityFocused = null
                }
            }
            return handled
        }
    }
}

/** Marks the shell's page box: [StackFocus] corrects only nodes inside it. Not exported to accessibility. */
internal val StackPage = SemanticsPropertyKey<Unit>("StackPage")

/** The shell's [StackFocus] for the selected page's [stackBringIntoView]; null outside the shell. */
internal val LocalStackFocus = staticCompositionLocalOf<StackFocus?> { null }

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
 * On the shell's page box: marks it ([StackPage]), records its bottom, and drops the targets when a pointer presses or
 * scrolls on the page (seen before the page handles it).
 */
internal fun Modifier.stackPage(focus: StackFocus): Modifier =
    semantics { this[StackPage] = Unit }
        .onPlaced { focus.pageBottomPx = it.positionInRoot().y + it.size.height }
        .pointerInput(focus) {
            awaitPointerEventScope {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    if (event.type == PointerEventType.Press || event.type == PointerEventType.Scroll) focus.userInput()
                }
            }
        }
