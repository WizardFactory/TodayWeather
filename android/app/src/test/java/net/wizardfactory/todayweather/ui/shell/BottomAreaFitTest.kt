package net.wizardfactory.todayweather.ui.shell

import android.graphics.Bitmap
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * BA-12 (#3259, specs/issue-3246.md) on the JVM ([BottomAreaWalk]): Saved Places, Hourly, Daily and Air scrolled to the
 * end with a loaded banner, a late fill, a no-fill and without a banner, with three-button and gesture navigation's
 * insets, at the largest text and in compact landscape (which omits the banner, BA-7). Images go to
 * build/bottom-area-fit/. On an emulator: `BottomAreaDeviceTest`.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-port-xhdpi")
class BottomAreaFitTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val project = File(System.getProperty("tw.projectDir")!!)
    private val inputs = File(project, "../core-domain/src/test/resources/corpus/inputs")
    private val out = File(project, "build/bottom-area-fit").apply { mkdirs() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    @After fun stop() = scope.cancel()

    @Test fun BA_12_withALoadedBanner() = pages(BottomAreaWalk.Case.LOADED, "loaded")
    @Test fun BA_12_withALateFill() = pages(BottomAreaWalk.Case.LATE_FILL, "late-fill")
    @Test fun BA_12_withANoFill() = pages(BottomAreaWalk.Case.NO_FILL, "no-fill")
    @Test fun BA_12_withoutABanner() = pages(BottomAreaWalk.Case.NONE, "none")
    @Test @Config(qualifiers = "+w360dp-h640dp-port")
    fun BA_12_threeButtonNavigation() = pages(BottomAreaWalk.Case.LOADED, "three-button", navigationDp = 48)
    @Test @Config(qualifiers = "+w360dp-h640dp-port")
    fun BA_12_gestureNavigation() = pages(BottomAreaWalk.Case.LOADED, "gesture", navigationDp = 24)
    @Test @Config(fontScale = 2f) fun BA_12_largestText() = pages(BottomAreaWalk.Case.LOADED, "largest-text")
    @Test @Config(qualifiers = "+w832dp-h384dp-land")
    fun BA_12_compactLandscape() = pages(BottomAreaWalk.Case.LOADED, "compact-landscape", strip = false)
    /**
     * Release CI run 46758598106 (`BottomAreaDeviceTest` rotation=90 on the hosted Pixel 8 profile, gesture navigation):
     * a landscape phone whose Saved Places list is longer than the space above the stack. Its last row must scroll whole
     * above the stack, as the weather pages' last cards do.
     */
    @Test @Config(qualifiers = "+w914dp-h411dp-land")
    fun BA_12_landscapePhoneWithGestureNavigation() = pages(BottomAreaWalk.Case.LOADED, "landscape-gesture", navigationDp = 24, statusDp = 24, strip = false)

    /**
     * CODEX-3271-10: a hardware keyboard's Tab moves the focus down Hourly; each focused item the page scrolls into view
     * lies whole above the floating stack (the banner and the menu), not under it. Hourly with the banner, 24 dp insets.
     */
    @Test
    fun BA_12_tabFocusScrollsItemsAboveTheStack() {
        val walk = BottomAreaWalk(rule, scope, read = { File(inputs, it).readText() }, quiet = {
            rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
            rule.waitForIdle()
        })
        walk.show(BottomAreaWalk.Case.LOADED)
        rule.runOnUiThread {
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0),
                WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, 48)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, 48))
                    .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).build())
        }
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(net.wizardfactory.todayweather.core.domain.shell.Tab.HOURLY)).performClick()
        rule.waitForIdle()
        assertEquals("the banner shows", true, walk.stripShown())
        val problems = mutableListOf<String>()
        var underPage = 0
        // A hardware keyboard: the window leaves touch mode, as its first key does on a device (ViewRootImpl), so
        // clickables take the focus; the menu button takes it, then Tab moves it down the page.
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(root, false)
        }
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        repeat(20) { press ->
            rule.onRoot().performKeyInput { pressKey(Key.Tab) }
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(1_000)
            rule.waitForIdle()
            val focused = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = true)
                .fetchSemanticsNodes().lastOrNull()
            if (focused == null) return@repeat
            val inPage = generateSequence(focused) { it.parent }.any { it.config.getOrNull(SemanticsProperties.TestTag) == ForecastTags.PAGE }
            if (!inPage) return@repeat
            underPage++
            val top = walk.stackTopPx()
            val bottom = focused.fullBottom()
            if (bottom > top + 1f) problems += "Tab ${press + 1}: the focused ${focused.config.getOrNull(SemanticsProperties.Text)} ends at $bottom px, under the stack's top $top px"
        }
        assertEquals("Tab reached the page's items", true, underPage > 0)
        assertEquals(emptyList<String>(), problems)
    }

    /**
     * The node's whole bottom in the root's pixels, from its layout and not its clipped bounds (CODEX-3271-13): an item the
     * scroll container clips still reports where it really ends.
     */
    private fun androidx.compose.ui.semantics.SemanticsNode.fullBottom(): Float = positionInRoot.y + size.height

    /** Shows the pages with [case]'s banner and 24 dp status and navigation insets, on Hourly. */
    private fun hourly(case: BottomAreaWalk.Case): BottomAreaWalk {
        val walk = BottomAreaWalk(rule, scope, read = { File(inputs, it).readText() }, quiet = {
            rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
            rule.waitForIdle()
        })
        walk.show(case)
        // API 24 keeps the window's own insets: the stand-in ones would count as a keyboard there.
        if (android.os.Build.VERSION.SDK_INT > 24) rule.runOnUiThread {
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0),
                WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, 48)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, 48))
                    .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).build())
        }
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(net.wizardfactory.todayweather.core.domain.shell.Tab.HOURLY)).performClick()
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
        return walk
    }

    /** The window leaves touch mode, as its first key does on a device (ViewRootImpl), so clickables take the focus. */
    private fun leaveTouchMode() {
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(root, false)
        }
        rule.waitForIdle()
    }

    private fun focusedInPage(): androidx.compose.ui.semantics.SemanticsNode? =
        rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = true).fetchSemanticsNodes().lastOrNull()
            ?.takeIf { node -> generateSequence(node) { it.parent }.any { it.config.getOrNull(SemanticsProperties.TestTag) == ForecastTags.PAGE } }

    /**
     * CODEX-3271-11: an accessibility service asks the platform to show a node on screen (`ACTION_SHOW_ON_SCREEN` through
     * the view's real `AccessibilityNodeProvider`); with the banner shown, Hourly's 00시–03시 air row, and on Daily and
     * Air the lowest node on screen that runs under the stack, end whole above it.
     */
    @Test
    fun BA_12_accessibilityShowOnScreenBringsTheRowAboveTheStack() = showOnScreen(listOf(Tab.HOURLY, Tab.DAILY, Tab.AIR))

    /**
     * CODEX-3271-11 on all four pages of a short landscape phone, where Saved Places' last row also runs under the stack;
     * on a page with no such node at its start, the page is first scrolled so that one runs under the stack.
     */
    @Test @Config(qualifiers = "+w800dp-h360dp-land")
    fun BA_12_accessibilityShowOnScreenOnAllFourPagesInLandscape() =
        showOnScreen(listOf(Tab.HOURLY, Tab.DAILY, Tab.AIR, Tab.LOCATIONS), strip = false)

    /**
     * On each of [tabs]: an accessibility node (the merged tree, as a service sees it: text or an action) of the page
     * that runs under the stack, its top on screen; show-on-screen through the real node provider must end it whole
     * above the stack. Hourly takes its 00시–03시 air row when it runs there. Where no node runs there, the page is first
     * scrolled until the next node below the stack's top runs half under it. [strip]: whether the banner's strip is
     * expected.
     */
    private fun showOnScreen(tabs: List<Tab>, strip: Boolean = true) {
        val walk = hourly(BottomAreaWalk.Case.LOADED)
        assertEquals("the banner's strip", strip, walk.stripShown())
        val compose = (rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0)
        // A screen reader: touch exploration on, so each page's viewport ends at the stack's top (design D).
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(true)
        }
        rule.waitForIdle()
        val problems = mutableListOf<String>()
        val pages = mapOf(Tab.HOURLY to ForecastTags.PAGE, Tab.DAILY to ForecastTags.PAGE, Tab.AIR to "air-page", Tab.LOCATIONS to "places-page")
        for (tab in tabs) {
            val page = pages.getValue(tab)
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
            rule.waitForIdle()
            val inPage = androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(page))
            val top = walk.stackTopPx()
            val pageTop = rule.onNodeWithTag(page).fetchSemanticsNode().positionInRoot.y
            val reachable = (SemanticsMatcher.keyIsDefined(SemanticsProperties.Text) or SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick)) and inPage
            // Short enough to fit above the stack.
            fun nodes(matcher: SemanticsMatcher) = rule.onAllNodes(matcher).fetchSemanticsNodes().filter { it.size.height < top - pageTop }
            // Partly shown: with the viewport ending at the stack's top, a node wholly past it is not in the tree a service reads.
            fun under(node: androidx.compose.ui.semantics.SemanticsNode) = node.positionInRoot.y < top - 1f && node.fullBottom() > top + 1f
            fun pick() = nodes(androidx.compose.ui.test.hasText("00시", substring = true) and inPage)
                .filter { tab == Tab.HOURLY && under(it) }.maxByOrNull { it.fullBottom() }
                ?: nodes(reachable).filter(::under).maxByOrNull { it.fullBottom() }
            var found = pick()
            if (found == null) {
                val next = nodes(reachable).filter { it.positionInRoot.y >= top }.minByOrNull { it.positionInRoot.y }
                if (next != null) {
                    val by = next.fullBottom() - top - next.size.height / 2f
                    rule.onNodeWithTag(page).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
                    rule.waitForIdle()
                    found = pick()
                }
            }
            val row = found ?: run {
                problems += "$tab: no node runs under the stack's top $top px"
                continue
            }
            var handled = false
            rule.runOnUiThread {
                val provider = compose.accessibilityNodeProvider ?: error("no accessibility node provider")
                handled = provider.performAction(row.id, android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id, null)
            }
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(1_000)
            rule.waitForIdle()
            val after = rule.onNode(SemanticsMatcher("node ${row.id}") { it.id == row.id }, useUnmergedTree = true).fetchSemanticsNode()
            if (!handled) problems += "$tab: the provider did not take the request"
            if (after.fullBottom() > walk.stackTopPx() + 1f) {
                problems += "$tab: node ${row.id} (${row.config.getOrNull(SemanticsProperties.Text) ?: row.config.getOrNull(SemanticsProperties.TestTag)}) ends at ${after.fullBottom()} px, the stack's top is ${walk.stackTopPx()} px"
            }
        }
        assertEquals(emptyList<String>(), problems)
    }

    /**
     * CODEX-3271-20 (round 13): Hourly's small 대기환경기준 button, whose accessibility bounds run past its layout (the
     * minimum touch target), shows whole with its bottom exactly at the viewport's end and has the accessibility focus;
     * then the banner is reserved. It stays whole above the stack, focused and in the tree a service reads.
     */
    @Test @Config(sdk = [24, 34])
    fun BA_12_aLateBannerKeepsTheFocusedStandardButtonAtTheViewportsEndShown() {
        val walk = hourly(BottomAreaWalk.Case.NO_FILL)
        val banner = walk.banner!!
        assertEquals("no strip yet", false, walk.stripShown())
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(true)
        }
        rule.waitForIdle()
        val inPage = androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(ForecastTags.PAGE))
        fun button() = rule.onAllNodes(androidx.compose.ui.test.hasText("대기환경기준", substring = true) and
            SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick) and inPage).fetchSemanticsNodes().single()
        fun viewportEnd() = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).fetchSemanticsNode().boundsInRoot.bottom
        val by = button().fullBottom() - viewportEnd()
        rule.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the button's layout ends at the viewport's end", viewportEnd(), button().fullBottom(), 0.5f)
        val id = button().id
        val compose = (rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0)
        var handled = false
        var reported = android.graphics.Rect()
        rule.runOnUiThread {
            val provider = compose.accessibilityNodeProvider!!
            handled = provider.performAction(id, android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
            provider.findFocus(android.view.accessibility.AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)?.getBoundsInScreen(reported)
        }
        assertTrue("the focus was handled", handled)
        val oldEnd = viewportEnd()
        banner.wanted = true
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the strip is reserved", true, walk.stripShown())
        val top = walk.stackTopPx()
        assertTrue("the shrunken viewport ($top px) would cut the button (old end $oldEnd px; reported $reported)", top < oldEnd - 1f)
        assertTrue("the button ends at ${button().fullBottom()} px, the stack's top is $top px", button().fullBottom() <= top + 1f)
        var focused: Boolean? = null
        rule.runOnUiThread { focused = compose.accessibilityNodeProvider?.createAccessibilityNodeInfo(id)?.isAccessibilityFocused }
        assertEquals("the button keeps the accessibility focus", true, focused)
    }

    /**
     * CODEX-3271-12: Tab focuses a row near the bottom with no banner; then the banner is reserved and the stack
     * grows: the focused row ends whole above the new stack.
     */
    @Test
    fun BA_12_aLateBannerKeepsTheFocusedRowAboveTheStack() {
        val walk = hourly(BottomAreaWalk.Case.NO_FILL)
        val banner = walk.banner!!
        assertEquals("no strip yet", false, walk.stripShown())
        leaveTouchMode()
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        var focused: androidx.compose.ui.semantics.SemanticsNode? = null
        // Tab down the page until the focused item lies where a banner would cover it (within 60 dp above the menu).
        for (press in 1..30) {
            rule.onRoot().performKeyInput { pressKey(Key.Tab) }
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(1_000)
            rule.waitForIdle()
            val node = focusedInPage() ?: continue
            if (node.fullBottom() > walk.stackTopPx() - 60 * rule.density.density) {
                focused = node
                break
            }
        }
        val row = focused ?: error("Tab reached no item near the menu")
        banner.wanted = true
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the strip is reserved", true, walk.stripShown())
        val after = rule.onNode(SemanticsMatcher("node ${row.id}") { it.id == row.id }, useUnmergedTree = true).fetchSemanticsNode()
        val top = walk.stackTopPx()
        assertEquals("the focused row ends at ${after.fullBottom()} px, the stack's top is $top px", true, after.fullBottom() <= top + 1f)
        assertEquals("the same row keeps the focus after the reservation", true, after.config.getOrNull(SemanticsProperties.Focused))
    }

    private fun pages(case: BottomAreaWalk.Case, name: String, navigationDp: Int = 0, statusDp: Int = 0, strip: Boolean? = null) {
        val walk = BottomAreaWalk(rule, scope, read = { File(inputs, it).readText() },
            quiet = {
                rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
                rule.waitForIdle()
            },
            capture = { shot ->
                val image = rule.onRoot().captureToImage().asAndroidBitmap()
                File(out, "$shot.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
            })
        walk.show(case)
        if (navigationDp > 0) {
            rule.runOnUiThread {
                ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0),
                    WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigationDp * 2)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigationDp * 2))
                        .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, statusDp * 2, 0, 0)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars(), Insets.of(0, statusDp * 2, 0, 0)).build())
            }
            rule.waitForIdle()
        }
        val expected = strip ?: (case == BottomAreaWalk.Case.LOADED || case == BottomAreaWalk.Case.LATE_FILL)
        assertEquals("$name: the strip", expected, walk.stripShown())
        assertEquals(name, emptyList<String>(), walk.walk(name))
    }
}
