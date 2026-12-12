package net.wizardfactory.todayweather

import android.app.LocaleManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.graphics.Rect
import android.os.Bundle
import android.os.LocaleList
import android.os.ParcelFileDescriptor
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.geometry.Rect as ComposeRect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.widget.ForecastReceiver
import net.wizardfactory.todayweather.widget.WidgetOptions
import net.wizardfactory.todayweather.widget.redrawWidget
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** The #3313 layout supplement uses a disposable API 36 Pixel 8 AVD. */
class ManualLocaleFitDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
    private val city = Place(false, false, "Séoul", "Seoul", "KR", Location(37.56, 126.98))

    @Test
    fun exactLocalesFitTheHourlyAndDailyTabsAtLargeText() {
        for ((tag, hourly, daily) in listOf(
            Triple("es-ES", "Por hora", "Por día"),
            Triple("fr-FR", "Par heure", "Par jour"),
            Triple("de-DE", "Stündlich", "Täglich"),
            Triple("pt-BR", "Por hora", "Por dia"),
        )) {
            withWeather(tag) {
                compose.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertDoesNotExist()
                val menu = compose.onNodeWithTag(ShellTags.TAB_MENU).fetchSemanticsNode().boundsInRoot
                for ((tab, label) in listOf(Tab.HOURLY to hourly, Tab.DAILY to daily)) {
                    val tagMatcher = hasTestTag(ShellTags.tab(tab))
                    val target = compose.onNode(tagMatcher).assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
                    target.assert(hasContentDescription(label))
                    target.performClick().assertIsSelected()
                    val hit = target.fetchSemanticsNode().boundsInRoot
                    val text = compose.onNode(hasText(label) and hasAnyAncestor(tagMatcher), useUnmergedTree = true)
                    val layouts = mutableListOf<TextLayoutResult>()
                    text.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
                    val layout = layouts.single()
                    val labelBounds = text.fetchSemanticsNode().boundsInRoot
                    assertEquals(label, layout.layoutInput.text.text)
                    assertEquals(1.3f, layout.layoutInput.density.fontScale, 0.001f)
                    assertFalse("$tag $tab overflows", layout.hasVisualOverflow)
                    assertTrue("$tag $tab outside touch target", hit.contains(labelBounds))
                    assertTrue("$tag $tab outside tab bar", menu.contains(hit))
                    val widths = (0 until layout.lineCount).map { line ->
                        assertFalse(layout.isLineEllipsized(line))
                        layout.getLineRight(line) - layout.getLineLeft(line)
                    }
                    report("tab-fit", "$tag ${tab.name}: $label; lines=${layout.lineCount}; linePx=$widths; " +
                        "labelPx=${labelBounds.width}×${labelBounds.height}; touchPx=$hit; density=${layout.layoutInput.density.density}")
                    screenshot("$tag-${tab.name.lowercase()}.png")
                }
            }
        }
    }

    @Test
    fun frenchDailyForecastWidgetIsVisibleInTheLauncherAtLargeText() {
        withWeather("fr-FR") {
            val manager = AppWidgetManager.getInstance(app)
            val provider = ComponentName(app, ForecastReceiver::class.java)
            assertTrue(manager.isRequestPinAppWidgetSupported)
            val automation = instrumentation.uiAutomation
            automation.serviceInfo = automation.serviceInfo.apply {
                flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            }
            instrumentation.runOnMainSync { assertTrue(manager.requestPinAppWidget(provider, null, null)) }
            val addLabels = setOf("Add", "Add automatically", "Add to home screen")
            var confirm: AccessibilityNodeInfo? = null
            compose.waitUntil(20_000) {
                confirm = launcherNodes().firstOrNull { it.isClickable && it.text?.toString() in addLabels }
                confirm != null
            }
            assertTrue(checkNotNull(confirm).performAction(AccessibilityNodeInfo.ACTION_CLICK))
            compose.waitUntil(20_000) { manager.getAppWidgetIds(provider).size == 1 }
            val id = manager.getAppWidgetIds(provider).single()
            WidgetOptions.save(app, id, WidgetOptions(daily = true))
            runBlocking { redrawWidget(app, id) }
            automation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME)
            // The lone widget may be placed on the next page if the default first page is full.
            val metrics = app.resources.displayMetrics
            repeat(3) { page ->
                val labels = launcherNodes().filter { it.text?.toString()?.contains("Aujourd’hui") == true }
                val today = labels.firstOrNull { it.isVisibleToUser }
                if (today != null) {
                    val bounds = Rect().also(today::getBoundsInScreen)
                    assertFalse(bounds.isEmpty)
                    val options = manager.getAppWidgetOptions(id)
                    report("launcher-fit", "fr-FR forecast; text=${today.text}; boundsPx=$bounds; minDp=" +
                        "${options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)}×" +
                        "${options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)}; page=${page + 1}")
                    screenshot("fr-FR-launcher-daily-widget.png")
                    return@withWeather
                }
                if (page < 2) {
                    shell("input swipe ${metrics.widthPixels * 4 / 5} ${metrics.heightPixels / 2} " +
                        "${metrics.widthPixels / 5} ${metrics.heightPixels / 2} 450")
                    automation.waitForIdle(500, 5_000)
                }
            }
            screenshot("fr-FR-launcher-label-missing.png")
            error("The French Today label was not visible in the launcher pages.")
        }
    }

    private fun withWeather(tag: String, check: () -> Unit) {
        val localeManager = app.getSystemService(LocaleManager::class.java)
        val previous = localeManager.applicationLocales
        try {
            localeManager.applicationLocales = LocaleList.forLanguageTags(tag)
            compose.waitUntil(10_000) { app.resources.configuration.locales[0].toLanguageTag() == tag }
            assertEquals(1.3f, app.resources.configuration.fontScale, 0.001f)
            runBlocking {
                app.appState.dataStore.updateData {
                    it.copy(places = listOf(Place.currentPositionPlaceholder().copy(disable = true), city),
                        placeIndex = 1, settings = Settings(refreshInterval = "0"),
                        units = UnitSettings.defaults(tag.substringAfter('-')), explicitUnitKeys = emptySet()).afterStart()
                }
            }
            ActivityScenario.launch(MainActivity::class.java).use {
                compose.waitUntil(20_000) {
                    app.weather.weather.value.values.any { it.weather.containsKey("currentWeather") }
                }
                compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertExists()
                check()
            }
        } finally {
            localeManager.applicationLocales = previous
        }
    }

    private fun launcherNodes(): List<AccessibilityNodeInfo> =
        instrumentation.uiAutomation.windows.mapNotNull { it.root }
            .filter { it.packageName?.toString()?.contains("launcher") == true }
            .flatMap { root ->
                generateSequence(listOf(root)) { layer ->
                    layer.flatMap { node -> (0 until node.childCount).mapNotNull(node::getChild) }.ifEmpty { null }
                }.flatten().toList()
            }

    private fun ComposeRect.contains(other: ComposeRect) =
        other.left >= left && other.right <= right && other.top >= top && other.bottom <= bottom

    private fun screenshot(name: String) = shell("screencap -p /data/local/tmp/tw-3313-layout/$name")

    private fun shell(command: String) {
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes() }
    }

    private fun report(key: String, value: String) {
        instrumentation.sendStatus(2, Bundle().apply { putString(key, value) })
    }
}
