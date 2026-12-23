/* Matchdle page behavior.
 *
 *   npm test                      (this plus tools/check-matchdle.mjs)
 *   node tools/test-matchdle.mjs  (just this)
 *
 * Needs jsdom: npm install.
 *
 * Everything here turns on the date, which is the part you cannot check by
 * hand before the day arrives -- the countdown, the tester window, launch
 * day, and running off the end of the schedule. The clock is faked per test.
 *
 * Content checks live in tools/check-matchdle.mjs and need no install.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = p => readFileSync(resolve(root, p), 'utf8');
const schedule = JSON.parse(file('matchdle/schedule.json')).schedule;
const deckOn = date => schedule.find(e => e.date === date).deckLabel;

/* Boots the real page with a fixed clock and a given query string. The two
 * <script src> tags are stripped and the files evaluated by hand, so the
 * clock is already faked by the time matchdle.js reads it. */
async function boot({ date, search = '', seed = {} }) {
  const html = file('matchdle/index.html')
    .replace(/<script src="[^"]*"><\/script>/g, '')
    .replace(/<link rel="stylesheet"[^>]*>/g, '');

  const dom = new JSDOM(html, {
    url: `https://flashcardflurry.com/matchdle/${search}`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;

  const fixed = new w.Date(`${date}T12:00:00`).getTime();
  const Real = w.Date;
  class Fixed extends Real {
    constructor(...a) { if (!a.length) super(fixed); else super(...a); }
    static now() { return fixed; }
  }
  w.Date = Fixed;

  /* jsdom has no navigator.share or clipboard; the page falls back to the
   * clipboard, so this captures exactly what a share would put there. */
  const copied = [];
  Object.defineProperty(w.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: t => { copied.push(t); return Promise.resolve(); } },
  });
  w.__copied = copied;

  w.fetch = url => Promise.resolve({
    json: () => Promise.resolve(JSON.parse(file(`matchdle/${url}`))),
  });

  for (const d of w.document.querySelectorAll('dialog')) {
    if (typeof d.showModal !== 'function') {
      d.showModal = function () { this.setAttribute('open', ''); };
      d.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
    }
  }

  for (const [k, v] of Object.entries(seed)) w.localStorage.setItem(k, v);

  w.eval(file('matchdle/prefs.js'));
  w.eval(file('matchdle/matchdle.js'));
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
  return { w, done: () => w.close() };
}

const $ = (w, id) => w.document.getElementById(id);
const shown = el => el && !el.hidden;
const noteText = w => (shown($(w, 'preview-note')) ? $(w, 'preview-note').textContent : null);
const tiles = w => [...w.document.querySelectorAll('.match-tile')];

/* Links every free tile and submits, rotating the pairing each round so the
 * "already tried" guard doesn't block the next attempt. Three wrong rounds
 * end the game, so this always reaches the result card. */
/* Drives a stack day to the end by always tapping a row that is not the
 * answer, which is what playOut does to a board: reach the result card,
 * having lost. Pass true to clear it instead. */
async function playStack(w, win = false) {
  w.MDStack.hurry();
  for (let tap = 0; tap < 40; tap++) {
    if (shown($(w, 'result'))) return;
    const between = w.document.querySelector('.md-between button');
    if (between) { between.click(); await new Promise(r => setTimeout(r, 0)); continue; }
    const answer = w.MDStack.answer();
    if (answer === null) return;
    /* A row already tried is disabled, so clicking it would spin forever. */
    const rows = [...w.document.querySelectorAll('.md-row:not([disabled])')];
    if (!rows.length) return;
    const hit = rows.find(r => (rowLabel(r) === answer) === win) || rows[0];
    hit.click();
    await new Promise(r => setTimeout(r, 0));
  }
}

async function playOut(w) {
  if (w.MDStack && w.MDStack.on()) return playStack(w);
  for (let attempt = 0; attempt < 4; attempt++) {
    if (shown($(w, 'result'))) return;
    const free = tiles(w)
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => !t.classList.contains('md-locked'));
    const lefts = free.filter(({ i }) => i % 2 === 0);
    let rights = free.filter(({ i }) => i % 2 === 1);
    const by = attempt % Math.max(1, rights.length);
    rights = rights.slice(by).concat(rights.slice(0, by));
    lefts.forEach(({ t }, n) => { if (rights[n]) { t.click(); rights[n].t.click(); } });
    if (!$(w, 'submit').disabled) $(w, 'submit').click();
  }
}

/* Flag cards render an <img>, so there is no text to match a tile by.
 * Dates are picked out of the schedule rather than written down, because the
 * schedule is regenerated whenever a deck is added and anything hardcoded
 * here goes stale the moment it is. */
const playable = e => e.deck !== 'flags';

/** The first run of `n` consecutive live days with no flag day among them. */
function playableRun(n) {
  const live = schedule.filter(e => e.date >= '2027-01-01');
  for (let i = 0; i + n <= live.length; i++) {
    const run = live.slice(i, i + n);
    if (run.every(playable)) return run.map(e => e.date);
  }
  throw new Error(`no run of ${n} playable days in the schedule`);
}

const firstPlayableDay = () =>
  schedule.find(e => e.date >= '2027-01-01' && playable(e)).date;

/* A day the badge tests can actually win. */
const BADGE_DAY = firstPlayableDay();

const dayOf = date => {
  const a = '2027-01-01'.split('-').map(Number), b = date.split('-').map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000) + 1;
};

/* Solves the board from the schedule, so a test can bank a win rather than
 * hope playOut stumbles into one. */
function winGame(w, date) {
  const entry = schedule.find(e => e.date === date);
  const un = v => String(v).replace(/\\;/g, ';');
  const tiles = () => [...w.document.querySelectorAll('.match-tile')];
  for (const pair of entry.pairs) {
    const q = tiles().find(t => t.textContent.trim() === un(pair.q));
    const a = tiles().find(t => t.textContent.trim() === un(pair.a));
    assert.ok(q && a, `${date}: no tiles for ${pair.key}`);
    q.click(); a.click();
  }
  assert.ok(!$(w, 'submit').disabled, `${date}: submit stayed disabled`);
  $(w, 'submit').click();
}

const carry = w => Object.fromEntries(
  Object.keys(w.localStorage).map(k => [k, w.localStorage.getItem(k)]));

test('before launch and without the tester link, it counts down', async () => {
  const { w, done } = await boot({ date: '2026-12-10' });
  try {
    assert.ok(shown($(w, 'soon')), 'the countdown panel is hidden');
    assert.equal(tiles(w).length, 0, 'the board was drawn before launch');
    assert.match($(w, 'soon-date').textContent, /January 1, 2027/);
    assert.match($(w, 'soon-count').textContent, /\b22 days to go\b/);
  } finally { done(); }
});

test('the tester link plays the puzzle scheduled for that day', async () => {
  const { w, done } = await boot({ date: '2026-12-10', search: '?preview' });
  try {
    assert.ok(!shown($(w, 'soon')), 'the countdown swallowed the tester link');
    assert.equal(tiles(w).length, 10);
    assert.match($(w, 'subtitle').textContent, new RegExp(deckOn('2026-12-10')));
    assert.match(noteText(w), /Preview\./);
    assert.match(noteText(w), /rehearsal and won't carry over/);
  } finally { done(); }
});

test('the tester link is remembered, so the plain link works after it', async () => {
  /* One ?preview visit, then the bare URL from the nav or a bookmark. */
  const first = await boot({ date: '2026-12-10', search: '?preview' });
  const remembered = first.w.localStorage.getItem('matchdle:preview');
  first.done();
  assert.equal(remembered, '1', '?preview did not stick');

  const { w, done } = await boot({ date: '2026-12-11', seed: { 'matchdle:preview': '1' } });
  try {
    assert.ok(!shown($(w, 'soon')), 'a remembered tester still got the countdown');
    assert.equal(tiles(w).length, 10);
    assert.match($(w, 'subtitle').textContent, new RegExp(deckOn('2026-12-11')));
  } finally { done(); }
});

test('?preview=0 puts a tester back on the countdown', async () => {
  const { w, done } = await boot({
    date: '2026-12-11', search: '?preview=0', seed: { 'matchdle:preview': '1' },
  });
  try {
    assert.ok(shown($(w, 'soon')), 'preview=0 did not turn the tester window off');
    assert.equal(tiles(w).length, 0);
    assert.equal(w.localStorage.getItem('matchdle:preview'), null, 'the flag survived preview=0');
  } finally { done(); }
});

test('a stranger with no flag still sees the countdown', async () => {
  const { w, done } = await boot({ date: '2026-12-11' });
  try {
    assert.ok(shown($(w, 'soon')));
    assert.equal(tiles(w).length, 0, 'the plain link played a puzzle for someone who never opted in');
  } finally { done(); }
});

test('the remembered flag is cleaned up once launch has passed', async () => {
  const { w, done } = await boot({ date: '2027-01-02',
    seed: { 'matchdle:preview': '1', 'matchdle:stats:preview': '{"played":9}' } });
  try {
    assert.equal(w.localStorage.getItem('matchdle:preview'), null, 'the flag outlived launch');
    assert.equal(w.localStorage.getItem('matchdle:stats:preview'), null,
      'the tester streak outlived launch');
    assert.equal(noteText(w), null, 'a live day was flagged as a preview');
    assert.equal(tiles(w).length, 10);
  } finally { done(); }
});

test('the tester link gives a different puzzle on a different day', async () => {
  /* The regression this suite exists for: ?preview used to pin to
   * schedule[0], so every tester day was puzzle #1 over again. */
  const days = ['2026-11-29', '2026-12-05', '2026-12-20'];
  const seen = [];
  for (const date of days) {
    const { w, done } = await boot({ date, search: '?preview' });
    try {
      seen.push(tiles(w).map(t => t.textContent).join('|'));
      assert.match($(w, 'subtitle').textContent, new RegExp(deckOn(date)));
    } finally { done(); }
  }
  assert.equal(new Set(seen).size, days.length, 'two tester days served the same board');
});

test('launch day is live: no preview note, and the puzzle is numbered 1', async () => {
  const { w, done } = await boot({ date: '2027-01-01' });
  try {
    assert.ok(!shown($(w, 'soon')), 'the countdown ran on launch day');
    assert.equal(noteText(w), null, 'launch day is flagged as a preview');
    await playOut(w);
    assert.ok(shown($(w, 'result')), 'the game never finished');
    assert.match($(w, 'result').textContent, /Matchdle #1\b/);
    const keys = Object.keys(w.localStorage);
    assert.ok(keys.includes('matchdle:2027-01-01'), 'the finished game was not saved');
    assert.ok(keys.includes('matchdle:stats'), 'stats were not recorded on a live day');
  } finally { done(); }
});

test('the shared text puts the turtle at the end of the title line', async () => {
  /* It faces left on every platform, so leading the line it faces away from
   * its own title. This also pins the share format itself, which is the most
   * widely seen thing Matchdle produces. */
  const { w, done } = await boot({ date: '2027-01-12' });
  try {
    await playOut(w);
    const share = [...$(w, 'result').querySelectorAll('button')]
      .find(b => b.textContent === 'Share result');
    assert.ok(share, 'no share button on the result card');
    share.click();
    await new Promise(r => setTimeout(r, 0));

    assert.equal(w.__copied.length, 1, 'share copied nothing');
    const lines = w.__copied[0].split('\n');
    /* title, deck, one row per try, url -- the grid grows with the tries used */
    assert.ok(lines.length >= 4, `share text has only ${lines.length} lines`);
    /* A win scores in passes; a loss adds how many were found. */
    assert.match(lines[0], /^Matchdle #12 {2}[0-5]\/5\u00a0in\u00a0[123]\u00a0tr(?:y|ies) \u{1F422}$/u,
      `title line is ${JSON.stringify(lines[0])}`);
    assert.ok(!lines[0].startsWith('\u{1F422}'), 'the turtle is back at the front');
    assert.ok(lines[1] && !/[\u{1F7E0}-\u{1F7EB}]/u.test(lines[1]), 'line 2 should be the deck');
    for (const row of lines.slice(2, -1)) {
      assert.match(row, /^[\u{1F7E9}\u{1F7E5}\u{1F7E6}\u{1F7E7}\u2B1C]{5}$/u,
        `grid row is ${JSON.stringify(row)}`);
    }
    assert.equal(lines[lines.length - 1], 'flashcardflurry.com/matchdle');
  } finally { done(); }
});

test('badges are earned on the best streak and survive a broken one', async () => {
  const chip = w => { const c = $(w, 'streak-chip'); return c.hidden ? null : c.textContent; };

  /* Nothing yet: the chip explains what to aim at rather than sitting empty. */
  let { w, done } = await boot({ date: BADGE_DAY });
  try {
    assert.match(chip(w), /Win 3 days in a row to earn Quick Study/);
  } finally { done(); }

  /* Three days banked, then the run breaks. The badge stays. */
  const stats = best => JSON.stringify({ played: best, wins: best, streak: 0,
    maxStreak: best, lastWonDay: 1, lastFinishedDay: 1, dist: [best, 0, 0, 0] });

  ({ w, done } = await boot({ date: BADGE_DAY, seed: { 'matchdle:stats': stats(3) } }));
  try {
    const text = chip(w);
    assert.ok(!/day streak/.test(text), `a broken streak was still advertised: ${text}`);
    assert.match(text, /Quick Study/, 'the earned badge vanished with the streak');
    assert.match(text, /Next: Sharp Eye at 7 days/);
  } finally { done(); }

  /* Close to the next one, the copy turns into a countdown. */
  ({ w, done } = await boot({ date: BADGE_DAY,
    seed: { 'matchdle:stats': JSON.stringify({ played: 5, wins: 5, streak: 5, maxStreak: 5,
      lastWonDay: dayOf(BADGE_DAY) - 1, lastFinishedDay: dayOf(BADGE_DAY) - 1, dist: [5,0,0,0] }) } }));
  try {
    assert.match(chip(w), /2 more days to Sharp Eye/);
  } finally { done(); }

  /* And the dialog lists every rung, marking what is earned and what is next. */
  ({ w, done } = await boot({ date: BADGE_DAY, seed: { 'matchdle:stats': stats(30) } }));
  try {
    $(w, 'stats-btn').click();
    const rows = [...$(w, 'stats-modal').querySelectorAll('.md-rank')];
    assert.equal(rows.length, 6, 'the badge list is not six rungs');
    assert.equal(rows.filter(r => r.classList.contains('is-earned')).length, 4,
      'a 30-day best should have earned four badges');
    const next = rows.find(r => r.classList.contains('is-next'));
    assert.match(next.textContent, /Ace/, 'the next rung after 30 days should be Ace');
    assert.match(next.textContent, /90 days/);
    assert.match(next.textContent, /UP NEXT/);
  } finally { done(); }
});

test('the practice round never shows a streak chip', async () => {
  const { w, done } = await boot({ date: BADGE_DAY, search: '?practice=1',
    seed: { 'matchdle:stats': JSON.stringify({ played: 9, wins: 9, streak: 9, maxStreak: 9,
      lastWonDay: 9, lastFinishedDay: 9, dist: [9,0,0,0] }) } });
  try {
    assert.ok($(w, 'streak-chip').hidden, 'practice advertised a streak');
  } finally { done(); }
});

test('the result card offers a brag when a badge is newly crossed', async () => {
  /* Two days banked and yesterday won, so today's win makes it three. */
  const seed = { 'matchdle:stats': JSON.stringify({ played: 2, wins: 2, streak: 2, maxStreak: 2,
    lastWonDay: dayOf(BADGE_DAY) - 1, lastFinishedDay: dayOf(BADGE_DAY) - 1, dist: [2,0,0,0] }) };
  const { w, done } = await boot({ date: BADGE_DAY, seed });
  try {
    winGame(w, BADGE_DAY);
    const card = $(w, 'result').textContent;
    assert.match(card, /New badge/, 'crossing a threshold went unmentioned');
    assert.match(card, /Quick Study/);
    const brag = [...$(w, 'result').querySelectorAll('button')]
      .find(b => b.textContent === 'Brag about it');
    assert.ok(brag, 'no brag button');
    brag.click();
    await new Promise(r => setTimeout(r, 0));
    assert.match(w.__copied[0], /Quick Study \u2014 Matchdle/u);
    assert.match(w.__copied[0], /Picking this up fast/);
  } finally { done(); }
});

test('standing above a threshold is not the same as crossing it', async () => {
  const seed = { 'matchdle:stats': JSON.stringify({ played: 40, wins: 40, streak: 40, maxStreak: 40,
    lastWonDay: dayOf(BADGE_DAY) - 1, lastFinishedDay: dayOf(BADGE_DAY) - 1, dist: [40,0,0,0] }) };
  const { w, done } = await boot({ date: BADGE_DAY, seed });
  try {
    winGame(w, BADGE_DAY);
    assert.ok(!/New badge/.test($(w, 'result').textContent),
      'a badge earned long ago was announced again');
  } finally { done(); }
});

test('the result card keeps the numbers behind a button, as Mapdle does', async () => {
  const { w, done } = await boot({ date: BADGE_DAY });
  try {
    await playOut(w);
    const card = $(w, 'result');
    assert.ok(shown(card));
    assert.equal(card.querySelector('.md-dist'), null,
      'the tries-needed chart is back on the result card');
    assert.equal(card.querySelector('.md-stat-row'), null,
      'the stats numbers are back on the result card');
    const see = [...card.querySelectorAll('button')].find(b => b.textContent === 'See stats');
    assert.ok(see, 'the result card has no See stats button');
    assert.ok(card.querySelector('.md-next-value'), 'the next-puzzle countdown went missing');

    /* and the numbers are still one tap away */
    see.click();
    const dialog = $(w, 'stats-modal');
    assert.ok(dialog.querySelector('.md-dist'), 'the stats dialog lost the chart');
    assert.ok(dialog.querySelector('.md-stat-row'), 'the stats dialog lost the numbers');
  } finally { done(); }
});

test('a tester keeps a streak, in a drawer of its own', async () => {
  const { w, done } = await boot({ date: '2026-12-11', search: '?preview' });
  try {
    await playOut(w);
    assert.ok(shown($(w, 'result')));
    assert.match($(w, 'result').textContent, /Matchdle preview/);
    assert.ok(w.localStorage.getItem('matchdle:stats:preview'),
      'a tester game recorded nothing');
    assert.equal(w.localStorage.getItem('matchdle:stats'), null,
      'a tester game touched the real stats');
  } finally { done(); }
});

test('a tester who already played gets those days counted, not lost', async () => {
  /* Finished tester days were being written all along, one key per date.
   * The streak is rebuilt from them the first time stats exist. */
  const preLaunch = schedule.filter(e => e.date < '2027-01-01').map(e => e.date);
  const [d1, d2, d3, d4] = preLaunch;
  const seed = { 'matchdle:preview': '1' };
  const won = { over: true, locked: [0, 1, 2, 3, 4], rounds: ['a'] };
  const lost = { over: true, locked: [0, 1], rounds: ['a', 'b', 'c'] };
  seed[`matchdle:preview:${d1}`] = JSON.stringify(won);
  seed[`matchdle:preview:${d2}`] = JSON.stringify(won);
  seed[`matchdle:preview:${d3}`] = JSON.stringify(lost);
  seed[`matchdle:preview:${d4}`] = JSON.stringify(won);

  const { w, done } = await boot({ date: '2026-12-20', search: '?preview', seed });
  try {
    const s = JSON.parse(w.localStorage.getItem('matchdle:stats:preview'));
    assert.equal(s.played, 4, 'played did not count the days already on disk');
    assert.equal(s.wins, 3, 'wins miscounted');
    assert.equal(s.maxStreak, 2, 'the two-day run before the loss was lost');
    assert.equal(s.streak, 1, 'the run after the loss should be 1');
    assert.deepEqual(s.dist, [3, 0, 0, 1], 'the distribution does not match what was played');
    assert.equal(w.localStorage.getItem('matchdle:stats'), null,
      'the backfill touched the real stats');
  } finally { done(); }
});

test('the backfill runs once and never doubles a day', async () => {
  const d1 = schedule[0].date;
  const seed = {
    'matchdle:preview': '1',
    [`matchdle:preview:${d1}`]: JSON.stringify({ over: true, locked: [0,1,2,3,4], rounds: ['a'] }),
    'matchdle:stats:preview': JSON.stringify({ played: 1, wins: 1, streak: 1, maxStreak: 1,
                                               lastWonDay: 1, lastFinishedDay: 1, dist: [1,0,0,0] }),
  };
  const { w, done } = await boot({ date: '2026-12-20', search: '?preview', seed });
  try {
    assert.equal(JSON.parse(w.localStorage.getItem('matchdle:stats:preview')).played, 1,
      'an existing tester record was replayed on top of itself');
  } finally { done(); }
});

test('a streak builds day over day and resets on a day missed', async () => {
  /* The mechanic the whole game turns on, and the one nobody can exercise
   * before launch: finish three days running, skip the fourth, come back. */
  let storage = {};
  const play = async date => {
    const { w, done } = await boot({ date, seed: storage });
    try {
      winGame(w, date);
      assert.ok(shown($(w, 'result')), `${date}: no result card`);
      storage = carry(w);
      return JSON.parse(w.localStorage.getItem('matchdle:stats'));
    } finally { done(); }
  };

  const [d1, d2, d3, , d5] = playableRun(5);

  const s1 = await play(d1);
  assert.deepEqual([s1.played, s1.wins, s1.streak, s1.maxStreak], [1, 1, 1, 1]);

  const s2 = await play(d2);
  assert.deepEqual([s2.played, s2.streak, s2.maxStreak], [2, 2, 2]);

  const s3 = await play(d3);
  assert.deepEqual([s3.played, s3.streak, s3.maxStreak], [3, 3, 3]);

  /* The fourth day goes unplayed. Before the next game is finished the stored
   * streak is still 3 -- it is the read that decays it, not a write. */
  const { w, done } = await boot({ date: d5, seed: storage });
  try {
    assert.equal(JSON.parse(w.localStorage.getItem('matchdle:stats')).streak, 3,
      'the stored streak was rewritten by a mere visit');
    $(w, 'stats-btn').click();
    const shownStreak = [...$(w, 'stats-modal').querySelectorAll('.md-stat')]
      .find(n => n.textContent.includes('Streak'));
    assert.match(shownStreak.textContent, /^0/, 'a missed day still showed a live streak');
  } finally { done(); }

  const s5 = await play(d5);
  assert.deepEqual([s5.played, s5.wins, s5.streak], [4, 4, 1], 'the streak did not reset');
  assert.equal(s5.maxStreak, 3, 'the best streak was lost');
  assert.deepEqual(s5.dist, [4, 0, 0, 0], 'four first-try wins were not recorded as such');
});

test('the practice round saves nothing at all and starts fresh', async () => {
  const { w, done } = await boot({ date: '2026-12-11', search: '?practice=1' });
  try {
    assert.match(noteText(w), /Practice round\./);
    assert.match(noteText(w), /Nothing here counts/);
    await playOut(w);
    assert.ok(shown($(w, 'result')));
    assert.match($(w, 'result').textContent, /Practice round/);
    assert.match($(w, 'result').textContent, /none of it was saved/);
    assert.equal($(w, 'result').querySelector('.md-next-value'), null,
      'the practice card counts down to a puzzle it has nothing to do with');
    assert.deepEqual(Object.keys(w.localStorage).filter(k => k.startsWith('matchdle')), [],
      'the practice round wrote to storage');
  } finally { done(); }
});

test('the practice round ignores a finished game left under its key', async () => {
  /* The round is a tutorial: it has to start fresh every time, even for
   * someone who played it yesterday. Nothing writes that key today, so
   * without this the read guard could be dropped and no test would notice. */
  const { w, done } = await boot({
    date: '2026-12-11',
    search: '?practice=1',
    seed: { 'matchdle:practice:2026-12-01': JSON.stringify({ over: true, locked: [0, 1, 2, 3, 4], rounds: ['x'] }) },
  });
  try {
    assert.ok(!shown($(w, 'result')), 'the practice round opened already finished');
    assert.equal(tiles(w).filter(t => t.classList.contains('md-locked')).length, 0,
      'the practice board restored locked tiles from a previous round');
  } finally { done(); }
});

test('How to Play does not reopen on the practice round it links to', async () => {
  const { w, done } = await boot({ date: '2026-12-11', search: '?practice=1' });
  try {
    assert.ok(!$(w, 'help-modal').hasAttribute('open'),
      'the help dialog opened on top of the practice board');
  } finally { done(); }
});

test('a first-time visitor on a live day does get How to Play', async () => {
  const { w, done } = await boot({ date: BADGE_DAY });
  try {
    assert.ok($(w, 'help-modal').hasAttribute('open'), 'first-timers were not shown the rules');
  } finally { done(); }
});

test('past the end of the schedule it says so instead of replaying day 1', async () => {
  const last = schedule[schedule.length - 1].date;
  const { w, done } = await boot({ date: '2029-02-02' });
  try {
    assert.equal(tiles(w).length, 0, 'it served a puzzle it does not have');
    assert.ok(shown($(w, 'soon')));
    assert.match($(w, 'soon-date').textContent, /out of puzzles/i);
    assert.match($(w, 'soon-count').textContent, new RegExp(last));
  } finally { done(); }
});

test('a tile never shows the study app\'s semicolon escape', async () => {
  /* 2027-02-10 is the Mandarin day carrying 'bù (不\;  ...)'. */
  const date = schedule.find(e => e.pairs.some(p => p.a.includes('\\;')))?.date;
  assert.ok(date, 'no escaped card in the schedule to test against');
  const { w, done } = await boot({ date, search: '?preview' });
  try {
    const text = tiles(w).map(t => t.textContent).join(' ');
    assert.ok(text.includes(';'), 'the semicolon vanished along with the backslash');
    assert.ok(!text.includes('\\'), `a backslash reached a tile: ${text}`);
  } finally { done(); }
});

/* ---- Moving stats between devices, as a file ----
 *
 * The transfer lives inside the page's IIFE and is reached through
 * window.MDTransfer. Mapdle's equivalent is covered by
 * scripts/check-transfer.mts in Geography Gym; these mirror it.
 */
const LIVE = playableRun(1)[0];

const SAMPLE = { played: 9, wins: 8, streak: 4, maxStreak: 6,
                 lastWonDay: 9, lastFinishedDay: 9, dist: [3, 3, 2, 1] };

async function transfer(date = LIVE, search = '') {
  const { w, done } = await boot({ date, search });
  /* Objects built inside jsdom carry that window's prototypes, so strict
   * deepEqual sees two unrelated realms. Compare the values, not the realm. */
  const plain = v => JSON.parse(JSON.stringify(v));
  return { T: w.MDTransfer, w, plain, done };
}

test('a saved file reads back as exactly the stats that went in', async () => {
  const { T, plain, done } = await transfer();
  try {
    const text = T.statsFileJSON(SAMPLE, 'live');
    const back = T.parseStatsFile(text);
    assert.ok(back, 'our own file was rejected');
    assert.deepEqual(plain(back.stats), SAMPLE);
    assert.equal(back.drawer, 'live');
    /* Readable by a human who opens it, not a wall of base64. */
    assert.match(text, /"app": "matchdle"/);
    assert.match(text, /\n/);
  } finally { done(); }
});

test('the file is named for the app and the day it was saved', async () => {
  const { T, done } = await transfer();
  try {
    assert.equal(T.statsFilename(new Date('2027-03-04T12:00:00Z')),
                 'Matchdle-Stats-2027-03-04.json');
  } finally { done(); }
});

test('a bare stats object is accepted, since people paste the inner part', async () => {
  const { T, plain, done } = await transfer();
  try {
    const back = T.parseStatsFile(JSON.stringify(SAMPLE));
    assert.ok(back);
    assert.deepEqual(plain(back.stats), SAMPLE);
    assert.equal(back.drawer, 'live', 'an unlabeled file should not claim preview');
  } finally { done(); }
});

test('nonsense and impossible files are refused rather than half-trusted', async () => {
  const { T, done } = await transfer();
  try {
    const bad = {
      'not json': 'hello',
      'empty': '',
      'an array': '[1,2,3]',
      'null': 'null',
      "another app's file": JSON.stringify({ app: 'mapdle', version: 1, stats: SAMPLE }),
      'a future version': JSON.stringify({ app: 'matchdle', version: 99, stats: SAMPLE }),
      'no distribution': JSON.stringify({ ...SAMPLE, dist: undefined }),
      "Mapdle's five slots": JSON.stringify({ ...SAMPLE, dist: [1, 1, 1, 1, 1] }),
      'a negative count': JSON.stringify({ ...SAMPLE, played: -1 }),
      'text where a number goes': JSON.stringify({ ...SAMPLE, streak: 'lots' }),
      'more wins than games': JSON.stringify({ ...SAMPLE, wins: 99 }),
      'a streak longer than the best': JSON.stringify({ ...SAMPLE, streak: 99 }),
      'a win after the last game played': JSON.stringify({ ...SAMPLE, lastWonDay: 99 }),
      'a distribution bigger than the games': JSON.stringify({ ...SAMPLE, dist: [99, 0, 0, 0] }),
    };
    for (const [why, text] of Object.entries(bad)) {
      assert.equal(T.parseStatsFile(text), null, `accepted ${why}`);
    }
  } finally { done(); }
});

/* Hands the file input a file and lets the change handler run, which is the
 * only way to exercise the drawer guard -- the rule that matters most here. */
async function pickFile(w, text) {
  const input = $(w, 'move-file');
  const file = { name: 'Matchdle-Stats.json', text: () => Promise.resolve(text) };
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new w.Event('change'));
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
  return $(w, 'move-note').textContent;
}

test('a preview file will not load into the live game', async () => {
  /* The rehearsal must not become a head start on day one. */
  const { T, w, done } = await transfer(LIVE);
  try {
    const said = await pickFile(w, T.statsFileJSON(SAMPLE, 'preview'));
    assert.match(said, /rehearsal/i, `it said: ${said}`);
    assert.ok(!$(w, 'import-modal').open, 'it offered to import a preview file');
    assert.equal(w.localStorage.getItem('matchdle:stats'), null, 'it wrote them anyway');
  } finally { done(); }
});

test('a live file will not load into the preview either', async () => {
  const { T, w, done } = await transfer(schedule[0].date, '?preview');
  try {
    const said = await pickFile(w, T.statsFileJSON(SAMPLE, 'live'));
    assert.match(said, /live game/i, `it said: ${said}`);
    assert.ok(!$(w, 'import-modal').open);
  } finally { done(); }
});

test('a file from the same drawer is offered, not refused', async () => {
  const { T, w, done } = await transfer(LIVE);
  try {
    const said = await pickFile(w, T.statsFileJSON(SAMPLE, 'live'));
    assert.equal(said, '', `it complained: ${said}`);
    assert.ok($(w, 'import-modal').open, 'it never asked');
    /* Asking is not doing: nothing is written until the player says yes. */
    assert.equal(w.localStorage.getItem('matchdle:stats'), null);
    $(w, 'import-yes').click();
    assert.equal(JSON.parse(w.localStorage.getItem('matchdle:stats')).maxStreak, 6);
  } finally { done(); }
});

test('a junk file says so and changes nothing', async () => {
  const { w, done } = await transfer(LIVE);
  try {
    const said = await pickFile(w, 'hello');
    assert.match(said, /doesn't look like/i, `it said: ${said}`);
    assert.ok(!$(w, 'import-modal').open);
    assert.equal(w.localStorage.getItem('matchdle:stats'), null);
  } finally { done(); }
});

test('what the player saves carries the drawer they are playing in', async () => {
  const { T, done } = await transfer(schedule[0].date, '?preview');
  try {
    assert.equal(JSON.parse(T.statsFileJSON(SAMPLE, 'preview')).drawer, 'preview');
    assert.equal(JSON.parse(T.statsFileJSON(SAMPLE, 'live')).drawer, 'live');
  } finally { done(); }
});

test('the settings panel offers a file, not a link', async () => {
  const { w, done } = await transfer();
  try {
    assert.ok($(w, 'move-save'), 'no save button');
    assert.ok($(w, 'move-load'), 'no load button');
    assert.equal($(w, 'move-file').type, 'file');
    assert.equal($(w, 'move-link'), null, 'the old share link is still there');
    assert.match(w.document.body.textContent, /Nothing is uploaded anywhere/);
  } finally { done(); }
});

test('the fun fact comes before anything you can press', async () => {
  /* It used to be appended last, under Share result, the colorblind toggle
   * and the countdown, and testers reported never seeing it. Mapdle puts its
   * fact directly under the answer; position is the whole fix, so position is
   * what this pins. */
  const { w, done } = await boot({ date: LIVE });
  try {
    await playOut(w);
    const kids = [...$(w, 'result').children];
    const fact = kids.findIndex(n => n.classList.contains('md-funfact'));
    assert.ok(fact >= 0, 'the result card has no fun fact at all');

    const pressable = kids.findIndex(n =>
      n.tagName === 'BUTTON' || n.tagName === 'A' || n.querySelector('button, a'));
    assert.ok(pressable === -1 || fact < pressable,
      'the fun fact sits below something tappable, which is where it got missed');
  } finally { done(); }
});

test('the new-badge block does not dress up as the fun fact', async () => {
  /* Both use .md-fact. Only the fact gets the tint, so two boxes competing
   * for the same attention never appear. */
  const html = file('matchdle/index.html');
  assert.match(html, /\.md-funfact \{[^}]*background:/,
    'the fun fact lost its own styling');
  const js = file('matchdle/matchdle.js');
  const badge = js.slice(js.indexOf('const gained ='), js.indexOf('const actions ='));
  assert.ok(!badge.includes('md-funfact'), 'the badge block borrowed the fact styling');
});

/* ---- Stack rounds ----
 *
 * A second way to play the same five cards: one at a time, six rows, tap to
 * commit. The thing worth pinning hardest is that it keeps the board's
 * bookkeeping -- a pass is a try -- so a stack day lands in the same stats
 * and the same share grid as any other day.
 */
const STACK_DATE = schedule.find(e => e.play === 'stack')?.date;
/* The practice round always plays this fixed day, whatever today is. */
const PRACTICE_SOURCE = schedule.find(e => e.date === '2026-12-01')?.date;

async function stackBoot(extra = {}) {
  assert.ok(STACK_DATE, 'no stack day in the schedule to test against');
  const { w, done } = await boot({ date: STACK_DATE, search: '?preview', ...extra });
  w.MDStack.hurry();
  return { w, done };
}

/* A row already tried carries an "Already tried" note inside the button, so
 * read the row's own text rather than everything under it. */
const rowLabel = r => [...r.childNodes]
  .filter(n => !(n.classList && n.classList.contains('md-row-note')))
  .map(n => n.textContent).join('');
const rowTexts = w => [...w.document.querySelectorAll('.md-row')].map(rowLabel);

async function tap(w, text) {
  [...w.document.querySelectorAll('.md-row')].find(r => rowLabel(r) === text).click();
  await new Promise(r => setTimeout(r, 0));
}

test('a stack day deals one card and six rows, not a board', async () => {
  const { w, done } = await stackBoot();
  try {
    assert.equal(w.document.querySelectorAll('.md-pile-front').length, 1);
    assert.equal(rowTexts(w).length, 6, 'a stack round should open with six rows');
    assert.ok($(w, 'board').hidden, 'the matching board is still there');
    assert.ok($(w, 'actions').hidden, 'Clear and Submit are still there');
    assert.match($(w, 'stack').textContent, /Card 1 of 5/);
  } finally { done(); }
});

test('every card is dealt its own six rows, with its answer among them', async () => {
  /* The rows are redrawn rather than refilled. A persistent pool meant every
   * arriving row was a decoy, which is a perfect elimination rule: a
   * simulation put the chance a newly arrived row was the answer at 0.0%. */
  const { w, done } = await stackBoot();
  try {
    const entry = schedule.find(e => e.date === STACK_DATE);
    const bank = new Set(entry.decoys.concat(
      entry.pairs.map(p => (entry.reversed ? p.key : p.a))));
    for (let card = 0; card < 5; card++) {
      const rows = rowTexts(w);
      const answer = w.MDStack.answer();
      assert.equal(rows.length, 6, `card ${card + 1} was not dealt six rows`);
      assert.equal(new Set(rows).size, 6, `card ${card + 1} repeated a row`);
      assert.ok(rows.includes(answer), `card ${card + 1} does not show its own answer`);
      for (const t of rows) assert.ok(bank.has(t), `${t} is not from the day's deck`);
      await tap(w, answer);
    }
  } finally { done(); }
});

test("the wrong five are decoys, never another card's answer", async () => {
  /* Another card's answer would be a correct-looking row scored wrong, and
   * there is no reason to borrow one when the bank is twelve deep. */
  const { w, done } = await stackBoot();
  try {
    const entry = schedule.find(e => e.date === STACK_DATE);
    const answers = new Set(entry.pairs.map(p => (entry.reversed ? p.key : p.a)));
    for (let card = 0; card < 5; card++) {
      const answer = w.MDStack.answer();
      for (const t of rowTexts(w)) {
        if (t === answer) continue;
        assert.ok(!answers.has(t), `${t} is another card's answer, offered as a wrong row`);
      }
      await tap(w, answer);
    }
  } finally { done(); }
});

test('a wrong answer costs the card and the card alone', async () => {
  const { w, done } = await stackBoot();
  try {
    const answer = w.MDStack.answer();
    await tap(w, rowTexts(w).find(t => t !== answer));
    assert.equal(rowTexts(w).length, 6, 'the next card was not dealt six rows');
    assert.match($(w, 'stack').textContent, /Card 2 of 5/, 'it did not move on');
    assert.equal(w.document.querySelectorAll('.md-review-row').length, 0, 'it ended the game');
  } finally { done(); }
});

test('redrawing the page does not re-roll the rows', async () => {
  /* The deal happens once per card, not once per render, so the beat between
   * passes -- or anything else that repaints -- cannot hand out a new six. */
  const { w, done } = await stackBoot();
  try {
    const answer = w.MDStack.answer();
    await tap(w, rowTexts(w).find(t => t !== answer));   // miss the first card
    for (let n = 0; n < 4; n++) await tap(w, w.MDStack.answer());
    const beforeBeat = w.MDStack.answer();
    const beat = w.document.querySelector('.md-between button');
    assert.ok(beat, 'no beat before the retry');
    beat.click();
    await new Promise(r => setTimeout(r, 0));
    const rows = rowTexts(w);
    assert.equal(rows.length, 6);
    assert.ok(rows.includes(beforeBeat), 'the retry was dealt without its own answer');
  } finally { done(); }
});

test('clearing all five on the first pass scores 1 of 3', async () => {
  const { w, done } = await stackBoot();
  try {
    for (let n = 0; n < 5; n++) await tap(w, w.MDStack.answer());
    assert.ok(shown($(w, 'result')));
    assert.match($(w, 'result').textContent, /5\/5\u00a0in\u00a01\u00a0try/);
    assert.doesNotMatch($(w, 'result').textContent, /[0-4]\/5/, 'that was a win');
  } finally { done(); }
});

test('the ones you got wrong come back, and finishing them scores 2 of 3', async () => {
  const { w, done } = await stackBoot();
  try {
    const first = w.MDStack.answer();
    await tap(w, rowTexts(w).find(t => t !== first));   // miss the first card
    for (let n = 0; n < 4; n++) await tap(w, w.MDStack.answer());
    assert.ok(!shown($(w, 'result')), 'it ended the game instead of replaying the miss');
    /* The beat comes before the retry, and waits to be tapped through. */
    assert.match($(w, 'stack').textContent, /go back to the ones you missed/i);
    assert.match($(w, 'stack').textContent, /One to go/);
    assert.equal(w.document.querySelectorAll('.md-row').length, 0, 'it dealt a card over the beat');
    w.document.querySelector('.md-between button').click();
    await new Promise(r => setTimeout(r, 0));
    assert.match($(w, 'stack').textContent, /Card 1 of 1/);
    await tap(w, w.MDStack.answer());
    assert.ok(shown($(w, 'result')));
    assert.match($(w, 'result').textContent, /5\/5\u00a0in\u00a02\u00a0tries/);
  } finally { done(); }
});

test('three passes of misses ends it, and the review shows them red', async () => {
  const { w, done } = await stackBoot();
  try {
    await playStack(w);
    assert.ok(shown($(w, 'result')));
    assert.match($(w, 'result').textContent, /[0-4]\/5\u00a0in\u00a03\u00a0tries/);
    const rows = [...w.document.querySelectorAll('.md-review-row')];
    assert.equal(rows.length, 5, 'the review should list every pair');
    assert.ok(rows.some(r => r.classList.contains('is-wrong')), 'nothing was marked wrong');
  } finally { done(); }
});

test('the review puts each question beside its own answer', async () => {
  const { w, done } = await stackBoot();
  try {
    for (let n = 0; n < 5; n++) await tap(w, w.MDStack.answer());
    const entry = schedule.find(e => e.date === STACK_DATE);
    const rows = [...w.document.querySelectorAll('.md-review-row')];
    assert.equal(rows.length, 5);
    for (const r of rows) {
      const q = r.querySelector('.md-review-q').textContent;
      const a = r.querySelector('.md-review-a').textContent;
      const pair = entry.pairs.find(p => (entry.reversed ? p.a : p.q) === q);
      assert.ok(pair, `the review shows a question the puzzle does not have: ${q}`);
      assert.equal(a, entry.reversed ? pair.key : pair.a, `${q} is shown against the wrong answer`);
    }
  } finally { done(); }
});

test('a stack day shares exactly like a board day', async () => {
  /* Same grid, same score line, same host -- so the two kinds of day sit in
   * one distribution and one streak without anything special. */
  const { w, done } = await stackBoot();
  try {
    for (let n = 0; n < 5; n++) await tap(w, w.MDStack.answer());
    $(w, 'result').querySelector('button').click();
    await new Promise(r => setTimeout(r, 0));
    const text = w.__copied.join('\n');
    assert.match(text, /Matchdle preview {2}5\/5\u00a0in\u00a01\u00a0try \u{1F422}/u);
    assert.match(text, /flashcardflurry\.com\/matchdle/);
    assert.equal(text.split('\n').filter(l => /[\u{1F7E9}\u{1F7E7}\u{1F7E6}]/u.test(l)).length, 1,
      'one pass should be one grid row');
  } finally { done(); }
});

test('a finished stack day comes back as its review, not as a fresh deal', async () => {
  const { w, done } = await stackBoot();
  let seed;
  try {
    for (let n = 0; n < 5; n++) await tap(w, w.MDStack.answer());
    seed = { ...w.localStorage };
  } finally { done(); }

  const again = await boot({ date: STACK_DATE, search: '?preview', seed });
  try {
    assert.equal(again.w.document.querySelectorAll('.md-review-row').length, 5);
    assert.equal(again.w.document.querySelectorAll('.md-row').length, 0, 'it dealt the cards again');
    assert.match($(again.w, 'result').textContent, /5\/5\u00a0in\u00a01\u00a0try/);
  } finally { again.done(); }
});

test('a beat after each pass but the last, and the last one says so', async () => {
  /* Two beats doing different jobs. The first counts what is left, because
   * the player may not know. The second says this is the final go, and sends
   * the turtle in with it -- by then the count matters less than the
   * finality. Neither clears itself; both wait for a tap. */
  const { w, done } = await stackBoot();
  try {
    const miss = async () => {
      const right = w.MDStack.answer();
      /* Skip rows already spent on this card: they are disabled now. */
      const live = [...w.document.querySelectorAll('.md-row:not([disabled])')];
      await tap(w, live.map(rowLabel).find(t => t !== right));
    };
    const beat = () => {
      const b = w.document.querySelector('.md-between');
      return b && {
        title: b.querySelector('.md-between-title').textContent,
        sub: b.querySelector('.md-between-sub').textContent,
        turtle: !!b.querySelector('.md-turtle svg'),
      };
    };

    for (let n = 0; n < 5; n++) await miss();          // pass one, all wrong
    const first = beat();
    assert.ok(first, 'no beat after the first pass');
    assert.match(first.sub, /to go\./, 'the first beat counts what is left');
    assert.equal(first.turtle, false, 'the first beat is plain text');
    w.document.querySelector('.md-between button').click();
    await new Promise(r => setTimeout(r, 0));

    for (let n = 0; n < 5; n++) await miss();          // pass two, all wrong
    const second = beat();
    assert.ok(second, 'no beat before the last pass');
    assert.match(second.title, /Slow and steady/, 'the last pass is not announced as the last');
    assert.match(second.sub, /One more try for the ones you missed/);
    assert.equal(second.turtle, true, 'the turtle sees the player into the last pass');
    assert.doesNotMatch($(w, 'stack').textContent, /Card 1 of/,
      'it dealt the last pass without waiting for a tap');
  } finally { done(); }
});

test('a reversed day heads its fun fact with the card the player met', async () => {
  /* Reversed, the question is never on screen. Heading the fact with it asks
   * something that was never asked and answers it in the same breath. */
  const entry = schedule.find(e => e.play === 'stack' && e.reversed);
  assert.ok(entry, 'no reversed stack day to test against');
  const { w, done } = await boot({ date: entry.date, search: '?preview' });
  try {
    w.MDStack.hurry();
    await playStack(w);                       // lose, so the fact is about a miss
    const subject = $(w, 'result').querySelector('.md-fact-subject');
    assert.ok(subject, 'no fun fact on the result card');
    const terms = entry.pairs.map(p => p.key);
    assert.ok(terms.includes(subject.textContent),
      `the fact is headed "${subject.textContent}", which is not a card the player saw`);
  } finally { done(); }
});

/* ---- Anonymous counts ----
 * The page runs without the analytics script in these tests, which is the
 * point: nothing here may depend on it existing.
 */
function events(w) {
  const seen = [];
  w.umami = { track: (name, data) => seen.push({ name, data }) };
  return seen;
}

test('the game runs normally with analytics missing, blocked or throwing', async () => {
  const { w, done } = await boot({ date: LIVE });
  try {
    w.umami = { track() { throw new Error('blocked'); } };
    await playOut(w);
    assert.ok(shown($(w, 'result')), 'a throwing tracker stopped the game finishing');
  } finally { done(); }
});

test('a finished game is counted once, with the deck and the mode', async () => {
  const { w, done } = await boot({ date: LIVE });
  try {
    const seen = events(w);
    await playOut(w);
    const games = seen.filter(e => e.name === 'game_won' || e.name === 'game_lost');
    assert.equal(games.length, 1, `expected one game event, got ${games.map(e => e.name).join()}`);
    assert.equal(games[0].data.mode, 'board');
    assert.equal(games[0].data.phase, 'live');
    assert.ok(games[0].data.deck, 'no deck on the game event');
  } finally { done(); }
});

test('a stack day reports itself as a stack', async () => {
  const { w, done } = await stackBoot();
  try {
    const seen = events(w);
    await playStack(w);
    const game = seen.find(e => e.name === 'game_won' || e.name === 'game_lost');
    assert.ok(game, 'a stack day sent no game event');
    assert.equal(game.data.mode, 'stack');
  } finally { done(); }
});

test('the practice round is counted as a visit but never as a result', async () => {
  /* Mapdle silences every event on a practice round. Here only results are
   * silenced, so "someone opened the practice round" still arrives. */
  const { w, done } = await boot({ date: PRACTICE_SOURCE, search: '?practice=1' });
  try {
    const seen = events(w);
    await playOut(w);
    assert.equal(seen.filter(e => /^game_|^badge_/.test(e.name)).length, 0,
      'a practice round polluted the results');
  } finally { done(); }
});

test('opening How to Play says whether it was chosen or automatic', async () => {
  const { w, done } = await boot({ date: LIVE });
  try {
    const seen = events(w);
    $(w, 'help-btn').click();
    const opened = seen.filter(e => e.name === 'help_opened');
    assert.equal(opened.length, 1);
    assert.equal(opened[0].data.from, 'button');
  } finally { done(); }
});

test('How to Play leads with the rules of the day being played', async () => {
  /* The dialog opens by itself on a first visit, so on a stack day a new
   * player was reading three numbered steps about a board they did not have. */
  const board = await boot({ date: LIVE });
  try {
    assert.ok(!$(board.w, 'help-board').hidden, 'a board day hid the board rules');
    assert.ok($(board.w, 'help-stack').hidden, 'a board day showed the stack rules');
    assert.match($(board.w, 'help-other').textContent, /stack/i,
      'a board day does not mention that stack days exist');
  } finally { board.done(); }

  const stack = await stackBoot();
  try {
    assert.ok($(stack.w, 'help-board').hidden, 'a stack day showed the board rules');
    assert.ok(!$(stack.w, 'help-stack').hidden, 'a stack day hid the stack rules');
    assert.match($(stack.w, 'help-stack').textContent, /no undo|counts straight away/i);
    assert.match($(stack.w, 'help-other').textContent, /matching board/i,
      'a stack day does not mention that board days exist');
  } finally { stack.done(); }
});

test('the countdown still explains the ordinary game', async () => {
  /* Before launch there is no puzzle to ask, and the board is the common case. */
  const { w, done } = await boot({ date: '2026-12-20' });
  try {
    assert.ok(!$(w, 'help-board').hidden);
    assert.ok($(w, 'help-stack').hidden);
  } finally { done(); }
});

test('a row you already got wrong comes back marked, and cannot be spent again', async () => {
  /* The board refuses a combination already submitted. The stack had no
   * equivalent: on the next pass you could tap the same wrong row and lose
   * the card again, which rewards memory rather than knowledge. */
  const { w, done } = await stackBoot();
  try {
    const answer = w.MDStack.answer();
    const wrong = rowTexts(w).find(t => t !== answer);
    await tap(w, wrong);                                  // miss the first card
    for (let n = 0; n < 4; n++) await tap(w, w.MDStack.answer());
    w.document.querySelector('.md-between button').click();
    await new Promise(r => setTimeout(r, 0));

    const rows = [...w.document.querySelectorAll('.md-row')];
    assert.equal(rows.length, 6, 'the retry was not dealt six rows');
    const marked = rows.filter(r => r.classList.contains('is-tried'));
    assert.equal(marked.length, 1, 'the row already tried is not marked');
    assert.equal(rowLabel(marked[0]), wrong);
    assert.ok(marked[0].disabled, 'the row already tried can be spent again');

    /* And it never masks the answer. */
    assert.ok(!marked.some(r => rowLabel(r) === w.MDStack.answer()),
      'the answer was marked as already tried');
  } finally { done(); }
});

test('two wrong rows on one card are both marked on the third pass', async () => {
  const { w, done } = await stackBoot();
  try {
    const seen = [];
    for (let pass = 0; pass < 2; pass++) {
      const answer = w.MDStack.answer();
      const pick = rowTexts(w).find(t => t !== answer && !seen.includes(t));
      seen.push(pick);
      await tap(w, pick);
      const left = w.MDStack.on() ? 4 - pass * 4 : 0;
      for (let n = 0; n < (pass === 0 ? 4 : 0); n++) await tap(w, w.MDStack.answer());
      const beat = w.document.querySelector('.md-between button');
      if (beat) { beat.click(); await new Promise(r => setTimeout(r, 0)); }
    }
    const marked = [...w.document.querySelectorAll('.md-row.is-tried')];
    assert.equal(marked.length, 2, `expected both wrong rows marked, got ${marked.length}`);
    assert.equal(rowTexts(w).length, 6, 'the rows no longer add up to six');
  } finally { done(); }
});

/* Where the turtle appears is a design decision, not decoration: welcoming
 * in How to play, steady before the last pass, cheering a win. Nowhere else
 * -- in particular not over a loss, which would make the game's only
 * character someone who turns up to watch you fail. */

test('the turtle cheers a win and stays out of a loss', async () => {
  let r = await stackBoot();
  try {
    await playStack(r.w, true);
    assert.ok(shown($(r.w, 'result')), 'expected to reach the result card');
    assert.ok($(r.w, 'result').querySelector('.md-turtle svg'), 'a win should show the turtle');
  } finally { r.done(); }

  r = await stackBoot();
  try {
    await playStack(r.w, false);
    assert.ok(shown($(r.w, 'result')), 'expected to reach the result card');
    assert.equal($(r.w, 'result').querySelector('.md-turtle'), null,
      'a loss should not -- the turtle is not there to gloat');
  } finally { r.done(); }
});

test('How to play carries the turtle, and only one of him', async () => {
  const { w, done } = await stackBoot();
  try {
    const art = $(w, 'help-turtle');
    assert.ok(art && art.querySelector('svg'), 'the help panel should carry the welcoming turtle');
    $(w, 'help-btn').click();
    $(w, 'help-btn').click();
    assert.equal(art.querySelectorAll('svg').length, 1, 'reopening help should not stack turtles');
  } finally { done(); }
});

test('two turtles on one page do not share a gradient id', async () => {
  /* The result card and the help panel can be on screen together, and a
   * shared id would have the second turtle painting with the first's fill. */
  const { w, done } = await stackBoot();
  try {
    await playStack(w, true);
    $(w, 'help-btn').click();
    const ids = [...w.document.querySelectorAll('.md-turtle linearGradient')].map(g => g.id);
    assert.ok(ids.length >= 2, 'expected a turtle on the result card and one in help');
    assert.equal(new Set(ids).size, ids.length, 'gradient ids must be unique per turtle');
  } finally { done(); }
});

test('no deck heads its fun fact with a question', async () => {
  /* Eight of the decks write their question side as a literal question, and
   * the heading used to be that question verbatim: "Where were the Toltec
   * centered?" above a fact that never says where. One day per deck, reading
   * the heading the page actually renders rather than recomputing the rule
   * here -- recomputing it would pass with the rule deleted. */
  const firstDay = new Map();
  for (const e of schedule) if (!firstDay.has(e.deckLabel)) firstDay.set(e.deckLabel, e.date);
  assert.ok(firstDay.size >= 18, `expected every deck to come round; saw ${firstDay.size}`);

  let seen = 0;
  for (const [deck, date] of firstDay) {
    const { w, done } = await boot({ date, search: '?preview' });
    try {
      await playOut(w);
      const head = w.document.querySelector('.md-fact-subject');
      if (!head) continue;
      seen++;
      assert.doesNotMatch(head.textContent, /\?\s*$/,
        `${deck} (${date}) headed its fun fact with a question: "${head.textContent}"`);
    } finally { done(); }
  }
  assert.ok(seen >= 12, `only ${seen} of ${firstDay.size} decks showed a fact to check`);
});

const BOARD_DAY = schedule.find(e => e.date >= '2026-12-20' && e.play !== 'stack').date;

/* A loss says how close it came. A bare X read the same whether you had four
 * of the five or none, and in three weeks of preview every loss landed on
 * three or four -- so the one number people saw was the one that told them
 * nothing.
 *
 * playOut cannot be used here: it rotates the pairing, and a rotation of
 * zero is the correct pairing, so on some days it wins. These two lose on
 * purpose, and at a chosen number so the count can be checked rather than
 * just matched. */

async function loseBoard(w) {
  /* A non-zero cyclic shift of the right-hand tiles breaks the pairing the
   * day happens to be laid out in, which is enough to lose; it is not a true
   * derangement, so one link can still land and the count is not fixed. */
  for (let attempt = 0; attempt < 3; attempt++) {
    if (shown($(w, 'result'))) return;
    const free = tiles(w).map((t, i) => ({ t, i })).filter(({ t }) => !t.classList.contains('md-locked'));
    const lefts = free.filter(({ i }) => i % 2 === 0);
    const rights = free.filter(({ i }) => i % 2 === 1);
    const by = 1 + (attempt % Math.max(1, rights.length - 1));
    const turned = rights.slice(by).concat(rights.slice(0, by));
    lefts.forEach(({ t }, n) => { if (turned[n]) { t.click(); turned[n].t.click(); } });
    if (!$(w, 'submit').disabled) $(w, 'submit').click();
    await new Promise(r => setTimeout(r, 0));
  }
}

/* Clears the first `keep` cards of the opening pass and misses the rest, then
 * misses everything on the passes after, so the game ends on exactly `keep`. */
async function loseStackWith(w, keep) {
  w.MDStack.hurry();
  let dealt = 0;
  for (let tap = 0; tap < 40; tap++) {
    if (shown($(w, 'result'))) return;
    const between = w.document.querySelector('.md-between button');
    if (between) { between.click(); await new Promise(r => setTimeout(r, 0)); continue; }
    const answer = w.MDStack.answer();
    if (answer === null) return;
    const want = dealt < keep;
    dealt++;
    const rows = [...w.document.querySelectorAll('.md-row:not([disabled])')];
    const hit = rows.find(r => (rowLabel(r) === answer) === want) || rows[0];
    hit.click();
    await new Promise(r => setTimeout(r, 0));
  }
}

test('a loss says how many were found', async () => {
  const { w, done } = await boot({ date: BOARD_DAY, search: '?preview' });
  try {
    await loseBoard(w);
    assert.ok(shown($(w, 'result')), 'expected to reach the result card');
    const card = $(w, 'result').textContent;
    /* The spaces in the score are non-breaking, deliberately -- see scoreText. */
    assert.match(card, /[0-3]\/5\u00a0in\u00a03\u00a0tries/, `a loss should say how many were found: ${card.slice(0, 140)}`);
    const found = /([0-3])\/5\u00a0in\u00a03\u00a0tries/.exec(card)[1];

    /* And the share carries it too -- one helper feeds both, and this is what
     * holds them together if that ever stops being true. */
    [...w.document.querySelectorAll('button')].find(b => b.textContent === 'Share result').click();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(w.__copied.length, 1, 'share copied nothing');
    assert.match(w.__copied[0].split('\n')[0], new RegExp(`${found}/5\u00a0in\u00a03\u00a0tries`),
      `share title is ${JSON.stringify(w.__copied[0].split('\n')[0])}`);
    /* Four of five cannot happen on a board: match four pairs and the last
     * two tiles are forced. Only a stack round can end there. */
    assert.doesNotMatch(card, /[45]\/5\u00a0in\u00a03\u00a0tries/, 'a board loss cannot have found four');
  } finally { done(); }
});

test('a win is still counted in passes, not answers', async () => {
  /* Wins spread across one, two and three; counting answers instead would
   * put every winner on the same number. */
  const { w, done } = await boot({ date: BOARD_DAY, search: '?preview' });
  try {
    await playOut(w);
    const card = $(w, 'result').textContent;
    if (/Oops/.test(card)) return;          // playOut lost today; the test above covers that
    assert.match(card, /5\/5\u00a0in\u00a0[123]\u00a0tr(?:y|ies)/, `a win should read five of five: ${card.slice(0, 140)}`);
    assert.doesNotMatch(card, /[0-4]\/5/, 'a win should not show a partial count');
  } finally { done(); }
});

test('the found count agrees with the last row of the share grid', async () => {
  /* The score counts state.locked; the grid maps state.rounds. The same
   * number by two routes, so this fails if either drifts. */
  const { w, done } = await stackBoot();
  try {
    await loseStackWith(w, 3);
    assert.ok(shown($(w, 'result')), 'expected to reach the result card');
    const card = $(w, 'result').textContent;
    assert.match(card, /3\/5\u00a0in\u00a03\u00a0tries/, `expected three of five: ${card.slice(0, 140)}`);
    const rows = $(w, 'result').querySelector('.md-grid').textContent.trim().split('\n');
    const greens = [...rows[rows.length - 1]].filter(c => c === '\u{1F7E9}').length;
    assert.equal(greens, 3, 'the score and the last grid row disagree on how many were found');
  } finally { done(); }
});
