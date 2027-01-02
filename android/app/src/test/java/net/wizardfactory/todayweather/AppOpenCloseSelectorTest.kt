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
    private val adWinId = 42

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
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(topBar))

        val match = AppOpenCloseSelector.select(listOf(Window(pkg, root, adWinId)), pkg, screen, adWinId)
        assertEquals(
            AppOpenCloseSelector.Match(Kind.AD_DISMISS_CONTROL, Action.ACCESSIBILITY_CLICK, 2, "Continue to app", topBar.bounds),
            match,
        )
    }

    @Test
    fun selectsTapCenterForGoogleAppOpenHeaderBarAboveAdBadgeInsideNonClickableWebView() {
        // Matches the actual GMA SDK App Open accessibility tree observed on API 36:
        // header '앱으로 이동' at y=39..76 strictly above '광고' badge at y=115..165, ad body starting at y=168.
        val bounds = Bounds(661, 39, 966, 76)
        val label = Node(4, pkg, "android.widget.TextView", null, "앱으로 이동", null, false, bounds = bounds)
        val adBadge = Node(5, pkg, "android.widget.TextView", null, "광고", null, false, bounds = Bounds(10, 115, 126, 165))
        val bodyButton = Node(6, pkg, "android.widget.Button", null, "Continue to app", null, true, bounds = Bounds(100, 168, 500, 240))
        val holder = Node(3, pkg, "android.view.View", null, null, null, false, bounds = screen, children = listOf(label, adBadge, bodyButton))
        val webView = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(holder))
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(webView))

        val match = AppOpenCloseSelector.select(listOf(Window(pkg, root, adWinId)), pkg, screen, adWinId)
        assertEquals(
            AppOpenCloseSelector.Match(Kind.AD_DISMISS_CONTROL, Action.TAP_CENTER, 4, "앱으로 이동", bounds),
            match,
        )
    }

    @Test
    fun refusesAdBodyContinueToAppAtTopOfCreativeInsideWebView() {
        // Exact OAI-2 regression: clickable "Continue to app" at y=168..240 (where ad creative starts) must be refused
        // both when an "광고"/"Ad" badge sits at y=115..165 and when no badge is present.
        val bodyButton = Node(4, pkg, "android.widget.Button", null, "Continue to app", null, true, bounds = Bounds(100, 168, 500, 240))
        val adBadge = Node(5, pkg, "android.widget.TextView", null, "광고", null, false, bounds = Bounds(10, 115, 126, 165))

        val wvWithBadge = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(adBadge, bodyButton))
        val rootWithBadge = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wvWithBadge))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootWithBadge, adWinId)), pkg, screen, adWinId))

        val wvWithoutBadge = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(bodyButton))
        val rootWithoutBadge = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wvWithoutBadge))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootWithoutBadge, adWinId)), pkg, screen, adWinId))

        // Lower "Ad" text at y=260..300 must NEVER widen the 6% top ceiling to admit y=168..240.
        val lowerAdText = Node(6, pkg, "android.widget.TextView", null, "Ad", null, false, bounds = Bounds(10, 260, 100, 300))
        val wvLowerAd = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(bodyButton, lowerAdText))
        val rootLowerAd = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wvLowerAd))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootLowerAd, adWinId)), pkg, screen, adWinId))
    }

    @Test
    fun refusesOtherSamePackageWindowOrMissingAdWindowId() {
        val adEmptyRoot = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen)
        val mainCloseBtn = Node(10, pkg, "android.widget.Button", null, "Close", null, true, bounds = Bounds(200, 1000, 400, 1120))
        val mainRoot = Node(2, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(mainCloseBtn))

        assertNull(
            AppOpenCloseSelector.select(
                listOf(Window(pkg, adEmptyRoot, windowId = adWinId), Window(pkg, mainRoot, windowId = 99)),
                pkg,
                screen,
                adWindowId = adWinId,
            ),
        )
        assertNull(
            AppOpenCloseSelector.select(
                listOf(Window(pkg, mainRoot, windowId = 99)),
                pkg,
                screen,
                adWindowId = null,
            ),
        )
    }

    @Test
    fun selectsSystemImmersiveNoticeOnlyWhenImmersiveMarkerIsPresent() {
        val adGotIt = Node(10, pkg, "android.widget.Button", null, "Got it", null, true, bounds = Bounds(100, 1500, 400, 1620))
        val adRoot = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(adGotIt))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, adRoot, adWinId)), pkg, screen, adWinId))

        // Unrelated SystemUI dialog with "확인" / android:id/ok MUST be refused.
        val unrelatedTitle = Node(21, "com.android.systemui", "android.widget.TextView", null, "Battery low", null, false, bounds = Bounds(100, 900, 900, 1000))
        val unrelatedOk = Node(22, "com.android.systemui", "android.widget.Button", "android:id/ok", "확인", null, true, bounds = Bounds(700, 1200, 960, 1320))
        val unrelatedRoot = Node(2, "com.android.systemui", "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(unrelatedTitle, unrelatedOk))
        assertNull(
            AppOpenCloseSelector.select(
                listOf(Window(pkg, adRoot, adWinId), Window("com.android.systemui", unrelatedRoot, windowId = 7)),
                pkg,
                screen,
                adWinId,
            ),
        )

        // Immersive-mode confirmation dialog (Korean or English) IS selected.
        val immersiveTitle = Node(31, "android", "android.widget.TextView", null, "전체 화면 모드", null, false, bounds = Bounds(200, 400, 880, 480))
        val sysBounds = Bounds(855, 579, 1017, 705)
        val sysOk = Node(32, "android", "android.widget.Button", "android:id/ok", "확인", null, true, bounds = sysBounds)
        val sysRoot = Node(3, "android", "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(immersiveTitle, sysOk))

        val match = AppOpenCloseSelector.select(
            listOf(Window(pkg, adRoot, adWinId), Window("android", sysRoot, windowId = 8)),
            pkg,
            screen,
            adWinId,
        )
        assertEquals(
            AppOpenCloseSelector.Match(Kind.SYSTEM_IMMERSIVE_NOTICE, Action.ACCESSIBILITY_CLICK, 32, "확인", sysBounds),
            match,
        )
    }

    @Test
    fun refusesSubstringAdCopyAndSkipText() {
        val copy1 = Node(2, pkg, "android.widget.TextView", null, "Close to your heart", null, true, bounds = Bounds(100, 1000, 500, 1100))
        val copy2 = Node(3, pkg, "android.widget.Button", null, "Skip", null, true, bounds = Bounds(100, 1200, 300, 1300))
        val copy3 = Node(4, pkg, "android.widget.Button", null, "Continue to app store", null, true, bounds = Bounds(100, 1400, 600, 1500))
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(copy1, copy2, copy3))

        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root, adWinId)), pkg, screen, adWinId))
    }

    @Test
    fun refusesWebViewAdBodyControlsClickableCloseAndClickableWebViewAncestors() {
        // 1. Clickable "Close" child inside a non-clickable WebView (even near top) must be refused.
        val clickableClose = Node(3, pkg, "android.widget.Button", null, "Close", null, true, bounds = Bounds(936, 72, 1056, 192))
        val wv1 = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(clickableClose))
        val root1 = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wv1))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root1, adWinId)), pkg, screen, adWinId))

        // 2. "Continue to app" in the ad body (below top 15% header band) inside a non-clickable WebView must be refused.
        val bodyContinue = Node(4, pkg, "android.widget.TextView", null, "Continue to app", null, false, bounds = Bounds(200, 1200, 600, 1280))
        val wv2 = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(bodyContinue))
        val root2 = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wv2))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root2, adWinId)), pkg, screen, adWinId))

        // 3. "Dismiss" inside a WebView (even in top band) must be refused.
        val topDismiss = Node(5, pkg, "android.widget.Button", null, "Dismiss", null, true, bounds = Bounds(800, 40, 1000, 120))
        val wv3 = Node(2, pkg, "android.webkit.WebView", null, null, null, false, bounds = screen, children = listOf(topDismiss))
        val root3 = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wv3))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root3, adWinId)), pkg, screen, adWinId))

        // 4. Clickable WebView wrapping even a top-band "Continue to app" must be refused.
        val topContinue = Node(6, pkg, "android.widget.TextView", null, "Continue to app", null, false, bounds = Bounds(661, 39, 966, 76))
        val clickableWv = Node(2, pkg, "android.webkit.WebView", null, null, null, true, bounds = screen, children = listOf(topContinue))
        val root4 = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(clickableWv))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root4, adWinId)), pkg, screen, adWinId))

        // 5. Large clickable non-WebView container wrapping "Continue to app" must also be refused.
        val largeContainer = Node(7, pkg, "android.widget.FrameLayout", null, null, null, true, bounds = Bounds(0, 0, 1080, 1800), children = listOf(topContinue))
        val root5 = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(largeContainer))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root5, adWinId)), pkg, screen, adWinId))
    }

    @Test
    fun enforcesAncestorHopLimitAndVisibilityEnabledFlags() {
        val leaf = Node(5, pkg, "android.widget.TextView", null, "Close", null, false, bounds = Bounds(950, 80, 1040, 160))
        val hop1 = Node(4, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = Bounds(940, 70, 1050, 170), children = listOf(leaf))
        val hop2 = Node(3, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = Bounds(940, 70, 1050, 170), children = listOf(hop1))
        val hop3 = Node(2, pkg, "android.widget.LinearLayout", null, null, null, true, bounds = Bounds(930, 60, 1060, 180), children = listOf(hop2))
        val root = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(hop3))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, root, adWinId)), pkg, screen, adWinId))

        val disabled = Node(6, pkg, "android.widget.Button", null, "Continue to app", null, true, enabled = false, bounds = Bounds(700, 60, 1040, 160))
        val invisible = Node(7, pkg, "android.widget.Button", null, "Continue to app", null, true, visibleToUser = false, bounds = Bounds(700, 60, 1040, 160))
        val rootFlags = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(disabled, invisible))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootFlags, adWinId)), pkg, screen, adWinId))
    }

    @Test
    fun selectsCompactNativeCloseIconButRefusesWideCloseBannerOrNonClickableCloseText() {
        val wideClose = Node(2, pkg, "android.widget.Button", null, "Close", null, true, bounds = Bounds(0, 2000, 1080, 2200))
        val rootWide = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(wideClose))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootWide, adWinId)), pkg, screen, adWinId))

        val nonClickableClose = Node(4, pkg, "android.widget.TextView", null, "Close", null, false, bounds = Bounds(936, 72, 1056, 192))
        val rootText = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(nonClickableClose))
        assertNull(AppOpenCloseSelector.select(listOf(Window(pkg, rootText, adWinId)), pkg, screen, adWinId))

        val compactBounds = Bounds(936, 72, 1056, 192)
        val compactClose = Node(3, pkg, "android.widget.ImageButton", null, null, "Close", true, bounds = compactBounds)
        val rootCompact = Node(1, pkg, "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(compactClose))
        assertEquals(
            AppOpenCloseSelector.Match(Kind.AD_DISMISS_CONTROL, Action.ACCESSIBILITY_CLICK, 3, "Close", compactBounds),
            AppOpenCloseSelector.select(listOf(Window(pkg, rootCompact, adWinId)), pkg, screen, adWinId),
        )
    }

    @Test
    fun ignoresUnrelatedPackageWindows() {
        val otherClose = Node(2, "com.android.chrome", "android.widget.Button", null, "Continue to app", null, true, bounds = Bounds(700, 60, 1040, 180))
        val otherRoot = Node(1, "com.android.chrome", "android.widget.FrameLayout", null, null, null, false, bounds = screen, children = listOf(otherClose))
        assertNull(AppOpenCloseSelector.select(listOf(Window("com.android.chrome", otherRoot, windowId = 5)), pkg, screen, adWinId))
    }
}
