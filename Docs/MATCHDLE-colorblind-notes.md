# Shared look-and-feel preferences

Matchdle doesn't run `app.js`, so without this it would ignore every setting a
player had chosen in Flashcard Flurry — showing light theme and default text to
someone who had picked dark and extra-large.

`matchdle/prefs.js` reads the study app's own preference storage and applies
the same attributes to `<html>` that `applyTheme()` and `applyFont()` do:

| attribute       | key suffix           | default   |
|-----------------|----------------------|-----------|
| `data-theme`    | `theme`              | `system`  |
| `data-accent`   | `accent`             | `indigo`  |
| `data-contrast` | `pref.highContrast`  | `normal`  |
| `data-font`     | `pref.font`          | `default` |
| (colorblind)    | `pref.colorblind`    | off       |

It loads **blocking in `<head>`** on purpose: setting these after first paint
would flash the wrong theme.

## Key resolution

1. `flashcards.p.<activeId>.<suffix>` — active profile from `flashcards.profiles.v1`
2. `flashcards.<suffix>` — the app's legacy global shape, for a browser that
   has never opened the study app
3. Booleans are `'1'` / `'0'`, matching `prefBool()` in `app.js`

Per-profile is deliberate and matches the app: a shared tablet gives each
person their own theme, text size, and settings. Colorblindness is a property
of a person, so it travels with the profile rather than the device.

## To add the colorblind toggle to Flashcard Flurry's settings

Three edits in `app/app.js`, all alongside the existing `pref.highContrast`:

1. Add `'pref.colorblind'` to `PROFILE_SUFFIXES` (near line 84) so it travels
   with a profile on export, import, and profile switch.
2. Add `'pref.colorblind': 'flashcards.pref.colorblind'` to `LEGACY_GLOBAL`
   (near line 94) so an existing single-profile install keeps its setting.
3. Add a getter beside `highContrast` in `PREF` (near line 2893):
   `get colorblind() { return K('pref.colorblind'); },`
   then a checkbox in the settings panel wired exactly like the high-contrast
   one (near line 3011), storing `'1'` / `'0'`.

Nothing in Matchdle changes when that lands — it already reads the key.

## The same job for Geography Gym and Mapdle

Same shape, different repo. Mapdle already has a colorblind mode; Geography
Gym doesn't, and the two don't share a theme the way these now do. The work is:
pick one key prefix for that origin, have both pages read it, and load it
blocking in `<head>` so there's no flash.

Note the two domains stay separate. `geographygym.com` can't read
`flashcardflurry.com`'s localStorage, so a player sets their preferences once
per site. That's a browser rule, not something to work around.
