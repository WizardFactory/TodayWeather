package net.wizardfactory.todayweather.ui.chart

import android.graphics.Bitmap
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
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
        val gate = Gate()
        val loads = AtomicInteger()
        val images = ForecastChartImages(maxBytes = 16 * 1024) {
            loads.incrementAndGet()
            gate.block()
            icon
        }
        val worker = background { images.prewarm(listOf(WIND)) }
        gate.awaitStarted()
        var got: ImageBitmap? = null
        val reader = background { got = images[WIND] }
        awaitWaiting(reader)
        gate.release()
        reader.finish()
        worker.finish()
        assertSame(icon, got)
        assertEquals("the path was decoded once", 1, loads.get())
    }

    @Test fun aPageKeepsAnImageThePrewarmHadNoRoomFor() {
        // 32 x 32 ARGB is 4096 bytes: with one small entry it does not fit in 4096, so the prewarm drops it.
        val big = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888).asImageBitmap()
        val small = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val gate = Gate()
        val loads = java.util.Collections.synchronizedList(mutableListOf<String>())
        val images = ForecastChartImages(maxBytes = 4096) { path ->
            loads += path
            if (path == WIND) { gate.block(); big } else small
        }
        images["a.png"]
        val worker = background { assertEquals(0, images.prewarm(listOf(WIND))) }
        gate.awaitStarted()
        var got: ImageBitmap? = null
        val reader = background { got = images[WIND] }
        awaitWaiting(reader)
        gate.release()
        reader.finish()
        worker.finish()
        assertSame(big, got)
        assertSame("the page's request kept it, evicting as before", big, images[WIND])
        assertEquals(listOf("a.png", WIND), loads)
    }

    @Test fun aPrewarmStopsWhenCancelled() {
        val icon = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).asImageBitmap()
        val loads = mutableListOf<String>()
        val images = ForecastChartImages(maxBytes = 16 * 1024) { path -> loads += path; icon }
        var active = true
        assertEquals(1, images.prewarm(listOf("a.png", "b.png", "c.png")) { active.also { active = false } })
        assertEquals(listOf("a.png"), loads)
    }

    /** Blocks the decode until [release]; [awaitStarted] returns once the decode has begun. */
    private class Gate {
        private val started = CountDownLatch(1)
        private val released = CountDownLatch(1)
        fun block() {
            started.countDown()
            check(released.await(5, TimeUnit.SECONDS)) { "never released" }
        }
        fun awaitStarted() = check(started.await(5, TimeUnit.SECONDS)) { "the decode never started" }
        fun release() = released.countDown()
    }

    /** A thread whose failure [finish] rethrows on the test thread. */
    private class Background(block: () -> Unit) {
        @Volatile var failure: Throwable? = null
        val thread = Thread { try { block() } catch (t: Throwable) { failure = t } }.also { it.start() }
        fun finish() {
            thread.join(5_000)
            check(!thread.isAlive) { "the thread did not finish" }
            failure?.let { throw it }
        }
    }

    private fun background(block: () -> Unit) = Background(block)

    /** Waits until [reader] is parked, i.e. waiting for the in-flight decode, not racing it. */
    private fun awaitWaiting(reader: Background) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (reader.thread.state != Thread.State.WAITING && reader.thread.state != Thread.State.TIMED_WAITING) {
            check(System.nanoTime() < deadline) { "the reader never waited: ${reader.thread.state}" }
            Thread.sleep(1)
        }
    }

    private companion object {
        const val WIND = "img/icons_default/wind.png"
    }

    private fun scene(vararg paths: String) = Svg(10.0, 10.0, listOf(SvgGroup("icons", paths.map {
        SvgImage(null, it, 0.0, 0.0, 10.0, 10.0)
    })))
}
