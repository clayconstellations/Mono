# Mono

A track starter that shows one task at a time, dealt at random from a fixed plan. You put all your creativity into that one card, and about forty cards later you have an A, B and C section with drums, bass, chords and lead, each with a variation and a fill, reached in a different order every time.

- `docs/design.md`: the brief, with a revision note on top.
- `web/`: sources (`core.js` model, deck, generators and engines; `ui.js` the card screens; `template.html` the shell). Build with `python3 web/build.py`; test with `node --test web/test/*.test.js`.
- `mono.html`: the built single-file app. `dist/mono-artifact.html`: the same, for a claude.ai artifact.
