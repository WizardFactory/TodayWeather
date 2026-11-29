package net.wizardfactory.todayweather.ui.forecast

import android.os.Handler
import android.os.Looper
import android.os.MessageQueue
import android.view.View
import android.view.ViewTreeObserver
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import net.wizardfactory.todayweather.core.domain.YesterdayText
import net.wizardfactory.todayweather.core.domain.chart.ChartMetrics
import net.wizardfactory.todayweather.core.domain.chart.ChartTexts
import net.wizardfactory.todayweather.core.domain.chart.DailyChart
import net.wizardfactory.todayweather.core.domain.forecast.Attribution
import net.wizardfactory.todayweather.core.domain.forecast.ForecastPage
import net.wizardfactory.todayweather.core.domain.forecast.ForecastScope
import net.wizardfactory.todayweather.core.domain.forecast.ForecastType
import net.wizardfactory.todayweather.core.domain.forecast.PageUnits
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.ui.chart.ForecastChartImages

/** The Dark Sky attribution under the cards ([WeatherPage]'s `Attribution`). */
internal const val DARK_SKY_IMAGE = "img/poweredby_darksky.png"

/**
 * The asset paths the Daily page draws for the place [record]: the hero's sky, the detailed days' icons, the attribution
 * image and the Daily chart's images, in [theme]'s folders (#3249). It renders the record as a Daily visit would
 * ([ForecastScope], [ForecastPage], [DailyChart]) without composing anything, so it can run off the main thread.
 */
internal fun dailyImagePaths(
    record: JsonObject, metrics: ChartMetrics, texts: ChartTexts, units: PageUnits, theme: Theme, fahrenheit: Boolean,
): Set<String> {
    val scope = ForecastScope(ForecastType.MID, metrics, fahrenheit, theme == Theme.PHOTO,
        YesterdayText(texts["LOC_SAME_AS_YESTERDAY"], texts["LOC_THAN_YESTERDAY"]), null)
    if (!scope.open(record, enabledCount = 1, hasPush = false)) return emptySet()
    val page = ForecastPage(scope, units, texts)
    return buildSet {
        page.hero?.let { add(it.sky.assetPath(theme)) }
        page.dayDetails?.forEach { day -> day.rows.forEach { add(it.image.assetPath(theme)) } }
        if (page.attribution == Attribution.DARK_SKY) add(DARK_SKY_IMAGE)
        val chartPlace = scope.chartPlace
        if (chartPlace != null && (chartPlace["dayChart"] as? JsonArray)?.isNotEmpty() == true) {
            val chart = DailyChart.build(chartPlace, metrics, texts, units.precipitation.orEmpty())
            addAll(ForecastChartImages.paths(ForecastColors.of(theme, daily = true).chart, chart.chart))
        }
    }
}

/**
 * Waits until [view]'s window has actually drawn and then for the main message queue to go idle, at most [maxWaitMs] in
 * all, and says whether both happened (#3249). A traversal whose draw is cancelled (an `OnPreDrawListener` returning
 * false, an invisible window) does not count (CODEX-3252-4). Without a draw and an idle point in time the caller skips its
 * work: decoding in the background then never competes with the frames that show the page.
 */
internal suspend fun awaitDrawAndIdle(view: View, maxWaitMs: Long = 2_000): Boolean = withTimeoutOrNull(maxWaitMs) {
    suspendCancellableCoroutine { continuation ->
        val observer = view.viewTreeObserver
        lateinit var listener: ViewTreeObserver.OnDrawListener
        // A draw listener cannot be removed while the draw dispatches it: remove it in the next message, posted to the main
        // handler so it also runs when the view is detached by then (CODEX-3252-10).
        fun remove() = Handler(Looper.getMainLooper()).post {
            (if (observer.isAlive) observer else view.viewTreeObserver).removeOnDrawListener(listener)
        }
        listener = ViewTreeObserver.OnDrawListener {
            remove()
            if (continuation.isActive) continuation.resume(Unit)
        }
        observer.addOnDrawListener(listener)
        // The frame that composed the caller may already have drawn: ask for a draw, which merges with one already due.
        view.invalidate()
        continuation.invokeOnCancellation { remove() }
    }
    suspendCancellableCoroutine { continuation ->
        val queue = Looper.getMainLooper().queue
        val handler = MessageQueue.IdleHandler {
            if (continuation.isActive) continuation.resume(Unit)
            false
        }
        queue.addIdleHandler(handler)
        continuation.invokeOnCancellation { queue.removeIdleHandler(handler) }
    }
} != null
