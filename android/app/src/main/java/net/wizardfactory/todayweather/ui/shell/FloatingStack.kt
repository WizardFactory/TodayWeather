package net.wizardfactory.todayweather.ui.shell

import android.app.UiModeManager
import android.content.Context
import android.database.ContentObserver
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext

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
