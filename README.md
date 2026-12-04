# Mono

A music-making app that shows one task at a time, dealt at random from everything the song could take next. You put all your creativity into that one card, and step by step you still build a full arrangement, reached in a different order every time.

- `docs/design.md`: the brief.
- `web/`: sources (`core.js` model, deck, generators and engines; `ui.js` the card screens; `template.html` the shell). Build with `python3 web/build.py`; test with `node --test web/test/*.test.js`.
- `mono.html`: the built single-file app. `dist/mono-artifact.html`: the same, for a claude.ai artifact.
