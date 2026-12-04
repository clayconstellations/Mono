# Mono

A track starter. It deals one task at a time, chosen at random from a fixed plan of points, and the player puts all their creativity into that one card. When every point is done or skipped, the song has an A, B and C section with drums, bass, chords and lead, each with a variation and a fill, ready to export and finish elsewhere. The original brief is `docs/design.md` (living version, which may be newer: https://claude.ai/artifact/9dMfjmXXbQoUwZnVDRXR44); where it describes an endless deck that builds a whole song, the "Revision" note at its top and this file win.

## Workflow

- Edit `web/core.js`, `web/ui.js` and `web/template.html`, never `mono.html` directly.
- After any edit, run `python3 web/build.py` and commit the regenerated `mono.html` and `dist/mono-artifact.html` alongside the sources.
- Testing on a phone: republish `mono.html` (as `index.html`) to the private claude.ai artifact https://claude.ai/artifact/89GXjBrgpTGS94MYfbtVZg. It declares `db`, `user` and `downloads`. Opening `mono.html` from Files or a chat preview doesn't run scripts.
- Tests: `node --test web/test/*.test.js`. Add tests for any change to `core.js` logic.
- `core.js` ends with a Node `module.exports` block, introduced by the `// --- Node export` marker; `build.py` cuts at that marker. Keep the marker and add new exports there.
- `core.js` must stay free of DOM/Canvas code. It is the portable model layer (iOS, MIDI and plugin versions later). In the page, its top-level names are globals that `ui.js` uses directly.
- `window.__mono` exposes the song, `finish`, `skipCard`, `previewSong`, `exportSong` and the monitor state for browser tests.

## The plan and the deck (invariants)

- `buildPlan(rng)` lays out the song's points once, in `song.plan`: tempo, key, swing; a sound card for each drum group (kick, snare, hats, perc) and each synth track; for each of A, B and C a beat, chords, bassline, melody, variation and fill (plus the chords' rhythm, once, in A); four effects; one each of accents, locks, LFO and ties; levels, order and name. Each point is dealt once and ends `done` or `skipped`. Nothing returns to a part the player has settled.
- A task is a `task({...})` in `core.js` with `ready(song, target)`, `mode`, optional `kind`, `resolve`, `gen` and `commit`. `commit` is the only place a card writes the song, and it writes only that task's one part. The card's screen (`TOOLS[id]` in `ui.js`) offers nothing else.
- `ready` keeps cards in a sensible order without fixing it: swing waits for a pattern with several off-beat sixteenths (`swingable`); fills, accents, locks and ties wait for the notes they act on; a variation waits for its section's material; Order waits for every variation point and at least four clips. A prerequisite the app can make doesn't block a card (a chord card gives the chords track a sustained hit to play on).
- Drawing (`deal`): weight the ready points with `pointWeight` (material first, tempo and key early, polish and mix late, a strong pull toward the track the last card worked on) and never deal the same task twice in a row while anything else is ready. When nothing is ready the song is finished (`song.done`, `song.ended`).
- B and C open (`unlock`) as copies of A once A's material points are settled, so their cards reshape a copy and Skip keeps A's version.
- A card that edits existing material starts from that material and never regenerates it. Sound cards never use a demo pattern: they audition the sound itself (pad, and on every knob move when the loop isn't already playing that track).
- Every card can be skipped (`skip`, free). Done on a part card (beat, fill, chord rhythm, bassline, melody) with nothing on it is unavailable; only Skip leaves it empty. Helpers: one per `HELPER_EVERY` (4) completed cards. Pass (`pass`) puts the card back for later; Reroll (`reroll`) gives the same card a new seed.
- Every draw is seeded from `song.rng`, a stream that lives in the song, so a saved song replays and a seed reproduces a whole path. Never use `Math.random` in `core.js`. Card generators take the card's own `seed`.
- Run mode ends (`song.ended`) after `RUN_CARDS` cards of `RUN_SECS` each.
- `song.current` is the card on screen, with its draft (`card.draft`) and choice (`card.result`). It is saved, so a reload resumes mid-card. Drafts must survive JSON (no `undefined` as a value).
- Shelved until designed: Resample (the track exists in the model but has no cards and is hidden).

## Song model and editing rules (invariants)

- Tracks: `LIVE` (drums, bass, chords, lead) are the ones the plan fills. A track's role never changes.
- Patterns are per track per section: `{len: 16|32|64, lanes, notes, fill}`. Drums have one lane per drum (`DRUM_LANES`); the other tracks have one lane. A step is `null` (a pitched note holds), `{v, tie?, slide?, locks?}` (a hit) or `{r: 1}` (a rest). Sections are `SECTION_BARS` (4) bars and patterns loop through them; a fill replaces the last bar.
- Notes are kept apart from rhythm: the k-th hit plays `notes[k % notes.length]` (`noteForHit`). The bassline and melody cards edit both together as cells (`patternCells`, `writeCells`).
- Melodies store scale degrees `{s}`, so a key or scale change carries them. Bass stores chord tones `{c, o}`, resolved against the section's chord at that step (`chordAt`, one chord per bar). Chords store a root degree and a diatonic shape (`SHAPES`), so they follow key and scale too.
- Locks, accents and ties belong to steps that have notes; their cards show only those steps. `reshapeLane` keeps the locks of steps that are still hits.
- A tie carries the previous note on without a new strike (bending to the new pitch); a slide strikes and glides from the previous pitch.
- A variation is the section with some tracks muted (`section.alt.mutes`), played as a second clip `X'`. Nothing the player made is deleted. `song.order` is a free list of clip ids, repeats allowed.
- The playback plan (`planSong`) is the single source of timing for live play and export. Each event carries its sound with locks and LFOs already applied (read once, at the strike).
- The preview is the song with the current card committed to a copy (`previewSong` in `ui.js`), so the loop always plays what Done would keep. It loops the card's own clip; any edit returns to it.
- Effects update in place (`buildFx(...).set`); `Engine.rebuild` only rebuilds a chain when its list of types changes. Effect offers fit the track (`FX_ROLE`), plus one wild.

## Generators

- Every option set covers a wide range, and `offer()` leans n-1 options toward `song.profile` (bright, dens, complex, energy; updated by `learn` on commit) while keeping them apart from each other. The last option is always wild and ignores the profile.
- Given material comes from the same generators. Reroll regenerates it with a fresh seed.

## Engines

- For now: compact WebAudio voices in `core.js` (`playSynth`, `playDrum`, `buildFx`) behind `Engine`. The ports of Tessera's synth, Pixy's and Drumroll's drums and Orbital's effect chain replace them behind the same `Engine.play(event, time)` call.
- Export renders `song.order` once for the mix and once for every stem (`Engine(ctx, song, {only})`, which mutes the other tracks), as a zip of WAVs through the `downloads` capability when it's there. The offline render makes voices a second ahead (`renderPlan`); scheduling a whole song's voices at once is many times slower.

## Design rules (template.html, ui.js)

- One card fills the screen: the task name on top, under it what it applies to in plain words (track · part · section), its one tool in the middle, then the die, Skip and Done along the bottom, the same frame every time.
- Header, fixed on every card: play/stop, tempo and swing readouts (lit when a card is editing them), helpers with Pass and Reroll, export, new song.
- Strip: the four tracks, each with global Mute and Solo (for listening only: not saved, not exported); the clips (yellow = the one this card works on, cyan = another one being listened to; tap to listen, tap again to go back); then the path of cards played so far (dashed = skipped or passed).
- Don't show what can't be used: no disabled lanes, no steps without notes.
- Controls stay in fixed positions; nothing grows, shrinks or moves. No scrolling at phone width (430px, and check 667px tall). Use knobs and drag boxes, never +/− buttons. Icons over words on buttons. No explanatory text on screen. Short, name-like titles.
- Randomizing uses the die slider: drag further for more; each move restores the draft from before the drag and re-rolls with the same seeded draws, so it previews live; release to keep. A tool opts in by defining `roll(card, strength, rng)`. A small die face on an option marks the wild one.
- Look: Pixy and Orbital's language without the star chart. Raised `.cap` keys and knobs; Oxanium for titles (`--font-head`), Chakra Petch for UI (`--font-ui`), JetBrains Mono for values. Yellow (`--hold`) means on or selected, cyan (`--now`) is the playhead. Category colours (`--c-*`) and glyphs (`GLYPH` in ui.js) stay clear of both. The background is a plain console surface.
- Check both light and dark themes at 430px.
