# Mono

An acid-track starter that shows one task at a time, dealt at random from a fixed plan. You put all your creativity into that one card, and 33 cards later you have an A, B and C part for a drum machine and a 303-style bass, each with a variation and a fill, to arrange, play, edit and export.

- `docs/design.md`: the brief, with a revision note on top.
- `web/`: sources (`core.js` model, deck, generators and engines; `ui.js` the card screens; `template.html` the shell). Build with `python3 web/build.py`; test with `node --test web/test/*.test.js`.
- `mono.html`: the built single-file app. `dist/mono-artifact.html`: the same, for a claude.ai artifact.
