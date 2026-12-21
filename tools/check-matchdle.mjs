/* Matchdle content checks.
 *
 *   node tools/check-matchdle.mjs
 *
 * No dependencies and no install: it reads the built files and asserts the
 * things a bad rebuild would quietly break. Run it after every
 * build-schedule.mjs run, before committing.
 *
 * It checks the DATA. The page's behavior -- countdown, preview, practice,
 * stats -- is tools/test-matchdle.mjs, which needs jsdom.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

const data = read('matchdle/schedule.json');
const sched = data.schedule;
const facts = read('matchdle/facts.json');

/* Day #1. Must match LAUNCH in matchdle/matchdle.js. */
const LAUNCH = '2027-01-01';

/* Must match the defaults in tools/build-schedule.mjs. Change them there and
 * here together, or this suite will fail on a schedule that is actually fine. */
const DECK_GAP = 9;
/* The tester days up to here were generated when DECK_GAP was 2 and were
 * frozen rather than reshuffled -- moving a day someone has already played
 * would rewrite their history. Everything from the day after this was built
 * under the current rule, and the freeze primes the cooldowns across the
 * seam, so a day just past it is still held 9 days clear of the frozen day
 * before it. */
const GENERATED_FROM = '2026-12-13';
const COOLDOWN = 18;
const PAIR_COOLDOWN = 180;
const CATEGORY_GAP = 3;

/* Comfortably above today's longest (51 and 32). A tile is 140x145px, so a
 * runaway string doesn't wrap -- it overflows. This is a cheap proxy for the
 * live DOM measurement the study app does, not a substitute for it. */
const MAX_Q = 60;
const MAX_A = 40;

const dayAfter = iso => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + 86400000).toISOString().slice(0, 10);
};

test('the schedule is one unbroken run of days', () => {
  assert.ok(sched.length > 0, 'schedule is empty');
  assert.equal(sched.length, data.days, 'days in the header disagrees with the entries');
  assert.equal(sched[0].date, data.start, 'start in the header disagrees with the first entry');
  for (let i = 1; i < sched.length; i++) {
    assert.equal(sched[i].date, dayAfter(sched[i - 1].date),
      `gap or duplicate at ${sched[i].date} (previous ${sched[i - 1].date})`);
  }
});

test('launch day is in there, with a tester window in front of it', () => {
  const i = sched.findIndex(p => p.date === LAUNCH);
  assert.notEqual(i, -1, `${LAUNCH} is not in the schedule`);
  assert.ok(i >= 1, 'no pre-launch days: the ?preview tester link has nothing to show');
  assert.ok(sched.length - i >= 365, `only ${sched.length - i} live days after launch`);
});

test('every puzzle is five distinct, well-formed pairs', () => {
  for (const e of sched) {
    assert.equal(e.pairs.length, 5, `${e.date}: ${e.pairs.length} pairs`);
    const keys = new Set(e.pairs.map(p => p.key));
    assert.equal(keys.size, 5, `${e.date}: a card appears twice`);
    /* Two tiles reading the same thing make the puzzle unsolvable as posed:
     * the player can be right and still be marked wrong. */
    assert.equal(new Set(e.pairs.map(p => p.a)).size, 5, `${e.date}: two pairs share an answer`);
    assert.equal(new Set(e.pairs.map(p => p.q)).size, 5, `${e.date}: two pairs share a question`);
    for (const p of e.pairs) {
      assert.ok(p.q && p.a, `${e.date}: empty side on ${p.key}`);
      assert.ok(['common', 'medium', 'hard'].includes(p.tier), `${e.date}: odd tier ${p.tier}`);
    }
  }
});

test('each puzzle has one hard card against one medium', () => {
  for (const e of sched) {
    const tier = Object.fromEntries(e.pairs.map(p => [p.key, p.tier]));
    assert.equal(e.contenders.length, 2, `${e.date}: ${e.contenders.length} contenders`);
    for (const c of e.contenders) assert.ok(tier[c], `${e.date}: contender ${c} is not on the board`);
    assert.equal(e.hard, e.contenders[0], `${e.date}: hard is not the first contender`);
    assert.equal(tier[e.hard], 'hard', `${e.date}: the hard contender is tier ${tier[e.hard]}`);
    assert.equal(tier[e.contenders[1]], 'medium', `${e.date}: the second contender is not medium`);
  }
});

test('every scheduled hard card has a fact to reveal', () => {
  const missing = [...new Set(sched.map(e => `${e.deck}:${e.hard}`))].filter(k => !facts[k]);
  assert.deepEqual(missing, [], `facts.json is missing ${missing.length} keys`);
  for (const [k, v] of Object.entries(facts)) {
    if (k.startsWith('_')) continue;
    const text = typeof v === 'string' ? v : v?.text;
    assert.ok(text && text.trim(), `facts.json: ${k} has no text`);
  }
});

test('tile text is display-ready, with no study-app markup left in it', () => {
  /* Deck text is authored for the study app, which strips emphasis and
   * resolves {{c:...}} tokens before display. Matchdle renders the schedule
   * straight onto a tile, so anything left here reaches the player.
   *
   * Two things are deliberately allowed through: {{flag:XX}}, which is
   * Matchdle's own and is resolved at render, and '\;', the study app's
   * escape for a literal semicolon -- the drill hand-off passes these
   * strings back to that app, so the escape has to survive the schedule.
   * matchdle.js unescapes it at render; the next test holds it to that. */
  const checks = [
    [/\\(?!;)/, 'a backslash that is not the \\; escape'],
    [/\*|__/, 'bold or italic markers'],
    [/\{\{(?!flag:[A-Za-z]{2}\}\})/, 'an unresolved {{token}}'],
  ];
  for (const e of sched) {
    for (const p of e.pairs) {
      for (const [side, text] of [['q', p.q], ['a', p.a]]) {
        for (const [re, what] of checks) {
          assert.ok(!re.test(text), `${e.date} ${p.key} (${side}) contains ${what}: ${text}`);
        }
      }
      assert.ok(p.q.length <= MAX_Q, `${e.date}: question is ${p.q.length} chars: ${p.q}`);
      assert.ok(p.a.length <= MAX_A, `${e.date}: answer is ${p.a.length} chars: ${p.a}`);
    }
  }
});

test('matchdle.js unescapes before it draws a tile', () => {
  /* Without this the two Mandarin cards that carry the escape reach a tile
   * reading 'bù (不\; used to negate a verb)', backslash and all. */
  const js = readFileSync(resolve(root, 'matchdle/matchdle.js'), 'utf8');
  assert.match(js, /function display\(text\)[\s\S]{0,120}replace\(\/\\\\;\/g, ';'\)/,
    'matchdle.js has no display() that unescapes \\;');
  assert.match(js, /el\.textContent = display\(text\);/,
    'renderSide draws raw text instead of display(text)');
});

test('player-facing text uses US spelling', () => {
  /* The site and the app are written in US English. This only checks what a
   * player actually reads -- tile text and the fun facts -- not code comments
   * or aria attributes, where "labelledby" is the HTML spelling and correct. */
  const BRITISH = [
    'colour', 'centre', 'centred', 'metre', 'litre', 'theatre', 'defence',
    'offence', 'organise', 'realise', 'recognise', 'analyse', 'catalogue',
    'travelled', 'modelling', 'programme', 'behaviour', 'favourite', 'honour',
    'humour', 'neighbour', 'flavour', 'armour', 'rumour', 'sceptic', 'storey',
    'whilst', 'amongst', 'judgement', 'ageing', 'marvellous', 'fulfil',
    'rivalled', 'labelled',
  ];
  /* Chemistry keeps the IUPAC spelling; it is the element's formal name. */
  const ALLOWED = [/Aluminium/];

  const offenders = [];
  const look = (where, text) => {
    const clean = ALLOWED.reduce((t, re) => t.replace(re, ''), String(text));
    for (const word of BRITISH) {
      if (new RegExp(`\\b${word}`, 'i').test(clean)) offenders.push(`${where}: ${word} -- ${text}`);
    }
  };
  for (const entry of sched) {
    for (const pair of entry.pairs) {
      look(`${entry.date} ${pair.key} (q)`, pair.q);
      look(`${entry.date} ${pair.key} (a)`, pair.a);
    }
  }
  for (const [key, value] of Object.entries(facts)) {
    if (!key.startsWith('_')) look(`facts ${key}`, typeof value === 'string' ? value : value?.text);
  }
  assert.deepEqual(offenders.slice(0, 5), [], `${offenders.length} British spellings in player-facing text`);
});

test('every flag placeholder has an SVG behind it', () => {
  const codes = new Set();
  for (const e of sched) {
    for (const p of e.pairs) {
      for (const m of `${p.q} ${p.a}`.matchAll(/\{\{flag:([A-Za-z]{2})\}\}/g)) codes.add(m[1].toLowerCase());
    }
  }
  const missing = [...codes].filter(c => !existsSync(resolve(root, `app/flags/${c}.svg`)));
  assert.deepEqual(missing, [], `missing flag files: ${missing.join(', ')}`);
});

test('nothing repeats sooner than the generator promises', () => {
  const deckLast = new Map(), cardLast = new Map(), pairLast = new Map();
  sched.forEach((e, i) => {
    if (deckLast.has(e.deck) && e.date >= GENERATED_FROM) {
      assert.ok(i - deckLast.get(e.deck) >= DECK_GAP,
        `${e.date}: ${e.deck} repeats after ${i - deckLast.get(e.deck)} days`);
    }
    deckLast.set(e.deck, i);

    for (const p of e.pairs) {
      const k = `${e.deck}:${p.key}`;
      if (cardLast.has(k)) {
        assert.ok(i - cardLast.get(k) >= COOLDOWN,
          `${e.date}: ${k} repeats after ${i - cardLast.get(k)} days`);
      }
      cardLast.set(k, i);
    }

    const pk = `${e.deck}:${[...e.contenders].sort().join('|')}`;
    if (pairLast.has(pk)) {
      assert.ok(i - pairLast.get(pk) >= PAIR_COOLDOWN,
        `${e.date}: contender pair ${pk} repeats after ${i - pairLast.get(pk)} days`);
    }
    pairLast.set(pk, i);
  });
});

test('the install icons exist and the page points at them', () => {
  /* Without an apple-touch-icon iOS invents a letter tile, and without a
   * short_name it labels the Home Screen from <title>, which came out as
   * "Matchdle-Fla...". Both are easy to break and invisible until someone
   * installs it. */
  const manifest = read('matchdle/manifest.webmanifest');
  assert.ok(manifest.short_name && manifest.short_name.length <= 12,
    `short_name "${manifest.short_name}" is missing or too long for a Home Screen label`);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(resolve(root, 'matchdle', icon.src)), `manifest icon missing: ${icon.src}`);
  }
  assert.ok(manifest.icons.some(i => i.purpose === 'maskable'), 'no maskable icon');

  const html = readFileSync(resolve(root, 'matchdle/index.html'), 'utf8');
  const apple = html.match(/<link rel="apple-touch-icon" href="([^"]+)"/)?.[1];
  assert.ok(apple, 'no apple-touch-icon on the page');
  assert.ok(existsSync(resolve(root, 'matchdle', apple)), `apple-touch-icon missing: ${apple}`);
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest"/, 'the page links no manifest');
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="Matchdle"/,
    'no apple-mobile-web-app-title, so iOS will label the icon from <title>');

  /* Everything the page needs on a cold install should be precached. */
  const sw = readFileSync(resolve(root, 'matchdle/sw.js'), 'utf8');
  for (const path of ['./manifest.webmanifest', './icons/icon-192.png', './icons/icon-180.png']) {
    assert.ok(sw.includes(`'${path}'`), `sw.js does not precache ${path}`);
  }
});

test('language days are spread out, not clustered', () => {
  /* Seven of the fourteen decks are vocabulary, and nothing but this rule
   * stops Japanese -> Portuguese -> French reading as three language days in
   * a row. Live days only: the pre-launch tester days were generated before
   * the rule existed and were frozen rather than reshuffled, so one pair of
   * them sits a day apart. */
  const live = sched.filter(e => e.date >= LAUNCH);
  let last = -Infinity;
  live.forEach((e, i) => {
    if (!e.deckLabel.endsWith('vocabulary')) return;
    assert.ok(i - last >= CATEGORY_GAP,
      `${e.date}: a language day only ${i - last} day(s) after the last one`);
    last = i;
  });

  /* and the spacing has to leave the languages a real share of the year */
  const share = live.filter(e => e.deckLabel.endsWith('vocabulary')).length / live.length;
  assert.ok(share > 0.15, `languages fell to ${Math.round(share * 100)}% of live days`);
});

test('the practice round points at a real pre-launch puzzle', () => {
  const js = readFileSync(resolve(root, 'matchdle/matchdle.js'), 'utf8');
  const launch = js.match(/const LAUNCH = '([\d-]+)'/)?.[1];
  const practice = js.match(/const PRACTICE_DATE = '([\d-]+)'/)?.[1];
  assert.equal(launch, LAUNCH, 'LAUNCH in matchdle.js disagrees with this suite');
  const entry = sched.find(p => p.date === practice);
  assert.ok(entry, `PRACTICE_DATE ${practice} is not in the schedule`);
  assert.ok(practice < LAUNCH,
    `PRACTICE_DATE ${practice} is a live day: practising it would spoil it`);
});

test('everything a player reads scales with the text-size setting', () => {
  /* A tester reported the tile numbers were too small to see, and turning
   * text size up did not help: .md-badge was a fixed 11px while the tiles
   * around it grew by up to 45%, so the number got relatively smaller. Any
   * font-size a player reads has to be written as calc(Npx * var(--fscale)).
   *
   * Scoped to the rules that style text on a tile, which is where it bit. */
  const html = readFileSync(resolve(root, 'matchdle/index.html'), 'utf8');
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'))
    .replace(/\/\*[\s\S]*?\*\//g, '');   // so a comment above a rule is not read as its selector

  const offenders = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = selector.trim();
    if (!/\.(md-badge|match-tile)/.test(sel)) continue;
    for (const [, size] of body.matchAll(/font-size:\s*([^;]+)/g)) {
      if (!size.includes('--fscale')) offenders.push(`${sel} -> font-size: ${size.trim()}`);
    }
  }
  assert.deepEqual(offenders, [],
    `a tile font-size ignores the text-size setting:\n  ${offenders.join('\n  ')}`);
});

test('a linked pair is marked by more than a thin line', () => {
  /* With all five pairs linked -- every turn, just before submitting -- a
   * 2px border recolored from gray to accent was the only difference, and on
   * a phone that reads as no difference at all. The tile fill and a filled
   * number chip both carry it now; either alone would be a regression. */
  const html = readFileSync(resolve(root, 'matchdle/index.html'), 'utf8');
  const linked = html.match(/\.match-tile\.md-linked \{([^}]*)\}/)?.[1] ?? '';
  assert.match(linked, /background:/, '.md-linked no longer tints the tile');

  const chip = html.match(/\.match-tile\.md-linked \.md-badge \{([^}]*)\}/)?.[1] ?? '';
  assert.match(chip, /background:/, 'the in-play number lost its chip');
  assert.match(chip, /color:\s*#fff/, 'the number is no longer white on the chip');
});

test('a stack day carries decoys that can never be right', () => {
  /* A decoy is a wrong answer sitting among the real ones. If one reads the
   * same as an answer the day actually wants, tapping it is scored wrong
   * while looking right -- and the player has no way to tell. Four ancient
   * civilizations answer "Iraq", so this is a real collision, not a
   * theoretical one. Compared on text, because text is all a player sees. */
  const norm = s => String(s).toLowerCase().replace(/\\;/g, ';').trim();
  const days = sched.filter(e => e.play === 'stack');
  for (const e of days) {
    const face = p => (e.reversed ? p.a : p.q);
    const pick = p => (e.reversed ? p.key : p.a);
    /* Five wrong rows are dealt per card, so five is the floor; the bank is
     * wider than that so the draw is not the same five every time. */
    assert.ok(Array.isArray(e.decoys) && e.decoys.length >= 5,
      `${e.date}: a stack day needs at least five decoys, has ${e.decoys?.length}`);
    assert.ok(e.decoys.length >= 10,
      `${e.date}: only ${e.decoys.length} decoys, so the six rows will repeat themselves`);

    const answers = new Set(e.pairs.map(p => norm(pick(p))));
    const faces = new Set(e.pairs.map(p => norm(face(p))));
    const seen = new Set();
    for (const d of e.decoys) {
      assert.ok(!answers.has(norm(d)), `${e.date}: decoy "${d}" is also a right answer`);
      assert.ok(!faces.has(norm(d)), `${e.date}: decoy "${d}" is also one of the cards`);
      assert.ok(!seen.has(norm(d)), `${e.date}: decoy "${d}" appears twice`);
      seen.add(norm(d));
    }
  }
});

test('a reversed day is one the deck can actually be read backwards', () => {
  /* Reversed, the card shows the answer and the rows are the bare terms.
   * That only works where the term is not already inside its own answer
   * ("Bill Clinton (1993-2001)" -> "Bill Clinton") and where no two terms
   * share an answer. Checked against the whole deck as scheduled, not just
   * the five cards of the day, because the decoys are drawn from the deck. */
  const norm = s => String(s).toLowerCase().replace(/\\;/g, ';').trim();
  const deckCards = {};
  for (const e of sched) {
    (deckCards[e.deck] ||= []).push(...e.pairs);
  }
  for (const e of sched.filter(d => d.reversed)) {
    const cards = deckCards[e.deck];
    const back = new Map();
    for (const c of cards) {
      assert.ok(!norm(c.a).includes(norm(c.key)),
        `${e.date}: reversed, "${c.a}" already contains its own answer "${c.key}"`);
      if (!back.has(norm(c.a))) back.set(norm(c.a), new Set());
      back.get(norm(c.a)).add(norm(c.key));
    }
    for (const [answer, terms] of back) {
      assert.equal(terms.size, 1,
        `${e.date}: reversed, "${answer}" would have ${terms.size} right answers`);
    }
  }
});

test('anything the page hides is actually hidden', () => {
  /* The hidden attribute is the weakest display:none there is, so any rule
   * giving an element a display of its own silently beats it -- which left
   * the streak chip holding an empty bar on the practice round, and would
   * have left the board and the Submit row on screen under a stack day. */
  const html = readFileSync(resolve(root, 'matchdle/index.html'), 'utf8');
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'))
    .replace(/\/\*[\s\S]*?\*\//g, '');

  /* Which classes does the page hide from script? */
  const js = readFileSync(resolve(root, 'matchdle/matchdle.js'), 'utf8');
  const hidden = new Set();
  for (const [, name] of js.matchAll(/\$\('([a-z-]+)'\)\.hidden\s*=/g)) hidden.add(name);
  for (const [, name] of js.matchAll(/^\s*([a-zA-Z]+)\.hidden\s*=/gm)) hidden.add(name);

  /* ...and which of those carry a display in the stylesheet? */
  const guarded = css.includes('[hidden]');
  assert.ok(guarded, 'nothing guards the hidden attribute against a display rule');
  for (const id of ['board', 'actions', 'stack']) {
    assert.ok(html.includes(`id="${id}"`), `#${id} is gone, so this check is stale`);
  }
  for (const sel of ['.match-board', '.md-actions', '.md-chip']) {
    const rule = css.match(new RegExp(`\\${sel} \\{([^}]*)\\}`));
    if (rule && /display:/.test(rule[1])) {
      assert.ok(css.includes(`${sel}[hidden]`),
        `${sel} sets a display, so hiding it with the hidden attribute does nothing`);
    }
  }
});

test('the privacy page tells the truth about analytics', () => {
  /* The page claimed four times over that nothing was counted, and it was
   * right until an analytics script went on the Matchdle page. A policy that
   * contradicts the code is worse than no policy, and the contradiction is
   * easy to reintroduce a year from now by adding a tag or editing a
   * sentence. So the two are checked against each other.
   *
   * Which pages carry the tracker is also part of the claim: the page says
   * no other page does. */
  const read = p => readFileSync(resolve(root, p), 'utf8');
  const tracked = p => /cloud\.umami\.is\/script\.js/.test(read(p));

  const PAGES = ['index.html', 'privacy/index.html', 'terms/index.html',
                 'faq/index.html', 'support/index.html', 'app/index.html'];
  for (const page of PAGES) {
    assert.ok(!tracked(page),
      `${page} carries the analytics script, but the privacy page says only the game does`);
  }
  assert.ok(tracked('matchdle/index.html'), 'the game lost its analytics script');

  const privacy = read('privacy/index.html');
  assert.match(privacy, /Umami/, 'the privacy page does not name the analytics service');
  assert.match(privacy, /Analytics on the daily game/, 'the analytics section is gone');

  /* Claims that were true before and would now be false. */
  for (const gone of [
    'does not add application analytics or tracking scripts',
    'behavioral analytics',
  ]) {
    assert.ok(!privacy.includes(gone), `the privacy page still claims: "${gone}"`);
  }
  assert.ok(!read('index.html').includes('No accounts, analytics'),
    'the home page still advertises no analytics');

  /* And the support route it describes. */
  assert.ok(!/Support and feedback links open GitHub/.test(privacy),
    'the privacy page still sends people to GitHub for support');
  assert.ok(read('support/index.html').includes('forms.gle'),
    'the support page no longer uses the form the privacy page describes');
});

test('nothing about the player is sent with an analytics event', () => {
  /* Counts are about the puzzle, never about the person. Nothing read from
   * storage, no stats, no streak, no identifier may ride along. */
  const js = readFileSync(resolve(root, 'matchdle/matchdle.js'), 'utf8');
  const calls = [...js.matchAll(/track(?:Play)?\((?:'[^']*'|[^;]*?),\s*\{([^}]*)\}/g)].map(m => m[1]);
  assert.ok(calls.length >= 5, `only found ${calls.length} event payloads; has tracking moved?`);
  for (const payload of calls) {
    for (const banned of ['localStorage', 'statsFor', 'maxStreak:', 'lastWonDay', 'dateKey']) {
      assert.ok(!payload.includes(banned),
        `an analytics event carries ${banned}: {${payload.trim()}}`);
    }
  }
  /* umami.identify assigns a durable id to a visitor; the policy says we do
   * not identify anyone. */
  assert.ok(!/umami\s*\.\s*identify|identify\(/.test(js), 'the game identifies visitors to analytics');
});

test('the page describes both ways a day can be played', () => {
  /* How to Play switches to the mode in front of the player, but the About
   * section is one fixed block of copy that search engines and first-time
   * readers see. It described the board as though it were the whole game. */
  const html = readFileSync(resolve(root, 'matchdle/index.html'), 'utf8');
  /* The element, not the first mention -- the CSS rule for .md-about comes
   * earlier in the file and sliced from there this read only stylesheet. */
  const start = html.indexOf('<section class="md-about"');
  assert.ok(start > 0, 'the About section is gone');
  const about = html.slice(start, html.indexOf('</section>', start));
  assert.match(about, /stack/i, 'the About section never mentions stack days');
  assert.match(about, /board/i, 'the About section never mentions board days');

  /* And both sets of rules are in the dialog, whichever is showing. */
  for (const id of ['help-board', 'help-stack', 'help-other']) {
    assert.ok(html.includes(`id="${id}"`), `the help dialog has no #${id}`);
  }
});

test('every pair carries a plain subject in its key', () => {
  /* The fun fact heading falls back to the key whenever a deck writes its
   * question side as a literal question. A key that is itself a question, or
   * missing, would put the game back where it started. */
  const bad = [];
  for (const day of sched) {
    for (const p of day.pairs) {
      if (typeof p.key !== 'string' || !p.key.trim()) bad.push(`${day.date} ${day.deckLabel}: empty key`);
      else if (/\?\s*$/.test(p.key)) bad.push(`${day.date} ${day.deckLabel}: key is a question -- ${p.key}`);
    }
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} pairs cannot head a fun fact`);
});

/* ---------- the build arguments ----------
 *
 * These are the thing that keeps getting lost, and losing one never throws.
 * Rebuild without --start/--days and the generator quietly falls back to its
 * defaults and writes a shorter schedule starting somewhere else. Rebuild
 * without --stackfrom and every live day turns back into a board. Rebuild
 * without --stack and the preview days lose the mode they were played in.
 * Each of those is a silent, total change to what people get served, so the
 * arguments live here as assertions rather than in someone's shell history.
 *
 *   node tools/build-schedule.mjs --start=2026-11-28 --days=765 \
 *     --freeze=<the last day already played> \
 *     --stack=2026-12-01,2026-12-14,2026-12-16,2026-12-19,2026-12-23,2026-12-28,2026-12-31 \
 *     --stackfrom=2027-01-01 --stackmin=3 --stackmax=6
 */
const SPAN = { start: '2026-11-28', days: 765 };
const PREVIEW_STACK = ['2026-12-01', '2026-12-14', '2026-12-16', '2026-12-19',
                       '2026-12-23', '2026-12-28', '2026-12-31'];
const STACK_MIN = 3;
const STACK_MAX = 6;

test('the schedule covers the span it was built for', () => {
  assert.equal(data.start, SPAN.start, '--start was dropped from the rebuild');
  assert.equal(data.days, SPAN.days, '--days was dropped from the rebuild');
  assert.equal(sched.length, SPAN.days, 'the schedule is not as long as its own header says');
  assert.equal(sched[0].date, SPAN.start);
});

test('the preview days are still played as stack rounds', () => {
  /* They were played in that mode, and a frozen day does not keep it on its
   * own -- the flag has to be asked for by name every rebuild. */
  for (const date of PREVIEW_STACK) {
    const day = sched.find(e => e.date === date);
    assert.ok(day, `${date} is missing from the schedule`);
    assert.equal(day.play, 'stack', `${date} was played as a stack round and is now a board`);
    assert.ok(Array.isArray(day.decoys) && day.decoys.length >= 5,
      `${date} is a stack day with too few decoys`);
  }
});

test('live stack days come round every three to six days', () => {
  const run = sched.filter(e => e.play === 'stack' && e.date >= PREVIEW_STACK[PREVIEW_STACK.length - 1]);
  const live = sched.filter(e => e.date >= LAUNCH);
  const after = run.filter(e => e.date >= LAUNCH);
  assert.ok(after.length > 0, 'no live day is played as a stack round -- --stackfrom was dropped');

  const at = Object.fromEntries(sched.map((e, i) => [e.date, i]));
  const gaps = run.slice(1).map((e, k) => at[e.date] - at[run[k].date]);
  const bad = run.slice(1)
    .map((e, k) => ({ date: e.date, gap: gaps[k] }))
    .filter(g => g.gap < STACK_MIN || g.gap > STACK_MAX);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} stack days fall outside a ${STACK_MIN}-${STACK_MAX} day gap`);

  /* A fixed gap would satisfy the range and defeat the point, so check the
   * spread is actually being used and the rate landed where it was aimed. */
  assert.ok(new Set(gaps).size >= 3, `gaps only ever ${[...new Set(gaps)].join(', ')} -- the draw is not random`);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  assert.ok(mean > 4 && mean < 5, `mean gap ${mean.toFixed(2)} is outside the band 3-6 should produce`);

  const share = after.length / live.length;
  assert.ok(share > 0.18 && share < 0.27,
    `${(share * 100).toFixed(1)}% of live days are stack rounds, which is outside the band 3-6 should produce`);
});

test('launch day is a matching board', () => {
  /* The most-visited day of the year, and the board is the mode a new player
   * should meet first. Nothing in the cadence enforces this -- it falls out
   * of where the chain starts -- so it is asserted rather than assumed. */
  const day = sched.find(e => e.date === LAUNCH);
  assert.ok(day, 'launch day is missing from the schedule');
  assert.notEqual(day.play, 'stack', 'launch day is a stack round');
});
