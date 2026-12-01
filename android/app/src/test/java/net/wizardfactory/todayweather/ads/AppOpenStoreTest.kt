package net.wizardfactory.todayweather.ads

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** App Open's persisted allowance record (spec "Allowance"): its own preferences file, apart from the retired interstitial's. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppOpenStoreTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val A = 2026_334L

    @Test fun AL_4_AL_10_theRecordIsAbsentOnAFreshInstallAndSurvivesANewInstance() {
        val prefs = context.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE)
        val store = AppOpenStore(prefs)
        assertEquals(null, store.load())
        val charge = assertNotNull(store.allowance().reserve(A, 1))
        assertEquals(A, charge.date)
        val restarted = AppOpenStore(context.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE))
        assertEquals(AllowanceDay(A, 1), restarted.load())
        assertFalse(restarted.allowance().permits(A, 1))
    }

    /**
     * AL-13 after #3262: the interstitial is retired, but an installation updated from an older build keeps that build's
     * `forecast_interstitial` record (a spent day). App Open never reads or writes it: its own count starts at 0.
     */
    @Test fun AL_13_appOpenAndTheInterstitialNeverShareAnAllowance() {
        assertTrue(AppOpenStore.FILE != "forecast_interstitial")
        val interstitialPrefs = context.getSharedPreferences("forecast_interstitial", Context.MODE_PRIVATE)
        // The older build's record: its daily display spent today ("day", "hourly", "daily", "spent").
        assertTrue(interstitialPrefs.edit().putLong("day", A).putBoolean("hourly", true).putBoolean("daily", true)
            .putBoolean("spent", true).commit())
        val interstitialRecord = interstitialPrefs.all.toMap()

        val appOpen = AppOpenStore(context.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE)).allowance()
        assertEquals(0, appOpen.charged(A), "App Open is evaluated with its own count 0")
        assertNotNull(appOpen.reserve(A, 1))
        assertEquals(interstitialRecord, interstitialPrefs.all.toMap(), "the interstitial's record is unchanged")
    }

    @Test fun AL_8_noneRemovesTheRecord() {
        val store = AppOpenStore(context.getSharedPreferences(AppOpenStore.FILE, Context.MODE_PRIVATE))
        assertTrue(store.save(AllowanceDay(A, 1)))
        assertEquals(AllowanceDay(A, 1), store.load())
        assertTrue(store.save(null))
        assertEquals(null, store.load(), "a fresh install's state again")
    }
}
