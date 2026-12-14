package net.wizardfactory.todayweather.core.domain.shell

import net.wizardfactory.todayweather.core.domain.RegionalPolicy

/** Android catalog, request language and device region policy (#2613). */
object AppLanguage {
    val CATALOGS = setOf("en", "es", "ja", "de", "pt", "fr", "ko")

    private fun supportedLanguage(tag: String?): String? =
        tag?.split('-', '_', limit = 2)?.first()?.lowercase()?.takeIf { it in CATALOGS }

    fun catalog(tag: String?): String = supportedLanguage(tag) ?: "en"

    /** The server parses language and region from this one resolved Accept-Language tag. */
    fun requestTag(tags: List<String>): String =
        webTag(catalog(tags.firstOrNull()), detectRegion(tags).orEmpty())

    /** A null value selects the international number, date and hour formats. */
    fun formatTag(tags: List<String>): String? {
        val language = supportedLanguage(tags.firstOrNull()) ?: return null
        val region = detectRegion(tags) ?: return null
        return webTag(language, region)
    }

    /** Device region from the first matching raw language tag with an ASCII region subtag. */
    fun detectRegion(tags: List<String>): String? {
        fun String.asciiLetters() = all { it in 'A'..'Z' || it in 'a'..'z' }
        fun String.isLanguage() = length in 2..8 && asciiLetters()
        val primary = tags.firstOrNull()?.split('-', '_', limit = 2)?.first() ?: return null
        if (!primary.isLanguage()) return null
        val language = primary.lowercase()
        for (tag in tags) {
            val parts = tag.split('-', '_')
            val rawLanguage = parts.first()
            if (!rawLanguage.isLanguage() || rawLanguage.lowercase() != language) continue
            // After any extlangs and script, the next subtag is the only possible region.
            fun lettersAt(index: Int, length: Int): Boolean =
                parts.getOrNull(index)?.let { it.length == length && it.asciiLetters() } == true
            var index = 1
            while (primary.length <= 3 && index <= 3 && lettersAt(index, 3)) index++
            if (lettersAt(index, 4)) index++
            if (lettersAt(index, 2)) return parts[index].uppercase().takeIf { it in RegionalPolicy.managedRegions }
        }
        return null
    }

    /** The tag a WebView reports for a system locale: language and country, no script. */
    fun webTag(language: String, country: String): String = if (country.isEmpty()) language else "$language-$country"
}
