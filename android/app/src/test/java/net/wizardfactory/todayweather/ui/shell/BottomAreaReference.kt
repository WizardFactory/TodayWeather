package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import net.wizardfactory.todayweather.ui.chart.Pixels

/**
 * A Cordova capture with the native bottom area in place of its tab bar (#3259): the rounded menu and the banner strip
 * replace the Cordova tab bar by design (AK, 2026-11-29; specs/issue-3246.md BA-1), so the capture keeps comparing
 * the page above it and takes the rows from [top] (in pixels, the menu block's top) to the bottom from [native].
 * The menu itself is checked by `BottomAreaTest`, `ShellTest` and the fit suites.
 */
internal fun Pixels.withNativeBottomArea(native: Pixels, top: Int): Pixels {
    if (width != native.width || height != native.height) return this
    val pixels = argb.copyOf()
    val start = top.coerceIn(0, height) * width
    native.argb.copyInto(pixels, start, start, height * width)
    return Pixels(width, height, pixels)
}

/** The menu block's top in the root's pixels, where the native bottom area starts. */
internal fun ComposeTestRule.bottomAreaTop(): Int =
    Math.round(onNodeWithTag(ShellTags.BOTTOM_MENU).getBoundsInRoot().top.value * density.density)
