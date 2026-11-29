package net.wizardfactory.todayweather

import android.app.UiAutomation
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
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
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * BA-12 and BA-11 (#3259, specs/issue-3246.md) on an emulator, with the device's own insets, navigation mode, font
 * scale and keyboard: [BottomAreaWalk] over the production pages and the offline corpus with a stand-in banner that
 * loads, fills late, gets no fill or is absent; and the real keyboard in Saved Places' search. The runner sets the
 * navigation mode and font scale around each run, and `-e rotation 90` turns the display to landscape
 * (tools/release-ci/run-device-tests.sh runs it as the emulator is).
 * Screens go to the app's external files, `bottom-area/`.
 */
@RunWith(AndroidJUnit4::class)
class BottomAreaDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val out by lazy { File(instrumentation.targetContext.getExternalFilesDir(null), "bottom-area").apply { mkdirs() } }
    private val label get() = TestRunner.args.getString("label", "device")

    /** `-e rotation 90`: the display turns to landscape before the screens are shown (compact landscape, BA-7). */
    @Before fun rotate() {
        // As MainActivity: edge to edge with the shell's bars, and the window resized for the keyboard (the manifest's
        // adjustResize), so the shell gets the same insets on every API level.
        rule.runOnUiThread {
            rule.activity.enableShellSystemBars()
            rule.activity.window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
        if (TestRunner.args.getString("rotation") == "90") {
            instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_90)
            rule.waitUntil(10_000) { rule.activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE }
        }
    }

    @After fun stop() {
        scope.cancel()
        if (TestRunner.args.getString("rotation") == "90") instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_0)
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

    private fun pages(case: BottomAreaWalk.Case, name: String) {
        val walk = walk()
        walk.show(case)
        val config = rule.activity.resources.configuration
        File(out, "$label-$name.txt").writeText("${config.screenWidthDp}x${config.screenHeightDp} dp font=${config.fontScale} strip=${walk.stripShown()}\n")
        assertEquals(name, emptyList<String>(), walk.walk("$label-$name"))
    }

    @Test fun BA_12_withALoadedBanner() = pages(BottomAreaWalk.Case.LOADED, "loaded")
    @Test fun BA_12_withALateFill() = pages(BottomAreaWalk.Case.LATE_FILL, "late-fill")
    @Test fun BA_12_withANoFill() = pages(BottomAreaWalk.Case.NO_FILL, "no-fill")
    @Test fun BA_12_withoutABanner() = pages(BottomAreaWalk.Case.NONE, "none")

    /** BA-11 with the device's keyboard: hidden banner, the page ending at the keyboard, and the banner back once it closes. */
    @Test
    fun BA_11_theKeyboardHidesTheBannerAndThePageEndsAtItsTop() {
        val walk = walk()
        walk.show(BottomAreaWalk.Case.LOADED)
        val hadStrip = walk.stripShown()
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(PlacesTags.INPUT).performClick()
        rule.waitUntil(10_000) { imeBottom() > 0 }
        // The shell hears the keyboard through Compose's insets, which can follow the window's by a frame or two.
        val hidden = runCatching { rule.waitUntil(5_000) { rule.onAllNodesWithTag(ShellTags.BANNER).fetchSemanticsNodes().isEmpty() } }.isSuccess
        val shown = rule.onNodeWithTag(ShellTags.page(Tab.LOCATIONS)).getBoundsInRoot()
        assertTrue("the banner hides with the keyboard (ime ${imeBottom()} px, page ends at ${shown.bottom}, root ${rule.onRoot().getBoundsInRoot().bottom})", hidden)
        quiet()
        capture("keyboard")
        assertTrue("its strip is released", rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().isEmpty())
        val density = rule.density.density
        val root = rule.onRoot().getBoundsInRoot()
        val page = rule.onNodeWithTag(ShellTags.page(Tab.LOCATIONS)).getBoundsInRoot()
        assertEquals("the page ends at the keyboard's top", (root.bottom.value - imeBottom() / density), page.bottom.value, 1f)
        rule.runOnUiThread {
            WindowCompat.getInsetsController(rule.activity.window, rule.activity.window.decorView).hide(WindowInsetsCompat.Type.ime())
        }
        rule.waitUntil(10_000) { imeBottom() == 0 }
        rule.waitForIdle()
        quiet()
        capture("keyboard-closed")
        assertEquals("the strip returns once nothing hides it", hadStrip, walk.stripShown())
    }

    private fun imeBottom(): Int {
        var bottom = 0
        rule.runOnUiThread {
            bottom = ViewCompat.getRootWindowInsets(rule.activity.window.decorView)?.getInsets(WindowInsetsCompat.Type.ime())?.bottom ?: 0
        }
        return bottom
    }
}
