package net.wizardfactory.todayweather

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import androidx.test.runner.lifecycle.Stage
import android.app.Activity
import android.graphics.Bitmap
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG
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
 * hidden until the next deliberate interaction, here a tab selected without a touch (PR-4); a page shown 300 px from its
 * end keeps its offset although the ad hides the system bars (#3297). The SDK's callbacks are
 * recorded by [AppOpenRecorder] around Google's request. Release CI's device suites run offline; the manual online
 * release gate `tools/emulator/run-ads-check.sh` runs this check (README, Ads). Each state is captured to the app's files
 * (ads/).
 */
@RunWith(AndroidJUnit4::class)
class AppOpenOnlineDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val device = AppOpenDevice()

    @Test
    fun PR_2_PR_3_PR_4_googlesTestAdShowsOnAReturnAndClosesToTheSameTab() {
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
        // PR-4 needs the anchored test banner on screen before the ad: wait for it, and fail rather than skip the check.
        // The wait advances the compose test clock: the shell reserves the banner's strip only after its quiet period
        // (StripReservation), a delay that a plain poll with Thread.sleep never lets run under the compose rule.
        compose.waitUntil(BANNER_WAIT_MS) { compose.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
        // PR-3 near the page's end (#3297): closer to it than the viewport would grow while the ad hides the system bars
        // and the banner (409 px on a 420 dpi phone).
        compose.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        compose.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -NEAR_END_PX) }
        compose.waitForIdle()
        val offset = pageOffset()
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
        // The return's one reload fails (the test app has no weather server) and its retry dialog covers the banner
        // whatever the hold (BA-6, #3259). Close it with an accessibility click: a touch would itself release the hold.
        if (compose.onAllNodes(hasTestTag(RETRY_DIALOG)).fetchSemanticsNodes().isNotEmpty()) {
            compose.onNode(hasText(device.app.getString(R.string.LOC_CLOSE)) and hasAnyAncestor(hasTestTag(RETRY_DIALOG)))
                .performSemanticsAction(SemanticsActions.OnClick)
            compose.waitForIdle()
        }
        capture("app-open-closed")
        assertEquals("PR-3: the same scroll offset near the page's end", offset, pageOffset(), 0.5f)
        // PR-4: hidden until the next deliberate interaction, then back.
        compose.onNodeWithTag(ShellTags.BANNER).assertDoesNotExist()
        // A tab selected without any touch of the activity (the accessibility click, as TalkBack or a keyboard's Enter).
        compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitUntil(BANNER_WAIT_MS) { compose.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
        capture("app-open-banner-back")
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

    private fun pageOffset(): Float =
        compose.onNodeWithTag(ForecastTags.PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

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

        /** Google's test banner loads within this on a working network; longer is a failed gate, not a skipped check. */
        const val BANNER_WAIT_MS = 120_000L

        /** How far from its end the page is when the ad shows (#3297: the issue's 322 px came back 87 px lower). */
        const val NEAR_END_PX = 300f

        /** The system's immersive-mode notice first, then the ad's close controls. */
        val CLOSE_LABELS = listOf("Got it", "Continue to app", "Close ad", "Close", "close", "Skip")
    }
}
