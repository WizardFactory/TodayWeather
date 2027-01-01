package net.wizardfactory.todayweather.ui.forecast

import android.content.Context
import net.wizardfactory.todayweather.R

internal fun forecastMessageText(context: Context, key: String): String {
    val id = when (key) {
        "LOC_FORECAST_RANGE" -> R.string.LOC_FORECAST_RANGE
        "LOC_FORECAST_RANGE_TITLE" -> R.string.LOC_FORECAST_RANGE_TITLE
        "LOC_FORECAST_REFERENCE" -> R.string.LOC_FORECAST_REFERENCE
        "LOC_FORECAST_ESCALATION" -> R.string.LOC_FORECAST_ESCALATION
        "LOC_FORECAST_LATER_ALERT" -> R.string.LOC_FORECAST_LATER_ALERT
        "LOC_FORECAST_MORE_WARNINGS" -> R.string.LOC_FORECAST_MORE_WARNINGS
        "LOC_FORECAST_WARNINGS" -> R.string.LOC_FORECAST_WARNINGS
        "LOC_FORECAST_PRIOR_HOUR" -> R.string.LOC_FORECAST_PRIOR_HOUR
        "LOC_FORECAST_PRECIP_SAMPLES" -> R.string.LOC_FORECAST_PRECIP_SAMPLES
        "LOC_FORECAST_PRECIP" -> R.string.LOC_FORECAST_PRECIP
        "LOC_FORECAST_RAIN" -> R.string.LOC_FORECAST_RAIN
        "LOC_FORECAST_MIXED" -> R.string.LOC_FORECAST_MIXED
        "LOC_FORECAST_SNOW" -> R.string.LOC_FORECAST_SNOW
        "LOC_FORECAST_SHOWER" -> R.string.LOC_FORECAST_SHOWER
        "LOC_FORECAST_ONSET" -> R.string.LOC_FORECAST_ONSET
        "LOC_FORECAST_DETAIL" -> R.string.LOC_FORECAST_DETAIL
        "LOC_FORECAST_CHOOSE_DATE" -> R.string.LOC_FORECAST_CHOOSE_DATE
        "LOC_FORECAST_CHOOSE_TIME" -> R.string.LOC_FORECAST_CHOOSE_TIME
        "LOC_FORECAST_PREVIOUS" -> R.string.LOC_FORECAST_PREVIOUS
        "LOC_FORECAST_NEXT" -> R.string.LOC_FORECAST_NEXT
        "LOC_FORECAST_NOW" -> R.string.LOC_FORECAST_NOW
        "LOC_FORECAST_UNAVAILABLE" -> R.string.LOC_FORECAST_UNAVAILABLE
        "LOC_FORECAST_COVERAGE" -> R.string.LOC_FORECAST_COVERAGE
        "LOC_FORECAST_CONTINUATION" -> R.string.LOC_FORECAST_CONTINUATION
        "LOC_FORECAST_PERIOD_MAX" -> R.string.LOC_FORECAST_PERIOD_MAX
        "LOC_FORECAST_NIGHT_HEAT" -> R.string.LOC_FORECAST_NIGHT_HEAT
        "LOC_AQI" -> R.string.LOC_AQI
        "LOC_FEELS_LIKE" -> R.string.LOC_FEELS_LIKE
        "LOC_CURRENT" -> R.string.LOC_CURRENT
        "LOC_POLLEN_RISK" -> R.string.LOC_POLLEN_RISK
        "LOC_WIND_SPEED" -> R.string.LOC_WIND_SPEED
        "LOC_REGIONAL_GUSTS" -> R.string.regional_wind_gust
        "LOC_REGIONAL_WBGT" -> R.string.forecast_wbgt_label
        else -> return key
    }
    return context.getString(id)
}
