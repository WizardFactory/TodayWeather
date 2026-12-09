package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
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
    private val zhCN = Catalog("zh-CN", listOf("收藏夹", "每时间天气", "每日天气", "空气指数"), listOf("收藏", "逐时", "每日", "空气"))
    private val zhTW = Catalog("zh-TW", listOf("收藏夾", "每時間天氣", "每日天氣", "空氣指數"), listOf("收藏", "逐時", "每日", "空氣"))
    private val de = Catalog("de", listOf("Favoriten", "Stündlich", "Täglich", "AQI"), listOf("Orte", "Std.", "Tage", "AQI"))

    private enum class Form { FULL, SHORT, NONE }

    // Every catalog at the default text size on the smallest window: only Japanese's full labels are too long.
    @Test @Config(qualifiers = "ko-rKR-w320dp-h480dp-port", fontScale = 1f) fun korean100() = check(ko, 1f, Form.FULL)
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 1f) fun english100() = check(en, 1f, Form.FULL)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 1f) fun japanese100() = check(ja, 1f, Form.SHORT)
    @Test @Config(qualifiers = "zh-rCN-w320dp-h480dp-port", fontScale = 1f) fun simplifiedChinese100() = check(zhCN, 1f, Form.FULL)
    @Test @Config(qualifiers = "zh-rTW-w320dp-h480dp-port", fontScale = 1f) fun traditionalChinese100() = check(zhTW, 1f, Form.FULL)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 1f) fun german100() = check(de, 1f, Form.FULL)

    // Font scale 1.3: Japanese keeps its short labels, the others their full ones.
    @Test @Config(qualifiers = "ko-rKR-w320dp-h480dp-port", fontScale = 1.3f) fun korean130() = check(ko, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 1.3f) fun english130() = check(en, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 1.3f) fun japanese130() = check(ja, 1.3f, Form.SHORT)
    @Test @Config(qualifiers = "zh-rCN-w320dp-h480dp-port", fontScale = 1.3f) fun simplifiedChinese130() = check(zhCN, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "zh-rTW-w320dp-h480dp-port", fontScale = 1.3f) fun traditionalChinese130() = check(zhTW, 1.3f, Form.FULL)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 1.3f) fun german130() = check(de, 1.3f, Form.FULL)

    // Font scale 2.0: short labels in English, German and Chinese; Korean's and Japanese's short ones do not fit either.
    @Test @Config(qualifiers = "ko-rKR-w320dp-h480dp-port", fontScale = 2f) fun korean200() = check(ko, 2f, Form.NONE)
    @Test @Config(qualifiers = "en-rUS-w320dp-h480dp-port", fontScale = 2f) fun english200() = check(en, 2f, Form.SHORT)
    @Test @Config(qualifiers = "ja-rJP-w320dp-h480dp-port", fontScale = 2f) fun japanese200() = check(ja, 2f, Form.NONE)
    @Test @Config(qualifiers = "zh-rCN-w320dp-h480dp-port", fontScale = 2f) fun simplifiedChinese200() = check(zhCN, 2f, Form.SHORT)
    @Test @Config(qualifiers = "zh-rTW-w320dp-h480dp-port", fontScale = 2f) fun traditionalChinese200() = check(zhTW, 2f, Form.SHORT)
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port", fontScale = 2f) fun german200() = check(de, 2f, Form.SHORT)

    /** German "Niederlassungen" (a company's branch offices) is "Favoriten" (#3395), also as the startup page's value. */
    @Test @Config(qualifiers = "de-rDE-w320dp-h480dp-port")
    fun germanLocationsIsFavoriten() {
        assertEquals("Favoriten", forecastTexts(rule.activity)["LOC_SAVED_LOCATIONS"])
        ShellFit.show(rule, Theme.LIGHT, "KR")
        assertEquals(listOf("Favoriten"), name(Tab.LOCATIONS))
        assertEquals(listOf("Favoriten"), labels(Tab.LOCATIONS).map { it.text() })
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

    private fun check(catalog: Catalog, scale: Float, expected: Form? = null) {
        ShellFit.show(rule, Theme.LIGHT, "KR")
        val problems = mutableListOf<String>()
        val forms = mutableSetOf<Form>()
        // Each tab selected in turn, so every label is checked in the regular and the selected (semibold) weight.
        for (selected in Tab.entries) {
            rule.onNodeWithTag(ShellTags.tab(selected)).performClick()
            rule.waitForIdle()
            val shown = Tab.entries.map { tab -> labels(tab) }
            val texts = shown.map { nodes -> nodes.joinToString(" / ") { it.text() } }
            val form = when {
                shown.all { it.isEmpty() } -> Form.NONE
                texts == catalog.full -> Form.FULL
                texts == catalog.short -> Form.SHORT
                else -> null
            }
            if (form == null) problems += "${selected.name} selected: not one form for the bar: $texts" else forms += form
            for ((tab, nodes) in Tab.entries.zip(shown)) {
                for (node in nodes) cut(node)?.let { problems += "${selected.name} selected: ${tab.name} \"${node.text()}\" $it" }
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
        if (expected != null) assertEquals(expected, forms.single(), "${catalog.name} at $scale")
        val bar = rule.onNodeWithTag(ShellTags.TAB_MENU).fetchSemanticsNode().boundsInRoot
        val heightDp = with(rule.density) { bar.height.toDp() }
        // The bar's height follows the form: icons only, it is the 48 dp target; with a label line, taller.
        if (forms.single() == Form.NONE) assertEquals(48f, heightDp.value, 0.5f, "icons only") else assertTrue(heightDp > 48.dp, "a label line: $heightDp")
    }

    /** The tab's label texts: the unmerged text nodes under it, not its icon (an Ionicons glyph in the private use area). */
    private fun labels(tab: Tab): List<SemanticsNode> = rule.onAllNodes(
        hasAnyAncestor(hasTestTag(ShellTags.tab(tab))) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text),
        useUnmergedTree = true,
    ).fetchSemanticsNodes().filter { node -> node.text().any { it !in ''..'' } }

    /** What TalkBack announces as the tab's name: its merged content description. */
    private fun name(tab: Tab): List<String>? =
        rule.onNodeWithTag(ShellTags.tab(tab)).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)

    private fun SemanticsNode.text() = config[SemanticsProperties.Text].joinToString("") { it.text }

    /** Why the label is not whole on one line: more lines, a cut or an ellipsis; null when it is. */
    private fun cut(node: SemanticsNode): String? {
        val layouts = mutableListOf<TextLayoutResult>()
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
        val layout = layouts.firstOrNull() ?: return "has no text layout"
        return when {
            layout.lineCount != 1 -> "is laid out on ${layout.lineCount} lines"
            layout.isLineEllipsized(0) -> "is ellipsized"
            layout.hasVisualOverflow || layout.multiParagraph.didExceedMaxLines ->
                "is cut (${layout.multiParagraph.intrinsics.maxIntrinsicWidth} wide in ${layout.size})"
            else -> null
        }
    }
}
