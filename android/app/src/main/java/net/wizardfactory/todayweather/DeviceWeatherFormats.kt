package net.wizardfactory.todayweather

import android.text.format.DateFormat.getBestDateTimePattern
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import net.wizardfactory.todayweather.core.domain.chart.ChartFormats
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage

/** The device controls formatting conventions. The weather location supplies civil times and zones. */
internal class DeviceWeatherFormats(tags: List<String> = AppLocale.systemTags()) : ChartFormats {
    private val regionalLocale = AppLanguage.formatTag(tags)?.let(Locale::forLanguageTag)
    private val locale = regionalLocale ?: Locale.ROOT
    private val datePattern = pattern("yyyyMd", "yyyy-MM-dd")
    private val monthDayPattern = pattern("Md", "MM-dd")
    val clockPattern = pattern("jm", "HH:mm")
    val usesDayPeriod = 'a' in clockPattern
    // Android 7's ICU can return the skeleton letter 'j' for an hour-only pattern.
    private val hourPattern = pattern(if (usesDayPeriod) "h" else "H", if (usesDayPeriod) "h a" else "HH")
    val clockDatePattern get() = datePattern

    fun widgetClockPattern(preference: String?): String = when {
        regionalLocale == null -> clockPattern
        preference == "12" -> getBestDateTimePattern(regionalLocale, "hm")
        preference == "24" -> getBestDateTimePattern(regionalLocale, "Hm")
        else -> clockPattern
    }

    private fun pattern(skeleton: String, fallback: String): String =
        regionalLocale?.let { getBestDateTimePattern(it, skeleton) } ?: fallback

    fun time(zone: TimeZone): SimpleDateFormat = formatter(clockPattern, zone)
    fun date(zone: TimeZone): SimpleDateFormat = formatter(datePattern, zone)
    fun shortDate(zone: TimeZone): SimpleDateFormat = formatter(monthDayPattern, zone)
    fun dateTime(zone: TimeZone): SimpleDateFormat = formatter(pattern("yyyyMdjms", "yyyy-MM-dd HH:mm:ss"), zone)
    fun minuteDateTime(zone: TimeZone): SimpleDateFormat = formatter(pattern("yyyyMdjm", "yyyy-MM-dd HH:mm"), zone)

    fun number(value: Double, digits: Int): String =
        NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = digits }.format(value)

    fun percent(value: Double): String = NumberFormat.getPercentInstance(locale).format(value / 100)

    override fun decimal(text: String): String = if (text.toDoubleOrNull()?.isFinite() == true) {
        text.replace('.', DecimalFormatSymbols.getInstance(locale).decimalSeparator)
    } else text

    override fun hour(hour: Int): String {
        val date = Calendar.getInstance(UTC, Locale.ROOT).apply {
            clear()
            set(2000, Calendar.JANUARY, 1, hour % 24, 0)
        }.time
        return formatter(hourPattern, UTC).format(date)
    }

    override fun monthDay(text: String): String? {
        val raw = text.take(10)
        val format = when {
            BASIC_DATE.matches(text) -> "yyyyMMdd"
            EXTENDED_DATE.matches(raw) -> "yyyy-MM-dd"
            else -> return null
        }
        val day = runCatching { SimpleDateFormat(format, Locale.ROOT).apply {
            timeZone = UTC
            isLenient = false
        }.parse(if (format == "yyyyMMdd") text else raw) }.getOrNull() ?: return null
        return shortDate(UTC).format(day)
    }

    private fun formatter(pattern: String, zone: TimeZone) = SimpleDateFormat(pattern, locale).apply { timeZone = zone }

    private companion object {
        val UTC: TimeZone = TimeZone.getTimeZone("UTC")
        val BASIC_DATE = Regex("[0-9]{8}")
        val EXTENDED_DATE = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
    }
}
