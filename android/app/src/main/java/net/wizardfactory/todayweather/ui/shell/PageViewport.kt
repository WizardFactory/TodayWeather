package net.wizardfactory.todayweather.ui.shell

import android.graphics.Rect
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import kotlin.math.abs

/**
 * The shell's pages and their scrolls (#3270, design E). Each page's viewport ends at the stack's top; when a strip is
 * reserved it shrinks at a stable transition. Compose keeps the input-focused child in view; this keeps the node with the
 * platform's accessibility focus shown (rounds 10 to 12, CODEX-3271-20, -23, -34, -37, -39):
 *
 * - Every vertically scrolling page registers its [ScrollState] and its viewport while it is composed ([scrollOwner]):
 *   the tab's page on the tab layer, a page over the tabs on the layer above, which wins.
 * - During measure ([prepare]), before child scroll layers measure and clip with the new padding, the focused node is
 *   read from the compose view's public `AccessibilityNodeProvider.findFocus(FOCUS_ACCESSIBILITY)` without mutating state.
 *   A layer under a surface the registry does not hold (the side menu while it is composed, also while it leaves; a dialog
 *   or popup in the shell; a page over the tabs for the tab layer) moves nothing: the node may be that surface's
 *   (CODEX-3271-42). Live cover state is rechecked in both [prepare] and [commit] so a cover opening on the same frame
 *   as a viewport shrink never scrolls the covered page (CODEX-3396-14). The owner is the topmost registered scroll of an
 *   uncovered layer whose old viewport holds the node's centre; its new end is its own old end less its own layer's
 *   growth. That scroll alone moves during placement ([commit], only if the layout pass is placed; CODEX-3396-12) by
 *   what the new end would cut of the node (`min(node bottom, old end) - new end`), at most until the node's top reaches
 *   its viewport's top, with `dispatchRawDelta`: no animation, nothing in flight. What the old scroll range can take moves
 *   at once; the rest, if the node lies at the content's end, moves as that scroll is laid out with the new viewport in
 *   the same frame. Nothing outlives the frame.
 * - The node info names no owner the app can read: its parent and child links need an accessibility service's connection
 *   (`getParent` refuses an unsealed info), and its node id and Compose's semantics tree are hidden or internal outside
 *   test APIs. So the shell names the surfaces over each layer instead. In a page's viewport only the header lies outside
 *   its registered scroll, at the top, which a shrinking end does not reach (the move is then negative).
 */
@Stable
internal class PageViewport {
    /** A registered page scroll: its state, its layer (0 the tab's page, 1 a page over the tabs), its focus node and its viewport. */
    internal class Owner(val state: ScrollState, val layer: Int, val focus: FocusRequester) {
        var top = 0f
        var bottom = 0f

        /** What this frame's padding change still has to move, taken as the scroll is laid out (same frame). */
        var rest = 0f

        /** Vertical scroll distance (px) lost to clamping when a BA-6 hide released the banner strip (#3388). */
        var pendingRestore = 0
        /** The scroll offset right after clamping, to detect any subsequent scroll before the strip returns. */
        var clampedAtValue = 0
        /** Scrollable content height (`viewportSize + maxValue`) when clamped; <= 0 when unknown. */
        var savedContentHeight = 0
        /** True if the reader manually scrolled this owner vertically while a BA-6 hide/release cycle was active. */
        var userScrolled = false
        /** The scroll offset at the end of the last committed layout pass (-1 before the first). */
        var lastCommittedValue = -1

        fun clearRestore() {
            pendingRestore = 0
            clampedAtValue = 0
            savedContentHeight = 0
        }
    }

    /** Non-scroll focus container registered on a shell layer (#3276) so nested focus targets survive covering. */
    internal class FocusContainer(val layer: Int, val focus: FocusRequester)

    private val owners = mutableListOf<Owner>()
    private val focusContainers = mutableListOf<FocusContainer>()

    /** Shell surfaces over both layers that hold nodes of their own, composed now ([CoversPages]). */
    private var surfaces = 0
    private var bottom = 0f
    /** The height each layer's viewport kept below its top as last committed ([commit]); NaN before the first. */
    private val layerKept = floatArrayOf(Float.NaN, Float.NaN)
    private var imePx = 0f
    private var lastWidth = Float.NaN
    private var lastFullHeight = Float.NaN
    private var hadStrip = false
    private var tabHiddenNow = false
    private var stripReleasedByHide = false

    fun add(owner: Owner) {
        owners += owner
    }

    fun remove(owner: Owner) {
        owners -= owner
    }

    /** True while a BA-6 hiding condition holds or a strip released by one has not yet returned. */
    internal fun isHidingTabStrip(): Boolean = tabHiddenNow || (!hadStrip && stripReleasedByHide)

    /** Records a manual vertical scroll on [owner], clearing any pending BA-6 scroll restoration (#3388). */
    internal fun onManualScroll(owner: Owner) {
        if (owner.layer == TAB_LAYER) {
            if (isHidingTabStrip()) owner.userScrolled = true
            owner.clearRestore()
        }
    }

    fun addFocusContainer(container: FocusContainer) {
        focusContainers += container
    }

    fun removeFocusContainer(container: FocusContainer) {
        focusContainers -= container
    }

    /**
     * Saves the focused child inside each registered scrollable or focus container on [layer] (#3276),
     * so `restoreFocusedChild()` on the covering layer can recurse back to the exact focused descendant.
     */
    fun saveLayerFocus(layer: Int) {
        owners.forEach { if (it.layer == layer) it.focus.saveFocusedChild() }
        focusContainers.forEach { if (it.layer == layer) it.focus.saveFocusedChild() }
    }

    fun addSurface() {
        surfaces++
    }

    fun removeSurface() {
        surfaces--
    }

    /** The tab's viewport is laid out: where it ends in the root. */
    fun placed(coordinates: LayoutCoordinates) {
        bottom = coordinates.positionInRoot().y + coordinates.size.height
    }

    /** Pre-measure snapshot of a tab scroll owner, read without mutating state during [prepare]. */
    internal class TabSnapshot(val owner: Owner, val preValue: Int, val preMax: Int, val preViewport: Int)

    /** Scroll adjustment computed during measure and applied once in placement if this layout is placed ([prepare]/[commit]). */
    internal class PendingLayout(
        val kept: FloatArray,
        val width: Float,
        val height: Float,
        val ime: Float,
        val hasStrip: Boolean,
        val tabHidden: Boolean,
        val tabSnapshots: List<TabSnapshot>,
        val owner: Owner?,
        val by: Float,
        val isDialog: () -> Boolean = { false },
    ) {
        var committed = false
    }

    /**
     * Reads the current viewport, live cover state, tab scroll pre-measure metrics, and accessibility focus during
     * measure without mutating scroll or history state (CODEX-3396-8, -12, -14; #3388): [width] and [height] are the
     * viewport box's dimensions in this measure pass, [tab] its bottom padding, [over] the bottom inset a page over the
     * tabs ends at, [ime] the keyboard height (pixels), [hasStrip] whether a banner strip is reserved, [tabHidden]
     * whether a BA-6 hiding condition holds on the tab, and [dialog] reads live cover state (`CoverBanner` registers in
     * `DisposableEffect` after composition). Because this runs before child scroll layers measure with the new padding,
     * focused descendants at the viewport's end are not yet clipped out of screen bounds and pre-clamp scroll values are
     * still intact. Returns a [PendingLayout] that [commit] applies only if this pass is actually placed, so unplaced
     * speculative measures never move the page or overwrite [layerKept].
     */
    fun prepare(
        view: View,
        width: Float,
        height: Float,
        tab: Float,
        over: Float,
        ime: Float,
        hasStrip: Boolean,
        tabHidden: Boolean,
        overTabs: Boolean,
        dialog: () -> Boolean,
    ): PendingLayout {
        val kept = floatArrayOf(height - tab, height + ime - over)
        val grew = FloatArray(2) { layer -> layerKept[layer].let { if (it.isNaN()) 0f else it - kept[layer] } }
        val keyboard = ime == imePx
        val covered = when {
            surfaces > 0 || dialog() -> OVER_LAYER
            overTabs -> TAB_LAYER
            else -> NO_LAYER
        }
        val adjustment = if (keyboard && bottom > 0f && grew.any { it > 0.5f }) accessibilityFocusScroll(view, grew, covered) else null
        // Read ScrollState outside snapshot observation so measuring child verticalScroll (which updates maxValue and
        // viewportSize in the same measure pass) never subscribes or re-invalidates the viewport layout node.
        val tabSnapshots = Snapshot.withoutReadObservation {
            owners.filter { it.layer == TAB_LAYER }.map {
                TabSnapshot(it, it.state.value, it.state.maxValue, it.state.viewportSize)
            }
        }
        return PendingLayout(kept, width, height, ime, hasStrip, tabHidden, tabSnapshots, adjustment?.first, adjustment?.second ?: 0f, dialog)
    }

    /**
     * Commits a measured [PendingLayout] when the viewport is placed (CODEX-3396-12, -14; #3388): updates [layerKept],
     * [imePx], and BA-6 strip-release clamping state, restores any scroll offset clamped by a BA-6 strip release when
     * the strip returns (reconciled with any accessibility-focus shrink scroll via `maxOf` so the two never double-scroll),
     * and applies any accessibility-focus adjustment before child scroll layers place. Safe if invoked more than once
     * for the same measure pass.
     */
    fun commit(pending: PendingLayout) {
        if (pending.committed) return
        pending.committed = true
        val oldTabKept = layerKept[TAB_LAYER]
        val fullHeight = pending.height + pending.ime
        val windowChanged = !lastWidth.isNaN() && (abs(pending.width - lastWidth) > 0.5f || abs(fullHeight - lastFullHeight) > 0.5f)
        lastWidth = pending.width
        lastFullHeight = fullHeight
        if (windowChanged) {
            stripReleasedByHide = false
            owners.forEach {
                if (it.layer == TAB_LAYER) {
                    it.clearRestore()
                    it.userScrolled = false
                }
            }
        }

        val stripReleased = hadStrip && !pending.hasStrip
        val stripReturned = !hadStrip && pending.hasStrip
        val wasHidden = tabHiddenNow
        val wasHidingCycle = wasHidden || (!hadStrip && stripReleasedByHide)
        hadStrip = pending.hasStrip
        tabHiddenNow = pending.tabHidden
        if (stripReleased) {
            if (pending.tabHidden || wasHidden) {
                stripReleasedByHide = true
            } else {
                stripReleasedByHide = false
                owners.forEach { if (it.layer == TAB_LAYER) it.clearRestore() }
            }
        }

        pending.kept.copyInto(layerKept)
        imePx = pending.ime

        val tabKeptDelta = if (oldTabKept.isNaN()) 0f else pending.kept[TAB_LAYER] - oldTabKept
        val restores = mutableMapOf<Owner, Float>()
        for (snap in pending.tabSnapshots) {
            val owner = snap.owner
            if (owner !in owners) continue
            val (postValue, postMax, postViewport) = Snapshot.withoutReadObservation {
                Triple(owner.state.value, owner.state.maxValue, owner.state.viewportSize)
            }
            val preContent = if (snap.preMax in 1 until Int.MAX_VALUE) snap.preViewport + snap.preMax else -1
            val postContent = if (postMax in 1 until Int.MAX_VALUE) postViewport + postMax else -1

            if (wasHidingCycle && owner.lastCommittedValue >= 0 && snap.preValue != owner.lastCommittedValue) {
                owner.userScrolled = true
                owner.clearRestore()
            }

            if (owner.pendingRestore > 0) {
                val movedSinceClamp = snap.preValue != owner.clampedAtValue
                val contentChangedBefore = preContent > 0 && owner.savedContentHeight > 0 && abs(preContent - owner.savedContentHeight) > 2
                val contentChangedNow = postContent > 0 && owner.savedContentHeight > 0 && abs(postContent - owner.savedContentHeight) > 2
                if (owner.userScrolled || movedSinceClamp || contentChangedBefore || contentChangedNow) {
                    owner.clearRestore()
                }
            }

            if (!windowChanged && !pending.hasStrip && stripReleasedByHide && !owner.userScrolled && tabKeptDelta > 0.5f) {
                val lost = snap.preValue - postValue
                val sameContent = preContent <= 0 || postContent <= 0 || abs(postContent - preContent) <= 2
                if (lost > 0 && sameContent) {
                    if (owner.pendingRestore == 0) {
                        owner.savedContentHeight = if (preContent > 0) preContent else postContent
                    }
                    owner.pendingRestore += lost
                    owner.clampedAtValue = postValue
                }
            }

            if (stripReturned) {
                if (owner.pendingRestore > 0 && !owner.userScrolled && postValue == owner.clampedAtValue) {
                    val available = (postMax - postValue).coerceAtLeast(0)
                    val delta = minOf(owner.pendingRestore, available)
                    if (delta > 0) restores[owner] = delta.toFloat()
                }
                owner.clearRestore()
                owner.userScrolled = false
            } else if (pending.hasStrip && !pending.tabHidden && owner.pendingRestore == 0) {
                owner.userScrolled = false
            }
        }
        if (stripReturned || (pending.hasStrip && !pending.tabHidden)) {
            stripReleasedByHide = false
        }

        val a11yOwner = pending.owner?.takeIf { pending.by > 0.5f && it in owners && surfaces == 0 && !pending.isDialog() }
        val a11yBy = if (a11yOwner != null) pending.by else 0f
        for ((owner, restoreBy) in restores) {
            val by = if (owner === a11yOwner) maxOf(restoreBy, a11yBy) else restoreBy
            applyScroll(owner, by)
        }
        if (a11yOwner != null && a11yOwner !in restores) {
            applyScroll(a11yOwner, a11yBy)
        }
        for (snap in pending.tabSnapshots) {
            if (snap.owner in owners) snap.owner.lastCommittedValue = Snapshot.withoutReadObservation { snap.owner.state.value }
        }
    }

    private fun applyScroll(owner: Owner, by: Float) {
        val now = Snapshot.withoutReadObservation {
            minOf(by, (owner.state.maxValue - owner.state.value).toFloat().coerceAtLeast(0f))
        }
        if (now > 0f) owner.state.dispatchRawDelta(now)
        owner.rest = (by - now).coerceAtLeast(0f)
    }

    /**
     * Finds the topmost uncovered scroll owner holding the accessibility focus and how many pixels to scroll to keep it
     * shown whole above the new end (`min(node bottom, old end) - new end`, clamped so the node's top stays in view),
     * without mutating any state (CODEX-3271-20, -41).
     */
    private fun accessibilityFocusScroll(view: View, grew: FloatArray, covered: Int): Pair<Owner, Float>? {
        val focus = view.accessibilityNodeProvider?.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY) ?: return null
        val bounds = Rect().also(focus::getBoundsInScreen)
        if (bounds.isEmpty) return null
        val origin = IntArray(2).also(view::getLocationOnScreen)
        val top = bounds.top - origin[1].toFloat()
        val bottom = bounds.bottom - origin[1].toFloat()
        val centre = (top + bottom) / 2f
        val owner = owners.filter { it.layer > covered && top < it.bottom && bottom > it.top && centre >= it.top && centre <= it.bottom }
            .maxByOrNull { it.layer } ?: return null
        val shrink = grew[owner.layer]
        if (shrink <= 0.5f) return null
        val newBottom = owner.bottom - shrink
        val required = minOf(bottom, owner.bottom) - newBottom
        val by = minOf(required, top - owner.top)
        return if (by > 0.5f) owner to by else null
    }

    internal companion object {
        /** No layer: nothing covers the pages. */
        const val NO_LAYER = -1
        const val TAB_LAYER = 0
        const val OVER_LAYER = 1
    }
}

/**
 * Composed in a shell surface that lies over the pages of both layers with nodes of its own (the side menu, through its
 * exit): while it is composed no page moves for the accessibility focus (CODEX-3271-42).
 */
@Composable
internal fun CoversPages(viewport: PageViewport) {
    DisposableEffect(viewport) {
        viewport.addSurface()
        onDispose { viewport.removeSurface() }
    }
}

/** The shell's [PageViewport] and the layer of the pages composed here; null outside the shell. */
internal class ScrollOwners(val viewport: PageViewport, val layer: Int)

internal val LocalScrollOwners = staticCompositionLocalOf<ScrollOwners?> { null }

/** Composes [content] as pages of [layer] of [viewport]. */
@Composable
internal fun ScrollLayer(viewport: PageViewport, layer: Int, content: @Composable () -> Unit) {
    val owners = remember(viewport, layer) { ScrollOwners(viewport, layer) }
    CompositionLocalProvider(LocalScrollOwners provides owners, content = content)
}

/**
 * On a page's scroll container, right before `verticalScroll(state)`: registers the scroll and its viewport with the shell
 * while composed ([PageViewport]); outside the shell it changes nothing.
 */
@Composable
fun Modifier.scrollOwner(state: ScrollState): Modifier {
    val owners = LocalScrollOwners.current ?: return this
    val focus = remember { FocusRequester() }
    val owner = remember(owners, state, focus) { PageViewport.Owner(state, owners.layer, focus) }
    val scrollObserver = remember(owners, owner) {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (abs(consumed.y) > 0.5f) owners.viewport.onManualScroll(owner)
                return Offset.Zero
            }
        }
    }
    DisposableEffect(owners, owner) {
        owners.viewport.add(owner)
        onDispose { owners.viewport.remove(owner) }
    }
    LaunchedEffect(owners, owner, state) {
        var last = state.value
        snapshotFlow { state.value }.collect { value ->
            if (value != last) {
                last = value
                // Gate on `value != owner.lastCommittedValue` so a scroll already committed before a hide opened
                // (or a strip-return restore followed immediately by another hide) never looks like a manual scroll
                // while hidden (GEM-3430-2).
                if (value != owner.lastCommittedValue && (
                    (owner.pendingRestore > 0 && value != owner.clampedAtValue) ||
                        (owner.pendingRestore == 0 && owners.viewport.isHidingTabStrip())
                    )
                ) {
                    owners.viewport.onManualScroll(owner)
                }
            }
        }
    }
    return this
        .focusRequester(focus)
        .nestedScroll(scrollObserver)
        .onPlaced {
            owner.top = it.positionInRoot().y
            owner.bottom = owner.top + it.size.height
        }
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            layout(placeable.width, placeable.height) {
                // The scroll is measured with the new viewport: what the old range could not take moves now.
                val rest = owner.rest
                if (rest > 0f) {
                    owner.rest = 0f
                    state.dispatchRawDelta(rest)
                }
                placeable.place(0, 0)
            }
        }
}

/**
 * Registers a container on its current [ScrollOwners.layer] so nested focus targets (such as horizontal
 * scrollers on the tab layer or `AlarmsScreen`/`NationScreen` over the tabs) save and restore focus across
 * overlays and modal popups (#3276).
 */
@Composable
internal fun Modifier.layerFocusContainer(): Modifier {
    val owners = LocalScrollOwners.current ?: return this
    val focus = remember { FocusRequester() }
    val container = remember(owners, focus) { PageViewport.FocusContainer(owners.layer, focus) }
    DisposableEffect(owners, container) {
        owners.viewport.addFocusContainer(container)
        onDispose { owners.viewport.removeFocusContainer(container) }
    }
    return this.focusRequester(focus)
}
