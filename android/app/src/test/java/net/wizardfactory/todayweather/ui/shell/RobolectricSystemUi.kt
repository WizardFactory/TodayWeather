package net.wizardfactory.todayweather.ui.shell

/**
 * Robolectric's emulated system bars of the default display (`org.robolectric.shadows.SystemUi`, package-private in
 * Robolectric 4.17, reached by reflection): the window manager lays out every window and reports its insets with them, as
 * a device does, so a new window gets its bars only from the framework (#3297). Without it Robolectric has no bars, and
 * the shell tests dispatch stand-in insets to the content view, which a recreated activity does not get.
 *
 * [keep] records the behaviors in effect; [restore] puts them back, as the emulation is global to the test's sandbox.
 */
class RobolectricSystemUi private constructor(private val status: Any, private val navigation: Any) {
    /** Sets the bars by the names of Robolectric's behavior constants. */
    fun set(status: String, navigation: String) = apply(constant(status), constant(navigation))

    fun restore() = apply(status, navigation)

    private fun apply(status: Any, navigation: Any) {
        CLASS.getMethod("setBehavior", Class.forName("$NAME\$StatusBarBehavior"), Class.forName("$NAME\$NavigationBarBehavior"))
            .apply { isAccessible = true }.invoke(ui(), status, navigation)
    }

    companion object {
        const val STANDARD_STATUS_BAR = "STANDARD_STATUS_BAR"
        const val THREE_BUTTON_NAVIGATION = "THREE_BUTTON_NAVIGATION"
        const val GESTURAL_NAVIGATION = "GESTURAL_NAVIGATION"

        private const val NAME = "org.robolectric.shadows.SystemUi"
        private val CLASS: Class<*> get() = Class.forName(NAME)

        private fun ui(): Any = CLASS.getMethod("systemUiForDefaultDisplay").apply { isAccessible = true }.invoke(null)!!

        private fun constant(name: String): Any = CLASS.getDeclaredField(name).apply { isAccessible = true }.get(null)!!

        private fun behavior(getter: String): Any = CLASS.getMethod(getter).apply { isAccessible = true }.invoke(ui())!!

        fun keep() = RobolectricSystemUi(behavior("getStatusBarBehavior"), behavior("getNavigationBarBehavior"))
    }
}
