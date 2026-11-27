'use strict';
/* Matchdle — a daily matching-pairs puzzle.
 *
 * Five pairs, three tries. Correct pairs lock and gray out; wrong ones come
 * back. The puzzle is the same for everyone and comes from the precomputed
 * schedule, so nothing here decides difficulty -- that was settled at build
 * time by tools/build-schedule.mjs.
 *
 * Deliberately a separate page from app.js: study mode is live and working,
 * and Matchdle's rules (fixed board, no re-rounds on resize) are different
 * enough that sharing the controller would mean special-casing both.
 */

(function () {
  const TRIES = 3;
  const SCHEDULE_URL = '../app/matchdle-schedule.json';
  const FACTS_URL = '../app/matchdle-facts.json';
  const FLAG_RE = /^\{\{flag:([A-Za-z]{2})\}\}$/;

  const $ = id => document.getElementById(id);
  const board = $('board'), subtitle = $('subtitle'), triesEl = $('tries');
  const submitBtn = $('submit'), clearBtn = $('clear'), resultEl = $('result');

  /* Local date, not UTC -- the puzzle should turn over at the player's midnight. */
  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /* Board order must be identical for everyone, so it's seeded by the date
   * rather than by Math.random. */
  function seeded(str) {
    let h = 2166136261;
    for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    let s = h >>> 0;
    return () => {
      s |= 0; s = s + 0x6D2B79F5 | 0;
      let t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function renderSide(el, text) {
    const flag = FLAG_RE.exec(String(text).trim());
    if (flag) {
      const img = document.createElement('img');
      img.className = 'md-tile-flag';
      img.src = `../app/flags/${flag[1].toLowerCase()}.svg`;
      img.alt = '';
      el.replaceChildren(img);
    } else {
      el.textContent = text;
    }
  }

  /* Progress survives a refresh, but browser storage is per-browser and can
   * throw, so every touch is guarded and nothing depends on it. */
  const store = {
    key: d => `matchdle:${d}`,
    read(d) { try { return JSON.parse(localStorage.getItem(this.key(d)) || 'null'); } catch { return null; } },
    write(d, v) { try { localStorage.setItem(this.key(d), JSON.stringify(v)); } catch { /* ignore */ } },
  };

  const state = {
    puzzle: null, dayNumber: 0, left: [], right: [],
    pick: null, links: new Map(), locked: new Set(), rounds: [], over: false,
    tried: new Set(), revealed: false, firstMisses: null, facts: {},
  };

  function init(puzzle, dayNumber, isPreview, dateKey) {
    state.puzzle = puzzle; state.dayNumber = dayNumber; state.dateKey = dateKey;
    const rnd = seeded('matchdle-board:' + puzzle.date);
    state.left = shuffle(puzzle.pairs.map((p, i) => ({ i, text: p.q })), rnd);
    state.right = shuffle(puzzle.pairs.map((p, i) => ({ i, text: p.a })), rnd);

    subtitle.textContent = `${puzzle.deckLabel} · five pairs, three tries`;
    if (isPreview) {
      const note = $('preview-note');
      note.hidden = false;
      note.textContent = `Preview: no puzzle is scheduled for today, so this is ${puzzle.date}.`;
    }

    const saved = store.read(dateKey);
    if (saved && saved.over) {
      saved.locked.forEach(i => state.locked.add(i));
      state.rounds = saved.rounds; state.over = true;
      state.revealed = state.locked.size !== 5;
    }
    draw();
    if (state.over) finish(state.locked.size === 5);
  }

  /* Pairs still needing assignment. Locked ones are done, so this shrinks as
   * the game goes on. Defined once: it is the submit condition in two places
   * and they must not drift apart. */
  function needed() { return 5 - state.locked.size; }

  /* A stable signature for an assignment, so a combination already submitted
   * and rejected can't be spent again. Nothing is learned by re-trying it,
   * and Connections players expect the block.
   *
   * Only the pairs that were WRONG are recorded. Correct ones lock and leave
   * the board, so a later attempt can never include them -- signing the whole
   * submission would produce a key that no future assignment could match. */
  function signature(entries) {
    return entries.map(([l, r]) => `${l}>${r}`).sort().join(',');
  }
  function alreadyTried() { return state.links.size === needed() && state.tried.has(signature([...state.links])); }

  function draw() {
    board.replaceChildren();
    for (let row = 0; row < 5; row++) {
      board.appendChild(tile(state.left[row], 'left'));
      board.appendChild(tile(state.right[row], 'right'));
    }
    submitBtn.disabled = state.over || state.links.size !== needed() || alreadyTried();
    submitBtn.textContent = alreadyTried() ? 'Already tried' : 'Submit';
    clearBtn.disabled = state.over || state.links.size === 0;
    drawTries();
  }

  function tile(item, side) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'match-tile';
    renderSide(b, item.text);
    if (state.locked.has(item.i)) b.classList.add('md-locked');

    /* After a loss the unsolved pairs are numbered where they sit, so the
     * player leaves knowing the answers. Numbering rather than re-ordering
     * keeps the board they were just looking at intact. */
    if (state.revealed && !state.locked.has(item.i)) {
      b.classList.add('md-revealed');
      const badge = document.createElement('span');
      badge.className = 'md-badge';
      badge.textContent = String(revealNumber(item.i));
      b.appendChild(badge);
      return b;
    }

    const n = linkNumber(item.i, side);
    if (n) {
      b.classList.add('md-linked');
      const badge = document.createElement('span');
      badge.className = 'md-badge';
      badge.textContent = n;
      b.appendChild(badge);
    }
    if (state.pick && state.pick.side === side && state.pick.i === item.i) b.classList.add('md-picked');
    b.addEventListener('click', () => onTap(item, side));
    return b;
  }

  /* Stable 1..n labels for the pairs left unsolved, in board order so the
   * numbers run down the left column. */
  function revealNumber(pairIndex) {
    const unsolved = state.left.map(x => x.i).filter(i => !state.locked.has(i));
    return unsolved.indexOf(pairIndex) + 1;
  }

  function linkNumber(index, side) {
    let n = 0;
    for (const [l, r] of state.links) {
      n++;
      if (side === 'left' && l === index) return n;
      if (side === 'right' && r === index) return n;
    }
    return 0;
  }

  function unlink(index, side) {
    for (const [l, r] of state.links) {
      if ((side === 'left' && l === index) || (side === 'right' && r === index)) { state.links.delete(l); return true; }
    }
    return false;
  }

  function onTap(item, side) {
    if (state.over || state.locked.has(item.i)) return;
    if (unlink(item.i, side)) { state.pick = null; draw(); return; }
    if (!state.pick) { state.pick = { side, i: item.i }; draw(); return; }
    if (state.pick.side === side) { state.pick = { side, i: item.i }; draw(); return; }
    const l = side === 'right' ? state.pick.i : item.i;
    const r = side === 'right' ? item.i : state.pick.i;
    state.links.set(l, r);
    state.pick = null;
    draw();
  }

  clearBtn.addEventListener('click', () => { state.links.clear(); state.pick = null; draw(); });

  submitBtn.addEventListener('click', () => {
    if (state.over || state.links.size !== needed() || alreadyTried()) return;
    let correct = 0;
    const wrong = [];
    const wrongPairs = [];
    for (const [l, r] of [...state.links]) {
      if (l === r) { state.locked.add(l); state.links.delete(l); correct++; }
      else { wrong.push(l); wrongPairs.push([l, r]); }
    }
    if (wrongPairs.length) state.tried.add(signature(wrongPairs));
    if (state.firstMisses === null) {
      state.firstMisses = state.puzzle.pairs.map((_, i) => i).filter(i => !state.locked.has(i));
    }
    state.rounds.push(state.locked.size);
    for (const l of wrong) state.links.delete(l);
    state.pick = null;

    const won = state.locked.size === 5;
    if (won || state.rounds.length >= TRIES) {
      state.over = true;
      state.revealed = !won;
      state.links.clear();
      store.write(state.dateKey, { over: true, locked: [...state.locked], rounds: state.rounds });
      draw(); finish(won);
      /* The result sits below the board, and in landscape the board fills the
       * screen, so the card would otherwise land off-screen with no sign it
       * had appeared. Only on a live finish -- restoring a finished game on
       * load should not yank the page around. */
      const motion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      resultEl.scrollIntoView({ behavior: motion ? 'auto' : 'smooth', block: 'start' });
    } else {
      draw();
      board.querySelectorAll('.match-tile:not(.md-locked)').forEach(el => {
        el.classList.add('md-wrong');
        setTimeout(() => el.classList.remove('md-wrong'), 320);
      });
    }
  });

  function drawTries() {
    triesEl.replaceChildren();
    for (let i = 0; i < TRIES; i++) {
      const pip = document.createElement('span');
      pip.className = 'md-pip ' + (i < TRIES - state.rounds.length ? 'live' : 'spent');
      triesEl.appendChild(pip);
    }
  }

  /* Each row is the state AFTER that try, not what it gained -- so a win ends
   * on a full row of green, the way Wordle does. Greens sit leftmost: the
   * squares map to nothing on the board, so order carries no spoiler, and
   * sorting them keeps rows comparable down the grid.
   * A try that gains nothing repeats the row above it, which reads as stuck. */
  const PALETTES = {
    normal: { got: '\u{1F7E9}', missed: '\u{1F7E5}' },
    colorblind: { got: '\u{1F7E6}', missed: '\u{1F7E7}' },
  };

  function palette() {
    try { return localStorage.getItem('matchdle:palette') === 'colorblind' ? PALETTES.colorblind : PALETTES.normal; }
    catch { return PALETTES.normal; }
  }

  function shareGrid() {
    const pal = palette();
    return state.rounds.map(total => pal.got.repeat(total) + pal.missed.repeat(5 - total)).join('\n');
  }

  function shareText() {
    const score = state.locked.size === 5 ? `${state.rounds.length}/${TRIES}` : `X/${TRIES}`;
    return [`Matchdle #${state.dayNumber} \u2014 ${state.puzzle.deckLabel} ${score}`,
      shareGrid(), 'flashcardflurry.com/matchdle'].join('\n');
  }

  /* Prefer a fact about something they actually got wrong on the first try --
   * that is the card they're curious about. Falls back to the puzzle's hard
   * card, which they most likely solved by elimination rather than by knowing
   * it, so they'd leave having learned nothing about it. */
  function pickFact() {
    const keyFor = i => `${state.puzzle.deck}:${state.puzzle.pairs[i].key}`;
    const missed = (state.firstMisses || []).filter(i => state.facts[keyFor(i)]);
    if (missed.length) {
      const idx = missed[Math.floor(seeded('fact:' + state.puzzle.date)() * missed.length)];
      return { key: state.puzzle.pairs[idx].key, text: state.facts[keyFor(idx)] };
    }
    const hardKey = `${state.puzzle.deck}:${state.puzzle.hard}`;
    if (state.facts[hardKey]) return { key: state.puzzle.hard, text: state.facts[hardKey] };
    return null;
  }

  function finish(won) {
    const score = won ? `${state.rounds.length}/${TRIES}` : `X/${TRIES}`;
    resultEl.hidden = false;
    resultEl.replaceChildren();

    const h = document.createElement('h2');
    h.textContent = won
      ? (state.rounds.length === 1 ? `First try. ${score}` : `Got it — ${score}`)
      : `Out of tries — ${score}`;
    resultEl.appendChild(h);

    const sub = document.createElement('p');
    sub.className = 'md-note';
    sub.textContent = `${state.puzzle.deckLabel} · Matchdle #${state.dayNumber}`;
    resultEl.appendChild(sub);

    const grid = document.createElement('div');
    grid.className = 'md-grid';
    grid.textContent = shareGrid();
    grid.style.whiteSpace = 'pre';
    resultEl.appendChild(grid);

    if (!won) {
      const missed = document.createElement('p');
      missed.className = 'md-note';
      missed.style.marginTop = '10px';
      const names = state.puzzle.pairs
        .map((p, i) => (state.locked.has(i) ? null : `${p.a}`))
        .filter(Boolean);
      missed.textContent = `The ones that got away: ${names.join(', ')}.`;
      resultEl.appendChild(missed);
    }

    const share = document.createElement('button');
    share.className = 'md-btn';
    share.type = 'button';
    share.textContent = 'Share result';
    share.addEventListener('click', async () => {
      const text = shareText();
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); share.textContent = 'Copied'; }
      } catch { /* dismissed */ }
    });
    resultEl.appendChild(share);

    const cb = document.createElement('label');
    cb.className = 'md-note';
    cb.style.display = 'block';
    cb.style.marginTop = '10px';
    const box = document.createElement('input');
    box.type = 'checkbox';
    try { box.checked = localStorage.getItem('matchdle:palette') === 'colorblind'; } catch { /* ignore */ }
    box.addEventListener('change', () => {
      try { localStorage.setItem('matchdle:palette', box.checked ? 'colorblind' : 'normal'); } catch { /* ignore */ }
      grid.textContent = shareGrid();
    });
    cb.appendChild(box);
    cb.appendChild(document.createTextNode(' Colorblind-friendly squares'));
    resultEl.appendChild(cb);

    const fact = pickFact();
    if (fact) {
      const box = document.createElement('div');
      box.className = 'md-fact';
      const h3 = document.createElement('strong');
      h3.textContent = fact.key;
      const body = document.createElement('p');
      body.style.margin = '4px 0 0';
      body.textContent = fact.text;
      box.appendChild(h3);
      box.appendChild(body);
      resultEl.appendChild(box);
    }

    /* Still to come: the drill link back into this theme's Matching Pairs,
     * built from the cards missed on the first try (state.firstMisses). */
  }

  Promise.all([
    fetch(SCHEDULE_URL).then(r => r.json()),
    fetch(FACTS_URL).then(r => r.json()).catch(() => ({})),
  ])
    .then(([data, facts]) => {
      state.facts = facts || {};
      const key = todayKey();
      let idx = data.schedule.findIndex(p => p.date === key);
      const isPreview = idx < 0;
      if (isPreview) idx = 0;
      init(data.schedule[idx], idx + 1, isPreview, isPreview ? 'preview:' + data.schedule[idx].date : key);
    })
    .catch(() => { subtitle.textContent = "Couldn't load today's puzzle. Try again in a moment."; });
})();
