package net.wizardfactory.todayweather.core.data

import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/** Gets the body of a URL sent with [headers]; throws [HttpStatusException] for an error status, IOException otherwise. */
fun interface HttpGet {
    suspend fun get(url: String, headers: Map<String, String>): String

    /** A single exchange, including when the origin asks for an immediate retry. */
    suspend fun getOnce(url: String, headers: Map<String, String>): String = get(url, headers)
}

/** An error status, as `$http` reports it to `_retryGetHttp` (`err.code = status`). */
class HttpStatusException(val code: Int) : IOException("HTTP $code")

/**
 * [HttpGet] over OkHttp with the Cordova app's timeout of [timeoutMs] per attempt (`_getHttp(url, timeout)`: 10 s,
 * 20 s for the photo feed). Like `$http`'s timeout it bounds the whole request; OkHttp's 10-second connect, read and
 * write limits are off, so they cannot end a slower answer first. Cancelling the caller cancels the call, so a slower
 * attempt ends when another has answered.
 */
class OkHttpGet(timeoutMs: Long) : HttpGet {
    private val client = OkHttpClient.Builder()
        .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
        .connectTimeout(0, TimeUnit.MILLISECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val singleAttemptClient by lazy {
        client.newBuilder().retryOnConnectionFailure(false).followRedirects(false)
            .addNetworkInterceptor { chain ->
                val response = chain.proceed(chain.request())
                // OkHttp may otherwise follow up a 503 with Retry-After: 0.
                if (!response.isSuccessful) {
                    response.close()
                    throw HttpStatusException(response.code)
                }
                response
            }.build()
    }

    override suspend fun get(url: String, headers: Map<String, String>): String = request(client, url, headers)

    override suspend fun getOnce(url: String, headers: Map<String, String>): String = request(singleAttemptClient, url, headers)

    private suspend fun request(client: OkHttpClient, url: String, headers: Map<String, String>): String = suspendCancellableCoroutine { continuation ->
        val request = Request.Builder().url(url).apply { headers.forEach { (k, v) -> header(k, v) } }.build()
        val call = client.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                continuation.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                val body = runCatching {
                    response.use { if (it.isSuccessful) it.body.string() else throw HttpStatusException(it.code) }
                }
                body.fold(continuation::resume, continuation::resumeWithException)
            }
        })
    }
}

private sealed interface AttemptEvent<out T> {
    data class Settled<T>(val result: Result<T>) : AttemptEvent<T>
    data class LaunchNext(val generation: Int, val retryOf: Throwable?) : AttemptEvent<Nothing>
}

/**
 * Whether [error] is a transport failure that can clear on a short retry while the device reports a network (#3405):
 * a non-HTTP [IOException] other than a timeout ([InterruptedIOException], which covers OkHttp's call timeout and
 * [java.net.SocketTimeoutException]).
 */
internal fun isTransientIoFailure(error: Throwable): Boolean =
    error is IOException && error !is HttpStatusException && error !is InterruptedIOException

/**
 * `_retryGetHttp`: starts [attempt], and another [gapMs] later while none has settled, up to [attempts]; the first
 * attempt to settle decides, a failure included. When [maxTransientRetries] is positive and [shouldRetry] accepts a
 * failure, an already-in-flight attempt is allowed to finish and, if none remains, up to [maxTransientRetries] fast
 * failures schedule the next attempt after [retryDelayMs] within the [attempts] budget (#3405). The others are
 * cancelled, and must end when cancelled: the result returns once they have.
 */
internal suspend fun <T> firstSettled(
    attempts: Int,
    gapMs: Long,
    retryDelayMs: Long = 0L,
    maxTransientRetries: Int = 0,
    shouldRetry: (Throwable) -> Boolean = { false },
    attempt: suspend () -> T,
): Result<T> = coroutineScope {
    require(attempts >= 1) { "attempts must be positive: $attempts" }
    require(retryDelayMs >= 0L) { "retryDelayMs must be non-negative: $retryDelayMs" }
    require(maxTransientRetries >= 0) { "maxTransientRetries must be non-negative: $maxTransientRetries" }
    val events = Channel<AttemptEvent<T>>(Channel.UNLIMITED)
    var launched = 0
    var inFlight = 0
    var transientRetriesUsed = 0
    var nextLaunchJob: Job? = null
    var nextLaunchGen = 0

    fun scheduleNext(delayMs: Long, retryOf: Throwable?) {
        nextLaunchJob?.cancel()
        val gen = ++nextLaunchGen
        nextLaunchJob = launch {
            delay(delayMs)
            events.trySend(AttemptEvent.LaunchNext(gen, retryOf))
        }
    }

    fun startAttempt() {
        launched++
        inFlight++
        launch {
            val outcome = try {
                Result.success(attempt())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            }
            events.trySend(AttemptEvent.Settled(outcome))
        }
        if (launched < attempts) {
            scheduleNext(gapMs, retryOf = null)
        }
    }

    try {
        startAttempt()
        while (true) {
            when (val event = events.receive()) {
                is AttemptEvent.LaunchNext -> {
                    if (event.generation != nextLaunchGen) continue
                    if (event.retryOf != null && !shouldRetry(event.retryOf)) {
                        return@coroutineScope Result.failure(event.retryOf)
                    }
                    if (launched < attempts) {
                        startAttempt()
                    }
                }
                is AttemptEvent.Settled -> {
                    inFlight--
                    val error = event.result.exceptionOrNull()
                    if (error == null) {
                        return@coroutineScope event.result
                    }
                    val retryable = maxTransientRetries > 0 && shouldRetry(error)
                    if (!retryable) {
                        return@coroutineScope event.result
                    }
                    if (inFlight > 0) {
                        continue
                    }
                    if (transientRetriesUsed < maxTransientRetries && launched < attempts) {
                        transientRetriesUsed++
                        scheduleNext(retryDelayMs, retryOf = error)
                    } else {
                        return@coroutineScope event.result
                    }
                }
            }
        }
    } finally {
        coroutineContext.cancelChildren()
        events.close()
    }
    error("unreachable")
}
