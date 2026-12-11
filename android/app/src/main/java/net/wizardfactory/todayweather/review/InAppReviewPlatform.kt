package net.wizardfactory.todayweather.review

import android.app.Activity
import android.content.Context
import android.util.Log
import com.google.android.play.core.ktx.launchReview
import com.google.android.play.core.ktx.requestReview
import com.google.android.play.core.review.ReviewManagerFactory
import kotlinx.coroutines.CancellationException

/**
 * Abstraction over Google Play's In-App Review API (#3412).
 * Production wraps [ReviewManagerFactory]; device/capture tests substitute [NoOpInAppReviewPlatform].
 */
interface InAppReviewPlatform {
    /**
     * Requests a review flow and, if [canLaunch] still returns true on the main thread when ready,
     * launches it on [activity]. Never throws non-cancellation exceptions.
     */
    suspend fun requestAndLaunch(activity: Activity, canLaunch: () -> Boolean): Boolean
}

/** No-op platform used by device tests and store/manual screenshot captures so Play dialogs never appear. */
object NoOpInAppReviewPlatform : InAppReviewPlatform {
    override suspend fun requestAndLaunch(activity: Activity, canLaunch: () -> Boolean): Boolean = false
}

/** Production Google Play In-App Review client. */
class PlayInAppReviewPlatform(context: Context) : InAppReviewPlatform {
    private val appContext = context.applicationContext

    override suspend fun requestAndLaunch(activity: Activity, canLaunch: () -> Boolean): Boolean {
        return try {
            val manager = ReviewManagerFactory.create(appContext)
            val reviewInfo = manager.requestReview()
            if (activity.isFinishing || activity.isDestroyed || !canLaunch()) return false
            manager.launchReview(activity, reviewInfo)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "in-app review flow failed", e)
            false
        }
    }

    companion object {
        private const val TAG = "TwReview"
    }
}
