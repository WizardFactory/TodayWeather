package net.wizardfactory.todayweather

/**
 * Pure accessibility-node selector for closing Google's App Open test ad in [AppOpenOnlineDeviceTest] (#3568).
 *
 * Avoids broad substring searches, unrelated windows, WebView ad-body content, and unbounded ancestor climbing:
 * 1. Matches Android's immersive-mode confirmation ("Got it" / "확인" / `android:id/ok`) only inside system windows
 *    (`android`, `com.android.systemui`) that also carry an immersive-mode confirmation marker (resource ID or text).
 * 2. Matches ad dismissal controls only inside [appPackage]'s `AdActivity` window (strictly matching [adWindowId]),
 *    using exact trimmed text or content-description comparison.
 * 3. Outside `WebView` subtrees, resolves the clickable target only to the matched node itself or at most
 *    [MAX_ANCESTOR_HOPS] compact non-WebView ancestors bounded in height and area relative to [screen].
 * 4. Inside a `WebView` subtree (Google's GMA SDK renders the App Open header bar inside `AdActivity`'s `WebView`),
 *    refuses `"Close"`/`"닫기"`/`"Dismiss"` and ad-body controls, allowing only explicit App Open header-bar labels
 *    ("Continue to app" / "앱으로 이동" / "Close ad" / "광고 닫기" / "Interstitial close button") located strictly above
 *    the WebView's `"Ad"`/`"광고"` badge (within [MAX_WEBVIEW_HEADER_BOTTOM_FRACTION] of [screen] height), or within
 *    the narrow top [MAX_WEBVIEW_HEADER_FALLBACK_BOTTOM_FRACTION] band when no badge is present, and not wrapped by
 *    any clickable WebView or large ad container.
 */
object AppOpenCloseSelector {
    data class Bounds(val left: Int, val top: Int, val right: Int, val bottom: Int) {
        val width: Int get() = (right - left).coerceAtLeast(0)
        val height: Int get() = (bottom - top).coerceAtLeast(0)
        val area: Long get() = width.toLong() * height.toLong()
        val centerX: Float get() = (left + right) / 2f
        val centerY: Float get() = (top + bottom) / 2f
        val isEmpty: Boolean get() = width <= 0 || height <= 0
    }

    data class Node(
        val id: Int,
        val packageName: String?,
        val className: String?,
        val viewIdResourceName: String?,
        val text: String?,
        val contentDescription: String?,
        val clickable: Boolean,
        val enabled: Boolean = true,
        val visibleToUser: Boolean = true,
        val bounds: Bounds,
        val children: List<Node> = emptyList(),
    )

    data class Window(
        val packageName: String?,
        val root: Node,
        val windowId: Int? = null,
    ) {
        val effectivePackage: String? get() = packageName ?: root.packageName
    }

    enum class Kind { SYSTEM_IMMERSIVE_NOTICE, AD_DISMISS_CONTROL }

    enum class Action { ACCESSIBILITY_CLICK, TAP_CENTER }

    data class Match(
        val kind: Kind,
        val action: Action,
        val targetId: Int,
        val label: String,
        val bounds: Bounds,
    )

    private val SYSTEM_PACKAGES = setOf("android", "com.android.systemui")
    private val SYSTEM_NOTICE_LABELS = setOf("got it", "확인")
    private val SYSTEM_NOTICE_IDS = setOf("android:id/ok", "com.android.systemui:id/ok")
    private val IMMERSIVE_TEXT_MARKERS = listOf(
        "full screen",
        "swipe down from the top",
        "전체 화면",
        "화면 상단에서 아래로 스와이프",
    )

    /** Explicit App Open header-bar dismissal labels (exact trimmed match, case-insensitive). */
    private val HEADER_AD_LABELS = listOf(
        "continue to app",
        "앱으로 이동",
        "close ad",
        "광고 닫기",
        "interstitial close button",
    )

    /** Explicit native-only dismissal labels (never matched inside a WebView). */
    private val NATIVE_PRIMARY_AD_LABELS = HEADER_AD_LABELS + listOf("dismiss")

    /** Shorter exact labels allowed only on a compact clickable native icon/button control outside WebView. */
    private val COMPACT_AD_LABELS = listOf("close", "닫기")

    /** Badges that separate the GMA App Open header bar from the ad creative body inside the SDK WebView. */
    private val AD_BADGE_LABELS = setOf("ad", "광고")

    private const val MAX_ANCESTOR_HOPS = 2
    private const val MAX_CONTROL_HEIGHT_FRACTION = 0.18
    private const val MAX_CONTROL_AREA_FRACTION = 0.25
    private const val MAX_COMPACT_WIDTH_FRACTION = 0.40
    private const val MAX_COMPACT_HEIGHT_FRACTION = 0.15
    private const val MAX_WEBVIEW_HEADER_BOTTOM_FRACTION = 0.15
    private const val MAX_WEBVIEW_HEADER_FALLBACK_BOTTOM_FRACTION = 0.06
    private const val MAX_WEBVIEW_HEADER_HEIGHT_FRACTION = 0.08

    fun select(
        windows: List<Window>,
        appPackage: String,
        screen: Bounds,
        adWindowId: Int? = null,
    ): Match? {
        if (screen.isEmpty) return null

        for (window in windows) {
            if (window.effectivePackage !in SYSTEM_PACKAGES) continue
            if (!isImmersiveModeWindow(window.root)) continue
            findSystemNotice(window.root, screen)?.let { return it }
        }

        val adWindows = if (adWindowId == null) {
            emptyList()
        } else {
            windows.filter { w -> w.effectivePackage == appPackage && w.windowId == adWindowId }
        }
        for (label in NATIVE_PRIMARY_AD_LABELS) {
            for (window in adWindows) {
                findAdControl(window.root, appPackage, screen, label, compactOnly = false)?.let { return it }
            }
        }
        for (label in COMPACT_AD_LABELS) {
            for (window in adWindows) {
                findAdControl(window.root, appPackage, screen, label, compactOnly = true)?.let { return it }
            }
        }
        return null
    }

    private fun isImmersiveModeWindow(root: Node): Boolean {
        return walk(root, emptyList()) { node, _ ->
            if (!node.visibleToUser) return@walk null
            val resId = node.viewIdResourceName?.lowercase().orEmpty()
            if ("immersive" in resId) return@walk true
            val text = node.text?.lowercase().orEmpty()
            val desc = node.contentDescription?.lowercase().orEmpty()
            if (IMMERSIVE_TEXT_MARKERS.any { it in text || it in desc }) return@walk true
            null
        } == true
    }

    private fun findSystemNotice(root: Node, screen: Bounds): Match? {
        return walk(root, emptyList()) { node, ancestors ->
            if (!node.visibleToUser || !node.enabled) return@walk null
            val matchedLabel = exactLabel(node, SYSTEM_NOTICE_LABELS)
                ?: node.viewIdResourceName?.takeIf { it in SYSTEM_NOTICE_IDS }
                ?: return@walk null
            val target = resolveClickableTarget(node, ancestors, screen, compactOnly = false) ?: return@walk null
            Match(Kind.SYSTEM_IMMERSIVE_NOTICE, Action.ACCESSIBILITY_CLICK, target.id, matchedLabel, target.bounds)
        }
    }

    private fun findAdControl(
        root: Node,
        appPackage: String,
        screen: Bounds,
        wantedLabel: String,
        compactOnly: Boolean,
    ): Match? {
        return walk(root, emptyList()) { node, ancestors ->
            if (!node.visibleToUser || !node.enabled) return@walk null
            if (node.packageName != null && node.packageName != appPackage) return@walk null
            if (isWebView(node)) return@walk null
            val matched = exactLabel(node, setOf(wantedLabel)) ?: return@walk null

            val outerWebView = ancestors.firstOrNull(::isWebView)
            val insideWebView = outerWebView != null
            val adBadgeTop = outerWebView?.let { findTopAdBadgeY(it, screen) }
            if (insideWebView) {
                // Inside AdActivity's WebView, only allow explicit App Open header-bar labels strictly above the
                // "Ad"/"광고" badge (or within the narrow top 6% fallback band when no badge is present), never
                // ad-body controls, never "Close"/"Dismiss", and never inside a clickable WebView or large container.
                if (wantedLabel !in HEADER_AD_LABELS) return@walk null
                if (!isInWebViewHeaderBand(node, screen, adBadgeTop)) return@walk null
                if (hasDisallowedClickableAncestor(ancestors, screen)) return@walk null
            }

            val clickableTarget = resolveClickableTarget(node, ancestors, screen, compactOnly)
            if (clickableTarget != null) {
                if (clickableTarget.packageName != null && clickableTarget.packageName != appPackage) return@walk null
                if (insideWebView && !isInWebViewHeaderBand(clickableTarget, screen, adBadgeTop)) return@walk null
                return@walk Match(
                    Kind.AD_DISMISS_CONTROL,
                    Action.ACCESSIBILITY_CLICK,
                    clickableTarget.id,
                    matched,
                    clickableTarget.bounds,
                )
            }
            // Google's App Open "Continue to app" / "앱으로 이동" top bar handles taps via OnTouchListener rather than
            // View.setOnClickListener, so AccessibilityNodeInfo.isClickable is false on the TextView and its parents.
            if (!compactOnly && wantedLabel in HEADER_AD_LABELS &&
                !hasDisallowedClickableAncestor(ancestors, screen) &&
                !isDisallowedTarget(node, screen, compactOnly = false)
            ) {
                return@walk Match(
                    Kind.AD_DISMISS_CONTROL,
                    Action.TAP_CENTER,
                    node.id,
                    matched,
                    node.bounds,
                )
            }
            null
        }
    }

    private fun findTopAdBadgeY(webViewRoot: Node, screen: Bounds): Int? {
        var best: Int? = null
        fun scan(node: Node) {
            if (node.visibleToUser && !node.bounds.isEmpty &&
                node.bounds.top >= screen.top && node.bounds.bottom <= screen.bottom &&
                exactLabel(node, AD_BADGE_LABELS) != null
            ) {
                if (best == null || node.bounds.top < best!!) best = node.bounds.top
            }
            for (child in node.children) scan(child)
        }
        scan(webViewRoot)
        return best
    }

    private fun isInWebViewHeaderBand(node: Node, screen: Bounds, adBadgeTop: Int?): Boolean {
        val b = node.bounds
        if (b.isEmpty) return false
        if (b.left < screen.left || b.top < screen.top || b.right > screen.right || b.bottom > screen.bottom) return false
        val maxHeight = screen.height * MAX_WEBVIEW_HEADER_HEIGHT_FRACTION
        if (b.height > maxHeight) return false
        if (adBadgeTop != null) {
            val maxBottom = screen.top + screen.height * MAX_WEBVIEW_HEADER_BOTTOM_FRACTION
            return b.bottom <= adBadgeTop && b.bottom <= maxBottom
        }
        val fallbackBottom = screen.top + screen.height * MAX_WEBVIEW_HEADER_FALLBACK_BOTTOM_FRACTION
        return b.bottom <= fallbackBottom
    }

    private fun exactLabel(node: Node, allowed: Set<String>): String? {
        val text = node.text?.trim()?.lowercase()
        if (text != null && text in allowed) return node.text.trim()
        val desc = node.contentDescription?.trim()?.lowercase()
        if (desc != null && desc in allowed) return node.contentDescription.trim()
        return null
    }

    private fun isWebView(node: Node): Boolean =
        node.className.orEmpty().contains("WebView", ignoreCase = true)

    private fun hasDisallowedClickableAncestor(ancestors: List<Node>, screen: Bounds): Boolean {
        return ancestors.any { it.clickable && isDisallowedTarget(it, screen, compactOnly = false) }
    }

    private fun resolveClickableTarget(
        node: Node,
        ancestors: List<Node>,
        screen: Bounds,
        compactOnly: Boolean,
    ): Node? {
        val candidates = buildList {
            add(node)
            val from = (ancestors.size - MAX_ANCESTOR_HOPS).coerceAtLeast(0)
            for (i in ancestors.lastIndex downTo from) add(ancestors[i])
        }
        for (candidate in candidates) {
            if (!candidate.clickable || !candidate.visibleToUser || !candidate.enabled) continue
            if (isDisallowedTarget(candidate, screen, compactOnly)) return null
            return candidate
        }
        return null
    }

    private fun isDisallowedTarget(node: Node, screen: Bounds, compactOnly: Boolean): Boolean {
        if (isWebView(node)) return true
        val b = node.bounds
        if (b.isEmpty) return true
        if (b.left < screen.left || b.top < screen.top || b.right > screen.right || b.bottom > screen.bottom) return true
        val heightFraction = b.height.toDouble() / screen.height.toDouble()
        val areaFraction = b.area.toDouble() / screen.area.toDouble()
        if (heightFraction > MAX_CONTROL_HEIGHT_FRACTION || areaFraction > MAX_CONTROL_AREA_FRACTION) return true
        if (compactOnly) {
            val widthFraction = b.width.toDouble() / screen.width.toDouble()
            if (widthFraction > MAX_COMPACT_WIDTH_FRACTION || heightFraction > MAX_COMPACT_HEIGHT_FRACTION) return true
        }
        return false
    }

    private fun <T> walk(node: Node, ancestors: List<Node>, visit: (Node, List<Node>) -> T?): T? {
        visit(node, ancestors)?.let { return it }
        val nextAncestors = ancestors + node
        for (child in node.children) {
            walk(child, nextAncestors, visit)?.let { return it }
        }
        return null
    }
}
