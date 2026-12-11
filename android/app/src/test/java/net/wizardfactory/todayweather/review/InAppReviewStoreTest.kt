package net.wizardfactory.todayweather.review

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.domain.review.InAppReviewState
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class InAppReviewStoreTest {
    @Test
    fun loadsDefaultStateWhenEmptyAndRoundTripsPersistedState() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences(SharedPreferencesInAppReviewStore.FILE, Context.MODE_PRIVATE)
            .edit().clear().commit()

        val store = SharedPreferencesInAppReviewStore(context, Dispatchers.IO.limitedParallelism(1))
        assertEquals(InAppReviewState(), store.load())

        val expected = InAppReviewState(
            launchCount = 4,
            completedWeatherLoads = 7,
            distinctLoadDays = setOf(2026300L, 2026301L, 2026302L),
            widgetAdded = true,
            lastPromptedAtMs = 1_760_000_000_000L,
        )
        store.save(expected)

        val reloaded = SharedPreferencesInAppReviewStore(context, Dispatchers.IO.limitedParallelism(1)).load()
        assertEquals(expected, reloaded)
    }

    @Test
    fun ignoresMalformedDistinctDaysGracefully() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences(SharedPreferencesInAppReviewStore.FILE, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .putInt("launch_count", 2)
            .putInt("completed_weather_loads", 5)
            .putString("distinct_load_days", "2026300,2026300,bad,,2026301,2026301,2026302,2026303")
            .putBoolean("widget_added", false)
            .commit()

        val loaded = SharedPreferencesInAppReviewStore(context, Dispatchers.IO.limitedParallelism(1)).load()
        assertEquals(
            InAppReviewState(
                launchCount = 2,
                completedWeatherLoads = 5,
                distinctLoadDays = setOf(2026300L, 2026301L, 2026302L),
                widgetAdded = false,
                lastPromptedAtMs = null,
            ),
            loaded,
        )
    }
}
