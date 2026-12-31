import type { Fact, ResultSite } from '../schema.js';
import type { ResultDraft } from '../service.js';
import { presentationCatalogs } from './catalog.js';

export const privateReferencePrefix = 'private_display_';

export function isPrivateTarget(target: unknown): boolean {
  return Boolean(target && typeof target === 'object' && 'private' in target && target.private === true);
}

function localId(prefix: string, used: Set<string>) {
  let id = prefix;
  while (used.has(id)) id += '_';
  used.add(id);
  return id;
}

/** Replace identifiers derived from private places and keep resolver display data local. */
export function redactPrivateSites(draft: ResultDraft, privateIds: ReadonlySet<string>): ResultDraft {
  if (!privateIds.size || !draft.places?.length) return draft;
  const siteIds = new Map<string, string>();
  const usedSites = new Set(draft.places.map(site => site.id));
  const label = presentationCatalogs[draft.language].labels.privateLocation;
  const places = draft.places.map((site, index): ResultSite => {
    if (!privateIds.has(site.id)) return site;
    const id = localId('private_site_' + (index + 1), usedSites);
    siteIds.set(site.id, id);
    return {
      id, label, zone: site.zone, resolution: site.resolution,
      ref: privateReferencePrefix + (index + 1), expiresAt: site.expiresAt,
      ...(site.resolution !== 'exact' && { limitations: [presentationCatalogs[draft.language].resolution[site.resolution]] }),
      ...(site.inputIndex !== undefined && { inputIndex: site.inputIndex }),
      ...(site.window && { window: site.window }),
    };
  });

  const factIds = new Map<string, string>();
  const usedFacts = new Set(draft.facts?.map(fact => fact.id));
  const facts = draft.facts?.map((fact, index): Fact => {
    const site = siteIds.get(fact.site);
    if (!site) return fact;
    const id = localId('private_fact_' + (index + 1), usedFacts);
    factIds.set(fact.id, id);
    return { ...fact, id, site };
  });
  const gaps = draft.gaps?.map(gap => (
    gap.site && siteIds.has(gap.site) ? { ...gap, site: siteIds.get(gap.site)! } : gap
  ));
  let { decision } = draft;
  if (decision && decision.kind !== 'abstain') {
    const supporting = decision.facts.map(id => factIds.get(id) ?? id);
    decision = decision.kind === 'recommend'
      ? { ...decision, site: siteIds.get(decision.site) ?? decision.site, facts: supporting }
      : { ...decision, facts: supporting };
  }
  return {
    ...draft, places, ...(facts && { facts }), ...(gaps && { gaps }), ...(decision && { decision }),
  };
}
