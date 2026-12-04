package net.wizardfactory.todayweather

import android.os.LocaleList
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppLocaleTest {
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
