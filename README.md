# Mono

An acid-track starter that shows one task at a time, dealt at random from a fixed plan. You put all your creativity into that one card. The cards make loops and sounds for a drum machine and a 303-style bass, and a few typed words for a synthesized voice to say in time; 25 cards later the app arranges them into a track (drop-outs, filter and sound movement and echo included) that you can play, edit loop by loop and export.

- `docs/design.md`: the brief, with a revision note on top.
- `web/`: sources (`core.js` model, deck, generators and engines; `ui.js` the card screens; `template.html` the shell). Build with `python3 web/build.py`; test with `node --test web/test/*.test.js`.
- `mono.html`: the built single-file app. `dist/mono-artifact.html`: the same, for a claude.ai artifact.
