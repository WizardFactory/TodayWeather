package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.espresso.Espresso
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import net.wizardfactory.todayweather.core.data.*
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.*
import net.wizardfactory.todayweather.ui.forecast.*
import net.wizardfactory.todayweather.ui.shell.*
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * O03 and O15 over a shown banner (#3259, spec BA-6): a dialog hides the banner at once and releases its strip at the
 * stable moment after the tap, so the popup's backdrop covers the whole window and no banner stays tappable beside a
 * modal. (Until #3259 the banner stayed under the WebView's area, outside the backdrop, as the AdMob plugin drew it.)
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class PopupBoundsTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val banner = TestBanner()
    @After fun stop() = scope.cancel()

    private fun checkTheDialogHidesTheBanner() {
        assertEquals("hidden at once", 0, rule.onAllNodesWithTag(ShellTags.BANNER).fetchSemanticsNodes().size)
        assertEquals("covered", true, banner.covered)
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
        assertNull("the strip is released", banner.reserved)
        rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).assertCountEquals(0)
        val window = rule.onRoot().fetchSemanticsNode().boundsInRoot
        val popup = rule.onNodeWithTag(PopupTags.POPUP).getUnclippedBoundsInRoot()
        assertEquals("popup centered in the window", window.bottom / rule.density.density / 2f, (popup.top.value + popup.bottom.value) / 2f, 0.5f)
        assertEquals(0, banner.clicks)
    }

    private fun checkTheBannerShows() {
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.BANNER).assertExists()
    }

    @Test fun BA_6_theExitQuestionHidesTheBanner() {
        rule.setContent {
            TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "test"), {}, {}, {}, banner = banner.host())
        }
        checkTheBannerShows()
        Espresso.pressBackUnconditionally()
        rule.onNodeWithTag(PopupTags.POPUP).assertExists()
        checkTheDialogHidesTheBanner()
        Espresso.pressBackUnconditionally()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        checkTheBannerShows()
    }

    @Test fun BA_6_theRetryDialogHidesTheBanner() {
        val state = AppState().closeStart()
        val memory = object : StateAccess {
            override fun current() = state
            override fun change(update: (AppState) -> AppState) = Unit
        }
        val repository = WeatherRepository("https://fixture.invalid", null, HttpGet { _, _ -> error("No request expected") }, io = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        rule.setContent {
            val host = WeatherTabHost(forecastTexts(rule.activity), PhotoLoader(rule.activity), {}, {}, {}, {})
            AppContent(state, emptyMap(), emptySet(), true, session, host, "test", onExit = {}, banner = banner.host())
        }
        rule.waitForIdle()
        rule.onNodeWithTag(RETRY_DIALOG).assertExists()
        checkTheDialogHidesTheBanner()
    }
}
