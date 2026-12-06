package net.wizardfactory.todayweather.ads

/**
 * What an App Open presentation from one main activity's view model does to it (#3258): its banner ([ads]) is held from
 * the presentation's start (PR-4), and [resume] decides the one reload of its return (PR-3). The presenting activity
 * forwards its presenter's [AppOpenPresenter.presenting] and [AppOpenPresenter.ended] here.
 */
class AppOpenCover(private val ads: TwAds, private val resume: AppOpenResume) {
    fun presenting() {
        ads.holdForFullScreen()
        resume.presenting()
    }

    fun ended(failed: Boolean) {
        resume.ended(failed)
        if (failed) ads.releaseFullScreenHold()
    }
}
