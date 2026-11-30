package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.graphics.Color
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme

/**
 * Shell colors of a Cordova theme on a tab (client/scss/ionic.app.scss: header bar L88-L168, tab bar L236-L262,
 * page and cards L269-L371, dark L673-L780, old L782-L990, side menu L1029-L1061).
 */
data class ShellColors(
    val headerBar: Color, val headerLine: Color, val headerText: Color,
    val tabBar: Color, val tabLine: Color, val tabText: Color, val tabSelected: Color,
    val page: Color, val text: Color,
    val menuList: Color, val menuItem: Color, val menuBorder: Color, val menuText: Color,
    /** The photo theme's outline around the header's title and buttons, over the photo (`text-shadow`). */
    val headerOutline: Color? = null,
) {
    /**
     * The selected tab's filled pill in the rounded menu (#3259, spec BA-8): the tab's accent itself, at least 3:1 against
     * the menu's surface as a non-text indicator (WCAG 1.4.11, CODEX-3266-11) in every theme.
     */
    val tabIndicator: Color get() = tabSelected

    /** The selected tab's icon and label on its pill: the menu's surface color, at least 4.5:1 on the accent. */
    val tabSelectedInk: Color get() = tabBar

    companion object {
        /** Status bar color of the Cordova build (config.xml). */
        val statusBar = Color(0xFF111111)

        fun of(theme: Theme, tab: Tab): ShellColors {
            val light = ShellColors(
                headerBar = Color.White, headerLine = Color(0xFFDDDDDD), headerText = Color.Black,
                tabBar = Color.White, tabLine = Color(0xFFB2B2B2), tabText = Color.Black, tabSelected = Color(0xFF116D9B),
                page = Color(0xFFF5F5F5), text = Color.Black,
                menuList = Color.White, menuItem = Color.White, menuBorder = Color(0xFFDDDDDD), menuText = Color(0xFF444444),
            )
            val plain = light.copy(headerBar = Color(0xFF444444), headerLine = Color(0xFF111111), headerText = Color.White)
            return when (theme) {
                Theme.LIGHT -> light
                Theme.DARK -> ShellColors(
                    headerBar = Color(0xFF1B1B1B), headerLine = Color(0xFF444444), headerText = Color.White,
                    tabBar = Color(0xFF1B1B1B), tabLine = Color(0xFF444444), tabText = Color.White, tabSelected = Color(0xFF85D6FF),
                    page = Color(0xFF171717), text = Color(0xFFDDDDDD),
                    menuList = Color(0xFF171717), menuItem = Color(0xFF1C1C1D), menuBorder = Color(0xFF111111), menuText = Color.White,
                )
                // The weather tabs show the photo under a clear header (.photo-theme.forecast, .photo-theme.dailyforecast).
                Theme.PHOTO -> if (tab == Tab.HOURLY || tab == Tab.DAILY) {
                    light.copy(headerBar = Color.Transparent, headerLine = Color.Transparent, headerText = Color.White, headerOutline = Color(0xFF8F8F8F))
                } else plain
                Theme.OLD -> when (tab) {
                    Tab.HOURLY -> light.copy(headerBar = Color(0xFF03A9F4), headerLine = Color(0xFF0288D1), headerText = Color.White,
                        tabBar = Color(0xFF03A9F4), tabLine = Color(0xFF0288D1), tabText = Color.White, tabSelected = Color(0xFF08344C), page = Color(0xFF03A9F4), text = Color.White)
                    Tab.DAILY -> light.copy(headerBar = Color(0xFF00BCD4), headerLine = Color(0xFF0097A7), headerText = Color.White,
                        tabBar = Color(0xFF00BCD4), tabLine = Color(0xFF0097A7), tabText = Color.White, tabSelected = Color(0xFF08344C), page = Color(0xFF00BCD4), text = Color.White)
                    else -> plain
                }
            }
        }

        /** The side menu: the theme's plain header (`.<theme> .menu .bar`), whatever tab is open, and its list. */
        fun menu(theme: Theme): ShellColors = of(theme, Tab.LOCATIONS)
    }
}
