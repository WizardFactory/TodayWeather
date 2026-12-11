package net.wizardfactory.todayweather

import android.graphics.Bitmap
import android.os.SystemClock
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.assertIsSelected
import androidx.test.runner.lifecycle.ActivityLifecycleCallback
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.launch
import net.wizardfactory.todayweather.analytics.ConsentStore
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.air.AirTags
import net.wizardfactory.todayweather.ui.places.PlacesTags
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.PopupTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.rules.RuleChain
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The debug build's ads and analytics on an emulator (#2894 AC2), run by tools/emulator/run-ads-check.sh, which reads
 * the Analytics debug log around each run. The script passes `analyticsRegion` `DE`, an opt-in region (analytics
 * default-on, 2026-11-24), so usage analytics starts off on any emulator:
 * - `ads` `online` with `adFormats` `banner`: the consent flow starts the Ads SDK, Google's anchored test banner shows
 *   directly above the menu (#3270), and repeated Hourly <-> Daily switches after reading past the chart navigate at once with no native
 *   card and no interstitial (#3262; the script also finds no native or interstitial request in the SDK's log); usage
 *   analytics stays off (the script finds no logged event);
 * - `ads` `optin`, offline: 이용 통계, 동의, then two tabs, so the log shows events and the check above cannot pass
 *   vacuously (nothing is uploaded; the app is removed before the network returns).
 * Each state is captured to the app's files (ads/).
 */
@RunWith(AndroidJUnit4::class)
class AdsDeviceTest {
    val rule = createAndroidComposeRule<MainActivity>()

    // Past the start page without a place: the weather pages ask how to start (O02), and the tests go on from Locations.
    // `-e theme dark` (#3270 captures): the saved theme the app opens with.
    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule { state ->
        TestRunner.args.getString("theme")?.let { state.copy(settings = state.settings.copy(theme = it)) } ?: state
    }).around(rule)

    private val app get() = rule.activity.application as TestTodayWeatherApp

    /**
     * #3262 (spec S2): the redesigned build has no native card and no forecast interstitial. With the retired keys on in
     * the fixed Remote Config (`FixedRemoteConfig`: `tw_native_enabled` and `tw_interstitial_enabled` true,
     * `tw_interstitial_chance` 100), reading past each chart and switching Hourly <-> Daily repeatedly selects the tab
     * at once, no other activity (the SDK's `AdActivity`) covers the app and no native card appears, while the anchored
     * test banner shows directly above the menu. `run-ads-check.sh` reads the SDK's log of this run for native or interstitial
     * requests.
     */
    @Test
    fun hourlyDailySwitchesRequestNoNativeOrInterstitialAdWhileTheBannerShowsAndAnalyticsStaysOff() {
        assumeTrue("needs -e ads online -e adFormats banner", TestRunner.args.getString("ads") == "online" &&
            TestRunner.args.getString("adFormats") == "banner")
        val others = java.util.Collections.synchronizedList(mutableListOf<String>())
        val monitor = ActivityLifecycleCallback { activity, stage ->
            if (stage == Stage.RESUMED && activity !is MainActivity) others += activity.javaClass.name
        }
        ActivityLifecycleMonitorRegistry.getInstance().addLifecycleCallback(monitor)
        try {
            rule.closeStartChoice()
            ScreenFitWalk(rule).seed()
            select(Tab.HOURLY)
            rule.waitUntil(120_000) { rule.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
            assertTheAdFitsTheStrip("Hourly")
            capture("retired-hourly-banner")
            var tab = Tab.HOURLY
            repeat(SWITCHES) { i ->
                // A deliberate read beyond the chart: the retired interstitial's qualified reading break.
                rule.onNodeWithTag(ShellTags.page(tab)).performTouchInput { swipeUp() }
                rule.waitForIdle()
                Thread.sleep(1_000)
                tab = if (tab == Tab.HOURLY) Tab.DAILY else Tab.HOURLY
                rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
                rule.waitForIdle()
                rule.onNodeWithTag(ShellTags.tab(tab)).assertIsSelected()
                rule.onNodeWithTag(ShellTags.page(tab)).assertIsDisplayed()
                assertFalse("switch $i: no native card", hasCard())
                assertEquals("switch $i: nothing covers the app", emptyList<String>(), others.toList())
                if (i == 0) capture("retired-daily-direct")
            }
            Thread.sleep(5_000)
            assertEquals("no ad activity after the switches", emptyList<String>(), others.toList())
            rule.onNodeWithTag(ShellTags.BANNER).assertIsDisplayed()
            assertFalse(app.analytics.choice.value)
            capture("retired-${tab.name.lowercase()}-after-switches")
            val fields = BuildConfig::class.java.declaredFields.map { it.name }
            assertFalse("no native unit in the build", "NATIVE_AD_UNIT" in fields)
            assertFalse("no interstitial unit in the build", "INTERSTITIAL_AD_UNIT" in fields)
        } finally {
            ActivityLifecycleMonitorRegistry.getInstance().removeLifecycleCallback(monitor)
        }
    }

    @Test
    fun noFillShowsEachPageWithoutAdSpace() {
        assumeTrue("needs an offline emulator and -e ads nofill", TestRunner.args.getString("ads") == "nofill")
        rule.closeStartChoice()
        ScreenFitWalk(rule).seed()
        for (tab in listOf(Tab.DAILY, Tab.HOURLY, Tab.AIR, Tab.LOCATIONS)) {
            select(tab)
            val content = when (tab) {
                Tab.DAILY, Tab.HOURLY -> ForecastTags.block(2)
                Tab.AIR -> AirTags.INFO
                Tab.LOCATIONS -> PlacesTags.row(0)
            }
            rule.onNodeWithTag(content).performScrollTo().assertIsDisplayed()
            rule.onNodeWithTag(ShellTags.BANNER).assertDoesNotExist()
            assertFalse(app.analytics.choice.value)
            capture("${tab.name.lowercase()}-no-fill")
        }
    }

    /**
     * #3211, #3259, #3270: with `-e adFormats banner` the anchored test banner sits directly above the tab bar on each tab;
     * with `-e adFormats off` (`tw_banner_enabled` false) it does not appear. Each weather tab is also scrolled to its end,
     * where its last block lies above the bottom stack, and Saved Places' search with the keyboard up hides the banner.
     * The whole screen is captured at each state, prefixed by `-e theme` when given.
     */
    @Test
    fun theRemoteSwitchesSelectTheAnchoredBanner() {
        val formats = TestRunner.args.getString("adFormats")
        assumeTrue("needs -e ads online -e adFormats banner|off", TestRunner.args.getString("ads") == "online" && formats in setOf("banner", "off"))
        assertEquals("debug builds request Google's adaptive banner test unit", "ca-app-pub-3940256099942544/9214589741", BuildConfig.BANNER_AD_UNIT)
        rule.closeStartChoice()
        ScreenFitWalk(rule).seed()
        for (tab in listOf(Tab.HOURLY, Tab.DAILY, Tab.AIR, Tab.LOCATIONS)) {
            select(tab)
            if (formats == "banner") {
                rule.waitUntil(120_000) { rule.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
                val banner = rule.onNodeWithTag(ShellTags.BANNER).getBoundsInRoot()
                val menu = rule.onNodeWithTag(ShellTags.TAB_MENU).getBoundsInRoot()
                val strip = rule.onNodeWithTag(ShellTags.BANNER_STRIP).getBoundsInRoot()
                // #3270, #3392, #3395: directly above the tab bar, 4 dp of gap, at the bar's width (spec BA-1, BA-2).
                assertTrue("the banner sits 4 dp above the menu ($banner, menu $menu)", kotlin.math.abs((menu.top - banner.bottom - 4.dp).value) <= 0.6f)
                assertTrue("at the menu's width ($banner, menu $menu)", kotlin.math.abs((menu.left - banner.left).value) <= 1f &&
                    kotlin.math.abs((menu.right - banner.right).value) <= 1f)
                assertTrue("its strip runs from its top to the menu", kotlin.math.abs((banner.top - strip.top).value) <= 0.6f &&
                    kotlin.math.abs((strip.bottom - menu.top).value) <= 0.6f)
                assertTheAdFitsTheStrip(tab.name)
                capture("${tab.name.lowercase()}-banner")
            } else {
                Thread.sleep(10_000)
                rule.onNodeWithTag(ShellTags.BANNER).assertDoesNotExist()
            }
            val content = when (tab) {
                Tab.DAILY, Tab.HOURLY -> ForecastTags.block(2)
                Tab.AIR -> AirTags.INFO
                Tab.LOCATIONS -> PlacesTags.row(0)
            }
            rule.onNodeWithTag(content).performScrollTo()
            Thread.sleep(3_000)
            assertFalse("no native card (retired, #3262)", hasCard())
            capture("${tab.name.lowercase()}-$formats")
            // Scrolled to the end: the page's last block ends above the stack (the strip's top, else the menu block's).
            val page = when (tab) {
                Tab.DAILY, Tab.HOURLY -> ForecastTags.PAGE
                Tab.AIR -> AirTags.PAGE
                Tab.LOCATIONS -> null
            }
            if (page != null) {
                rule.onNodeWithTag(page).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
                rule.waitForIdle()
                Thread.sleep(1_500)
                val top = rule.onAllNodes(hasTestTag(ShellTags.BANNER_STRIP)).fetchSemanticsNodes().firstOrNull()?.boundsInRoot?.top
                    ?: rule.onNodeWithTag(ShellTags.BOTTOM_MENU).fetchSemanticsNode().boundsInRoot.top
                val last = (12 downTo 0).map { if (tab == Tab.AIR) AirTags.block(it) else ForecastTags.block(it) }
                    .first { rule.onAllNodes(hasTestTag(it)).fetchSemanticsNodes().isNotEmpty() }
                val bottom = rule.onNodeWithTag(last).fetchSemanticsNode().let { it.positionInRoot.y + it.size.height }
                assertTrue("$tab: the last block ends at $bottom, above the stack's top $top", bottom <= top + 1f)
                capture("${tab.name.lowercase()}-$formats-end")
            }
        }
        // A settings page over the tabs (S03, units) covers the menu: no banner and no strip on it (BA-6, AK 2026-12-08,
        // #3383); back on the tab the loaded banner shows again with no input.
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.row(MenuRow.UNITS)).performScrollTo().performClick()
        rule.waitForIdle()
        Thread.sleep(3_000)
        // The units page shows, not the menu left open (CODEX-3386-4): the menu would hide the banner too.
        rule.onNodeWithTag(SettingsTags.PAGE).assertIsDisplayed()
        rule.onNodeWithTag(ShellTags.MENU).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.BANNER).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.BANNER_STRIP).assertDoesNotExist()
        capture("settings-$formats")
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        if (formats == "banner") {
            rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isNotEmpty() }
            Thread.sleep(1_500)
            capture("after-settings-$formats")
        }
        if (rule.onAllNodes(hasTestTag(PlacesTags.INPUT)).fetchSemanticsNodes().isEmpty()) {
            rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
            rule.waitForIdle()
        }
        // Saved Places' search with the keyboard up: the banner hides; the field and results lie above the keyboard.
        rule.onNodeWithTag(PlacesTags.INPUT).performClick()
        rule.onNodeWithTag(PlacesTags.INPUT).performTextInput("부산")
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(PlacesTags.town(0))).fetchSemanticsNodes().isNotEmpty() }
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(ShellTags.BANNER)).fetchSemanticsNodes().isEmpty() }
        Thread.sleep(1_500)
        capture("locations-$formats-keyboard")
    }

    /** The retired native card's tag (`admob-native-card` until #3262): no node may carry it. */
    private fun hasCard() = rule.onAllNodes(hasTestTag("admob-native-card")).fetchSemanticsNodes().isNotEmpty()

    private fun select(tab: Tab) {
        rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
        rule.waitUntil(30_000) { app.weather.loading.value.isEmpty() }
        rule.waitForIdle()
        if (rule.onAllNodes(hasTestTag(RETRY_DIALOG)).fetchSemanticsNodes().isNotEmpty()) {
            rule.onNode(hasText(rule.activity.getString(R.string.LOC_CLOSE)) and hasAnyAncestor(hasTestTag(RETRY_DIALOG))).performClick()
        }
    }

    @Test
    fun anOptInStartsCollection() {
        assumeTrue("needs -e ads optin", TestRunner.args.getString("ads") == "optin")
        rule.closeStartChoice()
        ScreenFitWalk(rule).seed()
        rule.waitUntil(30_000) { app.appState.current() != null }
        assertFalse(app.analytics.choice.value)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.row(MenuRow.ANALYTICS)).performScrollTo().performClick()
        rule.waitForIdle()
        capture("analytics-popup")
        rule.onNode(hasText(rule.activity.getString(R.string.analytics_consent_allow)) and hasAnyAncestor(hasTestTag(PopupTags.POPUP)), useUnmergedTree = true)
            .performClick()
        rule.waitUntil(5_000) { app.analytics.collecting.value }
        rule.waitForIdle()
        assertTrue(app.analytics.choice.value)
        assertTrue(app.analytics.collecting.value)
        rule.activity.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        for (tab in listOf(Tab.DAILY, Tab.AIR, Tab.HOURLY)) {
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.waitForIdle()
            Thread.sleep(1_000)
        }
        capture("opted-in")
        Thread.sleep(3_000)
    }

    @Test
    fun aWithdrawalShowsProgressWhileTheWriterIsBusy() {
        assumeTrue("needs -e ads withdrawal", TestRunner.args.getString("ads") == "withdrawal")
        rule.closeStartChoice()
        ScreenFitWalk(rule).seed()
        rule.waitUntil(30_000) { app.appState.current() != null }
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.runOnIdle {
            val window = rule.activity.window
            WindowCompat.getInsetsController(window, window.decorView).hide(WindowInsetsCompat.Type.ime())
        }
        val analyticsRow = rule.onNodeWithTag(ShellTags.row(MenuRow.ANALYTICS))
        analyticsRow.performScrollTo().performClick()
        fun popupButton(text: Int) = rule.onNode(
            hasText(rule.activity.getString(text)) and hasAnyAncestor(hasTestTag(PopupTags.POPUP)),
            useUnmergedTree = true,
        )
        popupButton(R.string.analytics_consent_allow).performClick()
        rule.waitUntil(5_000) { app.analytics.collecting.value }

        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val blocker = app.appScope.launch(app.analyticsWriter) {
            entered.countDown()
            release.await(20, TimeUnit.SECONDS)
        }
        assertTrue("the background writer must be held", entered.await(5, TimeUnit.SECONDS))
        try {
            analyticsRow.performClick()
            popupButton(R.string.analytics_consent_deny).performClick()
            rule.waitForIdle()
            assertFalse(app.analytics.collecting.value)
            assertEquals("true", ConsentStore(app).storedChoice())
            rule.onNode(
                SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo) and
                    hasAnyAncestor(hasTestTag(PopupTags.POPUP)),
                useUnmergedTree = true,
            ).assertIsDisplayed()
            capture("analytics-withdrawal-pending")
        } finally {
            release.countDown()
            blocker.cancel()
        }
        rule.waitUntil(5_000) { !app.analyticsChoices.savingWithdrawal.value }
        rule.waitForIdle()
        assertEquals(null, app.analyticsChoices.saveFailure.value)
        rule.onNodeWithTag(PopupTags.POPUP).assertDoesNotExist()
        assertEquals("false", ConsentStore(app).storedChoice())
        assertFalse(app.analytics.collecting.value)
        capture("analytics-withdrawal-saved")
    }

    @Test
    fun aSavedWithdrawalRemainsOffInANewProcess() {
        assumeTrue("needs -e ads withdrawal-restart after the withdrawal test", TestRunner.args.getString("ads") == "withdrawal-restart")
        assertEquals("false", ConsentStore(app).storedChoice())
        assertFalse(app.analytics.choice.value)
        assertFalse(app.analytics.collecting.value)
    }

    private companion object {
        /** Hourly <-> Daily switches, each after a read past the chart. */
        const val SWITCHES = 12
    }

    /**
     * CODEX-3393-1: the loaded ad, in pixels: the AdView fills the strip, and the ad inside it is the request's width at the
     * Ads SDK's own conversion (`AdSize.getWidthInPixels`), no wider than the strip, with one dp more wider than the strip;
     * the SDK centers it in the AdView (BaseAdView.onLayout), the odd pixel of what is left on the right.
     */
    private fun assertTheAdFitsTheStrip(state: String) {
        rule.waitUntil(60_000) {
            var laidOut = false
            rule.runOnUiThread { laidOut = adView()?.let { it.childCount > 0 && it.getChildAt(0).width > 0 } == true }
            laidOut
        }
        val strip = rule.onNodeWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNode().size.width
        var report = ""
        rule.runOnUiThread {
            val view = checkNotNull(adView())
            val ad = view.getChildAt(0)
            val size = checkNotNull(view.adSize)
            val pixels = size.getWidthInPixels(view.context)
            val wider = com.google.android.gms.ads.AdSize(size.width + 1, size.height).getWidthInPixels(view.context)
            report = "$state: strip $strip px, AdView ${view.width} px, request ${size.width} dp = $pixels px (${size.width + 1} dp = $wider px), ad ${ad.width} px at ${ad.left}"
            assertEquals("$report: the AdView fills the strip", strip, view.width)
            assertEquals("$report: the ad is the request's SDK pixels", pixels, ad.width)
            assertTrue("$report: no wider than the strip", pixels <= strip)
            assertTrue("$report: one dp more would be wider than the strip", wider > strip)
            assertEquals("$report: centered", (strip - pixels) / 2, ad.left)
        }
        android.util.Log.i("AdsDeviceTest", report)
    }

    private fun adView(): com.google.android.gms.ads.AdView? {
        fun find(view: android.view.View): com.google.android.gms.ads.AdView? = when (view) {
            is com.google.android.gms.ads.AdView -> view
            is android.view.ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { find(view.getChildAt(it)) }
            else -> null
        }
        return find(rule.activity.window.decorView)
    }

    private fun capture(shot: String) {
        rule.waitForIdle()
        Thread.sleep(500)
        val name = TestRunner.args.getString("theme")?.let { "$it-$shot" } ?: shot
        val shot = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()) { "No screenshot: $name" }
        val dir = File(rule.activity.getExternalFilesDir(null), "ads").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
