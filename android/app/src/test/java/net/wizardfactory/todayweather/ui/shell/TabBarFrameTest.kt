package net.wizardfactory.todayweather.ui.shell

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.test.assertEquals
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The tab bar's form, height and the stack around it in the frame they are drawn (#3395, CODEX-3396-5): the bar chooses its
 * form from the width it is laid out in, and the page's viewport ends at the bar it draws, in the first frame of a width
 * change across the Row's split, of a first launch, of a recreation into another window and with side insets the
 * configuration's width includes (as `screenWidthDp` does on API 35 and later). In each checked frame every shown label lies
 * whole on one line in its own tab, the four tabs show one form, the bar is 48 dp only with icons only, and the viewport
 * ends at the bar's top. English at mdpi, where 225 dp gives the first tab 57 px and 226 dp 56 px (TabLabelsFitTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "en-rUS-w411dp-h891dp-port")
class TabBarFrameTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private enum class Form { FULL, SHORT, NONE }

    private val full = listOf("Locations", "Hourly", "Daily", "AQI")
    private val short = listOf("Places", "Hourly", "Daily", "AQI")

    private fun shell(width: () -> Dp?): @Composable () -> Unit = {
        val w = width()
        Box(if (w != null) Modifier.width(w) else Modifier.fillMaxSize()) {
            TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"), onRefresh = {}, onMenuRow = {}, onExit = {})
        }
    }

    @Test
    fun aWidthChangeAcrossTheRowSplitIsRightInItsFirstFrame() {
        var width by mutableStateOf(411.dp)
        rule.setContent(shell { width })
        rule.waitForIdle()
        val problems = mutableListOf<String>()
        check("411 dp", Form.FULL, problems)
        for ((next, form) in listOf(225.dp to Form.FULL, 226.dp to Form.SHORT, 225.dp to Form.FULL, 165.dp to Form.SHORT,
            166.dp to Form.NONE, 411.dp to Form.FULL)) {
            rule.mainClock.autoAdvance = false
            width = next
            // The first frame drawn at the new width, then the two after it.
            frameWhere("the bar at $next") { barWidth() == next }
            for (frame in 1..3) {
                if (frame > 1) rule.mainClock.advanceTimeByFrame()
                check("$next, frame $frame", form, problems)
            }
            rule.mainClock.autoAdvance = true
            rule.waitForIdle()
        }
        assertEquals(emptyList(), problems)
    }

    @Test
    fun aFirstLaunchIntoANarrowerBoxIsRightInItsFirstFrame() {
        rule.mainClock.autoAdvance = false
        rule.setContent(shell { 200.dp })
        val problems = mutableListOf<String>()
        check("first frame at 200 dp in a 411 dp window", Form.SHORT, problems)
        assertEquals(emptyList(), problems)
    }

    @Test
    fun aRecreationIntoANarrowerWindowIsRightInItsFirstFrame() {
        val render = shell { null }
        rule.setContent(render)
        rule.waitForIdle()
        val problems = mutableListOf<String>()
        check("411 dp before the recreation", Form.FULL, problems)
        RuntimeEnvironment.setQualifiers("+w200dp")
        rule.mainClock.autoAdvance = false
        rule.activityRule.scenario.recreate()
        rule.activityRule.scenario.onActivity { it.setContent(content = render) }
        check("first frame after the recreation into 200 dp", Form.SHORT, problems)
        assertEquals(emptyList(), problems)
    }

    /** API 35 and later: `screenWidthDp` includes the side insets, here 260 dp with 24 dp on each side, so the bar is 212 dp. */
    @Test
    @Config(qualifiers = "en-rUS-w260dp-h891dp-port")
    fun sideInsetsTheConfigurationIncludesAreRightInTheFirstFrame() {
        var shown by mutableStateOf(false)
        val render = shell { null }
        // Before the shell, a box that reads the insets, so the view's inset holder is listening when they arrive.
        rule.setContent { if (shown) render() else Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars)) }
        rule.runOnUiThread {
            val side = Insets.of(24, 0, 24, 0)
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.navigationBars(), side).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), side)
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0), insets)
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        // The shell is composed in the next frame, its first, with the insets already known.
        shown = true
        frameWhere("the shell") { rule.onAllNodes(hasTestTag(ShellTags.TAB_MENU)).fetchSemanticsNodes().isNotEmpty() }
        val problems = mutableListOf<String>()
        check("first frame, 212 dp between the side insets", Form.SHORT, problems)
        val bar = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot()
        assertEquals(212f, (bar.right - bar.left).value, 0.5f, "the bar spans the inner width")
        assertEquals(emptyList(), problems)
    }

    /** Advances the clock a frame at a time until [drawn] holds (at most 5 frames: a state written by the test is applied in one). */
    private fun frameWhere(what: String, drawn: () -> Boolean) {
        repeat(5) {
            if (drawn()) return
            rule.mainClock.advanceTimeByFrame()
        }
        if (!drawn()) error("$what is not drawn after 5 frames")
    }

    private fun barWidth(): Dp = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.right - it.left }

    /** The invariants in the frame on screen now, with the [expected] form; what breaks one goes to [problems] under [where]. */
    private fun check(where: String, expected: Form, problems: MutableList<String>) {
        val shown = Tab.entries.map { label(it) }
        val texts = shown.map { it?.layoutInput?.text?.text ?: "" }
        val form = when {
            shown.all { it == null } -> Form.NONE
            texts == full -> Form.FULL
            texts == short -> Form.SHORT
            else -> null
        }
        if (form != expected) problems += "$where: $form $texts, not $expected"
        for ((tab, layout) in Tab.entries.zip(shown)) if (layout != null) cut(layout)?.let { problems += "$where: $tab \"${layout.layoutInput.text}\" $it" }
        val bar = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot()
        val height = bar.bottom - bar.top
        if ((form == Form.NONE) != (kotlin.math.abs(height.value - 48f) < 0.5f)) problems += "$where: the bar is $height high for $form"
        val viewport = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).getUnclippedBoundsInRoot()
        if (kotlin.math.abs((viewport.bottom - bar.top).value) > 0.6f) problems += "$where: the viewport ends at ${viewport.bottom}, the bar starts at ${bar.top}"
    }

    /** The tab's shown label as laid out now, read from its text node under the tab (outside the accessibility tree); null with icons only. */
    private fun label(tab: Tab): TextLayoutResult? = tabLabel(rule, tab)

    private fun cut(layout: TextLayoutResult): String? = when {
        layout.lineCount != 1 -> "is laid out on ${layout.lineCount} lines"
        layout.isLineEllipsized(0) -> "is ellipsized"
        layout.hasVisualOverflow || layout.multiParagraph.didExceedMaxLines -> "is cut (${layout.multiParagraph.intrinsics.maxIntrinsicWidth} wide in ${layout.size})"
        else -> null
    }
}

/**
 * The label a tab shows, as its text node laid it out in the last layout pass: the tab's text node that is not its Ionicons
 * glyph (a private-use character), found in the unmerged tree, where the nodes under the tab's `clearAndSetSemantics`
 * remain for tests though accessibility services do not see them (CODEX-3396-6); null with icons only.
 */
internal fun tabLabel(rule: androidx.compose.ui.test.junit4.ComposeTestRule, tab: Tab): TextLayoutResult? {
    val texts = rule.onAllNodes(hasAnyAncestor(hasTestTag(ShellTags.tab(tab))) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text),
        useUnmergedTree = true).fetchSemanticsNodes()
    val label = texts.filter { node ->
        val text = node.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }.orEmpty()
        text.isNotEmpty() && text.none { it in ''..'' }
    }
    if (label.size > 1) error("$tab has ${label.size} label nodes")
    val node = label.singleOrNull() ?: return null
    val results = mutableListOf<TextLayoutResult>()
    node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(results)
    return results.single()
}
