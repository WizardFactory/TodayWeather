package net.wizardfactory.todayweather.ui.chart

import android.app.ActivityManager
import android.content.Context
import android.util.LruCache
import java.util.concurrent.FutureTask
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalContext
import net.wizardfactory.todayweather.core.domain.chart.Svg
import net.wizardfactory.todayweather.core.domain.chart.SvgGroup
import net.wizardfactory.todayweather.core.domain.chart.SvgImage
import net.wizardfactory.todayweather.core.domain.chart.SvgNode

internal val LocalForecastChartImages = staticCompositionLocalOf<ForecastChartImages?> { null }

/**
 * The activity's decoded asset images, shared across tabs and visits: chart SVG images, Daily detail icons and every image
 * the screens draw through [rememberChartImages] (#3224). Missing paths are retained until eviction.
 */
internal class ForecastChartImages(
    maxBytes: Int = 4 * 1024 * 1024,
    private val load: (String) -> ImageBitmap?,
) {
    constructor(context: Context) : this(
        maxBytes = budgetBytes((context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager)?.memoryClass ?: 0),
        load = { loadChartImage(context, it) },
    )

    private class Entry(val bitmap: ImageBitmap?)

    private val cache = object : LruCache<String, Entry>(maxBytes) {
        override fun sizeOf(key: String, value: Entry): Int = bytes(value)
    }

    /**
     * Decodes in progress, by path. [get] and [prewarm] check the cache and register a decode in one critical section, so
     * a path is decoded once even when a page asks for it while the prewarm decodes it (CODEX-3252-1).
     */
    private val inFlight = HashMap<String, FutureTask<Entry>>()
    private val lock = Any()

    operator fun get(path: String): ImageBitmap? {
        var owner = false
        val task = synchronized(lock) {
            cache.get(path)?.let { return it.bitmap }
            inFlight[path] ?: FutureTask { Entry(load(path)) }.also {
                inFlight[path] = it
                owner = true
            }
        }
        val entry = try {
            if (owner) task.run()
            result(task)
        } catch (e: Throwable) {
            if (owner) synchronized(lock) { inFlight.remove(path) }
            throw e
        }
        // A page asked for it: the cache keeps it as before, evicting the least recent if needed (CODEX-3252-2). The entry
        // is stored before the decode is unregistered, so no other caller finds neither.
        synchronized(lock) {
            if (cache.get(path) == null) cache.put(path, entry)
            if (owner) inFlight.remove(path)
        }
        return entry.bitmap
    }

    /**
     * Decodes the [paths] the cache does not hold yet, on the calling thread, before a page asks for them (#3249). It only
     * fills free room: it stops when less than one entry's minimum charge is left, and an image that would make the cache
     * evict another is not kept, so the budget and what the pages hold stay as they are. [active] is checked before each
     * decode, so a cancelled prewarm stops (CODEX-3252-3). Returns the number of images kept.
     */
    fun prewarm(paths: Iterable<String>, active: () -> Boolean = { true }): Int {
        var kept = 0
        for (path in paths) {
            if (!active()) break
            val task = synchronized(lock) {
                if (cache.maxSize() - cache.size() < MIN_ENTRY_BYTES) return kept
                if (cache.snapshot().containsKey(path) || path in inFlight) null
                else FutureTask { Entry(load(path)) }.also { inFlight[path] = it }
            } ?: continue
            val entry = try {
                task.run()
                result(task)
            } catch (e: Throwable) {
                synchronized(lock) { inFlight.remove(path) }
                throw e
            }
            synchronized(lock) {
                if (!cache.snapshot().containsKey(path) && cache.size() + bytes(entry) <= cache.maxSize()) {
                    cache.put(path, entry)
                    kept++
                }
                inFlight.remove(path)
            }
        }
        return kept
    }

    fun prepare(colors: ChartColors, vararg scenes: Svg): Map<String, ImageBitmap> {
        val images = mutableMapOf<String, ImageBitmap?>()
        forEachImage(colors, scenes) { href, path -> if (href !in images) images[href] = this[path] }
        return buildMap { images.forEach { (href, image) -> if (image != null) put(href, image) } }
    }

    companion object {
        private const val MIB = 1024 * 1024

        /** The decode's entry, or the exception the decode threw (not wrapped). */
        private fun result(task: FutureTask<Entry>): Entry =
            try {
                task.get()
            } catch (e: java.util.concurrent.ExecutionException) {
                throw e.cause ?: e
            }

        /** The least an entry is charged, absent images included. */
        private const val MIN_ENTRY_BYTES = 1024

        /** Charges each entry for its key and bookkeeping, including absent images. */
        private fun bytes(entry: Entry): Int = maxOf(MIN_ENTRY_BYTES, entry.bitmap?.asAndroidBitmap()?.allocationByteCount ?: 0)

        /** The asset paths [prepare] reads for [scenes] in [colors]' folders. */
        fun paths(colors: ChartColors, vararg scenes: Svg): Set<String> =
            buildSet { forEachImage(colors, scenes) { _, path -> add(path) } }

        /** Each image of [scenes] as its SVG `href` and the asset path of [colors]' weather and icon folders. */
        private fun forEachImage(colors: ChartColors, scenes: Array<out Svg>, action: (href: String, path: String) -> Unit) {
            fun collect(node: SvgNode) {
                when (node) {
                    is SvgGroup -> node.children.forEach(::collect)
                    is SvgImage -> action(node.href, when {
                        node.href.startsWith("img/weather_default/") -> colors.weatherImages + node.href.removePrefix("img/weather_default")
                        node.href.startsWith("img/icons_default/") -> colors.iconImages + node.href.removePrefix("img/icons_default")
                        else -> node.href
                    })
                    else -> Unit
                }
            }
            scenes.forEach { scene -> scene.children.forEach(::collect) }
        }

        /** 1/16 of the app's memory class: a session's theme icons (240 px, about 300 KB decoded) fit without thrashing. */
        fun budgetBytes(memoryClassMb: Int): Int = (memoryClassMb.toLong() * MIB / 16).coerceIn(4L * MIB, 16L * MIB).toInt()
    }
}

@Composable
internal fun rememberForecastChartImages(): ForecastChartImages {
    val shared = LocalForecastChartImages.current
    val context = LocalContext.current
    return shared ?: remember(context) { ForecastChartImages(context) }
}
