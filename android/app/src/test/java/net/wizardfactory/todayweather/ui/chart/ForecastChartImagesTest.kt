package net.wizardfactory.todayweather.ui.chart

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asImageBitmap
import net.wizardfactory.todayweather.core.domain.chart.Svg
import net.wizardfactory.todayweather.core.domain.chart.SvgGroup
import net.wizardfactory.todayweather.core.domain.chart.SvgImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ForecastChartImagesTest {
    @Test fun resolvesPathsAndRetainsMissingImagesUntilEvicted() {
        val icon = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val loads = mutableListOf<String>()
        val images = ForecastChartImages(maxBytes = 3072) { path ->
            loads += path
            icon.takeUnless { path.endsWith("/Rain.png") }
        }
        val clear = "img/weather_default/Sunny.png"
        val missing = "img/weather_default/Rain.png"
        val light = ChartColors.LIGHT
        val old = light.copy(weatherImages = "img/weather_old")
        val both = scene(clear, missing, clear)
        repeat(2) {
            val prepared = images.prepare(light, both)
            assertEquals(setOf(clear), prepared.keys)
            assertSame(icon, prepared[clear])
        }
        assertEquals(listOf(clear, missing), loads)
        assertSame(icon, images.prepare(old, scene(clear))[clear])
        assertSame(icon, images.prepare(light, scene(clear))[clear])
        assertEquals(listOf(clear, missing, "img/weather_old/Sunny.png"), loads)

        images.prepare(old, scene(missing))
        images.prepare(light, scene(missing))
        assertEquals(listOf("img/weather_old/Rain.png", missing), loads.takeLast(2))
    }

    @Test fun aPrewarmedPathIsNotDecodedAgain() {
        val icon = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val loads = java.util.Collections.synchronizedList(mutableListOf<String>())
        val images = ForecastChartImages(maxBytes = 16 * 1024) { path -> loads += path; icon }
        val worker = Thread { assertEquals(2, images.prewarm(listOf("img/icons_default/wind.png", "img/icons_default/umbrella.png"))) }
        worker.start()
        worker.join()
        assertSame(icon, images["img/icons_default/wind.png"])
        assertSame(icon, images["img/icons_default/umbrella.png"])
        assertEquals(0, images.prewarm(listOf("img/icons_default/wind.png")))
        assertEquals(listOf("img/icons_default/wind.png", "img/icons_default/umbrella.png"), loads)
    }

    @Test fun aPrewarmKeepsOnlyWhatFitsWithoutEvicting() {
        // Each entry is charged at least 1024 bytes: three fit in 3072.
        val icon = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val loads = mutableListOf<String>()
        val images = ForecastChartImages(maxBytes = 3072) { path -> loads += path; icon }
        images["a.png"]
        images["b.png"]
        assertEquals(1, images.prewarm(listOf("c.png", "d.png")))
        loads.clear()
        images["a.png"]
        images["b.png"]
        images["c.png"]
        assertEquals("what the pages held stays, the prewarm filled only free room", emptyList<String>(), loads)
        images["d.png"]
        assertEquals(listOf("d.png"), loads)
    }

    @Test fun aGetDuringAPrewarmOfThePathWaitsForItsDecode() {
        val icon = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val started = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val loads = java.util.concurrent.atomic.AtomicInteger()
        val images = ForecastChartImages(maxBytes = 16 * 1024) {
            loads.incrementAndGet()
            started.countDown()
            release.await()
            icon
        }
        val worker = Thread { images.prewarm(listOf("img/icons_default/wind.png")) }
        worker.start()
        started.await()
        var got: androidx.compose.ui.graphics.ImageBitmap? = null
        val reader = Thread { got = images["img/icons_default/wind.png"] }
        reader.start()
        Thread.sleep(100)
        release.countDown()
        reader.join(5_000)
        worker.join(5_000)
        assertSame(icon, got)
        assertEquals("the path was decoded once", 1, loads.get())
    }

    private fun scene(vararg paths: String) = Svg(10.0, 10.0, listOf(SvgGroup("icons", paths.map {
        SvgImage(null, it, 0.0, 0.0, 10.0, 10.0)
    })))
}
