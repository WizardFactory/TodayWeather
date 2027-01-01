package net.wizardfactory.todayweather.core.domain.assistant

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class AssistantTimeTest {
    @Test
    fun fallBackRequiresAnExplicitChoice() {
        val request = AssistantTime(kind = "civil", day = "2026-11-01", clock = "01:30")
        val clock = Instant.parse("2026-10-31T12:00:00Z")
        val outcome = assertIs<TimeResolution.Clarification>(resolveTime(request, "America/New_York", clock))
        assertEquals("time_fold", outcome.reason)
        assertEquals(listOf("-04:00", "-05:00"), outcome.options.map { it.offset })
        val selected = assertIs<TimeResolution.Window>(resolveTime(request.copy(fold = "later"), "America/New_York", clock))
        assertEquals(Instant.parse("2026-11-01T06:30:00Z"), selected.from)
    }
}
