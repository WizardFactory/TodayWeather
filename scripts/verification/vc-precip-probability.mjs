#!/usr/bin/env node
// Which period does Visual Crossing's hourly precipprob describe? Offline check of saved Timeline bodies.
// Usage: node scripts/verification/vc-precip-probability.mjs <timeline.json>...
// See docs/evidence/visual-crossing-precip-probability-2027-01-02.md
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const HOUR = 3600;
const MEASURABLE_IN = 0.01; // observed rows with 0.002-0.008 in carry 0 %
const observed = new Map();
const shifts = new Map([-2, -1, 0, 1, 2].map(k => [k, { same: 0, n: 0 }]));
const forecast = [];

const files = process.argv.slice(2);
if (files.length === 0) fail('Usage: vc-precip-probability.mjs <timeline.json>...');

function fail(message) {
  console.error(message);
  process.exit(1);
}

for (const file of files) {
  const body = JSON.parse(readFileSync(file, 'utf8'));
  const rows = (body.days ?? []).flatMap(day => day.hours ?? []);
  if (rows.length === 0) fail(`${file}: no hourly rows`);
  if (!rows.every(row => Number.isInteger(row.datetimeEpoch))) fail(`${file}: a row has no valid datetimeEpoch`);
  for (const row of rows) {
    if (row.source === 'obs' && Number.isFinite(row.precip) && Number.isFinite(row.precipprob)) {
      observed.set(`${body.latitude},${body.longitude},${row.datetimeEpoch}`, { place: `${body.latitude},${body.longitude}`, row });
    }
  }
  // A row stamped t ends at t, so the window (w, w + 6 h] holds the rows w + 1 h .. w + 6 h.
  // Rows of a place with a fractional offset are assigned to the nearest whole hour.
  const byHour = new Map(rows.filter(row => row.source === 'fcst' && Number.isFinite(row.precipprob))
    .map(row => [Math.round(row.datetimeEpoch / HOUR), row.precipprob]));
  const hours = [...byHour.keys()];
  const counts = [];
  for (let shift = 0; shift < 6; shift++) {
    let constant = 0;
    let windows = 0;
    for (let w = Math.floor((Math.min(...hours) - 1) / 6) * 6 + shift; w + 6 <= Math.max(...hours); w += 6) {
      const values = [1, 2, 3, 4, 5, 6].map(i => byHour.get(w + i)).filter(v => v !== undefined);
      if (values.length < 6 || values.every(v => v === 0) || values.every(v => v === 100)) continue;
      windows++;
      if (values.every(v => v === values[0])) constant++;
    }
    counts.push([constant, windows]);
  }
  forecast.push({ file: basename(file), counts });
}

for (const { place, row } of observed.values()) {
  for (const [k, tally] of shifts) {
    const other = observed.get(`${place},${row.datetimeEpoch + k * HOUR}`);
    if (!other) continue;
    tally.n++;
    if (row.precipprob === (other.row.precip >= MEASURABLE_IN ? 100 : 0)) tally.same++;
  }
}

console.log(`Observed rows: ${observed.size}. precipprob = 100 matches precip >= ${MEASURABLE_IN} in, by row shift:`);
for (const [k, { same, n }] of shifts) console.log(`  ${k >= 0 ? '+' : ''}${k} h  ${same}/${n}`);
console.log('Forecast rows: six-hour windows with one constant probability, by start hour modulo 6 UTC (0..5):');
for (const { file, counts } of forecast) console.log(`  ${file.padEnd(28)} ${counts.map(c => c.join('/')).join('  ')}`);
