import { useState } from "react";
import { convertValue, formatValue, type Point, type Weather } from "@todayweather/core";
import { dateText } from "./locale";
import { t } from "./i18n";
import { forecastHourLabels, forecastSlotLabel } from "./forecast-presentation";
import { kmaGrades, type ActiveWarning, type RegionalForecast } from "./regional-weather";
import { DetailDialog, PollenDetails, WarningDetails } from "./RegionalForecast";

export type Reading = { kind: "hour"; at: number } | { kind: "day"; date: string };

const amount = (row: Point, field: "precipitation" | "snowfall", unit: string, future: boolean) => {
  const value = row[field];
  if (value === null) return undefined;
  const basis = (field === "precipitation" ? row.precipitationBasis : row.snowfallBasis) ?? (future ? "forecast" : undefined);
  const approximate = field === "precipitation" ? row.precipitationApprox : row.snowfallApprox;
  const hours = field === "precipitation" ? row.precipitationHours : row.snowfallHours;
  return [`${formatValue(value, 1)} ${unit}`, basis ? t(`forecast.${basis}`) : undefined,
    approximate && basis !== "approx" ? t("forecast.approx") : undefined,
    hours != null && hours > 0 ? t("rain.suffix.hours", { hours }) : undefined].filter(Boolean).join(" · ");
};

function values(row: Point | undefined, weather: Weather, future: boolean) {
  if (!row) return [];
  const { temperatureUnit, windSpeedUnit, precipitationUnit } = weather.units;
  const value = (v: number | null, unit: string) => v == null ? undefined : `${formatValue(v, 1)}${unit}`;
  return [
    [t("settings.unit.temperatureUnit"), value(row.temperature, `°${temperatureUnit}`)],
    [t("metric.feelsLike"), value(row.feelsLike, `°${temperatureUnit}`)],
    [t("forecast.range"), row.low !== null && row.high !== null
      ? t("forecast.rangeValues", { high: value(row.high, `°${temperatureUnit}`)!, low: value(row.low, `°${temperatureUnit}`)! }) : undefined],
    [t("metric.humidity"), value(row.humidity, "%")],
    [t("regional.windSpeed"), row.wind === null ? undefined : `${formatValue(row.wind, 1)} ${windSpeedUnit === "bft" ? "Bft" : windSpeedUnit} ${row.windDirection}`.trim()],
    [t("chart.col.rainProbability"), value(row.rainProbability, "%")],
    [t("metric.precipitation"), amount(row, "precipitation", precipitationUnit, future)],
    [t(weather.source === "KMA" ? "metric.snowDepth" : "metric.snowfall"), amount(row, "snowfall", precipitationUnit, future)],
    [t("detail.sunrise"), row.sunrise || undefined],
    [t("detail.sunset"), row.sunset || undefined],
  ] as const;
}

const shiftDay = (day: string, shift: number) =>
  new Date(Date.parse(day) + shift * 86_400_000).toISOString().slice(0, 10);

export function ThreeDayComparison({ weather, forecast, selectedDate, open }: {
  weather: Weather; forecast: RegionalForecast; selectedDate?: string; open: (reading: Reading, trigger: HTMLElement) => void;
}) {
  const today = forecast.time.wallStamp(forecast.now).slice(0, 10);
  const dates = [-1, 0, 1].map(shift => shiftDay(today, shift));
  return (
    <div className="three-day-comparison" aria-label={t("forecast.chooseDate")}>
      {dates.map((date, index) => {
        const row = weather.daily.find(point => point.at.startsWith(date));
        return (
          <div key={date}>
            <button className="forecast-choice" aria-pressed={date === selectedDate} onClick={event => open({ kind: "day", date }, event.currentTarget)}>
              {dateText(date, true)}
            </button>
            {row ? <dl>{values(row, weather, date > today).filter(([name, value]) => value !== undefined &&
              name !== t("detail.sunrise") && name !== t("detail.sunset") &&
              (index !== 0 || name !== t("chart.col.rainProbability"))).map(([name, value]) => (
              <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
            ))}</dl> : <span>{t("common.noInfo")}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function ReadingDialog({ reading: selection, weather, forecast, trigger, select, close, warnings, warningZone, continuationIds }: {
  reading: Reading;
  weather: Weather;
  forecast: RegionalForecast;
  trigger?: HTMLElement;
  select: (reading: Reading) => void;
  close: () => void;
  warnings: ActiveWarning[];
  warningZone?: string;
  continuationIds?: readonly string[];
}) {
  const [subHour, setSubHour] = useState<number>();
  const reading: Reading = subHour === undefined ? selection : { kind: "hour", at: subHour };
  const { time, pointsByInstant, hourly } = forecast;
  const days = [...new Set(weather.daily.map(row => row.at.slice(0, 10)))].sort();
  const hours = [...new Set([...pointsByInstant.keys(), ...hourly.map(row => row.atMs)])].sort((a, b) => a - b);
  const hourLabels = forecastHourLabels(hours, time);
  const hoursForDay = (day: string) => hours.filter(at => time.wallStamp(at).startsWith(day));
  const inDayHours = subHour !== undefined && selection.kind === "day" ? hoursForDay(selection.date) : undefined;
  const isDay = reading.kind === "day";
  const date = isDay ? reading.date : time.wallStamp(reading.at).slice(0, 10);
  const options = isDay ? days : inDayHours ?? hours;
  const value = reading.kind === "day" ? reading.date : reading.at;
  const index = options.findIndex(option => option === value);
  const position = index >= 0 ? index : options.findIndex(option => option > value);
  const choose = (next: string | number) => {
    if (typeof next === "string") select({ kind: "day", date: next });
    else if (inDayHours) setSubHour(next);
    else select({ kind: "hour", at: next });
  };
  const row = reading.kind === "day" ? weather.daily.find(point => point.at.startsWith(date))
    : pointsByInstant.get(reading.at);
  const timed = reading.kind === "hour" ? hourly.find(point => point.atMs === reading.at) : undefined;
  const previous = reading.kind === "hour"
    ? pointsByInstant.get(time.forecastInstant(`${shiftDay(date, -1)} ${time.wallStamp(reading.at).slice(11, 16)}`))
    : undefined;
  const temperatureUnit = weather.units.temperatureUnit;
  const uv = isDay ? forecast.dailyUv.get(date) ?? row?.uvIndex : timed?.uvIndex;
  const pollen = isDay ? forecast.pollenDay(date, date) : undefined;
  const temp = (c: number) => `${formatValue(convertValue(c, "temperature", "C", temperatureUnit), 1)}°${temperatureUnit}`;
  const wall = reading.kind === "day" ? dateText(date, true) : hourLabels.get(reading.at) ?? forecastSlotLabel(time.wallStamp(reading.at));
  const today = time.wallStamp(forecast.now).slice(0, 10);
  const pastDay = isDay && date < today;
  const future = isDay ? date > today : reading.at > forecast.now;
  const details = values(row, weather, future).filter(([key, v]) =>
    v !== undefined && (!pastDay || key !== t("chart.col.rainProbability")) && (timed?.tempC === undefined || key !== t("settings.unit.temperatureUnit")) &&
      (timed?.feelsLikeC === undefined || key !== t("metric.feelsLike")));
  const current = timed?.tempC !== undefined ? convertValue(timed.tempC, "temperature", "C", temperatureUnit) : row?.temperature;
  const change = current != null && previous?.temperature != null ? current - previous.temperature : undefined;
  const title = `${t("forecast.detail")} · ${wall}`;
  const dayWarnings = isDay && warningZone ? warnings.filter(warning => {
    const start = warning.french ? warning.starts : warning.effective;
    return start !== undefined && warning.end !== undefined && start < warning.end &&
      time.wallStamp(start).slice(0, 10) <= date && time.wallStamp(warning.end - 1).slice(0, 10) >= date;
  }) : [];
  return (
    <DetailDialog title={title} trigger={trigger} onDismiss={() => inDayHours ? setSubHour(undefined) : close()}>
      <div className="reading-controls">
        <button className="button" disabled={position <= 0} onClick={() => choose(options[position - 1])}>{t("forecast.previous")}</button>
        <label>{t(isDay ? "forecast.chooseDate" : "forecast.chooseTime")}
          <select value={value} onChange={event => choose(isDay ? event.target.value : Number(event.target.value))}>
            {index < 0 && <option value={value}>{wall} · {t("common.noInfo")}</option>}
            {options.map(option => <option key={option} value={option}>
              {typeof option === "number" ? hourLabels.get(option) : dateText(option, true)}
            </option>)}
          </select>
        </label>
        <button className="button" disabled={position < 0 || position >= options.length - 1}
          onClick={() => choose(options[index < 0 ? position : position + 1])}>{t("forecast.next")}</button>
      </div>
      {isDay && hoursForDay(date).length > 0 && (
        <button className="button" onClick={() => setSubHour(hoursForDay(date)[0])}>{t("weather.hourly.title")}</button>
      )}
      {inDayHours && selection.kind === "day" && (
        <button className="button" onClick={() => setSubHour(undefined)}>{t("forecast.text.back")} · {dateText(selection.date, true)}</button>
      )}
      {!isDay && !inDayHours && hours.some(at => at >= forecast.now) && (
        <button className="button" onClick={() => choose(hours.find(at => at >= forecast.now)!)}>{t("forecast.now")}</button>
      )}
      {index < 0 && <p role="status">{t("common.noInfo")}</p>}
      <dl className="reading-values">
        {timed?.tempC !== undefined && <div><dt>{t("settings.unit.temperatureUnit")}</dt><dd>{temp(timed.tempC)}</dd></div>}
        {timed?.feelsLikeC !== undefined && <div><dt>{t("metric.feelsLike")}</dt><dd>{temp(timed.feelsLikeC)}</dd></div>}
        {timed?.windGustMps !== undefined && (
          <div><dt>{t("regional.gust")}</dt><dd>{formatValue(convertValue(timed.windGustMps, "wind", "m/s", weather.units.windSpeedUnit), 1)} {weather.units.windSpeedUnit === "bft" ? "Bft" : weather.units.windSpeedUnit}</dd></div>
        )}
        {timed?.wbgtC !== undefined && <div><dt>{t("regional.wbgt")}</dt><dd>{temp(timed.wbgtC)}</dd></div>}
        {uv != null && <div><dt>UV</dt><dd>{formatValue(uv, 1)}</dd></div>}
        {previous?.temperature != null && <div><dt>{t("forecast.priorHour")}</dt><dd>{forecastSlotLabel(previous.at)} · {formatValue(previous.temperature, 1)}°{temperatureUnit}
          {change !== undefined && ` · ${change > 0 ? "+" : ""}${formatValue(change, 1)}°${temperatureUnit}`}</dd></div>}
        {details.map(([name, detail]) => <div key={name}><dt>{name}</dt><dd>{detail}</dd></div>)}
      </dl>
      {dayWarnings.length > 0 && <WarningDetails warnings={dayWarnings} zone={warningZone} continuationIds={continuationIds} />}
      {(pollen || row && kmaGrades(row).length > 0) && <PollenDetails pollen={pollen ? [pollen] : []} kma={row} />}
    </DetailDialog>
  );
}
