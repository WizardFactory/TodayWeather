# What should I notice first?

[Issue #3464](https://github.com/WizardFactory/TodayWeather/issues/3464) · [Information inventory](../docs/architecture/forecast-information.md) · [Proposed behavior](../specs/issue-3464.md)

On a quick check before leaving, a reader should know what matters here now, what changes next, and where to find the evidence. Keep the temperature and sky recognizable. Give the first priority to the most useful message and the second to the next useful message. A new source does not earn another place above the chart.

## What must survive the change

- Keep the shared Hourly and Daily summary, earlier-day temperature comparison and familiar path to the three-day detail. Preserve air, wind, humidity and precipitation in the context where readers compare them.
- Announce the same fact once in the summary. A warning needs its area and a route to all active bulletins. A forecast needs its local time. Keep the extra meaning and the action even if a repeated label disappears.
- Use the viewed city's weather and time. Let readers change language and units without changing which events matter. A long translation can wrap.
- Keep the existing fallback for incomplete providers and older deployments. Avoid inferring that missing data means a clear sky, zero precipitation or safe air.

## Decision record

On 2026-12-15 AK chose strategy A. Preserve the #2613 integration branch and work on branches based on it. AK reviews the stage 3 comparisons before stage 4 starts. The priority examples and changes below the header remain proposals. No change to notifications, widgets, observation collection, deployment or release order is granted by this review.

The [evidence](../docs/evidence/ux/forecast-review-2026-12-14/README.md) shows why this matters. Busan needs one actionable advisory. In Dallas, deleting the second temperature merely because it has the same label would hide tomorrow's forecast.

On 2026-12-16 AK clarified the outcome. The final #3374 candidate must include both master's ranked summary work through #3480 and #2613 localization. Give the same reader a predictable answer across both tabs and all clients. Let the viewed city's profile resolve equally relevant choices. Preserve ordinary weather and comparison information outside the focus countries. Review [21 profiles and DEFAULT](../specs/issue-3464-markets.md) together with the [common rules](../specs/issue-3464.md) before implementation. The earlier city mockups remain comparison evidence.
