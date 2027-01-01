package net.wizardfactory.todayweather.ui.forecast

import androidx.compose.runtime.saveable.listSaver
import net.wizardfactory.todayweather.core.domain.shell.Tab

/** A position in the originating forecast. Times identify real chart columns across width and density changes. */
internal data class ForecastReturnPosition(
    val pageDp: Float,
    val chartDp: Float,
    val chartInstant: Long?,
    val chartInsetDp: Float,
    val focus: String,
    val expanded: Boolean,
    val reading: Long?,
) {
    private fun saveFields(): List<Any> = listOf(
        pageDp, chartDp, chartInstant ?: Long.MIN_VALUE, chartInsetDp, focus, expanded, reading ?: Long.MIN_VALUE,
    )

    companion object {
        val Saver = listSaver<ForecastReturnPosition?, Any>(
            save = { it?.saveFields().orEmpty() },
            restore = { if (it.isEmpty()) null else readFields(it) },
        )

        internal fun fields(value: ForecastReturnPosition) = value.saveFields()

        internal fun readFields(saved: List<Any>) = ForecastReturnPosition(
            saved[0] as Float, saved[1] as Float, (saved[2] as Long).takeUnless { it == Long.MIN_VALUE },
            saved[3] as Float, saved[4] as String, saved[5] as Boolean,
            (saved[6] as Long).takeUnless { it == Long.MIN_VALUE },
        )
    }
}

/** Kept by the app shell while the forecast's composition is absent. */
internal data class ForecastTabReturn(
    val origin: Tab,
    val place: String,
    val visit: Int,
    val date: String?,
    val position: ForecastReturnPosition,
) {
    companion object {
        val Saver = listSaver<ForecastTabReturn?, Any>(
            save = { token ->
                if (token == null) return@listSaver emptyList()
                listOf(token.origin.name, token.place, token.visit, token.date.orEmpty()) +
                    ForecastReturnPosition.fields(token.position)
            },
            restore = { saved ->
                if (saved.isEmpty()) return@listSaver null
                ForecastTabReturn(Tab.valueOf(saved[0] as String), saved[1] as String, saved[2] as Int,
                    (saved[3] as String).ifEmpty { null }, ForecastReturnPosition.readFields(saved.drop(4)))
            },
        )
    }
}
