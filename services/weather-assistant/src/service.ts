import { evaluateEvidence } from './evidence.js';
import type { EvidenceBundle, EvaluatedEvidence } from './evidence.js';
import { asInstant, compareInstant } from './instants.js';
import { formatWeatherResult } from './presentation/format.js';
import type { FormatContext } from './presentation/format.js';
import { isPrivateTarget, privateReferencePrefix, redactPrivateSites } from './presentation/privacy.js';
import { contractVersion, numericCriteria } from './schema.js';
import type {
  Call, Decision, Fact, Gap, Language, LocationChoice, Operation, OperationInputs, Place,
  ResolvedWindow, Result, ResultSite, Site, Time, TimeChoice, Units,
} from './schema.js';
import {
  ContractError, isSafeDetailUrl, parseCall, parseResult, validateResolvedSite, validateTime, validateWindow, verifyRequestedWindow,
} from './validation.js';

type MaybePromise<Value> = Value | Promise<Value>;
type Point = Extract<Place, { lat: number }>;
type TimedOperation = Exclude<Operation, 'resolve_location'>;
type TimedCall = Call<TimedOperation>;
type DecisionCall = Call<'get_activity_advice' | 'compare_locations'>;
export type ReadQuery = {
  [Name in TimedOperation]: {
    name: Name;
    arguments: Omit<OperationInputs[Name], 'place' | 'places'>;
  };
}[TimedOperation];

export type LocationOutcome<Target> =
  | { status: 'ok'; site: Site; target?: Target; publicPreview?: string }
  | {
    status: 'needs_location' | 'permission_required' | 'unsupported' | 'unavailable';
    reason: Gap['reason'];
    choices?: readonly LocationChoice[];
  };

export type TimeOutcome =
  | { status: 'ok'; window: ResolvedWindow }
  | {
    status: 'needs_time';
    reason: Extract<Gap['reason'], 'time_gap' | 'time_fold' | 'unknown_zone' | 'weekend_convention' | 'time_choices'>;
    choices?: Omit<TimeChoice, 'inputIndex'>;
  };

export interface ReadRequest<Target> {
  query: ReadQuery;
  site: ResultSite & { window: ResolvedWindow };
  requestAt: string;
  target?: Target;
}

export type ResultDraft = Omit<Result, 'summary'>;

export interface DecisionInput {
  query: Extract<ReadQuery, { name: DecisionCall['name'] }>;
  requestAt: string;
  sites: readonly ResultSite[];
  facts: readonly Fact[];
  gaps: readonly Gap[];
}

export interface DecisionOutcome {
  policyVersion: string;
  decision: Decision;
  /** Policy can report additional gaps discovered while qualifying evidence. */
  gaps?: readonly Gap[];
}

export interface DetailDestination {
  url: string;
  /** Matching URL independently approved as a public landmark by presentation policy. */
  approvedPublicPointUrl?: string;
}

export interface WeatherAssistantDependencies<TrustedContext = unknown, Target = unknown> {
  clock: () => string;
  authorizePoint?: (point: Readonly<Point>, context: TrustedContext | undefined, requestAt: string) => MaybePromise<boolean>;
  resolve: (place: Place, language: Language, context: TrustedContext | undefined) =>
    MaybePromise<LocationOutcome<Target>>;
  resolveTime: (time: Time, site: Site, requestAt: string, context: TrustedContext | undefined) =>
    MaybePromise<TimeOutcome>;
  readWeather: (request: ReadRequest<Target>, context: TrustedContext | undefined) =>
    MaybePromise<EvidenceBundle>;
  decide?: (input: DecisionInput) => MaybePromise<DecisionOutcome | undefined>;
  format?: (result: Readonly<ResultDraft>, context: FormatContext) => string;
  /** Trusted preferences applied before reading evidence. Explicit request units take precedence. */
  unitsFor?: (explicit: Units | undefined, context: TrustedContext | undefined) => Units;
  /** Trusted policy for a single successful public target, including approval for coordinate previews. */
  detailUrl?: (
    call: Readonly<Call>,
    location: Readonly<Extract<LocationOutcome<Target>, { status: 'ok' }>>,
    context: TrustedContext | undefined,
  ) => DetailDestination | undefined;
}

export type WeatherAssistant<TrustedContext = unknown> = {
  [Name in Operation]: (args: OperationInputs[Name], context?: TrustedContext) => Promise<Result>;
} & {
  execute(call: unknown, context?: TrustedContext): Promise<Result>;
};

function toReadQuery(call: TimedCall): ReadQuery {
  if (call.name === 'compare_locations') {
    const { places: _places, ...args } = call.arguments;
    return { name: call.name, arguments: args };
  }
  const { place: _place, ...args } = call.arguments;
  // The name and the remaining arguments are still paired by the validated call.
  return { name: call.name, arguments: args } as ReadQuery;
}

function validClock(value: string): string {
  try {
    return asInstant(value).toString();
  } catch {
    throw new ContractError('dependency', 'Invalid request clock');
  }
}

export function createWeatherAssistant<TrustedContext = unknown, Target = unknown>(
  dependencies: WeatherAssistantDependencies<TrustedContext, Target>,
): WeatherAssistant<TrustedContext> {
  async function execute(input: unknown, trustedContext?: TrustedContext): Promise<Result> {
    // Validate and take a snapshot before any dependency, including the clock, can run.
    const parsed = parseCall(input);
    const call = parseCall(JSON.parse(JSON.stringify(parsed)));
    const args = call.arguments;
    const requestAt = validClock(dependencies.clock());
    const requestPlaces = 'places' in args ? args.places : [args.place];

    const privateIds = new Set<string>();

    function finish(
      result: Omit<ResultDraft, 'language' | 'contractVersion' | 'policyVersion'> & { policyVersion?: string },
      location?: Extract<LocationOutcome<Target>, { status: 'ok' }>,
    ) {
      const draft = redactPrivateSites({
        ...result, language: args.language, contractVersion, policyVersion: result.policyVersion ?? 'reference-1',
      }, privateIds);
      // Check wire semantics before handing facts to presentation code.
      parseResult({ ...draft, summary: 'Weather' }, { call, at: requestAt });
      const inputPlace = requestPlaces.length === 1 ? requestPlaces[0] : undefined;
      let detailUrl: string | undefined;
      let approvedPublicPointUrl: string | undefined;
      if (location && inputPlace && !privateIds.has(location.site.id)) {
        if (dependencies.detailUrl) {
          const candidate = dependencies.detailUrl(call, location, trustedContext);
          if (candidate && isSafeDetailUrl(candidate.url, candidate.approvedPublicPointUrl)) {
            detailUrl = candidate.url;
            approvedPublicPointUrl = candidate.approvedPublicPointUrl;
          }
        } else if (location.target === undefined && !('lat' in inputPlace) &&
          location.publicPreview && isSafeDetailUrl(location.publicPreview)) {
          // Existing targetless adapters may supply a trusted, canonical city preview.
          detailUrl = location.publicPreview;
        }
      }
      const summary = (dependencies.format ?? formatWeatherResult)(draft, {
        current: 'time' in args && args.time.kind === 'now', placeCount: requestPlaces.length,
      });
      return parseResult(
        { ...draft, summary, ...(detailUrl && { detailUrl }) },
        { call, at: requestAt, ...(approvedPublicPointUrl && { approvedPublicPointUrl }) },
      );
    }

    for (const place of requestPlaces) {
      if ('lat' in place && await dependencies.authorizePoint?.(place, trustedContext, requestAt) !== true) {
        return finish({ status: 'permission_required', gaps: [{ reason: 'no_permission' }] });
      }
    }

    if (requestPlaces.some(place => 'ref' in place && place.ref.startsWith(privateReferencePrefix))) {
      return finish({ status: 'needs_location', gaps: [{ reason: 'expired_ref' }] });
    }

    const locations = await Promise.all(requestPlaces.map(place => dependencies.resolve(place, args.language, trustedContext)));
    const sites: ResultSite[] = [];
    const gaps: Gap[] = [];
    const choices: NonNullable<Result['choices']> = [];
    let blocked: Exclude<LocationOutcome<Target>['status'], 'ok'> | undefined;
    for (const [index, location] of locations.entries()) {
      const place = requestPlaces[index]!;
      const explicitShare = 'lat' in place && place.origin === 'explicit_share';
      if (location.status !== 'ok') {
        // A permission denial suppresses candidates returned for other sites.
        if (location.status === 'permission_required') return finish({
          status: 'permission_required', gaps: [{ reason: location.reason }],
        });
        blocked = !blocked || location.status === 'needs_location' ? location.status : blocked;
        gaps.push({ reason: location.reason });
        if (!explicitShare) choices.push(...location.choices?.map(choice => ({ ...choice, inputIndex: index })) ?? []);
        continue;
      }
      validateResolvedSite(location.site);
      if (location.site.expiresAt && compareInstant(requestAt, location.site.expiresAt) >= 0) {
        blocked = 'needs_location';
        gaps.push({ reason: 'expired_ref' });
        continue;
      }
      if (explicitShare || isPrivateTarget(location.target)) privateIds.add(location.site.id);
      sites.push({ ...location.site, inputIndex: index });
    }
    if (blocked) return finish({ status: blocked, gaps, ...(choices.length ? { choices } : {}) });
    if (new Set(sites.map(site => site.id)).size !== sites.length) {
      return finish({ status: 'needs_location', gaps: [{ reason: 'insufficient' }] });
    }

    const location = locations.length === 1 && locations[0]?.status === 'ok' ? locations[0] : undefined;
    if (call.name === 'resolve_location') {
      return finish({ status: 'ok', places: sites }, location);
    }

    const timeChoices: TimeChoice[] = [];
    const timedSites: ReadRequest<Target>['site'][] = [];
    for (const [index, site] of sites.entries()) {
      validateTime(call.arguments.time, site.zone, requestAt);
      const resolved = await dependencies.resolveTime(call.arguments.time, site, requestAt, trustedContext);
      if (resolved.status !== 'ok') {
        gaps.push({ reason: resolved.reason, site: site.id });
        if (resolved.choices) timeChoices.push({ ...resolved.choices, inputIndex: index });
        continue;
      }
      validateWindow(resolved.window);
      verifyRequestedWindow(call.arguments.time, site, resolved.window, requestAt);
      timedSites.push({ ...site, window: resolved.window });
    }
    if (gaps.length) return finish({
      status: 'needs_time', places: sites, gaps, ...(timeChoices.length ? { timeChoices } : {}),
    });

    const requestedQuery = toReadQuery(call);
    const selectedUnits = dependencies.unitsFor?.(requestedQuery.arguments.units, trustedContext);
    const units = selectedUnits && { ...selectedUnits, ...requestedQuery.arguments.units };
    const evidenceCall = units ? { ...call, arguments: { ...call.arguments, units } } as TimedCall : call;
    const query = toReadQuery(evidenceCall);
    const evidence = await Promise.all(timedSites.map(async (site, index): Promise<EvaluatedEvidence> => {
      const match = locations[index];
      const target = match?.status === 'ok' ? match.target : undefined;
      let bundle: EvidenceBundle;
      try {
        bundle = await dependencies.readWeather({
          query, site, requestAt, ...(target === undefined ? {} : { target }),
        }, trustedContext);
      } catch (error) {
        if (call.name !== 'compare_locations' || error instanceof ContractError) throw error;
        bundle = { gaps: [{ reason: 'provider_unavailable', site: site.id }] };
      }
      const evaluated = evaluateEvidence(evidenceCall, site, bundle, requestAt);
      if (!evaluated.facts.length && !evaluated.gaps.length) {
        evaluated.gaps.push({ reason: 'missing_field', site: site.id });
      }
      return evaluated;
    }));
    const facts = evidence.flatMap(result => result.facts);
    gaps.push(...evidence.flatMap(result => result.gaps));
    const precipitation = evidence[0]?.precipitation;
    let decision: Decision | undefined;
    let policyVersion: string | undefined;
    if (call.name === 'get_activity_advice' || call.name === 'compare_locations') {
      const policyFacts = call.name === 'compare_locations' && call.arguments.criterion === 'air_quality' &&
        call.arguments.time.kind !== 'now' ? facts.filter(fact => fact.basis === 'forecast') : facts;
      const preferenceMissing = call.name === 'compare_locations' &&
        numericCriteria.some(criterion => criterion === call.arguments.criterion) && !call.arguments.direction;
      if (preferenceMissing) gaps.push({ reason: 'direction_required' });
      if (policyFacts.length && gaps.every(gap => gap.essential === false)) {
        // Validate inputs to the injected policy before it can consume the evidence.
        parseResult({
          status: gaps.length ? 'partial' : 'ok', contractVersion, language: args.language, policyVersion: 'reference-1',
          summary: 'Weather', places: timedSites, facts, ...(gaps.length ? { gaps } : {}),
        }, { call, at: requestAt });
        const verdict = await dependencies.decide?.({
          query: query as Extract<ReadQuery, { name: DecisionCall['name'] }>,
          requestAt, sites: timedSites, facts: policyFacts, gaps,
        });
        decision = verdict?.decision;
        policyVersion = verdict?.policyVersion;
        for (const gap of verdict?.gaps ?? []) {
          const matching = gaps.findIndex(prior => prior.reason === gap.reason && prior.site === gap.site &&
            prior.field === gap.field && prior.from === gap.from && prior.until === gap.until);
          if (matching === -1) gaps.push(gap);
          else if (gaps[matching]?.essential === false && gap.essential !== false) gaps[matching] = gap;
        }
        if (!decision) gaps.push({ reason: 'approval_missing' });
      }
      if (decision?.kind === 'abstain' && !gaps.length) gaps.push({ reason: 'insufficient' });
      decision ??= {
        kind: 'abstain', action: 'abstain', reasons: [
          preferenceMissing ? 'direction_required'
            : gaps.some(gap => gap.reason === 'approval_missing') ? 'approval_missing' : 'insufficient_weather',
        ],
      };
    }

    return finish({
      status: !facts.length ? 'unavailable' : gaps.length ? 'partial' : 'ok',
      places: timedSites,
      ...(facts.length ? { facts } : {}),
      ...(gaps.length ? { gaps } : {}),
      ...(facts.length && precipitation ? { precipitation } : {}),
      ...(decision ? { decision } : {}),
      ...(policyVersion ? { policyVersion } : {}),
    }, facts.length ? location : undefined);
  }

  return {
    execute,
    resolve_location: (args, context) => execute({ name: 'resolve_location', arguments: args }, context),
    get_weather: (args, context) => execute({ name: 'get_weather', arguments: args }, context),
    get_precipitation: (args, context) => execute({ name: 'get_precipitation', arguments: args }, context),
    get_air_quality: (args, context) => execute({ name: 'get_air_quality', arguments: args }, context),
    get_activity_advice: (args, context) => execute({ name: 'get_activity_advice', arguments: args }, context),
    compare_locations: (args, context) => execute({ name: 'compare_locations', arguments: args }, context),
  };
}
