package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import net.wizardfactory.todayweather.R

/** Icon fonts of the Cordova app: Ionicons 2.0.1 and Material Icons (res/font, with provenance). */
object Glyphs {
    val ionicons = FontFamily(Font(R.font.ionicons))
    val materialIcons = FontFamily(Font(R.font.material_icons))

    // Ionicons code points (ionic.css `.ion-*:before { content }`).
    const val STAR_OUTLINE = ""
    const val CLOCK_OUTLINE = "\uF402"
    const val CALENDAR_OUTLINE = "\uF3F3"
    const val CALENDAR = ""
    const val CLOUD_OUTLINE = ""
    // The selected tab's filled glyphs (#3392): ion-android-star, ion-ios-clock, ion-ios-calendar, ion-android-cloud, the
    // filled forms of the outlined ones above.
    const val STAR = "\uF2FC"
    const val CLOCK = "\uF403"
    const val IOS_CALENDAR = "\uF3F4"
    const val CLOUD = "\uF37A"
    const val NAVICON = ""
    const val ARROW_BACK = ""
    const val NOTIFICATIONS = ""
    const val NOTIFICATIONS_NONE = ""
    const val SHARE = ""
    const val CHEVRON_RIGHT = ""
    const val CHEVRON_LEFT = ""
    const val CHECKMARK = "\uF122"
    const val SEARCH = "\uF21F"
    const val IOS_SEARCH = "\uF4A5"
    const val IOS_CLOSE_OUTLINE = "\uF405"
    const val IOS_GEAR_OUTLINE = "\uF43C"
    const val IOS_PLUS_EMPTY = "\uF489"
    const val CHEVRON_UP = "\uF126"
    const val CHEVRON_DOWN = "\uF123"
}
