package net.wizardfactory.todayweather.ui.shell

import android.view.View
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
import androidx.compose.ui.viewinterop.AndroidView
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
import net.wizardfactory.todayweather.core.domain.shell.Strip

/**
 * A stand-in for the app's banner (TwAds with its AdMob view) in shell tests (#3259, #3270): it wants a strip while
 * [wanted], fills it once [loaded] (a failed load is `wanted = false`, as TwAds stops wanting the strip), and shows a
 * magenta box that counts its [clicks] in the reserved strip that nothing covers, as TwAds decides ([view]: a clickable
 * Android `View` instead, as the AdView is). Its adaptive height for a width is [heightDp], which a test changes as the
 * Ads SDK's answer changes with the window. It records what the shell last [place]d: the strip that fits (BA-7), the
 * strip laid out and whether something covers it (BA-6); [onReserved] runs, synchronously, each time the shell reports a
 * laid-out strip, where TwAds would request the banner.
 */
class TestBanner(wanted: Boolean = true, loaded: Boolean = true, heightDp: Int = 50, private val view: Boolean = false) : FullScreenPresentation {
    var wanted by mutableStateOf(wanted)
    var loaded by mutableStateOf(loaded)
    var heightDp by mutableIntStateOf(heightDp)
    /** TwAds's hold for a full-screen App Open ad (PR-4), from its presentation to the next interaction: the view hides. */
    var held by mutableStateOf(false)
    /**
     * A full-screen ad is presented over the app (between its show and dismiss callbacks); a change is delivered to the
     * shell's listener at once, as TwAds delivers it.
     */
    var presented: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            listener?.let { if (value) it.presentationStarted() else it.presentationEnded() }
        }
    private var listener: FullScreenPresentation.Listener? = null
    override val presenting: Boolean get() = presented
    override fun addListener(listener: FullScreenPresentation.Listener) {
        this.listener = listener
    }
    override fun removeListener(listener: FullScreenPresentation.Listener) {
        if (this.listener === listener) this.listener = null
    }
    var slotStrip by mutableStateOf<Strip?>(null)
        private set
    var reservedStrip by mutableStateOf<Strip?>(null)
        private set
    var covered by mutableStateOf(false)
        private set
    var clicks by mutableIntStateOf(0)
        private set
    var onReserved: (Strip) -> Unit = {}

    /** The width that fits (null: omitted, BA-7). */
    val slot: Int? get() = slotStrip?.widthDp

    /** The laid-out strip's width (null: none). */
    val reserved: Int? get() = reservedStrip?.widthDp

    /** TwAds's `shown`: loaded, wanted, in a laid-out strip the window still has a slot for, uncovered and not held. */
    val shown: Boolean get() = wanted && loaded && reservedStrip != null && reservedStrip == slotStrip && !covered && !held

    /** The host to pass to the shell; call it in composition so the shell follows these states. */
    fun host(content: @Composable () -> Unit = { defaultContent() }) =
        ShellBanner(wanted, shown, heightDp = { heightDp }, place = { s, r, c ->
            val before = reservedStrip
            slotStrip = s
            reservedStrip = r
            covered = c
            if (r != null && r != before) onReserved(r)
        }, presentation = this, content = content)

    @Composable
    private fun defaultContent() {
        if (view) {
            AndroidView(factory = { View(it).apply { setBackgroundColor(android.graphics.Color.MAGENTA); setOnClickListener { clicks++ } } },
                modifier = Modifier.fillMaxSize())
        } else {
            Box(Modifier.fillMaxSize().background(Color.Magenta).clickable { clicks++ })
        }
    }
}
