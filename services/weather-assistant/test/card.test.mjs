import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { cardHtml } from '../dist/http/card.js';

class Element {
  children = [];
  nodes = new Map();
  textContent = '';
  hidden = false;
  append(node) { this.children.push(node); }
  replaceChildren() { this.children = []; }
  setAttribute() {}
  querySelector(selector) {
    if (!this.nodes.has(selector)) this.nodes.set(selector, new Element());
    return this.nodes.get(selector);
  }
  addEventListener(_name, handler) { this.click = handler; }
  get text() { return [this.textContent, ...this.children.map(child => child.text)].join(' '); }
}

function card() {
  const document = new Element();
  document.createElement = () => new Element();
  document.documentElement = new Element();
  const sent = [];
  const host = 'https://host.fixture.invalid';
  const parent = { postMessage: (message, origin) => sent.push({ message, origin }) };
  let receive;
  const window = { parent, addEventListener: (_name, callback) => { receive = callback; } };
  runInNewContext(cardHtml.match(/<script>([\s\S]+)<\/script>/)[1], {
    window, document, ResizeObserver: class { observe() {} },
  });
  const send = (data, origin = host, source = parent) => receive({ data: { jsonrpc: '2.0', ...data }, origin, source });
  const tool = (structuredContent, origin, source) =>
    send({ method: 'ui/notifications/tool-result', params: { structuredContent } }, origin, source);
  send({ id: 1, result: { hostInfo: { name: 'test', version: '1.0.0' },
    protocolVersion: '2026-01-26', hostCapabilities: { openLinks: {} } } });
  const button = document.querySelector('#details');
  return { document, tool, send, button, links: () => sent.filter(({ message }) => message.method === 'ui/open-link') };
}

const seoul = { id: 'seoul', label: 'Seoul', zone: 'Asia/Seoul', inputIndex: 0 };
const briefing = { language: 'en', status: 'ok', places: [seoul], summary: 'Fixture' };
const base = 'https://link.todayweather.ai';

test('card opens only exact canonical city previews after a click and ignores forged approvals and messages', () => {
  const frame = card();
  const allowed = [
    '/place/seoul', '/place/seoul?view=hourly', '/place/seoul?view=daily', '/place/seoul?view=air&pollutant=pm25',
    '/air/seoul', '/air/seoul?pollutant=aqi',
  ];
  for (const path of allowed) {
    frame.tool({ ...briefing, detailUrl: base + path });
    assert.equal(frame.button.hidden, false, path);
    frame.button.click();
  }
  for (const detailUrl of [
    base + '/loc?lat=48.867&lon=2.783', base + '/place/seoul\n', base + '/place/seoul?view=hourly&x=1',
    base + '/place/seoul#x', base + '/place/%73eoul', base + ':443/place/seoul',
    base + '@other.fixture.invalid/place/seoul', base + '/air/seoul?pollutant=constructor',
    base + '/place/seoul?view=hourly&view=daily',
  ]) {
    frame.tool({ ...briefing, detailUrl, approvedPublicPointUrl: detailUrl, approved: true });
    assert.equal(frame.button.hidden, true, JSON.stringify(detailUrl));
    frame.button.click();
  }
  frame.tool({ ...briefing, detailUrl: base + '/place/busan' }, 'https://other.fixture.invalid');
  frame.tool({ ...briefing, detailUrl: base + '/place/busan' }, undefined, {});
  frame.button.click();
  assert.deepEqual(frame.links().map(({ message, origin }) => [message.params.url, origin]),
    allowed.map(path => [base + path, 'https://host.fixture.invalid']));

  frame.tool({ ...briefing, detailUrl: base + '/place/seoul' });
  frame.tool({ ...briefing, places: [null], facts: 'bad', detailUrl: base + '/place/busan' });
  frame.button.click();
  assert.equal(frame.button.hidden, true);
  assert.equal(frame.links().length, allowed.length);
  frame.tool({ ...briefing, places: [{ ...seoul, label: '<img src=x onerror=alert(1)>' }] });
  assert.equal(frame.document.querySelector('h1').text, '<img src=x onerror=alert(1)>');
});

test('card exposes decisions and both fold offsets without expanding details', () => {
  const frame = card();
  const { document } = frame;
  const details = document.querySelector('details');
  frame.tool({ ...briefing, decision: { kind: 'recommend', site: seoul.id, action: 'bring_umbrella', reasons: [] } });
  assert.match(document.querySelector('#decision').text, /Seoul.*umbrella/i);
  assert.equal(details.open, undefined);
  const time = document.querySelector('#time-choices');
  frame.tool({
    ...briefing, status: 'needs_time', timeChoices: [{
      inputIndex: 0, zone: 'America/New_York', localDate: '2026-11-01', clock: '01:30',
      options: [{ at: '2026-11-01T01:30:00-04:00', offset: '-04:00' }, { at: '2026-11-01T01:30:00-05:00', offset: '-05:00' }],
    }],
  });
  assert.equal(time.hidden, false);
  assert.match(time.text, /01:30.*-04:00.*01:30.*-05:00/);
  assert.equal(document.querySelector('#decision').hidden, true);
  assert.equal(details.open, undefined);
});

test('card retains separate hourly intervals, deduplicates repeat measurements and honors the ten-row cap', () => {
  const frame = card();
  const facts = Array.from({ length: 14 }, (_, index) => {
    const at = '2026-11-01T' + String(index).padStart(2, '0') + ':00:00Z';
    return { site: seoul.id, from: at, until: at, basis: 'forecast', metric: 'temperature', value: index, unit: 'C' };
  });
  frame.tool({ ...briefing, facts: [facts[0], ...facts] });
  const rows = frame.document.querySelector('table').querySelector('tbody').children;
  assert.equal(rows.length, 10);
  assert.equal(new Set(rows.map(row => row.children[2].children[0].dateTime)).size, 10);
  assert.equal(rows.at(-1).children[2].children[0].dateTime, facts[9].from);
});

test('card shows distinct localized pollen readings for one place and day', () => {
  const frame = card();
  const base = { site: seoul.id, metric: 'pollen', unit: 'category', basis: 'forecast',
    from: '2026-12-31T00:00:00Z', until: '2027-01-01T00:00:00Z' };
  const facts = ['kma_oak_grade_2', 'type_TREE_index_3', 'plant_NOT_LISTED_index_1', 'plant_OAK_index_6']
    .map(value => ({ ...base, value }));
  frame.tool({ ...briefing, language: 'pt', facts: [facts[0], ...facts] });
  const rows = frame.document.querySelector('table').querySelector('tbody').children;
  assert.deepEqual(rows.map(row => row.children[1].textContent),
    ['Carvalho: Alto', 'Árvores: Moderado', 'Pólen: Muito baixo', 'Leitura indisponível']);
});
