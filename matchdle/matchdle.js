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
  /* Day #1. The schedule starts earlier than this: the days in front of
   * LAUNCH are the tester window, reachable only at ?preview. They carry no
   * puzzle number and never touch stats. */
  const LAUNCH = '2027-01-01';
  /* The practice round always plays this entry -- a real, well-formed puzzle
   * dated before launch, so it is never anybody's live puzzle. */
  const PRACTICE_DATE = '2026-12-01';
  const SHARE_HOST = 'flashcardflurry.com/matchdle';
  const SCHEDULE_URL = 'schedule.json';
  const FACTS_URL = 'facts.json';
  const FLAG_RE = /^\{\{flag:([A-Za-z]{2})\}\}$/;

  const $ = id => document.getElementById(id);

  /* The tester window. ?preview turns it on and this browser remembers it,
   * so a tester can use the plain link from then on; ?preview=0 turns it off
   * again, which is how to check what a stranger sees without clearing site
   * data. It only means anything before LAUNCH -- after that the flag is
   * cleaned up and the live puzzle is what everybody gets. */
  const PREVIEW_KEY = 'matchdle:preview';
  const previewing = (() => {
    const v = new URLSearchParams(location.search).get('preview');
    const off = v === '0' || v === 'off';
    try {
      if (off) { localStorage.removeItem(PREVIEW_KEY); return false; }
      if (v !== null) { localStorage.setItem(PREVIEW_KEY, '1'); return true; }
      return localStorage.getItem(PREVIEW_KEY) === '1';
    } catch {
      /* Private mode: the link still works, it just won't be remembered. */
      return v !== null && !off;
    }
  })();
  const board = $('board'), subtitle = $('subtitle'), triesEl = $('tries')
  const subjectCard = $('subject');
  const actionsEl = $('actions');
  const submitBtn = $('submit'), clearBtn = $('clear'), resultEl = $('result');

  /* Which puzzle number a date is. Counted from LAUNCH rather than from the
   * top of the schedule, because the schedule also holds the tester days in
   * front of it -- those come out zero or negative and are never shown. */
  /* 2027-01-01 -> "January 1, 2027", in the reader's own locale. */
  function prettyDate(date) {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined,
      { month: 'long', day: 'numeric', year: 'numeric' });
  }

  function dayNumberFor(date) {
    const a = LAUNCH.split('-').map(Number), b = date.split('-').map(Number);
    return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000) + 1;
  }

  /* Local date, not UTC -- the puzzle should turn over at the player's midnight. */
  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /* Before launch there's no puzzle for today, and showing day one early would
   * spoil it. ?preview=1 opts past this for our own testing. */
  function countdown(firstDate) {
    const soon = $('soon'), play = $('play');
    const [y, m, d] = firstDate.split('-').map(Number);
    const start = new Date(y, m - 1, d);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.round((start - today) / 86400000);
    if (days <= 0) return false;

    const pretty = start.toLocaleDateString(undefined, {
      month: 'long', day: 'numeric', year: 'numeric',
    });
    $('soon-date').textContent = `Matchdle starts ${pretty}.`;
    $('soon-count').textContent = days === 1 ? 'One more day.' : `${days} days to go.`;
    play.hidden = true;
    soon.hidden = false;
    document.title = 'Matchdle — starting ' + pretty;
    return true;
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

  /* Deck text is authored for the study app, where a semicolon separates
   * bullet items and '\\;' escapes a literal one. The schedule carries it
   * unchanged -- the drill hand-off passes these strings back to that app,
   * which expects the escape -- so Matchdle unescapes at render, the way
   * app.js does, rather than at build time. */
  function display(text) {
    return String(text ?? '').replace(/\\;/g, ';');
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
      el.textContent = display(text);
    }
  }

  /* ---- Anonymous counts (Umami) ----
   *
   * Never blocks and never breaks the game: if the script is blocked, offline
   * or simply absent, every call here is a no-op.
   *
   * Mapdle's version refuses to send anything at all from a practice round.
   * That is right for results -- a tutorial should not dilute the win rate --
   * but Matchdle's practice lives at ?practice=1 on the game page, so the
   * same rule would also silence "someone opened the practice round", which
   * is one of the things we most want to know. So the exclusion is on the
   * outcome events only, and informational ones go through.
   *
   * No identifiers, nothing about the player, nothing from their storage.
   * The deck and the score are properties of the day's puzzle. */
  function track(name, data) {
    try { window.umami?.track(name, data); } catch { /* analytics is optional */ }
  }

  /* Results and streaks: practice and replays stay out. */
  function trackPlay(name, data) {
    if (state.isPractice) return;
    track(name, data);
  }

  /* Every game event carries these, so one filter answers "how did stack days
   * go" without needing a separate event per mode. */
  function playBase() {
    return {
      deck: state.puzzle.deckLabel,
      mode: state.puzzle.play === 'stack' ? 'stack' : 'board',
      phase: state.isPreview ? 'preview' : 'live',
    };
  }

  /* Progress survives a refresh, but browser storage is per-browser and can
   * throw, so every touch is guarded and nothing depends on it. */
  const store = {
    key: d => `matchdle:${d}`,
    read(d) { try { return JSON.parse(localStorage.getItem(this.key(d)) || 'null'); } catch { return null; } },
    write(d, v) { try { localStorage.setItem(this.key(d), JSON.stringify(v)); } catch { /* ignore */ } },
  };

  /* The schedule is finite. Without this, a date past the last entry fell
   * through to index 0 and quietly served puzzle #1 again, labeled a
   * preview, with nobody's stats recording. */
  function outOfPuzzles(lastDate) {
    $('play').hidden = true;
    $('soon-date').textContent = 'Matchdle is out of puzzles.';
    $('soon-count').textContent = `The schedule runs through ${lastDate}.`;
    $('soon').hidden = false;
    document.title = 'Matchdle';
  }

  const state = {
    puzzle: null, dayNumber: 0, left: [], right: [],
    pick: null, links: new Map(), locked: new Set(), rounds: [], over: false,
    tried: new Set(), revealed: false, firstMisses: null, facts: {}, isPreview: false,
    isPractice: false,
  };

  function init(puzzle, dayNumber, isPreview, dateKey, isPractice) {
    state.puzzle = puzzle; state.dayNumber = dayNumber; state.dateKey = dateKey;
    /* Practice is a kind of preview: every guard that keeps a preview out of
     * storage and out of the stats has to cover it too. */
    state.isPractice = !!isPractice;
    state.isPreview = isPreview || !!isPractice;
    const rnd = seeded('matchdle-board:' + puzzle.date);
    state.left = shuffle(puzzle.pairs.map((p, i) => ({ i, text: p.q })), rnd);
    state.right = shuffle(puzzle.pairs.map((p, i) => ({ i, text: p.a })), rnd);
    if (puzzle.play === 'stack') startStack(seeded('matchdle-stack:' + puzzle.date));
    showHelpFor(puzzle.play === 'stack');

    // The rules live in How to Play; the card carries the deck alone.
    subtitle.textContent = puzzle.deckLabel;
    subjectCard.classList.remove('is-error');
    if (state.isPreview) {
      const note = $('preview-note');
      const lead = document.createElement('strong');
      lead.textContent = state.isPractice ? 'Practice round.' : 'Preview.';
      note.replaceChildren(lead, document.createTextNode(state.isPractice
        ? ' Nothing here counts toward your stats or streak.'
        : ` Matchdle opens ${prettyDate(LAUNCH)}. Your streak here is a rehearsal and won't carry over.`));
      note.hidden = false;
    }

    /* The practice round is played in memory and never written, so it always
     * starts fresh -- it is a tutorial, not a puzzle you finish once. */
    const saved = state.isPractice ? null : store.read(dateKey);
    if (saved && saved.over) {
      saved.locked.forEach(i => state.locked.add(i));
      state.rounds = saved.rounds; state.over = true;
      state.revealed = state.locked.size !== 5;
    }
    if (stack.on) {
      /* A finished stack day restores straight to its review; only a fresh
       * one starts dealing cards. */
      if (state.over) drawReview(); else drawStack();
    } else {
      draw();
    }
    if (state.over) finish(state.locked.size === 5);

    /* First-timers get the rules before the board. Someone returning to a
     * puzzle they already finished doesn't need them -- and neither does
     * someone who just clicked through to the practice round from the help
     * dialog itself, which would reopen it on top of the board. */
    if (window.MDHelp && !window.MDHelp.seen() && !state.over && !state.isPractice) {
      track('help_opened', { from: 'auto' });
      window.MDHelp.open();
    }
    paintChip();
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

    /* Once the game is over the whole board is annotated, not just the
     * misses. Two independent channels: the green fill says you got it, the
     * border color and number say which two tiles go together. Numbering
     * where the tiles already sit keeps the board the player was looking at
     * intact, rather than re-ordering it under them. */
    if (state.over) {
      const n = pairNumber(item.i);
      const color = REVEAL_COLORS[(n - 1) % REVEAL_COLORS.length];
      b.classList.add('md-reviewed');
      b.style.borderColor = color;
      /* Tint the whole tile, not just its edge -- two tiles of a pair read as
       * a pair across the gap far faster when the fill matches. Mixed against
       * the surface so it works in either theme and the text stays legible. */
      b.style.background = `color-mix(in srgb, ${color} 20%, var(--surface))`;
      const badge = document.createElement('span');
      badge.className = 'md-badge';
      /* Keep the hue so the badge still reads as part of its pair, but pull it
       * toward the theme's text color. Pure yellow on a pale yellow fill is
       * unreadable in light mode, and the number is the fallback the whole
       * colorblind case rests on, so it can't be the thing that washes out. */
      badge.style.color = `color-mix(in srgb, ${color} 55%, var(--text))`;
      /* The fill now carries "which pair", so correctness needs its own
       * channel: a tick, which costs no color at all. */
      badge.textContent = state.locked.has(item.i) ? `✓ ${n}` : String(n);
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

  /* The Okabe-Ito palette: eight hues chosen to stay distinguishable under
   * the common forms of colorblindness. Using it here means the reveal reads
   * at a glance without needing a separate accessible mode -- and the numbers
   * stay, so color is a second cue rather than the only one. */
  const REVEAL_COLORS = ['#E69F00', '#56B4E9', '#CC79A7', '#F0E442', '#009E73'];

  /* Every pair gets a stable 1..5 label in board order, so the numbers run
   * down the left column. Solved pairs are numbered too: a lucky guess is
   * still worth reviewing, and without it you can't tell which locked tile
   * went with which. */
  function pairNumber(pairIndex) {
    return state.left.findIndex(x => x.i === pairIndex) + 1;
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
      if (!state.isPractice) store.write(state.dateKey, { over: true, locked: [...state.locked], rounds: state.rounds });
      draw(); finish(won);
      /* The result sits below the board, and in landscape the board fills the
       * screen, so the card would otherwise land off-screen with no sign it
       * had appeared. Only on a live finish -- restoring a finished game on
       * load should not yank the page around. */
      try {
        const motion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        resultEl.scrollIntoView({ behavior: motion ? 'auto' : 'smooth', block: 'start' });
      } catch { /* scrolling is a nicety; never let it break finishing a game */ }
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

  /* Preference storage is shared with the study app via prefs.js, so the
   * colorblind setting is the same setting in both places rather than two
   * that drift. */
  function colorblindOn() {
    return window.MDPrefs ? window.MDPrefs.bool('pref.colorblind', false) : false;
  }
  function palette() { return colorblindOn() ? PALETTES.colorblind : PALETTES.normal; }

  /* The preference lives in Settings, and is mirrored on the results card
   * because that is where you are when you notice the squares are hard to
   * read. One setter keeps every copy in step. */
  function setColorblind(on) {
    if (window.MDPrefs) window.MDPrefs.set('pref.colorblind', on ? '1' : '0');
    for (const box of document.querySelectorAll('.md-cb-toggle')) box.checked = on;
    const grid = document.querySelector('.md-grid');
    if (grid) grid.textContent = shareGrid();
  }

  const helpBox = $('cb-help');
  if (helpBox) {
    helpBox.classList.add('md-cb-toggle');
    helpBox.checked = colorblindOn();
    helpBox.addEventListener('change', () => setColorblind(helpBox.checked));
  }

  /* Settings. prefs.js draws the line: theme is a look, so a local choice here
   * overrides the study app's -- someone can want a dark puzzle and a light
   * study app. Text size and contrast are accessibility, so they're one shared
   * setting with no local override; a person's eyes don't change between
   * pages. The controls below follow that split exactly. */
  const settingsModal = $('settings-modal');
  if (settingsModal && window.MDPrefs) {
    const P = window.MDPrefs;
    const themeSel = $('set-theme');
    const fontSel = $('set-font');
    const contrastBox = $('set-contrast');

    function loadSettings() {
      if (themeSel) themeSel.value = P.getLook('theme', 'system');
      if (fontSel) fontSel.value = P.get('pref.font', 'default');
      if (contrastBox) contrastBox.checked = P.bool('pref.highContrast', false);
      const box = $('cb-help');
      if (box) box.checked = colorblindOn();
    }

    themeSel?.addEventListener('change', () => {
      P.setLook('theme', themeSel.value);
      P.apply();
    });
    fontSel?.addEventListener('change', () => {
      P.set('pref.font', fontSel.value);
      P.apply();
      /* Tile sizes are measured against the font scale, so redraw the board
       * rather than leaving it laid out for the old size. */
      if (state.puzzle) draw();
    });
    contrastBox?.addEventListener('change', () => {
      P.set('pref.highContrast', contrastBox.checked ? '1' : '0');
      P.apply();
    });

    const openSettings = () => {
      if (settingsModal.open) return;
      loadSettings();
      if (typeof settingsModal.showModal === 'function') settingsModal.showModal();
      else settingsModal.setAttribute('open', '');
    };
    const closeSettings = () => {
      if (typeof settingsModal.close === 'function') settingsModal.close();
      else settingsModal.removeAttribute('open');
    };
    $('settings-btn')?.addEventListener('click', openSettings);
    $('settings-close')?.addEventListener('click', closeSettings);
    $('settings-done')?.addEventListener('click', closeSettings);
    settingsModal.addEventListener('click', e => { if (e.target === settingsModal) closeSettings(); });

    /* Hand the stats to another device as a file. */
    const moveNote = $('move-note');
    const say = msg => { if (moveNote) { moveNote.textContent = msg; moveNote.hidden = !msg; } };

    $('move-save')?.addEventListener('click', () => {
      track('stats_saved_to_file');
      say('');
      downloadStats(statsFor().read(), drawerNow());
    });
    $('move-load')?.addEventListener('click', () => { say(''); $('move-file')?.click(); });

    $('move-file')?.addEventListener('change', async event => {
      const input = event.target;
      const file = input.files && input.files[0];
      /* Clear it either way, so picking the same file twice still fires. */
      input.value = '';
      if (!file) return;
      const found = parseStatsFile(await file.text());
      if (!found) { say("That file doesn't look like a Matchdle stats file."); return; }
      /* A rehearsal streak must not become a head start on day one. */
      if (found.drawer !== drawerNow()) {
        say(found.drawer === 'preview'
          ? 'Those are preview stats, and the preview is a rehearsal. Everyone starts fresh on January 1.'
          : "That file is from the live game, and this is the preview.");
        return;
      }
      track('stats_loaded_from_file');
      closeSettings();
      offerImport(found.stats);
    });

    window.MDSettings = { open: openSettings };
  }

  /* Receiving end of a move. Always ask -- arriving with a link shouldn't
   * silently overwrite a streak the player is standing on. */
  function offerImport(incoming) {
    const modal = $('import-modal');
    const store = statsFor();
    const here = store.read();
    if (!modal) return;

    $('import-compare').textContent =
      `That file carries ${describeStats(incoming)}. This device has ` +
      `${describeStats(here)}. Using the file replaces what's here, and it ` +
      `can't be undone.`;

    const close = () => {
      if (typeof modal.close === 'function') modal.close();
      else modal.removeAttribute('open');
    };
    $('import-yes')?.addEventListener('click', () => {
      store.write(incoming);
      close();
      /* Repaint whatever is already on screen with the new numbers. */
      const body = $('stats-body');
      if (body && body.firstChild) body.replaceChildren(statsNode(statsFor().read()));
      paintChip();
    }, { once: true });
    $('import-no')?.addEventListener('click', close, { once: true });

    if (typeof modal.showModal === 'function') modal.showModal();
    else modal.setAttribute('open', '');
  }

  /* How to play. Opens by itself the first time someone lands here, and from
   * the ? button after that. The "seen" flag is a convenience, not state we
   * depend on -- if storage is unavailable the modal simply opens every time,
   * which is the safe way to fail for an explanation. */
  /* How to Play leads with the rules of the day in front of the player, and
   * mentions the other kind in a line. Both sets stay in the markup so the
   * dialog never depends on the schedule having loaded: the board is what
   * shows on the countdown, on an error, and until a stack day says otherwise. */
  /* The Flashcard Flurry turtle, drawn here rather than kept as a file so he
   * is there on a first visit before the worker has cached anything, and so
   * the three faces share one body -- they differ only in an eye, a mouth and
   * a few degrees of tilt.
   *
   * He turns up three times: welcoming the player in How to play, steady
   * before the last pass of a stack round, and cheering a win. Both
   * between-pass pages exist only because something was missed, so a mascot
   * living only there would be the bearer of bad news and nothing else. */
  const TURTLE_EYE = '<circle cx="120" cy="46" r="4.8" fill="#fff"/>'
    + '<circle cx="121.2" cy="46" r="2.4" fill="#1e2a5a"/>';
  const TURTLE = {
    welcome: { head: -7, tilt: 0, eye: TURTLE_EYE, spark: '',
      mouth: '<path d="M111,58 Q118,64.5 125,56.5" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/>' },
    steady: { head: 0, tilt: 0, eye: TURTLE_EYE, spark: '',
      mouth: '<path d="M112,59 Q118,62.5 124,58" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/>' },
    cheer: { head: 0, tilt: -4,
      eye: '<path d="M115,47.5 Q120,41 125,47.5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>',
      mouth: '<path d="M110,56 Q118,69 126,56 Z" fill="#fff"/>',
      spark: '<g stroke="#f5b921" stroke-width="4" stroke-linecap="round">'
        + '<path d="M31,33 L26,25"/><path d="M58,25 L58,16"/><path d="M85,33 L90,25"/></g>' },
  };

  /* How to play can be open over a finished result card, which would put two
   * turtles on the page sharing one gradient id. */
  let turtleCount = 0;

  function turtleBox(mood) {
    const m = TURTLE[mood];
    const id = 'tt' + (++turtleCount);
    const box = document.createElement('div');
    box.className = 'md-turtle';
    box.innerHTML = `<svg viewBox="0 0 140 110" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${id}g" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stop-color="#2fb98c"/><stop offset="1" stop-color="#9de2cf"/>
        </linearGradient>
        <clipPath id="${id}c"><path d="M16,76 A42,35 0 0 1 100,76 Z"/></clipPath>
      </defs>
      ${m.spark}
      <g transform="rotate(${m.tilt} 58 76)">
        <ellipse cx="38" cy="87" rx="13" ry="6.5" fill="#0e9c8c" transform="rotate(-8 38 87)"/>
        <ellipse cx="22" cy="74" rx="9.5" ry="6" fill="#0e9c8c" transform="rotate(-28 22 74)"/>
        <rect x="90" y="54" width="30" height="24" rx="12" fill="#14b8a6"/>
        <path d="M26,56 L97,56 Q101,86 79,88 L42,88 Q21,86 26,56 Z" fill="#14b8a6"/>
        <path d="M16,76 A42,35 0 0 1 100,76 Z" fill="url(#${id}g)"/>
        <g clip-path="url(#${id}c)" fill="none" stroke="#cbefe3" stroke-width="3.4" stroke-linecap="round">
          <path d="M23,67 Q58,50 93,67"/><path d="M41,45 Q36,61 33,77"/>
          <path d="M58,40 L58,78"/><path d="M75,45 Q80,61 83,77"/>
        </g>
        <ellipse cx="84" cy="88" rx="13.5" ry="6.5" fill="#14b8a6" transform="rotate(8 84 88)"/>
        <g transform="rotate(${m.head} 100 56)">
          <ellipse cx="114" cy="52" rx="18" ry="16" fill="#14b8a6"/>
          ${m.eye}${m.mouth}
        </g>
      </g>
    </svg>`;
    return box;
  }

  function showHelpFor(isStack) {
    const board = $('help-board'), stack = $('help-stack'), other = $('help-other');
    if (!board || !stack) return;
    const art = $('help-turtle');
    if (art && !art.firstChild) art.appendChild(turtleBox('welcome'));
    board.hidden = isStack;
    stack.hidden = !isStack;
    if (other) {
      other.textContent = isStack
        ? 'Most days are a matching board instead: all ten tiles at once, link five pairs, then Submit.'
        : 'Some days come as a stack instead: one card at a time, each with its own six answers, and no Submit.';
    }
  }

  const helpModal = $('help-modal');
  if (helpModal) {
    const SEEN = 'matchdle:help-seen';
    const seen = () => { try { return localStorage.getItem(SEEN) === '1'; } catch { return false; } };
    const markSeen = () => { try { localStorage.setItem(SEEN, '1'); } catch { /* ignore */ } };

    /* <dialog> needs showModal() for the backdrop and focus trap; fall back to
     * the open attribute where it is missing. */
    const open = () => {
      if (helpModal.open) return;
      if (typeof helpModal.showModal === 'function') helpModal.showModal();
      else helpModal.setAttribute('open', '');
    };
    const close = () => {
      markSeen();
      if (typeof helpModal.close === 'function') helpModal.close();
      else helpModal.removeAttribute('open');
    };

    /* The first-visit auto-open and a deliberate tap are different signals,
     * so they are told apart rather than counted together. */
    $('help-btn')?.addEventListener('click', () => { track('help_opened', { from: 'button' }); open(); });
    $('help-close')?.addEventListener('click', close);
    $('help-play')?.addEventListener('click', close);
    /* Esc and the backdrop both reach us through the dialog's own close event. */
    helpModal.addEventListener('close', markSeen);
    helpModal.addEventListener('click', e => { if (e.target === helpModal) close(); });

    /* A tester opening help from ?preview should come back to ?preview after
     * the practice round, not to the countdown. */
    const practiceLink = $('help-practice');
    if (practiceLink && previewing) practiceLink.href = '?preview&practice=1';
    /* Sent from the page they are leaving, so it lands before the practice
     * round starts and is counted against the real visit. */
    practiceLink?.addEventListener('click', () => track('practice_opened'));

    window.MDHelp = { open, seen };
  }

  /* Stats dialog. Rebuilt each time it opens so it never shows a stale
   * streak, and so the countdown inside it starts ticking on open. */
  const statsModal = $('stats-modal');
  if (statsModal) {
    const openStats = () => {
      if (statsModal.open) return;
      const body = $('stats-body');
      body.replaceChildren(statsNode(statsFor().read()));
      if (typeof statsModal.showModal === 'function') statsModal.showModal();
      else statsModal.setAttribute('open', '');
      startTicking();
    };
    const closeStats = () => {
      if (typeof statsModal.close === 'function') statsModal.close();
      else statsModal.removeAttribute('open');
    };
    $('stats-btn')?.addEventListener('click', openStats);
    $('stats-close')?.addEventListener('click', closeStats);
    statsModal.addEventListener('click', e => { if (e.target === statsModal) closeStats(); });

    $('streak-chip')?.addEventListener('click', openStats);

    window.MDStats = { open: openStats };
  }

  /* The score, for the result card and the share alike.
   *
   * A win is how many passes it took, which is how every daily game of this
   * shape reads. A loss used to be a bare X, and that threw away the thing a
   * loser most wants to know.
   *
   * Three weeks of preview made the case: every loss in the period finished
   * on three or four of the five, never fewer, and all of them displayed
   * identically. The grid carried the count on its last row and the number
   * did not. Losses also cluster on stack days, which from January come
   * round every four or five days instead of once a fortnight, so the bare X
   * was about to get commoner rather than rarer.
   *
   * Wins are left alone. They already spread -- a mean of about one and a
   * half passes across the same period -- and counting answers instead would
   * collapse every one of them onto five of five. */
  function scoreText() {
    const tries = state.rounds.length;
    /* Both axes, in the order a person says them: what you got, then what it
     * cost. "X/3" was the Wordle shape but it carried only the second, and a
     * reader had to know that 3 meant passes rather than pairs. A loss never
     * needs an X -- it can only happen on the last pass, so "3/5 in 3 tries"
     * says it was not finished without a symbol to decode.
     *
     * Non-breaking throughout: on a phone the card line is deck, day, score,
     * and the score lands at the end, so ordinary spaces wrapped a stray
     * word onto a line of its own. */
    return `${state.locked.size}/5\u00a0in\u00a0${tries}\u00a0${tries === 1 ? 'try' : 'tries'}`;
  }

  function shareGrid() {
    const pal = palette();
    return state.rounds.map(total => pal.got.repeat(total) + pal.missed.repeat(5 - total)).join('\n');
  }

  /* Same shape as Mapdle's share: badge line, subject, grid, URL. The puzzle
   * piece is to Matchdle what the globe is to Mapdle -- it makes a pasted
   * result recognizable before anyone reads a word of it. */
  function shareText() {
    const score = scoreText();
    /* The turtle trails the line rather than leading it. Every platform
     * draws it facing left, so at the front of the line it faces away from
     * its own title; at the end it faces back into it. Mapdle leads with a
     * globe, which has no facing to get wrong. */
    const title = state.isPractice
      ? `Matchdle practice  ${score} \u{1F422}`
      : state.isPreview
        ? `Matchdle preview  ${score} \u{1F422}`
        : `Matchdle #${state.dayNumber}  ${score} \u{1F422}`;
    return [title, state.puzzle.deckLabel, shareGrid(), SHARE_HOST].join('\n');
  }

  /* Prefer a fact about something they actually got wrong on the first try --
   * that is the card they're curious about. Falls back to the puzzle's hard
   * card, which they most likely solved by elimination rather than by knowing
   * it, so they'd leave having learned nothing about it. */
  /* Label the fact with the card as the player saw it -- the left tile's own
   * wording -- rather than the internal key. For the flags deck the question
   * is an image token with nothing to read, so the answer stands in. */
  function factSubject(pairIndex) {
    const p = state.puzzle.pairs[pairIndex];
    /* Label the fact with the card as the player met it. On a board, and on a
     * forward stack day, that is the question. On a reversed stack day the
     * question was never on screen -- they saw "NM" and tapped "New Mexico" --
     * so heading the fact with "What is the postal abbreviation for New
     * Mexico?" asks them something they were never asked and answers it in
     * the same breath. The term is both what they chose and what the fact is
     * about. For flags the question is an image with nothing to read, so the
     * answer stands in.
     *
     * Eight of the eighteen decks write their question side as a literal
     * question -- "Where was Babylon centered?", "Capital of Germany?" --
     * and heading a fun fact with one asks something the fact then does not
     * answer. Those decks all carry the plain subject in the key, which is
     * what the heading wanted all along. The other ten say more than the key
     * does ("Italian: yellow" names the language, "yellow" does not), so
     * they keep the question side. */
    if (stack.on && state.puzzle.reversed) return p.key;
    if (FLAG_RE.test(String(p.q).trim())) return p.a;
    return /\?\s*$/.test(String(p.q)) ? p.key : p.q;
  }

  function pickFact() {
    const keyFor = i => `${state.puzzle.deck}:${state.puzzle.pairs[i].key}`;
    const missed = (state.firstMisses || []).filter(i => state.facts[keyFor(i)]);
    if (missed.length) {
      const idx = missed[Math.floor(seeded('fact:' + state.puzzle.date)() * missed.length)];
      return { subject: factSubject(idx), text: state.facts[keyFor(idx)] };
    }
    const hardIndex = state.puzzle.pairs.findIndex(p => p.key === state.puzzle.hard);
    const hardKey = `${state.puzzle.deck}:${state.puzzle.hard}`;
    if (hardIndex >= 0 && state.facts[hardKey]) {
      return { subject: factSubject(hardIndex), text: state.facts[hardKey] };
    }
    return null;
  }


  /* Stats. Same model Mapdle uses, so a skipped day behaves identically in
   * both games: the stored streak is only ever extended or reset on a finish,
   * and it is decayed at *read* time by currentStreak(). That way a streak
   * doesn't silently die just because the player hasn't opened the page. */
  /* Testers play a real streak for the month before launch, but into their
   * own drawer. Nobody should arrive on day one with a head start, so this
   * key is deleted the first time the live game loads. */
  const PREVIEW_STATS_KEY = 'matchdle:stats:preview';

  const statsStore = {
    KEY: 'matchdle:stats',
    empty: () => ({ played: 0, wins: 0, streak: 0, maxStreak: 0,
                    lastWonDay: 0, lastFinishedDay: 0, dist: [0, 0, 0, 0] }),
    read() {
      try {
        const raw = JSON.parse(localStorage.getItem(this.KEY) || 'null');
        if (!raw || typeof raw !== 'object') return this.empty();
        const base = this.empty();
        /* Merge rather than trust: a half-written or older blob shouldn't
         * crash the results card. */
        return { ...base, ...raw,
                 dist: Array.isArray(raw.dist) && raw.dist.length === 4
                   ? raw.dist.map(n => Number(n) || 0) : base.dist };
      } catch { return this.empty(); }
    },
    write(v) { try { localStorage.setItem(this.KEY, JSON.stringify(v)); } catch { /* ignore */ } },
  };

  /* Same shape, different drawer. Practice gets neither. */
  const previewStats = { ...statsStore, KEY: PREVIEW_STATS_KEY };
  const statsFor = () => (state.isPreview ? previewStats : statsStore);

  /* Tester stats arrived late. Every finished tester day was already written
   * to its own matchdle:preview:<date> key, so the streak can be rebuilt from
   * what was actually played rather than starting from today. Runs once, on
   * the first load after this shipped -- after that the key exists. */
  function backfillPreviewStats(preLaunch) {
    try {
      if (localStorage.getItem(PREVIEW_STATS_KEY) !== null) return;
    } catch { return; }
    let stats = previewStats.empty();
    preLaunch.forEach((entry, i) => {
      const saved = store.read('preview:' + entry.date);
      if (!saved || !saved.over) return;
      const locked = Array.isArray(saved.locked) ? saved.locked.length : 0;
      const rounds = Array.isArray(saved.rounds) ? saved.rounds.length : TRIES;
      stats = applyFinish(stats, i + 1, locked === 5, rounds);
    });
    previewStats.write(stats);
  }

  /* Earned on the BEST streak, not the current one, so a badge is permanent:
   * break a thirty-day run and you keep Know-It-All. */
  const BADGES = [
    { id: 'quick-study', name: 'Quick Study', days: 3,
      brag: 'Three days in. Picking this up fast.' },
    { id: 'sharp-eye', name: 'Sharp Eye', days: 7,
      brag: 'A week straight. I see the pairs now.' },
    { id: 'smarty-pants', name: 'Smarty-Pants', days: 14,
      brag: "Two weeks without missing one. Yes, I'm insufferable." },
    { id: 'know-it-all', name: 'Know-It-All', days: 30,
      brag: 'A full month. Ask me anything.' },
    { id: 'ace', name: 'Ace', days: 90,
      brag: 'Ninety days, ninety puzzles, no misses.' },
    { id: 'walking-encyclopedia', name: 'Walking Encyclopedia', days: 180,
      brag: 'Six months, 180 puzzles, zero days missed.' },
  ];

  const earnedBadges = best => BADGES.filter(b => best >= b.days);
  const nextBadge = best => BADGES.find(b => best < b.days) || null;

  /* The flame is the streak you are on; the medal is the best you have ever
   * had. After a break those disagree, and that is right -- the badge is
   * permanent, the streak is not. */
  function chipText(stats, streakNow) {
    const parts = [];
    if (streakNow > 0) parts.push(`\u{1F525} ${streakNow}-day streak`);
    const top = earnedBadges(stats.maxStreak).slice(-1)[0];
    if (top) parts.push(`\u{1F3C5} ${top.name}`);
    const next = nextBadge(stats.maxStreak);
    if (next) {
      const toGo = next.days - streakNow;
      if (streakNow < 1 && !top) parts.push(`Win ${next.days} days in a row to earn ${next.name}`);
      else if (toGo > 0 && toGo <= 3) parts.push(toGo === 1 ? `1 more day to ${next.name}` : `${toGo} more days to ${next.name}`);
      else parts.push(`Next: ${next.name} at ${next.days} days`);
    }
    return parts.join(' \u00b7 ');
  }

  function paintChip() {
    const chip = $('streak-chip');
    if (!chip) return;
    /* The practice round has no streak of its own and must not advertise one. */
    if (state.isPractice) { chip.hidden = true; return; }
    const stats = statsFor().read();
    const text = chipText(stats, currentStreak(stats, state.dayNumber));
    chip.textContent = text;
    chip.hidden = !text;
  }

  /* dist slots: 0,1,2 = won on try 1/2/3; 3 = ran out. */
  function recordFinished(stats, day, won, tries) {
    /* The practice round is a tutorial and never counts. A preview day does
     * count, into the preview drawer, and is numbered from the first tester
     * day so the streak arithmetic sees 1, 2, 3 like any other run. */
    if (state.isPractice || day < 1 || day <= stats.lastFinishedDay) return stats;
    return applyFinish(stats, day, won, tries);
  }

  function applyFinish(stats, day, won, tries) {
    const next = { ...stats, dist: [...stats.dist],
                   played: stats.played + 1, lastFinishedDay: day };
    if (won) {
      next.wins += 1;
      next.streak = stats.lastWonDay === day - 1 ? stats.streak + 1 : 1;
      next.maxStreak = Math.max(stats.maxStreak, next.streak);
      next.lastWonDay = day;
      next.dist[Math.min(tries, 3) - 1] += 1;
    } else {
      next.streak = 0;
      next.dist[3] += 1;
    }
    return next;
  }

  /* A streak is alive only if the last win was today or yesterday. */
  function currentStreak(stats, today) {
    return stats.lastWonDay >= today - 1 ? stats.streak : 0;
  }

  function msUntilNextDay(now = new Date()) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now;
  }

  function countdownText(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = String(Math.floor(total / 3600)).padStart(2, '0');
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const sec = String(total % 60).padStart(2, '0');
    return `${h}:${m}:${sec}`;
  }

  /* One ticker drives every countdown on the page, so the result card and the
   * stats dialog can't drift apart. */
  let tickHandle = null;
  function startTicking() {
    const paint = () => {
      const nodes = document.querySelectorAll('.md-next-value');
      if (!nodes.length) { clearInterval(tickHandle); tickHandle = null; return; }
      const t = countdownText(msUntilNextDay());
      for (const n of nodes) n.textContent = t;
    };
    paint();
    if (!tickHandle) tickHandle = setInterval(paint, 1000);
  }

  /* `mine` highlights the row for the game just finished, the way Wordle
   * marks your score in its distribution. The stats dialog passes none. */
  /* ---- Moving stats between devices ----
   *
   * Flashcard Flurry has no accounts and no server, and a streak isn't worth
   * giving that up for. The whole stats blob -- a handful of numbers -- saves
   * to a file the player keeps: AirDrop it, mail it, drop it in a cloud
   * folder. Nothing is ever uploaded anywhere.
   *
   * A file rather than a link, matching Mapdle: a link has to survive being
   * pasted through a chat client that may helpfully "fix" it, and it leaves
   * the stats sitting in the address bar.
   *
   * The file records which drawer it came from. Preview stats are a rehearsal
   * and are deleted at launch, so a preview file must not become a way to
   * walk into day one with a streak already running.
   *
   * Yes, a determined person could hand-edit a 900-day streak into the file.
   * There is no leaderboard, so there is nothing to win by lying to yourself. */
  const FILE_VERSION = 1;
  const APP = 'matchdle';
  /* Scores are 1, 2, 3, or X -- four of five pairs is impossible. */
  const SLOTS = 4;

  const drawerNow = () => (state.isPreview ? 'preview' : 'live');

  function statsFilename(now = new Date()) {
    return `Matchdle-Stats-${now.toISOString().slice(0, 10)}.json`;
  }

  function statsFileJSON(stats, drawer, now = new Date()) {
    return JSON.stringify({
      app: APP,
      version: FILE_VERSION,
      drawer,
      exported: now.toISOString().slice(0, 10),
      stats,
    }, null, 2);
  }

  /* Reads a saved file back. Returns null rather than throwing or
   * half-trusting it; on success, { stats, drawer }. */
  function parseStatsFile(text) {
    try {
      const parsed = JSON.parse(String(text));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (parsed.app !== undefined && parsed.app !== APP) return null;
      if (parsed.version !== undefined && parsed.version !== FILE_VERSION) return null;
      /* Accept the file we write, and also a bare stats object, since someone
       * will eventually paste just the inner part. */
      const raw = parsed.stats && typeof parsed.stats === 'object' ? parsed.stats : parsed;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

      const dist = Array.isArray(raw.dist) ? raw.dist.map(Number) : null;
      if (!dist || dist.length !== SLOTS) return null;

      const stats = {
        played: Number(raw.played), wins: Number(raw.wins),
        streak: Number(raw.streak), maxStreak: Number(raw.maxStreak),
        lastWonDay: Number(raw.lastWonDay), lastFinishedDay: Number(raw.lastFinishedDay),
        dist,
      };
      const numbers = [stats.played, stats.wins, stats.streak, stats.maxStreak,
                       stats.lastWonDay, stats.lastFinishedDay, ...dist];
      if (numbers.some(v => !Number.isFinite(v) || v < 0)) return null;

      /* Refuse what is internally impossible rather than storing nonsense. */
      if (stats.wins > stats.played) return null;
      if (stats.streak > stats.maxStreak) return null;
      if (stats.lastWonDay > stats.lastFinishedDay) return null;
      if (dist.reduce((a, b) => a + b, 0) > stats.played) return null;

      return { stats, drawer: parsed.drawer === 'preview' ? 'preview' : 'live' };
    } catch { return null; }
  }

  /* Saves the file to wherever the browser puts downloads. */
  function downloadStats(stats, drawer) {
    const blob = new Blob([statsFileJSON(stats, drawer)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = statsFilename();
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const describeStats = st => (st.played
    ? `${st.played} played, best streak ${st.maxStreak}`
    : 'nothing yet');

  /* Everything here lives inside the page's IIFE, so the tests have no other
   * way in. Reading these is safe; they hold no state. */
  window.MDTransfer = { statsFilename, statsFileJSON, parseStatsFile, describeStats };

  function statsNode(stats, mine) {
    const wrap = document.createElement('div');
    wrap.className = 'md-stats';

    const row = document.createElement('div');
    row.className = 'md-stat-row';
    const pct = stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
    const cells = [
      [stats.played, 'Played'],
      [pct + '%', 'Solved'],
      [currentStreak(stats, state.dayNumber), 'Streak'],
      [stats.maxStreak, 'Best'],
    ];
    for (const [value, label] of cells) {
      const cell = document.createElement('div');
      cell.className = 'md-stat';
      const v = document.createElement('strong');
      v.textContent = String(value);
      const l = document.createElement('span');
      l.textContent = label;
      cell.append(v, l);
      row.appendChild(cell);
    }
    wrap.appendChild(row);

    const heading = document.createElement('p');
    heading.className = 'md-stats-head';
    heading.textContent = 'Tries needed';
    wrap.appendChild(heading);

    const chart = document.createElement('div');
    chart.className = 'md-dist';
    const max = Math.max(1, ...stats.dist);
    const labels = ['1', '2', '3', 'X'];
    stats.dist.forEach((n, i) => {
      const label = document.createElement('span');
      label.className = 'md-dist-label';
      label.textContent = labels[i];

      const track = document.createElement('div');
      track.className = 'md-dist-track';
      const bar = document.createElement('div');
      bar.className = 'md-dist-bar';
      if (i === 3) bar.classList.add('miss');
      if (i === mine) { bar.classList.add('mine'); label.classList.add('mine'); }
      /* Always leave a sliver so a zero row still reads as a row. */
      bar.style.width = Math.max(6, Math.round((n / max) * 100)) + '%';
      bar.textContent = String(n);
      track.appendChild(bar);

      chart.append(label, track);
    });
    wrap.appendChild(chart);

    const badgeHead = document.createElement('p');
    badgeHead.className = 'md-stats-head';
    badgeHead.textContent = 'Badges';
    wrap.appendChild(badgeHead);

    const list = document.createElement('div');
    list.className = 'md-ranks';
    const up = nextBadge(stats.maxStreak);
    for (const badge of BADGES) {
      const row = document.createElement('div');
      row.className = 'md-rank';
      if (stats.maxStreak >= badge.days) row.classList.add('is-earned');
      else if (badge === up) row.classList.add('is-next');

      const dot = document.createElement('span');
      dot.className = 'md-rank-dot';
      const name = document.createElement('span');
      name.className = 'md-rank-name';
      name.textContent = badge.name;
      const when = document.createElement('span');
      when.className = 'md-rank-when';
      when.textContent = badge === up ? `${badge.days} days \u00b7 UP NEXT` : `${badge.days} days`;

      row.append(dot, name, when);
      list.appendChild(row);
    }
    wrap.appendChild(list);

    wrap.appendChild(nextNode());

    return wrap;
  }

  /* The ticker finds these by class, so the card and the dialog can both
   * carry one and neither drifts. */
  function nextNode() {
    const next = document.createElement('p');
    next.className = 'md-next';
    next.append('Next puzzle in ');
    const value = document.createElement('strong');
    value.className = 'md-next-value';
    value.textContent = countdownText(msUntilNextDay());
    next.appendChild(value);
    return next;
  }


  /* ---------- stack rounds ----------
   *
   * Some days are played as a stack rather than a board: one card face up,
   * six answers underneath, and tapping one commits it. No submit, no undo.
   *
   * The point is what it takes away. On a board you can see all five answers
   * at once, so knowing four hands you the fifth; testers said as much, that
   * most days were too easy. Here every card is dealt its own six rows -- the
   * answer and five wrong ones -- so there is nothing to carry forward and
   * elimination never pays. The cards stay exactly as easy as they were.
   *
   * The six are redrawn rather than refilled, and that is not a detail. The
   * first version kept one pool and replaced a row each time one was cleared,
   * which meant every arriving row was a decoy: a simulation over twenty
   * thousand rounds put the chance that a newly arrived row was the answer at
   * 0.0%, not low but never, which is a perfect elimination rule and left the
   * last card a coin flip. Every repair that kept a persistent pool leaked
   * somewhere else, because the answer is the only row obliged to be present
   * and any signal that detects obligation finds it. Redrawing all six was
   * the only scheme that measured clean, and it costs an honest player
   * nothing: at three cards known of five, the win rate is 17% with the old
   * pool played straight and 18% here. It was only ever the watcher's 59%
   * that this takes away.
   *
   * It shares the board's bookkeeping on purpose. A pass over the cards is a
   * try, so state.rounds, state.locked, the pips, the share grid, the score
   * and the stats all work unchanged, and a stack day sits in the same
   * distribution as any other. */
  const FLASH = { right: 240, wrong: 420 };

  const ROWS = 6;

  const stack = {
    on: false, reversed: false, rnd: null,
    queue: [], at: 0, rows: [], missed: [], busy: false, nextId: 0,
    /* card index -> the rows already spent on it and found wrong */
    tried: new Map(),
  };

  const stackFace = i => (stack.reversed ? state.puzzle.pairs[i].a : state.puzzle.pairs[i].q);
  const stackAnswer = i => (stack.reversed ? state.puzzle.pairs[i].key : state.puzzle.pairs[i].a);
  const stackCard = () => stack.queue[stack.at];

  function startStack(rnd) {
    stack.on = true;
    stack.rnd = rnd;
    stack.reversed = !!state.puzzle.reversed;
    const idx = state.puzzle.pairs.map((_, i) => i);
    stack.queue = shuffle(idx, rnd);
    stack.at = 0;
    stack.missed = [];
    stack.tried = new Map();
    deal();
    stack.busy = false;
    board.hidden = true;
    actionsEl.hidden = true;
  }

  /* Six rows for the card about to be shown: its answer and five wrong ones,
   * drawn fresh. Only decoys are offered as the wrong five -- another card's
   * answer would be a correct-looking row that is scored wrong, and there is
   * no reason to borrow one when the bank is twelve deep.
   *
   * Seeded, so everyone playing the same day down the same path sees the same
   * rows. Called once per card rather than per render, so redrawing the page
   * -- the beat, a resize -- cannot re-roll the options. */
  function deal() {
    const card = stackCard();
    const answer = stackAnswer(card);
    /* Rows this card has already been spent on come back deliberately, so a
     * returning card can show what was ruled out instead of making the player
     * remember it. The board blocks a combination already submitted for the
     * same reason: nothing is learned by trying it twice. Marking these tells
     * the player only what they already did, so no new information leaks --
     * it just stops the round rewarding memory over knowledge. */
    const tried = [...(stack.tried.get(card) || [])];
    const bank = (Array.isArray(state.puzzle.decoys) ? state.puzzle.decoys : [])
      .filter(t => t !== answer && !tried.includes(t));
    const fresh = shuffle(bank, stack.rnd).slice(0, Math.max(0, ROWS - 1 - tried.length));
    stack.rows = shuffle([answer, ...tried, ...fresh], stack.rnd)
      .map(text => ({ id: stack.nextId++, text, tried: tried.includes(text) }));
  }

  function drawStack() {
    const wrap = $('stack');
    wrap.hidden = false;
    wrap.replaceChildren();

    const count = document.createElement('p');
    count.className = 'md-stack-count';
    count.textContent = `Card ${stack.at + 1} of ${stack.queue.length}`;
    wrap.appendChild(count);

    /* Two ghosts behind the front card, so the pile reads as a pile without
     * claiming an exact number -- the count line says that. */
    const pile = document.createElement('div');
    pile.className = 'md-pile';
    const behind = Math.min(2, stack.queue.length - stack.at - 1);
    for (let d = behind; d >= 1; d--) {
      const ghost = document.createElement('div');
      ghost.className = `md-pile-card md-pile-back${d}`;
      pile.appendChild(ghost);
    }
    const front = document.createElement('div');
    front.className = 'md-pile-card md-pile-front';
    renderSide(front, stackFace(stackCard()));
    pile.appendChild(front);
    wrap.appendChild(pile);

    const rows = document.createElement('div');
    rows.className = 'md-rows';
    for (const r of stack.rows) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'md-row' + (r.tried ? ' is-tried' : '');
      renderSide(b, r.text);
      if (r.tried) {
        b.disabled = true;
        const note = document.createElement('span');
        note.className = 'md-row-note';
        note.textContent = 'Already tried';
        b.appendChild(note);
      } else {
        b.addEventListener('click', () => tapRow(r, b));
      }
      rows.appendChild(b);
    }
    wrap.appendChild(rows);
    drawTries();
  }

  /* A beat after each pass but the last, so finishing the five reads as
   * finishing something rather than the pile quietly refilling.
   *
   * The two do different jobs. After the first pass the player may not know
   * how many they missed, so the count earns its place. After the second
   * there are fewer cards, they have just played them, and what matters is
   * that this is the last go -- so the turtle says so instead of a number.
   *
   * It waits for a tap rather than clearing itself. A timed message is read
   * by whoever happens to be looking, which is the same way the fun fact went
   * unseen for a fortnight. */
  const COUNTS = ['', 'One', 'Two', 'Three', 'Four', 'Five'];

  function drawBetween(pass) {
    const wrap = $('stack');
    wrap.hidden = false;
    wrap.replaceChildren();

    const box = document.createElement('div');
    box.className = 'md-between';

    const last = pass >= TRIES - 1;

    const title = document.createElement('p');
    title.className = 'md-between-title';
    title.textContent = last ? 'Slow and steady.' : "Let's go back to the ones you missed.";

    const sub = document.createElement('p');
    sub.className = 'md-between-sub';
    const n = stack.queue.length;
    sub.textContent = last
      ? 'One more try for the ones you missed.'
      : `${COUNTS[n] || n} to go.`;

    const go = document.createElement('button');
    go.className = 'md-btn';
    go.type = 'button';
    go.textContent = 'Keep going';
    go.addEventListener('click', drawStack, { once: true });

    if (last) box.appendChild(turtleBox('steady'));
    box.append(title, sub, go);
    wrap.appendChild(box);
    drawTries();
    try { go.focus({ preventScroll: true }); } catch { go.focus(); }
  }

  function tapRow(row, el) {
    if (state.over || stack.busy) return;
    stack.busy = true;
    const i = stackCard();
    const right = row.text === stackAnswer(i);

    if (right) {
      state.locked.add(i);
      el.classList.add('is-right');
    } else {
      /* The card comes back next pass, with six rows of its own -- and with
       * this one among them, marked. */
      stack.missed.push(i);
      if (!stack.tried.has(i)) stack.tried.set(i, new Set());
      stack.tried.get(i).add(row.text);
      el.classList.add('is-wrong');
    }

    /* Long enough to see the row go green or red before the next card, and
     * named so the tests can take it to zero rather than waiting it out. */
    setTimeout(() => {
      stack.busy = false;
      stack.at++;
      if (stack.at < stack.queue.length) { deal(); drawStack(); }
      else endPass();
    }, right ? FLASH.right : FLASH.wrong);
  }

  function endPass() {
    if (!state.rounds.length) state.firstMisses = stack.missed.slice();
    state.rounds.push(state.locked.size);
    const won = state.locked.size === 5;

    if (won || state.rounds.length >= TRIES) {
      state.over = true;
      state.revealed = !won;
      if (!state.isPractice) {
        store.write(state.dateKey, { over: true, locked: [...state.locked], rounds: state.rounds });
      }
      drawReview();
      finish(won);
      try {
        const motion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        resultEl.scrollIntoView({ behavior: motion ? 'auto' : 'smooth', block: 'start' });
      } catch { /* scrolling is a nicety */ }
      return;
    }

    stack.queue = stack.missed.slice();
    stack.missed = [];
    stack.at = 0;
    deal();
    drawBetween(state.rounds.length);
  }

  /* The end of a stack round, as question beside answer. On a board the pairs
   * are scattered and need color and a number to tie them together; here they
   * can simply sit next to each other, which needs no decoding at all. */
  /* Exposed for tools/test-matchdle.mjs, which otherwise has no way to know
   * which row is the right one. Reading these changes nothing. */
  window.MDStack = {
    on: () => stack.on,
    answer: () => (stack.on && !state.over ? stackAnswer(stackCard()) : null),
    hurry: () => { FLASH.right = 0; FLASH.wrong = 0; },
  };

  function drawReview() {
    const wrap = $('stack');
    wrap.hidden = false;
    wrap.replaceChildren();
    const list = document.createElement('div');
    list.className = 'md-review';
    for (let i = 0; i < state.puzzle.pairs.length; i++) {
      const got = state.locked.has(i);
      const r = document.createElement('div');
      r.className = 'md-review-row ' + (got ? 'is-right' : 'is-wrong');
      const q = document.createElement('span');
      q.className = 'md-review-q';
      renderSide(q, stackFace(i));
      const a = document.createElement('span');
      a.className = 'md-review-a';
      a.textContent = display(stackAnswer(i));
      r.append(q, a);
      list.appendChild(r);
    }
    wrap.appendChild(list);
    drawTries();
  }

  /* The fun fact, as its own node so finish() can place it high in the card.
   * It used to be appended last, below Share result, the colorblind toggle
   * and the countdown -- two taps that leave the page came first, and testers
   * reported never seeing it. Mapdle puts its fact directly under the answer,
   * before anything you can press, and that is where this goes now. */
  function factNode() {
    const fact = pickFact();
    if (!fact) return null;

    const box = document.createElement('div');
    box.className = 'md-fact md-funfact';

    const label = document.createElement('span');
    label.className = 'md-fact-label';
    label.textContent = 'Fun fact';

    const subject = document.createElement('strong');
    subject.className = 'md-fact-subject';
    subject.textContent = fact.subject;

    const body = document.createElement('p');
    body.className = 'md-fact-body';
    body.textContent = fact.text;

    box.append(label, subject, body);
    return box;
  }

  function finish(won) {
    const score = scoreText();
    resultEl.hidden = false;
    resultEl.replaceChildren();

    /* Record before rendering, so the card shows the game just played.
     * recordFinished is guarded on lastFinishedDay, so replaying this on a
     * refresh of a finished puzzle counts nothing twice. */
    const store = statsFor();
    const before = store.read();
    const stats = recordFinished(before, state.dayNumber, won, state.rounds.length);
    /* Only touch storage when something actually changed, so a preview game or
     * a refresh of a finished puzzle leaves no trace. */
    if (stats !== before) store.write(stats);

    /* Crossed a threshold with this game, rather than merely standing above
     * one: compare the best streak before and after. */
    const gained = BADGES.find(b => before.maxStreak < b.days && stats.maxStreak >= b.days);

    /* One event per finished game, from the single place every game ends --
     * board and stack both come through here. */
    trackPlay(won ? 'game_won' : 'game_lost',
      { ...playBase(), tries: state.rounds.length, solved: state.locked.size });
    if (gained) trackPlay('badge_earned', { ...playBase(), badge: gained.id, streak: stats.maxStreak });

    const HEADINGS = { 1: 'You got all greens!', 2: 'Nice recovery!', 3: 'Phew!' };
    const h = document.createElement('h2');
    h.textContent = won ? HEADINGS[state.rounds.length] : 'Oops — maybe tomorrow.';
    /* A win only. A turtle over 'Oops -- maybe tomorrow' would be gloating. */
    if (won) resultEl.appendChild(turtleBox('cheer'));
    resultEl.appendChild(h);

    const sub = document.createElement('p');
    sub.className = 'md-note';
    const what = state.isPractice ? 'Practice round'
      : state.isPreview ? 'Matchdle preview'
      : `Matchdle #${state.dayNumber}`;
    sub.textContent = `${state.puzzle.deckLabel} · ${what} · ${score}`;
    resultEl.appendChild(sub);

    /* Answer first, then the fact, then the squares -- the order Mapdle uses.
     * What you got wrong and what there is to learn both read as part of the
     * result; the share grid is the souvenir and can wait. */
    if (!won) {
      const missed = document.createElement('p');
      missed.className = 'md-note';
      missed.style.marginTop = '10px';
      const names = state.puzzle.pairs
        .map((p, i) => (state.locked.has(i) ? null : display(p.a)))
        .filter(Boolean);
      missed.textContent = `The ones that got away: ${names.join(', ')}.`;
      resultEl.appendChild(missed);
    }

    const fact = factNode();
    if (fact) resultEl.appendChild(fact);

    const grid = document.createElement('div');
    grid.className = 'md-grid';
    grid.textContent = shareGrid();
    grid.style.whiteSpace = 'pre';
    resultEl.appendChild(grid);

    if (gained) {
      const won = document.createElement('div');
      won.className = 'md-fact';
      const label = document.createElement('span');
      label.className = 'md-fact-label';
      label.textContent = 'New badge';
      const title = document.createElement('strong');
      title.className = 'md-fact-subject';
      title.textContent = `\u{1F3C5} ${gained.name}`;
      const line = document.createElement('p');
      line.className = 'md-fact-body';
      line.textContent = `${gained.days} days in a row.`;
      won.append(label, title, line);

      const brag = document.createElement('button');
      brag.className = 'md-btn secondary';
      brag.type = 'button';
      brag.style.marginTop = '10px';
      brag.textContent = 'Brag about it';
      brag.addEventListener('click', async () => {
        trackPlay('badge_share_clicked', { ...playBase(), badge: gained.id });
        const text = [`\u{1F3C5} ${gained.name} \u2014 Matchdle`, gained.brag, SHARE_HOST].join('\n');
        try {
          if (navigator.share) await navigator.share({ text });
          else { await navigator.clipboard.writeText(text); brag.textContent = 'Copied'; }
        } catch { /* dismissed */ }
      });
      won.appendChild(brag);
      resultEl.appendChild(won);
    }

    const actions = document.createElement('div');
    actions.className = 'md-actions';

    const share = document.createElement('button');
    share.className = 'md-btn';
    share.type = 'button';
    share.textContent = 'Share result';
    share.addEventListener('click', async () => {
      trackPlay('share_clicked', { ...playBase(), result: won ? `${state.rounds.length}/${TRIES}` : 'X' });
      const text = shareText();
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); share.textContent = 'Copied'; }
      } catch { /* dismissed */ }
    });
    actions.appendChild(share);

    /* Mapdle keeps the numbers behind a button and the result card short.
     * The stats dialog is one tap away and shows exactly the same thing, so
     * repeating it inline only pushed the fact and the drill link off the
     * bottom of a phone screen. */
    const seeStats = document.createElement('button');
    seeStats.className = 'md-btn secondary';
    seeStats.type = 'button';
    seeStats.textContent = 'See stats';
    seeStats.addEventListener('click', () => window.MDStats && window.MDStats.open());
    actions.appendChild(seeStats);

    resultEl.appendChild(actions);

    const cb = document.createElement('label');
    cb.className = 'md-note';
    cb.style.display = 'block';
    cb.style.marginTop = '10px';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'md-cb-toggle';
    box.checked = colorblindOn();
    box.addEventListener('change', () => setColorblind(box.checked));
    cb.appendChild(box);
    cb.appendChild(document.createTextNode(' Colorblind-friendly squares'));
    resultEl.appendChild(cb);

    /* A practice round isn't tied to tomorrow, so it gets the hand-off at the
     * bottom of the card instead of a countdown -- the same either/or Mapdle
     * makes for its sandbox rounds. */
    if (!state.isPractice) {
      resultEl.appendChild(nextNode());
      startTicking();
    }

    /* Hand off to the study app's Matching Pairs, loaded with the cards that
     * got away on the first try. The app reads this key once and clears it. */
    if (state.puzzle.packId) {
      const missed = (state.firstMisses || []).map(i => state.puzzle.pairs[i]);
      const link = document.createElement('a');
      link.className = 'md-btn md-drill';
      link.href = '../app/?drill=matchdle';
      link.textContent = missed.length
        ? `Practice these ${state.puzzle.deckLabel} cards`
        : `More ${state.puzzle.deckLabel} at Flashcard Flurry`;
      link.addEventListener('click', () => {
        /* The hand-off into the study app, and whether it was offered as a
         * drill of the cards they missed or as a general invitation. */
        track('drill_clicked', { ...playBase(), missed: missed.length });
        try {
          localStorage.setItem('flashcards.matchdle.drill.v1', JSON.stringify({
            date: state.puzzle.date,
            packId: state.puzzle.packId,
            label: state.puzzle.deckLabel,
            missed: missed.map(p => ({ q: p.q, a: p.a })),
            all: state.puzzle.pairs.map(p => ({ q: p.q, a: p.a })),
          }));
        } catch { /* private mode: the app falls back to the deck itself */ }
      });
      resultEl.appendChild(link);
    }

    paintChip();

    if (state.isPractice) {
      const p = document.createElement('p');
      p.className = 'md-note';
      p.style.marginTop = '14px';
      p.appendChild(document.createTextNode("That's the practice round, and none of it was saved. "));
      const back = document.createElement('a');
      /* Keep a tester inside the tester window; everyone else goes to the
       * live page, which before launch is the countdown. */
      back.href = previewing ? './?preview' : './';
      back.textContent = 'Play the real one';
      p.appendChild(back);
      resultEl.appendChild(p);
    }
  }


  Promise.all([
    fetch(SCHEDULE_URL).then(r => r.json()),
    fetch(FACTS_URL).then(r => r.json()).catch(() => ({})),
  ])
    .then(([data, facts]) => {
      state.facts = facts || {};
      const params = new URLSearchParams(location.search);
      const sched = data.schedule;

      /* The practice round ignores today's date and always plays the same
       * fixed puzzle, so the How to Play link behaves the same every time. */
      if (params.has('practice')) {
        const entry = sched.find(p => p.date === PRACTICE_DATE) || sched[0];
        init(entry, 0, true, 'practice:' + entry.date, true);
        return;
      }

      const key = todayKey();
      const beforeLaunch = key < LAUNCH;
      /* Nothing to remember once the real puzzles start. */
      if (!beforeLaunch) {
        try {
          localStorage.removeItem(PREVIEW_KEY);
          localStorage.removeItem(PREVIEW_STATS_KEY);
        } catch { /* ignore */ }
      }

      /* Before launch the puzzle sits behind a countdown, so nobody stumbles
       * onto day one early. ?preview is the tester link: it walks the same
       * dated schedule, so testers get a different puzzle every day instead
       * of day one over and over. */
      if (beforeLaunch && !previewing && countdown(LAUNCH)) return;

      const entry = sched.find(p => p.date === key);
      if (!entry) { outOfPuzzles(sched[sched.length - 1].date); return; }

      if (beforeLaunch) backfillPreviewStats(sched.filter(p => p.date < LAUNCH));
      const number = beforeLaunch ? sched.indexOf(entry) + 1 : dayNumberFor(entry.date);
      init(entry, number, beforeLaunch, beforeLaunch ? 'preview:' + entry.date : key);
    })
    .catch(() => {
      subjectCard.classList.add('is-error');
      subtitle.textContent = "Couldn't load today's puzzle. Try again in a moment.";
    });
})();
