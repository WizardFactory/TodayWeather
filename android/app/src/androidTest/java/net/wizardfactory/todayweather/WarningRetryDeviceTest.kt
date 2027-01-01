package net.wizardfactory.todayweather

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.RETRY_DIALOG
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

internal object WarningRetryFixture {
    val now = Instant.parse("2026-12-14T00:00:00Z").toEpochMilli()
    val city = Place(false, false, "Madrid", "Madrid, Spain", "ES", Location(40.42, -3.7))
    fun enabled() = TestRunner.args.getString("regionalWarningRetry") == "fixture"

    val trace = CopyOnWriteArrayList<String>()
    val warningReplies = List(3) { CompletableDeferred<String>() }
    val weatherReplies = List(3) { CompletableDeferred<String>() }
    val http = HttpGet { address, _ ->
        val path = address.substringBefore('?')
        val warnings = path.endsWith("/40.42,-3.7/warnings")
        if (!warnings && !path.endsWith("/40.42,-3.7")) {
            trace.add("unexpected:$path")
            error("Unexpected fixture path: $path")
        }
        val product = if (warnings) "warnings" else "weather"
        val replies = if (warnings) warningReplies else weatherReplies
        val index = replies.indices.first { "start:$product:$it" !in trace }
        trace.add("start:$product:$index")
        try {
            replies[index].await().also { trace.add("complete:$product:$index") }
        } catch (error: CancellationException) {
            trace.add("cancel:$product:$index")
            throw error
        } catch (error: HttpStatusException) {
            trace.add("fail:$product:$index")
            throw error
        }
    }

    fun warning(empty: Boolean): String {
        val rows = if (empty) "[]" else """
            [{"id":"madrid-wind","issuer":"AEMET","issuerLabel":"AEMET","event":"Fixture coastal wind",
              "level":"naranja","area":{"name":"Madrid"},
              "effectiveAt":"2026-12-13T23:00:00.000Z","expiresAt":"2026-12-14T00:02:00.000Z"}]
        """.trimIndent()
        return """
            {"location":{"lat":40.42,"lon":-3.7,"country":"ES"},"checkedAt":"2026-12-14T00:00:00.000Z",
             "sources":[{"issuer":"AEMET","state":"current","asOf":"2026-12-13T23:00:00.000Z",
                         "freshUntil":"2026-12-14T00:02:00.000Z"}],"warnings":$rows}
        """.trimIndent()
    }
}

@RunWith(AndroidJUnit4::class)
class WarningRetryDeviceTest {
    private val rule = createAndroidComposeRule<MainActivity>()
    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule { state ->
        if (WarningRetryFixture.enabled()) state.copy(
            places = listOf(Place.currentPositionPlaceholder(), WarningRetryFixture.city),
            placeIndex = 1,
            settings = state.settings.copy(startupPage = "1"),
            units = UnitSettings.defaults("ES"),
        ) else state
    }).around(rule)

    @Test
    fun warningStartsFollowTheParentDismissalOpportunity() {
        assumeTrue(WarningRetryFixture.enabled())
        val scenario = requireNotNull(TestRunner.args.getString("retryCase"))
        val action = requireNotNull(TestRunner.args.getString("retryAction"))
        val parent = TestRunner.args.getString("retryRevision") == "B"
        val fixture = WarningRetryFixture
        require(scenario in listOf("before", "after", "valid", "empty", "reconnect"))
        require(action in listOf("close", "back", "ok"))
        fixture.trace.add("case:$scenario:$action:$parent")
        try {
            startAndOpen(scenario == "before")
            if (scenario == "reconnect") {
                setConnectivity(false)
                rule.waitUntil(4_000) { count("cancel:warnings:") == 1 }
                setConnectivity(true)
                rule.waitForIdle()
            } else if (parent && scenario != "before") {
                rule.waitUntil(4_000) { count("cancel:warnings:") == 1 }
            }
            assertEquals(1, count("start:warnings:"))
            assertEquals(if (scenario == "reconnect" || parent && scenario != "before") 1 else 0,
                count("cancel:warnings:"))
            dismiss(action)
            if (action == "ok") rule.waitUntil(4_000) { count("start:weather:") >= 2 }
            if (scenario == "after") fixture.warningReplies[0].completeExceptionally(HttpStatusException(503))
            if (scenario == "valid" || scenario == "empty") {
                val body = fixture.warning(scenario == "empty")
                fixture.warningReplies[0].complete(body)
                fixture.warningReplies[1].complete(body)
            }
            val expected = if (!parent && scenario in listOf("valid", "empty")) 1 else 2
            rule.waitUntil(4_000) { count("start:warnings:") == expected }
            if (scenario in listOf("before", "after", "reconnect")) {
                fixture.warningReplies[1].completeExceptionally(HttpStatusException(503))
                rule.waitUntil(4_000) { "fail:warnings:1" in fixture.trace }
            } else {
                rule.waitUntil(4_000) { "complete:warnings:${expected - 1}" in fixture.trace }
            }
            rule.waitForIdle()
            assertEquals(expected, count("start:warnings:"))
            assertEquals(if (action == "ok") 2 else 1, count("start:weather:"))
            assertEquals(if (scenario == "reconnect" || parent && scenario != "before") 1 else 0,
                count("cancel:warnings:"))
        } finally {
            val trace = fixture.trace.joinToString(",")
            println("TW_WARNING_RETRY $trace")
            InstrumentationRegistry.getInstrumentation().sendStatus(2, android.os.Bundle().apply {
                putString("warningRetryTrace", trace)
            })
            if (scenario == "reconnect" && !connected()) setConnectivity(true)
        }
    }

    @Test
    fun pendingMadridWarningRemainsReachableAfterBack() {
        assumeTrue(WarningRetryFixture.enabled())
        try {
            startAndOpen(false)
            dismiss("back")
            WarningRetryFixture.warningReplies[0].complete(WarningRetryFixture.warning(empty = false))
            // This fixture deliberately has no weather header. The independent list is the warning's real route.
            rule.waitUntil(4_000) {
                rule.onAllNodesWithTag("regional-warning-list").fetchSemanticsNodes().isNotEmpty()
            }
            rule.onNodeWithTag("regional-warning-list").performScrollTo().assertIsDisplayed().performClick()
            rule.onNodeWithTag("regional-warning-details").assertIsDisplayed()
            rule.onNodeWithText("Fixture coastal wind", substring = true).assertIsDisplayed()
            rule.onNodeWithText("Madrid", substring = false).assertIsDisplayed()
            assertEquals(1, count("start:warnings:"))
            assertEquals(0, count("cancel:warnings:"))
            assertEquals(1, count("start:weather:"))
        } finally {
            val trace = WarningRetryFixture.trace.joinToString(",")
            println("TW_WARNING_SMOKE $trace")
            InstrumentationRegistry.getInstrumentation().sendStatus(2, android.os.Bundle().apply {
                putString("warningRetryTrace", trace)
            })
        }
    }

    private fun startAndOpen(warningFailsFirst: Boolean) {
        val fixture = WarningRetryFixture
        assertTrue("The isolated emulator has a default network", connected())
        try {
            rule.waitUntil(8_000) { count("start:weather:") >= 1 && count("start:warnings:") >= 1 }
        } catch (failure: Exception) {
            val app = rule.activity.application as TestTodayWeatherApp
            val state = app.appState.current()
            println("TW_WARNING_SEED index=${state?.placeIndex} place=${state?.places?.getOrNull(state.placeIndex)}")
            println(rule.onRoot().printToString(maxDepth = 8))
            throw failure
        }
        if (warningFailsFirst) {
            fixture.warningReplies[0].completeExceptionally(HttpStatusException(503))
            rule.waitUntil(4_000) { "fail:warnings:0" in fixture.trace }
        }
        fixture.weatherReplies[0].completeExceptionally(HttpStatusException(503))
        rule.waitUntil(4_000) { rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isNotEmpty() }
        fixture.trace.add("dialog:open")
    }

    private fun dismiss(action: String) {
        if (action == "back") rule.runOnIdle { rule.activity.onBackPressedDispatcher.onBackPressed() }
        else {
            val label = rule.activity.getString(if (action == "ok") R.string.LOC_OK else R.string.LOC_CLOSE)
            rule.onNodeWithText(label).performClick()
        }
        rule.waitUntil(4_000) { rule.onAllNodesWithTag(RETRY_DIALOG).fetchSemanticsNodes().isEmpty() }
        WarningRetryFixture.trace.add("dialog:dismissed")
    }

    private fun count(event: String) = WarningRetryFixture.trace.count { it.startsWith(event) }

    private fun connected(): Boolean {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        return manager.getNetworkCapabilities(manager.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }

    private fun setConnectivity(online: Boolean) {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val action = if (online) "enable" else "disable"
        val airplane = if (online) "disable" else "enable"
        for (command in listOf("cmd connectivity airplane-mode $airplane", "svc wifi $action", "svc data $action")) {
            automation.executeShellCommand(command).use { descriptor ->
                android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { it.readBytes() }
            }
        }
        rule.waitUntil(8_000) { connected() == online }
        WarningRetryFixture.trace.add("connected:$online")
    }
}
