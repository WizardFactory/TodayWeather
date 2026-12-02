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
import kotlinx.coroutines.launch

/**
 * Accessibility's show-on-screen above the floating stack (#3270, CODEX-3271-11). Compose answers
 * `ACTION_SHOW_ON_SCREEN` by scrolling the node into its scroll container's whole viewport, and a page's viewport runs
 * under the stack. The shell wraps the compose view's accessibility delegate: every call goes to Compose's own delegate
 * and node provider unchanged, and after Compose has handled a show-on-screen for a node inside the shell's page, the
 * page's vertical scroll moves on by however much the node still sits under the stack (at most until its top reaches
 * the page's top). A node above the stack, a node outside the page and every other action are left as Compose leaves
 * them.
 */
internal class StackAccessibility(private val view: View, private val scope: CoroutineScope) {
    /** The page box's bottom in the root's pixels. */
    var pageBottomPx = 0f

    /** The page's end padding in pixels: the stack over it, less the keyboard. */
    var paddingPx = 0f

    private var original: AccessibilityDelegateCompat? = null
    private var wrapper: AccessibilityDelegateCompat? = null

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

    /** Puts Compose's delegate back, unless something else replaced the wrapper since. */
    fun remove() {
        val wrapped = wrapper ?: return
        if (ViewCompat.getAccessibilityDelegate(view) === wrapped) ViewCompat.setAccessibilityDelegate(view, original)
        wrapper = null
        original = null
    }

    /**
     * After Compose's show-on-screen for [virtualViewId]: from the next frame (Compose's own scroll has started), the
     * page's vertical scroll moves the rest of the way. Its scroll supersedes Compose's on the same page, and it starts
     * from where the node is then, so the node ends with its bottom at the stack's top.
     */
    private fun shown(virtualViewId: Int) {
        scope.launch {
            withFrameNanos { }
            // The node's layout, from the view's semantics owner (`RootForTest`, the public way to it): the provider's
            // node info cannot say where the node ends, as its bounds leave out what the stack's nodes cover.
            val owner = (view as? RootForTest)?.semanticsOwner ?: return@launch
            val node = owner.getAllSemanticsNodes(mergingEnabled = false).firstOrNull { it.id == virtualViewId } ?: return@launch
            val ancestors = generateSequence(node.parent, SemanticsNode::parent).toList()
            val page = ancestors.indexOfFirst { it.config.getOrNull(StackPage) != null }
            if (page < 0) return@launch
            // The page's own vertical scroll, inside the page box: not a horizontal scroller around the node.
            val scroller = ancestors.subList(0, page).firstOrNull {
                it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null &&
                    it.config.getOrNull(SemanticsActions.ScrollByOffset) != null
            } ?: return@launch
            val stackTop = pageBottomPx - paddingPx
            val below = node.positionInRoot.y + node.size.height - stackTop
            val room = node.positionInRoot.y - scroller.positionInRoot.y
            val by = minOf(below, room)
            if (by <= 0.5f) return@launch
            scroller.config[SemanticsActions.ScrollByOffset](Offset(0f, by))
        }
    }

    /** Compose's delegate, unchanged, with [shown] after a handled show-on-screen. */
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

    /** Compose's node provider, unchanged, with [shown] after a handled show-on-screen. */
    private inner class Provider(val inner: AccessibilityNodeProviderCompat) : AccessibilityNodeProviderCompat() {
        override fun createAccessibilityNodeInfo(virtualViewId: Int) = inner.createAccessibilityNodeInfo(virtualViewId)
        override fun findAccessibilityNodeInfosByText(text: String, virtualViewId: Int) = inner.findAccessibilityNodeInfosByText(text, virtualViewId)
        override fun findFocus(focus: Int) = inner.findFocus(focus)
        override fun addExtraDataToAccessibilityNodeInfo(virtualViewId: Int, info: AccessibilityNodeInfoCompat, extraDataKey: String, arguments: Bundle?) =
            inner.addExtraDataToAccessibilityNodeInfo(virtualViewId, info, extraDataKey, arguments)

        override fun performAction(virtualViewId: Int, action: Int, arguments: Bundle?): Boolean {
            val handled = inner.performAction(virtualViewId, action, arguments)
            if (handled && action == AccessibilityActionCompat.ACTION_SHOW_ON_SCREEN.id) shown(virtualViewId)
            return handled
        }
    }
}

/** Marks the shell's page box: [StackAccessibility] corrects only nodes inside it. Not exported to accessibility. */
internal val StackPage = SemanticsPropertyKey<Unit>("StackPage")

/** The shell's [StackAccessibility] on this composition's view, installed while it is composed. */
@Composable
internal fun rememberStackAccessibility(): StackAccessibility {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val hook = remember(view, scope) { StackAccessibility(view, scope) }
    DisposableEffect(hook) {
        hook.install()
        onDispose { hook.remove() }
    }
    return hook
}

/** On the shell's page box: marks it ([StackPage]) and records its bottom for [StackAccessibility]. */
internal fun Modifier.stackPage(hook: StackAccessibility): Modifier =
    semantics { this[StackPage] = Unit }.onPlaced { hook.pageBottomPx = it.positionInRoot().y + it.size.height }
