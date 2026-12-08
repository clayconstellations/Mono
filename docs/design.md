# Mono — Handoff Brief

> **Revision 15.** 16 points: two one-bar beats, one fill, one set of drum sounds, two basslines. The arranger makes more of them: drums borrowed between the beats more often, sections with less of the drums' sound (less drive, shorter, duller), more polymetric loops and more bars spliced from both lines at any cut of four steps or more. No tapping card. The map draws what every section plays, with a playhead, and has a key for every setting. The strip is only the track boxes, with a level knob. A card lifts any mute or solo that would hide it. Typed text is in capitals. Drive bends harder.
>
> **Revision 14.** The voice card has four keys for which bars of four the phrase speaks in (the arranger no longer chooses that). Export opens a sheet: master, stems or both. Keys and knobs are drawn as solid objects (a swept side, straight at the corners). The slosh drains away and leaves the sliders standing. Pong writes three to five notes a crossing, so a rally fills the line gradually. Keyboard keys are one size.
>
> **Revision 13.** The app has its own keys: no system keyboard anywhere. The voice gets a Human knob (0 is the plain robot) and its phrase keeps to the bars (one, two or four, starting again on the bar line); the arranger can have it speak only one turn in two or four. The intro may start on a lower filter than the player set, held or opening. Pong writes steps for as long as the rally lasts, out and back; Morse keeps the last letters that fit. The drum sounds wait for a beat; the key card offers four different scales; swing tops out at 69; the bar before a change rarely loses notes.
>
> **Revision 12.** 21 points: no hats card (a Pattern knob in the hats' row of the drum sounds card turns through 129 presets) and no sweep card (the arranger moves the filter from the bass sound's own cutoff, by an amount per section, usually lower where the drums are sparse, and often just holds the player's setting). Reroll is free and unlimited; its key is the die, square, the same size as Done; a reroll never changes the card's line. The voice gains Decay, Size, Breath, Crush and Ring, a softer buzz, stress and questions, and an option to speak the phrase freely off the grid. The date's fields are labelled.
>
> **Revision 11.** 23 points: no transpose card, and no separate accents-and-slides cards (the bassline cards have those rows). Odd ways in: the arpeggiator, the tapped bassline and tilt are gone; a new one, "Grab some acid.", freezes sloshing acid into a bassline; the date has three fields; Pong's bat is a rectangle in the highlight colour; the playhead shows on the odd cards. The voice no longer speaks through the bassline: it has a pitch and a Talk amount (speech-like pitch movement). Less level trim on the bass drive; the glue is level-matched. New lines on every card.
>
> **Revision 10.** A tom. The player no longer sets a bassline's length: the arranger loops a few of its steps in some sections; climbs are more common, can start late and can be chromatic. Seven more odd ways into a card (a word, taps, tilt and shake, a date, Pong, Morse) and a testing mode that goes through them all. The cards end on a last card with only a play key, the loop echoing out. Grids show only the bar's steps; 15/16 is gone. An indigo scheme replaces the silver one; shadows fall to the right.
>
> **Revision 9.** A time signature box in the header (5/8 to 4/4 in sixteenths) and a length for each bassline, which phases against the bar. Now and then a card offers an odd way in: an arpeggiator, a picture, a number in binary. Card titles have attitude. Each colour scheme is one look (the card never lighter than the surface), with a dark grey one added and the highlight colour chosen separately. The filter can hold high; a climb goes up to an octave.
>
> **Revision 8.** A voice: two more cards (27), one to type a few words and one to choose the steps they are spoken on. A rule-based formant synth says them, as a plain voice or through the 303's oscillator on the bassline's notes, and the arranger chooses the sections. A vocoder and effects on the plain voice are to come.
>
> **Revision 7.** A cowbell in the kit; only a closed hat cuts an open one. A master card near the end (glue and a one-knob smile curve). A look sheet in the header: light or dark and five colour schemes. The arranger also varies the loops themselves per section: another drum takes the snare's rhythm, drums borrow the other beat's rhythm, a line becomes a two-bar loop with notes left out of its first bar, two lines are spliced, a line climbs through a build-up, and the bar before a change can lose notes. Drums only wait out a first half in sections that are not full.
>
> **Revision 6.** One flow, no run mode; the theme follows the device. Tempo and swing share one card and can always be dragged in the header; the two levels are sliders in the track boxes (no levels card). Only dark scales are offered. The hats' level and length are drawn per step, and the arranger chooses which sections use which. Every section end has a fill, a drop-out or both; drums can wait out the first half of a section; a line can play without its accents.
>
> **Revision 5.** Fills up to twice as often (on any fourth bar), with drop-outs allowed on them and kick-only or hat-only fills made by the arranger; nothing drops a lot of drums into a section that drops a lot. The arranger also moves resonance and drive, and favours gradual ramps. One hats card (depth and shape for the hats' level and length) replaces per-hit dynamics; no octave card. The bass waveform is a knob from saw to square. Drive is level-compensated.
>
> **Revision 4.** Two beats instead of sparser and busier edits; drop-outs, sound changes and the echo are the arranger's decisions, not cards. Drum sounds on one card, with a second set; tempo is tapped or dragged.
>
> **Revision 3.** No named sections. The cards make loops (a beat, its second bar, a sparser and a busier edit, fills, drop-outs; a bassline and two variations) and the app writes the arrangement from them when the cards are done. Each loop then opens on one screen. `CLAUDE.md` has the current rules.
>
> **Revision 2.** Pared down, for now, to acid tracks only: a drum machine and a 303-style bass, no chords, no lead, drive as the only effect. Card titles are one sentence. After the cards, the whole arrangement plays and any part can be opened again from a map. `CLAUDE.md` has the current rules.
>
> **Revision (after the first playtest).** Mono is a track starter, not a way to finish a song. A fixed plan of about forty points is dealt in random order, each once: tempo, key, swing, the sounds, then a beat, chords, bassline, melody, variation and fill for each of sections A, B and C, a few effects and modulation cards, levels, order and name. Every card opens on the song as it is, so Done on an untouched card leaves that part alone. Reroll is the one helper and the one way to have a card generate; there is no Pass and no die slider. A variation is the section with tracks muted. Resample, the keep-one-of-two card and returning to settled parts are shelved. Where the text below disagrees, this note and `CLAUDE.md` win.

Dec 4, 2026 · Andrew Huang

Living version (may be newer): https://claude.ai/artifact/9dMfjmXXbQoUwZnVDRXR44

## Intent

A music-making app that takes away the choice of *what* to work on next. It shows one task at a time, chosen at random from everything that could happen next in the song, and the player puts all their creativity into that one task.

- **Why:** the experience should be fun and surprising, and it forces focus. Step by step the player still builds a full arrangement, but every song is reached in a different order.
- **Reversals are the heart of it:** sometimes the app hands you a sound and you write its rhythm; sometimes it hands you a rhythm and you design the sound that plays it.
- **The player keeps every creative choice except timing.** Genre and style come entirely from what they choose on each card. The same deck should be able to produce lo-fi hip hop, dubstep, melodic trance or anything else.
- **Name:** Mono.

## Goals, non-goals, anti-goals

**Goals**

- A player can go from an empty song to a finished track using only cards, if they want to.
- Every card is a small, clear, bold task that can be finished in one sitting.
- The options the app offers always give a usable way forward, whatever direction the song has taken.
- Export is possible at any moment, so the app also works as a sketchpad that feeds a DAW.

**Non-goals (first build)**

- Going back to earlier steps. Andrew will judge how to add it after using the core.
- Genre presets or a style system. Style emerges from choices only.
- Adding, removing or re-roling tracks. Mono has five fixed tracks.
- MIDI, iOS and plugin versions. The model is kept portable for them, nothing more.

**Anti-goals: it fails if…**

- the player can pick what to work on, or sees a menu of tasks.
- the offered options funnel every song toward one sound.
- a card's screen shows editing tools beyond the one thing the card is about.
- an edit late in the song silently breaks something made earlier (wrong notes, orphaned locks).

## Approaches

Chosen: a small repo shaped like Pixy, built in Claude Code.

| Approach | Trade-off | Decision |
| --- | --- | --- |
| One HTML file, like Tessera | Fastest start, but the deck rules and generators are hard to test and easy to break as cards are added | Rejected |
| Pixy-style repo: `core.js` (model, deck, generators, engines; Node tests) + `ui.js` + `template.html` + `build.py` → one-file artifact | A little more setup; every deck rule is testable and the model stays portable to iOS | **Chosen** |
| A level inside Andrew's World | Free save system and styling, but ties an unproven idea to a big project | Rejected for now; possible later home |

## The deck

Every task is a card. The app draws the next card at random from the tasks the song can take right now, weighted, and never repeats the task it just dealt.

**What a card is**

- **Task:** what to do, e.g. *Rhythm*. A task can target a track, a section or the whole song.
- **Kind:** *Pick* (choose from 3–4 options), *Make* (build from scratch), *Shape* (edit a starting point the app gives, or existing material), *Judge* (hear two versions, keep one).
- **New or reshape:** every task that makes material also has a version that reshapes material already in the song. Both versions are the same task.
- **Category:** the part of the music it changes: Sound, Rhythm, Pitch, Structure, Movement, Mix, Song.
- **Needs:** a test on the song (e.g. "has a pitched pattern").
- **Gives:** any starting material the app generates for it.
- **Writes:** the one part of the song the card may change. The card's screen offers no other edits.

**Drawing rules**

1. List every task whose needs are met. A missing prerequisite the app can make itself does not block a card: a chord card on an empty song gives the chords track a starting sound to play them on. Only tasks that truly can't run are left out (ordering sections when there's one section, levels when only one track has material).
2. Drop the task that was just dealt, whatever it targeted. *Rhythm* on drums can't be followed by *Rhythm* on bass; chords for A can't be followed by chords for B.
3. Weight the rest:
   - A hidden progress level shifts odds from building, through arranging, to mixing. Nothing is ever fully excluded by phase. Cards that make material lean toward empty tracks, more strongly as the song progresses, so every track gets used in Open mode.
   - Cards that act on what was just made get a moderate boost (accents right after a new rhythm).
   - After a long *Make* card, *Pick* and *Judge* cards are a little likelier.
   - *Name the song* starts rare and grows likelier as the song fills out.
4. Draw one. Categories may repeat freely, and the same material may come up again straight away.

**Task catalogue**

| Task | Category | Kind | Needs |
| --- | --- | --- | --- |
| Sound: choose from options | Sound | Pick | — |
| Design a sound, from scratch or a starting point | Sound | Make / Shape | — |
| Drum kit or single drum | Sound | Pick / Shape | — |
| Effect: choose one, or choose which track gets a given one | Sound | Pick | A track with material |
| Effect: edit | Sound | Shape | An effect |
| Resample: bounce material onto the Resample track and chop it | Sound | Make | Any audio playing |
| Rhythm, from scratch or a given one | Rhythm | Make / Shape | — |
| Accents and velocity | Rhythm | Shape | A pattern |
| Ghost notes | Rhythm | Shape | A drum pattern |
| Fill | Rhythm | Make | A pattern |
| Groove and lean | Rhythm | Shape | A pattern |
| Chance, Order, Skip | Rhythm | Shape | A pattern |
| Chord or progression | Pitch | Pick / Make | — |
| Voicing or inversion | Pitch | Pick | Chords |
| Arpeggiate the chords | Pitch | Shape | Chords |
| Melody or note choice | Pitch | Make | — |
| Bassline under given chords | Pitch | Make | Chords |
| Chords under a given melody | Pitch | Pick | A melody |
| Answer the lead (call and response) | Pitch | Make | A lead pattern |
| Ties and slides | Pitch | Shape | A pitched pattern |
| Key and scale | Pitch | Pick | — |
| Pattern length (1, 2 or 4 bars) | Structure | Pick | A pattern |
| Variation: make section B by changing one thing or dropping elements | Structure | Make | A section with material |
| Mutes across sections | Structure | Shape | 2 sections |
| Section order | Structure | Make | 2 sections |
| Transition (riser, downlifter, tape stop, dropout) | Structure | Make | 2 sections |
| LFO: shape, rate, target | Movement | Make | A track with material |
| Parameter locks: a given parameter across a pattern | Movement | Make | A pattern |
| Automation: a given parameter across a section, as many takes as wanted, keep one | Movement | Make | A section |
| Levels and pan | Mix | Shape | 2 tracks with material |
| Sidechain ducking | Mix | Shape | Drums and one other track |
| Choke groups | Mix | Shape | A drum pattern |
| Stereo width | Mix | Shape | A track with material |
| Master effects | Mix | Pick / Shape | 2 tracks with material |
| Tempo (pick or tap) | Song | Pick | — |
| Swing | Song | Shape | A pattern |
| Name the song | Song | Make | Some substance (weight grows) |
| Keep one of two (sounds, fills, variations) | any | Judge | Material to vary |

Cards can be dealt in any order their needs allow. Tempo, key and swing may arrive late and change what's already there.

## Song model and editing rules

Nothing is permanently locked: any material can be reshaped later, but only when a card opens it. Every edit acts on the song as it stands now.

**Model**

- **Song:** tempo, swing, key, scale, name, master chain, an ordered list of sections, and the card history (task, target, kind, time) that draws the path strip.
- **Tracks:** five, fixed and present from the start: Drums, Bass, Chords, Lead and Resample. A role guides what cards offer, but never restricts the player (a bass part on the Lead track is fine). Resample is a wildcard: the player resamples something from the song and works that audio in a sampler (slice, pitch, stretch, reverse, effects) into something that fits. It has no synth, and its cards never steer it toward any role. Each track has a sound, an effect chain, level, pan, width, sends, modulators.
- **Patterns:** per track per section, 1, 2 or 4 bars of 16ths, using Tessera's step model (note holds until the next note or rest; Rest and Tie; per-step locks) plus Chance, Order and Skip from Pixy/Slicefield.
- **Chords:** stored per section as a progression of chord degrees and qualities in the current key.

**Rules that keep later edits from breaking earlier work**

- Bass and lead that follow the chords store chord-relative degrees, so they move when the chords or key change.
- Melodies store scale degrees, so a key or scale change carries them along.
- Locks belong to step positions. If a reshaped rhythm removes a step, its locks are dropped; locks on surviving steps stay.
- A reshaped rhythm keeps the pattern's notes in order on the new hits, cycling if there are more hits than notes.
- A track's role never changes.
- Subtraction only ever happens as variation: dropping or muting elements to make another section. Nothing the player made is deleted outright.

## Option generators and sound

The generators decide whether the app is good: everything the app offers or gives must be a usable starting point, whatever genre the song is heading toward.

**Generators**

- **Every option set covers a wide range.** Chords: from plain triads to lush 9ths, dark clusters and modal colours. Kits: dusty to hard to glossy. Tempo: roughly 75 to 175 BPM. Rhythms: sparse to busy, straight to swung.
- **Offers lean gently toward the player's past choices** in this song (a running profile of brightness, density, complexity, tempo range and so on).
- **One option on every card stays wild**, ignoring the profile, so a song can still swerve.
- **Given material** (a rhythm to make a sound for, a sound to sequence) comes from the same generators.
- **Helpers' Reroll** regenerates a card's options or given material with fresh seeds.

**Engines**

- **One deep synth for every pitched role,** broad enough for an 808 sub, a supersaw lead, a tempo-synced wobble bass, dusty keys with tape wobble, and pads. Start from Tessera's bass, chord and lead engines and broaden them; the player always has the full synth on a sound card, whatever the starting point.
- **Drums as wide as Pixy's kit,** ported from Pixy's XY-anchor engine and Drumroll's drum engines.
- **Effects from Orbital's chain** (thin, stretch, crush, filter, delay, reverb), plus Tessera's pitch-shifting echoes.
- **A sampler on the Resample track,** with slicing, for textures the synths can't make.
- **For a sound of its own,** add one or two engines the other apps lack: a physical-modelling voice built on Pixy's unused resonator layer, and a granular layer fed by resampled material.

## Helpers, sessions and export

**Helpers** are scarce, earned, and belong to one song.

- One helper is earned every 4 completed cards (a starting value to tune).
- No cap on how many are held, but they never carry to another song.
- **Pass:** decline the current card and draw another.
- **Reroll:** regenerate the current card's options or given material.
- **Revisit** (choose a past step to edit) is reserved for later, with going back.

**Sessions**

- Every song saves automatically and reopens exactly where it was, mid-card included.
- **Open mode:** no limit; cards keep coming until the song is complete, meaning every track has material: drums, bass, chords, lead, and something the player made on the Resample track. The player can stop and export at any point before that. Once complete, the song is marked done and the player can export or keep drawing (a call made in this brief).
- **Run mode:** a set number of cards, each with a time limit, for a game-like session. Start with 5 cards of 90 seconds each, for quick testing.

**Export**, always available from the header:

- One-shot samples of any sound
- Loops of any pattern or section
- Stems per track
- Stereo mixdown of the arranged song

Use Pixy's export approach (offline render of one planned set of hits for the mix and every stem). Orbital delivered its WAV export as a .zip because claude.ai couldn't download raw .wav; check whether that still applies.

## The screen

The card fills the screen with a simple, bold focus on the task. A thin overview strip lets the player hear the rest of the song, but nothing can be edited there.

```
┌───────────────────────────────┐
│ ▶  128  ◐56%     ⚄×2      ⤓  │  play · tempo · swing · helpers · export
├───────────────────────────────┤
│            RHYTHM             │  task name, large
│        · bass · new ·         │  target
│    ┌──┬──┬──┬──┐              │
│    ├──┼──┼──┼──┤              │  the one tool this card needs
│    └──┴──┴──┴──┘              │
│                      [ ✓ ]    │  done → next card
├───────────────────────────────┤
│ A ▮▮▮▯  B ▮▯▮▮  C ▯▯▮▮        │  sections × tracks: tap to hear, hold to solo
│ ⚑ ⚑ ◆ ♪ ◆ ⚑ ♪ ◆ …             │  the path of cards so far
└───────────────────────────────┘
```

- **Header, fixed on every card:** play/stop, tempo and swing (shown, editable only when a card asks), helper count with Pass and Reroll, export.
- **Card area:** the same frame every time. Task name on top, the tool in the middle, done in the same spot. The tool is reused from the sibling apps where one exists: Tessera's 4×4 grid and icon trays, knobs, the die slider, drag boxes.
- **Strip:** sections and tracks to listen to, then a row of icons recording the order the cards came in. At the end it is the song's fingerprint.
- **Andrew's UI rules apply throughout:**
  - Controls stay in fixed positions; nothing grows, shrinks or moves.
  - No scrolling at phone width (430px).
  - Knobs and drag boxes, never +/− buttons.
  - Icons over words on buttons.
  - No explanatory text on screen.
  - Short, name-like titles.
  - Randomizing uses the die slider (drag further for more, previewed live, release to keep).

**Look:** Pixy and Orbital's UI language, without the star chart. That means their raised `.cap` controls and knobs; Oxanium for titles, Chakra Petch for UI, JetBrains Mono for values; yellow for on and selected, cyan for the playhead; light and dark themes. Mono's own theme is **cards**:

- **New tasks are dealt.** Each one flips in as a card, the way Pixy's page parts fly in and assemble.
- **Card faces.** Each category has its own colour and glyph, kept clear of yellow and cyan.
- **The path strip** is the row of cards played so far.
- **The background** is a plain console surface, not a sky.

## Repo, build and tests

Copy Pixy's layout and workflow (github.com/clayconstellations/Pixy, see its `CLAUDE.md`).

| Path | What |
| --- | --- |
| `web/core.js` | Song model, deck and drawing rules, generators, engines. No DOM or Canvas. Ends with the `// --- Node export` block. |
| `web/ui.js` | Card screens, header, strip, gestures, widgets. |
| `web/template.html` | CSS and DOM shell with `/*CORE*/` and `/*UI*/` placeholders. |
| `web/build.py` | Joins the above into the app's single HTML file and `dist/<app>-artifact.html` for phone testing. |
| `web/test/` | Node tests for `core.js`. |
| `CLAUDE.md` | Workflow, invariants (the drawing rules and editing rules above) and design rules. |

**Tests that must exist from the start**

- The same task is never dealt twice in a row, for any target or version.
- Ineligible tasks are never dealt; prerequisites the app can make are made.
- Every draw is reproducible from a seed (so a bug report can replay a song's path).
- Key, scale and chord changes move chord-following and scale-degree material correctly.
- A reshaped rhythm keeps note order and drops only the locks on removed steps.
- Helpers are earned on schedule and stay with their song.
- Save and reload round-trips a song mid-card.

Sources to port from: Tessera (`https://claude.ai/artifact/KtErnwqkBDFkxsNAzdrXjw`), Drumroll (`https://claude.ai/artifact/QRNEEBCmaCvP7HC3nYYMfJ`), Orbital (`https://claude.ai/artifact/X5p2hdWR5y2zpYSJXemNxd`), and the Pixy repo. Tessera, Drumroll and Orbital are single-file artifacts without repos.

## First build

The first build proves the loop: about 24 tasks across all seven categories, enough to take a song from empty to an arranged, mixed sketch.

**Tasks in the first build**

- **Sound:** Sound options, Design a sound, Drum kit or drum, Effect choose, Effect edit, Resample
- **Rhythm:** Rhythm, Accents and velocity, Fill
- **Pitch:** Chord or progression, Melody, Bassline under given chords, Ties and slides, Key and scale
- **Structure:** Variation (new section), Section order, Mutes across sections
- **Movement:** LFO, Parameter locks
- **Mix:** Levels and pan
- **Song:** Tempo, Swing, Name the song
- **Judge:** Keep one of two

Also in: Open mode and Run mode (5 cards × 90 s, for quick testing), the drawing rules and weighting, Pass and Reroll helpers, auto-save and resume, the overview strip and path, export of stems and stereo mixdown.

**Next builds**

- **Tasks:** Automation takes, Transitions, Sidechain, Choke groups, Stereo width, Master effects, Chance/Order/Skip, Groove, Ghost notes, Arpeggiate, Voicing, Answer the lead, Chords under a melody, Pattern length.
- **Export:** one-shot and loop export.
- **Engines:** the physical-modelling and granular engines.

**Suggested order**

1. Song model, deck, drawing rules and their tests, with stub cards.
2. Port the engines from Tessera, Pixy, Drumroll and Orbital into `core.js`.
3. The card frame, header and strip.
4. Cards in batches, each with its generator.
5. Tune generators and weights by playing many songs.
6. Save, resume and export.

## Open questions and calls made

**For Andrew to decide**

Nothing open.

**Calls made in this brief (change freely)**

- Helpers earned every 4 cards.
- Patterns are stored per track per section.
- A reshaped rhythm cycles its notes when it has more hits than notes.
- Section limit: start at 6 sections.
- The first-build task list and build order.
- Strip: tap a section to hear it, hold a track to solo it.

**Left to the builder**

- Exact weights, progress curve and follow-on boost sizes, tuned by play.
- The taste profile's dimensions and how strongly it leans.
- Each card's tool layout within the shared frame, reusing sibling-app widgets where they exist.
