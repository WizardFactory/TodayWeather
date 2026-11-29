package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.closeStart
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * PR-4 (#3258, CODEX-3265-6): a deliberate weather interaction releases the banner held for App Open whatever its input:
 * a tab selected without a touch of the activity (keyboard, accessibility or Compose's own click) and a scroll.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class AppOpenInteractionTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    @After fun stop() = scope.cancel()

    @Test fun PR_4_aTabSelectedWithoutATouchIsADeliberateInteraction() {
        val state = AppState().closeStart().copy(places = listOf(Place(false, false, "서울", "서울", "KR", Location(37.56, 126.98))))
        val memory = object : StateAccess {
            override fun current() = state
            override fun change(update: (AppState) -> AppState) = Unit
        }
        val repository = WeatherRepository("https://fixture.invalid", null, HttpGet { _, _ -> error("No request expected") },
            io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        var interactions = 0
        rule.setContent {
            val host = WeatherTabHost(forecastTexts(rule.activity), PhotoLoader(rule.activity), {}, {}, {}, {})
            AppContent(state, emptyMap(), emptySet(), false, session, host, "test", onExit = {}, onInteraction = { interactions++ })
        }
        rule.waitForIdle()
        assertEquals(0, interactions)
        // The accessibility click of the tab (TalkBack, a keyboard's Enter): no touch reaches the activity.
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        assertTrue("the tab change releases the hold", interactions >= 1)
    }

    @Test fun PR_4_aScrollIsADeliberateInteraction() {
        var interactions = 0
        rule.setContent {
            DeliberateInteractions(onInteraction = { interactions++ }) {
                LazyColumn(Modifier.fillMaxSize().testTag("list")) {
                    items(100) { BasicText("row $it", Modifier.height(48.dp)) }
                }
            }
        }
        rule.waitForIdle()
        assertEquals(0, interactions)
        rule.onNodeWithTag("list").performTouchInput { swipeUp() }
        rule.waitForIdle()
        assertTrue("a touch scroll", interactions >= 1)
        val afterSwipe = interactions
        // An accessibility scroll (TalkBack's scroll action, a keyboard page down): no touch at all.
        rule.onNodeWithTag("list").performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 500f) }
        rule.waitForIdle()
        assertTrue("an accessibility scroll", interactions > afterSwipe)
    }
}
