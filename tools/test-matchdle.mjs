/* Matchdle page behaviour.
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
function playOut(w) {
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
    assert.match(noteText(w), /streak and stats aren't saved/);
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
  const { w, done } = await boot({ date: '2027-01-02', seed: { 'matchdle:preview': '1' } });
  try {
    assert.equal(w.localStorage.getItem('matchdle:preview'), null, 'the flag outlived launch');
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
    playOut(w);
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
    playOut(w);
    const share = [...$(w, 'result').querySelectorAll('button')]
      .find(b => b.textContent === 'Share result');
    assert.ok(share, 'no share button on the result card');
    share.click();
    await new Promise(r => setTimeout(r, 0));

    assert.equal(w.__copied.length, 1, 'share copied nothing');
    const lines = w.__copied[0].split('\n');
    /* title, deck, one row per try, url -- the grid grows with the tries used */
    assert.ok(lines.length >= 4, `share text has only ${lines.length} lines`);
    assert.match(lines[0], /^Matchdle #12 {2}[0-3X]\/3 \u{1F422}$/u,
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

test('the result card keeps the numbers behind a button, as Mapdle does', async () => {
  const { w, done } = await boot({ date: '2027-03-04' });
  try {
    playOut(w);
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

test('a tester finishing a puzzle leaves no stats behind', async () => {
  const { w, done } = await boot({ date: '2026-12-11', search: '?preview' });
  try {
    playOut(w);
    assert.ok(shown($(w, 'result')));
    assert.match($(w, 'result').textContent, /Matchdle preview/);
    assert.ok(!Object.keys(w.localStorage).includes('matchdle:stats'),
      'a preview game wrote stats');
  } finally { done(); }
});

test('the practice round saves nothing at all and starts fresh', async () => {
  const { w, done } = await boot({ date: '2026-12-11', search: '?practice=1' });
  try {
    assert.match(noteText(w), /Practice round\./);
    assert.match(noteText(w), /Nothing here counts/);
    playOut(w);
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
  const { w, done } = await boot({ date: '2027-03-04' });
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
