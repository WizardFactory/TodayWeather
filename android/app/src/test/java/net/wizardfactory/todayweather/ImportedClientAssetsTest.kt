package net.wizardfactory.todayweather

import java.io.File
import java.security.MessageDigest
import javax.xml.parsers.DocumentBuilderFactory
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Guards the assets copied from the Cordova client by tools/import_client_assets.py:
 * every copied or converted file is listed in the provenance record with its current hash,
 * and every locale defines the same strings as the default (English) catalog.
 */
class ImportedClientAssetsTest {
    private val appDir = File(System.getProperty("tw.projectDir") ?: "app")
    private val provenance = File(appDir, "provenance/client-assets.json")

    private fun sha256(file: File): String =
        MessageDigest.getInstance("SHA-256").digest(file.readBytes()).joinToString("") { "%02x".format(it) }

    private fun stringNames(file: File): Set<String> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file)
        val nodes = doc.getElementsByTagName("string")
        return (0 until nodes.length).map { nodes.item(it).attributes.getNamedItem("name").nodeValue }.toSet()
    }

    @Test
    fun everyLocaleHasTheDefaultCatalogKeys() {
        val res = File(appDir, "src/main/res")
        val default = stringNames(File(res, "values/client_strings.xml"))
        assertTrue("default catalog is empty", default.size > 300)
        val dirs = setOf("values", "values-ko", "values-ja", "values-de", "values-es", "values-fr", "values-pt")
        assertEquals(dirs, res.listFiles()!!.filter { File(it, "client_strings.xml").isFile }.map { it.name }.toSet())
        for (dir in dirs) {
            assertEquals(dir, default, stringNames(File(res, "$dir/client_strings.xml")))
        }
    }

    @Test
    fun provenanceCoversEveryImportedFileWithItsHash() {
        assertTrue("missing ${provenance.path}", provenance.isFile)
        val files = JSONObject(provenance.readText()).getJSONArray("files")
        val recorded = mutableMapOf<String, String>()
        for (i in 0 until files.length()) {
            val entry = files.getJSONObject(i)
            for (key in listOf("source", "commit", "source_sha256", "output", "output_sha256")) {
                assertTrue("$key missing in $entry", entry.optString(key).isNotEmpty())
            }
            recorded[entry.getString("output")] = entry.getString("output_sha256")
        }
        val imported = File(appDir, "src/main/assets/img").walkTopDown().filter { it.isFile }.toList() +
            File(appDir, "src/main/assets/data/towns.json") +
            File(appDir, "src/main/res").listFiles()!!.map { File(it, "client_strings.xml") }.filter { it.isFile } +
            File(appDir, "src/main/res/font/material_icons.ttf") +
            File(appDir, "src/main/res").listFiles()!!.map { File(it, "ic_launcher.png") }.filter { it.isFile } +
            File(appDir, "src/main/res/drawable-nodpi/splash_icon.png")
        assertEquals(342 + 1 + 7 + 1 + 6 + 1, imported.size)
        for (file in imported) {
            val rel = file.relativeTo(appDir).invariantSeparatorsPath
            assertEquals("hash of $rel", recorded[rel], sha256(file))
        }
        assertEquals(imported.size, recorded.size)
    }

    /**
     * The native-only usage analytics texts (analytics default-on, 2026-11-24) beside the imported catalogs: the same
     * names in every app locale, none of them an imported key, and no file the import tool writes.
     */
    @Test
    fun nativeAnalyticsStringsStayOutsideTheImport() {
        val res = File(appDir, "src/main/res")
        val names = setOf("analytics_label", "analytics_on", "analytics_off", "analytics_detail", "analytics_turn_off", "analytics_turn_on",
            "analytics_consent_detail", "analytics_consent_deny", "analytics_consent_allow")
        val imported = stringNames(File(res, "values/client_strings.xml"))
        for (dir in mobileValueDirectories) {
            assertEquals(dir, names, stringNames(File(res, "$dir/analytics_strings.xml")))
        }
        assertTrue(names.none { it in imported })
        val files = JSONObject(provenance.readText()).getJSONArray("files")
        for (i in 0 until files.length()) {
            val output = files.getJSONObject(i).getString("output")
            assertTrue(output, !output.endsWith("analytics_strings.xml"))
        }
    }

    /**
     * The opt-in regions' consent popup (AK 2026-11-24): en, ko and ja keep the imported Cordova texts word for word; de,
     * es, fr and pt use independently maintained translations.
     */
    @Test
    fun theConsentTextsKeepTheCordovaWordingOrTranslateIt() {
        val res = File(appDir, "src/main/res")
        val pairs = mapOf("analytics_consent_detail" to "LOC_ANALYTICS_DETAIL", "analytics_consent_deny" to "LOC_ANALYTICS_DENY",
            "analytics_consent_allow" to "LOC_ANALYTICS_ALLOW")
        val english = stringValues(File(res, "values/client_strings.xml"))
        for (dir in mobileValueDirectories) {
            val native = stringValues(File(res, "$dir/analytics_strings.xml"))
            val imported = if (dir in listOf("values", "values-ko", "values-ja"))
                stringValues(File(res, "$dir/client_strings.xml")) else null
            for ((name, key) in pairs) {
                if (imported != null) {
                    assertEquals("$dir $name", imported[key], native[name])
                } else {
                    assertTrue("$dir $name is translated", native[name] != english[key] && !native[name].isNullOrBlank())
                }
            }
        }
    }

    @Test
    fun nativeAppWidgetAndRegionalResourcesCoverTheSevenMobileLanguages() {
        val res = File(appDir, "src/main/res")
        val formats = Regex("""%\d+\$[sd]""")
        for (name in listOf("analytics_strings", "link_strings", "widget_configuration", "widget_display", "regional")) {
            val base = stringValues(File(res, "values/$name.xml"))
            for (dir in mobileValueDirectories.drop(1)) {
                // Korean overrides the default alias with a deliberate line break for the narrow expired card.
                val localized = stringValues(File(res, "$dir/$name.xml")).filterKeys {
                    dir != "values-ko" || name != "widget_display" || it != "widget_display_expired_card"
                }
                assertEquals("$dir/$name", base.keys, localized.keys)
                for ((key, text) in base) {
                    fun arguments(value: String) = formats.findAll(value).map { it.value }.toList().sorted()
                    assertEquals("$dir/$name/$key", arguments(text), arguments(localized.getValue(key)))
                }
            }
        }
        assertTrue(res.listFiles().orEmpty().none { it.name.startsWith("values-zh") && it.listFiles().orEmpty().any { file -> file.extension == "xml" } })
    }

    private val mobileValueDirectories = listOf("values", "values-ko", "values-ja", "values-de", "values-es", "values-fr", "values-pt")

    /**
     * The tab bar's native labels (#3395, AK 2026-12-09): the same names in every app locale, none an imported key, no file
     * the import tool writes. `saved_locations` is the imported `LOC_SAVED_LOCATIONS` word for word except in German, the
     * one recorded deviation: "Favoriten" for the imported catalog's "Orte" (#2613), which stays German's short label.
     */
    @Test
    fun nativeTabLabelsStayOutsideTheImportAndDifferOnlyInGerman() {
        val res = File(appDir, "src/main/res")
        val names = setOf("saved_locations", "tab_short_locations", "tab_short_hourly", "tab_short_daily", "tab_short_air")
        assertTrue(names.none { it in stringNames(File(res, "values/client_strings.xml")) })
        val deviations = mapOf("values-de" to "Favoriten")
        for (dir in mobileValueDirectories) {
            val native = stringValues(File(res, "$dir/tab_strings.xml"))
            assertEquals(dir, names, native.keys)
            assertTrue("$dir: no empty label", native.values.none { it.isBlank() })
            val imported = stringValues(File(res, "$dir/client_strings.xml"))["LOC_SAVED_LOCATIONS"]
            assertEquals(dir, deviations[dir] ?: imported, native["saved_locations"])
        }
        assertTrue(res.listFiles().orEmpty().none { it.name.startsWith("values-zh") })
        assertEquals("Orte", stringValues(File(res, "values-de/client_strings.xml"))["LOC_SAVED_LOCATIONS"])
        val files = JSONObject(provenance.readText()).getJSONArray("files")
        for (i in 0 until files.length()) assertTrue(!files.getJSONObject(i).getString("output").endsWith("tab_strings.xml"))
    }

    private fun stringValues(file: File): Map<String, String> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file)
        val nodes = doc.getElementsByTagName("string")
        return (0 until nodes.length).associate { nodes.item(it).attributes.getNamedItem("name").nodeValue to nodes.item(it).textContent }
    }

    /** The Ionicons font copied from the Cordova build (tools/import_cordova_fonts.py). */
    @Test
    fun cordovaFontsMatchTheirProvenance() {
        val files = JSONObject(File(appDir, "provenance/cordova-fonts.json").readText()).getJSONArray("files")
        assertEquals(1, files.length())
        val entry = files.getJSONObject(0)
        assertEquals("res/font/ionicons.ttf".let { "src/main/$it" }, entry.getString("output"))
        assertEquals(entry.getString("output_sha256"), sha256(File(appDir, entry.getString("output"))))
        assertTrue(entry.getString("license").startsWith("MIT"))
    }
}
