import { forecastSlotLabel } from "./forecast-presentation";
import { convertValue } from "@todayweather/core";
import { forecastDate } from "./regional-navigation";
import { kmaGrades, type RegionalForecast, type ActiveWarning } from "./regional-weather";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowUp } from "lucide-react";
import {
  dailyChart,
  hourlyChart,
  linePath,
  formatValue,
  type Point,
  type Weather,
} from "@todayweather/core";
import { WeatherIcon, Empty, SectionHead, percent } from "./components";
import {
  chartAmountText,
  precipitationAmount,
  forecastAmount,
  dayLabel,
  relativeDay,
  windText,
  iconKind,
} from "./format";
import { dateText, hourText } from "./locale";
import { t, useLanguage } from "./i18n";
import { useApp } from "./context";

let measureCtx: CanvasRenderingContext2D | null | undefined;
function maxTextWidth(labels: string[], font: string): number {
  if (measureCtx === undefined)
    measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx || !labels.length) return 0;
  measureCtx.font = font;
  return Math.max(
    0,
    ...labels.map((label) => measureCtx!.measureText(label).width),
  );
}

function useMetrics(ref: RefObject<HTMLDivElement | null>, active: boolean) {
  const [metrics, setMetrics] = useState({
    rem: 16,
    width: 320,
    measured: false,
  });
  useLayoutEffect(() => {
    if (!active || !ref.current) return;
    const update = () => {
      if (!ref.current) return;
      setMetrics({
        rem:
          parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
        width: ref.current.clientWidth || 320,
        measured: true,
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(document.documentElement);
    observer.observe(ref.current);
    document.fonts.ready.then(update);
    update();
    return () => observer.disconnect();
  }, [ref, active]);
  return metrics;
}

function useCursor(
  length: number,
  x: (i: number) => number,
  ref: RefObject<HTMLDivElement | null>,
  initial: number,
  leftClearance = 20,
  rightClearance = 20,
  dateVisit?: string,
) {
  const [cursor, setCursor] = useState(Math.max(0, initial));
  useEffect(() => {
    setCursor((previous) => Math.max(0, Math.min(length - 1, dateVisit ? previous : initial)));
  }, [length, initial, dateVisit]);
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? length - 1
          : event.key === "ArrowLeft"
            ? cursor - 1
            : event.key === "ArrowRight"
              ? cursor + 1
              : null;
    if (next === null) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(length - 1, next));
    setCursor(index);
    const el = ref.current;
    if (el) {
      const at = x(index);
      if (at < el.scrollLeft + leftClearance)
        el.scrollLeft = Math.max(0, at - leftClearance - 20);
      else if (at > el.scrollLeft + el.clientWidth - rightClearance)
        el.scrollLeft = at - el.clientWidth + rightClearance + 20;
    }
  };
  return { cursor, setCursor, keyDown };
}

function rain(point: Point, unit: string) {
  if (point.precipitation === null && point.snowfall === null) return "—";
  const value = precipitationAmount(point, unit);
  return point.snowfall !== null && point.snowfall > 0
    ? `${value} / ${forecastAmount(point.snowfall, unit, point.snowfallApprox)}`
    : value;
}

/** Native column width: a seventh of the chart, at most 60 px, scaled with text size. */
function nativeColumn(viewport: number, rem: number) {
  return (rem / 16) * Math.min(viewport / 7, 60);
}

/**
 * Native hour label: the hour and a short unit ("21시", "21h"). KMA rows end
 * a day at 24h, so midnight reads "24시" as in the apps.
 */
function chartHour(at: string, kma: boolean) {
  const hour = Number(at.slice(11, 13));
  if (!Number.isFinite(hour)) return hourText(at);
  return t("chart.hour", { hour: String(hour === 0 && kma ? 24 : hour) });
}

function ChartAmount({ point, unit }: { point: Point; unit: string }) {
  const value = chartAmountText(point, unit);
  return value === null ? (
    <>{"\u00a0"}</>
  ) : (
    <>
      {value}
      <small className="chart-unit">{unit}</small>
    </>
  );
}

function WindValue({ point, unit }: { point: Point; unit: string }) {
  return (
    <span className="chart-wind">
      <span className="chart-wind-direction">
        {point.windDegrees !== null && point.windDegrees !== undefined && (
          <ArrowUp
            aria-hidden="true"
            size="1em"
            style={{ transform: `rotate(${point.windDegrees + 180}deg)` }}
          />
        )}
        {windText(point.windDirection)}
      </span>
      <span>
        {formatValue(point.wind, 1)} {unit}
      </span>
    </span>
  );
}

/** Native wind cell: a direction arrow, then the speed. */
function ChartWind({ point, unit }: { point: Point; unit: string }) {
  return (
    <span className="chart-wind">
      <span className="chart-wind-direction" title={windText(point.windDirection)}>
        {point.windDegrees !== null && point.windDegrees !== undefined ? (
          <ArrowUp
            aria-hidden="true"
            size="1em"
            style={{ transform: `rotate(${point.windDegrees + 180}deg)` }}
          />
        ) : (
          "\u00a0"
        )}
      </span>
      <span>
        <span>{formatValue(point.wind, 1)}</span>
        <small className="chart-unit">{unit}</small>
      </span>
    </span>
  );
}

/** Native hourly day label: the relative day and the month and day. */
function hourlyDayLabel(at: string, reference: string) {
  const rel = relativeDay(at, reference);
  return `${rel ? `${rel} ` : ""}${dateText(at, false)}`;
}

/** Native daily header: the short weekday over the day of the month. */
function dailyHeader(at: string, lang: string) {
  const d = new Date(at.slice(0, 10) + "T12:00:00Z");
  if (Number.isNaN(d.getTime())) return { primary: "—", secondary: "—" };
  return {
    primary: new Intl.DateTimeFormat(lang, {
      weekday: "short",
      timeZone: "UTC",
    }).format(d),
    // Native: the two-digit day of the month ("01").
    secondary: String(d.getUTCDate()).padStart(2, "0"),
  };
}

type ForecastChartProps = {
  weather: Weather;
  focusDate?: string;
  visitKey?: string;
  onPick?: (at: string, trigger: HTMLElement, instant?: number) => void;
};
export function HourlyChart({ weather: w, focusDate, visitKey, onPick, gusts = [] }: ForecastChartProps & {
  gusts?: { at: string; instant: number; speed: number }[];
}) {
  const { display, setDisplay } = useApp(),
    lang = useLanguage();
  const model = useMemo(() => hourlyChart(w), [w]);
  const focusIndex = focusDate ? model.rows.findIndex((row) => forecastDate(row.point.at) === focusDate) : -1;
  const focusedVisit = useRef<string | undefined>(undefined);
  const n = model.rows.length;
  const ref = useRef<HTMLDivElement>(null),
    { rem, width: viewport, measured } = useMetrics(ref, n > 0);
  const [hourLabelWidth, setHourLabelWidth] = useState(0);
  useLayoutEffect(() => {
    const labels = ref.current?.querySelectorAll(".chart-hour");
    if (!labels?.length) return;
    const measure = () => {
      setHourLabelWidth(
        Math.max(
          ...Array.from(labels, (label) => label.getBoundingClientRect().width),
        ),
      );
    };
    // Observe the intrinsic widths so font loading and text scaling also refit the chart.
    const observer = new ResizeObserver(measure);
    labels.forEach((label) => observer.observe(label));
    measure();
    return () => observer.disconnect();
  }, [model.rows, lang]);
  const nativeWidth = nativeColumn(viewport, rem);
  const column =
    hourLabelWidth > nativeWidth ? hourLabelWidth + rem / 4 : nativeWidth;
  const width = Math.max(viewport, n * column);
  const x = (i: number) => column * (i + 0.5);
  const plotTime = (at: string) => Date.parse(at.replace(" ", "T") + "Z");
  const gustLaneEnds: number[] = [];
  const gustMarkers = display.chartExpanded && onPick
    ? [...gusts].sort((a, b) => a.at.localeCompare(b.at)).flatMap(gust => {
        const ms = plotTime(gust.at);
        const next = model.rows.findIndex(row => plotTime(row.point.at) >= ms);
        if (next < 0) return [];
        const at = plotTime(model.rows[next].point.at);
        if (next === 0 && at !== ms) return [];
        const before = next > 0 ? plotTime(model.rows[next - 1].point.at) : at;
        const position = at > before ? next - (at - ms) / (at - before) : next;
        const left = Math.max(40, Math.min(width - 40, x(position)));
        // Stagger close timestamps so their minimum touch targets stay independently usable.
        let lane = gustLaneEnds.findIndex(end => left - end >= 80);
        if (lane < 0) lane = gustLaneEnds.length;
        gustLaneEnds[lane] = left;
        const unit = w.units.windSpeedUnit;
        const value = `${formatValue(convertValue(gust.speed, "wind", "m/s", unit), 1)} ${unit === "bft" ? "Bft" : unit}`;
        return [{ at: gust.at, instant: gust.instant, left, top: lane * 44, value }];
      })
    : [];
  const height = rem * 11;
  const y = (v: number) =>
    rem * 1.5 +
    ((model.domain[1] - v) / (model.domain[1] - model.domain[0])) *
      (height - rem * 3);
  const tempTextW = maxTextWidth(
    model.rows
      .flatMap((r) => [r.point.temperature, r.yesterday?.temperature])
      .filter((v): v is number => v !== null && v !== undefined)
      .map((v) => formatValue(v)),
    `${rem}px Pretendard`,
  );
  // Native dots: radius 10 in a 60 px column with the value inside, every
  // yesterday value shown and today's dot drawn over it.
  const dotRadius = Math.min(
    column / 2 - 1,
    Math.max(rem * 0.625, tempTextW / 2 + rem * 0.15),
  );
  const labelClearance = column > nativeWidth ? hourLabelWidth / 2 : 0;
  const { cursor, setCursor, keyDown } = useCursor(
    n,
    x,
    ref,
    focusIndex >= 0 ? focusIndex : model.currentIndex,
    labelClearance,
    Math.max(20, labelClearance),
    focusDate ? visitKey : undefined,
  );
  const readoutId = useId();
  const identity = `${w.location.id}|${lang}|${w.units.temperatureUnit}|${w.units.windSpeedUnit}|${w.units.precipitationUnit}`;
  const lastIdentity = useRef(identity);
  const anchorRef = useRef<{ time: number; offset: number } | null>(null);
  const restoring = useRef(false);
  if (lastIdentity.current !== identity) {
    lastIdentity.current = identity;
    anchorRef.current = null;
  }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!measured || !el || !n) return;
    restoring.current = true;
    if (focusIndex >= 0 && focusedVisit.current !== visitKey) {
      focusedVisit.current = visitKey;
      el.scrollLeft = column * focusIndex;
      anchorRef.current = { time: model.rows[focusIndex].time, offset: x(focusIndex) - el.scrollLeft };
      setCursor(focusIndex);
    } else if (anchorRef.current === null) {
      const start = Math.max(0, Math.min(n - 1, model.startIndex));
      // Native: the column before the current one opens at the left edge.
      const target = Math.max(0, column * start);
      el.scrollLeft = target;
      anchorRef.current = {
        time: model.rows[start].time,
        offset: x(start) - target,
      };
    } else {
      const { time, offset } = anchorRef.current;
      let nearest = 0;
      let best = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.abs(model.rows[i].time - time);
        if (d < best) {
          best = d;
          nearest = i;
        }
      }
      el.scrollLeft = Math.max(0, x(nearest) - offset);
    }
    const frame = requestAnimationFrame(() => {
      restoring.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [measured, identity, n, width, viewport, model.startIndex, column, focusIndex, visitKey]);
  const handleScroll = () => {
    const el = ref.current;
    if (!el || !n || restoring.current) return;
    const probe = el.scrollLeft + column * 0.5;
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(x(i) - probe);
      if (d < best) {
        best = d;
        nearest = i;
      }
    }
    anchorRef.current = {
      time: model.rows[nearest].time,
      offset: x(nearest) - el.scrollLeft,
    };
  };
  if (!n) return <>{focusDate && focusIndex < 0 && <p className="notice" role="status">{t("nation.dateUnavailable", { date: focusDate })}</p>}<Empty title={t("chart.empty")} /></>;
  const row = model.rows[cursor] ?? model.rows[0];
  // The observation between columns is announced with the column before it.
  const observation = (i: number) =>
    model.current && i === model.currentIndex
      ? ` · ${t("display.current")} ${hourText(model.current.at)} ${formatValue(model.current.temperature, 1)}°${w.units.temperatureUnit}${model.current.yesterday !== null ? ` (${t("display.yesterday")} ${formatValue(model.current.yesterday, 1)}°)` : ""}`
      : "";
  const readout = `${dayLabel(row.point.at, w.current.at)} ${hourText(row.point.at)} ${formatValue(row.point.temperature, 1)}°${w.units.temperatureUnit} · ${t("display.yesterday")} ${formatValue(row.yesterday?.temperature ?? null, 1)}° · ${t("display.precipitation")} ${rain(row.point, w.units.precipitationUnit)}${observation(cursor)}`;
  // Native: the lines pass through the current observation between columns.
  const currentX = model.current ? column * (model.current.index + 0.5) : 0;
  const todayLine = model.rows.map((r, i) => ({
    x: x(i),
    v: r.point.temperature as number | null | undefined,
  }));
  const yesterdayLine = model.rows.map((r, i) => ({
    x: x(i),
    v: r.yesterday?.temperature,
  }));
  if (model.current) {
    todayLine.splice(model.currentIndex + 1, 0, {
      x: currentX,
      v: model.current.temperature,
    });
    // A missing yesterday observation must not break yesterday's line.
    if (model.current.yesterday !== null)
      yesterdayLine.splice(model.currentIndex + 1, 0, {
        x: currentX,
        v: model.current.yesterday,
      });
  }
  const ticks = [0, 1, 2].map(
    (i) => model.domain[0] + (i * (model.domain[1] - model.domain[0])) / 2,
  );
  return (
    <>
      {focusDate && focusIndex < 0 && <p className="notice" role="status">{t("nation.dateUnavailable", { date: focusDate })}</p>}
      <div className="chart-plot-wrap">
        <div
          ref={ref}
          className="chart-scroll hourly-chart"
          tabIndex={0}
          role="group"
          aria-label={t("chart.label")}
          aria-describedby={readoutId}
          onKeyDown={keyDown}
          onScroll={handleScroll}
          data-cursor={cursor}
          data-cursor-date={forecastDate(row.point.at)}
        >
          <div className="chart-timeline" style={{ width }}>
            <div className="chart-columns hourly-columns">
              {model.rows.map((r, i) => (
                <div
                  key={r.point.at}
                  className={`chart-column ${i === model.currentIndex ? "current-column" : ""}`}
                  aria-current={i === focusIndex ? "date" : undefined}
                  data-forecast-date={focusDate && i === focusIndex ? forecastDate(r.point.at) : undefined}
                  data-forecast-index={i}
                  data-forecast-at={r.point.at}
                  style={{ left: x(i) - column * 0.5, width: column }}
                  onClick={() => setCursor(i)}
                >
                  <span className="chart-date">
                    {i < n - 2 &&
                    (i === 0 ||
                      r.point.at.slice(0, 10) !==
                        model.rows[i - 1].point.at.slice(0, 10))
                      ? hourlyDayLabel(r.point.at, w.current.at)
                      : "\u00a0"}
                  </span>
                  {onPick ? <button className="chart-detail-button chart-hour-button" type="button" aria-label={forecastSlotLabel(r.point.at)}
                    onClick={event => onPick(r.point.at, event.currentTarget)}>
                      <span className="chart-hour">{chartHour(r.point.at, w.source === "KMA")}</span>
                    </button>
                    : <span className="chart-hour">{chartHour(r.point.at, w.source === "KMA")}</span>}
                  {/* Native: the row's sky, probability and amount sit on the
                      boundary before its hour (the period that ends there). */}
                  <div className="chart-between">
                    {i > 0 ? (
                      <WeatherIcon icon={r.point.icon} size={rem * 1.5} />
                    ) : (
                      <span
                        className="chart-icon-placeholder"
                        aria-hidden="true"
                      />
                    )}
                    <span className="chart-probability">
                      {i > 0 ? percent(r.point.rainProbability) : "\u00a0"}
                    </span>
                    <span className="chart-amount">
                      {i > 0 ? (
                        <ChartAmount
                          point={r.point}
                          unit={w.units.precipitationUnit}
                        />
                      ) : (
                        "\u00a0"
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <svg
              width={width}
              height={height}
              role="img"
              aria-label={t("chart.label")}
            >
              {ticks.map((v, i) => (
                <line
                  key={i}
                  x1={0}
                  x2={width}
                  y1={y(v)}
                  y2={y(v)}
                  className="chart-grid"
                />
              ))}
              {model.rows.map((r, i) =>
                i > 0 &&
                r.point.at.slice(0, 10) !==
                  model.rows[i - 1].point.at.slice(0, 10) ? (
                  <line
                    key={r.point.at}
                    x1={(x(i) + x(i - 1)) / 2}
                    x2={(x(i) + x(i - 1)) / 2}
                    y1={0}
                    y2={height}
                    className="chart-grid day-boundary"
                  />
                ) : null,
              )}
              <path
                className="yesterday-line"
                d={linePath(
                  yesterdayLine.map((p) => p.v),
                  (k) => yesterdayLine[k].x,
                  y,
                )}
              />
              <path
                className="today-line"
                d={linePath(
                  todayLine.map((p) => p.v),
                  (k) => todayLine[k].x,
                  y,
                )}
              />
              {model.current && (
                <g className="current-marker">
                  {/* Native: same-size filled points, red for today and grey for yesterday (Cordova circle-*-current, r=5). */}
                  {model.current.yesterday !== null && (
                    <circle
                      className="yesterday-point now-yesterday"
                      cx={currentX}
                      cy={y(model.current.yesterday)}
                      r={rem * 0.3125}
                    />
                  )}
                  <circle
                    className="now-point"
                    cx={currentX}
                    cy={y(model.current.temperature)}
                    r={rem * 0.3125}
                  />
                </g>
              )}
              <line
                className="cursor-line"
                x1={x(cursor)}
                x2={x(cursor)}
                y1={0}
                y2={height}
              />
              {model.rows.map((r, i) => {
                const hitLeft = i === 0 ? 0 : (x(i - 1) + x(i)) / 2;
                const hitRight = i === n - 1 ? width : (x(i) + x(i + 1)) / 2;
                return (
                  <g
                    key={r.point.at}
                    onClick={() => setCursor(i)}
                    onPointerMove={(e) => {
                      if (e.pointerType === "mouse" && !restoring.current) setCursor(i);
                    }}
                  >
                    <rect
                      className="chart-hit"
                      x={hitLeft}
                      y={0}
                      width={Math.max(1, hitRight - hitLeft)}
                      height={height}
                    />
                    <title>{`${dayLabel(r.point.at, w.current.at)} ${hourText(r.point.at)} ${formatValue(r.point.temperature)}° · ${t("display.yesterday")} ${formatValue(r.yesterday?.temperature ?? null)}° · ${rain(r.point, w.units.precipitationUnit)}${observation(i)}`}</title>
                    {r.yesterday?.temperature !== null &&
                      r.yesterday?.temperature !== undefined && (
                        <circle
                          className="yesterday-point"
                          cx={x(i)}
                          cy={y(r.yesterday.temperature)}
                          r={dotRadius}
                        />
                      )}
                    {r.yesterday?.temperature !== null &&
                      r.yesterday?.temperature !== undefined && (
                        <text
                          x={x(i)}
                          y={y(r.yesterday.temperature)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="chart-value yesterday-value"
                        >
                          {formatValue(r.yesterday.temperature)}
                        </text>
                      )}
                    {r.point.temperature !== null && (
                      <>
                        {/* Native sharp: the current column's dot turns red. */}
                        <circle
                          className={`today-point ${r.current ? "now-point" : ""}`}
                          cx={x(i)}
                          cy={y(r.point.temperature)}
                          r={dotRadius}
                        />
                        <text
                          x={x(i)}
                          y={y(r.point.temperature)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="chart-value today-value"
                        >
                          {formatValue(r.point.temperature)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </svg>
            {gustMarkers.length > 0 && onPick && (
              <div className="chart-gust-markers" style={{ height: gustLaneEnds.length * 44 }}>
                {gustMarkers.map(({ at, instant, left, top, value }) => (
                  <button key={instant} type="button" className="chart-gust-marker" style={{ left, top }}
                    aria-label={`${t("regional.gust")} · ${forecastSlotLabel(at)} · ${value}`}
                    onClick={event => onPick(at, event.currentTarget, instant)}>{value}</button>
                ))}
              </div>
            )}
            {display.chartExpanded && (
              <div className="chart-columns chart-extras">
                {model.rows.map((r, i) => (
                  <div
                    className="chart-column"
                    key={r.point.at}
                    style={{ left: x(i) - column * 0.5, width: column }}
                    onClick={() => setCursor(i)}
                  >
                    <ChartWind point={r.point} unit={w.units.windSpeedUnit} />
                    <span>{formatValue(r.point.humidity)}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <p
        id={readoutId}
        className="cursor-readout"
        role="status"
        aria-live="polite"
      >
        {readout}
      </p>
      <button
        className="button chart-expander"
        aria-expanded={display.chartExpanded}
        onClick={() =>
          setDisplay((d) => ({ ...d, chartExpanded: !d.chartExpanded }))
        }
      >
        {t(display.chartExpanded ? "display.collapse" : "display.expand")}
      </button>
      <details className="data-table">
        <summary>{t("display.table")}</summary>
        <div className="table-scroll">
          <table>
            <caption>{t("weather.hourly.title")}</caption>
            <thead>
              <tr>
                {[
                  t("chart.col.time"),
                  t("chart.col.temperature", { unit: w.units.temperatureUnit }),
                  t("display.yesterday"),
                  t("display.current"),
                  t("display.probability"),
                  t("display.precipitation"),
                  t("display.wind"),
                  t("display.humidity"),
                ].map((s) => (
                  <th scope="col" key={s}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {model.rows.map((r, i) => (
                <tr key={r.point.at}>
                  <th scope="row">
                    {dayLabel(r.point.at, w.current.at)} {hourText(r.point.at)}
                  </th>
                  <td>{formatValue(r.point.temperature, 1)}°</td>
                  <td>{formatValue(r.yesterday?.temperature ?? null, 1)}°</td>
                  <td>
                    {r.current
                      ? t("display.current")
                      : model.current && i === model.currentIndex
                        ? `${hourText(model.current.at)} ${formatValue(model.current.temperature, 1)}°`
                        : "—"}
                  </td>
                  <td>{percent(r.point.rainProbability)}</td>
                  <td>{rain(r.point, w.units.precipitationUnit)}</td>
                  <td>
                    <WindValue point={r.point} unit={w.units.windSpeedUnit} />
                  </td>
                  <td>{formatValue(r.point.humidity)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

type DailyRegional = { forecast: RegionalForecast; warnings: ActiveWarning[]; warningZone?: string };

function dailyIndicators(point: Point, weather: Weather, regional: DailyRegional | undefined) {
  const date = point.at.slice(0, 10);
  const time = regional?.forecast.time;
  const warning = regional?.warnings.some(({ effective, starts, end, french }) => {
    if (!regional.warningZone) return false;
    const start = french ? starts : effective;
    return time && start !== undefined && end !== undefined && start < end &&
      time.wallStamp(start).slice(0, 10) <= date && time.wallStamp(end - 1).slice(0, 10) >= date;
  });
  const coordinate = regional?.forecast.pollenDay(date, date);
  const pollen = coordinate?.source === "google" ? t("regional.utcDate", { day: date })
    : coordinate || weather.source === "KMA" && kmaGrades(point).length ? t("regional.pollen") : undefined;
  const low = regional?.forecast.dailyLow.get(date);
  const night = low != null && low >= 20;
  const uvIndex = regional?.forecast.dailyUv.get(date) ?? point.uvIndex;
  const uv = uvIndex !== undefined && uvIndex >= 6 ? `UV ${uvIndex}` : undefined;
  const labels = [
    warning && t("regional.warningDot"),
    pollen && (coordinate?.source === "google" ? `${t("regional.pollen")} · ${pollen}` : pollen),
    uv,
    night && t("regional.nightHeat"),
  ].filter(Boolean).join(" · ");
  return { warning, pollen, uv, night, labels };
}

export function DailyChart({ weather: w, focusDate, visitKey, regional, contextStrip, selectedDate, onPick }: ForecastChartProps & {
  regional?: DailyRegional;
  contextStrip?: ReactNode;
  selectedDate?: string;
}) {
  const model = useMemo(() => dailyChart(w), [w]),
    n = model.rows.length,
    ref = useRef<HTMLDivElement>(null),
    { rem, width: viewport, measured } = useMetrics(ref, n > 0),
    lang = useLanguage();
  const focusIndex = focusDate ? model.rows.findIndex((row) => forecastDate(row.point.at) === focusDate) : -1;
  const focusedVisit = useRef<string | undefined>(undefined);
  const hasSplitIcons = model.rows.some((r) => !r.mergedIcons);
  const headers = useMemo(
    () => model.rows.map((r) => dailyHeader(r.point.at, lang)),
    [model.rows, lang],
  );
  const column = nativeColumn(viewport, rem);
  const width = Math.max(viewport, n * column),
    cell = n ? width / n : column,
    height = rem * 12,
    x = (i: number) => cell * (i + 0.5),
    y = (v: number) =>
      rem * 1.5 +
      ((model.domain[1] - v) / (model.domain[1] - model.domain[0])) *
        (height - rem * 3.5);
  // A 10 px bar; the current-temperature dot is sized to it (14 px across).
  const barWidth = rem * 0.625;
  // A very narrow range keeps a visible bar, centred on the real range.
  const barHeight = (high: number, low: number) =>
    Math.max(rem * 0.375, y(low) - y(high));
  const barTop = (high: number, low: number) =>
    y(high) - (barHeight(high, low) - (y(low) - y(high))) / 2;
  const {
      cursor,
      setCursor: moveCursor,
      keyDown: cursorKeyDown,
    } = useCursor(n, x, ref, focusIndex >= 0 ? focusIndex : model.todayIndex, 20, 20, focusDate ? visitKey : undefined),
    id = useId(),
    readoutId = useId();
  const identity = `${w.location.id}|${lang}|${w.units.temperatureUnit}|${w.units.precipitationUnit}`;
  const lastIdentity = useRef(identity);
  const anchorDate = useRef<{ at: string; offset: number } | null>(null);
  const userScrolled = useRef(false);
  const restoring = useRef(false);
  if (lastIdentity.current !== identity) {
    lastIdentity.current = identity;
    anchorDate.current = null;
    userScrolled.current = false;
  }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!measured || !el || !n) return;
    restoring.current = true;
    if (focusIndex >= 0 && focusedVisit.current !== visitKey) {
      focusedVisit.current = visitKey;
      el.scrollLeft = Math.min(width - viewport, focusIndex * cell);
      anchorDate.current = { at: model.rows[focusIndex].point.at, offset: focusIndex * cell - el.scrollLeft };
      userScrolled.current = true;
      moveCursor(focusIndex);
    } else if (width <= viewport + 1) {
      el.scrollLeft = 0;
      anchorDate.current = { at: model.rows[0].point.at, offset: 0 };
    } else if (!userScrolled.current || anchorDate.current === null) {
      // The days do not all fit: today opens in the third column (the
      // native phone rule), as far as the chart can scroll. The native
      // tablet rule (first day from 640 px) assumes a full-width chart and
      // would leave the forecast off screen in this narrower card.
      const target = Math.min(width - viewport, model.startIndex * cell);
      el.scrollLeft = target;
      const firstIdx = Math.max(
        0,
        Math.min(n - 1, Math.floor(target / cell)),
      );
      anchorDate.current = {
        at: model.rows[firstIdx].point.at,
        offset: firstIdx * cell - target,
      };
    } else {
      const idx = model.rows.findIndex(
        (r) => r.point.at === anchorDate.current!.at,
      );
      if (idx >= 0) {
        el.scrollLeft = Math.max(0, idx * cell - anchorDate.current.offset);
      }
    }
    const frame = requestAnimationFrame(() => {
      restoring.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [measured, identity, n, width, viewport, cell, model.startIndex, focusIndex, visitKey]);
  const handleScroll = () => {
    const el = ref.current;
    if (!el || !n || restoring.current) return;
    userScrolled.current = true;
    const idx = Math.max(
      0,
      Math.min(n - 1, Math.floor(el.scrollLeft / cell)),
    );
    anchorDate.current = {
      at: model.rows[idx].point.at,
      offset: idx * cell - el.scrollLeft,
    };
  };
  // The cursor starts on today; its line shows only once the user picks a
  // day, so no line runs through today's column on first view (native).
  // The pick belongs to one place and language: another place starts clean.
  const [pickedFor, setPickedFor] = useState<string | null>(null);
  const picked = focusIndex >= 0 || pickedFor === identity;
  const setCursor = (i: number) => {
    setPickedFor(identity);
    moveCursor(i);
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (["Home", "End", "ArrowLeft", "ArrowRight"].includes(event.key))
      setPickedFor(identity);
    cursorKeyDown(event);
  };
  if (!n)
    return (
      <section
        className="panel daily-chart-panel"
        data-weather-section="daily"
        tabIndex={-1}
      >
        {contextStrip}
        <SectionHead title={t("daily.title")} />
        {focusDate && focusIndex < 0 && <p className="notice" role="status">{t("nation.dateUnavailable", { date: focusDate })}</p>}
        <Empty title={t("daily.empty")} />
      </section>
    );
  const row = model.rows[cursor] ?? model.rows[0];
  const condition = (icon: string) =>
    icon ? t(`condition.${iconKind(icon)}`) : t("common.noInfo");
  const conditions = (r: typeof row) =>
    r.mergedIcons
      ? condition(r.point.icon)
      : `${t("display.am")} ${condition(r.point.icon)} · ${t("display.pm")} ${condition(r.point.iconPm)}`;
  const probability = (r: typeof row) =>
    !r.past && r.point.rainProbability ? percent(r.point.rainProbability) : "—";
  const indicators = model.rows.map(({ point, past }) => past ? undefined : dailyIndicators(point, w, regional));
  const hasBadges = indicators.some((flags) => flags?.warning || flags?.pollen || flags?.uv);
  return (
    <section
      className="panel daily-chart-panel"
      data-weather-section="daily"
      tabIndex={-1}
    >
      {contextStrip}
      {focusDate && focusIndex < 0 && <p className="notice" role="status">{t("nation.dateUnavailable", { date: focusDate })}</p>}
      <SectionHead
        title={t("daily.title")}
        aside={<span className="muted-text">{t("daily.legend")}</span>}
      />
      <div
        ref={ref}
        className="chart-scroll daily-chart"
        role="group"
        tabIndex={0}
        aria-label={t("daily.title")}
        aria-describedby={readoutId}
        onKeyDown={keyDown}
        onScroll={handleScroll}
        data-cursor={cursor}
          data-cursor-date={forecastDate(row.point.at)}
      >
        <div className="chart-timeline" style={{ width }}>
          <div
            className={`chart-columns daily-columns ${hasSplitIcons ? "" : "merged-only"}${hasBadges ? " with-badges" : ""}`}
          >
            {model.rows.map((r, i) => (
              <div
                className={`chart-column ${r.today ? "today-column" : ""} ${r.past ? "past" : ""}`}
                aria-current={(selectedDate ? selectedDate === forecastDate(r.point.at) : i === focusIndex) ? "date" : undefined}
                  data-forecast-date={focusDate && i === focusIndex ? forecastDate(r.point.at) : undefined}
                  data-forecast-index={i}
                  data-forecast-at={r.point.at}
                key={r.point.at}
                style={{ left: i * cell, width: cell }}
                onClick={() => setCursor(i)}
              >
                {onPick ? <button type="button" className="chart-detail-button chart-day-button"
                  aria-label={dateText(r.point.at, true)} onClick={event => onPick(r.point.at, event.currentTarget)}>
                    <span className="chart-day-primary">{headers[i].primary}</span>
                    <span className="chart-day-date">{headers[i].secondary}</span>
                  </button> : <>
                    <span className="chart-day-primary">{headers[i].primary}</span>
                    <span className="chart-day-date">{headers[i].secondary}</span>
                  </>}
                <div
                  className={`chart-icons ${r.mergedIcons ? "" : "split"}`}
                >
                  <span
                    className="chart-condition"
                    role="img"
                    aria-label={
                      r.mergedIcons
                        ? condition(r.point.icon)
                        : `${t("display.am")} ${condition(r.point.icon)}`
                    }
                  >
                    <WeatherIcon icon={r.point.icon} size={rem * 1.5} />
                  </span>
                  {!r.mergedIcons && (
                    <span
                      className="chart-condition"
                      role="img"
                      aria-label={`${t("display.pm")} ${condition(r.point.iconPm)}`}
                    >
                      <WeatherIcon icon={r.point.iconPm} size={rem * 1.5} />
                    </span>
                  )}
                </div>
                {/* Native: no probability is an empty cell (the table keeps the dash). */}
                <span className="chart-probability">
                  {!r.past && r.point.rainProbability
                    ? probability(r)
                    : "\u00a0"}
                </span>
                <span className="chart-amount">
                  <ChartAmount
                    point={r.point}
                    unit={w.units.precipitationUnit}
                  />
                </span>
                {hasBadges && (
                  <span className="daily-indicators" aria-hidden="true">
                    {indicators[i]?.warning && <i className="daily-warning" title={t("regional.warningDot")} />}
                    {indicators[i]?.uv && <span>{indicators[i].uv}</span>}
                    {indicators[i]?.pollen && <span className="daily-pollen" title={indicators[i].pollen}>✿</span>}
                  </span>
                )}
              </div>
            ))}
          </div>
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={t("daily.title")}
          >
            <defs>
              <linearGradient
                id={id}
                gradientUnits="userSpaceOnUse"
                x1={0}
                x2={0}
                y1={y(model.domain[0])}
                y2={y(model.domain[1])}
              >
                <stop offset="0%" stopColor="var(--tw-chart-range-cool)" />
                <stop offset="100%" stopColor="var(--tw-chart-range-warm)" />
              </linearGradient>
            </defs>
            {[0, 1, 2].map((i) => {
              const v =
                model.domain[0] + (i * (model.domain[1] - model.domain[0])) / 2;
              return (
                <line
                  key={i}
                  x1={0}
                  x2={width}
                  y1={y(v)}
                  y2={y(v)}
                  className="chart-grid"
                />
              );
            })}
            {picked && (
              <line
                className="cursor-line"
                x1={x(cursor)}
                x2={x(cursor)}
                y1={0}
                y2={height}
              />
            )}
            {model.rows.map((r, i) => (
              <g
                key={r.point.at}
                className={r.past ? "past" : ""}
                onClick={() => setCursor(i)}
                onPointerMove={(e) => {
                  if (e.pointerType === "mouse" && !restoring.current) setCursor(i);
                }}
              >
                <rect
                  className="chart-hit"
                  x={i * cell}
                  y={0}
                  width={cell}
                  height={height}
                />
                <title>{`${dayLabel(r.point.at, w.current.at)} · ${formatValue(r.point.low)}°–${formatValue(r.point.high)}° · ${conditions(r)}`}</title>
                {r.validRange && (
                  <rect
                    className={indicators[i]?.night ? "range warm-night" : "range"}
                    x={x(i) - barWidth / 2}
                    y={barTop(r.point.high!, r.point.low!)}
                    width={barWidth}
                    height={barHeight(r.point.high!, r.point.low!)}
                    rx={barWidth / 2}
                    fill={`url(#${id})`}
                  />
                )}
                <text
                  x={x(i)}
                  y={r.point.high === null ? rem : y(r.point.high) - rem * 0.6}
                  textAnchor="middle"
                  className="chart-value"
                >
                  {formatValue(r.point.high)}°
                </text>
                <text
                  x={x(i)}
                  y={
                    r.point.low === null
                      ? height - rem
                      : y(r.point.low) + rem * 1.2
                  }
                  textAnchor="middle"
                  className="chart-value"
                >
                  {formatValue(r.point.low)}°
                </text>
                {r.today && model.current !== null && (
                  <circle
                    className="now"
                    cx={x(i)}
                    cy={y(model.current)}
                    r={barWidth * 0.7}
                  />
                )}
              </g>
            ))}
          </svg>
        </div>
      </div>
      <p
        id={readoutId}
        className="cursor-readout"
        role="status"
        aria-live="polite"
      >
        {dayLabel(row.point.at, w.current.at)} · {formatValue(row.point.low)}°–
        {formatValue(row.point.high)}°
        {` · ${conditions(row)} · ${t("display.probability")} ${probability(row)} · ${t("display.precipitation")} ${rain(row.point, w.units.precipitationUnit)}`}
        {row.today && model.current !== null
          ? ` · ${t("display.current")} ${formatValue(model.current)}°`
          : ""}
        {indicators[cursor]?.labels && ` · ${indicators[cursor].labels}`}
      </p>
      <details className="data-table">
        <summary>{t("display.table")}</summary>
        <div className="table-scroll">
          <table>
            <caption>
              {t("daily.title")} · °{w.units.temperatureUnit}
            </caption>
            <thead>
              <tr>
                {[
                  t("chart.col.time"),
                  t("display.range"),
                  t("display.current"),
                  t("display.probability"),
                  t("display.precipitation"),
                  t("display.conditions"),
                ].map((s) => (
                  <th scope="col" key={s}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {model.rows.map((r, i) => (
                <tr key={r.point.at}>
                  <th scope="row">{dayLabel(r.point.at, w.current.at)}</th>
                  <td>
                    {formatValue(r.point.low)}°–{formatValue(r.point.high)}°
                  </td>
                  <td>{r.today ? formatValue(model.current) : "—"}</td>
                  <td>{probability(r)}</td>
                  <td>{rain(r.point, w.units.precipitationUnit)}</td>
                  <td>{conditions(r)}{indicators[i]?.labels && ` · ${indicators[i].labels}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
