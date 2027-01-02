import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  convertValue,
  formatValue,
  type CoordinateAirForecast,
  type RegionalPollen,
  type Weather,
} from "@todayweather/core";
import { kmaWarningName, pollenSpecies } from "./forecast-presentation";
import { ExternalLink } from "./navigation";
import { coreText, t } from "./i18n";
import { dateText, hourText, instantText } from "./locale";
import { pollutantUnit } from "./air";
import {
  kmaGrades,
  stationTrendCodes,
  type KmaPollen,
  type ActiveWarning,
  type RegionalForecast,
} from "./regional-weather";

export function DetailDialog({
  title,
  trigger,
  fallbackFocus = false,
  onDismiss,
  children,
}: {
  title: string;
  trigger?: HTMLElement;
  fallbackFocus?: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const scroll = { x: window.scrollX, y: window.scrollY };
    const width = window.innerWidth;
    const anchorY = trigger?.getBoundingClientRect().top;
    const chart = trigger?.closest<HTMLElement>(".chart-scroll");
    const chartOffset = chart?.scrollLeft;
    const anchor = chart && [...chart.querySelectorAll<HTMLElement>("[data-forecast-at]")]
      .find(column => column.offsetLeft + column.offsetWidth > chart.scrollLeft);
    const chartInset = anchor && chartOffset !== undefined ? anchor.offsetLeft - chartOffset : undefined;
    dialog.showModal();
    return () => {
      dialog.close();
      if (chart && chartOffset !== undefined) {
        const resolved = width !== window.innerWidth && anchor?.dataset.forecastAt
          ? [...chart.querySelectorAll<HTMLElement>("[data-forecast-at]")]
            .find(column => column.dataset.forecastAt === anchor.dataset.forecastAt) : undefined;
        chart.scrollLeft = resolved && chartInset !== undefined ? resolved.offsetLeft - chartInset : chartOffset;
      }
      const y = width !== window.innerWidth && anchorY !== undefined && trigger?.isConnected
        ? window.scrollY + trigger.getBoundingClientRect().top - anchorY : scroll.y;
      window.scrollTo(scroll.x, y);
      if (trigger || fallbackFocus) {
        const target = trigger?.isConnected
          ? trigger
          : document.getElementById("main-content");
        target?.focus({ preventScroll: true });
      }
    };
  }, [trigger, fallbackFocus]);
  return (
    <dialog
      className="confirm-dialog regional-dialog"
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
    >
      <div className="section-head">
        <h2 id={titleId}>{title}</h2>
        <button className="button" autoFocus onClick={onDismiss}>
          {t("regional.close")}
        </button>
      </div>
      {children}
    </dialog>
  );
}

function validity(warning: ActiveWarning, zone: string) {
  const start = warning.french ? warning.starts : warning.effective;
  return start !== undefined && warning.end !== undefined
    ? `${instantText(new Date(start), zone)} – ${instantText(new Date(warning.end), zone)} (${zone})`
    : undefined;
}

export function WarningDetails({
  warnings,
  zone,
  continuationIds = [],
}: {
  warnings: ActiveWarning[];
  zone?: string;
  continuationIds?: readonly string[];
}) {
  return warnings.map((warning) => (
    <section key={warning.key} className="warning-detail">
      <h3>{warning.issuerId === "kma" ? kmaWarningName(warning) : warning.headline || warning.event}</h3>
      {warning.issuerId === "kma" && kmaWarningName(warning) !== warning.event && <p>{warning.event}</p>}
      <p>
        {[warning.issuer, warning.severity, warning.scope]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {warning.effective !== undefined && Number.isFinite(warning.effective) && (
        <p>{t("forecast.text.published")} · {instantText(new Date(warning.effective), zone ?? "UTC")} {!zone && "UTC"}</p>
      )}
      {validity(warning, zone ?? "UTC") && <p>
        {warning.french && <>{t(warning.periodMaximum ? "forecast.periodMax" : "forecast.coverage")} · </>}
        {validity(warning, zone ?? "UTC")}
      </p>}
      {warning.id && continuationIds.includes(warning.id) && <p>{t("forecast.continuation")}</p>}
      {warning.description && <p>{warning.description}</p>}
      {warning.instruction && <p>{warning.instruction}</p>}
      {warning.sourceUrl && (
        <ExternalLink className="text-link" url={warning.sourceUrl}>
          {t("regional.warningSource")} <ArrowUpRight size={14} />
        </ExternalLink>
      )}
    </section>
  ));
}

function temperature(value: number, unit: string) {
  return `${formatValue(convertValue(value, "temperature", "C", unit), 1)}°${unit}`;
}

export function warningTone(severity: string | undefined) {
  switch (severity?.trim().toLowerCase()) {
    case "green":
    case "vert":
    case "verde":
      return "green";
    case "yellow":
    case "jaune":
    case "amarillo":
    case "moderate":
      return "yellow";
    case "orange":
    case "naranja":
    case "severe":
      return "orange";
    case "red":
    case "rouge":
    case "rojo":
    case "extreme":
      return "red";
    default:
      return "unknown";
  }
}

// Japan Ministry of the Environment daily-life WBGT guidance.
// https://www.wbgt.env.go.jp/en/wbgt.php
// RX-1 displays a WBGT chip only at or above 25°C.
function wbgtRisk(peakC: number) {
  if (peakC >= 31) return t("regional.wbgtDanger");
  if (peakC >= 28) return t("regional.wbgtSevereWarning");
  return t("regional.wbgtWarning");
}

export function ForecastTimedEvidence({ forecast, weather }: { forecast: RegionalForecast; weather: Weather }) {
  const peakWbgt = Math.max(...forecast.hourly.filter(row => row.atMs >= forecast.now && row.atMs <= forecast.now + 86_400_000)
    .map(row => row.wbgtC ?? -Infinity));
  const daylight = forecast.uvWindow;
  if (!Number.isFinite(peakWbgt) && !daylight) return null;
  return <dl className="forecast-timed-evidence">
    {Number.isFinite(peakWbgt) && <div>
      <dt>{t("regional.wbgt")}</dt><dd>{t("regional.wbgtPeak", {
        value: temperature(peakWbgt, weather.units.temperatureUnit), risk: wbgtRisk(peakWbgt),
      })}</dd>
    </div>}
    {daylight && <div>
      <dt>UV</dt><dd>{t("regional.uvWindow", {
        start: hourText(forecast.time.wallStamp(daylight.startMs)), end: hourText(forecast.time.wallStamp(daylight.endMs)),
      })} · {t("regional.uvPeak", { value: daylight.peak })}</dd>
    </div>}
  </dl>;
}

export function PollenDetails({
  pollen,
  kma,
}: {
  pollen: RegionalPollen[];
  kma?: KmaPollen;
}) {
  const kmaRows = kma
    ? ([
        [t("detail.pollenOak"), kma.pollenOak],
        [t("detail.pollenPine"), kma.pollenPine],
        [t("detail.pollenWeeds"), kma.pollenWeeds],
      ] as const)
    : [];
  return (
    <>
      {kmaGrades(kma).length > 0 && (
        <section className="pollen-detail">
          <h3>{t("regional.pollen")} · KMA</h3>
          <ul>
            {kmaRows.map(([name, grade]) =>
              grade === undefined ? null : (
                <li key={name}>
                  {name} · {grade}/3
                </li>
              ),
            )}
          </ul>
        </section>
      )}
      {pollen.map((row) => (
        <section key={row.date} className="pollen-detail">
          <h3>
            {t("regional.pollen")} ·{" "}
            {row.source === "google"
              ? t("regional.utcDate", { day: row.date })
              : row.date}
          </h3>
          {row.source === "cams_europe" && (
            <p>
              {t("regional.dailyMax")} · {t("regional.referenceTime")}{" "}
              {row.referenceTime}
            </p>
          )}
          <ul>
            {[...row.plants, ...row.types].map((entry, index) => {
              return (
                <li key={`${entry.code}:${index}`}>
                  {pollenSpecies(entry.code) ?? t("regional.pollen")}
                  {entry.concentration !== undefined &&
                    ` · ${formatValue(entry.concentration, 1)} grains/m³`}
                  {entry.index !== undefined && ` · ${entry.index}/5`}
                  {entry.inSeason !== undefined &&
                    ` · ${t(entry.inSeason ? "regional.inSeason" : "regional.outOfSeason")}`}
                </li>
              );
            })}
          </ul>
          <p>
            {row.attribution}
            {row.source === "cams_europe" &&
            !row.attribution.includes("CC BY 4.0")
              ? " · CC BY 4.0"
              : ""}
          </p>
        </section>
      ))}
    </>
  );
}

export function AirForecastTable({
  data,
  zone,
}: {
  data: CoordinateAirForecast;
  zone: string;
}) {
  const pollutants = [
    ...new Set(data.rows.flatMap((row) => Object.keys(row.pollutants))),
  ] as (keyof CoordinateAirForecast["rows"][number]["pollutants"])[];
  const indexLabels =
    data.source === "openweather"
      ? [t("regional.owm")]
      : [t("regional.uaqi"), t("pollutant.aqi")];
  return (
    <section className="panel coordinate-air">
      <h3>{t("air.legend.forecast")}</h3>
      <p>{data.attribution}</p>
      <div className="table-scroll">
        <table>
          <caption>
            {t("weather.air.aqiForecast")} · {zone}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t("regional.pollutantTime")}</th>
              {indexLabels.map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
              {pollutants.map((code) => (
                <th key={code} scope="col">
                  {t(`pollutant.${code}`)} ({pollutantUnit(code)})
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.at}>
                <th scope="row">{instantText(new Date(row.at), zone)}</th>
                {data.source === "openweather" ? (
                  <td>{formatValue(row.indexes.owm)}</td>
                ) : (
                  <>
                    <td>{formatValue(row.indexes.uaqi)}</td>
                    <td>
                      {row.indexes.local
                        ? `${row.indexes.local.aqi} (${row.indexes.local.code})`
                        : "—"}
                    </td>
                  </>
                )}
                {pollutants.map((code) => (
                  <td key={code}>
                    {formatValue(
                      row.pollutants[code],
                      pollutantUnit(code) === "ppm" ? 3 : 1,
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type StationTrendData = NonNullable<RegionalForecast["stationTrend"]>;

function StationTrendTable({
  title,
  rows,
}: {
  title: string;
  rows: StationTrendData["observed"];
}) {
  if (!rows.size) return null;
  return (
    <div className="table-scroll">
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{t("chart.col.time")}</th>
            {stationTrendCodes.map((code) => (
              <th key={code} scope="col">
                {t(`pollutant.${code}`)} {pollutantUnit(code)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...rows]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([at, row]) => (
              <tr key={at}>
                <th scope="row">
                  {dateText(at)} {hourText(at)}
                </th>
                {stationTrendCodes.map((code) => (
                  <td key={code}>
                    {formatValue(row[code], code === "o3" ? 3 : 0)}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

export function StationTrend({ data }: { data: StationTrendData }) {
  const { station, current, observed, forecast } = data;
  return (
    <>
      {(Object.keys(current).length > 0 || observed.size > 0) && (
        <section>
          <h3>{t("air.legend.observed")}</h3>
          <p>
            {[coreText(station.name), station.observedAt, station.attribution]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {Object.keys(current).length > 0 && (
            <dl>
              {stationTrendCodes.map((code) => {
                const value = current[code];
                return value === undefined ? null : (
                  <div key={code}>
                    <dt>{t(`pollutant.${code}`)}</dt>
                    <dd>
                      {formatValue(value, code === "o3" ? 3 : 0)}{" "}
                      {pollutantUnit(code)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          <StationTrendTable rows={observed} title={t("air.legend.observed")} />
        </section>
      )}
      <StationTrendTable
        rows={forecast}
        title={[t("air.legend.forecast"), station.forecastSource]
          .filter(Boolean)
          .join(" · ")}
      />
    </>
  );
}
