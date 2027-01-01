import airkorea from "../data/airkorea.json" with { type: "json" };
import airnow from "../data/airnow.json" with { type: "json" };
import uvIndex from "../data/uv-index.json" with { type: "json" };

/** Every external page that the content links to. */
export const sourceUrls = {
  webApp: "https://app.todayweather.ai/",
  windMap: "https://earth.nullschool.net/",
  kma: "https://www.weather.go.kr/",
  kmaWarnings: "https://www.weather.go.kr/w/special-report/overall.do",
  kmaWarningCriteria: "https://www.weather.go.kr/w/forecast/guide/standard.do",
  kmaWindChill: "https://data.kma.go.kr/climate/windChill/selectWindChillChart.do",
  kmaUvIndex: uvIndex.sources[0],
  kmaForecastData: "https://www.data.go.kr/data/15084084/openapi.do",
  kmaMidTermData: "https://www.data.go.kr/data/15059468/openapi.do",
  kmaWarningData: "https://www.data.go.kr/data/15000415/openapi.do",
  kmaLifeIndexData: "https://www.data.go.kr/data/15085288/openapi.do",
  airKorea: "https://www.airkorea.or.kr/",
  airKoreaForecast: airkorea.sources[0],
  airKoreaData: "https://www.data.go.kr/data/15073861/openapi.do",
  kasiSunData: "https://www.data.go.kr/data/15012688/openapi.do",
  visualCrossing: "https://www.visualcrossing.com/",
  visualCrossingTimeline: "https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/",
  googleAirQuality: "https://developers.google.com/maps/documentation/air-quality/overview",
  openWeatherAir: "https://openweathermap.org/api/air-pollution",
  nwsHeatIndex: "https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml",
  epaAirChange: airnow.sources[0],
  epaAirBreakpoints: airnow.sources[1],
  epaUvIndex: "https://www.epa.gov/sunsafety/uv-index-scale-0",
  appleWidgets: "https://support.apple.com/en-us/118610",
  androidWidgets: "https://support.google.com/android/answer/9450271",
} as const satisfies Record<string, string>;

export type SourceId = keyof typeof sourceUrls;
