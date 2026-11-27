#!/usr/bin/env node
/**
 * build-schedule.mjs — generates the dated Matchdle puzzle schedule.
 *
 * Each puzzle is 5 pairs from ONE deck, built as:
 *
 *   2 common anchors + 1 medium anchor   -- pairwise family-disjoint
 *   1 hard contender + 1 medium contender -- sharing a family
 *
 * That is the 2/2/1 mix, with the family rule deciding WHICH 2/2/1 draws are
 * legal. The contenders compete with each other so the puzzle has real
 * ambiguity; the anchors compete with nothing so they stay reliable. A player
 * who knows their two commons is guaranteed to finish within 3 attempts.
 *
 * Every card is checked against the Matching Pairs eligibility list first --
 * a card that can't render is never scheduled.
 *
 * Run from the repo root:
 *   node tools/build-schedule.mjs
 *   node tools/build-schedule.mjs --days=365 --start=2027-01-01
 *   node tools/build-schedule.mjs --print=14      # readable preview
 *   node tools/build-schedule.mjs --dry-run
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const arg = (name, dflt) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const repoRoot = arg('root', '.');
const DAYS = Number(arg('days', 180));
const START = arg('start', '2027-01-01');
const COOLDOWN = Number(arg('cooldown', 18));        // days before a card may reappear
const PAIR_COOLDOWN = Number(arg('paircooldown', 180)); // days before a contender pair may reappear
const DECK_GAP = Number(arg('deckgap', 5));          // min days between appearances of the same deck
const PRINT = Number(arg('print', 10));
const dryRun = process.argv.includes('--dry-run');

const GEN = resolve(repoRoot, 'app/generators.js');
const TIERS = resolve(repoRoot, 'app/tiers.js');
const OUT = resolve(repoRoot, 'app/matchdle-schedule.json');

/* ---------- load the app's own data ---------- */

function extractArray(src, name) {
  const i = src.indexOf(`const ${name} = [`);
  if (i < 0) throw new Error(`${name} not found in ${GEN}`);
  const s = src.indexOf('[', i);
  let d = 0, j = s;
  for (; j < src.length; j++) {
    if (src[j] === '[') d++;
    else if (src[j] === ']') { d--; if (d === 0) { j++; break; } }
  }
  // eslint-disable-next-line no-eval
  return eval(src.slice(s, j));
}

const genSrc = readFileSync(GEN, 'utf8');
const tierWindow = {};
new Function('window', readFileSync(TIERS, 'utf8'))(tierWindow);
const { MATCHDLE_TIERS, MATCHDLE_FLAG_FAMILIES, matchdleTier, matchdleEligible } = tierWindow;

/* ---------- decks ---------- */

const DECKS = {
  flags: {
    label: 'Flags',
    array: 'WORLD_FLAGS',
    families: MATCHDLE_FLAG_FAMILIES,
    card: ([code, country]) => ({ key: country, q: `{{flag:${code}}}`, a: country }),
  },
  worldCapitals: {
    label: 'World capitals',
    array: 'WORLD_CAPITALS',
    families: null,
    card: ([country, capital]) => ({ key: country, q: `Capital of ${country}?`, a: capital }),
  },
  usCapitals: {
    label: 'US capitals',
    array: 'US_CAPITALS',
    families: null,
    card: ([state, capital]) => ({ key: state, q: `Capital of ${state}?`, a: capital }),
  },
  usStates: {
    label: 'State abbreviations',
    array: 'US_STATES',
    families: null,
    card: ([state, abbr]) => ({ key: state, q: `What is the postal abbreviation for ${state}?`, a: abbr }),
  },
};

/* The language decks all key off SPANISH's English column. Three store
 * [english, translation] pairs; four are flat translation lists that
 * translatedCards() pairs to that column by index. Prompt overrides mirror
 * the ones in generators.js. */
const LANGUAGES = [
  ['spanish', 'Spanish', 'SPANISH', 'pairs', {}],
  ['french', 'French', 'FRENCH', 'pairs', {}],
  ['portuguese', 'Portuguese', 'PORTUGUESE', 'pairs', {}],
  ['german', 'German', 'GERMAN', 'flat', {}],
  ['italian', 'Italian', 'ITALIAN', 'flat', {}],
  ['japanese', 'Japanese', 'JAPANESE', 'flat', { hot: 'hot weather', cold: 'cold weather' }],
  ['mandarin', 'Mandarin', 'MANDARIN', 'flat', { yes: 'yes / that is correct', no: 'no / not' }],
];

const ENGLISH = extractArray(genSrc, 'SPANISH').map(r => r[0]);
for (const [id, label, array, shape, overrides] of LANGUAGES) {
  DECKS[id] = {
    label: label + ' vocabulary',
    array,
    families: null,
    rows: () => {
      const raw = extractArray(genSrc, array);
      return ENGLISH.map((en, i) => {
        const tr = shape === 'pairs' ? raw[i][1] : raw[i];
        return { key: en, q: `${label}: ${overrides[en] || en}`, a: tr };
      });
    },
  };
}

const warnings = [];
const pool = {};
for (const [id, def] of Object.entries(DECKS)) {
  const rows = def.rows ? def.rows() : extractArray(genSrc, def.array);
  const cards = (def.rows ? rows : rows.map(def.card))
    .filter(c => matchdleEligible(id, c.key))
    .map(c => ({ ...c, tier: matchdleTier(id, c.key), fams: def.families?.[c.key] || [] }));
  pool[id] = {
    ...def,
    cards,
    byTier: {
      common: cards.filter(c => c.tier === 'common'),
      medium: cards.filter(c => c.tier === 'medium'),
      hard: cards.filter(c => c.tier === 'hard'),
    },
  };
  if (!def.families) warnings.push(`${id}: no confusability families tagged -- contenders fall back to tier only`);
}

/* No two cards in a puzzle may share a visible question or answer, mirroring
 * pickConflictFreeGroup() in app.js. */
function conflictFree(cards) {
  const qs = new Set(), as = new Set();
  for (const c of cards) {
    const q = String(c.q).toLowerCase(), a = String(c.a).toLowerCase();
    if (qs.has(q) || as.has(a)) return false;
    qs.add(q); as.add(a);
  }
  return true;
}

const competes = (a, b) => a.fams.some(f => b.fams.includes(f));

/* ---------- deterministic RNG, seeded by the date ---------- */

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const seedFor = str => { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const shuffled = (arr, rnd) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ---------- build one puzzle ---------- */

function buildPuzzle(deckId, rnd, lastUsed, dayIndex, pairLastUsed) {
  const deck = pool[deckId];
  const fresh = c => !(c.key in lastUsed) || dayIndex - lastUsed[c.key] >= COOLDOWN;

  const hards = shuffled(deck.byTier.hard.filter(fresh), rnd);
  for (const hard of hards) {
    // Contender partner: a medium that competes with the hard. Without family
    // data, any fresh medium stands in.
    const partners = shuffled(
      deck.byTier.medium.filter(m => fresh(m) && (deck.families ? competes(hard, m) : true)),
      rnd);
    for (const partner of partners) {
      const pairId = [hard.key, partner.key].sort().join('|');
      if (pairId in pairLastUsed && dayIndex - pairLastUsed[pairId] < PAIR_COOLDOWN) continue;
      const contenders = [hard, partner];

      const clash = (c, have) => have.some(h => c.key === h.key || competes(c, h));
      const anchors = [];
      for (const tier of ['common', 'common', 'medium']) {
        const found = shuffled(deck.byTier[tier].filter(fresh), rnd)
          .find(c => !clash(c, [...contenders, ...anchors]));
        if (!found) break;
        anchors.push(found);
      }
      if (anchors.length !== 3) continue;

      const cards = [...anchors, ...contenders];
      if (!conflictFree(cards)) continue;
      return { deck: deckId, contenders, anchors, cards, pairId, mode: deck.families ? 'family' : 'tier-only' };
    }
  }
  return null;
}

/* ---------- walk the calendar ---------- */

/* Deck choice is random, not a fixed weekly rotation -- but a deck may not
 * reappear within DECK_GAP days. That needs at least DECK_GAP tagged decks to
 * fill every day, and comfortably more for the choice to feel unpredictable. */
const lastUsed = {};
const deckLastUsed = {};
const pairLastUsed = {};
const schedule = [];
const skipped = [];
const start = new Date(START + 'T00:00:00Z');

for (let i = 0; i < DAYS; i++) {
  const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
  const rnd = mulberry32(seedFor('matchdle:' + date));
  let puzzle = null;
  const available = Object.keys(pool).filter(d => !(d in deckLastUsed) || i - deckLastUsed[d] >= DECK_GAP);
  if (!available.length) { skipped.push({ date, why: `every deck used within ${DECK_GAP} days` }); continue; }
  for (const deckId of shuffled(available, rnd)) {
    puzzle = buildPuzzle(deckId, rnd, lastUsed, i, pairLastUsed);
    if (puzzle) break;
  }
  if (!puzzle) { skipped.push({ date, why: 'no deck could build a valid puzzle' }); continue; }
  deckLastUsed[puzzle.deck] = i;

  pairLastUsed[puzzle.pairId] = i;
  for (const c of puzzle.cards) lastUsed[c.key] = i;
  schedule.push({
    date,
    deck: puzzle.deck,
    deckLabel: pool[puzzle.deck].label,
    mode: puzzle.mode,
    pairs: puzzle.cards.map(c => ({ key: c.key, q: c.q, a: c.a, tier: c.tier })),
    contenders: puzzle.contenders.map(c => c.key),
    hard: puzzle.contenders[0].key,
  });
}

/* ---------- report ---------- */

const byDeck = {};
for (const p of schedule) byDeck[p.deck] = (byDeck[p.deck] || 0) + 1;
const tierOnly = schedule.filter(p => p.mode === 'tier-only').length;

console.log(`${schedule.length} of ${DAYS} days scheduled from ${START}  (deck gap ${DECK_GAP} days)`);
if (skipped.length) {
  const why = {};
  for (const s of skipped) why[s.why] = (why[s.why] || 0) + 1;
  console.log(`unfilled: ${skipped.length} (first ${skipped[0].date})`);
  for (const [k, v] of Object.entries(why)) console.log(`   ${v}x ${k}`);
}
console.log();
for (const [d, n] of Object.entries(byDeck)) console.log(`  ${pool[d].label.padEnd(22)} ${n} days`);
console.log();
console.log(`family-constrained contenders: ${schedule.length - tierOnly}   tier-only: ${tierOnly}`);
if (warnings.length) console.log('\nwarnings:\n  - ' + warnings.join('\n  - '));

if (PRINT > 0) {
  console.log(`\nfirst ${Math.min(PRINT, schedule.length)} puzzles:\n`);
  for (const p of schedule.slice(0, PRINT)) {
    const show = c => `${c.a}${c.tier === 'common' ? '' : c.tier === 'hard' ? ' [H]' : ' [M]'}`;
    console.log(`${p.date}  ${p.deckLabel}${p.mode === 'tier-only' ? ' (tier-only)' : ''}`);
    console.log(`   contenders: ${p.contenders.join('  vs  ')}`);
    console.log(`   board: ${p.pairs.map(show).join(', ')}`);
  }
}

if (dryRun) { console.log('\n--dry-run: nothing written.'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ start: START, days: schedule.length, generated: new Date().toISOString().slice(0, 10), schedule }, null, 1));
console.log(`\nWrote ${OUT}`);
