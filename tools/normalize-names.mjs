#!/usr/bin/env node
/**
 * normalize-names.mjs — keeps entity names consistent across decks in
 * app/generators.js, and audits for new drift.
 *
 * WORLD_FLAGS is ISO-derived and uses modern official names; WORLD_CAPITALS
 * was hand-written with traditional English names. Two countries disagree,
 * which breaks anything that joins the two lists (Matchdle's tiers included).
 *
 * Run from the repo root:
 *   node tools/normalize-names.mjs            # audit, then fix
 *   node tools/normalize-names.mjs --check    # audit only, no writes
 *   node tools/normalize-names.mjs --canon=traditional
 *
 * A .bak copy is written beside generators.js before any edit.
 */

import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = process.argv.find(a => a.startsWith('--root='))?.slice(7) ?? '.';
const checkOnly = process.argv.includes('--check');
const canon = process.argv.find(a => a.startsWith('--canon='))?.slice(8) ?? 'modern';
const GEN = resolve(repoRoot, 'app/generators.js');

if (!['modern', 'traditional'].includes(canon)) {
  console.error(`--canon must be "modern" or "traditional", got "${canon}"`);
  process.exit(1);
}

/* [traditional, modern] — flip with --canon=traditional. */
const NAME_PAIRS = [
  ['Turkey', 'Türkiye'],
  ['Czech Republic', 'Czechia'],
];

/* ---------------- helpers ---------------- */

function grab(src, name) {
  const i = src.indexOf(`const ${name} = [`);
  if (i < 0) return null;
  const s = src.indexOf('[', i);
  let d = 0, j = s;
  for (; j < src.length; j++) {
    if (src[j] === '[') d++;
    else if (src[j] === ']') { d--; if (d === 0) { j++; break; } }
  }
  try { return { body: src.slice(s, j), value: eval(src.slice(s, j)) }; }
  catch { return null; }
}
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]/g, '');

function audit(src) {
  const problems = [];

  // 1. Every country in WORLD_CAPITALS must exist in WORLD_FLAGS (the superset).
  const flags = grab(src, 'WORLD_FLAGS').value.map(r => r[1]);
  const caps = grab(src, 'WORLD_CAPITALS').value.map(r => r[0]);
  const flagSet = new Set(flags.map(norm));
  for (const c of caps) {
    if (!flagSet.has(norm(c))) problems.push(`WORLD_CAPITALS "${c}" has no match in WORLD_FLAGS`);
  }

  // 2. State names must agree between the two state decks.
  const stA = grab(src, 'US_STATES').value.map(r => r[0]);
  const stB = new Set(grab(src, 'US_CAPITALS').value.map(r => norm(r[0])));
  for (const s of stA) {
    if (!stB.has(norm(s))) problems.push(`US_STATES "${s}" has no match in US_CAPITALS`);
  }

  // 3. Language decks: SPANISH is the de facto master English list, and the
  //    flat decks are paired to it by index in translatedCards(). A length
  //    drift there silently mismatches every card after the insertion point.
  const SP = grab(src, 'SPANISH').value;
  const english = SP.map(r => r[0]);
  for (const name of ['FRENCH', 'PORTUGUESE']) {
    const rows = grab(src, name).value;
    if (rows.length !== SP.length) {
      problems.push(`${name} has ${rows.length} rows, SPANISH has ${SP.length}`);
    }
    rows.forEach((r, i) => {
      if (r[0] !== english[i]) {
        problems.push(`${name}[${i}] English is "${r[0]}", SPANISH has "${english[i]}"`);
      }
    });
  }
  for (const name of ['GERMAN', 'ITALIAN', 'JAPANESE', 'MANDARIN']) {
    const rows = grab(src, name).value;
    if (rows.length !== SP.length) {
      problems.push(`${name} has ${rows.length} entries but is index-aligned to SPANISH's ${SP.length} — cards after the gap will be wrong`);
    }
  }

  // 4. Duplicate keys inside any deck would let one card match two answers.
  const decks = ['WORLD_FLAGS', 'WORLD_CAPITALS', 'US_CAPITALS', 'US_STATES',
    'ELEMENTS', 'PRESIDENTS', 'ANIMALS', 'CIVICS', 'PLANETS',
    'SPANISH', 'FRENCH', 'PORTUGUESE', 'GERMAN', 'ITALIAN', 'JAPANESE', 'MANDARIN'];
  for (const name of decks) {
    const g = grab(src, name);
    if (!g) continue;
    const seen = new Set();
    for (const row of g.value) {
      const k = norm(Array.isArray(row) ? row[0] : row);
      if (seen.has(k)) problems.push(`${name} has a duplicate key: "${k}"`);
      seen.add(k);
    }
  }

  return problems;
}

/* ---------------- run ---------------- */

let src = readFileSync(GEN, 'utf8');

console.log('--- audit before ---');
let before = audit(src);
console.log(before.length ? before.map(p => '  - ' + p).join('\n') : '  clean');

// Rewrite names only inside the two country arrays, so unrelated prose
// elsewhere in the file is left alone.
const changes = [];
for (const arrayName of ['WORLD_FLAGS', 'WORLD_CAPITALS']) {
  const g = grab(src, arrayName);
  if (!g) continue;
  let body = g.body;
  for (const [traditional, modern] of NAME_PAIRS) {
    const from = canon === 'modern' ? traditional : modern;
    const to = canon === 'modern' ? modern : traditional;
    const needle = `'${from}'`;
    if (body.includes(needle)) {
      body = body.split(needle).join(`'${to}'`);
      changes.push(`${arrayName}: "${from}" -> "${to}"`);
    }
  }
  if (body !== g.body) src = src.replace(g.body, body);
}

console.log(`\n--- changes (canon=${canon}) ---`);
console.log(changes.length ? changes.map(c => '  ' + c).join('\n') : '  none needed');

console.log('\n--- audit after ---');
const after = audit(src);
console.log(after.length ? after.map(p => '  - ' + p).join('\n') : '  clean');

if (checkOnly) {
  console.log('\n--check: nothing written.');
  process.exit(after.length ? 1 : 0);
}
if (!changes.length) {
  console.log('\nNothing to write.');
  process.exit(after.length ? 1 : 0);
}
if (after.length) {
  console.error('\nAudit still failing after changes. Nothing written.');
  process.exit(1);
}

copyFileSync(GEN, GEN + '.bak');
writeFileSync(GEN, src);
console.log(`\nWrote ${GEN} (backup at ${GEN}.bak).`);
console.log('Now re-run: node tools/build-tiers.mjs');
