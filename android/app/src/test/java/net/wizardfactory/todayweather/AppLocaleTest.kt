package net.wizardfactory.todayweather

import android.os.LocaleList
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppLocaleTest {
    @Test
    fun chartsAndWidgetsUseRegionalFormattingWhenTheLanguageIsSupported() {
        fun formats(tag: String) = DeviceWeatherFormats(listOf(tag))
        val us = formats("en-US")
        val gb = formats("en-GB")
        assertEquals(true, us.usesDayPeriod)
        assertEquals(false, gb.usesDayPeriod)
        assertEquals("12/31", us.monthDay("20261231"))
        assertEquals("31/12", gb.monthDay("2026-12-31"))
        for (tag in listOf("fr-CA", "es-ES", "pt-BR")) assertEquals(tag, "0,5", formats(tag).number(0.5, 1))
        for (tag in listOf("es-MX", "en-US", "en-GB")) assertEquals(tag, "0.5", formats(tag).number(0.5, 1))
        for (tag in listOf("it-CH", "zh-TW", "en-SG", "ko")) {
            val international = formats(tag)
            assertEquals(tag, "0.5", international.decimal("0.5"))
            assertEquals(tag, "12-31", international.monthDay("20261231"))
            assertEquals(tag, "HH:mm", international.time(TimeZone.getTimeZone("UTC")).toPattern())
        }
    }

    @Test
    fun rg1ToRg6_useRawOrderedDeviceTags() {
        val original = LocaleList.getDefault()
        try {
            for ((tags, expected) in listOf(
                "ko-KR,en-US" to "KR",
                "en-KR" to "KR",
                "ja" to null,
                "de,en-US" to null,
                "fr-CA,en-US" to "CA",
                "de-AT" to "AT",
                "de,de-AT" to "AT",
                "en-SG,en-GB" to null,
            )) {
                LocaleList.setDefault(LocaleList.forLanguageTags(tags))
                assertEquals(tags, expected, AppLocale.deviceRegion())
            }
        } finally {
            LocaleList.setDefault(original)
        }
    }
}
