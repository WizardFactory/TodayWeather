package net.wizardfactory.todayweather

import android.app.Application
import android.content.res.Configuration
import android.os.LocaleList
import androidx.test.core.app.ApplicationProvider
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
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

    /** The texts of links, widgets and notifications (#3180, #3486, #3487, #3488) exist in all seven languages of #2613. */
    @Test
    fun linkTextsCoverEveryLanguageAndChineseReadsEnglish() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        fun texts(tag: String): Map<Int, String> {
            val resources = app.createConfigurationContext(Configuration(app.resources.configuration).apply {
                setLocales(LocaleList.forLanguageTags(tag))
            }).resources
            return linkTexts.associateWith(resources::getString)
        }
        val english = texts("en")
        assertEquals(english, texts("zh-CN"))
        assertEquals(english, texts("zh-TW"))
        val argument = Regex("%\\d\\$[sd]")
        for (tag in listOf("ko", "ja", "de", "es", "fr", "pt")) {
            for ((id, text) in texts(tag)) {
                val name = "$tag ${app.resources.getResourceEntryName(id)}"
                assertNotEquals(name, english[id], text)
                assertEquals(name, argument.findAll(english.getValue(id)).map { it.value }.toList(), argument.findAll(text).map { it.value }.toList())
            }
        }
    }

    private val linkTexts = listOf(
        R.string.link_add_favorite, R.string.link_added_favorite, R.string.header_search,
        R.string.widget_entry_title, R.string.widget_entry_place_gone, R.string.widget_entry_no_place,
        R.string.push_entry_place_gone, R.string.push_entry_no_place, R.string.push_delete_pending,
        R.string.push_repair_current, R.string.push_place_unavailable, R.string.nation_map_current,
        R.string.regional_date_unavailable, R.string.regional_province_average, R.string.regional_representative,
        R.string.regional_observation, R.string.warning_status_unverified, R.string.warning_status_ended,
        R.string.warning_status_unavailable, R.string.warning_affected_area, R.string.warning_selection_unavailable,
    )
}
