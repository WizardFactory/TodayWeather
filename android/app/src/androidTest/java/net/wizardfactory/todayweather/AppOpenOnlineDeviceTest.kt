package net.wizardfactory.todayweather

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.Log
import android.view.InputDevice
import android.view.MotionEvent
import android.view.WindowManager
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
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Google's App Open test ad on an emulator with network (#3258): with `-e ads online -e adFormats appopen` (fixed Remote
 * Config values, `FixedRemoteConfig`), the debug build's test unit loads after the consent flow, shows on a return from
 * the background with an impression, and its close returns to the same activity and tab once; the anchored banner is
 * hidden while the ad is presented (the presenting activity's own banner state, read while Google's ad is up,
 * CODEX-3375-4) and shows again after the close with no interaction (PR-4, #3372); a page shown
 * 300 px from its end keeps its offset although the ad hides the system bars (#3297). The SDK's callbacks are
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
        assertTrue("the banner shows before the ad", bannerShown(main))
        capture("app-open-before")

        device.home(main)
        device.launcher()
        val ad = device.await("the App Open ad covers the app") { device.resumedActivity()?.takeIf { it.javaClass.name == AD_ACTIVITY } }
        device.until("the SDK reported the impression") { "impression" in AppOpenRecorder.callbacks }
        Thread.sleep(2_000)
        // PR-4 (CODEX-3375-4): the presenting activity's banner is hidden while Google's ad is up.
        assertFalse("PR-4: the banner is hidden while the ad is presented", bannerShown(main))
        capture("app-open-shown")
        close(ad)

        assertSame("PR-3: the same activity", main, device.await("back to the app") { device.resumed<MainActivity>() })
        compose.waitForIdle()
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        Thread.sleep(3_000)
        assertEquals("one presentation, dismissed once without ad click", listOf("showed", "impression", "dismissed"),
            AppOpenRecorder.callbacks.filter { it in setOf("showed", "impression", "clicked", "dismissed", "failedToShow") })
        // The return's one reload fails (the test app has no weather server) and its retry dialog covers the banner (BA-6,
        // #3259). Close it with an accessibility click, so that no touch reaches the app.
        if (compose.onAllNodes(hasTestTag(RETRY_DIALOG)).fetchSemanticsNodes().isNotEmpty()) {
            compose.onNode(hasText(device.app.getString(R.string.LOC_CLOSE)) and hasAnyAncestor(hasTestTag(RETRY_DIALOG)))
                .performSemanticsAction(SemanticsActions.OnClick)
            compose.waitForIdle()
        }
        // PR-4 (#3372): the banner is back after the close with no interaction at all.
        compose.waitUntil(BANNER_WAIT_MS) { compose.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
        assertEquals("PR-3: the same scroll offset near the page's end", offset, pageOffset(), 0.5f)
        compose.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertTrue("PR-4: the banner shows again", bannerShown(main))
        capture("app-open-closed")
    }

    /**
     * Closes Google's App Open ad safely (#3568): uses [AppOpenCloseSelector] pinned to `ad`'s own accessibility
     * window ID so only Android's immersive-mode notice (inside `android`/`com.android.systemui`) or a compact
     * unambiguous dismissal control inside `AdActivity` (top header band only when inside the SDK's `WebView`) can
     * be acted on; falls back to Back only after giving the ad's close button time to appear.
     */
    private fun close(ad: Activity) {
        val automation = device.instrumentation.uiAutomation
        automation.serviceInfo = automation.serviceInfo.apply { flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS }
        val screen = realDisplayBounds(ad)
        repeat(30) { attempt ->
            if (device.stage(ad) != Stage.RESUMED) return
            val adWindowId = readAdWindowId(ad)
            val nodeMap = mutableMapOf<Int, AccessibilityNodeInfo>()
            var nextId = 1
            fun snapshot(info: AccessibilityNodeInfo, depth: Int): AppOpenCloseSelector.Node {
                val id = nextId++
                nodeMap[id] = info
                val rect = Rect()
                info.getBoundsInScreen(rect)
                val children = if (depth >= MAX_SNAPSHOT_DEPTH) emptyList() else buildList {
                    for (i in 0 until info.childCount) {
                        info.getChild(i)?.let { add(snapshot(it, depth + 1)) }
                    }
                }
                return AppOpenCloseSelector.Node(
                    id = id,
                    packageName = info.packageName?.toString(),
                    className = info.className?.toString(),
                    viewIdResourceName = info.viewIdResourceName,
                    text = info.text?.toString(),
                    contentDescription = info.contentDescription?.toString(),
                    clickable = info.isClickable,
                    enabled = info.isEnabled,
                    visibleToUser = info.isVisibleToUser,
                    bounds = AppOpenCloseSelector.Bounds(rect.left, rect.top, rect.right, rect.bottom),
                    children = children,
                )
            }
            val windows = automation.windows.mapNotNull { w ->
                val root = w.root ?: return@mapNotNull null
                AppOpenCloseSelector.Window(root.packageName?.toString(), snapshot(root, depth = 0), windowId = w.id)
            }.ifEmpty {
                listOfNotNull(automation.rootInActiveWindow).map { root ->
                    AppOpenCloseSelector.Window(root.packageName?.toString(), snapshot(root, depth = 0), windowId = root.windowId)
                }
            }
            val match = AppOpenCloseSelector.select(windows, device.app.packageName, screen, adWindowId = adWindowId)
            if (match != null) {
                when (match.action) {
                    AppOpenCloseSelector.Action.ACCESSIBILITY_CLICK -> {
                        val target = nodeMap[match.targetId]
                        if (target != null && device.stage(ad) == Stage.RESUMED) {
                            Log.i(TAG, "close: clicking ${match.kind} label='${match.label}' class=${target.className} bounds=${match.bounds}")
                            target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                        }
                    }
                    AppOpenCloseSelector.Action.TAP_CENTER -> {
                        if (isAdWindowFocused(ad)) {
                            Log.i(TAG, "close: tapping ${match.kind} label='${match.label}' center=(${match.bounds.centerX}, ${match.bounds.centerY}) bounds=${match.bounds}")
                            val downTime = SystemClock.uptimeMillis()
                            val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, match.bounds.centerX, match.bounds.centerY, 0).apply {
                                source = InputDevice.SOURCE_TOUCHSCREEN
                            }
                            val up = MotionEvent.obtain(downTime, downTime + 50, MotionEvent.ACTION_UP, match.bounds.centerX, match.bounds.centerY, 0).apply {
                                source = InputDevice.SOURCE_TOUCHSCREEN
                            }
                            try {
                                automation.injectInputEvent(down, true)
                                automation.injectInputEvent(up, true)
                            } finally {
                                down.recycle()
                                up.recycle()
                            }
                        }
                    }
                }
            } else if (attempt >= BACK_FALLBACK_AFTER_ATTEMPTS && attempt % 5 == 4) {
                Log.i(TAG, "close: no explicit dismiss control yet (attempt=$attempt); sending GLOBAL_ACTION_BACK")
                automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
            }
            Thread.sleep(1_000)
        }
    }

    private fun readAdWindowId(ad: Activity): Int? {
        var id: Int? = null
        device.instrumentation.runOnMainSync {
            if (!ad.isFinishing && !ad.isDestroyed) {
                val info = ad.window?.decorView?.createAccessibilityNodeInfo()
                id = info?.windowId?.takeIf { it >= 0 }
            }
        }
        return id
    }

    private fun isAdWindowFocused(ad: Activity): Boolean {
        var focused = false
        device.instrumentation.runOnMainSync {
            focused = !ad.isFinishing && !ad.isDestroyed && ad.hasWindowFocus()
        }
        return focused && device.stage(ad) == Stage.RESUMED
    }

    @Suppress("DEPRECATION")
    private fun realDisplayBounds(ad: Activity): AppOpenCloseSelector.Bounds {
        val wm = ad.getSystemService(WindowManager::class.java)
        if (Build.VERSION.SDK_INT >= 30 && wm != null) {
            val b = wm.maximumWindowMetrics.bounds
            return AppOpenCloseSelector.Bounds(b.left, b.top, b.right, b.bottom)
        }
        val metrics = DisplayMetrics()
        wm?.defaultDisplay?.getRealMetrics(metrics)
        if (metrics.widthPixels > 0 && metrics.heightPixels > 0) {
            return AppOpenCloseSelector.Bounds(0, 0, metrics.widthPixels, metrics.heightPixels)
        }
        val fallback = device.app.resources.displayMetrics
        return AppOpenCloseSelector.Bounds(0, 0, fallback.widthPixels, fallback.heightPixels)
    }

    /** The activity's own banner decision ([TwAds.shown] of its view model), read on the main thread. */
    private fun bannerShown(main: MainActivity): Boolean {
        var shown = false
        device.instrumentation.runOnMainSync { shown = ViewModelProvider(main)[OpenedModel::class.java].ads.shown.value }
        return shown
    }

    private fun pageOffset(): Float =
        compose.onNodeWithTag(ForecastTags.PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    private fun capture(name: String) {
        Thread.sleep(500)
        val shot = checkNotNull(device.instrumentation.uiAutomation.takeScreenshot()) { "No screenshot: $name" }
        val dir = File(device.app.getExternalFilesDir(null), "ads").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private companion object {
        const val TAG = "AppOpenOnlineDeviceTest"
        const val AD_ACTIVITY = "com.google.android.gms.ads.AdActivity"

        /** Google's test banner loads within this on a working network; longer is a failed gate, not a skipped check. */
        const val BANNER_WAIT_MS = 120_000L

        /** How far from its end the page is when the ad shows (#3297: the issue's 322 px came back 87 px lower). */
        const val NEAR_END_PX = 300f

        const val MAX_SNAPSHOT_DEPTH = 64
        const val BACK_FALLBACK_AFTER_ATTEMPTS = 10
    }
}
