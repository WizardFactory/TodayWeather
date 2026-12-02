package net.wizardfactory.todayweather.ui.shell

import android.app.UiModeManager
import android.content.Context
import android.database.ContentObserver
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.requireDensity
import androidx.compose.ui.node.requireLayoutCoordinates
import androidx.compose.ui.relocation.BringIntoViewModifierNode
import androidx.compose.ui.relocation.bringIntoView
import androidx.compose.ui.unit.dp

/**
 * The bottom content padding of the page under the floating stack (#3270, specs/issue-3246.md BA-10): the stack's height
 * (menu block, the reserved strip, the navigation bar's inset), less what the keyboard covers. The shell provides it to
 * the selected tab's page; outside the shell it is 0.
 */
val LocalStackPadding = compositionLocalOf { 0.dp }

/**
 * The end of a scrolling page's content: as tall as the floating stack over it ([LocalStackPadding]), so the page's last
 * row scrolls above the stack and its taps run its own handler (BA-12). Only the page's own vertical scroll ends with it;
 * a horizontal scroller inside the page (a chart, a table) takes none.
 */
@Composable
fun StackSpacer() {
    val height = LocalStackPadding.current
    if (height > 0.dp) Spacer(Modifier.fillMaxWidth().height(height).testTag(ShellTags.STACK_PADDING))
}

/**
 * The page's vertical scroll treats the area under the floating stack as hidden when it brings an item into view
 * (CODEX-3271-10): keyboard focus (Tab, arrows), an accessibility service's request or a text field's caret scroll the
 * item above the stack, not merely inside the scroll container. Put it right after the page's `verticalScroll`, on its
 * content: each request from below is extended downward by the stack's padding ([LocalStackPadding]) before the scroll
 * container sees it. Horizontal scrollers inside the page handle their requests first and are not affected.
 */
@Composable
fun Modifier.stackBringIntoView(): Modifier {
    val padding = LocalStackPadding.current
    return this then StackBringIntoViewElement(padding)
}

private data class StackBringIntoViewElement(val padding: Dp) : ModifierNodeElement<StackBringIntoViewNode>() {
    override fun create() = StackBringIntoViewNode(padding)
    override fun update(node: StackBringIntoViewNode) {
        node.padding = padding
    }
}

private class StackBringIntoViewNode(var padding: Dp) : Modifier.Node(), BringIntoViewModifierNode {
    override suspend fun bringIntoView(childCoordinates: LayoutCoordinates, boundsProvider: () -> Rect?) {
        val own = requireLayoutCoordinates()
        val extra = with(requireDensity()) { padding.toPx() }
        bringIntoView {
            if (!childCoordinates.isAttached || !own.isAttached) return@bringIntoView null
            val child = boundsProvider() ?: Rect(Offset.Zero, childCoordinates.size.toSize())
            val inOwn = own.localBoundingBoxOf(childCoordinates, clipBounds = false).topLeft
            child.translate(inOwn).let { it.copy(bottom = it.bottom + extra) }
        }
    }
}

/**
 * The page behind the floating menu, recorded where the page draws ([recordBackdrop]) so the menu can draw it blurred
 * behind itself ([frostedSurface]). [scrolls] hears every scroll of the page, which redraws the blur.
 */
@Stable
class Backdrop internal constructor(internal val layer: GraphicsLayer) {
    internal var origin by mutableStateOf(Offset.Zero)
    internal var frame by mutableIntStateOf(0)

    /** Every scroll of the page below, from a drag or a fling, without consuming any. */
    val scrolls = object : NestedScrollConnection {
        override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
            if (consumed != Offset.Zero) frame++
            return Offset.Zero
        }

        override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
            frame++
            return Velocity.Zero
        }
    }
}

/** The page's backdrop for the menu's blur; null where there is no blur (before API 31): nothing is recorded or watched (CODEX-3271-9). */
@Composable
internal fun rememberBackdrop(): Backdrop? {
    if (!blurs) return null
    val layer = rememberGraphicsLayer()
    return remember(layer) { Backdrop(layer) }
}

/** Draws the element as before and records it for the menu's blur ([backdrop] null: as before only). */
internal fun Modifier.recordBackdrop(backdrop: Backdrop?): Modifier = if (backdrop == null) this else onPlaced { backdrop.origin = it.positionInRoot() }.drawWithContent {
    backdrop.layer.record { this@drawWithContent.drawContent() }
    drawLayer(backdrop.layer)
}

/** Redraws the blur at every scroll of the page ([backdrop] null: nothing to redraw). */
internal fun Modifier.backdropScrolls(backdrop: Backdrop?): Modifier = if (backdrop == null) this else nestedScroll(backdrop.scrolls)

/** Blur of the page behind the menu (API 31 and later). */
private val BlurRadius = 24.dp

/** Whether the menu blurs the page behind it: RenderEffect is API 31 and later (Robolectric draws no render effect). */
private val blurs = Build.VERSION.SDK_INT >= 31 && Build.FINGERPRINT != "robolectric"

/** The surface's fill over the blurred page, and alone where there is no blur. */
internal const val FROSTED_ALPHA = 0.72f
internal const val PLAIN_ALPHA = 0.9f

/**
 * The menu's translucent surface in [shape] (#3270): on API 31 and later the page under it ([backdrop]) blurred, with
 * [tint] at [FROSTED_ALPHA] over it; before, or without a backdrop, [tint] at [PLAIN_ALPHA], through which the page shows
 * faintly.
 */
internal fun Modifier.frostedSurface(backdrop: Backdrop?, tint: Color, shape: Shape): Modifier {
    if (backdrop == null || !blurs) return background(tint.copy(alpha = PLAIN_ALPHA), shape)
    var origin = Offset.Zero
    return onPlaced { origin = it.positionInRoot() }.drawWithCache {
        val blurred = obtainGraphicsLayer().apply {
            val radius = BlurRadius.toPx()
            renderEffect = BlurEffect(radius, radius, TileMode.Clamp)
        }
        val clip = Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@drawWithCache)) }
        onDrawBehind {
            // Read so a scroll of the page redraws the blur.
            backdrop.frame
            val from = backdrop.origin - origin
            blurred.record { translate(from.x, from.y) { drawLayer(backdrop.layer) } }
            clipPath(clip) {
                drawLayer(blurred)
                drawRect(tint.copy(alpha = FROSTED_ALPHA))
            }
        }
    }
}

/** Settings.Secure's high-contrast text switch (Accessibility > High contrast text), readable by apps. */
private const val HIGH_TEXT_CONTRAST = "high_text_contrast_enabled"

/**
 * Whether the user asked for stronger contrast: high-contrast text, or a high system contrast level (API 34 and later).
 * Followed while the composition lasts.
 */
@Composable
internal fun rememberHighContrastText(): Boolean {
    val context = LocalContext.current
    var on by remember(context) { mutableStateOf(highContrast(context)) }
    DisposableEffect(context) {
        val resolver = context.contentResolver
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                on = highContrast(context)
            }
        }
        runCatching { resolver.registerContentObserver(Settings.Secure.getUriFor(HIGH_TEXT_CONTRAST), false, observer) }
        val modes = if (Build.VERSION.SDK_INT >= 34) context.getSystemService(UiModeManager::class.java) else null
        val contrast = if (Build.VERSION.SDK_INT >= 34) UiModeManager.ContrastChangeListener { on = highContrast(context) } else null
        if (Build.VERSION.SDK_INT >= 34 && modes != null && contrast != null) modes.addContrastChangeListener(context.mainExecutor, contrast)
        onDispose {
            resolver.unregisterContentObserver(observer)
            if (Build.VERSION.SDK_INT >= 34 && modes != null && contrast != null) modes.removeContrastChangeListener(contrast)
        }
    }
    return on
}

private fun highContrast(context: Context): Boolean {
    val text = if (Build.VERSION.SDK_INT >= 36) {
        context.getSystemService(AccessibilityManager::class.java)?.isHighContrastTextEnabled == true
    } else {
        runCatching { Settings.Secure.getInt(context.contentResolver, HIGH_TEXT_CONTRAST, 0) == 1 }.getOrDefault(false)
    }
    val level = Build.VERSION.SDK_INT >= 34 && (context.getSystemService(UiModeManager::class.java)?.contrast ?: 0f) >= 0.5f
    return text || level
}
