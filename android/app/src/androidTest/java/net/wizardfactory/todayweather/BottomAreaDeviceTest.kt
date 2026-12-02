package net.wizardfactory.todayweather

import android.app.UiAutomation
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.os.ParcelFileDescriptor
import android.view.ViewGroup
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performSemanticsAction
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.places.PlacesTags
import net.wizardfactory.todayweather.ui.shell.BottomAreaWalk
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.shell.StripReservation
import net.wizardfactory.todayweather.ui.shell.enableShellSystemBars
import net.wizardfactory.todayweather.ui.shell.performScrollToAboveStack
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * BA-12 and BA-11 (#3259, specs/issue-3246.md) on an emulator, with the device's own insets, navigation mode, font
 * scale and keyboard: [BottomAreaWalk] over the production pages and the offline corpus with a stand-in banner that
 * loads, fills late, gets no fill or is absent; and the real keyboard and editing in Saved Places. Runner arguments
 * set the window (and are restored after each test): `-e font 2.0`, `-e nav threebutton|gestural` (API 29+),
 * `-e rotation 90`; `-e strip present|omitted` is the banner state the window must give (BA-7), which every test
 * asserts. Release CI runs the combinations named in tools/release-ci/run-device-tests.sh. Screens go to the app's
 * external files, `bottom-area/`.
 */
@RunWith(AndroidJUnit4::class)
class BottomAreaDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val out by lazy { File(instrumentation.targetContext.getExternalFilesDir(null), "bottom-area").apply { mkdirs() } }
    private fun arg(name: String): String? = TestRunner.args.getString(name)
    private val label get() = arg("label") ?: listOfNotNull(arg("nav"), arg("font")?.let { "font$it" }, arg("rotation")?.let { "rot$it" })
        .joinToString("-").ifEmpty { "device" }
    private var restore = mutableListOf<String>()

    private fun shell(command: String): String {
        val pfd: ParcelFileDescriptor = instrumentation.uiAutomation.executeShellCommand(command)
        return ParcelFileDescriptor.AutoCloseInputStream(pfd).bufferedReader().use { it.readText() }
    }

    /** The window the arguments ask for, set before the screens are shown; and the app's window as MainActivity sets it. */
    @Before fun window() {
        arg("font")?.let { font ->
            restore += "settings put system font_scale ${shell("settings get system font_scale").trim().ifEmpty { "1.0" }}"
            shell("settings put system font_scale $font")
            rule.waitUntil(10_000) { rule.activity.resources.configuration.fontScale == font.toFloat() }
        }
        val nav = arg("nav")
        if (Build.VERSION.SDK_INT >= 29) {
            // CODEX-3266-15: the mode asked for is the one in effect, by the overlay and by the window's inset.
            val current = activeNav()
            if (nav != null && nav != current) {
                if (current != null) restore += "cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.$current"
                shell("cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.$nav")
            }
            if (nav != null) rule.waitUntil(15_000) { activeNav() == nav && navInsetMatches(nav) }
        } else {
            // API 24 to 28 have three-button navigation only; the runner's nav argument cannot change it.
            rule.waitUntil(5_000) { navInsetMatches("threebutton") }
        }
        if (arg("rotation") == "90") {
            instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_90)
            rule.waitUntil(10_000) { rule.activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE }
        }
        // As MainActivity: edge to edge with the shell's bars, and the window resized for the keyboard (adjustResize).
        rule.runOnUiThread {
            rule.activity.enableShellSystemBars()
            rule.activity.window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
        rule.waitForIdle()
    }

    /** The navigation-bar overlay in effect (API 29+): gestural, threebutton or twobutton. */
    private fun activeNav(): String? =
        Regex("\\[x] com\\.android\\.internal\\.systemui\\.navbar\\.(\\w+)").find(shell("cmd overlay list android"))?.groupValues?.get(1)

    /** The window's bottom navigation inset fits [nav] in portrait: the gesture handle's strip under 40 dp, buttons 40 dp or more. */
    private fun navInsetMatches(nav: String): Boolean {
        var bottom = 0f
        rule.runOnUiThread {
            val px = ViewCompat.getRootWindowInsets(rule.activity.window.decorView)?.getInsets(WindowInsetsCompat.Type.navigationBars())?.bottom ?: 0
            bottom = px / rule.activity.resources.displayMetrics.density
        }
        return if (nav == "gestural") bottom in 1f..39f else bottom >= 40f
    }

    @After fun stop() {
        scope.cancel()
        if (arg("rotation") == "90") instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_0)
        restore.reversed().forEach { shell(it) }
    }

    private fun quiet() {
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun capture(name: String) {
        // Compose captures need PixelCopy (API 26).
        if (Build.VERSION.SDK_INT < 26) return
        val image = rule.onRoot().captureToImage().asAndroidBitmap()
        File(out, "$label-$name.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun walk() = BottomAreaWalk(rule, scope,
        read = { name -> instrumentation.context.assets.open("corpus/inputs/$name").bufferedReader().use { it.readText() } },
        quiet = ::quiet, capture = ::capture)

    /** The banner state this window must give with a banner that fills (BA-7): the runner's `strip`, present by default. */
    private val stripExpected get() = arg("strip") != "omitted"

    private fun pages(case: BottomAreaWalk.Case, name: String) {
        val walk = walk()
        walk.show(case)
        val config = rule.activity.resources.configuration
        val strip = walk.stripShown()
        File(out, "$label-$name.txt").writeText("${config.screenWidthDp}x${config.screenHeightDp} dp font=${config.fontScale} strip=$strip\n")
        val filled = case == BottomAreaWalk.Case.LOADED || case == BottomAreaWalk.Case.LATE_FILL
        assertEquals("$name: the strip in ${config.screenWidthDp}x${config.screenHeightDp} dp at ${config.fontScale}", filled && stripExpected, strip)
        assertEquals(name, emptyList<String>(), walk.walk("$label-$name"))
    }

    @Test fun BA_12_withALoadedBanner() = pages(BottomAreaWalk.Case.LOADED, "loaded")
    @Test fun BA_12_withALateFill() = pages(BottomAreaWalk.Case.LATE_FILL, "late-fill")
    @Test fun BA_12_withANoFill() = pages(BottomAreaWalk.Case.NO_FILL, "no-fill")
    @Test fun BA_12_withoutABanner() = pages(BottomAreaWalk.Case.NONE, "none")

    /**
     * CODEX-3271-21 (design D): an accessibility service (UiAutomation, through the platform's accessibility path and the
     * compose view's node provider) turns touch exploration on, as a screen reader does, and asks to show a Hourly node
     * that the viewport's end partly cuts; with touch exploration on the viewport ends at the stack's top, and the node's
     * whole bottom ends above it. Where the platform does not turn touch exploration on for the service, the page stays
     * in touch mode and the test checks Compose's own result instead: the node whole inside the page.
     */
    @Test
    fun BA_12_accessibilityShowOnScreenThroughTheService() {
        val walk = walk()
        walk.show(BottomAreaWalk.Case.LOADED)
        assertEquals("the strip", stripExpected, walk.stripShown())
        // The instrumentation's one UiAutomation: asking for another with other flags reconnects it and drops the rotation lock.
        val automation = instrumentation.uiAutomation
        val serviceInfo = automation.serviceInfo
        val flags = serviceInfo.flags
        serviceInfo.flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_REQUEST_TOUCH_EXPLORATION_MODE
        automation.serviceInfo = serviceInfo
        try {
            showOnScreenThroughTheService(walk, automation)
        } finally {
            automation.serviceInfo = automation.serviceInfo.also { it.flags = flags }
        }
    }

    private fun showOnScreenThroughTheService(walk: BottomAreaWalk, automation: UiAutomation) {
        val manager = rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)
        val exploring = runCatching { rule.waitUntil(10_000) { manager.isTouchExplorationEnabled } }.isSuccess
        rule.waitForIdle()
        quiet()
        File(out, "$label-show-on-screen.txt").writeText("touch exploration: $exploring\n")
        val viewport = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).fetchSemanticsNode().boundsInRoot.bottom
        if (exploring) assertEquals("touch exploration: the viewport ends at the stack's top", walk.stackTopPx(), viewport, 1f)
        rule.waitUntil(10_000) { automation.rootInActiveWindow != null }
        val inPage = hasAnyAncestor(hasTestTag(ForecastTags.PAGE)) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text)
        fun bottom(node: SemanticsNode) = node.positionInRoot.y + node.size.height
        val screen = rule.onRoot().fetchSemanticsNode().size.height
        val pageTop = rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).fetchSemanticsNode().positionInRoot.y
        fun text(node: SemanticsNode) = node.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()
        // A node a reader reaches by its text, alone with it on the page, short enough to fit above the stack.
        fun candidates(): List<SemanticsNode> {
            val nodes = rule.onAllNodes(inPage).fetchSemanticsNodes()
            val top = walk.stackTopPx()
            return nodes.filter { node ->
                val label = text(node)
                label.isNotBlank() && nodes.count { text(it).contains(label) } == 1 && node.size.height < top - pageTop
            }
        }
        fun partlyCovered() = candidates().filter { it.positionInRoot.y < walk.stackTopPx() - 1f && bottom(it) > walk.stackTopPx() + 1f && it.positionInRoot.y < screen }
            .maxByOrNull(::bottom)
        var row = partlyCovered()
        if (row == null) {
            // None straddles the stack's top here: scroll until the next one below it does.
            val next = candidates().filter { it.positionInRoot.y >= walk.stackTopPx() }.minByOrNull { it.positionInRoot.y }
                ?: error("no node below the stack's top")
            val by = bottom(next) - walk.stackTopPx() - next.size.height / 2f
            rule.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            rule.waitForIdle()
            row = partlyCovered() ?: error("no node straddles the stack's top after scrolling by $by px")
        }
        // The service's node for it: the same top, left and right on screen (its bottom is cut where the stack covers it).
        val label = text(row)
        val origin = IntArray(2)
        rule.runOnUiThread { (rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0).getLocationOnScreen(origin) }
        val want = row.boundsInRoot
        fun all(node: AccessibilityNodeInfo): Sequence<AccessibilityNodeInfo> = sequence {
            yield(node)
            for (i in 0 until node.childCount) node.getChild(i)?.let { yieldAll(all(it)) }
        }
        val info = all(automation.rootInActiveWindow).firstOrNull { node ->
            val r = android.graphics.Rect().also(node::getBoundsInScreen)
            kotlin.math.abs(r.top - (want.top + origin[1])) <= 2f && kotlin.math.abs(r.left - (want.left + origin[0])) <= 2f &&
                kotlin.math.abs(r.right - (want.right + origin[0])) <= 2f
        } ?: error("the service finds no node at ${want.left + origin[0]},${want.top + origin[1]} for \"$label\"")
        val before = bottom(row)
        assertTrue("the service's request was handled", info.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id))
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val after = rule.onNode(SemanticsMatcher("node ${row.id}") { it.id == row.id }).fetchSemanticsNode()
        val top = walk.stackTopPx()
        capture("show-on-screen")
        if (exploring) {
            assertTrue("\"$label\" ended at $before px, now at ${bottom(after)} px; the stack's top is $top px", bottom(after) <= top + 1f)
        } else {
            val page = rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).fetchSemanticsNode().boundsInRoot.bottom
            assertTrue("touch mode: \"$label\" ends at ${bottom(after)} px inside the page ending at $page px", bottom(after) <= page + 1f)
        }
    }

    private fun imeBottom(): Int {
        var bottom = 0
        rule.runOnUiThread {
            bottom = ViewCompat.getRootWindowInsets(rule.activity.window.decorView)?.getInsets(WindowInsetsCompat.Type.ime())?.bottom ?: 0
        }
        return bottom
    }

    private fun hideKeyboard() {
        rule.runOnUiThread {
            WindowCompat.getInsetsController(rule.activity.window, rule.activity.window.decorView).hide(WindowInsetsCompat.Type.ime())
        }
        rule.waitUntil(10_000) { imeBottom() == 0 }
        rule.waitForIdle()
        quiet()
    }

    /** Taps S02's mode button until it reads [label] (its next state shown), as a user taps again after a missed tap. */
    private fun mode(label: Int) {
        val text = rule.activity.getString(label)
        fun now() = rule.onNodeWithTag(PlacesTags.MODE).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text }
        val seen = mutableListOf(now())
        repeat(3) {
            if (seen.last() == text) return
            rule.onNodeWithTag(PlacesTags.MODE).performClick()
            rule.waitForIdle()
            seen += now()
        }
        assertEquals("the mode button after taps: $seen, ime ${imeBottom()}", text, seen.last())
    }

    private fun bounds(tag: String): DpRect = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot()
    private fun shown(tag: String): DpRect = rule.onNodeWithTag(tag).getBoundsInRoot()
    private fun bannerShows() = rule.onAllNodesWithTag(ShellTags.BANNER).fetchSemanticsNodes().isNotEmpty()
    private fun near(a: Dp, b: Dp) = kotlin.math.abs((a - b).value) <= 1f

    /**
     * BA-11 with the device's keyboard (CODEX-3266-7): editing hides the banner and releases the strip with the last place
     * row whole above the menu, and leaving editing brings it back; searching, the field and the last result row lie
     * whole above the keyboard and the strip is released; with the keyboard closed (still searching) the strip returns.
     */
    @Test
    fun BA_11_theKeyboardAndEditingHideTheBannerAndTheRowsStayReachable() {
        val walk = walk()
        walk.show(BottomAreaWalk.Case.LOADED)
        assertEquals("the window's strip before", stripExpected, walk.stripShown())
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).performClick()
        rule.waitForIdle()

        // Editing (no keyboard): the banner hides, its strip goes, the last place row lies whole above the menu.
        mode(R.string.LOC_OK) // 편집: the button reads 확인
        assertTrue("editing hides the banner", !bannerShows())
        quiet()
        assertTrue("editing releases the strip", !walk.stripShown())
        // The list scrolls under the floating menu: its end padding lets the last row scroll above it (#3270).
        rule.onNodeWithTag(PlacesTags.row(3)).performScrollToAboveStack(rule)
        rule.waitForIdle()
        val row = bounds(PlacesTags.row(3))
        val menuTop = bounds(ShellTags.BOTTOM_MENU).top
        assertTrue("the last place row lies whole above the menu while editing ($row, menu at $menuTop)",
            row.bottom <= menuTop + 1.dp && near(shown(PlacesTags.row(3)).bottom, row.bottom))
        capture("editing")
        mode(R.string.LOC_EDIT) // 확인: editing ends
        quiet()
        assertEquals("editing ended: the strip returns", stripExpected, walk.stripShown())

        // Searching with the keyboard up: the strip goes; the field and the last result row lie whole above the keyboard.
        rule.onNodeWithTag(PlacesTags.INPUT).performClick()
        rule.onNodeWithTag(PlacesTags.INPUT).performTextInput("부산")
        rule.waitUntil(10_000) { imeBottom() > 0 && rule.onAllNodesWithTag(PlacesTags.TOWN_DIVIDER).fetchSemanticsNodes().isNotEmpty() }
        // The shell hears the keyboard through Compose's insets or the window's, which can follow by a frame or two.
        rule.waitUntil(5_000) { !bannerShows() }
        quiet()
        assertTrue("searching with the keyboard up: the strip is released", !walk.stripShown())
        val keyboardTop = rule.onRoot().getBoundsInRoot().bottom - (imeBottom() / rule.density.density).dp
        // CODEX-3266-16: the page ends at the keyboard's top, neither under it nor short of it.
        val page = shown(ShellTags.page(Tab.LOCATIONS))
        assertTrue("the page ends at the keyboard's top (page ${page.bottom}, keyboard $keyboardTop)", near(page.bottom, keyboardTop))
        val field = shown(PlacesTags.INPUT)
        assertTrue("the search field shows above the keyboard ($field, keyboard at $keyboardTop)", field.bottom <= keyboardTop && near(field.bottom, bounds(PlacesTags.INPUT).bottom))
        // The last result row loaded now (more towns load as the list scrolls, so the divider keeps moving down).
        val last = PlacesTags.town((0 until 100).last { rule.onAllNodesWithTag(PlacesTags.town(it)).fetchSemanticsNodes().isNotEmpty() })
        rule.onNodeWithTag(last).performScrollTo()
        rule.waitForIdle()
        val lastRow = bounds(last)
        assertTrue("the last result row lies whole above the keyboard ($lastRow, keyboard at $keyboardTop)",
            lastRow.bottom <= keyboardTop + 1.dp && near(shown(last).bottom, lastRow.bottom))
        capture("keyboard-search")

        // The keyboard closed, still searching (not editing): the strip returns at the stable moment.
        hideKeyboard()
        assertEquals("the keyboard closed, still searching: the strip returns", stripExpected, walk.stripShown())
    }


    /**
     * CODEX-3266-5: with the keyboard up a tap on a search result only closes the keyboard (as Cordova did), also where
     * Compose does not report the keyboard (API 24 to 29); the next tap opens the place.
     */
    @Test
    fun BA_11_aResultTapWithTheKeyboardUpOnlyClosesTheKeyboard() {
        val walk = walk()
        walk.show(BottomAreaWalk.Case.LOADED)
        val before = walk.placeIndex()
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(PlacesTags.INPUT).performClick()
        rule.onNodeWithTag(PlacesTags.INPUT).performTextInput("부산")
        rule.waitUntil(10_000) { imeBottom() > 0 && rule.onAllNodesWithTag(PlacesTags.town(0)).fetchSemanticsNodes().isNotEmpty() }
        rule.waitUntil(5_000) { !bannerShows() }
        rule.onNodeWithTag(PlacesTags.town(0)).performClick()
        rule.waitUntil(10_000) { imeBottom() == 0 }
        rule.waitForIdle()
        assertTrue("the first tap stays on Saved Places", rule.onAllNodesWithTag(ShellTags.page(Tab.LOCATIONS)).fetchSemanticsNodes().isNotEmpty())
        assertEquals("and selects nothing", before, walk.placeIndex())
        rule.onNodeWithTag(PlacesTags.town(0)).performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag(ShellTags.page(Tab.LOCATIONS)).fetchSemanticsNodes().isEmpty() }
        rule.waitForIdle()
        assertTrue("the second tap opens the place", rule.onAllNodesWithTag(ShellTags.page(Tab.LOCATIONS)).fetchSemanticsNodes().isEmpty())
    }
}
