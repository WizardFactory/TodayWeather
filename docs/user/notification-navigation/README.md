# Open a TodayWeather notification

This guide covers versioned notification navigation on iOS and Android in [#3488](https://github.com/WizardFactory/TodayWeather/issues/3488) and foreground presentation in [#3502](https://github.com/WizardFactory/TodayWeather/issues/3502). See the [illustrated guide](manual.pdf), [editable source](manual.json) and [capture record](provenance.json). The screenshots show a Korean-language app with synthetic Daegu weather and warnings.

## Open an alert

- Tap the system banner or open the notification from Notification Center on iOS or the notification shade on Android. Dismiss it using the system controls to keep your current place and tab. Your device settings control where the notification appears.
- A weather-only alert opens the forecast. An air or combined weather-and-air alert opens Air quality on the pollutant that triggered it.
- A regional warning opens the original bulletin and affected area, with its issue time in KST. **Current status unverified** means TodayWeather could not confirm that the warning still applies. **Warning ended** appears when the app has a known end or cancellation.

## Choose another place

If the alert's place was removed, disabled or can no longer be resolved, TodayWeather asks which saved place to open. Tap an enabled place to open its Hourly or Daily forecast using your startup preference. The original air alert or warning applies to its own location. Tap Close to stay on the current screen. If no place is enabled, add or enable one in **Locations**. Adding a place does not replay the alert.
