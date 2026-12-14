package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The tab bar's labels on the smallest supported window, 320×480 dp (#3395, AK 2026-12-09; spec BA-8): one form for the
 * whole bar, the full labels when they all fit on one line in both weights, else the short labels, else icons only; no
 * label on more than one line, cut or ellipsized, whichever tab is selected, at font scales 1.0, 1.3 and 2.0 in every
 * catalog; each tab's accessible name is its full label in every form; German's Locations label is "Favoriten".
 * The expected texts are written out here, so a change of a catalog shows up as a failure. Images go to build/tab-labels-fit/.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class TabLabelsFitTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val out = File(File(System.getProperty("tw.projectDir")!!), "build/tab-labels-fit").apply { mkdirs() }

    /** A catalog's full labels (the accessible names) and short labels, in the bar's order. */
    private class Catalog(val name: String, val full: List<String>, val short: List<String>)

    private val ko = Catalog("ko", listOf("즐겨찾기", "시간별날씨", "일별날씨", "대기정보"), listOf("즐겨찾기", "시간별", "일별", "대기"))
    private val en = Catalog("en", listOf("Locations", "Hourly", "Daily", "AQI"), listOf("Places", "Hourly", "Daily", "AQI"))
    private val ja = Catalog("ja", listOf("お気に入り", "時間ごとの天気", "日ごとの天気", "空気質指数"), listOf("お気に入り", "時間別", "日別", "大気"))
    private val de = Catalog("de", listOf("Favoriten", "Stündlich", "Täglich", "AQI"), listOf("Orte", "Std.", "Tage", "AQI"))
    private val es = Catalog("es", listOf("Ubicaciones", "Por hora", "Por día", "ICA"), listOf("Lugares", "Horas", "Días", "ICA"))
    private val fr = Catalog("fr", listOf("Lieux", "Par heure", "Par jour", "IQA"), listOf("Lieux", "Heures", "Jours", "IQA"))
    private val pt = Catalog("pt", listOf("Locais", "Por hora", "Por dia", "IQA"), listOf("Locais", "Horas", "Dias", "IQA"))

    private enum class Form { FULL, SHORT, NONE }

    // Every catalog at the default text size on the smallest window: only Japanese's full labels are too long.
    @Test @Config(qualifiers = "ko-rKR-w320dp-h480dp-port", fontScale = 1f) fun korean100() = check(ko, 1f, Form.FULL)
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 1f) fun english100() = check(en, 1f, Form.FULL)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 1f) fun japanese100() = check(ja, 1f, Form.SHORT)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 1f) fun german100() = check(de, 1f, Form.FULL)
    @Test @Config(qualifiers = "es-rES-w320dp-h480dp-port", fontScale = 1f) fun spanish100() = check(es, 1f, Form.FULL)
    @Test @Config(qualifiers = "fr-rFR-w320dp-h480dp-port", fontScale = 1f) fun french100() = check(fr, 1f, Form.FULL)
    @Test @Config(qualifiers = "pt-rBR-w320dp-h480dp-port", fontScale = 1f) fun portuguese100() = check(pt, 1f, Form.FULL)

    // Font scale 1.3: Japanese keeps its short labels, the others their full ones.
    @Test @Config(qualifiers = "ko-rKR-w320dp-h480dp-port", fontScale = 1.3f) fun korean130() = check(ko, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 1.3f) fun english130() = check(en, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 1.3f) fun japanese130() = check(ja, 1.3f, Form.SHORT)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 1.3f) fun german130() = check(de, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "es-rES-w320dp-h480dp-port", fontScale = 1.3f) fun spanish130() = check(es, 1.3f, Form.SHORT)
    @Test @Config(qualifiers = "fr-rFR-w320dp-h480dp-port", fontScale = 1.3f) fun french130() = check(fr, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "pt-rBR-w320dp-h480dp-port", fontScale = 1.3f) fun portuguese130() = check(pt, 1.3f, Form.FULL)

    // Font scale 2.0: short labels in English, German and Chinese; Korean's and Japanese's short ones do not fit either.
    @Test @Config(qualifiers = "ko-rKR-w320dp-h480dp-port", fontScale = 2f) fun korean200() = check(ko, 2f, Form.NONE)
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 2f) fun english200() = check(en, 2f, Form.SHORT)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 2f) fun japanese200() = check(ja, 2f, Form.NONE)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 2f) fun german200() = check(de, 2f, Form.SHORT)
    @Test @Config(qualifiers = "es-rES-w320dp-h480dp-port", fontScale = 2f) fun spanish200() = check(es, 2f, Form.NONE)
    @Test @Config(qualifiers = "fr-rFR-w320dp-h480dp-port", fontScale = 2f) fun french200() = check(fr, 2f, Form.SHORT)
    @Test @Config(qualifiers = "pt-rBR-w320dp-h480dp-port", fontScale = 2f) fun portuguese200() = check(pt, 2f, Form.SHORT)

    /** German Locations is "Favoriten" (#3395; the imported text is "Orte"), also as the startup page's value. */
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port")
    fun germanLocationsIsFavoriten() {
        assertEquals("Favoriten", forecastTexts(rule.activity)["LOC_SAVED_LOCATIONS"])
        ShellFit.show(rule, Theme.LIGHT, "KR")
        assertEquals(listOf("Favoriten"), name(Tab.LOCATIONS))
        assertEquals("Favoriten", label(Tab.LOCATIONS)?.layoutInput?.text?.text)
    }

    /**
     * CODEX-3396-1: TalkBack reads the platform's AccessibilityNodeInfo. Each tab is one node whose content description is its
     * full label, with no text and no child nodes (a child's description or text would be read with it), the Tab role, its
     * selection and a click; full labels, short labels and icons only.
     */
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 1f) fun englishFullIsOneNodePerTab() = platformNodes(en, Form.FULL)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 2f) fun germanShortIsOneNodePerTab() = platformNodes(de, Form.SHORT)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 2f) fun japaneseIconsOnlyIsOneNodePerTab() = platformNodes(ja, Form.NONE)

    private fun platformNodes(catalog: Catalog, form: Form) {
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(true)
        }
        ShellFit.show(rule, Theme.LIGHT, "KR")
        val compose = (rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0) as android.view.ViewGroup).getChildAt(0)
        val problems = mutableListOf<String>()
        for (tab in Tab.entries) {
            val id = rule.onNodeWithTag(ShellTags.tab(tab)).fetchSemanticsNode().id
            var info: android.view.accessibility.AccessibilityNodeInfo? = null
            rule.runOnUiThread { info = compose.accessibilityNodeProvider!!.createAccessibilityNodeInfo(id) }
            val node = info ?: error("no node for $tab")
            val name = catalog.full[tab.ordinal]
            if (node.contentDescription?.toString() != name) problems += "$tab: content description ${node.contentDescription}, not $name"
            if (!node.text.isNullOrEmpty()) problems += "$tab: text \"${node.text}\" beside the name"
            if (node.childCount != 0) problems += "$tab: ${node.childCount} child nodes"
            if (node.isSelected != (tab == Tab.HOURLY)) problems += "$tab: selected ${node.isSelected}"
            // Compose leaves the selected tab unclickable for services (it is already selected); the others take a click.
            if (tab != Tab.HOURLY && !node.isClickable) problems += "$tab: not clickable"
            if (androidx.core.view.accessibility.AccessibilityNodeInfoCompat.wrap(node).roleDescription.isNullOrEmpty()) problems += "$tab: no role description"
            val box = android.graphics.Rect().also { node.getBoundsInScreen(it) }
            val min = with(rule.density) { 48.dp.roundToPx() }
            if (box.width() < min || box.height() < min) problems += "$tab: $box smaller than 48 dp"
        }
        assertEquals(emptyList(), problems, "${catalog.name} ($form)")
    }

    /**
     * CODEX-3396-4: on one screen, the bar's form follows a new width, a new font scale and Bold Text (the font weight
     * adjustment, through the font resolver as Compose builds it from the configuration), each time the longest form
     * that fits; no label is ever on two lines or cut, and the bar is 48 dp only with icons only. The German steps include
     * the width where Bold Text alone makes "Favoriten" one pixel too wide (219 dp at mdpi: the Row makes the first tab 54 px,
     * which leaves 46 px inside its 4 dp padding; "Favoriten" is 46 px regular and 47 px bold).
     */
    @Test @Config(qualifiers = "de-rDE-w411dp-h891dp-port")
    fun oneScreenFollowsTheWidthTheFontScaleAndBoldText() = runtime(de, listOf(
        Step(411.dp, 1f, false, Form.FULL),
        Step(219.dp, 1f, false, Form.FULL),
        Step(219.dp, 1f, true, Form.SHORT),
        Step(219.dp, 1f, false, Form.FULL),
        Step(220.dp, 1f, true, Form.FULL),
        Step(150.dp, 1f, false, Form.SHORT),
        Step(320.dp, 1.5f, false, Form.FULL),
        Step(320.dp, 1.8f, false, Form.SHORT),
        Step(150.dp, 2f, false, Form.NONE),
        Step(150.dp, 2f, true, Form.NONE),
        Step(320.dp, 2f, true, Form.SHORT),
        Step(411.dp, 1f, false, Form.FULL),
    ))

    /**
     * CODEX-3396-3: each label is compared with its own tab, as wide as the Row makes it. At 225 dp (mdpi) the Row gives the
     * first tab 57 px and the others 56 px, and "Locations" fits only the wider first tab; at 226 dp the first tab is 56 px
     * and the full labels no longer fit, while a test against the narrowest tab would have chosen the short labels at both.
     * The same holds for "Places" between 165 dp (42 px first tab) and 166 dp (41 px).
     */
    @Test @Config(qualifiers = "en-rUS-w411dp-h891dp-port")
    fun eachLabelIsComparedWithItsOwnTab() = runtime(en, listOf(
        Step(225.dp, 1f, false, Form.FULL),
        Step(226.dp, 1f, false, Form.SHORT),
        Step(225.dp, 1f, false, Form.FULL),
        Step(165.dp, 1f, false, Form.SHORT),
        Step(166.dp, 1f, false, Form.NONE),
    ))

    private class Step(val width: Dp, val scale: Float, val bold: Boolean, val form: Form)

    private fun runtime(catalog: Catalog, steps: List<Step>) {
        var width by mutableStateOf(steps.first().width)
        var scale by mutableStateOf(steps.first().scale)
        var bold by mutableStateOf(steps.first().bold)
        val state = ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "1.1.1", emptyMap())
        rule.setContent {
            val context = LocalContext.current
            val resolver = remember(bold) {
                createFontFamilyResolver(if (!bold) context else context.createConfigurationContext(
                    Configuration(context.resources.configuration).apply { fontWeightAdjustment = 300 }))
            }
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale), LocalFontFamilyResolver provides resolver) {
                Box(Modifier.width(width)) { TodayWeatherShell(state, onRefresh = {}, onMenuRow = {}, onExit = {}) }
            }
        }
        val problems = mutableListOf<String>()
        for (step in steps) {
            width = step.width; scale = step.scale; bold = step.bold
            rule.waitForIdle()
            val at = "${step.width} at ${step.scale}${if (step.bold) " bold" else ""}"
            val shown = Tab.entries.map { label(it) }
            val texts = shown.map { it?.layoutInput?.text?.text ?: "" }
            val form = when {
                shown.all { it == null } -> Form.NONE
                texts == catalog.full -> Form.FULL
                texts == catalog.short -> Form.SHORT
                else -> null
            }
            if (form != step.form) problems += "$at: $form $texts, not ${step.form}"
            for ((tab, layout) in Tab.entries.zip(shown)) if (layout != null) cut(layout)?.let { problems += "$at: $tab $it" }
            val heightDp = with(rule.density) { rule.onNodeWithTag(ShellTags.TAB_MENU).fetchSemanticsNode().boundsInRoot.height.toDp() }
            if ((form == Form.NONE) != (kotlin.math.abs(heightDp.value - 48f) < 0.5f)) problems += "$at: bar $heightDp high for $form"
        }
        assertEquals(emptyList(), problems, catalog.name)
    }

    private fun check(catalog: Catalog, scale: Float, expected: Form? = null) {
        ShellFit.show(rule, Theme.LIGHT, "KR")
        val problems = mutableListOf<String>()
        val forms = mutableSetOf<Form>()
        val heights = mutableSetOf<Int>()
        // Each tab selected in turn, so every label is checked in the regular and the selected (semibold) weight.
        for (selected in Tab.entries) {
            rule.onNodeWithTag(ShellTags.tab(selected)).performClick()
            rule.waitForIdle()
            heights += rule.onNodeWithTag(ShellTags.TAB_MENU).fetchSemanticsNode().boundsInRoot.height.toInt()
            val shown = Tab.entries.map { tab -> label(tab) }
            val texts = shown.map { it?.layoutInput?.text?.text ?: "" }
            val form = when {
                shown.all { it == null } -> Form.NONE
                texts == catalog.full -> Form.FULL
                texts == catalog.short -> Form.SHORT
                else -> null
            }
            if (form == null) problems += "${selected.name} selected: not one form for the bar: $texts" else forms += form
            for ((tab, layout) in Tab.entries.zip(shown)) {
                if (layout != null) cut(layout)?.let { problems += "${selected.name} selected: ${tab.name} \"${layout.layoutInput.text}\" $it" }
                val text = rule.onNodeWithTag(ShellTags.tab(tab)).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)
                if (text != null) problems += "${selected.name} selected: ${tab.name} has text $text beside its name"
                val accessible = name(tab)
                if (accessible != listOf(catalog.full[tab.ordinal])) {
                    problems += "${selected.name} selected: ${tab.name}'s accessible name is $accessible, not \"${catalog.full[tab.ordinal]}\""
                }
            }
        }
        val image = rule.onNodeWithTag(ShellTags.TAB_MENU).captureToImage().asAndroidBitmap()
        File(out, "${catalog.name}-$scale.png").outputStream().use { image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        assertEquals(emptyList(), problems, "${catalog.name} at $scale")
        assertEquals(1, forms.size, "one form whichever tab is selected: $forms")
        assertEquals(1, heights.size, "one bar height whichever tab is selected: $heights")
        if (expected != null) assertEquals(expected, forms.single(), "${catalog.name} at $scale")
        val bar = rule.onNodeWithTag(ShellTags.TAB_MENU).fetchSemanticsNode().boundsInRoot
        val heightDp = with(rule.density) { bar.height.toDp() }
        // The bar's height follows the form: icons only, it is the 48 dp target; with a label line, taller.
        if (forms.single() == Form.NONE) assertEquals(48f, heightDp.value, 0.5f, "icons only") else assertTrue(heightDp > 48.dp, "a label line: $heightDp")
    }

    /** The bar's height takes the tallest label line across both regular and selected weights, independent of selection. */
    @Test
    fun barHeightUsesBothWeightsRegardlessOfSelection() {
        val metrics = TabBarMetrics(
            full = List(4) { androidx.compose.ui.unit.IntSize(20, 12) to androidx.compose.ui.unit.IntSize(24, 18) },
            short = List(4) { androidx.compose.ui.unit.IntSize(10, 12) to androidx.compose.ui.unit.IntSize(12, 16) },
            glyphPx = 24,
            paddingPx = 4,
            verticalPaddingPx = 6,
            targetPx = 48,
        )
        assertEquals(54, metrics.at(400).heightPx)
    }

    /** The tab's label as it is laid out ([tabLabel]: its text node in the unmerged tree, CODEX-3396-6); null with icons only. */
    private fun label(tab: Tab): TextLayoutResult? = tabLabel(rule, tab)

    /** What TalkBack announces as the tab's name: its merged content description. */
    private fun name(tab: Tab): List<String>? =
        rule.onNodeWithTag(ShellTags.tab(tab)).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)

    /** Why the label is not whole on one line: more lines, a cut or an ellipsis; null when it is. */
    private fun cut(layout: TextLayoutResult): String? {
        return when {
            layout.lineCount != 1 -> "is laid out on ${layout.lineCount} lines"
            layout.isLineEllipsized(0) -> "is ellipsized"
            layout.hasVisualOverflow || layout.multiParagraph.didExceedMaxLines ->
                "is cut (${layout.multiParagraph.intrinsics.maxIntrinsicWidth} wide in ${layout.size})"
            else -> null
        }
    }
}
