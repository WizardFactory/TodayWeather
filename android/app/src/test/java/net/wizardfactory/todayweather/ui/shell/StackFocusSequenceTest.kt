package net.wizardfactory.todayweather.ui.shell

import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.random.Random

/**
 * Seeded random sequences against [StackFocus]'s rules (#3270, review round 8): a long page under the shell's stack with a
 * stand-in banner, and 3 to 8 events per sequence (show-on-screen, accessibility focus and its clearing, Tab, Shift+Tab,
 * input focus, banner reserved, released or no fill, mouse wheel, touch press), several in one frame or across frames.
 * A model follows the rules' explicit target and focus; every correction is checked when it is made, and after each
 * sequence settles:
 * - a correction aims at the explicit target, or with none at a focused node (input or accessibility);
 * - an explicit target that survived ends whole above the stack, or its top at the viewport's top when it cannot fit;
 * - no node focused at the end was pushed off the page by a correction aimed at another node.
 * A failure names the seed and its events.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class StackFocusSequenceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private companion object {
        const val PAGE = "sequence-page"
        const val ROWS = 60
        fun row(i: Int) = "sequence-row-$i"
    }

    private val banner = TestBanner(wanted = false)
    private lateinit var scroll: ScrollState
    private lateinit var focusManager: FocusManager
    private var stackFocus: StackFocus? = null

    /** A correction as it was made: its target, the pixels scrolled, the group it followed, and the focused nodes' tops after it. */
    private data class Correction(val target: Int, val by: Float, val group: Int, val focusedTops: Map<Int, Float>)

    private val corrections = mutableListOf<Correction>()
    private var group = 0
    private val focusedAt = mutableMapOf<Int, Set<Int>>()
    private val explicitAt = mutableMapOf<Int, Int?>()

    // The model.
    private var explicit: Int? = null
    private var accessibilityFocused: Int? = null
    private var inputFocused: Int? = null

    private fun composeView() = (rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0)
    private fun nodes(): List<SemanticsNode> = (composeView() as RootForTest).semanticsOwner.getAllSemanticsNodes(mergingEnabled = false)
    private fun node(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()
    private fun SemanticsNode.bottom() = positionInRoot.y + size.height
    private fun stackTop() = node(if (rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().isNotEmpty()) ShellTags.BANNER_STRIP else ShellTags.BOTTOM_MENU)
        .boundsInRoot.top
    private fun viewportTop() = node(ShellTags.page(Tab.HOURLY)).boundsInRoot.top
    private fun rowId(i: Int) = node(row(i)).id
    private fun focusedInput(): Int? = nodes().lastOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }?.id

    private fun setUp() {
        rule.setContent {
            TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"), onRefresh = {}, onMenuRow = {}, onExit = {}, banner = banner.host()) {
                TabContent(refreshing = false, page = {
                    val state = rememberScrollState()
                    scroll = state
                    focusManager = LocalFocusManager.current
                    stackFocus = LocalStackFocus.current
                    Column(Modifier.fillMaxSize().verticalScroll(state).stackBringIntoView(state).testTag(PAGE)) {
                        repeat(ROWS) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable {}.testTag(row(i))) }
                        StackSpacer()
                    }
                })
            }
        }
        rule.waitForIdle()
        // API 24 keeps the window's own insets: the stand-in ones would count as a keyboard there.
        if (android.os.Build.VERSION.SDK_INT > 24) rule.runOnUiThread {
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0),
                WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0))
                    .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, 96)).build())
        }
        shadowOf(rule.activity.getSystemService(AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(true)
        }
        settle()
        stackFocus!!.onCorrection = { target, by ->
            val all = nodes()
            val focused = listOfNotNull(all.lastOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }?.id, accessibilityFocus())
            corrections += Correction(target, by, group, focused.associateWith { id -> all.first { it.id == id }.positionInRoot.y })
        }
    }

    private fun settle() {
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
    }

    private fun leaveTouchMode() {
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(root, false)
        }
    }

    /** Back to the page's top with nothing focused, no strip and no target. */
    private fun reset() {
        rule.runOnUiThread {
            accessibilityFocused?.let { composeView().accessibilityNodeProvider?.performAction(it, AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS, null) }
            focusManager.clearFocus(force = true)
            banner.wanted = false
            stackFocus!!.userInput()
        }
        settle()
        rule.runOnUiThread { scroll.dispatchRawDelta(-scroll.value.toFloat()) }
        settle()
        leaveTouchMode()
        explicit = null
        accessibilityFocused = null
        inputFocused = focusedInput()
        corrections.clear()
        focusedAt.clear()
        explicitAt.clear()
        group = 0
        record()
    }

    private sealed interface Event {
        /** In a frame with others, on the main thread. */
        sealed interface Same : Event
        data class ShowOnScreen(val row: Int) : Same
        data class AccessibilityFocus(val row: Int) : Same
        data object ClearAccessibilityFocus : Same
        data class InputFocus(val row: Int) : Same
        data object Reserve : Same
        data object Release : Same
        /** Injected input, a frame of its own. */
        data object TabKey : Event
        data object ShiftTab : Event
        data class Wheel(val notches: Int) : Event
        data object Press : Event
    }

    private fun randomEvent(random: Random): Event {
        // Half the rows chosen lie about the stack's top at the page's start (rows 10 to 15 of 48 dp), where it matters.
        fun row() = if (random.nextBoolean()) 10 + random.nextInt(6) else random.nextInt(20)
        return when (random.nextInt(13)) {
            0, 1, 2 -> Event.ShowOnScreen(row())
            3, 4 -> Event.AccessibilityFocus(row())
            5 -> Event.ClearAccessibilityFocus
            6 -> Event.TabKey
            7 -> Event.ShiftTab
            8 -> Event.InputFocus(row())
            9, 10 -> Event.Reserve
            11 -> if (random.nextBoolean()) Event.Release else Event.Wheel(if (random.nextBoolean()) 1 else -1)
            else -> Event.Press
        }
    }

    /** The node Compose has the accessibility focus on, among the rows (Compose can drop it on its own). */
    private fun accessibilityFocus(): Int? {
        val provider = composeView().accessibilityNodeProvider ?: return null
        return (0 until ROWS).map { rowIdNow(it) }.firstOrNull { provider.createAccessibilityNodeInfo(it)?.isAccessibilityFocused == true }
    }

    private fun rowIdNow(i: Int) = nodes().first { it.config.getOrNull(SemanticsProperties.TestTag) == row(i) }.id

    /** After an event: an input focus gained by another node drops the explicit target (rule 2). */
    private fun noteInputFocus() {
        accessibilityFocused = accessibilityFocus()
        val now = focusedInput()
        if (now != inputFocused) {
            inputFocused = now
            if (now != null && explicit != null && explicit != now) explicit = null
        }
    }

    private fun apply(event: Event.Same) {
        val provider = composeView().accessibilityNodeProvider!!
        when (event) {
            is Event.ShowOnScreen -> {
                val id = rowId(event.row)
                if (provider.performAction(id, AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id, null)) explicit = id
            }
            is Event.AccessibilityFocus -> {
                val id = rowId(event.row)
                if (provider.performAction(id, AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)) {
                    if (explicit != null && explicit != id) explicit = null
                    accessibilityFocused = id
                }
            }
            Event.ClearAccessibilityFocus -> accessibilityFocused?.let { id ->
                if (provider.performAction(id, AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS, null)) {
                    if (explicit == id) explicit = null
                    accessibilityFocused = null
                }
            }
            is Event.InputFocus -> node(row(event.row)).config.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke()
            Event.Reserve -> banner.wanted = true
            Event.Release -> banner.wanted = false
        }
        noteInputFocus()
    }

    private fun inject(event: Event) {
        when (event) {
            Event.TabKey -> rule.onRoot().performKeyInput { pressKey(Key.Tab) }
            Event.ShiftTab -> rule.onRoot().performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Tab) } }
            is Event.Wheel -> {
                rule.onNodeWithTag(PAGE).performMouseInput { moveTo(center); scroll(event.notches.toFloat()) }
                explicit = null
            }
            Event.Press -> {
                rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(Offset(width / 2f, height * 0.3f)); up() }
                explicit = null
                leaveTouchMode()
            }
            else -> error("not injected: $event")
        }
        rule.runOnUiThread { noteInputFocus() }
    }

    /** The model's state after [group], for the corrections made in the frames that follow it. */
    private fun record() {
        focusedAt[group] = setOfNotNull(inputFocused, accessibilityFocused)
        explicitAt[group] = explicit
    }

    private fun sequence(seed: Int): List<String> {
        val random = Random(seed)
        val events = List(3 + random.nextInt(6)) { randomEvent(random) }
        // Frames: a run of same-frame events shares one; injected input has its own.
        val groups = mutableListOf<MutableList<Event>>()
        for (event in events) {
            if (event is Event.Same && groups.lastOrNull()?.all { it is Event.Same } == true && random.nextBoolean()) groups.last() += event
            else groups += mutableListOf(event)
        }
        val log = mutableListOf<String>()
        rule.mainClock.autoAdvance = false
        for (frame in groups) {
            group++
            if (frame.first() is Event.Same) rule.runOnUiThread { frame.forEach { apply(it as Event.Same) } } else inject(frame.single())
            record()
            val gap = when (random.nextInt(3)) {
                0 -> 1
                1 -> 3
                else -> 0
            }
            log += "${frame.joinToString(" + ")} then ${if (gap == 0) "400 ms" else "$gap frame(s)"}"
            if (gap == 0) rule.mainClock.advanceTimeBy(400) else repeat(gap) { rule.mainClock.advanceTimeByFrame() }
        }
        group++
        record()
        settle()
        rule.runOnUiThread { noteInputFocus() }
        record()
        return log
    }

    private fun check(seed: Int, log: List<String>): List<String> {
        val problems = mutableListOf<String>()
        // Injected input can let frames pass before its event arrives: a correction counts against the state before or after
        // the group it was made in.
        fun allowed(target: Int, g: Int): Boolean {
            val explicitThen = explicitAt[g]
            return if (explicitThen != null) target == explicitThen else target in focusedAt[g].orEmpty()
        }
        for (c in corrections) {
            // Or a node focused when it was made: Compose can move the input focus on its own between the frames read here.
            val focusedThen = c.target in c.focusedTops.keys && explicitAt[c.group] == null && explicitAt[c.group - 1] == null
            if (!allowed(c.target, c.group) && !allowed(c.target, c.group - 1) && !focusedThen) {
                problems += "a correction of ${c.by} px aimed at node ${c.target} in group ${c.group}, with the explicit target " +
                    "${explicitAt[c.group - 1]} then ${explicitAt[c.group]} and focus ${focusedAt[c.group - 1]} then ${focusedAt[c.group]}"
            }
        }
        val all = nodes()
        val top = stackTop()
        val viewTop = viewportTop()
        explicit?.let { id ->
            val node = all.firstOrNull { it.id == id }
            if (node != null && node.bottom() > top + 1f && node.positionInRoot.y > viewTop + 1f) {
                problems += "the explicit target $id ends at ${node.bottom()} px under the stack's top $top px"
            }
        }
        for (focused in setOfNotNull(focusedInput(), accessibilityFocused)) {
            val height = all.firstOrNull { it.id == focused }?.size?.height ?: continue
            for (c in corrections) {
                if (c.target == focused) continue
                val after = c.focusedTops[focused] ?: continue
                if (after + c.by >= viewTop - 0.5f && after + height <= viewTop + 0.5f) {
                    problems += "focused node $focused was pushed off the page's top ($viewTop px) by a correction of ${c.by} px aimed at ${c.target}"
                }
            }
        }
        return problems.map { "seed $seed: $it; events: ${log.joinToString(" | ")}" }
    }

    private fun run(seeds: IntRange) {
        setUp()
        val failures = mutableListOf<String>()
        var explicitCorrections = 0
        var focusCorrections = 0
        var explicitAtEnd = 0
        var strips = 0
        for (seed in seeds) {
            reset()
            val log = sequence(seed)
            failures += check(seed, log)
            val explicitOnes = corrections.count { c -> c.target == explicitAt[c.group] || c.target == explicitAt[c.group - 1] }
            explicitCorrections += explicitOnes
            focusCorrections += corrections.size - explicitOnes
            if (explicit != null) explicitAtEnd++
            if (rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().isNotEmpty()) strips++
        }
        val coverage = "${seeds.count()} seeds: $explicitCorrections explicit and $focusCorrections focus corrections, " +
            "$explicitAtEnd sequences ending with an explicit target, $strips with the strip reserved"
        println(coverage)
        if (failures.isNotEmpty()) fail("${failures.size} problem(s) in $coverage:\n" + failures.joinToString("\n"))
        // The sequences reach every rule: corrections of both kinds, explicit targets that survive, a reserved strip.
        if (explicitCorrections == 0 || focusCorrections == 0 || explicitAtEnd == 0 || strips == 0) fail("too little coverage: $coverage")
    }

    @Test @Config(sdk = [34])
    fun randomSequencesKeepTheRulesOnApi34() = run(1..300)

    @Test @Config(sdk = [24])
    fun randomSequencesKeepTheRulesOnApi24() = run(1001..1100)
}
