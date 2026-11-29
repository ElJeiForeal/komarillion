# Komarillion

A pixel-art quiz game set in Komarovi school. Answer Georgian-language
questions about the school to climb from the ground floor into space. Each
answer earns a title, points, and height — reach the stars to become a
**კომაროველი**.

No build step, no dependencies: plain HTML, CSS and JavaScript.

## Run it

The game fetches question and settings files, so it must be served over HTTP
(opening `index.html` directly from disk will show a warning).

```bash
python3 serve.py
# then open http://localhost:8000
```

Any static server works, e.g. `npx serve .` or `php -S localhost:8000`.

## How to play

- Press **DAILY QUESTIONS** to start a run of `MaxQuestionAmount` questions.
- Type an answer and press **Enter** (or **SUBMIT**) within the time limit.
- Close answers trigger an autocorrect confirmation — submit again to accept.
- Each answer maps to a rarity tier, which awards points and height:

  | Title | Points | Height |
  | --- | ---: | ---: |
  | საჯარო სკოლელი | 10 | 100 m |
  | ვეკუელი | 30 | 300 m |
  | საშაბათოს მოსწავლე | 60 | 600 m |
  | საღამო სკოლელი | 100 | 1000 m |
  | კომაროველი | 500 | 5000 m |

- **M** toggles sound. The game-over screen shows every accepted answer for
  each question, filterable by tier.

Questions are chosen with a date-seeded shuffle, so everyone gets the same
order on a given day.

## Project layout

```
index.html              UI markup
style.css               Layout, pixel styling, mobile breakpoints
main.js                 Game loop, canvas renderer, timer, state, audio
fuzzy.js                Answer matching (window.findClosestAnswer)
serve.py                Local static server
questions/              q1.txt … q32.txt (active question bank)
questions/QUESTIONSOLD/ Archived questions (not loaded)
Assets/settings.conf    Game settings
Assets/Fonts/           Press Start 2P + Noto Sans Georgian (+ licences)
Assets/SFX/             Sound effects
```

## Settings

`Assets/settings.conf`:

```ini
AvailableQuestions=32   # how many qN.txt files exist (1..N)
TimePerQuestion=25      # seconds per question
MaxQuestionAmount=7     # questions per run
```

## Adding a question

Create `questions/qN.txt` (N = next number) and raise `AvailableQuestions`
to match. Format:

```
!?!"Question text goes here"
0[
answers worth 10 points
]
1[
answers worth 30 points
]
2[
answers worth 60 points
]
3[
answers worth 100 points
]
4[
answers worth 500 points
]
```

Tiers may be omitted if a question has no answers at that difficulty.
Matching ignores case, accents, punctuation and word order, tolerates typos,
and converts Georgian typed on a Latin keyboard layout.

## Troubleshooting

- **"Cannot load questions from file://"** — run `python3 serve.py` and use the
  printed `http://` URL.
- **No sound** — check the speaker button (bottom right) or press **M**;
  browsers also block audio until you interact with the page.
- **Missing sounds/fonts** — all referenced files live in `Assets/SFX/` and
  `Assets/Fonts/`; the browser console warns about anything that fails to load.
