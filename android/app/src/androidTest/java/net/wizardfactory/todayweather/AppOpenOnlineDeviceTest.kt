package net.wizardfactory.todayweather

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import androidx.test.runner.lifecycle.Stage
import android.app.Activity
import android.graphics.Bitmap
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.compose.ui.geometry.Offset
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Google's App Open test ad on an emulator with network (#3258): with `-e ads online -e adFormats appopen` (fixed Remote
 * Config values, `FixedRemoteConfig`), the debug build's test unit loads after the consent flow, shows on a return from
 * the background with an impression, and its close returns to the same activity and tab once; the anchored banner stays
 * hidden until the next touch (PR-4). The SDK's callbacks are recorded by [AppOpenRecorder] around Google's request.
 * Release CI's device suites run offline; this check is run on an online emulator like `tools/emulator/run-ads-check.sh`
 * (README, Ads). Each state is captured to the app's files (ads/).
 */
@RunWith(AndroidJUnit4::class)
class AppOpenOnlineDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val device = AppOpenDevice()

    @Test
    fun anAppOpenTestAdShowsOnAReturnAndClosesToTheSameTab() {
        assumeTrue("needs -e ads online -e adFormats appopen",
            TestRunner.args.getString("ads") == "online" && TestRunner.args.getString("adFormats") == "appopen")
        assertEquals("debug builds request Google's App Open test unit", "ca-app-pub-3940256099942544/9257395921", BuildConfig.APP_OPEN_AD_UNIT)
        device.seed()
        AppOpenRecorder.callbacks.clear()
        device.launcher()
        val main = device.await("the app opened") { device.resumed<MainActivity>() }
        device.until("Google's App Open test ad loaded", 180_000) { "loaded" in AppOpenRecorder.callbacks }
        device.closeRetry(compose)
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        compose.waitForIdle()
        val bannerBefore = compose.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty()
        capture("app-open-before")

        device.home(main)
        device.launcher()
        val ad = device.await("the App Open ad covers the app") { device.resumedActivity()?.takeIf { it.javaClass.name == AD_ACTIVITY } }
        device.until("the SDK reported the impression") { "impression" in AppOpenRecorder.callbacks }
        Thread.sleep(2_000)
        capture("app-open-shown")
        close(ad)

        assertSame("PR-3: the same activity", main, device.await("back to the app") { device.resumed<MainActivity>() })
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        Thread.sleep(3_000)
        assertEquals("one presentation, dismissed once", listOf("showed", "impression", "dismissed"),
            AppOpenRecorder.callbacks.filter { it in setOf("showed", "impression", "dismissed", "failedToShow") })
        capture("app-open-closed")
        if (bannerBefore) {
            // PR-4: hidden until the next deliberate interaction, then back.
            compose.onNodeWithTag(ShellTags.BANNER).assertDoesNotExist()
            // A real touch through the window and the activity, as the user's (Compose's performClick skips the activity).
            tap(compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).fetchSemanticsNode().boundsInWindow.center)
            compose.waitUntil(30_000) { compose.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
            capture("app-open-banner-back")
        }
    }

    /**
     * Closes Google's App Open ad as a user does: the system's full-screen notice is acknowledged, then the ad's close
     * control is tapped, found by the accessibility tree of every window; back while none is found.
     */
    private fun close(ad: Activity) {
        val automation = device.instrumentation.uiAutomation
        automation.serviceInfo = automation.serviceInfo.apply { flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS }
        repeat(30) {
            if (device.stage(ad) != Stage.RESUMED) return
            val roots = automation.windows.mapNotNull { it.root } + listOfNotNull(automation.rootInActiveWindow)
            val control = CLOSE_LABELS.firstNotNullOfOrNull { label ->
                roots.firstNotNullOfOrNull { root -> root.findAccessibilityNodeInfosByText(label).firstNotNullOfOrNull(::clickable) }
            }
            if (control != null) control.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            else if (it % 5 == 4) automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
            Thread.sleep(1_000)
        }
    }

    private fun tap(at: Offset) {
        val automation = device.instrumentation.uiAutomation
        val time = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action, at.x, at.y, 0).apply { source = InputDevice.SOURCE_TOUCHSCREEN }
            automation.injectInputEvent(event, true)
            event.recycle()
        }
    }

    private fun clickable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var current: AccessibilityNodeInfo? = node
        while (current != null && !current.isClickable) current = current.parent
        return current
    }

    private fun capture(name: String) {
        Thread.sleep(500)
        val shot = checkNotNull(device.instrumentation.uiAutomation.takeScreenshot()) { "No screenshot: $name" }
        val dir = File(device.app.getExternalFilesDir(null), "ads").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private companion object {
        const val AD_ACTIVITY = "com.google.android.gms.ads.AdActivity"

        /** The system's immersive-mode notice first, then the ad's close controls. */
        val CLOSE_LABELS = listOf("Got it", "Continue to app", "Close ad", "Close", "close", "Skip")
    }
}
