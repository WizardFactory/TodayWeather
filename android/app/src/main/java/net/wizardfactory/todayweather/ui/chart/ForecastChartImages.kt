package net.wizardfactory.todayweather.ui.chart

import android.app.ActivityManager
import android.content.Context
import android.util.LruCache
import java.util.concurrent.ConcurrentHashMap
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

    /** Background decodes in progress ([prewarm]); a [get] of the same path waits for its result instead of decoding again. */
    private val inFlight = ConcurrentHashMap<String, FutureTask<Entry>>()

    operator fun get(path: String): ImageBitmap? {
        cache.get(path)?.let { return it.bitmap }
        inFlight[path]?.let { return it.get().bitmap }
        return Entry(load(path)).also { cache.put(path, it) }.bitmap
    }

    /**
     * Decodes the [paths] the cache does not hold yet, on the calling thread, before a page asks for them (#3249). It only
     * fills free room: an image that would make the cache evict another is not kept, so the budget and what the visible
     * pages hold stay as they are. Returns the number of images kept.
     */
    fun prewarm(paths: Iterable<String>): Int {
        var kept = 0
        for (path in paths) {
            if (cache.snapshot().containsKey(path)) continue
            val task = FutureTask { Entry(load(path)) }
            if (inFlight.putIfAbsent(path, task) != null) continue
            try {
                task.run()
                val entry = task.get()
                synchronized(cache) {
                    if (cache.get(path) == null && cache.size() + bytes(entry) <= cache.maxSize()) {
                        cache.put(path, entry)
                        kept++
                    }
                }
            } finally {
                inFlight.remove(path, task)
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

        /** Charges each entry for its key and bookkeeping, including absent images. */
        private fun bytes(entry: Entry): Int = maxOf(1024, entry.bitmap?.asAndroidBitmap()?.allocationByteCount ?: 0)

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
