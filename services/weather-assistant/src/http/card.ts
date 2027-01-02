import { presentationCatalogs } from '../presentation/catalog.js';
import { localizedDisplay, pollenReading, skyCodes } from '../presentation/format.js';
import { cityDetailUrlPattern } from '../schema.js';

const cardPhrases = Object.fromEntries(Object.entries(presentationCatalogs).map(([language, phrases]) => [language, {
  metrics: phrases.metrics, statistics: phrases.statistics, basis: phrases.basis, reasons: phrases.reasons,
  pollenKinds: phrases.pollenKinds, levels: phrases.levels,
  statuses: phrases.statuses, wetTypes: phrases.wetTypes, actions: phrases.actions, labels: {
    noReading: phrases.labels.noReading, choices: phrases.labels.choices, recommend: phrases.labels.recommend, tie: phrases.labels.tie,
  },
}]));

export const cardUri = 'ui://todayweather/brief-v1.html';
export const cardMime = 'text/html;profile=mcp-app';
export const uiExtension = 'io.modelcontextprotocol/ui';

export const cardResource = {
  uri: cardUri,
  name: 'TodayWeather',
  description: 'Weather brief with local times, sources and limitations.',
  mimeType: cardMime,
  _meta: { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
    availableDisplayModes: ['inline'] } },
};

export const cardHtml = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>TodayWeather</title>
<style>
:root { color-scheme: light dark; font: 16px system-ui, sans-serif; }
body { margin: 0; color: #11243b; }
main { box-sizing: border-box; margin: 0; padding: clamp(1rem, 4vw, 1.75rem); border-radius: 1rem;
  border: 1px solid var(--rule); background: linear-gradient(155deg, #e7f2ff, #f8fbff 75%);
  --rule: #cbddef; --muted: #314c67; }
header { display: flex; align-items: center; gap: .6rem; color: #275782; font-weight: 700; }
header span { display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: .6rem;
  color: #fff; background: #235990; font-size: 1.3rem; }
h1 { font-size: clamp(1.25rem, 6vw, 2rem); margin: .8rem 0 .35rem; overflow-wrap: anywhere; }
p { margin: .55rem 0; line-height: 1.55; overflow-wrap: anywhere; }
small, time { display: block; color: var(--muted); }
table { width: 100%; border-collapse: collapse; font-size: .94rem; }
th, td { padding: .6rem .45rem; border-bottom: 1px solid var(--rule); text-align: start; vertical-align: top; }
thead th { font-size: .82rem; color: var(--muted); }
tbody th { font-weight: 600; }
.value { text-align: end; overflow-wrap: anywhere; }
.number { white-space: nowrap; font-variant-numeric: tabular-nums; }
.candidates { padding-inline-start: 1.75rem; margin: .5rem 0; }
.candidates li { padding: .62rem .35rem; border-bottom: 1px solid var(--rule); overflow-wrap: anywhere; }
.candidates li::marker { font-weight: 700; color: var(--muted); }
details { margin-top: .85rem; color: var(--muted); }
summary { cursor: pointer; font-weight: 600; }
.details-list { padding-inline-start: 1.2rem; line-height: 1.55; font-size: .92rem; }
@media (max-width: 460px) {
  th, td { padding: .5rem .28rem; overflow-wrap: anywhere; }
  table { font-size: .85rem; }
  tbody th { min-width: 4.5em; word-break: keep-all; }
}
button { margin-top: .65rem; border: 1px solid #235990; border-radius: .55rem; padding: .6rem .85rem;
  color: #fff; background: #235990; font: inherit; cursor: pointer; }
@media (prefers-color-scheme: dark) {
  body { color: #e5efff; } main { border-color: #355371; background: linear-gradient(155deg, #172e46, #111d2d); --rule: #355371; --muted: #bfcee2; }
  header { color: #bddcff; }
}
</style>
<main aria-live="polite">
<header><span aria-hidden="true">☀</span>TodayWeather</header>
<h1 hidden></h1>
<p id="status" role="status"></p>
<p id="decision" hidden></p>
<ol class="candidates" hidden></ol>
<ul id="time-choices" class="candidates" hidden></ul>
<table hidden><thead><tr></tr></thead><tbody></tbody></table>
<details hidden>
<summary></summary>
<p id="summary"></p>
<ul class="details-list"></ul>
</details>
<button id="details" type="button" hidden></button>
</main>
<script>
(() => {
  const meta = {
    en: ['Weather details', 'Weather brief unavailable.', 'Summary, sources and limitations', 'Measurement', 'Value', 'Local time'],
    es: ['Detalles del tiempo', 'Resumen no disponible.', 'Resumen, fuentes y limitaciones', 'Medición', 'Valor', 'Hora local'],
    ja: ['天気の詳細', '天気の概要を表示できません。', '概要・情報源・制限', '観測項目', '値', '現地時刻'],
    de: ['Wetterdetails', 'Wetterübersicht nicht verfügbar.', 'Zusammenfassung, Quellen und Einschränkungen', 'Messwert', 'Wert', 'Ortszeit'],
    pt: ['Detalhes do tempo', 'Resumo do tempo indisponível.', 'Resumo, fontes e limitações', 'Medição', 'Valor', 'Hora local'],
    fr: ['Détails météo', 'Résumé météo indisponible.', 'Résumé, sources et limites', 'Mesure', 'Valeur', 'Heure locale'],
    ko: ['날씨 자세히 보기', '날씨 요약을 표시할 수 없습니다.', '요약, 출처 및 데이터 제한', '항목', '값', '현지 시각']
  };
  const phrasesFor = ${JSON.stringify(cardPhrases).replace(/</g, '\\u003c')};
  const displayFor = ${JSON.stringify(localizedDisplay)};
  const pollenReading = ${pollenReading.toString()};
  const sky = ${JSON.stringify(skyCodes)};
  const cityPreview = new RegExp(${JSON.stringify(cityDetailUrlPattern)});
  const heading = document.querySelector('h1');
  const status = document.querySelector('#status');
  const decisionText = document.querySelector('#decision');
  const timeChoices = document.querySelector('#time-choices');
  const summary = document.querySelector('#summary');
  const details = document.querySelector('details');
  const choices = document.querySelector('.candidates');
  const table = document.querySelector('table');
  const header = table.querySelector('thead tr');
  const rows = table.querySelector('tbody');
  const notes = document.querySelector('.details-list');
  const button = document.querySelector('#details');
  let hostOrigin, links = false, initialized = false, detail, nextId = 1;
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const text = value => typeof value === 'string' ? value.slice(0, 2048) : '';
  const phrase = (labels, key) => typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key] : '';
  function records(value, limit) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > limit || !value.every(isRecord)) throw new TypeError('Invalid card data');
    return value;
  }

  function append(parent, tag, text, style) {
    const element = document.createElement(tag);
    if (typeof text === 'string') element.textContent = text;
    if (style) element.className = style;
    parent.append(element);
    return element;
  }
  const targetOrigin = () => hostOrigin && hostOrigin !== 'null' ? hostOrigin : '*';
  function send(method, params, id) {
    window.parent.postMessage({ jsonrpc: '2.0', method, params, ...(id === undefined ? {} : { id }) }, targetOrigin());
  }
  function render(result) {
    detail = undefined;
    button.hidden = true;
    if (result !== undefined && !isRecord(result)) throw new TypeError('Invalid card result');
    const language = typeof result?.language === 'string' && Object.hasOwn(meta, result.language) ? result.language : 'en';
    document.documentElement.lang = language;
    const places = records(result?.places, 5);
    const facts = records(result?.facts, 1000);
    const candidates = records(result?.choices, 25);
    const folds = records(result?.timeChoices, 5);
    const notices = records(result?.gaps, 1000);
    heading.textContent = places.length === 1 ? text(places[0].label) : '';
    heading.hidden = !heading.textContent;
    const [detailLabel, fallback, summaryLabel, ...columns] = meta[language];
    const phrases = phrasesFor[language];
    const placeById = new Map(places.map(site => [site.id, site]));
    status.textContent = (candidates.length ? phrases.statuses.needs_location :
      (result?.status === 'ok' && heading.textContent ? '' : phrase(phrases.statuses, result?.status))) ||
      (result?.status === 'ok' ? '' : fallback);
    status.hidden = !status.textContent;
    const decision = result?.decision;
    const winner = decision?.kind === 'recommend' && text(placeById.get(decision.site)?.label);
    const action = decision?.kind === 'recommend' || decision?.kind === 'abstain' ? phrase(phrases.actions, decision.action) : '';
    decisionText.textContent = decision?.kind === 'tie' ? phrases.labels.tie
      : [winner && phrases.labels.recommend + ' · ' + winner, action].filter(Boolean).join(' · ');
    decisionText.hidden = !decisionText.textContent;

    choices.replaceChildren();
    choices.hidden = candidates.length === 0;
    const groups = new Set(candidates.map(candidate => candidate.inputIndex));
    for (const candidate of candidates) {
      const row = append(choices, 'li');
      append(row, 'strong', text(candidate.label));
      const group = groups.size > 1 || candidate.inputIndex > 0 ? [displayFor[language][0] + ' ' + (candidate.inputIndex + 1)] : [];
      append(row, 'small', [...group, text(candidate.locality), text(candidate.country)].filter(Boolean).join(' · '));
    }

    timeChoices.replaceChildren();
    timeChoices.hidden = folds.length === 0;
    timeChoices.setAttribute('aria-label', phrases.labels.choices);
    for (const fold of folds) {
      const row = append(timeChoices, 'li');
      const site = places.find(place => place.inputIndex === fold.inputIndex) ?? (places.length === 1 ? places[0] : undefined);
      append(row, 'strong', [text(site?.label), text(fold.localDate), text(fold.zone)].filter(Boolean).join(' · '));
      const options = append(row, 'ul');
      for (const option of records(fold.options, 2)) {
        const time = append(append(options, 'li'), 'time', text(fold.clock) + ' (' + text(option.offset) + ')');
        time.dateTime = text(option.at);
      }
    }
    header.replaceChildren();
    for (const [index, label] of columns.entries()) append(header, 'th', label, index === 1 ? 'value' : '').scope = 'col';
    rows.replaceChildren();
    table.hidden = facts.length === 0;
    table.setAttribute('aria-label', meta[language][3]);
    const units = unit => unit === 'C' || unit === 'F' ? '°' + unit
      : ['category', 'text', 'index', 'grade'].includes(unit) ? '' : unit;
    const date = (value, site) => new Intl.DateTimeFormat(language, {
      timeZone: site?.zone || 'UTC', year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
    }).format(new Date(value));
    const span = (from, until, site) => date(from, site) + (from === until ? '' : ' – ' + date(until, site));
    const number = new Intl.NumberFormat(language, { maximumSignificantDigits: 6 });
    const listed = new Set();
    for (const fact of facts) {
      const item = placeById.get(fact.site);
      if (listed.size >= 10) break;
      const key = JSON.stringify([fact.site, fact.metric, fact.statistic, fact.standard, fact.pollutant,
        fact.basis, fact.coverage, fact.from, fact.until, fact.metric === 'pollen' ? fact.value : null]);
      if (listed.has(key)) continue;
      listed.add(key);
      const row = append(rows, 'tr');
      const name = [phrase(phrases.metrics, fact.metric), phrase(phrases.statistics, fact.statistic)].filter(Boolean).join(' · ');
      const measurement = append(row, 'th', name);
      measurement.scope = 'row';
      append(measurement, 'small', [places.length > 1 ? text(item?.label) : '', phrase(phrases.basis, fact.basis),
        text(fact.standard)].filter(Boolean).join(' · '));
      const value = fact.metric === 'pollen' ? pollenReading(fact.value, phrases)
        : typeof fact.value === 'number' ? number.format(fact.value)
        : fact.metric === 'sky' && phrase(sky, fact.value) !== '' ? displayFor[language][sky[fact.value]]
          : fact.metric === 'precipitation_type' ? phrase(phrases.wetTypes, fact.value) || text(fact.value) : text(fact.value);
      append(row, 'td', [value, units(text(fact.unit))].filter(Boolean).join(' '), typeof fact.value === 'number' ? 'value number' : 'value');
      const time = append(append(row, 'td'), 'time', span(fact.from, fact.until, item));
      time.dateTime = fact.from;
    }

    summary.textContent = text(result?.summary) || fallback;
    details.querySelector('summary').textContent = summaryLabel;
    details.hidden = !result;
    notes.replaceChildren();
    const credits = facts.map(fact => [text(fact.source), fact.credit === fact.source ? '' : text(fact.credit)].filter(Boolean).join(' / '));
    const gapKey = gap => JSON.stringify([gap.site, gap.field, gap.reason]);
    const hasSpan = gap => Boolean(gap.from && gap.until);
    const scoped = new Set(notices.filter(hasSpan).map(gapKey));
    const gaps = notices.filter(gap => hasSpan(gap) || !scoped.has(gapKey(gap))).map(gap => {
      const item = placeById.get(gap.site);
      return [text(item?.label), phrase(phrases.metrics, gap.field), phrase(phrases.reasons, gap.reason),
        gap.from && gap.until ? span(gap.from, gap.until, item) : undefined].filter(Boolean).join(' · ');
    });
    for (const note of new Set([...credits, ...gaps].filter(Boolean))) append(notes, 'li', note);
    detail = links && typeof result?.detailUrl === 'string' && cityPreview.test(result.detailUrl) ? result.detailUrl : undefined;
    button.textContent = detailLabel;
    button.hidden = !detail;
  }
  window.addEventListener('message', (event) => {
    if (window.parent === window || event.source !== window.parent || (initialized && hostOrigin !== event.origin)) return;
    const data = event.data;
    if (!isRecord(data) || data.jsonrpc !== '2.0') return;
    if (!initialized && data.id === 1 && data.method === undefined &&
      isRecord(data.result?.hostInfo) && typeof data.result.hostInfo.name === 'string' &&
      typeof data.result.protocolVersion === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(data.result.protocolVersion)) {
      hostOrigin = event.origin;
      initialized = true;
      links = isRecord(data.result.hostCapabilities?.openLinks);
      send('ui/notifications/initialized', {});
    } else if (initialized && data.method === 'ui/notifications/tool-result') {
      try {
        render(data.params?.structuredContent);
      } catch {
        render(undefined);
      }
    } else if (initialized && data.method === 'ui/notifications/tool-cancelled') {
      render(undefined);
    } else if (initialized && data.method === 'ui/resource-teardown') {
      render(undefined);
      window.parent.postMessage({ jsonrpc: '2.0', id: data.id, result: {} }, targetOrigin());
    }
  });
  button.addEventListener('click', () => {
    if (detail) send('ui/open-link', { url: detail }, ++nextId);
  });
  if (window.parent !== window) {
    send('ui/initialize', {
      appInfo: { name: 'TodayWeather', version: '1.0.0' },
      appCapabilities: {}, protocolVersion: '2026-01-26'
    }, nextId);
    new ResizeObserver(() => {
      if (initialized) send('ui/notifications/size-changed', { height: document.querySelector('main').offsetHeight });
    }).observe(document.querySelector('main'));
  }
})();
</script>
</html>`;
