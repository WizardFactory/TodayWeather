package net.wizardfactory.todayweather.ui.shell

import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

/**
 * The Cordova status bar (`StatusBarBackgroundColor` #111111, config.xml) under light icons: the app draws edge to edge
 * with a transparent status bar of the dark style, and the shell and S01 paint [ShellColors.statusBar] behind it.
 * The page runs under the navigation bar (#3270); with [darkPage] (the dark theme) the navigation bar takes the dark
 * style, light buttons on a dark scrim where the system draws one (three-button navigation), so its scrim matches the
 * page under it; otherwise it follows the system's appearance, as before.
 */
fun ComponentActivity.enableShellSystemBars(darkPage: Boolean = false) = enableEdgeToEdge(
    statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    navigationBarStyle = if (darkPage) SystemBarStyle.dark(DARK_SCRIM) else SystemBarStyle.auto(LIGHT_SCRIM, DARK_SCRIM),
)

/** The scrims `enableEdgeToEdge` uses by default (androidx.activity EdgeToEdge.kt). */
private val LIGHT_SCRIM = Color.argb(0xe6, 0xFF, 0xFF, 0xFF)
private val DARK_SCRIM = Color.argb(0x80, 0x1b, 0x1b, 0x1b)
