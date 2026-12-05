package net.wizardfactory.todayweather.ui.forecast

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.unit.sp
import org.junit.Assert.assertEquals
import org.junit.Test

class TemperatureNumberTest {
    @Test fun decimalPointAndFractionalDigitsUseSeventyPercentOfTheRequestedSize() {
        // The point of en-US and ko-KR, and the comma of de-DE, es-ES, fr-FR and pt-BR (AND-NUM-01).
        for (value in listOf("-0.1", "12.34", "0.0", "7", "", "3,3", "-0,1")) {
            val text = temperatureNumber(value, 76.8)
            assertEquals(value, text.text)
            val separator = value.indexOfFirst { it == '.' || it == ',' }
            val expected = if (separator >= 0) {
                listOf(AnnotatedString.Range(SpanStyle(fontSize = 53.76.sp), separator, value.length))
            } else emptyList()
            assertEquals(value, expected, text.spanStyles)
        }
    }
}
