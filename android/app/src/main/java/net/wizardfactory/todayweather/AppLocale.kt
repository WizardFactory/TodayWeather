package net.wizardfactory.todayweather

import android.content.Context
import android.content.res.Configuration
import android.os.LocaleList
import java.util.Locale
import net.wizardfactory.todayweather.core.domain.shell.AppLanguage

/** Reads the device locale before installing the resolved catalog in the resource context. */
object AppLocale {
    fun systemTags(): List<String> = LocaleList.getDefault().let { list ->
        (0 until list.size()).map { list[it].toLanguageTag() }
    }

    fun catalogLocale(tags: List<String> = systemTags()): Locale =
        Locale.forLanguageTag(AppLanguage.catalog(tags.firstOrNull()))

    fun deviceRegion(): String? = AppLanguage.detectRegion(systemTags())

    fun wrap(base: Context, tags: List<String> = systemTags()): Context {
        val config = Configuration(base.resources.configuration).apply { setLocale(catalogLocale(tags)) }
        return base.createConfigurationContext(config)
    }
}
