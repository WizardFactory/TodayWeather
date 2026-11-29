package net.wizardfactory.todayweather.ads

import kotlin.test.assertEquals
import org.junit.Test

/** PR-3 (#3258): the weather resumes once for an entry that shows App Open; the activity's own resume reloads as before. */
class AppOpenResumeTest {
    private val resume = AppOpenResume()
    private var reloads = 0
    private var resumedBefore = false

    private fun onResume() {
        if (resume.reloadOnResume(resumedBefore)) reloads++
        resumedBefore = true
    }

    @Test fun PR_3_theReturnFromAppOpenResumesTheWeatherOnce() {
        onResume() // the cold start: Cordova's resume is not sent for the first one
        reloads = 0
        onResume() // a return from the background reloads, then App Open is presented
        resume.presenting()
        onResume() // the close of the ad
        assertEquals(1, reloads, "the close does not resume the weather again")
        onResume() // a later return
        assertEquals(2, reloads)
    }

    @Test fun PR_3_aPresentationErrorBeforeThePauseLeavesTheNextResumeAlone() {
        onResume()
        reloads = 0
        onResume()
        resume.presenting()
        resume.ended(failed = true)
        onResume()
        assertEquals(2, reloads)
    }

    @Test fun PR_3_aDismissalKeepsTheSkipForTheResumeItCauses() {
        onResume()
        reloads = 0
        resume.presenting()
        resume.ended(failed = false)
        onResume()
        assertEquals(0, reloads)
    }

    @Test fun anActivitysFirstResumeNeverReloads() {
        onResume()
        assertEquals(0, reloads)
        resumedBefore = false // a recreated activity
        onResume()
        assertEquals(0, reloads)
    }
}
