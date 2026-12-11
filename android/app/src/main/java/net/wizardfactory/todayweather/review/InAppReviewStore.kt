package net.wizardfactory.todayweather.review

import android.content.Context
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.core.domain.review.InAppReviewPolicy
import net.wizardfactory.todayweather.core.domain.review.InAppReviewState

/** Off-main-thread persistence for [InAppReviewState] (#3412). */
interface InAppReviewStore {
    suspend fun load(): InAppReviewState
    suspend fun save(state: InAppReviewState)
}

/**
 * Persists installation-local in-app review eligibility state in its own preferences file, with all
 * reads and durable `commit()` writes serialized on [io] so the main thread never blocks on disk I/O
 * (`specs/android-off-main-prefs.md`).
 */
class SharedPreferencesInAppReviewStore(
    context: Context,
    private val io: CoroutineDispatcher,
) : InAppReviewStore {
    private val appContext = context.applicationContext

    override suspend fun load(): InAppReviewState = withContext(io) {
        val prefs = appContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val launchCount = prefs.getInt(KEY_LAUNCH_COUNT, 0).coerceAtLeast(0)
        val completedWeatherLoads = prefs.getInt(KEY_COMPLETED_LOADS, 0).coerceAtLeast(0)
        val distinctLoadDays = prefs.getString(KEY_DISTINCT_DAYS, null)
            ?.split(',')
            ?.mapNotNull { it.trim().toLongOrNull() }
            ?.distinct()
            ?.take(InAppReviewPolicy.MIN_DISTINCT_LOAD_DAYS)
            ?.toSet()
            ?: emptySet()
        val widgetAdded = prefs.getBoolean(KEY_WIDGET_ADDED, false)
        val lastPromptedAtMs = if (prefs.contains(KEY_LAST_PROMPTED_AT_MS)) {
            prefs.getLong(KEY_LAST_PROMPTED_AT_MS, -1L).takeIf { it >= 0L }
        } else {
            null
        }
        InAppReviewState(
            launchCount = launchCount,
            completedWeatherLoads = completedWeatherLoads,
            distinctLoadDays = distinctLoadDays,
            widgetAdded = widgetAdded,
            lastPromptedAtMs = lastPromptedAtMs,
        )
    }

    override suspend fun save(state: InAppReviewState) {
        withContext(io) {
            val prefs = appContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
            val edit = prefs.edit()
                .putInt(KEY_LAUNCH_COUNT, state.launchCount)
                .putInt(KEY_COMPLETED_LOADS, state.completedWeatherLoads)
                .putString(KEY_DISTINCT_DAYS, state.distinctLoadDays.sorted().joinToString(","))
                .putBoolean(KEY_WIDGET_ADDED, state.widgetAdded)
            val lastPrompted = state.lastPromptedAtMs
            if (lastPrompted != null) {
                edit.putLong(KEY_LAST_PROMPTED_AT_MS, lastPrompted)
            } else {
                edit.remove(KEY_LAST_PROMPTED_AT_MS)
            }
            edit.commit()
        }
    }

    companion object {
        const val FILE = "in_app_review"
        private const val KEY_LAUNCH_COUNT = "launch_count"
        private const val KEY_COMPLETED_LOADS = "completed_weather_loads"
        private const val KEY_DISTINCT_DAYS = "distinct_load_days"
        private const val KEY_WIDGET_ADDED = "widget_added"
        private const val KEY_LAST_PROMPTED_AT_MS = "last_prompted_at_ms"
    }
}
