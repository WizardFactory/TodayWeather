package net.wizardfactory.todayweather.ui.shell

import android.content.res.Configuration
import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

/**
 * The Cordova status bar (`StatusBarBackgroundColor` #111111, config.xml) under light icons: the app draws edge to edge
 * with a transparent status bar of the dark style, and the shell and S01 paint [ShellColors.statusBar] behind it.
 * The page runs under the navigation bar (#3270): while [darkPage] (the dark theme) the navigation bar takes the dark
 * style, light buttons on a dark scrim where the system draws one (three-button navigation), so its scrim matches the
 * page under it; otherwise it follows the system's appearance, as before. [darkPage] is read each time the style is
 * applied: AndroidX applies the first call's styles again on every configuration change that keeps the activity (a
 * window resize), so the style reads the theme then too (CODEX-3271-6); call this again when [darkPage]'s answer changes.
 */
fun ComponentActivity.enableShellSystemBars(darkPage: () -> Boolean = { false }) = enableEdgeToEdge(
    statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    navigationBarStyle = SystemBarStyle.auto(LIGHT_SCRIM, DARK_SCRIM) { resources ->
        darkPage() || (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    },
)

/** The scrims `enableEdgeToEdge` uses by default (androidx.activity EdgeToEdge.kt). */
private val LIGHT_SCRIM = Color.argb(0xe6, 0xFF, 0xFF, 0xFF)
private val DARK_SCRIM = Color.argb(0x80, 0x1b, 0x1b, 0x1b)
