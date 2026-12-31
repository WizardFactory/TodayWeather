package net.wizardfactory.todayweather.assistant

import java.io.IOException
import java.nio.ByteBuffer
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import net.wizardfactory.todayweather.core.domain.assistant.NativePlacesTransport
import net.wizardfactory.todayweather.core.domain.assistant.NativePublicPlaces
import net.wizardfactory.todayweather.core.domain.assistant.VerifiedNativePlaceGrant
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** Optional assembly point for the host's already-verified native place authorization. */
internal class AndroidNativePlaceAccess(
    private val origin: String,
    private val verifiedGrant: (audience: String) -> VerifiedNativePlaceGrant?,
    private val enabled: () -> Boolean = { false },
) {
    fun client(clock: () -> Instant, savedLabels: suspend () -> Collection<String>?) =
        NativePublicPlaces(origin, verifiedGrant, NativePlacesHttpsTransport(), enabled, clock, savedLabels)
}

private class NativePlacesHttpsTransport : NativePlacesTransport {
    private val client by lazy {
        OkHttpClient.Builder()
            .callTimeout(3, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .addNetworkInterceptor { chain ->
                val response = chain.proceed(chain.request())
                // Prevent HTTP follow-ups such as a 503 with Retry-After: 0.
                if (!response.isSuccessful) {
                    response.close()
                    throw IOException("Public location lookup failed")
                }
                response
            }
            .build()
    }

    override suspend fun post(endpoint: String, bearer: String, body: String): String? =
        suspendCancellableCoroutine { continuation ->
            val request = Request.Builder().url(endpoint)
                .header("Authorization", "Bearer $bearer")
                .header("Cache-Control", "no-store")
                .header("Accept", "application/json")
                .post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()
            val call = client.newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    continuation.resumeWithException(e)
                }

                override fun onResponse(call: Call, response: Response) {
                    val result = runCatching { response.use(::readBody) }
                    result.fold(continuation::resume, continuation::resumeWithException)
                }
            })
        }

    private fun readBody(response: Response): String? {
        if (response.code != 200 || !response.cacheControl.noStore) return null
        val body = response.body
        val type = body.contentType() ?: return null
        if (type.type != "application" || type.subtype != "json" || type.charset(Charsets.UTF_8) != Charsets.UTF_8 ||
            body.contentLength() > NativePublicPlaces.MAX_RESPONSE_BYTES) return null
        val source = body.source()
        if (source.request(NativePublicPlaces.MAX_RESPONSE_BYTES.toLong() + 1)) return null
        return Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(source.readByteArray())).toString()
    }
}
