package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import net.wizardfactory.todayweather.ui.chart.Pixels

/**
 * A Cordova capture with the native bottom stack in place of its tab bar (#3259, #3270, #3392): the native bar and the
 * banner replace the Cordova tab bar by design (AK, 2026-11-29 and 2026-12-02; specs/issue-3246.md BA-1), so the capture
 * keeps comparing the page above the stack and takes the rows from [top] (in pixels, the stack's top) to the bottom from
 * [native]. The menu itself is checked by `BottomAreaTest`, `ShellTest` and the fit suites.
 */
internal fun Pixels.withNativeBottomArea(native: Pixels, top: Int): Pixels {
    if (width != native.width || height != native.height) return this
    val pixels = argb.copyOf()
    val start = top.coerceIn(0, height) * width
    native.argb.copyInto(pixels, start, start, height * width)
    return Pixels(width, height, pixels)
}

/** The bottom stack's top in the root's pixels: the banner strip's while one is reserved, else the menu block's. */
internal fun ComposeTestRule.bottomAreaTop(): Int {
    val strip = onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().isNotEmpty()
    val top = onNodeWithTag(if (strip) ShellTags.BANNER_STRIP else ShellTags.BOTTOM_MENU).getBoundsInRoot().top
    return Math.round(top.value * density.density)
}
