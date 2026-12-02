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
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.onGloballyPositioned

/**
 * The content of the page's vertical scroll that runs past its viewport (#3270, design return of review round 3). Each
 * page's scroll viewport ends at the floating stack's top, so every framework path that asks what is visible (focus,
 * bring-into-view, accessibility's show-on-screen, `performScrollTo`, keeping the focused item in view when the viewport
 * shrinks) sees the area under the stack as hidden. The scroll container clips its content to the viewport; to keep the
 * translucent look, the page's content is recorded where it draws ([stackOverflow]) and the shell draws it again under
 * the stack ([StackOverflow]), at the same place, where it takes no touches: the strip's guard, the menu and the
 * navigation inset lie over it, and the menu blurs it.
 */
@Stable
class PageOverflow internal constructor(internal val layer: GraphicsLayer) {
    /** The recorded content's top-left in the root: it moves with the scroll. */
    internal var origin by mutableStateOf(Offset.Zero)
    internal var recorded by mutableStateOf(false)

    /** The recording page's vertical scroll: a drag that starts on its content under the stack scrolls it. */
    internal var scroll: ScrollableState? by mutableStateOf(null)
}

/** The shell's [PageOverflow] for the selected page; null outside the shell. */
val LocalPageOverflow = compositionLocalOf<PageOverflow?> { null }

@Composable
internal fun rememberPageOverflow(): PageOverflow {
    val layer = rememberGraphicsLayer()
    return remember(layer) { PageOverflow(layer) }
}

/**
 * On the content of a page's vertical scroll, right after `verticalScroll`: draws the content as before and records it
 * for the shell to draw again under the floating stack ([LocalPageOverflow]). Outside the shell it changes nothing.
 */
@Composable
fun Modifier.stackOverflow(scroll: ScrollableState): Modifier {
    val overflow = LocalPageOverflow.current ?: return this
    // The page owns the recording and the drags under the stack while it is composed; when it leaves, nothing of it is
    // drawn or scrolled there any more (CODEX-3271-14). A page that replaces it records again at its first draw.
    DisposableEffect(overflow, scroll) {
        overflow.scroll = scroll
        onDispose {
            overflow.recorded = false
            if (overflow.scroll === scroll) overflow.scroll = null
        }
    }
    return this.onGloballyPositioned { overflow.origin = it.positionInRoot() }.drawWithContent {
        overflow.layer.record { this@drawWithContent.drawContent() }
        overflow.recorded = true
        drawLayer(overflow.layer)
    }
}

/**
 * Draws the page's content that runs past its viewport ([PageOverflow]) in this element, under the floating stack, at
 * the place it would have without the viewport's clip. It takes no touches.
 */
@Composable
internal fun StackOverflow(overflow: PageOverflow, modifier: Modifier) {
    var origin by remember { mutableStateOf(Offset.Zero) }
    // The page's content runs on here, so a drag that starts on it (beside or under the menu) scrolls the page, as it did
    // before the viewport ended at the stack's top and as on iOS; taps do nothing here.
    val scroll = overflow.scroll
    val drag = if (scroll == null) Modifier else Modifier.scrollable(scroll, Orientation.Vertical, reverseDirection = true)
    Spacer(modifier.then(drag).onGloballyPositioned { origin = it.positionInRoot() }.drawBehind {
        if (!overflow.recorded) return@drawBehind
        val from = overflow.origin - origin
        clipRect { translate(from.x, from.y) { drawLayer(overflow.layer) } }
    })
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
