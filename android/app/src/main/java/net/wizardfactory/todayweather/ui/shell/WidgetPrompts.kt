package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.places.PlaceRows
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.widget.WidgetOptions

/** What the app asks after a widget tap whose place is no longer an enabled saved place (#3487). */
sealed interface WidgetPrompt {
    /** The enabled saved places to open instead, by [WidgetOptions.key]. */
    data class Choose(val keys: List<String>, val fromNotification: Boolean = false) : WidgetPrompt

    /** No saved place is enabled: Locations opens under a note to add or turn one on. */
    data object NoPlace : WidgetPrompt
    data object PushNoPlace : WidgetPrompt
}

object WidgetPromptTags {
    const val CHOICE = "widget-place-choice"
    fun choice(i: Int) = "$CHOICE-$i"
}

/**
 * The popup of [prompt] over the tabs: the enabled saved places of [state] to choose from, or the note; [onChoose] gets
 * the chosen key, or null for Close and Android back. Choosing opens a place; nothing is saved or turned on.
 */
@Composable
fun WidgetPromptPopup(prompt: WidgetPrompt, state: AppState, onChoose: (String?) -> Unit) {
    val close = stringResource(R.string.LOC_CLOSE)
    when (prompt) {
        WidgetPrompt.NoPlace -> IonicAlert("TodayWeather", listOf(stringResource(R.string.widget_entry_no_place, stringResource(R.string.saved_locations))),
            stringResource(R.string.LOC_OK), onClose = { onChoose(null) })
        WidgetPrompt.PushNoPlace -> IonicAlert("TodayWeather", listOf(stringResource(R.string.push_entry_no_place)),
            stringResource(R.string.LOC_OK), onClose = { onChoose(null) })
        is WidgetPrompt.Choose -> {
            val texts = PlaceRows.Texts(stringResource(R.string.LOC_CURRENT), stringResource(R.string.LOC_LOCATION))
            val language = AppLocale.systemTags().firstOrNull().orEmpty()
            val choices = prompt.keys.mapNotNull { key ->
                val row = if (prompt.fromNotification) state.pushPlaces?.indexOfFirst { it.key == key } ?: -1
                    else state.places.indexOfFirst { WidgetOptions.key(it) == key }
                state.places.getOrNull(row)?.takeUnless { it.disable }?.let { place ->
                    key to PlaceRows.label(place.name, place.address, place.currentPosition, language, texts).joinToString(",")
                }
            }
            val note = stringResource(if (prompt.fromNotification) R.string.push_entry_place_gone else R.string.widget_entry_place_gone)
            IonicPopup(stringResource(R.string.widget_entry_title), listOf(note), listOf(PopupButton(close) { onChoose(null) }),
                onBack = { onChoose(null) }, body = {
                    Column(Modifier.fillMaxWidth()) {
                        Text(note, Modifier.fillMaxWidth().padding(10.dp), style = popupBodyStyle())
                        choices.forEachIndexed { i, (key, label) ->
                            Box(Modifier.fillMaxWidth().heightIn(min = 45.dp).background(if (i % 2 == 0) Color(0x0D000000) else Color.Transparent)
                                .clickable(role = Role.Button) { onChoose(key) }.testTag(WidgetPromptTags.choice(i))
                                .padding(horizontal = 16.dp), contentAlignment = Alignment.CenterStart) {
                                Text(label, style = popupBodyStyle().copy(fontSize = 15.sp), maxLines = 2)
                            }
                        }
                    }
                })
        }
    }
}
