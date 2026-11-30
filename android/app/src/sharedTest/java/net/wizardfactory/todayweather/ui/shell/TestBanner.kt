package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color

/**
 * A stand-in for the app's banner (TwAds with its AdMob view) in shell tests (#3259): it wants a strip while [wanted],
 * fills it once [loaded] (a failed load is `wanted = false`, as TwAds stops wanting the strip), and shows a magenta box
 * that counts its [clicks] in the reserved strip that nothing covers, as TwAds decides. It records what the shell last
 * [place]d: the width that fits (BA-7), the reserved width and whether something covers it (BA-6).
 */
class TestBanner(wanted: Boolean = true, loaded: Boolean = true, private val heightDp: Int = 50) {
    var wanted by mutableStateOf(wanted)
    var loaded by mutableStateOf(loaded)
    var slot by mutableStateOf<Int?>(null)
        private set
    var reserved by mutableStateOf<Int?>(null)
        private set
    var covered by mutableStateOf(false)
        private set
    var clicks by mutableIntStateOf(0)
        private set

    /** TwAds's `shown`: loaded, wanted, in a reserved strip the window still has a slot for, uncovered. */
    val shown: Boolean get() = wanted && loaded && reserved != null && reserved == slot && !covered

    /** The host to pass to the shell; call it in composition so the shell follows these states. */
    fun host(content: @Composable () -> Unit = { Box(Modifier.fillMaxSize().background(Color.Magenta).clickable { clicks++ }) }) =
        ShellBanner(wanted, shown, heightDp = { heightDp }, place = { s, r, c -> slot = s; reserved = r; covered = c }, content = content)
}
