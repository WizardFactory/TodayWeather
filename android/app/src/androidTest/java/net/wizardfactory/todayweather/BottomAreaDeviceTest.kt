package net.wizardfactory.todayweather

import android.app.UiAutomation
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.os.ParcelFileDescriptor
import android.view.WindowManager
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
