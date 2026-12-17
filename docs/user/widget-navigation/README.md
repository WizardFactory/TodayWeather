# Open the place and forecast a widget shows

These notes apply to the TodayWeather home-screen widgets on Android and iOS ([#3487](https://github.com/WizardFactory/TodayWeather/issues/3487)).

See the [illustrated cases](manual.pdf), their [editable source](manual.json) and the [capture record](provenance.json). The captures come from physical phones with live weather.

## Android

- A **Forecast** widget opens its place on the view it is set to: Daily or Hourly.
- A tall **Clock** widget shows two forecast rows. Its first row opens the view it is set to and its second row opens the other view. A clock widget with one forecast row opens that row's view.
- The **Air** widget opens the air overview, or the pollutant whose cell you tap.
- The refresh control beside the update time refreshes only the widget and does not open the app.
- **Current** widgets and the prompt to open the app keep opening the place on the current tab.

## iOS

- A **medium** widget opens its place on Daily, or on Hourly when its Hourly forecast setting is on.
- A **small** widget and the prompt to open the app after 120 hours open the place on Hourly.

## Both apps

- The widget names its place, not a position in the list, so reordering or adding places never opens another place.
- If the widget's place was deleted or turned off, TodayWeather asks which saved place to open. Close discards the tap. With no enabled place, Locations opens with a note.
- Reopening TodayWeather from Recents does not repeat an earlier widget tap.
