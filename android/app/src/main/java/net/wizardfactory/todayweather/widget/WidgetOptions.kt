package net.wizardfactory.todayweather.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import java.security.MessageDigest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import net.wizardfactory.todayweather.MainActivity
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Place

/** A null key follows the main app selection. A pinned place stays pinned when the list changes. */
data class WidgetOptions(
    val placeKey: String? = null,
    val daily: Boolean = false,
    val yesterday: Boolean = false,
    val style: WidgetStyle = WidgetStyle.CLASSIC,
    val manualRefresh: Boolean = false,
) {
    constructor(placeKey: String?, daily: Boolean, yesterday: Boolean, style: WidgetStyle) :
        this(placeKey, daily, yesterday, style, false)

    companion object {
        const val OPEN = "net.wizardfactory.todayweather.widget.OPEN"
        const val PLACE_KEY = "net.wizardfactory.todayweather.widget.PLACE_KEY"
        private const val KIND = "net.wizardfactory.todayweather.widget.KIND"
        private const val VIEW = "net.wizardfactory.todayweather.widget.VIEW"
        private const val METRIC = "net.wizardfactory.todayweather.widget.METRIC"
        /** The pollutants an Air widget shows on its own. */
        private val METRICS = setOf("pm25", "pm10", "o3")

        // PlaceList.indexOf identifies a saved place by its name and address. Length-prefix the name so
        // punctuation in either field cannot cause a collision. A geocode/cache fill may add coordinates.
        fun key(place: Place): String {
            if (place.currentPosition) return "current"
            val name = place.name.orEmpty()
            val address = place.address
            if (address == null && name.isEmpty()) return "location:${place.location}"
            return "saved:${name.length}:$name:${address.orEmpty()}"
        }

        fun resolve(state: AppState, placeKey: String?): Place? =
            if (placeKey == null) state.places.getOrNull(state.placeIndex)?.takeUnless { it.disable }
            else state.places.firstOrNull { !it.disable && key(it) == placeKey }

        private fun prefs(context: Context) = context.getSharedPreferences("widget_options", Context.MODE_PRIVATE)

        fun read(context: Context, id: Int): WidgetOptions = prefs(context).let {
            WidgetOptions(it.getString("place_$id", null), it.getBoolean("daily_$id", false), it.getBoolean("yesterday_$id", false),
                WidgetStyle.entries.find { style -> style.name == it.getString("style_$id", null) } ?: WidgetStyle.CLASSIC,
                it.getBoolean("manual_$id", false))
        }

        fun save(context: Context, id: Int, options: WidgetOptions) {
            prefs(context).edit().putString("place_$id", options.placeKey)
                .putBoolean("daily_$id", options.daily).putBoolean("yesterday_$id", options.yesterday)
                .putString("style_$id", options.style.name).putBoolean("manual_$id", options.manualRefresh).apply()
        }

        fun remove(context: Context, id: Int) {
            prefs(context).edit().remove("place_$id").remove("daily_$id").remove("yesterday_$id").remove("style_$id")
                .remove("manual_$id").apply()
        }

        /** The app's entry for a tap on a widget of [kind] showing [placeKey]: [view] (Air with [metric]), else its place. */
        internal fun openIntent(context: Context, placeKey: String?, kind: Kind? = null,
                                view: WeatherView? = null, metric: String? = null): Intent {
            // PendingIntent matching ignores extras. Keep different destinations distinct even within one widget.
            // Hash the existing key so the Intent URI carries no address or coordinates.
            val identity = placeKey?.let {
                MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).joinToString("") { byte -> "%02x".format(byte) }
            }
            val data = Uri.Builder().scheme("todayweather").authority("widget-action")
                .appendPath(identity ?: "open").appendPath(kind?.name ?: "place")
                .appendPath(view?.name ?: "default").appendPath(metric ?: "overview").build()
            return Intent(context, MainActivity::class.java).setAction(OPEN).setData(data)
                .putExtra(PLACE_KEY, placeKey).putExtra(KIND, kind?.name)
                .putExtra(VIEW, view?.wire).putExtra(METRIC, metric)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }

        /**
         * The tap of a widget [intent]: null for another intent, a task reopened from Recents, or extras this version does
         * not write (a view the widget's kind cannot ask for, a pollutant without Air, a tab without a place).
         */
        internal fun entry(intent: Intent): WidgetTarget? {
            if (intent.action != OPEN || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
            val key = intent.getStringExtra(PLACE_KEY)?.takeIf(String::isNotBlank)
            val kindName = intent.getStringExtra(KIND)
            val kind = Kind.entries.firstOrNull { it.name == kindName }
            if (kindName != null && kind == null) return null
            val view = when (val value = intent.getStringExtra(VIEW)) {
                null -> null
                "hourly", "daily" -> if (kind == Kind.FORECAST || kind == Kind.CLOCK) WeatherView.of(value) else return null
                "air" -> if (kind == Kind.AIR) WeatherView.AIR else return null
                else -> return null
            }
            val metric = intent.getStringExtra(METRIC)
            if (metric != null && (view != WeatherView.AIR || metric !in METRICS)) return null
            if (key == null && view != null) return null
            return WidgetTarget(key, kind, view, metric)
        }
    }
}

/**
 * A widget tap (#3487): the place it showed ([placeKey], [WidgetOptions.key]; null for a widget without a place), the
 * widget's [kind], and the tab it asks for ([view], Air with [metric]); without a view the app keeps its tab.
 */
internal data class WidgetTarget(val placeKey: String?, val kind: Kind?, val view: WeatherView?, val metric: String?) {
    /** The enabled saved place of [placeKey]; null when none or more than one has it (an ambiguous key opens nothing). */
    fun index(state: AppState): Int? = placeKey?.let { key -> uniqueIndex(state, key) }

    /**
     * What the tap does with the saved [state] when the app takes it. A tap held while S01 chose the first place
     * ([heldThroughStart]) opens its place only when that place is there: the first place is not chosen for it.
     */
    fun outcome(state: AppState, heldThroughStart: Boolean): WidgetOutcome {
        if (placeKey == null) return WidgetOutcome.Stay
        index(state)?.let { return WidgetOutcome.Open(it) }
        if (heldThroughStart) return WidgetOutcome.Stay
        val choices = state.places.filter { !it.disable }.map(WidgetOptions::key).distinct().filter { uniqueIndex(state, it) != null }
        return if (choices.isEmpty()) WidgetOutcome.NoPlace else WidgetOutcome.Choose(this, choices)
    }

    companion object {
        fun uniqueIndex(state: AppState, key: String): Int? =
            state.places.indices.singleOrNull { !state.places[it].disable && WidgetOptions.key(state.places[it]) == key }
    }
}

/** What a [WidgetTarget] does when the app takes it. */
internal sealed interface WidgetOutcome {
    /** The enabled saved place at [index] opens. */
    data class Open(val index: Int) : WidgetOutcome

    /**
     * The widget's place is no longer an enabled saved place: the user picks one of the enabled saved places ([choices],
     * their keys), which opens as [target] asked, or cancels. Nothing is saved or turned on.
     */
    data class Choose(val target: WidgetTarget, val choices: List<String>) : WidgetOutcome

    /** No enabled saved place: the tap is retired and Locations opens with a note to add or turn on a place. */
    data object NoPlace : WidgetOutcome

    /** The app opens as it is. */
    data object Stay : WidgetOutcome
}

internal data class WidgetEntry(val id: Long, val target: WidgetTarget)

/**
 * The newest widget tap not yet taken. A tap without a place does not replace one with a place; a fresh tap on the same
 * widget is a new entry. A task reopened from Recents or a recreated activity submits nothing ([WidgetOptions.entry],
 * `MainActivity.onCreate`).
 */
internal class WidgetEntries {
    private var sequence = 0L
    private val pending = MutableStateFlow<WidgetEntry?>(null)
    val entries = pending.asStateFlow()

    fun submit(target: WidgetTarget) {
        if (target.placeKey != null || pending.value == null) {
            pending.value = WidgetEntry(++sequence, target)
        }
    }

    /** Takes [entry] once; false when a newer tap replaced it or it was taken. */
    fun consume(entry: WidgetEntry): Boolean = pending.compareAndSet(entry, null)
}
