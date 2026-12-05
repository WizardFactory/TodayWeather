package net.wizardfactory.todayweather

import android.app.LocaleManager
import android.os.Bundle
import android.os.LocaleList
import android.os.ParcelFileDescriptor
import android.os.Process
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Rule
import org.junit.Test

/** The runner force-stops the installed application between these methods and keeps its DataStore. */
class RegionalColdStartDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val app = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test
    fun seedSavedAir() {
        val seoul = Place(false, false, "Seoul", "Seoul", "KR", Location(37.56, 126.98))
        app.getSystemService(LocaleManager::class.java).applicationLocales = LocaleList.forLanguageTags("en-US")
        runBlocking {
            app.migration.await()
            app.appState.dataStore.updateData {
                it.copy(places = listOf(Place.currentPositionPlaceholder().copy(disable = true), seoul), placeIndex = 1,
                    settings = Settings(startupPage = "3", refreshInterval = "0"), explicitUnitKeys = emptySet()).afterStart()
            }
            assertEquals("3", app.appState.dataStore.data.first().settings.startupPage)
        }
        instrumentation.sendStatus(2, Bundle().apply { putString("seed_pid", Process.myPid().toString()) })
    }

    @Test
    fun freshProcessReadsTheUnchangedAirPreferenceAndOpensHourly() {
        val seedPid = InstrumentationRegistry.getArguments().getString("seedPid")!!.toInt()
        assertNotEquals(seedPid, Process.myPid())
        assertEquals("US", AppLocale.deviceRegion())
        assertEquals("3", savedStartup())
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
            compose.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertDoesNotExist()
            capture("sc2-cold-hourly")
            compose.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
            compose.onNodeWithTag(ShellTags.row(MenuRow.STARTUP_PAGE)).performClick()
            compose.onNodeWithTag(SettingsTags.PAGE).assertExists()
            (0..2).forEach { index -> compose.onNodeWithTag(SettingsTags.row(index)).assertExists() }
            compose.onNodeWithTag(SettingsTags.row(3)).assertDoesNotExist()
            assertEquals("3", savedStartup())
            capture("sc2-cold-chooser")
        }
        instrumentation.sendStatus(2, Bundle().apply {
            putString("SC-2", "seed PID $seedPid, fresh PID ${Process.myPid()}; saved=3 before and after Hourly and three-option chooser")
        })
    }

    private fun savedStartup() = runBlocking {
        app.migration.await()
        app.appState.dataStore.data.first().settings.startupPage
    }

    private fun capture(name: String) {
        compose.waitForIdle()
        val automation = instrumentation.uiAutomation
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(
            "screencap -p /data/local/tmp/tw-3313-layout/$name.png",
        )).use { it.readBytes() }
    }
}
