import data from './policy-v1.json' with { type: 'json' };
import type { ActionCode, FactMetric, OperationInputs, ReasonId } from '../schema.js';

export type Criterion = OperationInputs['compare_locations']['criterion'];

export interface PolicyInput {
  readonly metric: FactMetric;
  readonly coverage: 'instant' | 'period' | 'period-or-point';
}

type Reduction = 'maximum' | 'minimum' | 'mean' | 'sum';

interface Predicate {
  readonly metric: FactMetric;
  readonly reduce: Reduction;
  readonly comparison: 'gte' | 'lte';
  readonly threshold: number;
}

export interface ActivityRule {
  readonly action: ActionCode;
  readonly reason: ReasonId;
  readonly rank: number;
  readonly anyOf: readonly Predicate[];
}

interface BaseCriterion {
  readonly maxWindowSeconds: number;
  readonly inputs: readonly PolicyInput[];
}

export type CriterionPolicy = BaseCriterion & (
  | { readonly kind: 'numeric'; readonly reduce: Reduction; readonly tieTolerance: number }
  | { readonly kind: 'activity'; readonly compare: boolean; readonly rules: readonly ActivityRule[] }
);

interface PolicyTable {
  readonly version: string;
  readonly scope: 'conformance';
  readonly geographicFit: 'exact';
  readonly requiresCredit: boolean;
  readonly maxForecastAgeSeconds: number;
  readonly maxObservationAgeSeconds: number;
  readonly maxObservationSkewSeconds: number;
  readonly maxLeadSeconds: number;
  readonly sampleSeconds: number;
  readonly maxSupportingFacts: number;
  readonly thresholdTolerance: number;
  readonly ranking: {
    readonly tieReason: ReasonId;
    readonly tiedSubsetReason: ReasonId;
    readonly unsafeBestReason: ReasonId;
  };
  readonly normalization: Readonly<Partial<Record<string, { readonly scale: number; readonly offset: number }>>>;
  readonly precipitationType: Readonly<Partial<Record<string, number>>>;
  readonly warningValue: { readonly clear: string; readonly clearScore: number; readonly alertScore: number };
  readonly criteria: Readonly<Partial<Record<Criterion, CriterionPolicy>>>;
}

function freezeData(value: object): void {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freezeData(child);
  }
  Object.freeze(value);
}

freezeData(data);
export const policyTable = data as PolicyTable;
