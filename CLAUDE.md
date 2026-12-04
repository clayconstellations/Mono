# Mono

A music-making app that deals one task at a time, chosen at random from everything the song could take next. The player puts all their creativity into that one card. The brief is `docs/design.md`. Its living version (which may be newer) is https://claude.ai/artifact/9dMfjmXXbQoUwZnVDRXR44.

## Workflow

- Edit `web/core.js`, `web/ui.js` and `web/template.html`, never `mono.html` directly.
- After any edit, run `python3 web/build.py` and commit the regenerated `mono.html` and `dist/mono-artifact.html` alongside the sources.
- Testing on a phone: republish `mono.html` (as `index.html`) to the private claude.ai artifact https://claude.ai/artifact/89GXjBrgpTGS94MYfbtVZg. It declares `db`, `user` and `downloads`. Opening `mono.html` from Files or a chat preview doesn't run scripts.
- Tests: `node --test web/test/*.test.js`. Add tests for any change to `core.js` logic.
- `core.js` ends with a Node `module.exports` block, introduced by the `// --- Node export` marker; `build.py` cuts at that marker. Keep the marker and add new exports there.
- `core.js` must stay free of DOM/Canvas code. It is the portable model layer (iOS, MIDI and plugin versions later). In the page, its top-level names are globals that `ui.js` uses directly.
- `window.__mono` exposes the song, `finish`, `previewSong` and `exportSong` for browser tests.

## The deck (invariants)

- A task is a `task({...})` in `core.js` with `targets(song)`, `mode`, optional `kind`, `gen` and `commit`. `commit` is the only place a card writes the song, and it writes only that task's one part. The card's screen (`TOOLS[id]` in `ui.js`) offers nothing else.
- Drawing (`deal`):
  1. List every task with at least one eligible target. A prerequisite the app can make doesn't block a card; `commit` makes it (a chord card on an empty song also gives the chords track a sustained hit to play on; a melody or bassline card on an empty track gives it a rhythm; a new pitched rhythm comes with notes).
  2. Drop `song.lastTask`, the task just dealt, whatever it targeted. A Pass also counts as dealt.
  3. Weight the rest with `taskWeight` (phase blend from `progress`, follow-on boost from `follows`, Pick/Judge after a long Make, Name's slow rise, making leaning toward empty tracks). Then pick a target with `targetWeight`.
  4. Nothing is ever fully excluded by phase: every weight has a floor.
- Every draw is seeded from `song.rng`, a stream that lives in the song, so a saved song replays and a seed reproduces a whole path. Never use `Math.random` in `core.js`. Card generators take the card's own `seed`.
- Helpers: one per `HELPER_EVERY` (4) completed cards, kept in `song.helpers`, never carried to another song. Pass (`pass`) deals another card; Reroll (`reroll`) gives the same card a new seed.
- Open mode is complete (`songComplete`) when every track has material, Resample included (it needs a bounce source). `song.done` is set once; dealing carries on. Run mode ends (`song.ended`) after `RUN_CARDS` cards of `RUN_SECS` each.
- `song.current` is the card on screen, with its draft (`card.draft`) and choice (`card.result`). It is saved, so a reload resumes mid-card.

## Song model and editing rules (invariants)

- Five fixed tracks (`TRACK_IDS`). A role guides offers but never restricts the player. A track's role never changes.
- Patterns are per track per section: `{len: 16|32|64, lanes, notes, fill}`. Drums have one lane per drum (`DRUM_LANES`); the other tracks have one lane. A step is `null` (a pitched note holds), `{v, tie?, slide?, locks?}` (a hit) or `{r: 1}` (a rest). Sections are `SECTION_BARS` (4) bars and patterns loop through them; a fill replaces the last bar.
- Notes are kept apart from rhythm: the k-th hit plays `notes[k % notes.length]` (`noteForHit`). A reshaped rhythm therefore keeps note order and cycles when there are more hits than notes.
- Melodies store scale degrees `{s}`, so a key or scale change carries them. Bass and other chord-followers store chord tones `{c, o}`, resolved against the section's chord at that step (`chordAt`, one chord per bar). Chords store a root degree and a diatonic shape (`SHAPES`), so they follow key and scale too.
- Locks belong to step positions. `reshapeLane` keeps the locks of steps that are still hits and drops the locks of removed steps.
- Subtraction only happens as variation: a Variation card mutes tracks in the new section. Nothing the player made is deleted outright.
- The playback plan (`planSong`) is the single source of timing for live play, the Resample bounce and export. Each event carries its sound with locks and LFOs already applied (read once, at the strike).
- The preview is the song with the current card committed to a copy (`previewSong` in `ui.js`), so the loop always plays what Done would keep. A sound card on an empty track plays a demo phrase in the preview only.

## Generators

- Every option set covers a wide range, and `offer()` leans n-1 options toward `song.profile` (bright, dens, complex, energy; updated by `learn` on commit) while keeping them apart from each other. The last option is always wild and ignores the profile.
- Given material comes from the same generators. Reroll regenerates it with a fresh seed.

## Engines

- First build: compact WebAudio voices in `core.js` (`playSynth`, `playDrum`, `playSlice`, `buildFx`) behind `Engine`. The ports of Tessera's synth, Pixy's and Drumroll's drums and Orbital's effect chain replace them behind the same `Engine.play(event, time)` call.
- Export renders one plan for the mix and for every stem (`Engine(ctx, song, {only})`, which mutes the other tracks), as a zip of WAVs through the `downloads` capability when it's there.

## Design rules (template.html, ui.js)

- One card fills the screen: the task name on top, its one tool in the middle, the die bottom-left and Done bottom-right, the same frame every time. New cards are dealt (flip in); finished ones leave.
- Header, fixed on every card: play/stop, tempo and swing readouts (lit when a card is editing them), helpers with Pass and Reroll, export, new song.
- Strip: sections × tracks (tap a section to hear it, tap again to go back to the card's section; hold a track to solo it), then the path of cards played so far (dashed = passed).
- Controls stay in fixed positions; nothing grows, shrinks or moves. No scrolling at phone width (430px). Use knobs and drag boxes, never +/− buttons. Icons over words on buttons. No explanatory text on screen. Short, name-like titles.
- Randomizing uses the die slider: drag further for more; each move restores the draft from before the drag and re-rolls with the same seeded draws, so it previews live; release to keep. A tool opts in by defining `roll(card, strength, rng)`.
- Look: Pixy and Orbital's language without the star chart. Raised `.cap` keys and knobs; Oxanium for titles (`--font-head`), Chakra Petch for UI (`--font-ui`), JetBrains Mono for values. Yellow (`--hold`) means on or selected, cyan (`--now`) is the playhead. Category colours (`--c-*`) and glyphs (`GLYPH` in ui.js) stay clear of both. The background is a plain console surface.
- Check both light and dark themes at 430px.
