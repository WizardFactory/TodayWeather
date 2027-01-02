package net.wizardfactory.todayweather

import net.wizardfactory.todayweather.AppOpenCloseSelector.Action
import net.wizardfactory.todayweather.AppOpenCloseSelector.Bounds
import net.wizardfactory.todayweather.AppOpenCloseSelector.Kind
import net.wizardfactory.todayweather.AppOpenCloseSelector.Node
import net.wizardfactory.todayweather.AppOpenCloseSelector.Window
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppOpenCloseSelectorTest {
    private val pkg = "net.wizardfactory.todayweather"
    private val screen = Bounds(0, 0, 1080, 2400)

    @Test
    fun selectsClickableContinueToAppBarInsideAdWindow() {
        val label = Node(
            id = 3,
            packageName = pkg,
            className = "android.widget.TextView",
            viewIdResourceName = null,
            text = "Continue to app",
            contentDescription = null,
            clickable = false,
            bounds = Bounds(700, 80, 1040, 160),
        )
        val topBar = Node(
            id = 2,
            packageName = pkg,
            className = "android.widget.LinearLayout",
            viewIdResourceName = null,
            text = null,
            contentDescription = null,
            clickable = true,
            bounds = Bounds(0, 48, 1080, 210),
            children = listOf(label),
        )
        val root = Node(
            id = 1,
            packageName = pkg,
            className = "android.widget.FrameLayout",
            viewIdResourceName = null,
            text = null,
            contentDescription = null,
            clickable = false,
            bounds = screen,
            children = listOf(topBar),
        )

        val match = AppOpenCloseSelector.select(listOf(Window(pkg, root)), pkg, screen)
        assertEquals(
            AppOpenCloseSelector.Match(Kind.AD_DISMISS_CONTROL, Action.ACCESSIBILITY_CLICK, 2, "Continue to app", topBar.bounds),
            match,
        )
    }

    @Test
    fun selectsTapCenterForNonClickableKoreanContinueToAppBar() {
        val bounds = Bounds(661, 39, 966, 76)
        val label = Node(
            id = 2,
            packageName = pkg,
            className = "android.widget.TextView",
            viewIdResourceName = null,
            text = "앱으로 이동",
            contentDescription = null,
            clickable = false,
            bounds = bounds,
        )
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(label))

        val match = AppOpenCloseSelector.select(listOf(Window(pkg, root)), pkg, screen)
        assertEquals(
            AppOpenCloseSelector.Match(Kind.AD_DISMISS_CONTROL, Action.TAP_CENTER, 2, "앱으로 이동", bounds),
            match,
        )
    }

    @Test
    fun selectsSystemImmersiveNoticeBeforeAdAndOnlyInSystemWindows() {
        val adGotIt = Node(
            id = 10,
            packageName = pkg,
            className = "android.widget.Button",
            viewIdResourceName = null,
            text = "Got it",
            contentDescription = null,
            clickable = true,
            bounds = Bounds(100, 1500, 400, 1620),
        )
        val adRoot = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(adGotIt))

        // "Got it" inside the ad window must NEVER be clicked.
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, adRoot)), pkg, screen))

        // "Got it" inside android system dialog IS selected.
        val sysBounds = Bounds(700, 1200, 960, 1320)
        val sysOk = Node(
            id = 20,
            packageName = "android",
            className = "android.widget.Button",
            viewIdResourceName = "android:id/ok",
            text = "Got it",
            contentDescription = null,
            clickable = true,
            bounds = sysBounds,
        )
        val sysRoot = Node(2, "android", "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(sysOk))

        val match = AppOpenCloseSelector.select(listOf(Window(pkg, adRoot), Window("android", sysRoot)), pkg, screen)
        assertEquals(
            AppOpenCloseSelector.Match(Kind.SYSTEM_IMMERSIVE_NOTICE, Action.ACCESSIBILITY_CLICK, 20, "Got it", sysBounds),
            match,
        )
    }

    @Test
    fun refusesSubstringAdCopyAndSkipText() {
        val copy1 = Node(2, pkg, "android.widget.TextView", null, "Close to your heart", null, true, bounds = Bounds(100, 1000, 500, 1100))
        val copy2 = Node(3, pkg, "android.widget.Button", null, "Skip", null, true, bounds = Bounds(100, 1200, 300, 1300))
        val copy3 = Node(4, pkg, "android.widget.Button", null, "Continue to app store", null, true, bounds = Bounds(100, 1400, 600, 1500))
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(copy1, copy2, copy3))

        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root)), pkg, screen))
    }

    @Test
    fun refusesClimbingToOrTappingInsideClickableWebViewOrLargeAdContainer() {
        val closeText = Node(
            id = 3,
            packageName = pkg,
            className = "android.widget.TextView",
            viewIdResourceName = null,
            text = "Close",
            contentDescription = null,
            clickable = false,
            bounds = Bounds(950, 80, 1040, 170),
        )
        val webView = Node(
            id = 2,
            packageName = pkg,
            className = "android.webkit.WebView",
            viewIdResourceName = null,
            text = null,
            contentDescription = null,
            clickable = true,
            bounds = Bounds(0, 200, 1080, 2200),
            children = listOf(closeText),
        )
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(webView))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root)), pkg, screen))

        // Even a primary label inside a full-screen clickable container must be refused (neither click nor tap).
        val largeContainer = Node(
            id = 4,
            packageName = pkg,
            className = "android.widget.FrameLayout",
            viewIdResourceName = null,
            text = null,
            contentDescription = null,
            clickable = true,
            bounds = Bounds(0, 0, 1080, 1800),
            children = listOf(closeText.copy(text = "Continue to app")),
        )
        val root2 = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(largeContainer))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root2)), pkg, screen))
    }

    @Test
    fun selectsCompactCloseIconButRefusesWideCloseBannerOrNonClickableCloseText() {
        val wideClose = Node(2, pkg, "android.widget.Button", null, "Close", null, true, bounds = Bounds(0, 2000, 1080, 2200))
        val rootWide = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wideClose))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootWide)), pkg, screen))

        // Non-clickable "Close" text must NOT trigger TAP_CENTER.
        val nonClickableClose = Node(4, pkg, "android.widget.TextView", null, "Close", null, false, bounds = Bounds(936, 72, 1056, 192))
        val rootText = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(nonClickableClose))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootText)), pkg, screen))

        val compactBounds = Bounds(936, 72, 1056, 192)
        val compactClose = Node(3, pkg, "android.widget.ImageButton", null, null, "Close", true, bounds = compactBounds)
        val rootCompact = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(compactClose))
        assertEquals(
            AppOpenCloseSelector.Match(Kind.AD_DISMISS_CONTROL, Action.ACCESSIBILITY_CLICK, 3, "Close", compactBounds),
            AppOpenCloseSelector.select(listOf(Window(pkg, rootCompact)), pkg, screen),
        )
    }

    @Test
    fun ignoresUnrelatedPackageWindows() {
        val otherClose = Node(2, "com.android.chrome", "android.widget.Button", null, "Continue to app", null, true, bounds = Bounds(700, 60, 1040, 180))
        val otherRoot = Node(1, "com.android.chrome", "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(otherClose))
        assertNull(AppOpenCloseSelector.select(listOf(Window("com.android.chrome", otherRoot)), pkg, screen))
    }
}
