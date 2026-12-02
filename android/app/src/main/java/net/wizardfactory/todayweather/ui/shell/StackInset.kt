package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusEventModifierNode
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.requireDensity
import androidx.compose.ui.node.requireLayoutCoordinates
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.relocation.BringIntoViewModifierNode
import androidx.compose.ui.relocation.bringIntoView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlinx.coroutines.launch

/**
 * The stack's height over the page's bottom (#3270): menu block, the reserved strip and the navigation inset, less what the
 * keyboard covers. The shell provides it to the selected page; outside the shell it is 0.
 */
val LocalStackPadding = compositionLocalOf { 0.dp }

/**
 * The end of a scrolling page: as tall as the stack ([LocalStackPadding]), so its last row scrolls above it and its taps
 * run its own handler (BA-12). Only the page's own vertical scroll ends with it.
 */
@Composable
fun StackSpacer() {
    val height = LocalStackPadding.current
    if (height > 0.dp) Spacer(Modifier.fillMaxWidth().height(height).testTag(ShellTags.STACK_PADDING))
}

/**
 * On a page's content, right after `verticalScroll` (#3270): each bring-into-view request from below (keyboard focus, a
 * text field's caret) is extended downward by the stack's height before the scroll container sees it, so the item lands
 * above the stack; and when the stack grows while an item inside has the focus, the last such item is brought into view
 * again (a banner reserved late). A horizontal scroller inside handles its own requests first.
 */
@Composable
fun Modifier.stackBringIntoView(): Modifier = this then StackBringIntoViewElement(LocalStackPadding.current)

private data class StackBringIntoViewElement(val padding: Dp) : ModifierNodeElement<StackBringIntoViewNode>() {
    override fun create() = StackBringIntoViewNode(padding)
    override fun update(node: StackBringIntoViewNode) = node.update(padding)
}

private class StackBringIntoViewNode(private var padding: Dp) : Modifier.Node(), BringIntoViewModifierNode, FocusEventModifierNode {
    private var hasFocus = false
    private var last: Pair<LayoutCoordinates, () -> Rect?>? = null

    override fun onFocusEvent(focusState: FocusState) {
        hasFocus = focusState.hasFocus
    }

    fun update(value: Dp) {
        val grew = value > padding
        padding = value
        val request = last ?: return
        if (grew && hasFocus && isAttached && request.first.isAttached) {
            coroutineScope.launch { bringIntoView(request.first, request.second) }
        }
    }

    override suspend fun bringIntoView(childCoordinates: LayoutCoordinates, boundsProvider: () -> Rect?) {
        last = childCoordinates to boundsProvider
        val own = requireLayoutCoordinates()
        val extra = with(requireDensity()) { padding.toPx() }
        bringIntoView {
            if (!childCoordinates.isAttached || !own.isAttached) return@bringIntoView null
            val child = boundsProvider() ?: Rect(Offset.Zero, childCoordinates.size.toSize())
            val inOwn = own.localBoundingBoxOf(childCoordinates, clipBounds = false).topLeft
            child.translate(inOwn).let { it.copy(bottom = it.bottom + extra) }
        }
    }
}
