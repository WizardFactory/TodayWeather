# Open a region from nationwide weather or air

These steps apply to TodayWeather on desktop, the installed WebApp, iOS and Android.

See the [illustrated manual](manual.pdf), its [editable source](manual.json), and the [capture record](provenance.json) for the offline examples.

## Open a forecast

1. Open **Nationwide weather** from the menu.
2. Tap a region's name, value or row. TodayWeather opens Daily if your startup screen is Daily. For other startup settings, it opens Hourly.
3. To jump to tomorrow's forecast, choose **Tomorrow** before tapping the region. The date follows Korean time. The map continues to show current observations. The forecast opens at the first available hour on that date or selects the corresponding day in Daily. If that date has no forecast, TodayWeather displays an unavailable message.

## Open air quality

1. Open **Nationwide fine dust** and choose PM2.5, PM10, ozone, nitrogen dioxide, sulfur dioxide or carbon monoxide.
2. Tap a region. The air page opens with that pollutant selected. It shows an unavailable reading when data is missing and keeps the selected pollutant during refresh.
3. Check the label on the regional reading. A province average describes the province. A representative reading names the city used for that reading. Local station readings appear separately.

A region you have already saved opens as a favorite. To keep a new region, choose **Add to favorites** on the WebApp or tap the outline star on iOS or Android. You can leave the preview without adding the place.

## Follow a link to an Air reading

Open the shared Air link to see its pollutant in the city's Air tab or in a detail sheet over the forecast. The app uses the Air tab when your device region is Korea, including for a city outside Korea. A supported pollutant cell in the Android Air widget opens that pollutant for the widget's place.

The forecast may show loading or saved weather while the city loads. If saved weather lacks the requested reading, an unopened Air sheet waits for the forecast. The Air tab or open sheet names the pollutant while its reading loads. If its reading is unavailable, the detail explains that and keeps other available readings. An AQI grade can appear without a numeric index when the source supplies a usable grade. For a current-position Air notification, answer any location or weather confirmation before using the detail.

Close the sheet or return to the previous tab to leave this reading. Canceling a retry before the Air sheet opens leaves it closed. If an Air page is already visible, dismissing the confirmation keeps the selected pollutant for the same place. A new shared link opens a new reading. Opening Air from the forecast uses its normal controls, even after you have opened or saved a shared forecast.

## Read a warning for an affected area

Open **Weather warnings** and tap a warning section or one of its area rows. The detail keeps the bulletin and area you chose. Check its issue time and current status. An unverified status means the original notice is shown and its current validity is unknown.

## Inspect a forecast time or date

In **Hourly**, expand wind and humidity to read a gust at its forecast time. Select the marker or choose the same time from the time list. Use **Previous**, **Next** or **Return to now** to move between readings.

When daylight saving repeats an hour, check the UTC offset in the time list. The hourly details show the preceding day's same-hour temperature when that reading is available.

In **Daily**, select a date in the chart or in the three-day comparison. The details identify the day's high and low and label precipitation by its source and period when available. Choose another date with the picker. When the day has hourly readings, open **Hourly** and use **Back** to return to that day. Close the detail to return to the opening control with your last date selected.

Open **Air quality details** from either forecast tab. Change the pollutant to inspect its values, then close the sheet or return to the forecast tab you opened it from.

For French Vigilance, the summary shows the strongest applicable level first and names a verified later increase or alert when available. Open the warning to read each original coverage period and follow the issuing agency's link. The list labels times in UTC until the location's time zone is known.
