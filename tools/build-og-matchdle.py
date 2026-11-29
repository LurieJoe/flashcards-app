#!/usr/bin/env python3
"""Rebuild og/matchdle.png, the Matchdle share card.

    python3 tools/build-og-matchdle.py

The counts come from matchdle/schedule.json, so the card can't go stale
again -- it said "365 PUZZLES / 12 THEMES" for a while after the schedule
grew to two years and gained two decks.

Needs Pillow (pip install pillow). Fonts: Inter if it's installed,
otherwise the first of a few common faces that is.
"""
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
LAUNCH = '2027-01-01'
OUT = ROOT / 'og' / 'matchdle.png'

W, H, S = 1200, 630, 2                      # S = supersample

BG0, BG1 = (20, 26, 51), (23, 36, 57)
WHITE    = (236, 238, 250)
MUTED    = (105, 116, 147)
SOFT     = (148, 163, 184)
LINE     = (46, 54, 88)
GREEN    = (78, 196, 154)
GREEN_D  = (60, 140, 114)
INDIGO   = (79, 70, 229)

# First one present wins. macOS first, since that is where this is run;
# the Linux paths let it work in a container too. The card was drawn with
# Inter -- anything else shifts the spacing slightly but still lays out.
FACES = {
    'bold': ['/System/Library/Fonts/Supplemental/Arial Bold.ttf',
             '/System/Library/Fonts/Supplemental/Helvetica.ttc',
             '/Library/Fonts/Arial Bold.ttf',
             '/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf',
             '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
             '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
    'reg':  ['/System/Library/Fonts/Supplemental/Arial.ttf',
             '/System/Library/Fonts/Helvetica.ttc',
             '/usr/share/fonts/opentype/inter/Inter-Regular.otf',
             '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
             '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'],
    'mono': ['/System/Library/Fonts/Menlo.ttc',
             '/System/Library/Fonts/Supplemental/Courier New Bold.ttf',
             '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
             '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf'],
}

def font(kind, size):
    for path in FACES[kind]:
        if Path(path).exists():
            return ImageFont.truetype(path, size * S)
    sys.exit(f'no usable {kind} font found; add one to FACES in {Path(__file__).name}')

def tracked(d, xy, text, f, fill, extra):
    """Letter-spaced text; PIL has no tracking of its own."""
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=f, fill=fill)
        x += d.textlength(ch, font=f) + extra * S
    return x

def main():
    sched = json.loads((ROOT / 'matchdle' / 'schedule.json').read_text())['schedule']
    puzzles = sum(1 for e in sched if e['date'] >= LAUNCH)
    themes = len({e['deckLabel'] for e in sched})

    img = Image.new('RGB', (W * S, H * S), BG0)
    px = img.load()
    for y in range(H * S):
        for x in range(0, W * S, 4):
            t = (x / (W * S)) * 0.6 + (y / (H * S)) * 0.4
            c = tuple(round(BG0[i] + (BG1[i] - BG0[i]) * t) for i in range(3))
            for k in range(4):
                if x + k < W * S:
                    px[x + k, y] = c
    d = ImageDraw.Draw(img)
    def S_(v): return round(v * S)

    # ---- the mark, same 2x2 grid as the app icon ----
    d.rounded_rectangle([S_(72), S_(62), S_(126), S_(116)], radius=S_(14), fill=INDIGO)
    t, g = S_(16), S_(5)
    x0, y0 = S_(81), S_(71)
    for row in range(2):
        for col in range(2):
            x = x0 + col * (t + g)
            y = y0 + row * (t + g)
            d.rounded_rectangle([x, y, x + t, y + t], radius=S_(4),
                                fill=WHITE if row == 0 else (74, 222, 128))

    d.text((S_(146), S_(68)), 'Matchdle', font=font('bold', 34), fill=WHITE)
    wm = font('bold', 34)
    d.text((S_(146) + d.textlength('Matchdle', font=wm), S_(68)), '.', font=wm, fill=GREEN)

    f_small = font('mono', 13)
    label = 'FROM FLASHCARD FLURRY'
    width = sum(d.textlength(c, font=f_small) + 2 * S for c in label)
    tracked(d, (S_(1128) - width, S_(85)), label, f_small, MUTED, 2)

    # ---- headline ----
    d.text((S_(72), S_(210)), 'Five pairs.',  font=font('bold', 76), fill=WHITE)
    d.text((S_(72), S_(300)), 'Three tries.', font=font('bold', 76), fill=SOFT)
    d.text((S_(72), S_(412)), 'A new puzzle, and a new theme, every day.',
           font=font('reg', 19), fill=SOFT)

    # ---- the board, two solved rows and three still open ----
    for row in range(5):
        y = S_(172 + row * 54)
        solved = row < 2
        for col in range(2):
            x = S_(724 + col * 198)
            d.rounded_rectangle([x, y, x + S_(179), y + S_(40)], radius=S_(9),
                                outline=GREEN if solved else LINE, width=S_(1.5))
            bar_w = S_(96 if (row + col) % 2 == 0 else 78)
            by = y + S_(17)
            d.rounded_rectangle([x + S_(28), by, x + S_(28) + bar_w, by + S_(7)],
                                radius=S_(3), fill=GREEN_D if solved else LINE)

    d.line([S_(72), S_(488), S_(1128), S_(488)], fill=LINE, width=S_(1))

    # ---- the counts, read from the schedule ----
    f_num, f_lab = font('bold', 30), font('mono', 12)
    for x, value, caption in [(72, str(puzzles), 'PUZZLES'),
                              (196, str(themes), 'THEMES'),
                              (316, 'Free', 'NO ACCOUNTS')]:
        d.text((S_(x), S_(522)), value, font=f_num, fill=WHITE)
        tracked(d, (S_(x), S_(562)), caption, f_lab, MUTED, 1.5)

    f_url = font('mono', 21)
    url = 'flashcardflurry.com/matchdle'
    d.text((S_(1128) - d.textlength(url, font=f_url), S_(522)), url, font=f_url, fill=WHITE)
    f_decks = font('reg', 15)
    decks = 'Flags · Capitals · Languages · Books · Films'
    d.text((S_(1128) - d.textlength(decks, font=f_decks), S_(560)), decks,
           font=f_decks, fill=MUTED)

    OUT.parent.mkdir(exist_ok=True)
    img.resize((W, H), Image.LANCZOS).save(OUT)
    print(f'wrote {OUT.relative_to(ROOT)}  ({puzzles} puzzles, {themes} themes)')

if __name__ == '__main__':
    main()
