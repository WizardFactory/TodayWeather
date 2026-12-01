package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performScrollTo

/**
 * [performScrollTo], then on until the node lies whole above the shell's floating stack (#3270): the page scrolls under
 * the stack, and `performScrollTo` counts the area under it as visible, where a tap reaches the menu or the banner's
 * strip, as a finger would. The page's end padding ([StackSpacer]) leaves room for the last row. Outside the shell
 * (no menu) it is `performScrollTo`.
 */
fun SemanticsNodeInteraction.performScrollToAboveStack(rule: ComposeTestRule): SemanticsNodeInteraction {
    performScrollTo()
    rule.waitForIdle()
    val top = stackTopPx(rule) ?: return this
    val node = fetchSemanticsNode()
    val below = node.positionInRoot.y + node.size.height - top
    if (below <= 0f) return this
    val scroller = generateSequence(node.parent, SemanticsNode::parent).firstOrNull {
        // The page's vertical scroll, not a horizontal scroller around the node (a row of cells).
        it.config.getOrNull(SemanticsActions.ScrollBy) != null && it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null
    }
        ?: return this
    rule.runOnIdle { scroller.config[SemanticsActions.ScrollBy].action?.invoke(0f, below) }
    rule.waitForIdle()
    return this
}

/** The floating stack's top in the root's pixels: the banner strip's while one is reserved, else the menu block's; null: no shell. */
private fun stackTopPx(rule: ComposeTestRule): Float? {
    for (tag in listOf(ShellTags.BANNER_STRIP, ShellTags.BOTTOM_MENU)) {
        val nodes = rule.onAllNodesWithTag(tag).fetchSemanticsNodes()
        if (nodes.isNotEmpty()) return nodes.first().boundsInRoot.top
    }
    return null
}
