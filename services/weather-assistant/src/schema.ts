import { Type } from '@sinclair/typebox';
import type { Static, TSchema } from '@sinclair/typebox';

function enumeration<const Values extends readonly [string, ...string[]]>(...values: Values) {
  return Type.Unsafe<Values[number]>({ type: 'string', enum: values });
}

function object<Fields extends Record<string, TSchema>>(fields: Fields) {
  return Type.Object(fields, { additionalProperties: false });
}

function list<Item extends TSchema>(item: Item, maxItems: number) {
  return Type.Array(item, { minItems: 1, maxItems });
}

const optional = Type.Optional;
const text = Type.String({ minLength: 1, maxLength: 160 });
const id = Type.String({ pattern: '^[A-Za-z0-9_-]{8,128}(?![\\s\\S])' });
const instant = Type.String({
  format: 'date-time',
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:[0-5]\\d(?:\\.\\d{1,9})?(?:Z|[+-]\\d{2}:\\d{2})(?![\\s\\S])',
});
const date = Type.String({ format: 'date' });
const zone = Type.String({ minLength: 1, maxLength: 80 });
const clock = Type.String({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' });
const offset = Type.String({ pattern: '^[+-]([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' });
const index = Type.Integer({ minimum: 0, maximum: 4 });
const country = Type.String({ pattern: '^[A-Z]{2}$' });
const language = enumeration('en', 'es', 'ja', 'de', 'pt', 'fr', 'ko');
const day = Type.Union([date, enumeration('today', 'tomorrow', 'weekend')]);
const reference = { ref: id, expiresAt: instant };

export const contractVersion = '1.0';
export const airStandards = ['airkorea', 'airkorea_who', 'aqicn', 'airnow'] as const;
export const pollutants = ['pm25', 'pm10', 'aqi', 'o3', 'co', 'no2', 'so2'] as const;
export const weatherMetrics = [
  'temperature', 'feels_like', 'yesterday_delta', 'wind', 'uv', 'pollen',
  'food_safety', 'sky', 'precipitation', 'warning',
] as const;
export const precipitationMetrics = [
  'precipitation_type', 'precipitation_amount', 'precipitation_probability',
] as const;
export const factMetrics = [
  'temperature', 'feels_like', 'yesterday_delta', 'wind', 'uv', 'pollen', 'food_safety',
  'sky', 'warning', 'ranked_summary', ...precipitationMetrics, ...pollutants, 'air_grade',
] as const;
export const gapReasons = [
  'unknown_name', 'ambiguous', 'expired_ref', 'time_gap', 'time_fold', 'unknown_zone',
  'no_permission', 'unavailable_position', 'unsupported_region', 'missing_field', 'gap',
  'expired', 'offline', 'provider_unavailable', 'budget', 'insufficient', 'coverage_mismatch',
  'unknown_issue', 'unknown_observation', 'missing_validity', 'approval_missing',
  'unsuitable_terrain', 'direction_required', 'time_choices', 'weekend_convention',
] as const;
export const reasonIds = [
  ...gapReasons, 'rain_in_window', 'possible_rain', 'dry_window', 'cold_conditions',
  'warm_conditions', 'suitable_conditions', 'marginal_conditions', 'unsafe_conditions',
  'official_warning', 'insufficient_weather', 'higher_value', 'lower_value', 'equivalent',
] as const;
const adviceActions = [
  'bring_umbrella', 'consider_umbrella', 'low_need', 'warmer_layers', 'lighter_layers',
  'proceed', 'reconsider', 'avoid',
] as const;
export const actionCodes = [...adviceActions, 'abstain'] as const;
export const activities = [
  'umbrella', 'clothing', 'outdoors', 'travel', 'hiking', 'camping', 'golf', 'laundry', 'car_wash',
] as const;
export const numericCriteria = ['temperature', 'precipitation', 'air_quality'] as const;
export const statuses = [
  'ok', 'partial', 'needs_location', 'needs_time', 'permission_required', 'unavailable',
  'unsupported',
] as const;

const place = Type.Union([
  object({ name: text, country: optional(country), locality: optional(text) }),
  object({ ref: id }),
  object({
    lat: Type.Number({ minimum: -90, maximum: 90 }),
    lon: Type.Number({ minimum: -180, maximum: 180 }),
    origin: enumeration('explicit_share', 'public_point'),
  }),
]);
const civilTime = Type.Object({
  kind: Type.Literal('civil'),
  day,
  clock: optional(clock),
  zone: optional(zone),
  endDay: optional(day),
  endClock: optional(clock),
  fold: optional(enumeration('earlier', 'later')),
}, {
  additionalProperties: false,
  dependentRequired: { endClock: ['endDay'], fold: ['clock'] },
});
const time = Type.Union([
  object({ kind: Type.Literal('now') }),
  object({ kind: Type.Literal('instant'), at: instant }),
  object({ kind: Type.Literal('interval'), from: instant, until: instant }),
  civilTime,
]);
const standard = enumeration(...airStandards);
const unitPreferences = Type.Object({
  temperature: optional(enumeration('C', 'F')),
  precipitation: optional(enumeration('mm', 'in')),
  speed: optional(enumeration('m/s', 'km/h', 'mph')),
  air: optional(standard),
}, { additionalProperties: false, minProperties: 1 });
const activity = enumeration(...activities);
const timed = { language, time, units: optional(unitPreferences) };

export const operationInputs = {
  resolve_location: object({ language, place }),
  get_weather: object({
    ...timed,
    place,
    view: enumeration('briefing', 'hourly', 'daily', 'life'),
    metrics: optional(Type.Array(enumeration(...weatherMetrics), {
      minItems: 1, maxItems: weatherMetrics.length, uniqueItems: true,
    })),
  }),
  get_precipitation: object({ ...timed, place }),
  get_air_quality: object({ ...timed, place, pollutant: enumeration(...pollutants) }),
  get_activity_advice: object({ ...timed, place, activity }),
  compare_locations: object({
    ...timed,
    places: Type.Array(place, { minItems: 2, maxItems: 5, uniqueItems: true }),
    criterion: enumeration(...numericCriteria, ...activities),
    direction: optional(enumeration('higher', 'lower')),
  }),
} as const;

export type Operation = keyof typeof operationInputs;
export type OperationInputs = { [Name in Operation]: Static<(typeof operationInputs)[Name]> };
export type Call<Name extends Operation = Operation> = {
  [Key in Name]: { name: Key; arguments: OperationInputs[Key] };
}[Name];

export const operationNames = Object.freeze(Object.keys(operationInputs) as Operation[]);
export const callSchema = {
  oneOf: operationNames.map(name => object({ name: Type.Literal(name), arguments: operationInputs[name] })),
};

const siteFields = {
  id,
  label: text,
  zone,
  resolution: enumeration('exact', 'nearby', 'approximate'),
  limitations: optional(list(text, 8)),
  ...reference,
};
const siteConstraints = {
  additionalProperties: false,
};
export const siteSchema = Type.Object(siteFields, siteConstraints);
export const windowSchema = object({ zone, localDate: date, endLocalDate: date, from: instant, until: instant });
const resultSite = Type.Object({
  ...siteFields, inputIndex: optional(index), window: optional(windowSchema),
}, siteConstraints);
const locationChoice = object({
  label: text, ...reference, country: optional(country), locality: optional(text),
});
const indexedChoice = object({ ...locationChoice.properties, inputIndex: index });
const timeOption = object({ at: instant, offset });
const timeChoice = object({
  inputIndex: index, zone, localDate: date, clock,
  options: Type.Array(timeOption, { minItems: 2, maxItems: 2 }),
});

const coverage = enumeration('instant', 'period', 'aggregate');
const factMetric = enumeration(...factMetrics);
const gap = object({
  reason: enumeration(...gapReasons),
  site: optional(id),
  field: optional(factMetric),
  from: optional(instant),
  until: optional(instant),
  essential: optional(Type.Boolean()),
});
export const factSchema = Type.Object({
  id,
  site: id,
  metric: factMetric,
  value: Type.Union([Type.Number(), text]),
  unit: enumeration(
    'C', 'F', 'm/s', 'km/h', 'mph', 'mm', 'in', '%', 'µg/m³', 'mg/m³', 'ppm', 'ppb',
    'index', 'grade', 'category', 'text',
  ),
  source: text,
  credit: optional(text),
  standard: optional(standard),
  pollutant: optional(enumeration(...pollutants)),
  basis: enumeration('observed', 'forecast', 'derived'),
  coverage,
  statistic: optional(enumeration('min', 'max')),
  issuedAt: optional(instant),
  observedAt: optional(instant),
  from: instant,
  until: instant,
  retrievedAt: instant,
  expiresAt: instant,
}, {
  additionalProperties: false,
  dependentSchemas: {
    statistic: { properties: { metric: { const: 'temperature' }, coverage: { const: 'aggregate' } } },
  },
});
const reasons = Type.Array(enumeration(...reasonIds), { minItems: 1, maxItems: 16, uniqueItems: true });
const supportingFacts = Type.Array(id, { minItems: 1, maxItems: 100, uniqueItems: true });
const decision = Type.Union([
  object({
    kind: Type.Literal('recommend'), site: id, facts: supportingFacts, reasons,
    action: optional(enumeration(...adviceActions)),
  }),
  object({ kind: Type.Literal('tie'), facts: supportingFacts, reasons }),
  object({ kind: Type.Literal('abstain'), action: Type.Literal('abstain'), reasons }),
]);
const precipitation = object({
  state: enumeration('wet', 'dry', 'unknown'),
  firstWetAt: optional(instant),
  onsetAt: optional(instant),
});

const pollutantQuery = '(?:pm25|pm10|aqi|o3|co|no2|so2)';
const viewQuery = '(?:hourly|daily|air(?:&pollutant=' + pollutantQuery + ')?)';
const pointPart = '-?(?:0|[1-9][0-9]{0,2})(?:\\.[0-9]{1,3})?';
const previewOriginPattern = '^https://link\\.todayweather\\.ai/';
const cityPreviewPattern =
  'place/[a-z0-9-]{1,64}(?:\\?view=' + viewQuery + ')?|' +
  'air/[a-z0-9-]{1,64}(?:\\?pollutant=' + pollutantQuery + ')?';
export const cityDetailUrlPattern = previewOriginPattern + '(?:' + cityPreviewPattern + ')(?![\\s\\S])';
export const detailUrlPattern = previewOriginPattern + '(?:' + cityPreviewPattern + '|' +
  'loc\\?lat=' + pointPart + '&lon=' + pointPart + '(?:&view=' + viewQuery + ')?)' +
  '(?![\\s\\S])';

export const resultSchema = Type.Object({
  status: enumeration(...statuses),
  contractVersion: Type.Literal(contractVersion),
  policyVersion: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' }),
  summary: Type.String({ minLength: 1, maxLength: 2048 }),
  language,
  places: optional(list(resultSite, 5)),
  choices: optional(list(indexedChoice, 25)),
  timeChoices: optional(list(timeChoice, 5)),
  facts: optional(list(factSchema, 1000)),
  gaps: optional(list(gap, 1000)),
  decision: optional(decision),
  precipitation: optional(precipitation),
  detailUrl: optional(Type.String({ pattern: detailUrlPattern, format: 'uri' })),
}, {
  additionalProperties: false,
  allOf: [
    { if: { properties: { status: { const: 'ok' } } }, then: { required: ['places'] } },
    { if: { properties: { status: { const: 'partial' } } }, then: { required: ['places', 'facts', 'gaps'] } },
    {
      if: { properties: { status: { enum: ['needs_location', 'needs_time', 'permission_required', 'unavailable', 'unsupported'] } } },
      then: { required: ['gaps'], not: { anyOf: [{ required: ['facts'] }, { required: ['detailUrl'] }, { required: ['precipitation'] }] } },
    },
    { if: { required: ['choices'] }, then: { properties: { status: { const: 'needs_location' } } } },
    { if: { required: ['timeChoices'] }, then: { properties: { status: { const: 'needs_time' } } } },
  ],
});

export const wireSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'TodayWeather assistant contract',
  oneOf: [{ $ref: '#/$defs/call' }, { $ref: '#/$defs/result' }],
  $defs: { call: callSchema, result: resultSchema, ...operationInputs },
} as const;

export const operationDefinitions = Object.freeze(operationNames.map(name => ({
  name,
  inputSchema: operationInputs[name],
  outputSchema: resultSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
})));

export type Language = Static<typeof language>;
export type Place = Static<typeof place>;
export type Time = Static<typeof time>;
export type Units = Static<typeof unitPreferences>;
export type Activity = Static<typeof activity>;
export type Site = Static<typeof siteSchema>;
export type ResultSite = Static<typeof resultSite>;
export type ResolvedWindow = Static<typeof windowSchema>;
export type LocationChoice = Static<typeof locationChoice>;
export type TimeChoice = Static<typeof timeChoice>;
export type Fact = Static<typeof factSchema>;
export type Gap = Static<typeof gap>;
export type Decision = Static<typeof decision>;
export type Result = Static<typeof resultSchema>;
export type Precipitation = Static<typeof precipitation>;
export type FactMetric = Fact['metric'];
export type GapReason = Gap['reason'];
export type ReasonId = typeof reasonIds[number];
export type ActionCode = typeof actionCodes[number];
export type AirStandard = typeof airStandards[number];
