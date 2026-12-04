import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import {
  convertValue,
  formatValue,
  type CoordinateAirForecast,
  type HourlyPill,
  type RegionalPollen,
  type Weather,
} from "@todayweather/core";
import { ExternalLink } from "./navigation";
import { coreText, t } from "./i18n";
import { dateText, hourText, instantText } from "./locale";
import { pollutantUnit } from "./air";
import { windText } from "./format";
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
  onDismiss,
  children,
}: {
  title: string;
  trigger?: HTMLElement;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger) {
        const target = trigger.isConnected
          ? trigger
          : document.getElementById("main-content");
        target?.focus({ preventScroll: true });
      }
    };
  }, [trigger]);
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
  return warning.effective !== undefined && warning.end !== undefined
    ? `${instantText(new Date(warning.effective), zone)} – ${instantText(new Date(warning.end), zone)} (${zone})`
    : undefined;
}

export function WarningDetails({
  warnings,
  zone,
}: {
  warnings: ActiveWarning[];
  zone: string;
}) {
  return warnings.map((warning) => (
    <section key={warning.key} className="warning-detail">
      <h3>{warning.headline || warning.event}</h3>
      <p>
        {[warning.issuer, warning.severity, warning.scope]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {warning.effective !== undefined && <p>{validity(warning, zone)}</p>}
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

function speed(value: number, unit: string) {
  return `${formatValue(convertValue(value, "wind", "m/s", unit), 1)} ${unit === "bft" ? "Bft" : unit}`;
}

function warningTone(severity: string | undefined) {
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

export function ForecastContext({
  forecast,
  weather,
  warnings,
  onWarning,
  onAir,
  onPollen,
}: {
  forecast: RegionalForecast;
  weather: Weather;
  warnings: ActiveWarning[];
  onWarning: (trigger: HTMLElement) => void;
  onAir?: (trigger: HTMLElement) => void;
  onPollen: (trigger: HTMLElement) => void;
}) {
  if (!forecast.tier1Keys.length) return null;
  const {
    hourly,
    now,
    todayRow,
    temperatureDelta,
    todayUv,
    uvWindow,
    windKind,
    time,
    coordinatePollen,
  } = forecast;
  const next24 = hourly.filter(
    ({ atMs }) => atMs >= now && atMs <= now + 86_400_000,
  );
  const max = (field: "windGustMps" | "windMps" | "wbgtC") =>
    Math.max(
      ...next24.map((row) =>
        field === "windMps" && row.windGustMps !== undefined
          ? -Infinity
          : (row[field] ?? -Infinity),
      ),
    );
  const pollen = coordinatePollen && [
    ...coordinatePollen.plants,
    ...coordinatePollen.types,
  ];
  const pollenValue = forecast.kmaGrades.some((grade) => grade >= 2)
    ? `${Math.max(...forecast.kmaGrades)}/3`
    : coordinatePollen?.source === "cams_europe"
      ? `${formatValue(Math.max(...(pollen ?? []).map((entry) => entry.concentration ?? -Infinity)), 1)} grains/m³`
      : `${Math.max(...(pollen ?? []).map((entry) => entry.index ?? -Infinity))}/5`;
  const peakWbgt = max("wbgtC");
  const values = {
    aqi: t("pollutant.aqi"),
    wind_gust: windKind
      ? `${t(`regional.${windKind}`)} · ${speed(max(windKind === "gust" ? "windGustMps" : "windMps"), weather.units.windSpeedUnit)}`
      : "",
    wbgt_heat: t("regional.wbgtPeak", {
      value: temperature(peakWbgt, weather.units.temperatureUnit),
      risk: wbgtRisk(peakWbgt),
    }),
    heat_feels:
      temperatureDelta === undefined
        ? ""
        : `${t("metric.feelsLike")} · ${temperature(temperatureDelta, weather.units.temperatureUnit)}`,
    uv: uvWindow
      ? t("regional.uvWindow", {
          start: hourText(time.wallStamp(uvWindow.startMs)),
          end: hourText(time.wallStamp(uvWindow.endMs)),
        }) +
        (uvWindow.peak >= 6
          ? " · " + t("regional.uvPeak", { value: uvWindow.peak })
          : "")
      : `UV ${todayUv}`,
    night_heat: `${t("regional.nightHeat")} · ${formatValue(todayRow?.low, 1)}°${weather.units.temperatureUnit}`,
    pollen: `${t("regional.pollen")} · ${pollenValue}`,
  };
  return (
    <div className="regional-context">
      {forecast.tier1Keys.map((key) => {
        if (key === "warning") {
          const warning = warnings[0];
          return (
            <button
              type="button"
              key={key}
              className="regional-warning"
              data-severity-tone={warningTone(warning.severity)}
              onClick={(event) => onWarning(event.currentTarget)}
            >
              <strong>
                {warning.event}
                {warning.severity ? ` · ${warning.severity}` : ""}
              </strong>
              <span>
                {warning.issuer}
                {warnings.length > 1 ? ` · +${warnings.length - 1}` : ""}
              </span>
              <span>{validity(warning, time.zone)}</span>
            </button>
          );
        }
        const action =
          key === "aqi" ? onAir : key === "pollen" ? onPollen : undefined;
        return action ? (
          <button
            type="button"
            key={key}
            className="regional-chip"
            onClick={(event) => action(event.currentTarget)}
          >
            {values[key]}
          </button>
        ) : (
          <span className="regional-chip" key={key}>
            {values[key]}
          </span>
        );
      })}
    </div>
  );
}

const speciesLabels = {
  BIRCH: "regional.birch",
  JAPANESE_CEDAR: "regional.japaneseCedar",
} as const;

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
              const key =
                speciesLabels[entry.code as keyof typeof speciesLabels];
              return (
                <li key={`${entry.code}:${index}`}>
                  {key ? t(key) : entry.code.replaceAll("_", " ")}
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

function StationTrend({ data }: { data: StationTrendData }) {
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

export function HourlyMetrics({
  weather,
  forecast,
  active,
  onChange,
  onAir,
  children,
}: {
  weather: Weather;
  forecast: RegionalForecast;
  active: HourlyPill;
  onChange: (pill: HourlyPill) => void;
  onAir?: (trigger: HTMLElement) => void;
  children: ReactNode;
}) {
  const id = useId();
  const { pills, hourly, time, pointsByInstant, freshAir, coordinatePollen } =
    forecast;
  const selected = pills.includes(active) ? active : "weather";
  const tempUnit = weather.units.temperatureUnit;
  const windUnit = weather.units.windSpeedUnit;
  return (
    <>
      <div
        className="hourly-metrics"
        role="tablist"
        aria-label={t("regional.metric")}
        onKeyDown={(event) => {
          const index = pills.indexOf(selected);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? pills.length - 1
                : event.key === "ArrowRight"
                  ? (index + 1) % pills.length
                  : event.key === "ArrowLeft"
                    ? (index + pills.length - 1) % pills.length
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          onChange(pills[next]);
          event.currentTarget.querySelectorAll("button")[next].focus();
        }}
      >
        {pills.map((pill) => (
          <button
            key={pill}
            type="button"
            role="tab"
            id={`${id}-${pill}`}
            aria-controls={`${id}-panel`}
            aria-selected={selected === pill}
            tabIndex={selected === pill ? 0 : -1}
            onClick={() => onChange(pill)}
          >
            {t(`regional.${pill}`)}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${selected}`}
        tabIndex={0}
      >
        {selected === "weather" ? (
          children
        ) : selected === "airPollen" ? (
          <>
            {onAir && (
              <button
                className="button"
                onClick={(event) => onAir(event.currentTarget)}
              >
                {t("regional.airDetails")}
              </button>
            )}
            {forecast.stationTrend && (
              <StationTrend data={forecast.stationTrend} />
            )}
            {freshAir && <AirForecastTable data={freshAir} zone={time.zone} />}
            <PollenDetails
              pollen={coordinatePollen ? [coordinatePollen] : []}
              kma={forecast.kmaPollen}
            />
          </>
        ) : (
          <ul className="hourly-metric-rows">
            {hourly.map((row) => {
              const point = pointsByInstant.get(row.atMs);
              const at = time.wallStamp(row.atMs);
              const values =
                selected === "wind"
                  ? [
                      row.windMps !== undefined
                        ? `${t("regional.windSpeed")} ${speed(row.windMps, windUnit)}`
                        : point?.wind != null
                          ? `${t("regional.windSpeed")} ${formatValue(point.wind, 1)} Bft`
                          : "",
                      row.windGustMps !== undefined
                        ? `${t("regional.gust")} ${speed(row.windGustMps, windUnit)}`
                        : "",
                      row.windDegrees !== undefined
                        ? `${t("regional.direction")} ${windText(point?.windDirection ?? "")} ${row.windDegrees}°`
                        : "",
                    ]
                  : [
                      row.feelsLikeC !== undefined
                        ? `${t("metric.feelsLike")} ${temperature(row.feelsLikeC, tempUnit)}`
                        : "",
                      row.humidity !== undefined
                        ? `${t("metric.humidity")} ${row.humidity}%`
                        : "",
                      row.uvIndex !== undefined ? `UV ${row.uvIndex}` : "",
                      row.wbgtC !== undefined
                        ? `${t("regional.wbgt")} ${temperature(row.wbgtC, tempUnit)}`
                        : "",
                    ];
              const supported = values.filter(Boolean);
              return (
                supported.length > 0 && (
                  <li key={row.atMs}>
                    <strong>
                      {dateText(at)} {hourText(at)}
                    </strong>
                    {selected === "wind" && row.windDegrees !== undefined && (
                      <ArrowUp
                        size={16}
                        aria-hidden="true"
                        style={{
                          transform: `rotate(${row.windDegrees + 180}deg)`,
                        }}
                      />
                    )}
                    <span>{supported.join(" · ")}</span>
                  </li>
                )
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
