/*
 * measure-eligibility.js — regenerates the MEASURED_INELIGIBLE block in
 * tools/build-tiers.mjs.
 *
 * Node has no DOM, so eligibility cannot be computed at build time. Flashcard
 * Flurry decides it by rendering each side into a hidden .match-tile and
 * checking for overflow, which depends on viewport width and the player's
 * font setting. Matchdle's daily puzzle is fixed and shared, so it must be
 * valid at the WORST supported case, not at whatever screen you tested on.
 *
 * HOW TO RUN
 *   1. Open https://flashcardflurry.com/app/ in a desktop browser.
 *   2. Open the console (Cmd+Option+J).
 *   3. Paste this whole file and press Return.
 *   4. Copy the printed block into build-tiers.mjs.
 *
 * It does not resize your window — it measures at a forced 140px tile, which
 * is what a 320px phone produces. Your own screen size doesn't affect it.
 */

(async () => {
  const TILE_PX = 140;            // 320px screen: (320 - 41) / 2
  const FONT = 'xl';              // largest font setting, --fscale 1.45

  // Which source key each deck is tiered on, and how to recover it from a card.
  const DECKS = {
    flags:         { pack: 'world-flags',             key: c => compactAnswerText(c.a) },
    worldCapitals: { pack: 'world-capitals',          key: c => (c.q.match(/^Capital of (.+)\?$/) || [])[1] },
    usCapitals:    { pack: 'us-capitals',             key: c => (c.q.match(/^Capital of (.+)\?$/) || [])[1] },
    usStates:      { pack: 'us-states-abbreviations', key: c => (c.q.match(/abbreviation for (.+)\?$/) || [])[1] },
  };

  if (!window.TOPIC_PACKS) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'generators.js';
      s.onload = res;
      s.onerror = rej;
      document.head.appendChild(s);
    });
  }

  const prevFont = document.documentElement.getAttribute('data-font');
  document.documentElement.setAttribute('data-font', FONT);
  const el = getMatchMeasureEl();
  const fits = text => {
    el.style.setProperty('width', TILE_PX + 'px', 'important');
    renderRich(el, text);
    return el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
  };

  const lines = [];
  const unresolved = [];
  for (const [deck, { pack, key }] of Object.entries(DECKS)) {
    const p = window.TOPIC_PACKS.find(x => x.id === pack);
    if (!p) { unresolved.push(`pack "${pack}" not found`); continue; }
    const bad = [];
    for (const c of p.all()) {
      const ok = normalizeMatchValue(c.q) && normalizeMatchValue(c.a)
        && fits(c.q) && fits(compactAnswerText(c.a));
      if (ok) continue;
      const k = key(c);
      if (k) bad.push(k);
      else unresolved.push(`${deck}: could not extract a key from ${JSON.stringify(c.q)}`);
    }
    lines.push(`  ${deck}: ${JSON.stringify(bad)},`);
  }

  el.style.removeProperty('width');
  document.documentElement.setAttribute('data-font', prevFont || 'default');

  console.log(
    `/* measured ${new Date().toISOString().slice(0, 10)} at ${TILE_PX}px tile, font "${FONT}" */\n` +
    `const MEASURED_INELIGIBLE = {\n${lines.join('\n')}\n};`
  );
  if (unresolved.length) {
    console.warn('Needs attention — card format may have changed:\n  ' + unresolved.join('\n  '));
  }
})();
