package net.wizardfactory.todayweather

internal data class LauncherControl(val text: String?, val resourceId: String?, val canClick: Boolean)

// The pin sheet has a stable launcher instruction ID. Pixel Launcher exposes neither action's view ID.
private val launcherAddLabels = mapOf(
    "en-US" to setOf("Add to home screen", "Add automatically", "Add"),
    "es-ES" to setOf("Añadir a pantalla de inicio", "Añadir a la pantalla de inicio", "Añadir automáticamente", "Añadir"),
    "ja-JP" to setOf("ホーム画面に追加", "追加"),
    "de-DE" to setOf("Zum Startbildschirm hinzufügen", "Automatisch hinzufügen", "Hinzufügen"),
    "pt-BR" to setOf("Adicionar à tela inicial", "Adicionar automaticamente", "Adicionar"),
    "fr-FR" to setOf("Ajouter à l'écran d'accueil", "Ajouter automatiquement", "Ajouter"),
    "ko-KR" to setOf("홈 화면에 추가", "추가"),
)

internal fun storePinActionIndex(
    pkg: String,
    locale: String,
    controls: List<LauncherControl>,
    cancelLabel: String? = null,
): Int? {
    if (pkg != "com.google.android.apps.nexuslauncher" && pkg != "com.android.launcher3") return null
    if (controls.none { it.resourceId == "$pkg:id/widget_drag_instruction" }) return null
    val labels = cancelLabel?.let(::setOf) ?: launcherAddLabels.getValue(locale)
    return controls.indices.singleOrNull { index ->
        val control = controls[index]
        val text = control.text?.trim()?.replace('’', '\'')
        control.canClick && labels.any { it.equals(text, ignoreCase = true) }
    }
}
