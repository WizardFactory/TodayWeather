package net.wizardfactory.todayweather.ui.shell

import android.graphics.Bitmap
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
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
     * a landscape phone whose Saved Places list is longer than the viewport above the stack. Its last row must scroll whole
     * above the stack, as the weather pages' last cards do.
     */
    @Test @Config(qualifiers = "+w914dp-h411dp-land")
    fun BA_12_landscapePhoneWithGestureNavigation() = pages(BottomAreaWalk.Case.LOADED, "landscape-gesture", navigationDp = 24, statusDp = 24, strip = false)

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
                    WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigationDp * 2))
                        .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, statusDp * 2, 0, 0)).build())
            }
            rule.waitForIdle()
        }
        val expected = strip ?: (case == BottomAreaWalk.Case.LOADED || case == BottomAreaWalk.Case.LATE_FILL)
        assertEquals("$name: the strip", expected, walk.stripShown())
        assertEquals(name, emptyList<String>(), walk.walk(name))
    }
}
