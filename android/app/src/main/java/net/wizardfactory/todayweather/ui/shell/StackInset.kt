package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import android.view.accessibility.AccessibilityManager
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInputModeManager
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
 * On a page's content, right after `verticalScroll` (#3270): each bring-into-view request from below (a text field's
 * caret, keyboard focus) is extended downward by the stack's height ([LocalStackPadding]) before the scroll container
 * sees it, so the item lands above the stack. With the viewport ending at the stack's top that height is 0. A horizontal
 * scroller inside handles its own requests first.
 */
@Composable
fun Modifier.stackBringIntoView(): Modifier = this then StackBringIntoViewElement(LocalStackPadding.current)

private data class StackBringIntoViewElement(val padding: Dp) : ModifierNodeElement<StackBringIntoViewNode>() {
    override fun create() = StackBringIntoViewNode(padding)
    override fun update(node: StackBringIntoViewNode) {
        node.padding = padding
    }
}

private class StackBringIntoViewNode(var padding: Dp) : Modifier.Node(), BringIntoViewModifierNode {
    override suspend fun bringIntoView(childCoordinates: LayoutCoordinates, boundsProvider: () -> Rect?) {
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

/**
 * Whether each page's viewport ends at the stack's top (design D, review round 9 of #3270): with the platform's touch
 * exploration on (a screen reader, followed as it changes) or keyboard input (Compose's input mode). Touch otherwise:
 * the page runs under the stack.
 */
@Composable
fun rememberViewportEndsAtStack(): Boolean {
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(AccessibilityManager::class.java) }
    var exploring by remember(manager) { mutableStateOf(manager?.isTouchExplorationEnabled == true) }
    DisposableEffect(manager) {
        val listener = AccessibilityManager.TouchExplorationStateChangeListener { exploring = it }
        manager?.addTouchExplorationStateChangeListener(listener)
        exploring = manager?.isTouchExplorationEnabled == true
        onDispose { manager?.removeTouchExplorationStateChangeListener(listener) }
    }
    return exploring || LocalInputModeManager.current.inputMode == InputMode.Keyboard
}
