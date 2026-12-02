package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.unit.dp
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import net.wizardfactory.todayweather.AppContent
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.data.AlarmPage
import net.wizardfactory.todayweather.core.data.GeocodeClient
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.LocationAccess
import net.wizardfactory.todayweather.core.data.NotificationAccess
import net.wizardfactory.todayweather.core.data.PlacesPage
import net.wizardfactory.todayweather.core.data.SettingsActions
import net.wizardfactory.todayweather.core.data.StartFlow
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.domain.start.PermissionStatus
import net.wizardfactory.todayweather.core.domain.start.TownSearch
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.notify.PushMessage
import net.wizardfactory.todayweather.search.BundledTowns
import net.wizardfactory.todayweather.ui.alarms.AlarmsHost
import net.wizardfactory.todayweather.ui.alarms.AlarmsTags
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.places.PlacesHost
import net.wizardfactory.todayweather.ui.places.PlacesTags
import net.wizardfactory.todayweather.ui.settings.SettingsPage
import net.wizardfactory.todayweather.ui.settings.SettingsRow
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.start.LocationPopupTags
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Keyboard focus isolation and restoration for overlay pages and the side menu (#3276, CODEX-3271-40)
 * exercised with real key events on API 24 and 34.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [24, 34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class OverlayKeyboardFocusTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val inputs = File(project, "../core-domain/src/test/resources/corpus/inputs")
    private val seoulC = File(inputs, "kma-seoul.json").readText()
    private val geocodeSeoul = File(inputs, "geocode-seoul.json").readText()
    private val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))

    private class Memory(initial: AppState) : StateAccess {
        val flow = MutableStateFlow(initial)
        val state: StateFlow<AppState> = flow
        override fun current() = flow.value
        override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value) }
    }

    private class NoopLocation : LocationAccess {
        override fun enabled() = false
        override fun status() = PermissionStatus.DENIED_ALWAYS
        override suspend fun request() = PermissionStatus.DENIED_ALWAYS
        override suspend fun position(): Location? = null
        override suspend fun requestHighAccuracy() = false
    }

    @After fun stop() = scope.cancel()

    private fun leaveTouchMode() {
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(root, false)
        }
        rule.waitForIdle()
    }

    private fun focusedNode(): SemanticsNode? =
        rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = true)
            .fetchSemanticsNodes().lastOrNull()

    private fun focusedTag(): String? = focusedNode()?.config?.getOrNull(SemanticsProperties.TestTag)

    private fun isInside(containerTag: String): Boolean {
        val focused = focusedNode() ?: return false
        return generateSequence(focused) { it.parent }
            .any { it.config.getOrNull(SemanticsProperties.TestTag) == containerTag }
    }

    private fun selectedTab(): Tab? = Tab.entries.firstOrNull { tab ->
        rule.onNodeWithTag(ShellTags.tab(tab), useUnmergedTree = true)
            .fetchSemanticsNode().config.getOrNull(SemanticsProperties.Selected) == true
    }

    private fun pressTab() {
        rule.onRoot().performKeyInput { pressKey(Key.Tab) }
        rule.waitForIdle()
    }

    private fun pressShiftTab() {
        rule.onRoot().performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Tab) } }
        rule.waitForIdle()
    }

    private fun pressEnter() {
        rule.onRoot().performKeyInput { pressKey(Key.Enter) }
        rule.waitForIdle()
    }

    private fun pressDirection(key: Key) {
        rule.onRoot().performKeyInput { pressKey(key) }
        rule.waitForIdle()
    }

    private fun assertFocusStaysInside(containerTag: String, action: String) {
        val tag = focusedTag()
        assertTrue(
            "$action escaped $containerTag to focused tag=$tag",
            isInside(containerTag),
        )
        assertTrue(
            "$action reached hidden tab/menu button (tag=$tag)",
            tag != ShellTags.MENU_BUTTON && Tab.entries.none { ShellTags.tab(it) == tag } && !(tag?.startsWith("row-") == true),
        )
    }

    private fun setupAppContent(
        startupTab: Tab = Tab.HOURLY,
        withAlarms: Boolean = false,
        notificationsEnabled: Boolean = true,
        messages: Flow<PushMessage>? = null,
        failWeather: () -> Boolean = { false },
    ): WeatherSession {
        val startupPage = when (startupTab) {
            Tab.HOURLY -> "0"
            Tab.DAILY -> "1"
            Tab.LOCATIONS -> "2"
            Tab.AIR -> "3"
        }
        val memory = Memory(
            AppState(
                places = listOf(Place.currentPositionPlaceholder(), seoul),
                placeIndex = 1,
                units = UnitSettings.defaults("KR"),
                settings = Settings(startupPage = startupPage, theme = "light"),
            ),
        )
        val http = HttpGet { url, _ ->
            when {
                "/geocode/" in url -> geocodeSeoul
                failWeather() -> throw HttpStatusException(500)
                else -> seoulC
            }
        }
        val repository = WeatherRepository(
            "https://server.test.invalid",
            null,
            http,
            io = Dispatchers.Unconfined,
            compute = Dispatchers.Unconfined,
        )
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        val settings = SettingsActions(memory, session) {}
        val alarms = if (!withAlarms) null else AlarmsHost { s, openSettings ->
            val notifications = object : NotificationAccess {
                override val available = true
                override fun enabled() = notificationsEnabled
                override suspend fun request() = notificationsEnabled
            }
            AlarmPage(memory, notifications, post = {}, openSettings = openSettings, scope = s)
        }
        rule.setContent {
            val state by memory.state.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val context = LocalContext.current
            val host = WeatherTabHost(
                forecastTexts(context),
                PhotoLoader(context),
                { repository.cached(it) },
                session::previous,
                session::next,
                {},
            )
            val location = NoopLocation()
            val places = PlacesHost(null, { TownSearch(BundledTowns.load(context)) }) { s ->
                PlacesPage(
                    memory,
                    repository,
                    session,
                    StartFlow(memory, repository, GeocodeClient("https://server.test.invalid", http), location, { listOf("ko-KR") }),
                    location,
                    s,
                    removeAlarms = {},
                    openPlace = {},
                )
            }
            AppContent(
                state,
                entries,
                loading,
                retry,
                session,
                host,
                "test",
                onExit = {},
                settings = settings,
                places = places,
                alarms = alarms,
                messages = messages,
                startTab = startupTab,
            )
        }
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
        return session
    }

    private fun seekRetryCloseButton() {
        val closeLabel = rule.activity.getString(R.string.LOC_CLOSE)
        fun isCloseFocused(): Boolean {
            val focused = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = false)
                .fetchSemanticsNodes().lastOrNull() ?: return false
            val text = focused.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }
            return text == closeLabel
        }
        var hops = 0
        while (!isCloseFocused() && hops++ < 6) {
            pressTab()
            assertFocusStaysInside(RETRY_DIALOG, "seek retry close #$hops")
        }
        assertTrue("Retry close button focused", isCloseFocused())
    }

    @Test
    fun openingOverlayWithDailyTabFocusedMovesFocusInBlocksTraversalAndRestoresDailyTab() {
        val rowTaps = mutableListOf<Int>()
        var over by mutableStateOf(false)
        val rows = List(10) { i -> SettingsRow("Setting $i", "v$i") }
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                overlay = {
                    if (over) {
                        SettingsPage(
                            "Settings",
                            rows,
                            radio = false,
                            ShellColors.menu(Theme.LIGHT),
                            onBack = { over = false },
                            onRow = {},
                        )
                    }
                },
            ) {
                TabContent(
                    title = "Hourly",
                    page = {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                            repeat(60) { i ->
                                Text(
                                    "row $i",
                                    Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag("row-$i"),
                                )
                            }
                        }
                    },
                )
            }
        }
        rule.waitForIdle()
        leaveTouchMode()

        // Part A: Daily tab focused before opening overlay; pressing Enter must NOT select Daily.
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.tab(Tab.DAILY), focusedTag())

        over = true
        rule.waitForIdle()
        assertEquals("Focus moved to overlay back control", SettingsTags.BACK, focusedTag())
        assertFocusStaysInside(SettingsTags.PAGE, "open")

        // Immediate Enter hits Settings back (closing overlay) rather than hidden Daily tab.
        pressEnter()
        assertEquals(Tab.HOURLY, selectedTab())
        assertTrue("No background row activated", rowTaps.isEmpty())
        assertEquals("Closing via back restores Daily tab focus", ShellTags.tab(Tab.DAILY), focusedTag())

        // Part B: Open again with Daily focused, traverse Tab/Shift+Tab/Arrows from row 0.
        over = true
        rule.waitForIdle()
        assertEquals(SettingsTags.BACK, focusedTag())

        pressTab()
        assertEquals(SettingsTags.row(0), focusedTag())

        repeat(12) { step ->
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "Shift+Tab #$step")
        }
        repeat(12) { step ->
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "Tab #$step")
        }
        for (dir in listOf(Key.DirectionUp, Key.DirectionDown, Key.DirectionLeft, Key.DirectionRight)) {
            repeat(4) { step ->
                pressDirection(dir)
                assertFocusStaysInside(SettingsTags.PAGE, "$dir #$step")
            }
        }

        // Part C: Move to row 0, press Shift+Tab twice and Enter — must not activate hidden content or tabs.
        rule.onNodeWithTag(SettingsTags.row(0)).requestFocus()
        rule.waitForIdle()
        pressShiftTab()
        assertFocusStaysInside(SettingsTags.PAGE, "Shift+Tab from row-0 #1")
        pressShiftTab()
        assertFocusStaysInside(SettingsTags.PAGE, "Shift+Tab from row-0 #2")
        pressEnter()
        assertEquals(Tab.HOURLY, selectedTab())
        assertTrue("No background row activated after Shift+Tab + Enter", rowTaps.isEmpty())

        // Part D: Close overlay explicitly if still open -> restores Daily tab focus with Hourly selected.
        if (over) {
            over = false
            rule.waitForIdle()
        }
        assertEquals(ShellTags.tab(Tab.DAILY), focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun openingSettingsFromSideMenuInAppContentIsolatesFocusAcrossNestedPagesAndRestoresMenuButton() {
        setupAppContent(Tab.HOURLY)
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.MENU_BUTTON, focusedTag())

        pressEnter()
        assertTrue("Side menu opened", rule.onAllNodesWithTag(ShellTags.MENU).fetchSemanticsNodes().isNotEmpty())
        assertEquals(ShellTags.MENU_BACK, focusedTag())
        assertFocusStaysInside(ShellTags.MENU, "menu open")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(ShellTags.MENU, "menu Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(ShellTags.MENU, "menu Tab #$step")
        }

        var hops = 0
        while (focusedTag() != ShellTags.row(MenuRow.UNITS) && hops++ < 30) {
            pressTab()
            assertFocusStaysInside(ShellTags.MENU, "menu seek units #$hops")
        }
        assertEquals(ShellTags.row(MenuRow.UNITS), focusedTag())

        // Enter on UNITS closes SideMenu and opens Settings (단위설정).
        pressEnter()
        assertTrue("Settings opened", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertEquals(SettingsTags.BACK, focusedTag())
        assertFocusStaysInside(SettingsTags.PAGE, "settings open")

        repeat(10) { step ->
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "settings Shift+Tab #$step")
        }
        repeat(10) { step ->
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "settings Tab #$step")
        }
        repeat(3) { step ->
            pressDirection(Key.DirectionUp)
            assertFocusStaysInside(SettingsTags.PAGE, "settings Up #$step")
        }
        repeat(3) { step ->
            pressDirection(Key.DirectionDown)
            assertFocusStaysInside(SettingsTags.PAGE, "settings Down #$step")
        }

        // Open nested Settings radio page (row 0 = 온도단위).
        hops = 0
        while (focusedTag() != SettingsTags.row(0) && hops++ < 20) {
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "settings seek row-0 #$hops")
        }
        assertEquals(SettingsTags.row(0), focusedTag())
        pressEnter()

        assertEquals("Focus moved into nested radio page", SettingsTags.BACK, focusedTag())
        assertFocusStaysInside(SettingsTags.PAGE, "nested radio open")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "nested Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "nested Tab #$step")
        }

        // Return to back button (if Tab moved away) and press Enter -> back to 단위설정.
        hops = 0
        while (focusedTag() != SettingsTags.BACK && hops++ < 20) {
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "nested seek back #$hops")
        }
        assertEquals(SettingsTags.BACK, focusedTag())
        pressEnter()
        assertTrue("Returned to 단위설정", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertFocusStaysInside(SettingsTags.PAGE, "back to 단위설정")

        hops = 0
        while (focusedTag() != SettingsTags.BACK && hops++ < 20) {
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "settings seek back #$hops")
        }
        assertEquals(SettingsTags.BACK, focusedTag())
        pressEnter()

        assertTrue("Settings closed", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isEmpty())
        assertEquals("Focus restored to MENU_BUTTON opener", ShellTags.MENU_BUTTON, focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun openingSettingsFromAirStandardLinkInAppContentRestoresFocusToThatLink() {
        setupAppContent(Tab.HOURLY)
        leaveTouchMode()

        val openerMatcher = hasText("한국환경공단", substring = true) and
            SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick) and
            hasAnyAncestor(hasTestTag(ForecastTags.PAGE))
        rule.onNode(openerMatcher).performScrollTo().requestFocus()
        rule.waitForIdle()
        rule.onNode(openerMatcher).assertIsFocused()

        pressEnter()
        assertTrue("Settings opened", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertEquals(SettingsTags.BACK, focusedTag())
        assertFocusStaysInside(SettingsTags.PAGE, "from air standard link")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "Tab #$step")
        }

        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()

        assertTrue("Settings closed", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isEmpty())
        rule.onNode(openerMatcher).assertIsFocused()
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun overlayWithNoFocusableChildrenClearsBackgroundFocusAndRestoresOnClose() {
        val rowTaps = mutableListOf<Int>()
        var over by mutableStateOf(false)
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                overlay = {
                    if (over) Box(Modifier.fillMaxSize().background(Color.White).testTag("empty-over"))
                },
            ) {
                TabContent(
                    title = "Hourly",
                    page = {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                            repeat(20) { i ->
                                Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag("row-$i"))
                            }
                        }
                    },
                )
            }
        }
        rule.waitForIdle()
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.tab(Tab.DAILY), focusedTag())

        over = true
        rule.waitForIdle()
        assertNull("Background focus cleared when overlay has no focusable child", focusedNode())

        pressEnter()
        pressTab()
        assertNull("Tab remains un-focused behind empty overlay", focusedNode())
        pressShiftTab()
        assertNull("Shift+Tab remains un-focused behind empty overlay", focusedNode())
        pressEnter()
        assertTrue("No hidden row clicked", rowTaps.isEmpty())
        assertEquals(Tab.HOURLY, selectedTab())

        over = false
        rule.waitForIdle()
        assertEquals(ShellTags.tab(Tab.DAILY), focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun closingOverlayWhenSavedOpenerIsGoneFallsBackToSelectedTab() {
        var over by mutableStateOf(false)
        var showOpener by mutableStateOf(true)
        val rows = List(4) { i -> SettingsRow("Setting $i", "v$i") }
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                overlay = {
                    if (over) {
                        SettingsPage(
                            "Settings",
                            rows,
                            radio = false,
                            ShellColors.menu(Theme.LIGHT),
                            onBack = { over = false },
                            onRow = {},
                        )
                    }
                },
            ) {
                TabContent(
                    title = "Hourly",
                    page = {
                        if (showOpener) {
                            Box(Modifier.fillMaxWidth().height(48.dp).clickable { over = true }.testTag("ephemeral-opener"))
                        }
                    },
                )
            }
        }
        rule.waitForIdle()
        leaveTouchMode()

        rule.onNodeWithTag("ephemeral-opener").requestFocus()
        rule.waitForIdle()
        assertEquals("ephemeral-opener", focusedTag())

        pressEnter()
        assertTrue("Overlay opened", over)
        assertEquals(SettingsTags.BACK, focusedTag())
        assertFocusStaysInside(SettingsTags.PAGE, "open from ephemeral opener")

        showOpener = false
        rule.waitForIdle()
        assertEquals(SettingsTags.BACK, focusedTag())

        pressEnter()
        assertTrue("Overlay closed", !over)
        assertEquals("Falls back to selected tab", ShellTags.tab(Tab.HOURLY), focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun overlayAlreadyOpenWhenEnteringKeyboardModeIsolatesFocusAndFallsBackToSelectedTab() {
        var over by mutableStateOf(true)
        val rows = List(4) { i -> SettingsRow("Setting $i", "v$i") }
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                overlay = {
                    if (over) {
                        SettingsPage(
                            "Settings",
                            rows,
                            radio = false,
                            ShellColors.menu(Theme.LIGHT),
                            onBack = { over = false },
                            onRow = {},
                        )
                    }
                },
            ) {
                TabContent(title = "Hourly")
            }
        }
        rule.waitForIdle()
        leaveTouchMode()
        if (focusedNode() == null) pressTab()
        assertFocusStaysInside(SettingsTags.PAGE, "initial Tab while overlay open")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "Tab #$step")
        }

        var hops = 0
        while (focusedTag() != SettingsTags.BACK && hops++ < 20) {
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "seek back #$hops")
        }
        assertEquals(SettingsTags.BACK, focusedTag())
        pressEnter()
        assertTrue("Overlay closed", !over)
        assertEquals("Falls back to selected tab", ShellTags.tab(Tab.HOURLY), focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun openingAlarmsFromPlacesTabBellRestoresFocusToBellAfterReturn() {
        setupAppContent(Tab.LOCATIONS, withAlarms = true)
        leaveTouchMode()

        rule.onNodeWithTag(PlacesTags.bell(1)).performScrollTo().requestFocus()
        rule.waitForIdle()
        assertEquals(PlacesTags.bell(1), focusedTag())

        pressEnter()
        assertTrue("Alarms opened", rule.onAllNodesWithTag(AlarmsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertEquals(AlarmsTags.BACK, focusedTag())
        assertFocusStaysInside(AlarmsTags.PAGE, "alarms open")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(AlarmsTags.PAGE, "alarms Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(AlarmsTags.PAGE, "alarms Tab #$step")
        }

        var hops = 0
        while (focusedTag() != AlarmsTags.BACK && hops++ < 20) {
            pressShiftTab()
            assertFocusStaysInside(AlarmsTags.PAGE, "alarms seek back #$hops")
        }
        assertEquals(AlarmsTags.BACK, focusedTag())
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()

        assertTrue("Alarms closed", rule.onAllNodesWithTag(AlarmsTags.PAGE).fetchSemanticsNodes().isEmpty())
        assertEquals("Focus restored to bell opener", PlacesTags.bell(1), focusedTag())
        assertEquals(Tab.LOCATIONS, selectedTab())
    }

    @Test
    fun closingSideMenuInTouchModeDoesNotSpuriouslyFocusPlacesSearchInput() {
        setupAppContent(Tab.LOCATIONS)

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        assertTrue("Side menu opened", rule.onAllNodesWithTag(ShellTags.MENU).fetchSemanticsNodes().isNotEmpty())

        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        assertTrue("Side menu closed", rule.onAllNodesWithTag(ShellTags.MENU).fetchSemanticsNodes().isEmpty())

        rule.onNodeWithTag(PlacesTags.INPUT).assertIsNotFocused()
        assertTrue("Search mode did not activate", rule.onAllNodesWithTag(PlacesTags.FIND).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun openingAboutPopupFromSideMenuIsolatesFocusAndRestoresAboutRow() {
        setupAppContent(Tab.HOURLY)
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.MENU_BUTTON, focusedTag())

        pressEnter()
        assertTrue("Side menu opened", rule.onAllNodesWithTag(ShellTags.MENU).fetchSemanticsNodes().isNotEmpty())
        assertEquals(ShellTags.MENU_BACK, focusedTag())

        var hops = 0
        while (focusedTag() != ShellTags.row(MenuRow.ABOUT) && hops++ < 30) {
            pressTab()
            assertFocusStaysInside(ShellTags.MENU, "seek about #$hops")
        }
        assertEquals(ShellTags.row(MenuRow.ABOUT), focusedTag())

        pressEnter()
        assertTrue("About popup opened", rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().isNotEmpty())
        assertEquals(PopupTags.BUTTON, focusedTag())
        assertFocusStaysInside(PopupTags.POPUP, "about open")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(PopupTags.POPUP, "about Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(PopupTags.POPUP, "about Tab #$step")
        }
        for (dir in listOf(Key.DirectionUp, Key.DirectionDown)) {
            repeat(3) { step ->
                pressDirection(dir)
                assertFocusStaysInside(PopupTags.POPUP, "about $dir #$step")
            }
        }

        assertEquals(PopupTags.BUTTON, focusedTag())
        pressEnter()

        assertTrue("About popup closed", rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().isEmpty())
        assertTrue("Side menu stays open", rule.onAllNodesWithTag(ShellTags.MENU).fetchSemanticsNodes().isNotEmpty())
        assertEquals("Focus restored to About row", ShellTags.row(MenuRow.ABOUT), focusedTag())
    }

    @Test
    fun openingAlarmsWithPermissionPopupIsolatesFocusInsidePopupAndRestoresAlarmsOnClose() {
        setupAppContent(Tab.LOCATIONS, withAlarms = true, notificationsEnabled = false)
        leaveTouchMode()

        rule.onNodeWithTag(PlacesTags.bell(1)).performScrollTo().requestFocus()
        rule.waitForIdle()
        assertEquals(PlacesTags.bell(1), focusedTag())

        pressEnter()
        assertTrue("Alarms opened", rule.onAllNodesWithTag(AlarmsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertTrue("Permission popup opened", rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().isNotEmpty())
        assertEquals(PopupTags.BUTTON, focusedTag())
        assertFocusStaysInside(PopupTags.POPUP, "alarm permission popup open")

        repeat(6) { step ->
            pressShiftTab()
            assertFocusStaysInside(PopupTags.POPUP, "alarm permission Shift+Tab #$step")
        }
        repeat(6) { step ->
            pressTab()
            assertFocusStaysInside(PopupTags.POPUP, "alarm permission Tab #$step")
        }
        for (dir in listOf(Key.DirectionUp, Key.DirectionDown)) {
            repeat(3) { step ->
                pressDirection(dir)
                assertFocusStaysInside(PopupTags.POPUP, "alarm permission $dir #$step")
            }
        }

        // First button is Close; bring focus back to it if moved to Settings button.
        pressShiftTab()
        assertFocusStaysInside(PopupTags.POPUP, "seek alarm permission button")
        pressEnter()

        assertTrue("Permission popup closed", rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().isEmpty())
        assertTrue("Alarms stays open", rule.onAllNodesWithTag(AlarmsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertEquals("Alarms back holds focus after popup closes", AlarmsTags.BACK, focusedTag())

        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()

        assertTrue("Alarms closed", rule.onAllNodesWithTag(AlarmsTags.PAGE).fetchSemanticsNodes().isEmpty())
        assertEquals("Focus restored to Places bell opener", PlacesTags.bell(1), focusedTag())
        assertEquals(Tab.LOCATIONS, selectedTab())
    }

    @Test
    fun returningFromNestedSettingsRadioPageRestoresOpeningUnitRow() {
        setupAppContent(Tab.HOURLY)
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        pressEnter()
        assertEquals(ShellTags.MENU_BACK, focusedTag())

        var hops = 0
        while (focusedTag() != ShellTags.row(MenuRow.UNITS) && hops++ < 30) {
            pressTab()
            assertFocusStaysInside(ShellTags.MENU, "menu seek units #$hops")
        }
        assertEquals(ShellTags.row(MenuRow.UNITS), focusedTag())
        pressEnter()
        assertEquals(SettingsTags.BACK, focusedTag())

        hops = 0
        while (focusedTag() != SettingsTags.row(2) && hops++ < 20) {
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "settings seek row-2 #$hops")
        }
        assertEquals(SettingsTags.row(2), focusedTag())
        pressEnter()

        assertEquals("Nested radio page moves focus to back button", SettingsTags.BACK, focusedTag())
        assertFocusStaysInside(SettingsTags.PAGE, "nested radio open")

        repeat(4) { step ->
            pressTab()
            assertFocusStaysInside(SettingsTags.PAGE, "nested Tab #$step")
        }
        hops = 0
        while (focusedTag() != SettingsTags.BACK && hops++ < 20) {
            pressShiftTab()
            assertFocusStaysInside(SettingsTags.PAGE, "nested seek back #$hops")
        }
        assertEquals(SettingsTags.BACK, focusedTag())
        pressEnter()

        assertTrue("Returned to 단위설정", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isNotEmpty())
        assertEquals("Focus restored to opening unit row", SettingsTags.row(2), focusedTag())

        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()

        assertTrue("Settings closed", rule.onAllNodesWithTag(SettingsTags.PAGE).fetchSemanticsNodes().isEmpty())
        assertEquals("Focus restored to MENU_BUTTON", ShellTags.MENU_BUTTON, focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())
    }

    @Test
    fun firstFrameEnterAfterOpeningOverlayDoesNotActivateHiddenTab() {
        val rowTaps = mutableListOf<Int>()
        var over by mutableStateOf(false)
        val rows = List(6) { i -> SettingsRow("Setting $i", "v$i") }
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                overlay = {
                    if (over) {
                        SettingsPage(
                            "Settings",
                            rows,
                            radio = false,
                            ShellColors.menu(Theme.LIGHT),
                            onBack = { over = false },
                            onRow = {},
                        )
                    }
                },
            ) {
                TabContent(
                    title = "Hourly",
                    page = {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                            repeat(60) { i ->
                                Text(
                                    "row $i",
                                    Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag("row-$i"),
                                )
                            }
                        }
                    },
                )
            }
        }
        rule.waitForIdle()
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.tab(Tab.DAILY), focusedTag())
        assertEquals(Tab.HOURLY, selectedTab())

        rule.mainClock.autoAdvance = false
        try {
            over = true
            rule.mainClock.advanceTimeByFrame()
            rule.onRoot().performKeyInput { pressKey(Key.Enter) }
            rule.mainClock.advanceTimeByFrame()
        } finally {
            rule.mainClock.autoAdvance = true
        }
        rule.waitForIdle()

        assertEquals("First-frame Enter must not select hidden Daily tab", Tab.HOURLY, selectedTab())
        assertTrue("First-frame Enter must not activate background row", rowTaps.isEmpty())
        if (over) {
            assertEquals(SettingsTags.BACK, focusedTag())
            over = false
            rule.waitForIdle()
        }
        assertEquals(ShellTags.tab(Tab.DAILY), focusedTag())
    }

    @Test
    fun foregroundPushArrivingBehindRetryDialogKeepsFocusAndEnterOnRetryDialog() {
        val messages = MutableSharedFlow<PushMessage>(extraBufferCapacity = 4)
        var failWeather = false
        val session = setupAppContent(Tab.HOURLY, messages = messages, failWeather = { failWeather })
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.MENU_BUTTON, focusedTag())

        failWeather = true
        session.reload(WeatherSession.Sender.TAB)
        rule.waitForIdle()
        assertTrue("RetryDialog opened", rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isNotEmpty())
        assertFocusStaysInside(RETRY_DIALOG, "retry open")

        assertTrue(messages.tryEmit(PushMessage("Push Title", "Push Body", emptyMap(), "msg-1", foreground = true)))
        rule.waitForIdle()
        assertEquals("Both popups mounted", 2, rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().size)
        assertTrue("RetryDialog still present", rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isNotEmpty())
        assertTrue("Push popup present behind retry", rule.onAllNodes(hasText("Push Body", substring = true)).fetchSemanticsNodes().isNotEmpty())

        assertFocusStaysInside(RETRY_DIALOG, "after push behind retry")

        repeat(4) { step ->
            pressTab()
            assertFocusStaysInside(RETRY_DIALOG, "retry Tab #$step")
        }
        repeat(4) { step ->
            pressShiftTab()
            assertFocusStaysInside(RETRY_DIALOG, "retry Shift+Tab #$step")
        }
        repeat(2) { step ->
            pressDirection(Key.DirectionUp)
            assertFocusStaysInside(RETRY_DIALOG, "retry Up #$step")
        }
        repeat(2) { step ->
            pressDirection(Key.DirectionDown)
            assertFocusStaysInside(RETRY_DIALOG, "retry Down #$step")
        }

        seekRetryCloseButton()
        pressEnter()

        assertTrue("RetryDialog closed by Enter", rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isEmpty())
        assertEquals("Push popup remains open", 1, rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().size)
        assertEquals(PopupTags.BUTTON, focusedTag())
        assertFocusStaysInside(PopupTags.POPUP, "push revealed after retry closes")

        pressEnter()
        assertTrue("All popups closed", rule.onAllNodesWithTag(PopupTags.POPUP).fetchSemanticsNodes().isEmpty())
        assertEquals("Focus restored to opener", ShellTags.MENU_BUTTON, focusedTag())
    }

    @Test
    fun closingCoveringModalRestoresPreviouslyFocusedControlInUnderlyingModal() {
        var failWeather = false
        val session = setupAppContent(Tab.HOURLY, failWeather = { failWeather })
        leaveTouchMode()

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).requestFocus()
        rule.waitForIdle()
        assertEquals(ShellTags.MENU_BUTTON, focusedTag())

        session.openStartPopup()
        rule.waitForIdle()
        assertTrue("StartChoicePopup opened", rule.onAllNodesWithTag(LocationPopupTags.START_CHOICE).fetchSemanticsNodes().isNotEmpty())
        assertEquals(LocationPopupTags.startChoice(false), focusedTag())

        pressTab()
        assertEquals("Second choice focused", LocationPopupTags.startChoice(true), focusedTag())

        failWeather = true
        session.reload(WeatherSession.Sender.TAB)
        rule.waitForIdle()
        assertTrue("StartChoicePopup still mounted", rule.onAllNodesWithTag(LocationPopupTags.START_CHOICE).fetchSemanticsNodes().isNotEmpty())
        assertTrue("RetryDialog opened on top", rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isNotEmpty())
        assertFocusStaysInside(RETRY_DIALOG, "retry over start choice")

        repeat(4) { step ->
            pressTab()
            assertFocusStaysInside(RETRY_DIALOG, "retry Tab #$step")
        }
        repeat(4) { step ->
            pressShiftTab()
            assertFocusStaysInside(RETRY_DIALOG, "retry Shift+Tab #$step")
        }

        seekRetryCloseButton()
        pressEnter()

        assertTrue("RetryDialog closed", rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isEmpty())
        assertTrue("StartChoicePopup stays open", rule.onAllNodesWithTag(LocationPopupTags.START_CHOICE).fetchSemanticsNodes().isNotEmpty())
        assertEquals("Focus restored to second choice", LocationPopupTags.startChoice(true), focusedTag())

        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        assertTrue("StartChoicePopup closed", rule.onAllNodesWithTag(LocationPopupTags.START_CHOICE).fetchSemanticsNodes().isEmpty())
        assertEquals(Tab.LOCATIONS, selectedTab())
        assertEquals("Focus falls back to Locations tab after StartChoicePopup back", ShellTags.tab(Tab.LOCATIONS), focusedTag())
    }
}
