package net.wizardfactory.todayweather.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.NetworkInfo
import androidx.test.core.app.ApplicationProvider
import androidx.work.NetworkType
import androidx.work.WorkInfo
import androidx.work.WorkManager
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import net.wizardfactory.todayweather.TodayWeatherApp
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.shadows.ShadowNetworkInfo

/** Runs the worker's refresh against a bound provider and the real app state, with a recording HTTP transport. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 34])
class WidgetRefreshTest {
    @Before fun setUpConnectivity() {
        val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
        setOnline(app, online = true)
    }

    private fun setOnline(context: Context, online: Boolean, hasInternetCapability: Boolean = online) {
        val connectivity = context.getSystemService(ConnectivityManager::class.java)!!
        val shadow = shadowOf(connectivity)
        if (!online) {
            shadow.clearAllNetworks()
            return
        }
        val network = connectivity.activeNetwork ?: ShadowNetwork.newInstance(1)
        if (connectivity.activeNetwork == null) {
            @Suppress("DEPRECATION")
            val info = ShadowNetworkInfo.newInstance(
                NetworkInfo.DetailedState.CONNECTED,
                ConnectivityManager.TYPE_WIFI,
                0,
                true,
                NetworkInfo.State.CONNECTED,
            )
            shadow.addNetwork(network, info)
            @Suppress("DEPRECATION")
            shadow.setActiveNetworkInfo(info)
        }
        val capabilities = ShadowNetworkCapabilities.newInstance().also {
            shadowOf(it).addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            if (hasInternetCapability) shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }
        shadow.setNetworkCapabilities(network, capabilities)
    }

    private fun initCleanWorkManager(app: TodayWeatherApp): WorkManager {
        androidx.startup.AppInitializer.getInstance(app).initializeComponent(androidx.work.WorkManagerInitializer::class.java)
        val work = WorkManager.getInstance(app)
        work.cancelAllWork().result.get()
        work.pruneWork().result.get()
        return work
    }
    @Test fun aBoundWidgetRedrawsWithoutFetchingUntilTheMainAppReopens() = runBlocking {
        withTimeout(20_000) {
            val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
            androidx.startup.AppInitializer.getInstance(app).initializeComponent(androidx.work.WorkManagerInitializer::class.java)
            val city = Place(false, false, name = "Seoul", location = Location(37.56, 126.98))
            app.appState.state.filterNotNull().first()
            app.appState.change { it.copy(places = listOf(city), placeIndex = 0) }
            val id = 57
            val manager = AppWidgetManager.getInstance(app)
            val providerInfo = AppWidgetProviderInfo().apply { provider = ComponentName(app, CurrentReceiver::class.java) }
            shadowOf(manager).addBoundWidget(id, providerInfo)
            WidgetOptions.save(app, id, WidgetOptions(placeKey = WidgetOptions.key(city)))

            val calls = AtomicInteger()
            val repository = WeatherRepository("https://weather.invalid", null,
                HttpGet { _, _ -> calls.incrementAndGet(); error("offline") }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
            val renders = mutableListOf<Pair<Int, Boolean>>()
            suspend fun refresh(displayOnly: Boolean = false) = WidgetRefresh.refresh(app, displayOnly, repository) { context, widgetId ->
                renders += widgetId to WidgetAccess.allowed(context)
            }

            val expired = System.currentTimeMillis() - WidgetAccess.visitWindow
            app.getSharedPreferences("widget_access", Context.MODE_PRIVATE).edit().putLong("last_visit", expired).commit()
            refresh()
            assertEquals(listOf(id to false), renders)
            assertEquals(expired, WidgetAccess.lastVisit(app))
            assertEquals(0, calls.get())

            WidgetAccess.mainAppOpened(app)
            renders.clear()
            refresh(displayOnly = true)
            assertEquals(listOf(id to true), renders)
            assertEquals(0, calls.get())
            refresh()
            refresh()
            assertEquals("A failed widget fetch consumes the one-hour attempt", 1, calls.get())
        }
    }

    @Test fun manualTapTargetsOnlyTheDisplayedPlaceAndSharesTheHourlyBudget() = runBlocking {
        withTimeout(20_000) {
            val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
            val seoul = Place(false, false, name = "Seoul", location = Location(37.56, 126.98))
            val current = seoul.copy(currentPosition = true)
            val jeju = Place(false, false, name = "Jeju", location = Location(33.5, 126.5))
            app.appState.state.filterNotNull().first()
            app.appState.change { it.copy(places = listOf(current, seoul, jeju), placeIndex = 0) }
            var time = System.currentTimeMillis()
            app.getSharedPreferences("widget_access", Context.MODE_PRIVATE).edit().putLong("last_visit", time).commit()

            val manager = AppWidgetManager.getInstance(app)
            fun bind(id: Int, place: Place, manual: Boolean) {
                val info = AppWidgetProviderInfo().apply { provider = ComponentName(app, CurrentReceiver::class.java) }
                shadowOf(manager).addBoundWidget(id, info)
                WidgetOptions.save(app, id, WidgetOptions(placeKey = WidgetOptions.key(place), manualRefresh = manual))
            }
            bind(1, seoul, true)
            bind(2, jeju, false)
            bind(3, jeju, true)
            bind(4, seoul, true)
            bind(5, current, true)
            val origins = mutableListOf<String>()
            val started = CompletableDeferred<Unit>()
            val done = CompletableDeferred<Unit>()
            val transport = HttpGet { url, _ ->
                origins += url.substringAfter("/coord/").substringBefore("?")
                if ("37.56" in url && !started.isCompleted) {
                    started.complete(Unit)
                    done.await()
                }
                error("offline")
            }
            // New repository on every run: a failed response has no cache and no in-memory gate to reuse.
            suspend fun refresh(id: Int? = null, place: Place? = null) =
                WidgetRefresh.refresh(app, false, WeatherRepository("https://weather.invalid", null, transport),
                    manualId = id, displayedPlaceKey = place?.let(WidgetOptions::key), now = { time }) { _, _ -> }

            refresh()
            assertEquals(listOf("33.5,126.5"), origins)
            refresh(3, jeju)
            refresh(1, jeju) // Stale action after the widget was reconfigured.
            refresh(2, jeju) // Auto widget.
            refresh(99, seoul) // Provider no longer installed.
            assertEquals(1, origins.size)

            val first = async { refresh(5, current) }
            started.await()
            refresh(4, seoul)
            done.complete(Unit)
            first.await()
            val nearby = current.copy(location = Location(37.5601, 126.98))
            app.appState.change { it.copy(places = listOf(nearby, seoul, jeju)) }
            refresh(5, nearby) // Moving GPS coordinates cannot bypass a failed current-position attempt.
            time += 3_599_999
            refresh(4, seoul)
            assertEquals(listOf("33.5,126.5", "37.56,126.98"), origins)
            time++
            refresh(4, seoul)
            assertEquals(listOf("33.5,126.5", "37.56,126.98", "37.56,126.98"), origins)
        }
    }

    @Test fun enqueueConstrainsNetworkJobsWhileKeepingDisplayAndExpiryOfflineCapable() {
        val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
        val work = initCleanWorkManager(app)
        val id = 58
        val manager = AppWidgetManager.getInstance(app)
        val providerInfo = AppWidgetProviderInfo().apply { provider = ComponentName(app, CurrentReceiver::class.java) }
        shadowOf(manager).addBoundWidget(id, providerInfo)
        val city = Place(false, false, name = "Seoul", location = Location(37.56, 126.98))
        WidgetOptions.save(app, id, WidgetOptions(placeKey = WidgetOptions.key(city), manualRefresh = true))
        app.getSharedPreferences("widget_access", Context.MODE_PRIVATE).edit()
            .putLong("last_visit", System.currentTimeMillis()).commit()

        WidgetRefresh.enqueue(app)
        WidgetRefresh.enqueueManual(app, id, WidgetOptions.key(city))

        val refreshWork = work.getWorkInfosForUniqueWork("weather-widget-refresh").get()
        val manualWork = work.getWorkInfosForUniqueWork("weather-widget-manual-$id").get()
        val expiryWork = work.getWorkInfosForUniqueWork("weather-widget-expiry").get()
        val displayWork = work.getWorkInfosForUniqueWork("weather-widget-display").get()

        assertTrue("weather-widget-refresh must be enqueued", refreshWork.isNotEmpty())
        assertEquals(NetworkType.CONNECTED, refreshWork.last().constraints.requiredNetworkType)
        assertTrue("weather-widget-manual must be enqueued", manualWork.isNotEmpty())
        assertEquals(NetworkType.CONNECTED, manualWork.last().constraints.requiredNetworkType)
        assertTrue("weather-widget-expiry must be enqueued", expiryWork.isNotEmpty())
        assertEquals(NetworkType.NOT_REQUIRED, expiryWork.last().constraints.requiredNetworkType)
        assertTrue("weather-widget-display must be enqueued for immediate offline redraws", displayWork.isNotEmpty())
        assertEquals(NetworkType.NOT_REQUIRED, displayWork.last().constraints.requiredNetworkType)

        // Repeated offline enqueue calls must replace the single pending network refresh rather than building a BLOCKED chain (#3404, CLAUDE-3406-1).
        setOnline(app, online = false)
        repeat(4) { WidgetRefresh.enqueue(app) }
        val activeAfterRepeats = work.getWorkInfosForUniqueWork("weather-widget-refresh").get()
            .filter { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.RUNNING || it.state == WorkInfo.State.BLOCKED }
        assertEquals("offline enqueue must keep at most one active refresh job", 1, activeAfterRepeats.size)
        assertEquals(WorkInfo.State.ENQUEUED, activeAfterRepeats.single().state)
    }

    @Test fun enqueueWhenExpiredSchedulesOfflineDisplayAndCancelsPendingNetworkRefresh() {
        val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
        val work = initCleanWorkManager(app)
        val id = 61
        val manager = AppWidgetManager.getInstance(app)
        val providerInfo = AppWidgetProviderInfo().apply { provider = ComponentName(app, CurrentReceiver::class.java) }
        shadowOf(manager).addBoundWidget(id, providerInfo)

        // Start offline with a pending network refresh queued while access is still valid.
        setOnline(app, online = false)
        app.getSharedPreferences("widget_access", Context.MODE_PRIVATE).edit()
            .putLong("last_visit", System.currentTimeMillis()).commit()
        WidgetRefresh.enqueue(app)
        val pendingBefore = work.getWorkInfosForUniqueWork("weather-widget-refresh").get()
        assertTrue("weather-widget-refresh should be queued while valid", pendingBefore.isNotEmpty())
        assertEquals(NetworkType.CONNECTED, pendingBefore.last().constraints.requiredNetworkType)

        // Once expired, enqueue schedules an unconstrained display redraw and cancels pending network work.
        val expired = System.currentTimeMillis() - WidgetAccess.visitWindow
        app.getSharedPreferences("widget_access", Context.MODE_PRIVATE).edit()
            .putLong("last_visit", expired).commit()
        WidgetRefresh.enqueue(app)

        val displayWork = work.getWorkInfosForUniqueWork("weather-widget-display").get()
        val refreshWork = work.getWorkInfosForUniqueWork("weather-widget-refresh").get()
        assertTrue("weather-widget-display must run offline when expired", displayWork.isNotEmpty())
        assertEquals(NetworkType.NOT_REQUIRED, displayWork.last().constraints.requiredNetworkType)
        assertTrue("weather-widget-refresh must not stay active when expired",
            refreshWork.none { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.RUNNING })
    }

    @Test fun offlineRefreshRedrawsCacheWithoutConsumingHourlyAttemptBudget() = runBlocking {
        withTimeout(20_000) {
            val app = ApplicationProvider.getApplicationContext<TodayWeatherApp>()
            val seoul = Place(false, false, name = "Seoul", location = Location(37.56, 126.98))
            val jeju = Place(false, false, name = "Jeju", location = Location(33.5, 126.5))
            app.appState.state.filterNotNull().first()
            app.appState.change { it.copy(places = listOf(seoul, jeju), placeIndex = 0) }
            val time = System.currentTimeMillis()
            app.getSharedPreferences("widget_access", Context.MODE_PRIVATE).edit().putLong("last_visit", time).commit()

            val manager = AppWidgetManager.getInstance(app)
            val providerInfo = AppWidgetProviderInfo().apply { provider = ComponentName(app, CurrentReceiver::class.java) }
            shadowOf(manager).addBoundWidget(59, providerInfo)
            shadowOf(manager).addBoundWidget(60, providerInfo)
            WidgetOptions.save(app, 59, WidgetOptions(placeKey = WidgetOptions.key(jeju), manualRefresh = false))
            WidgetOptions.save(app, 60, WidgetOptions(placeKey = WidgetOptions.key(seoul), manualRefresh = true))

            val calls = AtomicInteger()
            val repository = WeatherRepository("https://weather.invalid", null,
                HttpGet { _, _ -> calls.incrementAndGet(); error("offline") },
                io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
            val renders = mutableListOf<Int>()

            setOnline(app, online = false)
            assertFalse(WidgetRefresh.isNetworkConnected(app))

            // Offline auto refresh: redraws widgets, skips HTTP, preserves 1-hour budget.
            WidgetRefresh.refresh(app, displayOnly = false, weather = repository, now = { time }) { _, id ->
                renders += id
            }
            assertEquals(listOf(59, 60), renders)
            assertEquals(0, calls.get())
            val attempts = app.getSharedPreferences("widget_weather_attempts", Context.MODE_PRIVATE)
            assertTrue("offline auto refresh must not record attempt budget", attempts.all.isEmpty())

            // Offline manual refresh: redraws widgets, skips HTTP, preserves 1-hour budget.
            renders.clear()
            WidgetRefresh.refresh(app, displayOnly = false, weather = repository,
                manualId = 60, displayedPlaceKey = WidgetOptions.key(seoul), now = { time }) { _, id ->
                renders += id
            }
            assertEquals(listOf(59, 60), renders)
            assertEquals(0, calls.get())
            assertTrue("offline manual refresh must not record attempt budget", attempts.all.isEmpty())

            // Network without NET_CAPABILITY_INTERNET is also treated as offline.
            setOnline(app, online = true, hasInternetCapability = false)
            assertFalse(WidgetRefresh.isNetworkConnected(app))
            WidgetRefresh.refresh(app, displayOnly = false, weather = repository, now = { time }) { _, _ -> }
            assertEquals(0, calls.get())
            assertTrue("non-internet network must not record attempt budget", attempts.all.isEmpty())

            // Connectivity dropping after entering refresh loop still preserves the 1-hour budget.
            var onlineChecks = 0
            WidgetRefresh.refresh(app, displayOnly = false, weather = repository, now = { time },
                isOnline = { ++onlineChecks <= 2 }) { _, _ -> }
            assertEquals(0, calls.get())
            assertTrue("mid-loop offline transition must not record attempt budget", attempts.all.isEmpty())

            // Restore internet connectivity at the exact same timestamp: both places can fetch immediately.
            setOnline(app, online = true, hasInternetCapability = true)
            assertTrue(WidgetRefresh.isNetworkConnected(app))
            WidgetRefresh.refresh(app, displayOnly = false, weather = repository, now = { time }) { _, _ -> }
            assertEquals("auto widget fetches once online because offline run kept budget", 1, calls.get())
            WidgetRefresh.refresh(app, displayOnly = false, weather = repository,
                manualId = 60, displayedPlaceKey = WidgetOptions.key(seoul), now = { time }) { _, _ -> }
            assertEquals("manual widget fetches once online because offline run kept budget", 2, calls.get())
        }
    }
}
