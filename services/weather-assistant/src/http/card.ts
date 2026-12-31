import { presentationCatalogs } from '../presentation/catalog.js';
import { localizedDisplay, skyCodes } from '../presentation/format.js';

const cardPhrases = Object.fromEntries(Object.entries(presentationCatalogs).map(([language, phrases]) => [language, {
  metrics: phrases.metrics, statistics: phrases.statistics, basis: phrases.basis, reasons: phrases.reasons,
  statuses: phrases.statuses, wetTypes: phrases.wetTypes, choices: phrases.labels.choices,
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
<ol class="candidates" hidden></ol>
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
  const sky = ${JSON.stringify(skyCodes)};
  const heading = document.querySelector('h1');
  const status = document.querySelector('#status');
  const summary = document.querySelector('#summary');
  const details = document.querySelector('details');
  const choices = document.querySelector('.candidates');
  const table = document.querySelector('table');
  const header = table.querySelector('thead tr');
  const rows = table.querySelector('tbody');
  const notes = document.querySelector('.details-list');
  const button = document.querySelector('#details');
  let hostOrigin, links = false, initialized = false, detail, nextId = 1;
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
  function canonical(url) {
    return typeof url === 'string' &&
      /^https:\\/\\/link\\.todayweather\\.ai\\/(?:place\\/[a-z0-9-]{1,64}(?:\\?view=daily)?|air\\/[a-z0-9-]{1,64}(?:\\?pollutant=(?:pm10|pm25|o3|no2|so2|co))?)$/.test(url);
  }
  function render(result) {
    const language = Object.hasOwn(meta, result?.language) ? result.language : 'en';
    document.documentElement.lang = language;
    const label = result?.places?.[0]?.label;
    heading.textContent = result?.places?.length === 1 && typeof label === 'string' ? label : '';
    heading.hidden = !heading.textContent;
    const [detailLabel, fallback, summaryLabel, ...columns] = meta[language];
    const phrases = phrasesFor[language];
    const placeById = new Map((result?.places || []).map(site => [site.id, site]));
    const facts = result?.facts || [];
    const candidates = result?.choices || [];
    status.textContent = (candidates.length ? phrases.statuses.needs_location :
      (result?.status === 'ok' && heading.textContent ? '' : phrases.statuses[result?.status])) ||
      (result?.status === 'ok' ? '' : fallback);
    status.hidden = !status.textContent;
    choices.replaceChildren();
    choices.hidden = candidates.length === 0;
    const groups = new Set(candidates.map(candidate => candidate.inputIndex));
    for (const candidate of candidates) {
      const row = append(choices, 'li');
      append(row, 'strong', candidate.label);
      const group = groups.size > 1 || candidate.inputIndex > 0 ? [displayFor[language][0] + ' ' + (candidate.inputIndex + 1)] : [];
      append(row, 'small', [...group, candidate.locality, candidate.country].filter(Boolean).join(' · '));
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
      const key = [fact.site, fact.metric, fact.statistic, fact.standard, fact.pollutant].join('/');
      if (listed.has(key) || listed.size >= 10) continue;
      listed.add(key);
      const row = append(rows, 'tr');
      const name = [phrases.metrics[fact.metric], phrases.statistics[fact.statistic]].filter(Boolean).join(' · ');
      const measurement = append(row, 'th', name);
      measurement.scope = 'row';
      append(measurement, 'small', [result.places?.length > 1 ? item?.label : undefined, phrases.basis[fact.basis],
        fact.standard].filter(Boolean).join(' · '));
      const value = typeof fact.value === 'number' ? number.format(fact.value)
        : fact.metric === 'sky' && Object.hasOwn(sky, fact.value) ? displayFor[language][sky[fact.value]]
          : fact.metric === 'precipitation_type' ? phrases.wetTypes[fact.value] || fact.value : fact.value;
      append(row, 'td', [value, units(fact.unit)].filter(Boolean).join(' '), typeof fact.value === 'number' ? 'value number' : 'value');
      const time = append(append(row, 'td'), 'time', span(fact.from, fact.until, item));
      time.dateTime = fact.from;
    }

    summary.textContent = typeof result?.summary === 'string' ? result.summary : fallback;
    details.querySelector('summary').textContent = summaryLabel;
    details.hidden = !result;
    notes.replaceChildren();
    const credits = facts.map(fact => [fact.source, fact.credit === fact.source ? undefined : fact.credit].filter(Boolean).join(' / '));
    const notices = result?.gaps || [];
    const gapKey = gap => JSON.stringify([gap.site, gap.field, gap.reason]);
    const hasSpan = gap => Boolean(gap.from && gap.until);
    const scoped = new Set(notices.filter(hasSpan).map(gapKey));
    const gaps = notices.filter(gap => hasSpan(gap) || !scoped.has(gapKey(gap))).map(gap => {
      const item = placeById.get(gap.site);
      return [item?.label, phrases.metrics[gap.field], phrases.reasons[gap.reason],
        gap.from && gap.until ? span(gap.from, gap.until, item) : undefined].filter(Boolean).join(' · ');
    });
    for (const note of new Set([...credits, ...gaps])) append(notes, 'li', note);
    detail = links && canonical(result?.detailUrl) ? result.detailUrl : undefined;
    button.textContent = detailLabel;
    button.hidden = !detail;
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || (hostOrigin && hostOrigin !== event.origin)) return;
    const data = event.data;
    if (data?.jsonrpc !== '2.0') return;
    if (!initialized && data.id === 1 && data.result?.hostInfo && data.result?.protocolVersion) {
      hostOrigin = event.origin;
      initialized = true;
      links = Boolean(data.result.hostCapabilities?.openLinks);
      send('ui/notifications/initialized', {});
    } else if (initialized && data.method === 'ui/notifications/tool-result') {
      render(data.params?.structuredContent);
    } else if (initialized && data.method === 'ui/notifications/tool-cancelled') {
      render(undefined);
    } else if (initialized && data.method === 'ui/resource-teardown') {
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
