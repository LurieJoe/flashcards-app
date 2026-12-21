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
const DAYS = Number(arg('days', 365));   // a full year; the pool supports ~1,095
const START = arg('start', '2027-01-01');
const COOLDOWN = Number(arg('cooldown', 18));        // days before a card may reappear
const PAIR_COOLDOWN = Number(arg('paircooldown', 180)); // days before a contender pair may reappear
const DECK_GAP = Number(arg('deckgap', 9));          // min days between appearances of the same deck
/* 9, not the 2 this shipped with. Cards are on an 18-day cooldown, so a
 * deck returning after 2 days never repeated a question -- but a tester
 * still got Chemical elements three times in fifteen days and said the game
 * felt short of material. The deck is the thing a player notices, and at 9
 * every one of the 765 days still schedules with nothing skipped. 13 is
 * where days start going unfilled. */
const FLAVOR_GAP = Number(arg('flavorgap', 7));     // min days between the same *kind* of puzzle
/* Seven of the fourteen decks are vocabulary. Deck spacing keeps Japanese off
 * Japanese, but Japanese -> Portuguese -> French looks like three unrelated
 * decks to it, and a quarter of all weeks ended up with three language days.
 * This spaces the whole category, which clears the clustering while costing
 * the language decks barely any ground. */
const CATEGORY_GAP = Number(arg('categorygap', 3));
const PRINT = Number(arg('print', 10));
/* Days up to and including this date are copied from the existing schedule
 * rather than rebuilt, and their cards, pairs and flavors prime the cooldowns
 * so the seam honors every gap. Anything already played has to stay put:
 * before launch that means today, and after launch it means every live day. */
const FREEZE = arg('freeze', '');
/* Dates to play as a stack round instead of a matching board, comma
 * separated. The preview days are named here one by one, because they were
 * played and have to stay exactly as they were. */
const STACK_DAYS = new Set(arg('stack', '').split(',').map(d => d.trim()).filter(Boolean));
/* From this date on, stack days are picked by rule instead of by hand: each
 * gap drawn from STACK_MIN..STACK_MAX inclusive.
 *
 * A fixed gap was the obvious thing and it is the one thing that does not
 * work. Six and seven are coprime, so every-sixth-day walks the whole week
 * and lands on each weekday equally -- but it is nameable: spot two stack
 * days and you have them all, forever. A per-day coin flip with a "never
 * twice running" guard has the opposite fault, clustering and then leaving
 * a fortnight empty. A bounded random gap is the one shape that is neither
 * predictable nor lumpy: at 3-6 it comes round every four and a half days,
 * the next one is a one-in-four guess, no week in two years is empty, and
 * only twice does a week carry three. */
const STACK_FROM = arg('stackfrom', '');
const STACK_MIN = Number(arg('stackmin', 3));
const STACK_MAX = Number(arg('stackmax', 6));
const dryRun = process.argv.includes('--dry-run');

const GEN = resolve(repoRoot, 'app/generators.js');
const TIERS = resolve(repoRoot, 'matchdle/tiers.js');
const OUT = resolve(repoRoot, 'matchdle/schedule.json');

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
const { MATCHDLE_TIERS, MATCHDLE_FAMILIES, matchdleTier, matchdleEligible } = tierWindow;

/* ---------- decks ---------- */

const DECKS = {
  flags: {
    label: 'Flags',
    packId: 'world-flags',
    array: 'WORLD_FLAGS',
    card: ([code, country]) => ({ key: country, q: `{{flag:${code}}}`, a: country }),
  },
  worldCapitals: {
    label: 'World capitals',
    packId: 'world-capitals',
    array: 'WORLD_CAPITALS',
    card: ([country, capital]) => ({ key: country, q: `Capital of ${country}?`, a: capital }),
  },
  usCapitals: {
    label: 'US capitals',
    packId: 'us-capitals',
    array: 'US_CAPITALS',
    card: ([state, capital]) => ({ key: state, q: `Capital of ${state}?`, a: capital }),
  },
  usStates: {
    label: 'State abbreviations',
    packId: 'us-states-abbreviations',
    array: 'US_STATES',
    card: ([state, abbr]) => ({ key: state, q: `What is the postal abbreviation for ${state}?`, a: abbr }),
  },
  filmsDirectors: {
    label: 'Films and directors',
    packId: 'films-directors',
    array: 'FILMS_DIRECTORS',
    card: ([film, director]) => ({ key: film, q: film, a: director }),
  },
  booksAuthors: {
    label: 'Books and authors',
    packId: 'books-authors',
    array: 'BOOKS_AUTHORS',
    card: ([title, author]) => ({ key: title, q: title, a: author }),
  },
  elements: {
    label: 'Chemical elements',
    packId: 'elements',
    array: 'ELEMENTS',
    card: ([name, sym, z]) => ({ key: name, q: `Chemical symbol for ${name}?`, a: `${sym} (atomic number ${z})` }),
  },
  landmarks: {
    label: 'World landmarks',
    packId: 'world-landmarks',
    array: 'WORLD_LANDMARKS',
    /* The fourth slot, not the definition. A definition never fits a tile,
     * and it names its own subject anyway -- 'an iron lattice tower in Paris'
     * gives the answer away. Landmark to country is short, and genuinely
     * confusable once you leave the famous ones. */
    card: ([term, , , short]) => ({ key: term, q: short[0], a: short[1] }),
  },
  continents: {
    label: 'Continents and landforms',
    packId: 'continents-landforms',
    array: 'CONTINENTS_LANDFORMS',
    card: ([term, , , short]) => ({ key: term, q: short[0], a: short[1] }),
  },
  civilizations: {
    label: 'Ancient civilizations',
    packId: 'ancient-civilizations',
    array: 'ANCIENT_CIVILIZATIONS',
    card: ([term, , , short]) => ({ key: term, q: short[0], a: short[1] }),
  },
  usPresidents: {
    label: 'US presidents',
    packId: 'us-presidents',
    array: 'PRESIDENTS',
    /* One card per president, not per term: Cleveland and Trump each appear
     * twice in the source, and two tiles differing only by their years would
     * be a coin flip rather than a question. The first term wins. */
    rows: () => {
      const seen = new Set();
      return extractArray(genSrc, 'PRESIDENTS')
        .filter(([, name]) => !seen.has(name) && seen.add(name))
        .map(([n, name, years]) => ({
          key: name,
          q: `Who was U.S. President #${n}?`,
          a: `${name} (${years})`,
        }));
    },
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
    category: 'language',
    packId: id,
    array,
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
  def.families = MATCHDLE_FAMILIES[id] || null;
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

/* ---------- stack rounds ----------
 *
 * A stack day shows one card at a time with six answers underneath, so it
 * needs something a matching board never did: wrong answers. Five of the six
 * rows are the day's own answers and the sixth is a decoy; each time one is
 * cleared another decoy takes its place, so there are always six and the
 * last card is one right answer among five wrong ones. That is the point of
 * the mode -- on a board you can take the fifth pair by elimination, and
 * here you cannot.
 *
 * Most decks read better reversed: the card shows the answer and the rows
 * are bare terms, so six rows of "Lead, Boron, Platinum" rather than six of
 * "Xx (atomic number NN)". Reversing is a property of the deck, not a
 * choice, and three things rule it out. */
const norm = s => String(s).toLowerCase().replace(/\\;/g, ';').trim();

function reversible(deckId) {
  const cards = pool[deckId].cards;
  /* The question is a picture, so reversed there is nothing to put on a row. */
  if (cards.some(c => String(c.q).startsWith('{{flag:'))) return false;
  /* The term sits inside its own answer, so reversed the card hands over the
   * row: "Bill Clinton (1993-2001)" -> "Bill Clinton" is the whole deck, but
   * one "Mexico City" -> "Mexico" is enough to spoil a day, and a free answer
   * is exactly what this mode exists to remove. So: not one card may do it. */
  if (cards.some(c => norm(c.a).includes(norm(c.key)))) return false;
  /* Several terms share an answer, so reversed one card would have more than
   * one right row on screen: four civilizations all answer Iraq. */
  const back = new Map();
  for (const c of cards) {
    const k = norm(c.a);
    if (!back.has(k)) back.set(k, new Set());
    back.get(k).add(norm(c.key));
  }
  return ![...back.values()].some(set => set.size > 1);
}

/* Five wrong rows per card, redrawn every card. Five would be the bare
 * minimum and would show the same five every time; twelve gives the draw
 * something to work with across up to fifteen cards in a round. Every deck
 * has at least twenty-two distinct answers, so this fits everywhere. */
const DECOYS = 12;

/* Asked for but not possible: say so rather than quietly serving a board. */
function stackFor(date, deckId, cards) {
  const round = stackRound(deckId, cards);
  if (!round) { warnings.push(`${date}: ${pool[deckId].label} could not spare five decoys, so it stays a matching board`); return {}; }
  return round;
}

/* Seeded on its own string so adding or removing a stack day cannot shift
 * which deck any other day gets. */
function stackRound(deckId, cards) {
  const rev = reversible(deckId);
  const face = c => (rev ? c.a : c.q);
  const pick = c => (rev ? c.key : c.a);
  /* A decoy must not read as any row the day already has, nor as anything on
   * a card face -- tapping your own question back is nonsense. Compared on
   * normalized text, not on card identity: two different cards can carry the
   * same words. */
  const taken = new Set();
  for (const c of cards) { taken.add(norm(pick(c))); taken.add(norm(face(c))); }
  const rnd = mulberry32(seedFor('matchdle-stack:' + deckId + ':' + cards.map(c => c.key).join('|')));
  const decoys = [];
  for (const c of shuffled(pool[deckId].cards, rnd)) {
    const t = pick(c);
    if (taken.has(norm(t))) continue;
    taken.add(norm(t));
    decoys.push(t);
    if (decoys.length === DECOYS) break;
  }
  /* Short of the full bank is survivable -- the draw just repeats itself more
   * -- but below the five a single card needs, the day cannot be played. */
  if (decoys.length < 5) return null;
  return { play: 'stack', reversed: rev, decoys };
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

/* A puzzle's "flavor" is what actually makes it feel repetitive. For a deck
 * with families that is the contender family -- a Nordic-cross day and a
 * pan-African day are different experiences even though both are flags. For a
 * deck without families the deck itself is the flavor. Spacing flavors rather
 * than decks is what lets a deep deck carry more days without going stale. */
function flavorOf(deckId, contenders) {
  const shared = contenders[0].fams.filter(f => contenders[1].fams.includes(f));
  return shared.length ? `${deckId}:${shared[0]}` : deckId;
}

function buildPuzzle(deckId, rnd, lastUsed, dayIndex, pairLastUsed, flavorLastUsed) {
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
      const flavor = flavorOf(deckId, contenders);
      if (flavor in flavorLastUsed && dayIndex - flavorLastUsed[flavor] < FLAVOR_GAP) continue;

      /* Only cards a player CANNOT place compete. Commons are placed by
       * definition, so two commons sharing a family is harmless -- requiring
       * them to be disjoint was an over-constraint, and it made decks whose
       * commons are all one kind (Mandarin: hello, thank you, yes, no, all
       * courtesy words) unable to build any puzzle at all.
       * The medium anchor is the one that must stay clear of the contenders,
       * since a missed medium that competes with them becomes a third
       * contender and changes the puzzle's shape. */
      const taken = new Set(contenders.map(c => c.key));
      const anchors = [];
      for (const tier of ['common', 'common', 'medium']) {
        const found = shuffled(deck.byTier[tier].filter(fresh), rnd).find(c => {
          if (taken.has(c.key)) return false;
          return tier === 'common' ? true : !contenders.some(h => competes(c, h));
        });
        if (!found) break;
        taken.add(found.key);
        anchors.push(found);
      }
      if (anchors.length !== 3) continue;

      const cards = [...anchors, ...contenders];
      if (!conflictFree(cards)) continue;
      return { deck: deckId, contenders, anchors, cards, pairId, flavor, mode: deck.families ? 'family' : 'tier-only' };
    }
  }
  return null;
}

/* Each gap is seeded on the stack day it runs from, so the run is a chain
 * anchored to the last preview day rather than to a position in the list --
 * rebuilding, or extending the schedule, leaves every live day where it was.
 * The chain starts at the last hand-named stack day before STACK_FROM, so
 * the first live one is a proper gap after the last preview one and not an
 * accident of the calendar. */
function cadenceStackDays() {
  const out = new Set();
  if (!STACK_FROM) return out;
  if (!(Number.isInteger(STACK_MIN) && Number.isInteger(STACK_MAX) && STACK_MIN >= 1 && STACK_MAX >= STACK_MIN)) {
    throw new Error(`--stackmin/--stackmax must be whole numbers with min <= max (got ${STACK_MIN}..${STACK_MAX})`);
  }
  const begin = new Date(START + 'T00:00:00Z');
  const dates = [];
  for (let i = 0; i < DAYS; i++) dates.push(new Date(begin.getTime() + i * 86400000).toISOString().slice(0, 10));

  const fromIdx = dates.indexOf(STACK_FROM);
  if (fromIdx < 0) throw new Error(`--stackfrom=${STACK_FROM} is outside the schedule`);

  let at = fromIdx - 1;
  for (let k = 0; k < fromIdx; k++) if (STACK_DAYS.has(dates[k])) at = k;
  if (at < 0) at = 0;

  const span = STACK_MAX - STACK_MIN + 1;
  for (;;) {
    const rnd = mulberry32(seedFor('matchdle-cadence:' + dates[at]));
    at += STACK_MIN + Math.floor(rnd() * span);
    if (at >= dates.length) break;
    out.add(dates[at]);
  }
  return out;
}

/* Hand-named preview days, then everything the rule picks from STACK_FROM on. */
const PLAY_STACK = new Set([...STACK_DAYS, ...cadenceStackDays()]);

/* ---------- walk the calendar ---------- */

/* Deck choice is random, not a fixed weekly rotation -- but a deck may not
 * reappear within DECK_GAP days. That needs at least DECK_GAP tagged decks to
 * fill every day, and comfortably more for the choice to feel unpredictable. */
const lastUsed = {};
const deckLastUsed = {};
const pairLastUsed = {};
const flavorLastUsed = {};
const categoryLastUsed = {};
const schedule = [];
const skipped = [];
const start = new Date(START + 'T00:00:00Z');

const categoryOf = deckId => pool[deckId].category || null;

/* The days being kept, by date. Replaying them through the same bookkeeping
 * is what lets the first rebuilt day honor the cooldowns across the seam. */
const frozen = new Map();
if (FREEZE) {
  const existing = JSON.parse(readFileSync(OUT, 'utf8')).schedule;
  for (const entry of existing) if (entry.date <= FREEZE) frozen.set(entry.date, entry);
  if (!frozen.size) throw new Error(`--freeze=${FREEZE} matched no day in the existing schedule`);
}

for (let i = 0; i < DAYS; i++) {
  const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);

  const keep = frozen.get(date);
  if (keep) {
    if (keep.date !== date) throw new Error(`frozen day out of step at ${date}`);
    const byKey = Object.fromEntries(pool[keep.deck].cards.map(c => [c.key, c]));
    const contenders = keep.contenders.map(k => byKey[k]);
    if (contenders.some(c => !c)) throw new Error(`${date}: a frozen contender is no longer in the deck`);
    deckLastUsed[keep.deck] = i;
    pairLastUsed[[...keep.contenders].sort().join('|')] = i;
    flavorLastUsed[flavorOf(keep.deck, contenders)] = i;
    const cat = categoryOf(keep.deck);
    if (cat) categoryLastUsed[cat] = i;
    for (const p of keep.pairs) lastUsed[p.key] = i;
    /* A frozen day keeps its cards, but whether it is played as a stack is
     * not part of what was played -- the practice round is a frozen day and
     * is where this mode gets tried first. */
    const { play, reversed, decoys, ...rest } = keep;
    schedule.push({ ...rest,
      ...(PLAY_STACK.has(date) ? stackFor(date, keep.deck, keep.pairs.map(pp => byKey[pp.key])) : {}) });
    continue;
  }

  const rnd = mulberry32(seedFor('matchdle:' + date));
  let puzzle = null;
  let available = Object.keys(pool).filter(d => !(d in deckLastUsed) || i - deckLastUsed[d] >= DECK_GAP);
  /* Hold a category back rather than rule it out: if every remaining deck is
   * in it, a day with the category beats a day with no puzzle at all. */
  if (CATEGORY_GAP) {
    const rested = available.filter(d => {
      const cat = categoryOf(d);
      return !cat || !(cat in categoryLastUsed) || i - categoryLastUsed[cat] >= CATEGORY_GAP;
    });
    if (rested.length) available = rested;
  }
  if (!available.length) { skipped.push({ date, why: `every deck used within ${DECK_GAP} days` }); continue; }
  for (const deckId of shuffled(available, rnd)) {
    puzzle = buildPuzzle(deckId, rnd, lastUsed, i, pairLastUsed, flavorLastUsed);
    if (puzzle) break;
  }
  if (!puzzle) { skipped.push({ date, why: 'no deck could build a valid puzzle' }); continue; }
  deckLastUsed[puzzle.deck] = i;
  const cat = categoryOf(puzzle.deck);
  if (cat) categoryLastUsed[cat] = i;

  pairLastUsed[puzzle.pairId] = i;
  flavorLastUsed[puzzle.flavor] = i;
  for (const c of puzzle.cards) lastUsed[c.key] = i;
  schedule.push({
    date,
    deck: puzzle.deck,
    deckLabel: pool[puzzle.deck].label,
    packId: pool[puzzle.deck].packId,
    mode: puzzle.mode,
    pairs: puzzle.cards.map(c => ({ key: c.key, q: c.q, a: c.a, tier: c.tier })),
    contenders: puzzle.contenders.map(c => c.key),
    hard: puzzle.contenders[0].key,
    ...(PLAY_STACK.has(date) ? stackFor(date, puzzle.deck, puzzle.cards) : {}),
  });
}

/* ---------- report ---------- */

const byDeck = {};
for (const p of schedule) byDeck[p.deck] = (byDeck[p.deck] || 0) + 1;
const tierOnly = schedule.filter(p => p.mode === 'tier-only').length;

console.log(`${schedule.length} of ${DAYS} days scheduled from ${START}  (deck gap ${DECK_GAP}, flavor gap ${FLAVOR_GAP}, category gap ${CATEGORY_GAP}${FREEZE ? `, frozen through ${FREEZE}` : ''})`);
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
