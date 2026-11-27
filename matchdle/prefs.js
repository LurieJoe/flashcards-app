'use strict';
/* Shared look-and-feel preferences for Flashcard Flurry pages that don't run
 * app.js — right now that's Matchdle.
 *
 * The study app keeps preferences PER PROFILE (flashcards.p.<id>.<suffix>) so
 * a shared tablet gives each person their own theme, font size, and settings.
 * This reads the same keys, so a player who set dark mode and large text in
 * the app gets them here without setting anything twice.
 *
 * Loaded BLOCKING in <head> on purpose: setting the attributes after first
 * paint would flash the wrong theme.
 */

(function () {
  const REGISTRY = 'flashcards.profiles.v1';

  function activeProfileId() {
    try {
      const reg = JSON.parse(localStorage.getItem(REGISTRY) || 'null');
      return reg && reg.activeId ? reg.activeId : null;
    } catch { return null; }
  }

  /* Falls back to the app's legacy un-namespaced shape, which is what a
   * browser that has never opened the study app will have. */
  function key(suffix) {
    const id = activeProfileId();
    return id ? `flashcards.p.${id}.${suffix}` : `flashcards.${suffix}`;
  }

  function get(suffix, fallback) {
    try {
      const v = localStorage.getItem(key(suffix));
      return v === null ? fallback : v;
    } catch { return fallback; }
  }

  /* Two kinds of preference, deliberately handled differently — the same split
   * Mapdle uses with Geography Gym:
   *
   *   LOOKS (theme, accent) inherit from the study app, but a local choice
   *   made here wins. Someone can reasonably want a dark daily puzzle and a
   *   light study app.
   *
   *   ACCESSIBILITY (colorblind, contrast, font size) is ONE setting shared
   *   both ways, with no local override. A person's eyes don't change between
   *   pages, and a per-page override would just be a trap. */
  const OWN_PREFIX = 'matchdle:';

  function getLook(suffix, fallback) {
    try {
      const own = localStorage.getItem(OWN_PREFIX + suffix);
      if (own !== null) return own;
    } catch { /* fall through to the inherited value */ }
    return get(suffix, fallback);
  }

  function setLook(suffix, value) {
    try { localStorage.setItem(OWN_PREFIX + suffix, value); } catch { /* ignore */ }
  }

  function set(suffix, value) {
    try { localStorage.setItem(key(suffix), value); } catch { /* private mode */ }
  }

  const bool = (suffix, fallback) => get(suffix, fallback ? '1' : '0') === '1';

  function prefersDark() {
    try { return window.matchMedia('(prefers-color-scheme: dark)').matches; }
    catch { return false; }
  }

  /* Mirrors applyTheme() and applyFont() in app.js. Keep in step if those
   * grow another attribute. */
  function apply() {
    const root = document.documentElement;
    const mode = getLook('theme', 'system');
    root.setAttribute('data-theme', mode);
    root.setAttribute('data-accent', getLook('accent', 'indigo'));
    root.setAttribute('data-contrast', bool('pref.highContrast', false) ? 'high' : 'normal');
    root.setAttribute('data-font', get('pref.font', 'default'));

    /* The attributes above are what actually matter, so nothing below may be
     * allowed to throw past them -- this runs blocking in <head>. */
    try {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (!meta) return;
      const dark = mode === 'dark' ||
        (mode === 'system' && prefersDark());
      const high = bool('pref.highContrast', false);
      meta.setAttribute('content',
        high ? (dark ? '#000000' : '#ffffff') : (dark ? '#0f172a' : '#f8fafc'));
    } catch { /* cosmetic only */ }
  }

  /* Published first: the rest of the page reads preferences through this, and
   * a failure while applying the theme must not take the API down with it. */
  window.MDPrefs = { key, get, set, bool, getLook, setLook, apply };

  try { apply(); } catch { /* page still renders, just unthemed */ }

  /* Follow the OS while the player is on "System", same as the app does. */
  try {
    window.matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => { if (getLook('theme', 'system') === 'system') apply(); });
  } catch { /* older browsers, or no matchMedia */ }
})();
