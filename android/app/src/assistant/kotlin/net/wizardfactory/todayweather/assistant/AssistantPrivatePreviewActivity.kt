package net.wizardfactory.todayweather.assistant

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import net.wizardfactory.todayweather.TodayWeatherApp
import net.wizardfactory.todayweather.core.domain.assistant.AssistantAnswer
import net.wizardfactory.todayweather.core.domain.assistant.AssistantGap
import net.wizardfactory.todayweather.core.domain.assistant.AssistantRead
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.AppStateStore
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place

/** One-shot UI request capability. It carries no saved ID, coordinates, labels or results. */
internal object AssistantPreviewRequests {
    private data class Entry(val request: AssistantRead, val expiresAt: Long)
    private val requests = linkedMapOf<String, Entry>()

    @Synchronized
    fun create(context: Context, request: AssistantRead): PendingIntent {
        val now = SystemClock.elapsedRealtime()
        requests.entries.removeAll { it.value.expiresAt <= now }
        while (requests.size >= 32) requests.remove(requests.keys.first())
        val id = UUID.randomUUID().toString()
        requests[id] = Entry(request, now + 120_000)
        val intent = Intent(context, AssistantPrivatePreviewActivity::class.java)
            .setData(Uri.fromParts("tw-private-preview", id, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
    }

    @Synchronized
    fun take(id: String?): AssistantRead? =
        id?.let(requests::remove)?.takeIf { it.expiresAt > SystemClock.elapsedRealtime() }?.request
}

/** Keeps the exact saved lifetime and snapshot inside the app, including across a row reorder. */
internal class SavedPreviewChoice(val key: String, val place: Place) {
    fun resolve(state: AppState?): Place? {
        val rows = state?.pushPlaces ?: return null
        if (rows.size != state.places.size) return null
        val index = rows.indices.filter { rows[it].key == key }.singleOrNull() ?: return null
        return state.places[index].takeIf { it == place && !it.currentPosition && !it.disable && it.location != null }
    }
}

class AssistantPrivatePreviewActivity : ComponentActivity() {
    private val runtime by lazy { AndroidAssistant.forApp(application as TodayWeatherApp) }
    private val keyguard by lazy { getSystemService(KeyguardManager::class.java) }
    private lateinit var request: AssistantRead
    private var readJob: Job? = null
    private var authenticatedUntil = 0L
    private var dialog: AlertDialog? = null

    private val credential = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (it.resultCode != RESULT_OK || keyguard.isDeviceLocked) {
            finish()
        } else {
            authenticatedUntil = SystemClock.elapsedRealtime() + 60_000
            if (request.places.single().device == "saved") selectSaved() else readCurrent()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val pending = AssistantPreviewRequests.take(intent.data?.schemeSpecificPart)
        if (pending == null || keyguard.isDeviceLocked || !keyguard.isDeviceSecure) {
            finish()
            return
        }
        request = pending
        show(copy().consent, copy().allow, confirm = ::requestAuthentication)
    }

    @Suppress("DEPRECATION")
    private fun requestAuthentication() {
        val prompt = keyguard.createConfirmDeviceCredentialIntent(localPlace(), copy().consent)
        if (prompt == null) finish() else credential.launch(prompt)
    }

    private fun activeGrant() = !keyguard.isDeviceLocked && keyguard.isDeviceSecure &&
        SystemClock.elapsedRealtime() < authenticatedUntil && !isFinishing

    private fun locationPermission() = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun selectSaved() {
        lifecycleScope.launch {
            val state = withContext(Dispatchers.IO) { AppStateStore.readSnapshot(this@AssistantPrivatePreviewActivity) }
            val saved = state?.pushPlaces?.zip(state.places)?.mapNotNull { (row, place) ->
                SavedPreviewChoice(row.key, place).takeIf { it.resolve(state) != null }
            }.orEmpty()
            if (!activeGrant() || saved.isEmpty()) return@launch unavailable()
            val labels = saved.map { it.place.name ?: it.place.address ?: localPlace() }.toTypedArray()
            dialog = AlertDialog.Builder(this@AssistantPrivatePreviewActivity).setTitle(localPlace())
                .setItems(labels) { _, index ->
                    val selected = saved[index]
                    read(selected.place) { activeGrant() && selected.resolve(AppStateStore.readSnapshot(this@AssistantPrivatePreviewActivity)) != null }
                }.setNegativeButton(android.R.string.cancel) { _, _ -> finish() }
                .setOnCancelListener { finish() }.showSecure()
        }
    }

    private fun readCurrent() {
        lifecycleScope.launch {
            if (!activeGrant() || !locationPermission()) return@launch unavailable()
            val point = currentPoint() ?: return@launch unavailable()
            if (!activeGrant() || !locationPermission()) return@launch unavailable()
            read(Place(true, false, location = point)) { activeGrant() && locationPermission() }
        }
    }

    @SuppressLint("MissingPermission")
    private suspend fun currentPoint(): Location? = withTimeoutOrNull(12_000) {
        val manager = getSystemService(LocationManager::class.java)
        if (!manager.isLocationEnabled) return@withTimeoutOrNull null
        val provider = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)
            .firstOrNull { manager.isProviderEnabled(it) } ?: return@withTimeoutOrNull null
        try {
            suspendCancellableCoroutine { continuation ->
                val signal = CancellationSignal()
                continuation.invokeOnCancellation { signal.cancel() }
                manager.getCurrentLocation(provider, signal, mainExecutor) { point ->
                    val age = SystemClock.elapsedRealtimeNanos() - (point?.elapsedRealtimeNanos ?: 0L)
                    continuation.resume(point?.takeIf { age in 0L..60_000_000_000L }?.let { Location(it.latitude, it.longitude) })
                }
            }
        } catch (_: SecurityException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun read(place: Place, validate: suspend () -> Boolean) {
        readJob = lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) { runtime.privateRead(request, place, validate) }
            if (!activeGrant()) finish() else show(runtime.phrases.summary(result, request.language))
        }
    }

    private fun unavailable() {
        val result = AssistantAnswer("permission_required", gaps = listOf(AssistantGap("unavailable_position")))
        show(runtime.phrases.summary(result, request.language))
    }

    private fun show(text: String, positive: String? = null, confirm: (() -> Unit)? = null) {
        val builder = AlertDialog.Builder(this).setTitle(localPlace()).setMessage(text).setOnCancelListener { finish() }
        if (positive == null) builder.setPositiveButton(android.R.string.ok) { _, _ -> finish() }
        else builder.setPositiveButton(positive) { _, _ -> confirm?.invoke() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> finish() }
        dialog = builder.showSecure()
    }

    private fun AlertDialog.Builder.showSecure(): AlertDialog = create().apply {
        checkNotNull(window).addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        show()
    }

    override fun onDestroy() {
        readJob?.cancel()
        dialog?.dismiss()
        super.onDestroy()
    }

    private fun localPlace() = runtime.phrases.phrase(request.language, "labels", "privateLocation")
    private data class Copy(val consent: String, val allow: String)

    private fun copy() = when (request.language) {
        "es" -> Copy("¿Usar tu ubicación exacta con el servicio meteorológico y mostrar el resultado en TodayWeather?", "Continuar")
        "ja" -> Copy("正確な位置を天気サービスに送信し、結果をTodayWeatherで表示しますか？", "続ける")
        "de" -> Copy("Genauen Standort für den Wetterdienst verwenden und das Ergebnis in TodayWeather anzeigen?", "Fortfahren")
        "pt" -> Copy("Usar a sua localização exata com o serviço de meteorologia e mostrar o resultado no TodayWeather?", "Continuar")
        "fr" -> Copy("Utiliser votre position exacte pour le service météo et afficher le résultat dans TodayWeather ?", "Continuer")
        "ko" -> Copy("날씨 서비스에 정확한 위치를 보내고 TodayWeather에서 결과를 볼까요?", "계속")
        else -> Copy("Use your exact location with the weather service and show the result in TodayWeather?", "Continue")
    }
}
