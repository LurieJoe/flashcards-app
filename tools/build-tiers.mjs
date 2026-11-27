#!/usr/bin/env node
/**
 * build-tiers.mjs — generates app/tiers.js for Matchdle.
 *
 * Matchdle builds each daily puzzle from 2 common, 2 medium, and 1 hard card.
 * Only the extremes are curated here; anything not listed is medium by default,
 * so the middle tier costs no maintenance.
 *
 * Run from the repo root:   node tools/build-tiers.mjs
 * Check without writing:    node tools/build-tiers.mjs --dry-run
 *
 * Edit the CURATED lists below, never app/tiers.js — that file is generated.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = process.argv.find(a => a.startsWith('--root='))?.slice(7) ?? '.';
const dryRun = process.argv.includes('--dry-run');
const GENERATORS = resolve(repoRoot, 'app/generators.js');
const OUT = resolve(repoRoot, 'app/tiers.js');

/* ------------------------------------------------------------------ *
 * Curated tiers. Each deck is tiered on the FACT being tested, not on
 * how famous the country or state is. Canada is the most recognizable
 * country on earth and Ottawa is one of the hardest capitals, so it is
 * common in `flags` and hard in `worldCapitals`.
 * ------------------------------------------------------------------ */

const CURATED = {
  // WORLD_FLAGS — keyed by country name. Is the flag itself recognizable?
  flags: {
    common: [
      'United States', 'Canada', 'Mexico', 'Brazil', 'Argentina',
      'United Kingdom', 'Ireland', 'France', 'Germany', 'Italy', 'Spain',
      'Portugal', 'Netherlands', 'Switzerland', 'Sweden', 'Norway', 'Denmark',
      'Finland', 'Greece', 'Poland', 'Russia', 'Ukraine', 'Türkiye', 'Israel',
      'Egypt', 'South Africa', 'Nigeria', 'Kenya', 'India', 'China', 'Japan',
      'South Korea', 'Australia', 'New Zealand', 'Jamaica', 'Cuba',
    ],
    hard: [
      'Andorra', 'San Marino', 'Liechtenstein', 'Monaco', 'Malta', 'Moldova',
      'North Macedonia', 'Montenegro', 'Slovenia', 'Slovakia', 'Estonia',
      'Latvia', 'Kyrgyzstan', 'Tajikistan', 'Turkmenistan', 'Bhutan',
      'Brunei', 'Timor-Leste', 'Vanuatu', 'Tuvalu', 'Nauru', 'Kiribati',
      'Palau', 'Marshall Islands', 'Micronesia', 'Solomon Islands', 'Samoa',
      'Tonga', 'Comoros', 'Seychelles', 'Djibouti', 'Eritrea', 'Burundi',
      'Benin', 'Togo', 'Burkina Faso', 'Guinea-Bissau', 'Gabon', 'Chad',
      'Niger', 'Mauritania', 'Lesotho', 'Eswatini', 'Suriname', 'Guyana',
      'Belize', 'Dominica', 'Grenada', 'Saint Kitts and Nevis', 'Saint Lucia',
      'Saint Vincent and the Grenadines', 'Antigua and Barbuda',
    ],
  },

  // WORLD_CAPITALS — keyed by country name. Is the CAPITAL known?
  // The traps live here: famous country, obscure or misremembered capital.
  worldCapitals: {
    common: [
      'France', 'Japan', 'Russia', 'China', 'United Kingdom', 'Italy',
      'Egypt', 'Germany', 'Spain', 'Greece', 'Mexico', 'India', 'Cuba',
    ],
    hard: [
      'Canada', 'Australia', 'Brazil', 'Türkiye', 'Switzerland', 'Nigeria',
      'South Africa', 'Kazakhstan', 'Morocco', 'Pakistan', 'New Zealand',
      'Malaysia', 'Ethiopia', 'Bangladesh', 'Ghana', 'Cambodia',
    ],
  },

  // US_CAPITALS — keyed by state name. Common when the capital is also the
  // state's dominant city; hard when the famous city is NOT the capital.
  usCapitals: {
    common: [
      'Arizona', 'Colorado', 'Georgia', 'Hawaii', 'Indiana', 'Massachusetts',
      'Oklahoma', 'Tennessee', 'Utah', 'Rhode Island', 'Ohio', 'Texas',
    ],
    hard: [
      'South Dakota', 'North Dakota', 'Vermont', 'Maine', 'New Hampshire',
      'Delaware', 'Maryland', 'West Virginia', 'Kentucky', 'Missouri',
      'Montana', 'Nevada', 'Oregon', 'Washington', 'Alaska', 'New Jersey',
      'Pennsylvania', 'Michigan', 'South Carolina', 'Mississippi',
      'Nebraska', 'Wyoming', 'Connecticut', 'Florida',
    ],
  },

  // US_STATES — keyed by state name. Abbreviations: the hard ones are the
  // confusable clusters (MS/MO/MN/MT, AL/AK/AR/AZ, NE/NV/NH/NM, IA/ID/IN).
  usStates: {
    common: [
      'California', 'Texas', 'New York', 'Florida', 'Ohio',
      'Georgia', 'Hawaii', 'Illinois', 'Virginia',
      'North Carolina', 'Washington',
    ],
    hard: [
      'Mississippi', 'Missouri', 'Minnesota', 'Montana', 'Maine', 'Maryland',
      'Alabama', 'Alaska', 'Arkansas', 'Arizona', 'Nebraska', 'Nevada',
      'New Hampshire', 'New Mexico', 'Iowa', 'Idaho', 'Indiana', 'Kansas',
      'Kentucky',
    ],
  },

  /* ---- Language decks ----
   * All seven share one English key list (SPANISH's first column); the flat
   * decks are index-aligned to it by translatedCards(). Tiering is per
   * language, because "one" is common in Spanish and hard in Mandarin.
   *
   * These need no confusability families: a word you don't know gives you
   * nothing to narrow with, so any two unknowns already compete. Families
   * matter where partial knowledge narrows the field, as with flags. */

  spanish: {
    common: ['one', 'two', 'three', 'dog', 'cat', 'house', 'water', 'friend',
      'love', 'sun', 'red', 'hello', 'goodbye', 'please', 'thank you', 'yes',
      'no', 'big', 'man', 'woman'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'sad', 'happy',
      'cold', 'yellow'],
  },
  french: {
    common: ['one', 'two', 'three', 'hello', 'goodbye', 'thank you', 'yes',
      'no', 'please', 'cat', 'dog', 'house', 'water', 'friend', 'love', 'sun',
      'red', 'big', 'small'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'boy', 'girl', 'city', 'car', 'moon'],
  },
  portuguese: {
    // 'thank you' is ineligible here -- the card carries both gendered forms
    // and overflows the tile -- so it is tiered in neither list.
    common: ['one', 'two', 'three', 'yes', 'no', 'house', 'water', 'friend',
      'love', 'sun', 'hello'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'boy', 'girl', 'city', 'car',
      'moon', 'night'],
  },
  german: {
    common: ['one', 'two', 'three', 'hello', 'thank you', 'yes', 'no', 'house',
      'water', 'man', 'woman', 'cat', 'dog'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'boy', 'girl', 'city', 'car',
      'moon', 'night', 'food', 'please', 'goodbye'],
  },
  italian: {
    common: ['one', 'two', 'three', 'hello', 'goodbye', 'thank you', 'yes',
      'no', 'house', 'water', 'friend', 'love', 'sun', 'red', 'big', 'please'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'yellow', 'green', 'boy', 'girl', 'city', 'car', 'moon'],
  },
  japanese: {
    // Almost everything is hard for a non-speaker; the commons are the words
    // that reached English through film, food, and games.
    common: ['hello', 'thank you', 'goodbye', 'yes', 'cat', 'dog'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'black', 'white', 'boy',
      'girl', 'city', 'car', 'moon', 'night', 'big', 'small', 'please',
      'seven', 'eight', 'nine', 'ten'],
  },
  mandarin: {
    common: ['hello', 'thank you', 'yes', 'no'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'black', 'white', 'boy',
      'girl', 'city', 'car', 'moon', 'night', 'big', 'small', 'please',
      'seven', 'eight', 'nine', 'ten', 'friend', 'love', 'food'],
  },
};

/* ------------------------------------------------------------------ *
 * Confusability families (flags). Difficulty in a matching puzzle is a
 * property of the SET: an unknown card surrounded by certainties is free
 * by elimination. Two cards only compete if a player could mistake one
 * for the other, which for flags is a VISUAL question, not a geographic
 * one -- Chad and Romania compete, Chad and Niger do not.
 *
 * A flag may belong to several families. A flag in none is "distinctive":
 * it competes with nothing and always makes a safe anchor.
 *
 * Puzzle construction: 3 anchors + 2 contenders. Contenders must share at
 * least one family; anchors must be pairwise family-disjoint.
 * ------------------------------------------------------------------ */

const FLAG_FAMILIES = {
  'nordic-cross': ['Denmark', 'Sweden', 'Norway', 'Finland', 'Iceland'],
  'pan-arab': ['Egypt', 'Iraq', 'Syria', 'Yemen', 'Sudan', 'Jordan', 'Kuwait',
    'United Arab Emirates', 'Palestine'],
  'pan-african': ['Ghana', 'Ethiopia', 'Benin', 'Burkina Faso', 'Guinea-Bissau',
    'Zimbabwe', 'Cameroon', 'Senegal', 'Mali', 'Guinea', 'Togo',
    'São Tomé and Príncipe', 'Republic of the Congo'],
  'red-yellow-green-vertical': ['Mali', 'Senegal', 'Guinea', 'Cameroon'],
  'blue-yellow-red-vertical': ['Chad', 'Romania', 'Moldova', 'Andorra'],
  'green-white-orange': ['Ireland', 'Côte d’Ivoire', 'Niger', 'India'],
  'pan-slavic': ['Russia', 'Slovakia', 'Slovenia', 'Serbia', 'Croatia', 'Czechia'],
  'low-countries': ['Netherlands', 'Luxembourg'],
  'star-and-crescent': ['Türkiye', 'Tunisia', 'Pakistan', 'Azerbaijan', 'Algeria',
    'Mauritania', 'Comoros', 'Maldives', 'Turkmenistan', 'Uzbekistan'],
  'red-disc': ['Japan', 'Bangladesh', 'Laos', 'Palau'],
  'union-jack-canton': ['Australia', 'New Zealand', 'Fiji', 'Tuvalu'],
  'southern-cross': ['Australia', 'New Zealand', 'Papua New Guinea', 'Samoa', 'Brazil'],
  'central-american': ['El Salvador', 'Nicaragua', 'Honduras', 'Guatemala',
    'Costa Rica', 'Argentina', 'Uruguay'],
  'gran-colombia': ['Colombia', 'Ecuador', 'Venezuela'],
  'red-white-red': ['Austria', 'Latvia', 'Lebanon', 'Peru', 'Canada'],
  'green-white-red': ['Italy', 'Mexico', 'Iran', 'Hungary', 'Bulgaria', 'Tajikistan'],
  'pacific-blue': ['Micronesia', 'Marshall Islands', 'Nauru', 'Kiribati',
    'Solomon Islands'],
  'diagonal-band': ['Tanzania', 'Democratic Republic of the Congo', 'Namibia',
    'Trinidad and Tobago', 'Republic of the Congo', 'Brunei', 'Guyana',
    'Saint Kitts and Nevis', 'Bhutan'],
  'hoist-triangle': ['Philippines', 'Sudan', 'Jordan', 'Kuwait', 'South Sudan',
    'Djibouti', 'Mozambique', 'Zimbabwe', 'Bahamas', 'Guyana',
    'Equatorial Guinea', 'Eritrea', 'Vanuatu', 'Czechia', 'Comoros'],
};

/* ------------------------------------------------------------------ *
 * Matching Pairs eligibility.
 *
 * A card only appears in Matching Pairs if BOTH sides physically fit a
 * tile -- Flashcard Flurry measures this live in the DOM, so it depends on
 * viewport width and the player's font-size setting. Study mode re-derives
 * rounds when the screen changes; Matchdle cannot, because the day's five
 * pairs are fixed and shared by everyone. So a puzzle has to be valid at
 * the WORST case or someone gets an unplayable board.
 *
 * Bar: 320px-wide screen at the "xl" font setting -> a 140px tile.
 * Landscape is strictly more permissive on real phones, so portrait binds.
 *
 * These lists were measured by running tools/measure-eligibility.js in the
 * browser console on the live app. Re-run it whenever deck data or tile CSS
 * changes; this file cannot measure anything itself (no DOM in Node).
 * ------------------------------------------------------------------ */

const ELIGIBILITY_BAR = '320px screen, xl font (140px tile)';

const MEASURED_INELIGIBLE = {
  flags: [],
  worldCapitals: [],
  usCapitals: [],
  // Question side ("What is the postal abbreviation for Massachusetts?")
  // wraps past the tile at this bar. The answers are fine; the prompts aren't.
  usStates: ['Massachusetts', 'Pennsylvania'],
  spanish: [], french: [], german: [], italian: [], japanese: [], mandarin: [],
  // The card carries both gendered forms and overflows the tile.
  portuguese: ['thank you'],
};

/* Which source array each deck is tiered against, and which tuple slot
 * holds the key the curated lists use. */
const SOURCES = {
  flags:         { array: 'WORLD_FLAGS',   keyIndex: 1 },
  worldCapitals: { array: 'WORLD_CAPITALS', keyIndex: 0 },
  usCapitals:    { array: 'US_CAPITALS',   keyIndex: 0 },
  usStates:      { array: 'US_STATES',     keyIndex: 0 },
  /* All seven language decks are keyed by the shared English column. */
  spanish:       { array: 'SPANISH', keyIndex: 0 },
  french:        { array: 'SPANISH', keyIndex: 0 },
  portuguese:    { array: 'SPANISH', keyIndex: 0 },
  german:        { array: 'SPANISH', keyIndex: 0 },
  italian:       { array: 'SPANISH', keyIndex: 0 },
  japanese:      { array: 'SPANISH', keyIndex: 0 },
  mandarin:      { array: 'SPANISH', keyIndex: 0 },
};

/* ------------------------------------------------------------------ */

function extractArray(src, name) {
  const marker = `const ${name} = [`;
  const i = src.indexOf(marker);
  if (i < 0) throw new Error(`${name} not found in ${GENERATORS}`);
  const start = src.indexOf('[', i);
  let depth = 0, j = start;
  for (; j < src.length; j++) {
    if (src[j] === '[') depth++;
    else if (src[j] === ']') { depth--; if (depth === 0) { j++; break; } }
  }
  // eslint-disable-next-line no-eval
  return eval(src.slice(start, j));
}

const src = readFileSync(GENERATORS, 'utf8');
const problems = [];
const report = [];
const emitted = {};
let emittedFamilies = {};
let famReport = null;

for (const [deck, { array, keyIndex }] of Object.entries(SOURCES)) {
  const rows = extractArray(src, array);
  const realKeys = new Set(rows.map(r => r[keyIndex]));
  const { common, hard } = CURATED[deck];
  const ineligible = new Set(MEASURED_INELIGIBLE[deck] || []);
  for (const name of ineligible) {
    if (!realKeys.has(name)) problems.push(`MEASURED_INELIGIBLE.${deck}: "${name}" is not in ${array} -- re-measure`);
  }

  // Typo guard: every curated name must exist in the real data.
  for (const [tier, names] of [['common', common], ['hard', hard]]) {
    for (const name of names) {
      if (!realKeys.has(name)) {
        problems.push(`${deck}.${tier}: "${name}" is not in ${array}`);
      }
    }
  }
  const overlap = common.filter(n => hard.includes(n));
  for (const n of overlap) problems.push(`${deck}: "${n}" is in both common and hard`);

  // A card that can't render in Matching Pairs must never be tiered.
  for (const [tier, names] of [['common', common], ['hard', hard]]) {
    for (const name of names) {
      if (ineligible.has(name)) {
        problems.push(`${deck}.${tier}: "${name}" does not fit a Matching Pairs tile at ${ELIGIBILITY_BAR}`);
      }
    }
  }
  const eligibleCount = rows.length - [...ineligible].filter(n => realKeys.has(n)).length;
  const commonOk = common.filter(n => realKeys.has(n) && !ineligible.has(n));
  const hardOk = hard.filter(n => realKeys.has(n) && !ineligible.has(n));
  const medium = eligibleCount - commonOk.length - hardOk.length;

  // Matchdle needs 2 common + 2 medium + 1 hard from a single deck.
  if (commonOk.length < 2) problems.push(`${deck}: needs >=2 common, has ${commonOk.length}`);
  if (hardOk.length < 1) problems.push(`${deck}: needs >=1 hard, has ${hardOk.length}`);
  if (medium < 2) problems.push(`${deck}: needs >=2 medium, has ${medium}`);

  emitted[deck] = { common: commonOk, hard: hardOk, ineligible: [...ineligible].filter(n => realKeys.has(n)) };
  report.push({ deck, array, total: rows.length, elig: eligibleCount, common: commonOk.length, medium, hard: hardOk.length });
}

/* Validate flag families against the real country list. */
{
  const flagRows = extractArray(src, 'WORLD_FLAGS');
  const realFlags = new Set(flagRows.map(r => r[1]));
  const membership = new Map();
  for (const [fam, members] of Object.entries(FLAG_FAMILIES)) {
    for (const name of members) {
      if (!realFlags.has(name)) {
        problems.push(`FLAG_FAMILIES["${fam}"]: "${name}" is not in WORLD_FLAGS`);
        continue;
      }
      if (!membership.has(name)) membership.set(name, []);
      membership.get(name).push(fam);
    }
    if (members.length < 2) problems.push(`FLAG_FAMILIES["${fam}"] has fewer than 2 members`);
  }
  emittedFamilies = Object.fromEntries([...membership].map(([k, v]) => [k, v]));
  const grouped = membership.size;
  famReport = { families: Object.keys(FLAG_FAMILIES).length, grouped, distinctive: flagRows.length - grouped };
}

console.log(`eligibility bar: ${ELIGIBILITY_BAR}`);
console.log();
console.log('deck            source           total  elig  common  medium  hard   2/2/1');
console.log('-'.repeat(78));
for (const r of report) {
  const ok = r.common >= 2 && r.medium >= 2 && r.hard >= 1 ? 'yes' : 'NO';
  console.log(
    r.deck.padEnd(15) + r.array.padEnd(17) +
    String(r.total).padStart(5) + String(r.elig).padStart(6) +
    String(r.common).padStart(8) + String(r.medium).padStart(8) +
    String(r.hard).padStart(6) + ok.padStart(8)
  );
}

if (famReport) {
  console.log(`\nflag families: ${famReport.families}  |  flags in >=1 family: ${famReport.grouped}  |  distinctive: ${famReport.distinctive}`);
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error('  - ' + p);
  console.error('\nNothing written. Fix the CURATED lists and re-run.');
  process.exit(1);
}

const body = Object.entries(emitted).map(([deck, t]) =>
  `    ${deck}: {\n` +
  `      common: ${JSON.stringify(t.common)},\n` +
  `      hard: ${JSON.stringify(t.hard)},\n` +
  `      ineligible: ${JSON.stringify(t.ineligible)},\n` +
  `    },`
).join('\n');

const famJson = JSON.stringify(emittedFamilies, null, 2).split('\n').map((l, i) => i ? '  ' + l : l).join('\n');

const out = `'use strict';
/* Matchdle difficulty tiers. GENERATED by tools/build-tiers.mjs — do not edit.
 * Anything not listed is medium. Tiers describe the fact being tested, not
 * the fame of the country or state. */

(function () {
  const TIERS = {
${body}
  };

  /* Flag visual-confusability families. A flag absent here is distinctive:
   * it competes with nothing. Contenders must share a family; anchors must
   * be pairwise family-disjoint. */
  const FLAG_FAMILIES = ${famJson};

  function matchdleFamilies(country) {
    return FLAG_FAMILIES[country] || [];
  }

  /* True when two flags could plausibly be mistaken for each other. */
  function matchdleCompetes(a, b) {
    const fa = matchdleFamilies(a), fb = matchdleFamilies(b);
    return fa.some(f => fb.includes(f));
  }

  /* Cards that cannot render in a Matching Pairs tile at the worst
   * supported screen (${ELIGIBILITY_BAR}). Never put one in a puzzle. */
  function matchdleEligible(deck, key) {
    const t = TIERS[deck];
    return !t || !t.ineligible.includes(key);
  }

  function matchdleTier(deck, key) {
    const t = TIERS[deck];
    if (!t) return 'medium';
    if (t.common.includes(key)) return 'common';
    if (t.hard.includes(key)) return 'hard';
    return 'medium';
  }

  window.MATCHDLE_TIERS = TIERS;
  window.MATCHDLE_FLAG_FAMILIES = FLAG_FAMILIES;
  window.matchdleTier = matchdleTier;
  window.matchdleEligible = matchdleEligible;
  window.matchdleFamilies = matchdleFamilies;
  window.matchdleCompetes = matchdleCompetes;
})();
`;

if (dryRun) {
  console.log('\n--dry-run: no file written.');
} else {
  writeFileSync(OUT, out);
  console.log(`\nWrote ${OUT} (${out.length} bytes).`);
}
